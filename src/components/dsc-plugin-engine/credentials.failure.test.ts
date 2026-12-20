/**
 * 凭证落盘失败时的内存回滚与设置门面的失败语义测试。
 * Node 没有 IndexedDB, 这里用最小假实现接管全局 indexedDB; idb 包装层依赖同名构造器做 instanceof 判定。
 */
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import type { CoreSourceDescriptor } from '../dsc-core/source-catalog.js'
import {
  clearPluginSecret,
  clearPluginSecrets,
  clearSourceCredential,
  isCredentialStorageDegraded,
  readPluginSecretConfigured,
  readSourceCredential,
  writePluginSecret,
  writeSourceCredential,
} from './credentials.js'
import {
  checkSettingDescriptor,
  declareSettings,
  forgetSettings,
  pluginSettingOverridesForPlugin,
  pluginSettingsFacade,
  subscribeSettingsChange,
  type SettingDescriptor,
  type SettingFieldDescriptor,
  type SettingsChange,
} from './pluginSettings.js'
import { declareSource, resetSources } from './sources.js'

type Listener = (event: unknown) => void

class FakeEmitter {
  private readonly listeners = new Map<string, Set<Listener>>()

  addEventListener(type: string, listener: Listener): void {
    const current = this.listeners.get(type) ?? new Set<Listener>()
    current.add(listener)
    this.listeners.set(type, current)
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener)
  }

  emit(type: string, event: unknown): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      listener(event)
    }
  }
}

class FakeIdbRequest extends FakeEmitter {
  result: unknown = undefined
  error: unknown = null
  transaction: FakeIdbTransaction | null = null
}

class FakeCursor {
  readonly isFakeCursor = true
}

class FakeNameList extends Array<string> {
  contains(name: string): boolean {
    return this.includes(name)
  }
}

type FakeStoreState = {
  readonly keyPath: readonly string[]
  readonly indexKeys: Map<string, string>
  readonly records: unknown[]
}

const keyOfRecord = (keyPath: readonly string[], value: unknown): string => {
  const record = value as Record<string, unknown>
  return JSON.stringify(keyPath.map((key) => record[key]))
}

class FakeIndex {
  constructor(
    private readonly store: FakeStoreState,
    private readonly keyPath: string
  ) {}

  getAll(query: unknown): unknown[] {
    return this.store.records.filter(
      (record) => (record as Record<string, unknown>)[this.keyPath] === query
    )
  }
}

class FakeObjectStore {
  constructor(
    private readonly db: FakeDatabase,
    private readonly storeName: string,
    private readonly tx: FakeIdbTransaction
  ) {}

  private state(): FakeStoreState {
    const store = this.db.stores.get(this.storeName)
    if (!store) {
      throw new Error('fake IndexedDB store is missing: ' + this.storeName)
    }
    return store
  }

  createIndex(name: string, keyPath: string): void {
    this.state().indexKeys.set(name, keyPath)
  }

  index(name: string): FakeIndex {
    const keyPath = this.state().indexKeys.get(name)
    if (keyPath === undefined) {
      throw new Error('fake IndexedDB index is missing: ' + name)
    }
    return new FakeIndex(this.state(), keyPath)
  }

  get(key: unknown): unknown {
    if (this.db.idb.getError) {
      throw this.db.idb.getError
    }
    const store = this.state()
    const wanted = JSON.stringify(key)
    return store.records.find((record) => keyOfRecord(store.keyPath, record) === wanted)
  }

  put(value: unknown): string {
    if (this.db.idb.putError) {
      throw this.db.idb.putError
    }
    const store = this.state()
    const key = keyOfRecord(store.keyPath, value)
    const existing = store.records.findIndex((record) => keyOfRecord(store.keyPath, record) === key)
    if (existing >= 0) {
      store.records[existing] = value
    } else {
      store.records.push(value)
    }
    this.tx.complete()
    return key
  }

  delete(key: unknown): void {
    if (this.db.idb.deleteError) {
      throw this.db.idb.deleteError
    }
    const store = this.state()
    const wanted = JSON.stringify(key)
    const existing = store.records.findIndex((record) => keyOfRecord(store.keyPath, record) === wanted)
    if (existing >= 0) {
      store.records.splice(existing, 1)
    }
    this.tx.complete()
  }
}

class FakeIdbTransaction extends FakeEmitter {
  error: unknown = null

