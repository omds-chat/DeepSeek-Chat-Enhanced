/**
 * 离线用例：已落盘的 streaming 回复在重载会话时按来源收尾。
 * Node 没有 IndexedDB，这里用最小假实现接管全局 indexedDB，覆盖 store 的实际读写路径。
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { AssistantMessage, Session, UserMessage } from './types.js'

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
  advance(): void {}
  continue(): void {}
  continuePrimaryKey(): void {}
}

class FakeIndex {
  readonly isFakeIndex = true
}

type FakeStoreState = { records: unknown[]; indexNames: FakeNameList }

class FakeObjectStore {
  constructor(
    private readonly db: FakeDatabase,
    private readonly storeName: string,
    private readonly tx: FakeIdbTransaction | null
  ) {}

  private state(): FakeStoreState {
    const store = this.db.stores.get(this.storeName)
    if (!store) {
      throw new Error('fake IndexedDB store is missing: ' + this.storeName)
    }
    return store
  }

  get indexNames(): FakeNameList {
    return this.state().indexNames
  }

  createIndex(name: string): FakeIndex {
    this.state().indexNames.push(name)
    return new FakeIndex()
  }

  private request(fill: () => unknown): FakeIdbRequest {
    if (!this.tx) {
      throw new Error('fake IndexedDB store has no transaction')
    }
    return this.tx.request(fill)
  }

  put(value: unknown): FakeIdbRequest {
    return this.request(() => {
      const records = this.state().records
      const id = (value as { id?: unknown }).id
      const existing = records.findIndex((record) => (record as { id?: unknown }).id === id)
      if (existing >= 0) {
        records[existing] = value
      } else {
        records.push(value)
      }
      return id
    })
  }

  add(value: unknown): FakeIdbRequest {
    return this.request(() => {
      const records = this.state().records
      const id = (value as { id?: unknown }).id
      if (records.some((record) => (record as { id?: unknown }).id === id)) {
        throw new Error('fake IndexedDB duplicate key: ' + String(id))
      }
      records.push(value)
      return id
    })
  }

  get(key: unknown): FakeIdbRequest {
    return this.request(() => {
      const record = this.state().records.find((item) => (item as { id?: unknown }).id === key)
      return record === undefined ? undefined : structuredClone(record)
    })
  }

  getAll(): FakeIdbRequest {
    return this.request(() => structuredClone(this.state().records))
  }

  openCursor(): FakeIdbRequest {
    const cursorAt = (index: number): unknown => {
      const records = this.state().records
      if (index >= records.length) {
        return null
      }
      return {
        value: structuredClone(records[index]),
        continue: () => this.request(() => cursorAt(index + 1)),
      }
    }
    return this.request(() => cursorAt(0))
  }

  delete(key: unknown): FakeIdbRequest {
    return this.request(() => {
      const records = this.state().records
      const existing = records.findIndex((record) => (record as { id?: unknown }).id === key)
      if (existing >= 0) {
        records.splice(existing, 1)
      }
      return undefined
    })
  }

  clear(): FakeIdbRequest {
    return this.request(() => {
      this.state().records.length = 0
      return undefined
    })
  }
}

class FakeIdbTransaction extends FakeEmitter {
  error: unknown = null
  readonly objectStoreNames: FakeNameList
  private readonly objects = new Map<string, FakeObjectStore>()
  private pending = 0
  private completed = false

  constructor(
    private readonly db: FakeDatabase,
    names: FakeNameList
  ) {
    super()
    this.objectStoreNames = names
  }

  objectStore(name: string): FakeObjectStore {
    const cached = this.objects.get(name)
    if (cached) {
      return cached
    }
    const store = new FakeObjectStore(this.db, name, this)
    this.objects.set(name, store)
    return store
  }

  request(fill: () => unknown): FakeIdbRequest {
    const request = new FakeIdbRequest()
    request.transaction = this
    this.pending += 1
    queueMicrotask(() => {
      try {
        request.result = fill()
        request.emit('success', { target: request })
      } catch (error) {
        request.error = error
        request.emit('error', { target: request })
      }
      this.pending -= 1
      if (this.pending === 0) {
        queueMicrotask(() => {
          if (this.pending === 0 && !this.completed) {
            this.completed = true
            this.emit('complete', {})
          }
        })
      }
    })
    return request
  }

  abort(): void {
    this.emit('abort', {})
  }
}

class FakeDatabase extends FakeEmitter {
  version = 0
  readonly stores = new Map<string, FakeStoreState>()

  get objectStoreNames(): FakeNameList {
    return new FakeNameList(...this.stores.keys())
  }

  createObjectStore(name: string): FakeObjectStore {
    this.stores.set(name, { records: [], indexNames: new FakeNameList() })
    return new FakeObjectStore(this, name, null)
  }

  transaction(names: string | readonly string[]): FakeIdbTransaction {
    const list = typeof names === 'string' ? [names] : names
    return new FakeIdbTransaction(this, new FakeNameList(...list))
  }

  close(): void {}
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
        if (db.version < version) {
          const oldVersion = db.version
          db.version = version
          request.result = db
          request.transaction = new FakeIdbTransaction(db, new FakeNameList(...db.stores.keys()))
          request.emit('upgradeneeded', { oldVersion, newVersion: version, target: request })
          request.transaction = null
        }
        request.result = db
        request.emit('success', { target: request })
      } catch (error) {
        request.error = error
        request.emit('error', { target: request })
      }
    })
    return request
  }
}

const originalGlobals = new Map<string, PropertyDescriptor | undefined>()
const installGlobal = (name: string, value: unknown): void => {
  if (!originalGlobals.has(name)) {
    originalGlobals.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
  }
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
}
const entries = new Map<string, string>()
installGlobal('indexedDB', new FakeIndexedDB())
installGlobal('IDBRequest', FakeIdbRequest)
installGlobal('IDBDatabase', FakeDatabase)
installGlobal('IDBTransaction', FakeIdbTransaction)
installGlobal('IDBObjectStore', FakeObjectStore)
installGlobal('IDBIndex', FakeIndex)
installGlobal('IDBCursor', FakeCursor)
installGlobal('localStorage', {
  get length() {
    return entries.size
  },
  clear: () => entries.clear(),
  getItem: (key: string) => entries.get(key) ?? null,
  key: (index: number) => Array.from(entries.keys())[index] ?? null,
  removeItem: (key: string) => entries.delete(key),
  setItem: (key: string, value: string) => {
    entries.set(key, String(value))
  },
})
installGlobal('navigator', { language: 'zh-CN' })
const host = globalThis as unknown as Record<string, unknown>
host.__API_ORIGIN__ = 'https://api.example.com'
host.document = { visibilityState: 'visible' }

const { loadSession, saveSession } = await import('./db.js')
const { initChat, replaceHistory, removeSession, selectSession, useChatStore } = await import(
  './store.js'
)
const { openSlotPage, returnToChat, usePluginView } = await import(
  '../../components/plugins/pluginViewState.js'
)

const T = 1_000_000
const providerId = 'provider-streaming-reload'
const legacyId = 'legacy-streaming-reload'

const user: UserMessage = {
  id: 'u1',
  role: 'user',
  content: '提问',
  files: [],
  createdAt: T,
}
const providerSnapshot = {
  sourceId: 'gateway',
  label: 'Gateway',
  format: 'openai-chat' as const,
  model: 'vendor/reasoning-7',
}
const providerReply: AssistantMessage = {
  id: 'a1',
  role: 'assistant',
  createdAt: T + 1,
  model: 'vendor/reasoning-7',
  prefix: false,
  status: 'streaming',
  stopReason: 'refusal',
  provider: providerSnapshot,
  blocks: [
    { type: 'thinking', thinking: '已到达的思考', startedAt: T + 100 },
    { type: 'text', text: '已到达的正文' },
  ],
}
const legacyReply: AssistantMessage = {
  id: 'a1',
  role: 'assistant',
  createdAt: T + 1,
  model: 'deepseek-flash',
  prefix: true,
  status: 'streaming',
  stopReason: 'refusal',
  blocks: [
    { type: 'thinking', thinking: '内置直连思考', startedAt: T + 100 },
    { type: 'text', text: '内置直连正文' },
  ],
}
const storedSession = (id: string, reply: AssistantMessage): Session => ({
  id,
  title: '重载用例',
  createdAt: T,
  updatedAt: T + 500,
  messages: [user, reply],
})

const waitFor = async (check: () => Promise<boolean> | boolean, label: string): Promise<void> => {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    if (await check()) {
      return
    }
    await new Promise((resolve) => setImmediate(resolve))
  }
  throw new Error('condition not reached: ' + label)
}

before(async () => {
  await saveSession(storedSession(providerId, providerReply))
  await saveSession(storedSession(legacyId, legacyReply))
  await initChat()
  assert.equal(useChatStore.getState().ready, true)
  assert.deepEqual(
    useChatStore
      .getState()
      .sessions.map((session) => session.id)
      .sort(),
    [legacyId, providerId].sort()
  )
})

after(() => {
  useChatStore.setState({
    ready: false,
    initError: false,
    importingHistory: false,
    sessions: [],
    sessionCache: {},
    sessionLoadErrors: {},
    sessionSaveErrors: {},
    activeId: null,
    streaming: {},
  })
})

test('重载已存的 streaming 供应端点 refusal：按 stopped 收尾并保留正文与思考，且回写已停止状态', async () => {
  selectSession(providerId)
  await waitFor(
    () => useChatStore.getState().sessionCache[providerId] !== undefined,
    'provider session loaded'
  )
  const reply = useChatStore.getState().sessionCache[providerId]?.messages.at(-1)
  assert.ok(reply?.role === 'assistant')
  assert.equal(reply.status, 'stopped')
  assert.equal(reply.prefix, false)
  assert.equal(reply.stopReason, 'refusal')
  assert.equal(reply.model, 'vendor/reasoning-7')
  assert.deepEqual(reply.provider, providerSnapshot)
  assert.deepEqual(reply.blocks, [
    { type: 'thinking', thinking: '已到达的思考', startedAt: T + 100, endedAt: T + 500 },
    { type: 'text', text: '已到达的正文' },
  ])

  await waitFor(async () => {
    const stored = await loadSession(providerId)
    const storedReply = stored?.messages.at(-1)
    return (
      storedReply?.role === 'assistant' &&
      storedReply.status === 'stopped' &&
      storedReply.blocks.length === 2
    )
  }, 'settled provider session persisted')
  const stored = await loadSession(providerId)
  const storedReply = stored?.messages.at(-1)
  assert.ok(storedReply?.role === 'assistant')
  assert.equal(storedReply.status, 'stopped')
  assert.deepEqual(storedReply.blocks, reply.blocks)
})

test('重载已存的 streaming 内置直连 refusal：仍按 legacy 规则丢弃普通正文与思考', async () => {
  selectSession(legacyId)
  await waitFor(
    () => useChatStore.getState().sessionCache[legacyId] !== undefined,
    'legacy session loaded'
  )
  const reply = useChatStore.getState().sessionCache[legacyId]?.messages.at(-1)
  assert.ok(reply?.role === 'assistant')
  assert.equal(reply.status, 'stopped')
  assert.equal(reply.prefix, true)
  assert.equal(reply.stopReason, 'refusal')
  assert.equal(reply.provider, undefined)
  assert.deepEqual(reply.blocks, [])
})

test('删除非活动会话不关闭根作用域的插件页面', async () => {
  useChatStore.setState({ activeId: null })
  openSlotPage({ slot: 'nav.panel', pluginId: 'dsc-root', id: 'board' })
  try {
    assert.equal(await removeSession(legacyId), true)
    assert.equal(useChatStore.getState().activeId, null)
    assert.deepEqual(usePluginView.getState().activePanelId, {
      slot: 'nav.panel',
      pluginId: 'dsc-root',
      id: 'board',
    })
  } finally {
    returnToChat()
  }
})

test('删除活动会话会把主区插件页一并退回会话', async () => {
  useChatStore.setState({ activeId: providerId })
  openSlotPage({ slot: 'conversation.tabs', pluginId: 'dsc-tab', id: 'notes' })
  assert.equal(await removeSession(providerId), true)
  assert.equal(useChatStore.getState().activeId, null)
  assert.equal(usePluginView.getState().activePanelId, null)
})

test('替换历史清空会话时无条件关闭主区插件页', async () => {
  openSlotPage({ slot: 'nav.panel', pluginId: 'dsc-root', id: 'board' })
  assert.equal(await replaceHistory(async () => {}), 0)
  assert.equal(useChatStore.getState().activeId, null)
  assert.equal(usePluginView.getState().activePanelId, null)
})
