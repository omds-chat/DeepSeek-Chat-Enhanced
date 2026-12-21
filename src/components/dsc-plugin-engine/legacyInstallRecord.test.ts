/**
 * 旧版安装记录判定与 IndexedDB 往返用例。
 * 当前版本从地址直接安装的 outer 记录本来就没有目录校验字段,不能据此标为旧版;
 * 旧版目录安装记录仍判旧版,带校验字段的新目录记录与 local 不判旧版。
 * Node 没有 IndexedDB,这里用最小假实现接管全局 indexedDB; idb 包装层依赖同名构造器做 instanceof 判定。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isLegacyInstall } from '../plugins/legacyInstall.js'
import type { StoredPluginRecord } from './db.js'
import type { PluginStateView } from './types.js'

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

class FakeNameList extends Array<string> {
  contains(name: string): boolean {
    return this.includes(name)
  }
}

class FakeCursor {
  readonly isFakeCursor = true
}

class FakeIndex {
  readonly isFakeIndex = true
}

type FakeStoreState = { records: unknown[] }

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

  put(value: unknown): undefined {
    const records = this.state().records
    const id = (value as { id?: unknown }).id
    const existing = records.findIndex((record) => (record as { id?: unknown }).id === id)
    if (existing >= 0) {
      records[existing] = value
    } else {
      records.push(value)
    }
    this.tx.complete()
    return undefined
  }

  clear(): undefined {
    const state = this.state()
    state.records.length = 0
    this.tx.complete()
    return undefined
  }

  getAll(): unknown[] {
    return [...this.state().records]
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

  get objectStoreNames(): FakeNameList {
    return new FakeNameList(...this.stores.keys())
  }

  createObjectStore(name: string): FakeObjectStore {
    this.stores.set(name, { records: [] })
    return new FakeObjectStore(this, name, new FakeIdbTransaction(this, new FakeNameList(name)))
  }

  transaction(names: string | readonly string[]): FakeIdbTransaction {
    const list = typeof names === 'string' ? [names] : names
    return new FakeIdbTransaction(this, new FakeNameList(...list))
  }
}

class FakeIndexedDB {
  private readonly databases = new Map<string, FakeDatabase>()

  open(name: string, version: number): FakeIdbRequest {
    const request = new FakeIdbRequest()
    queueMicrotask(() => {
      try {
        let db = this.databases.get(name)
        if (!db) {
          db = new FakeDatabase()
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

const storage = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  },
  configurable: true,
})

const host = globalThis as unknown as Record<string, unknown>
host.__API_ORIGIN__ = 'https://api.example.com'
host.__ROOT_CA_PEM__ = ''
host.__PAGES_EEC_PEM__ = ''
host.__DS_CHAT_PAGES_LINK__ = ''
host.__DSC_INNER_PLUGIN_PAGES_LINK__ = ''
host.__AWESOME_DSC_PLUGIN_PAGES_LINK__ = ''
host.__DS_CHAT_CERTS_LINK__ = ''
host.__DS_CHAT_TRUSTED_MANIFEST_LINK__ = ''
host.__DEV__ = false

const { isLegacyInstallRecord, loadPluginRecords, writePluginRecords } = await import(
  './db.js'
)

const manifestOf = (id: string) => ({
  id,
  name: id,
  version: '1.0.0',
  capabilities: [],
})

const record = (overrides: Partial<StoredPluginRecord> = {}): StoredPluginRecord => ({
  id: 'dsc-provider-switch',
  manifest: manifestOf('dsc-provider-switch'),
  source_type: 'outer',
  enabled: true,
  installed_at: 1700000000000,
  ...overrides,
})

/* 按恢复路径拼出界面视图: isLegacyInstallRecord 为真才置 origin.verificationMissing,list() 只在它为 true 时透出 */
const viewOf = (entry: StoredPluginRecord): PluginStateView => ({
  id: entry.id,
  name: entry.manifest.name,
  version: entry.manifest.version,
  state: 'registered',
  source: entry.source_type === 'local' ? { kind: 'local' } : { kind: 'url', url: entry.source_url ?? '' },
  sourceType: entry.source_type,
  sourceVerdict: 'unknown',
  sourceVerdictReason: null,
  ...(isLegacyInstallRecord(entry) ? { verificationMissing: true } : {}),
  enabled: entry.enabled,
  dependencies: [],
  capabilities: [],
  mounts: [],
  slots: [],
})