  constructor(
    private readonly db: FakeDatabase,
    readonly objectStoreNames: FakeNameList
  ) {
    super()
  }

  objectStore(name: string): FakeObjectStore {
    return new FakeObjectStore(this.db, name, this)
  }

  complete(): void {
    this.emit('complete', {})
  }
}

class FakeDatabase extends FakeEmitter {
  version = 0
  readonly stores = new Map<string, FakeStoreState>()

  constructor(readonly idb: FakeIndexedDB) {
    super()
  }

  get objectStoreNames(): FakeNameList {
    return new FakeNameList(...this.stores.keys())
  }

  createObjectStore(name: string, options?: { keyPath?: string | readonly string[] }): FakeObjectStore {
    const raw = options?.keyPath
    const keyPath = raw === undefined ? [] : typeof raw === 'string' ? [raw] : [...raw]
    this.stores.set(name, { keyPath, indexKeys: new Map<string, string>(), records: [] })
    return new FakeObjectStore(this, name, new FakeIdbTransaction(this, new FakeNameList(name)))
  }

  deleteObjectStore(name: string): void {
    this.stores.delete(name)
  }

  transaction(names: string | readonly string[]): FakeIdbTransaction {
    const list = typeof names === 'string' ? [names] : names
    return new FakeIdbTransaction(this, new FakeNameList(...list))
  }
}

class FakeIndexedDB {
  putError: Error | null = null
  deleteError: Error | null = null
  getError: Error | null = null
  readonly databases = new Map<string, FakeDatabase>()

  open(name: string, version: number): FakeIdbRequest {
    const request = new FakeIdbRequest()
    queueMicrotask(() => {
      try {
        let db = this.databases.get(name)
        if (!db) {
          db = new FakeDatabase(this)
          this.databases.set(name, db)
        }
        request.result = db
        if (db.version < version) {
          const oldVersion = db.version
          db.version = version
          request.transaction = new FakeIdbTransaction(db, new FakeNameList(...db.stores.keys()))
          request.emit('upgradeneeded', { oldVersion, newVersion: version, target: request })
          request.transaction = null
        }
        request.emit('success', { target: request })
      } catch (error) {
        request.error = error
        request.emit('error', { target: request })
      }
    })
    return request
  }
}

const fakeIndexedDB = new FakeIndexedDB()
const fakeGlobals: Record<string, unknown> = {
  indexedDB: fakeIndexedDB,
  IDBRequest: FakeIdbRequest,
  IDBDatabase: FakeDatabase,
  IDBTransaction: FakeIdbTransaction,
  IDBObjectStore: FakeObjectStore,
  IDBIndex: FakeIndex,
  IDBCursor: FakeCursor,
}
for (const [name, value] of Object.entries(fakeGlobals)) {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
}

class MemoryStorage {
  private readonly values = new Map<string, string>()

  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value)
  }

  removeItem(key: string): void {
    this.values.delete(key)
  }
}

Object.defineProperty(globalThis, 'localStorage', {
  value: new MemoryStorage(),
  configurable: true,
})

const accept = (fields: readonly SettingFieldDescriptor[]): SettingDescriptor => {
  const checked = checkSettingDescriptor({ fields }, () => false)
  if (!checked.ok) {
    throw new Error('descriptor rejected: ' + checked.problem)
  }
  return checked.descriptor
}

const register = (pluginId: string, fields: readonly SettingFieldDescriptor[]) => {
  forgetSettings(pluginId)
  declareSettings(pluginId, accept(fields))
  return pluginSettingsFacade(pluginId)
}

const sourceDescriptor = (id: string, baseUrl: string): CoreSourceDescriptor => ({
  id,
  label: 'Test Source',
  format: 'openai-chat',
  baseUrl,
  capabilities: ['text.generate', 'models.list'],
})

const mappedFields = (sourceId: string, defaultBase: string): SettingFieldDescriptor[] => [
  { key: 'base-url', type: 'text', label: 'Base URL', default: defaultBase, maxLength: 200 },
  {
    key: 'api-key',
    type: 'secret',
    label: 'API Key',
    sourceCredential: { sourceId, baseUrlFieldKey: 'base-url' },
  },
]

beforeEach(() => {
  resetSources()
  fakeIndexedDB.putError = null
  fakeIndexedDB.deleteError = null
  fakeIndexedDB.getError = null
})

test('clearSourceCredential: DB 删除失败返回 ok:false, DB 记录与内存镜像都保留原凭证', async () => {
  const sourceId = 'clear-failure-source'
  const baseUrl = 'https://clear-failure.example.com/v1'
  assert.deepEqual(await writeSourceCredential(sourceId, baseUrl, 'sk-clear-old'), { ok: true })
  fakeIndexedDB.deleteError = new Error('delete failed')
  assert.deepEqual(await clearSourceCredential(sourceId, baseUrl), { ok: false, reason: 'delete failed' })
  assert.equal(isCredentialStorageDegraded(), true)
  const stored = await readSourceCredential(sourceId, baseUrl)
  assert.equal(stored.status, 'ok')
  assert.equal(stored.credential?.apiKey, 'sk-clear-old')
  fakeIndexedDB.getError = new Error('read failed')
  const mirrored = await readSourceCredential(sourceId, baseUrl)
  assert.equal(mirrored.status, 'ok')
  assert.equal(mirrored.credential?.apiKey, 'sk-clear-old')
  assert.match(mirrored.problem ?? '', /source credential read failed/)
})

test('clearSourceCredential: 无记录或非法参数按无操作成功, DB 删除成功同时清掉内存镜像', async () => {
  const sourceId = 'clear-success-source'
  const baseUrl = 'https://clear-success.example.com/v1'
  assert.deepEqual(await clearSourceCredential(sourceId, baseUrl), { ok: true })
  assert.deepEqual(await clearSourceCredential('Bad:Id', baseUrl), { ok: true })
  assert.deepEqual(await clearSourceCredential(sourceId, 'http://remote.example.com/v1'), { ok: true })
  assert.deepEqual(await writeSourceCredential(sourceId, baseUrl, 'sk-clear-success'), { ok: true })
  assert.equal((await readSourceCredential(sourceId, baseUrl)).credential?.apiKey, 'sk-clear-success')
  assert.deepEqual(await clearSourceCredential(sourceId, baseUrl), { ok: true })
  assert.equal((await readSourceCredential(sourceId, baseUrl)).status, 'missing')
  fakeIndexedDB.getError = new Error('read failed')
  assert.equal((await readSourceCredential(sourceId, baseUrl)).status, 'missing')
})

test('writeSourceCredential: DB put 失败返回 ok:false, 内存镜像恢复旧值且可重试', async () => {
  const sourceId = 'write-rollback-source'
  const baseUrl = 'https://write-rollback.example.com/v1'
  assert.deepEqual(await writeSourceCredential(sourceId, baseUrl, 'sk-old'), { ok: true })
  fakeIndexedDB.putError = new Error('put failed')
  assert.deepEqual(await writeSourceCredential(sourceId, baseUrl, 'sk-new'), { ok: false, reason: 'put failed' })
  assert.equal((await readSourceCredential(sourceId, baseUrl)).credential?.apiKey, 'sk-old')
  fakeIndexedDB.getError = new Error('read failed')
  const mirrored = await readSourceCredential(sourceId, baseUrl)
  assert.equal(mirrored.status, 'ok')
  assert.equal(mirrored.credential?.apiKey, 'sk-old')
  fakeIndexedDB.getError = null
  fakeIndexedDB.putError = null
  assert.deepEqual(await writeSourceCredential(sourceId, baseUrl, 'sk-retry'), { ok: true })
  assert.equal((await readSourceCredential(sourceId, baseUrl)).credential?.apiKey, 'sk-retry')
})

test('writeSourceCredential: 原先没有记录时 put 失败不残留内存值, 重试可成功', async () => {
  const sourceId = 'write-rollback-empty-source'
  const baseUrl = 'https://write-rollback-empty.example.com/v1'
  fakeIndexedDB.putError = new Error('put failed')
  assert.deepEqual(await writeSourceCredential(sourceId, baseUrl, 'sk-new'), { ok: false, reason: 'put failed' })
  assert.equal((await readSourceCredential(sourceId, baseUrl)).status, 'missing')
  fakeIndexedDB.getError = new Error('read failed')
  assert.equal((await readSourceCredential(sourceId, baseUrl)).status, 'missing')
  fakeIndexedDB.getError = null
  fakeIndexedDB.putError = null
  assert.deepEqual(await writeSourceCredential(sourceId, baseUrl, 'sk-new'), { ok: true })
  assert.equal((await readSourceCredential(sourceId, baseUrl)).credential?.apiKey, 'sk-new')
})