const legacyKeys = [
  'catalog_verified',
  'meta_verified',
  'manifest_revisions',
  'source_trust',
] as const

const catalogFields: readonly Partial<StoredPluginRecord>[] = [
  { catalog_verified: false },
  { meta_verified: false },
  { catalog_verified: true, meta_verified: true, manifest_revisions: {}, source_trust: 'trusted' },
  { manifest_revisions: { l1: 1, l2: 2, l3: 3 } },
  { manifest_revisions: { l1: 1 } },
  { source_trust: 'unverified' },
]

test('当前版本从地址安装的新 outer 记录缺少目录校验字段也不判旧版', () => {
  const fresh = record({
    source_url: 'https://plugin.example.invalid/dsc-provider-switch/plugin.js',
    data_base: 'https://plugin.example.invalid/dsc-provider-switch/',
    plugin_base: 'https://plugin.example.invalid/',
    code: 'export const manifest = { id: "dsc-provider-switch", name: "Provider Switch", version: "1.0.0", capabilities: [] }',
  })
  for (const key of legacyKeys) {
    assert.equal(Object.hasOwn(fresh, key), false, key)
  }
  assert.equal(isLegacyInstallRecord(fresh), false)
})

test('outer 不做旧版判定:有无产物签名材料都不置旧版标记', () => {
  assert.equal(isLegacyInstallRecord(record()), false)
  assert.equal(
    isLegacyInstallRecord(
      record({
        eec: '-----BEGIN CERTIFICATE-----',
        eec_anchored: true,
        sig: 'c2ln',
        author_pub: '-----BEGIN PUBLIC KEY-----',
        author_sig: 'YXV0aC1zaWc=',
      })
    ),
    false
  )
  for (const fields of catalogFields) {
    assert.equal(isLegacyInstallRecord(record(fields)), false)
  }
})

test('旧版目录安装记录仍判旧版:inner 与 awesome 缺少全部目录校验与信任字段', () => {
  for (const sourceType of ['inner', 'awesome'] as const) {
    assert.equal(isLegacyInstallRecord(record({ source_type: sourceType })), true, sourceType)
    assert.equal(
      isLegacyInstallRecord(
        record({ source_type: sourceType, eec: 'PEM', sig: 'c2ln', author_pub: 'PUB', author_sig: 'YXV0aA==' })
      ),
      true,
      sourceType + ' with artifact signature material'
    )
  }
})

test('带完整校验字段的新 inner 与 awesome 记录不判旧版,任一校验字段存在都不算旧版', () => {
  for (const sourceType of ['inner', 'awesome'] as const) {
    assert.equal(
      isLegacyInstallRecord(
        record({
          source_type: sourceType,
          catalog_verified: true,
          meta_verified: true,
          manifest_revisions: { l1: 4, l2: 5, l3: 6 },
          source_trust: 'trusted',
        })
      ),
      false,
      sourceType + ' complete'
    )
    for (const fields of catalogFields) {
      assert.equal(isLegacyInstallRecord(record({ source_type: sourceType, ...fields })), false, sourceType)
    }
  }
})

test('local 记录不参与旧版判定,有无校验字段都不判旧版', () => {
  assert.equal(isLegacyInstallRecord(record({ source_type: 'local' })), false)
  assert.equal(
    isLegacyInstallRecord(
      record({ source_type: 'local', catalog_verified: true, source_trust: 'trusted' })
    ),
    false
  )
})