test('writePluginSecret: 原先没有记录时 put 失败不残留内存值, 重试可成功', async () => {
  const pluginId = 'secret-failure-empty-plugin'
  const fieldKey = 'token'
  fakeIndexedDB.putError = new Error('put failed')
  assert.deepEqual(await writePluginSecret(pluginId, fieldKey, 'secret-new'), { ok: false, reason: 'put failed' })
  assert.equal(await readPluginSecretConfigured(pluginId, fieldKey), false)
  fakeIndexedDB.getError = new Error('read failed')
  assert.equal(await readPluginSecretConfigured(pluginId, fieldKey), false)
  fakeIndexedDB.getError = null
  fakeIndexedDB.putError = null
  assert.deepEqual(await writePluginSecret(pluginId, fieldKey, 'secret-new'), { ok: true })
  assert.equal(await readPluginSecretConfigured(pluginId, fieldKey), true)
})

test('writePluginSecret: 已有秘密值 put 失败后仍保持已配置, 不丢旧内存镜像', async () => {
  const pluginId = 'secret-failure-existing-plugin'
  const fieldKey = 'token'
  assert.deepEqual(await writePluginSecret(pluginId, fieldKey, 'secret-old'), { ok: true })
  fakeIndexedDB.putError = new Error('put failed')
  assert.deepEqual(await writePluginSecret(pluginId, fieldKey, 'secret-new'), { ok: false, reason: 'put failed' })
  assert.equal(await readPluginSecretConfigured(pluginId, fieldKey), true)
  fakeIndexedDB.getError = new Error('read failed')
  assert.equal(await readPluginSecretConfigured(pluginId, fieldKey), true)
  fakeIndexedDB.getError = null
  fakeIndexedDB.putError = null
  assert.deepEqual(await writePluginSecret(pluginId, fieldKey, 'secret-final'), { ok: true })
  assert.equal(await readPluginSecretConfigured(pluginId, fieldKey), true)
})

test('reset: 映射 secret 清除落盘失败返回 invalid-input, 不广播且读取仍为已配置', async () => {
  const pluginId = 'credential-reset-failure-plugin'
  const sourceId = 'credential-reset-failure-source'
  const baseDefault = 'https://reset-fail-default.example.com/v1'
  const baseOverride = 'https://reset-fail-override.example.com/v1'
  declareSource(pluginId, sourceDescriptor(sourceId, baseDefault))
  const facade = register(pluginId, mappedFields(sourceId, baseDefault))
  assert.deepEqual(await facade.set('base-url', baseOverride), { ok: true })
  assert.deepEqual(await facade.set('api-key', 'key-override'), { ok: true })
  const events: SettingsChange[] = []
  const release = subscribeSettingsChange(
    pluginId,
    (change) => {
      events.push(change)
    },
    (message) => {
      throw new Error('unexpected settings log: ' + message)
    }
  )
  fakeIndexedDB.deleteError = new Error('delete failed')
  assert.deepEqual(await facade.reset('api-key'), { ok: false, code: 'invalid-input', detail: 'delete failed' })
  assert.deepEqual(events, [])
  assert.deepEqual(await pluginSettingOverridesForPlugin(pluginId), {
    'base-url': { overridden: true },
    'api-key': { overridden: false, secretConfigured: true },
  })
  const views = await facade.values()
  assert.equal(views.find((view) => view.key === 'base-url')?.value, baseOverride)
  assert.equal(views.find((view) => view.key === 'api-key')?.secretConfigured, true)
  assert.equal((await readSourceCredential(sourceId, baseOverride)).credential?.apiKey, 'key-override')
  fakeIndexedDB.deleteError = null
  assert.deepEqual(await facade.reset('api-key'), { ok: true })
  assert.equal(events.length, 1)
  assert.deepEqual(events[0], {
    pluginId,
    keys: ['api-key'],
    changes: [{ key: 'api-key', kind: 'reset', overridden: false, secretConfigured: false }],
  })
  assert.equal((await readSourceCredential(sourceId, baseOverride)).status, 'missing')
  release()
})

test('resetAll: 映射 secret 清理失败保留 baseUrl 覆盖可重试, 不广播假 reset 并返回失败', async () => {
  const pluginId = 'credential-resetall-failure-plugin'
  const sourceId = 'credential-resetall-failure-source'
  const baseDefault = 'https://resetall-default.example.com/v1'
  const baseOverride = 'https://resetall-override.example.com/v1'
  declareSource(pluginId, sourceDescriptor(sourceId, baseDefault))
  const facade = register(pluginId, [
    ...mappedFields(sourceId, baseDefault),
    {
      key: 'mode',
      type: 'select',
      label: 'Mode',
      default: 'a',
      options: [
        { value: 'a', label: 'A' },
        { value: 'b', label: 'B' },
      ],
    },
  ])
  assert.deepEqual(await facade.set('base-url', baseOverride), { ok: true })
  assert.deepEqual(await facade.set('api-key', 'key-override'), { ok: true })
  assert.deepEqual(await facade.set('mode', 'b'), { ok: true })
  const events: SettingsChange[] = []
  const release = subscribeSettingsChange(
    pluginId,
    (change) => {
      events.push(change)
    },
    (message) => {
      throw new Error('unexpected settings log: ' + message)
    }
  )
  fakeIndexedDB.deleteError = new Error('delete failed')
  assert.deepEqual(await facade.resetAll(), { ok: false, code: 'invalid-input', detail: 'delete failed' })
  assert.equal(events.length, 1)
  assert.deepEqual(events[0]?.keys, ['mode'])
  assert.deepEqual(events[0]?.changes, [{ key: 'mode', kind: 'reset', overridden: false }])
  assert.deepEqual(await pluginSettingOverridesForPlugin(pluginId), {
    'base-url': { overridden: true },
    'api-key': { overridden: false, secretConfigured: true },
    mode: { overridden: false },
  })
  const views = await facade.values()
  assert.equal(views.find((view) => view.key === 'base-url')?.value, baseOverride)
  assert.equal(views.find((view) => view.key === 'base-url')?.overridden, true)
  assert.equal(views.find((view) => view.key === 'mode')?.value, 'a')
  assert.equal(views.find((view) => view.key === 'api-key')?.secretConfigured, true)
  assert.equal((await readSourceCredential(sourceId, baseOverride)).credential?.apiKey, 'key-override')
  fakeIndexedDB.deleteError = null
  assert.deepEqual(await facade.resetAll(), { ok: true })
  assert.equal(events.length, 2)
  assert.deepEqual(events[1], {
    pluginId,
    keys: ['base-url', 'api-key'],
    changes: [
      { key: 'base-url', kind: 'reset', overridden: false },
      { key: 'api-key', kind: 'reset', overridden: false, secretConfigured: false },
    ],
  })
  const after = await facade.values()
  assert.equal(after.find((view) => view.key === 'base-url')?.value, baseDefault)
  assert.equal(after.find((view) => view.key === 'base-url')?.overridden, false)
  assert.equal(after.find((view) => view.key === 'api-key')?.secretConfigured, false)
  assert.equal((await readSourceCredential(sourceId, baseOverride)).status, 'missing')
  release()
})

test('set: 映射与无映射 secret 落盘失败返回 invalid-input, 不广播且不污染状态', async () => {
  const pluginId = 'credential-set-failure-plugin'
  const sourceId = 'credential-set-failure-source'
  const baseUrl = 'https://set-failure.example.com/v1'
  declareSource(pluginId, sourceDescriptor(sourceId, baseUrl))
  const facade = register(pluginId, [
    { key: 'api-key', type: 'secret', label: 'API Key', sourceCredential: { sourceId, baseUrl } },
    { key: 'token', type: 'secret', label: 'Token' },
  ])
  assert.deepEqual(await facade.set('api-key', 'key-old'), { ok: true })
  assert.deepEqual(await facade.set('token', 'token-old'), { ok: true })
  const events: SettingsChange[] = []
  const release = subscribeSettingsChange(
    pluginId,
    (change) => {
      events.push(change)
    },
    (message) => {
      throw new Error('unexpected settings log: ' + message)
    }
  )
  fakeIndexedDB.putError = new Error('put failed')
  assert.deepEqual(await facade.set('api-key', 'key-new'), { ok: false, code: 'invalid-input' })
  assert.deepEqual(await facade.set('token', 'token-new'), { ok: false, code: 'invalid-input' })
  assert.deepEqual(events, [])
  assert.deepEqual(await pluginSettingOverridesForPlugin(pluginId), {
    'api-key': { overridden: false, secretConfigured: true },
    token: { overridden: false, secretConfigured: true },
  })
  assert.equal((await readSourceCredential(sourceId, baseUrl)).credential?.apiKey, 'key-old')
  fakeIndexedDB.getError = new Error('read failed')
  const mirrored = await readSourceCredential(sourceId, baseUrl)
  assert.equal(mirrored.credential?.apiKey, 'key-old')
  assert.equal(await readPluginSecretConfigured(pluginId, 'token'), true)
  fakeIndexedDB.getError = null
  fakeIndexedDB.putError = null
  assert.deepEqual(await facade.set('api-key', 'key-retry'), { ok: true })
  assert.deepEqual(await facade.set('token', 'token-retry'), { ok: true })
  assert.equal(events.length, 2)
  assert.equal((await readSourceCredential(sourceId, baseUrl)).credential?.apiKey, 'key-retry')
  release()
})