test('DB 往返:重读后新 outer 不触发 verificationMissing,旧目录仍判旧版,完整目录与 local 保持不判旧版', async () => {
  const freshOuter = record({
    source_url: 'https://plugin.example.invalid/dsc-provider-switch/plugin.js',
    data_base: 'https://plugin.example.invalid/dsc-provider-switch/',
    plugin_base: 'https://plugin.example.invalid/',
    code: 'export const manifest = { id: "dsc-provider-switch", name: "Provider Switch", version: "1.0.0", capabilities: [] }',
    installed_at: 111,
  })
  const legacyAwesome = record({
    id: 'dsc-alpha',
    manifest: manifestOf('dsc-alpha'),
    source_type: 'awesome',
    source_url: 'https://awesome.example.invalid/plugins/alpha/1.0.0/plugin.js',
    installed_at: 222,
  })
  const completeInner = record({
    id: 'dsc-beta',
    manifest: manifestOf('dsc-beta'),
    source_type: 'inner',
    source_url: 'https://inner.example.invalid/plugins/beta/1.0.0/plugin.js',
    catalog_verified: true,
    meta_verified: true,
    manifest_revisions: { l1: 2, l2: 3, l3: 4 },
    source_trust: 'trusted',
    installed_at: 333,
  })
  const local = record({
    id: 'dsc-local',
    manifest: manifestOf('dsc-local'),
    source_type: 'local',
    installed_at: 444,
  })
  assert.deepEqual(await writePluginRecords([freshOuter, legacyAwesome, completeInner, local]), {
    ok: true,
  })
  const loaded = await loadPluginRecords()
  assert.equal(loaded.problem, null)
  assert.deepEqual(
    loaded.records.map((item) => item.id).sort(),
    ['dsc-alpha', 'dsc-beta', 'dsc-local', 'dsc-provider-switch']
  )
  const byId = new Map(loaded.records.map((item) => [item.id, item]))
  const outerBack = byId.get('dsc-provider-switch')
  assert.ok(outerBack)
  assert.equal(outerBack.source_type, 'outer')
  assert.equal(outerBack.source_url, freshOuter.source_url)
  assert.equal(outerBack.data_base, freshOuter.data_base)
  assert.equal(outerBack.plugin_base, freshOuter.plugin_base)
  assert.equal(outerBack.enabled, true)
  assert.equal(outerBack.code, freshOuter.code)
  for (const key of legacyKeys) {
    assert.equal(Object.hasOwn(outerBack, key), false, key)
  }
  assert.equal(isLegacyInstallRecord(outerBack), false)
  const outerView = viewOf(outerBack)
  assert.equal(Object.hasOwn(outerView, 'verificationMissing'), false)
  assert.equal(isLegacyInstall(outerView), false)
  const legacyBack = byId.get('dsc-alpha')
  assert.ok(legacyBack)
  assert.equal(legacyBack.source_type, 'awesome')
  assert.equal(isLegacyInstallRecord(legacyBack), true)
  assert.equal(isLegacyInstall(viewOf(legacyBack)), true)
  for (const key of legacyKeys) {
    assert.equal(Object.hasOwn(legacyBack, key), false, key)
  }
  const innerBack = byId.get('dsc-beta')
  assert.ok(innerBack)
  assert.equal(innerBack.catalog_verified, true)
  assert.equal(innerBack.meta_verified, true)
  assert.deepEqual(innerBack.manifest_revisions, { l1: 2, l2: 3, l3: 4 })
  assert.equal(innerBack.source_trust, 'trusted')
  assert.equal(isLegacyInstallRecord(innerBack), false)
  assert.equal(isLegacyInstall(viewOf(innerBack)), false)
  const localBack = byId.get('dsc-local')
  assert.ok(localBack)
  assert.equal(localBack.source_type, 'local')
  assert.equal(isLegacyInstallRecord(localBack), false)
  assert.equal(isLegacyInstall(viewOf(localBack)), false)
  const reloaded = await loadPluginRecords()
  assert.equal(reloaded.problem, null)
  const outerReloaded = reloaded.records.find((item) => item.id === 'dsc-provider-switch')
  assert.ok(outerReloaded)
  assert.equal(isLegacyInstallRecord(outerReloaded), false)
})