test('clearPluginSecret: DB 删除失败返回 ok:false 并保留内存与 DB 记录, 重试成功才清除', async () => {
  const pluginId = 'secret-clear-failure-plugin'
  const fieldKey = 'token'
  assert.deepEqual(await writePluginSecret(pluginId, fieldKey, 'secret-clear-old'), { ok: true })
  fakeIndexedDB.deleteError = new Error('delete failed')
  assert.deepEqual(await clearPluginSecret(pluginId, fieldKey), { ok: false, reason: 'delete failed' })
  assert.equal(isCredentialStorageDegraded(), true)
  assert.equal(await readPluginSecretConfigured(pluginId, fieldKey), true)
  fakeIndexedDB.getError = new Error('read failed')
  assert.equal(await readPluginSecretConfigured(pluginId, fieldKey), true)
  fakeIndexedDB.getError = null
  fakeIndexedDB.deleteError = null
  assert.deepEqual(await clearPluginSecret(pluginId, fieldKey), { ok: true })
  assert.equal(await readPluginSecretConfigured(pluginId, fieldKey), false)
  fakeIndexedDB.getError = new Error('read failed')
  assert.equal(await readPluginSecretConfigured(pluginId, fieldKey), false)
  fakeIndexedDB.getError = null
  assert.deepEqual(await clearPluginSecret(pluginId, fieldKey), { ok: true })
})

test('clearPluginSecrets: 批量清理逐项尝试, 失败项保留原值, 重试后可全部清除', async () => {
  const pluginId = 'secret-batch-clear-plugin'
  assert.deepEqual(await writePluginSecret(pluginId, 'first', 'secret-first'), { ok: true })
  assert.deepEqual(await writePluginSecret(pluginId, 'second', 'secret-second'), { ok: true })
  fakeIndexedDB.deleteError = new Error('delete failed')
  await clearPluginSecrets(pluginId, ['first', 'second'])
  assert.equal(await readPluginSecretConfigured(pluginId, 'first'), true)
  assert.equal(await readPluginSecretConfigured(pluginId, 'second'), true)
  fakeIndexedDB.getError = new Error('read failed')
  assert.equal(await readPluginSecretConfigured(pluginId, 'first'), true)
  assert.equal(await readPluginSecretConfigured(pluginId, 'second'), true)
  fakeIndexedDB.getError = null
  fakeIndexedDB.deleteError = null
  await clearPluginSecrets(pluginId, ['first', 'second'])
  assert.equal(await readPluginSecretConfigured(pluginId, 'first'), false)
  assert.equal(await readPluginSecretConfigured(pluginId, 'second'), false)
})

test('reset: 无映射 secret 清除落盘失败返回 invalid-input, 不广播且其它覆盖保持, 重试成功', async () => {
  const pluginId = 'unmapped-reset-failure-plugin'
  const facade = register(pluginId, [
    { key: 'token', type: 'secret', label: 'Token' },
    {
      key: 'mode',
      type: 'select',
      label: 'Mode',
      default: 'a',
      options: [
        { value: 'a', label: 'A' },
        { value: 'b', label: 'B' },
      ],
    },
  ])
  assert.deepEqual(await facade.set('token', 'legacy-secret'), { ok: true })
  assert.deepEqual(await facade.set('mode', 'b'), { ok: true })
  const events: SettingsChange[] = []
  const release = subscribeSettingsChange(
    pluginId,
    (change) => {
      events.push(change)
    },
    (message) => {
      throw new Error('unexpected settings log: ' + message)
    }
  )
  fakeIndexedDB.deleteError = new Error('delete failed')
  assert.deepEqual(await facade.reset('token'), {
    ok: false,
    code: 'invalid-input',
    detail: 'delete failed',
  })
  assert.deepEqual(events, [])
  assert.equal(await readPluginSecretConfigured(pluginId, 'token'), true)
  fakeIndexedDB.getError = new Error('read failed')
  assert.equal(await readPluginSecretConfigured(pluginId, 'token'), true)
  fakeIndexedDB.getError = null
  assert.deepEqual(await pluginSettingOverridesForPlugin(pluginId), {
    token: { overridden: false, secretConfigured: true },
    mode: { overridden: true },
  })
  const views = await facade.values()
  assert.equal(views.find((view) => view.key === 'token')?.secretConfigured, true)
  assert.equal(views.find((view) => view.key === 'mode')?.value, 'b')
  fakeIndexedDB.deleteError = null
  assert.deepEqual(await facade.reset('token'), { ok: true })
  assert.equal(events.length, 1)
  assert.deepEqual(events[0], {
    pluginId,
    keys: ['token'],
    changes: [{ key: 'token', kind: 'reset', overridden: false, secretConfigured: false }],
  })
  assert.equal(await readPluginSecretConfigured(pluginId, 'token'), false)
  assert.equal((await facade.values()).find((view) => view.key === 'mode')?.value, 'b')
  release()
})

test('resetAll: 无映射 secret 清除失败返回失败且不广播假 reset, 其它字段照常重置, 重试成功', async () => {
  const pluginId = 'unmapped-resetall-failure-plugin'
  const facade = register(pluginId, [
    { key: 'token', type: 'secret', label: 'Token' },
    {
      key: 'mode',
      type: 'select',
      label: 'Mode',
      default: 'a',
      options: [
        { value: 'a', label: 'A' },
        { value: 'b', label: 'B' },
      ],
    },
    { key: 'label', type: 'text', label: 'Label', default: 'default-label', maxLength: 50 },
  ])
  assert.deepEqual(await facade.set('token', 'legacy-secret'), { ok: true })
  assert.deepEqual(await facade.set('mode', 'b'), { ok: true })
  assert.deepEqual(await facade.set('label', 'custom-label'), { ok: true })
  const events: SettingsChange[] = []
  const release = subscribeSettingsChange(
    pluginId,
    (change) => {
      events.push(change)
    },
    (message) => {
      throw new Error('unexpected settings log: ' + message)
    }
  )
  fakeIndexedDB.deleteError = new Error('delete failed')
  assert.deepEqual(await facade.resetAll(), {
    ok: false,
    code: 'invalid-input',
    detail: 'delete failed',
  })
  assert.equal(events.length, 1)
  assert.deepEqual(events[0], {
    pluginId,
    keys: ['mode', 'label'],
    changes: [
      { key: 'mode', kind: 'reset', overridden: false },
      { key: 'label', kind: 'reset', overridden: false },
    ],
  })
  assert.equal(await readPluginSecretConfigured(pluginId, 'token'), true)
  fakeIndexedDB.getError = new Error('read failed')
  assert.equal(await readPluginSecretConfigured(pluginId, 'token'), true)
  fakeIndexedDB.getError = null
  assert.deepEqual(await pluginSettingOverridesForPlugin(pluginId), {
    token: { overridden: false, secretConfigured: true },
    mode: { overridden: false },
    label: { overridden: false },
  })
  const views = await facade.values()
  assert.equal(views.find((view) => view.key === 'token')?.secretConfigured, true)
  assert.equal(views.find((view) => view.key === 'mode')?.value, 'a')
  assert.equal(views.find((view) => view.key === 'label')?.value, 'default-label')
  fakeIndexedDB.deleteError = null
  assert.deepEqual(await facade.resetAll(), { ok: true })
  assert.equal(events.length, 2)
  assert.deepEqual(events[1], {
    pluginId,
    keys: ['token'],
    changes: [{ key: 'token', kind: 'reset', overridden: false, secretConfigured: false }],
  })
  const after = await facade.values()
  assert.equal(after.find((view) => view.key === 'token')?.secretConfigured, false)
  assert.equal(after.find((view) => view.key === 'mode')?.value, 'a')
  assert.equal(after.find((view) => view.key === 'label')?.value, 'default-label')
  release()
})
