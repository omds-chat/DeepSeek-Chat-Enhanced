/**
 * 离线用例：主聊天供应端点路由只在显式设置启用后生效，其余情况保持旧 streamMessage。
 * 用假引擎、假事件流与内存 fetch 桩覆盖成功/标题/就绪等待/停止/错误归类/附件与搜索拒绝/禁续写；
 * IndexedDB 不可用时 store 的落盘失败被既有错误处理吞掉，只验证内存回复与调用面。
 */
import assert from 'node:assert/strict'
import { after, afterEach, beforeEach, test } from 'node:test'
import { registerRequestPatchSource } from '../../components/dsc-core/request-patch.js'
import type { CoreSourceDescriptor } from '../../components/dsc-core/source-catalog.js'
import type {
  CoreSourceStreamEvent,
  CoreTextGeneratePayload,
} from '../../components/dsc-core/sources.js'
import type { HostProviderTextResult } from '../../components/dsc-plugin-engine/providerRun.js'
import type { ChatProviderSettings } from '../settings.js'
import type { MainChatProviderEngine } from './providerRuntime.js'
import type { AssistantMessage, FileAttachment, Message, Session, UserMessage } from './types.js'

const API_ORIGIN = 'https://api.example.com'
const host = globalThis as unknown as Record<string, unknown>
host.__API_ORIGIN__ = API_ORIGIN

const createStorage = (): Storage => {
  const entries = new Map<string, string>()
  return {
    get length() {
      return entries.size
    },
    clear: () => entries.clear(),
    getItem: (key) => entries.get(key) ?? null,
    key: (index) => Array.from(entries.keys())[index] ?? null,
    removeItem: (key) => entries.delete(key),
    setItem: (key, value) => {
      entries.set(key, String(value))
    },
  }
}

const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
const originalFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
const originalRaf = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame')
const originalCancelRaf = Object.getOwnPropertyDescriptor(globalThis, 'cancelAnimationFrame')
// eslint-disable-next-line no-console
const originalConsoleError = console.error

const installFrame = (): void => {
  let nextId = 0
  const timers = new Map<number, ReturnType<typeof setTimeout>>()
  host.requestAnimationFrame = (callback: (time: number) => void) => {
    const id = ++nextId
    timers.set(
      id,
      setTimeout(() => {
        timers.delete(id)
        callback(Date.now())
      }, 0)
    )
    return id
  }
  host.cancelAnimationFrame = (id: number) => {
    const timer = timers.get(id)
    if (timer !== undefined) {
      clearTimeout(timer)
      timers.delete(id)
    }
  }
}

const installRuntime = (): void => {
  Object.defineProperty(globalThis, 'localStorage', {
    value: createStorage(),
    configurable: true,
    writable: true,
  })
  Object.defineProperty(globalThis, 'navigator', {
    value: { language: 'zh-CN' },
    configurable: true,
    writable: true,
  })
}

installRuntime()
host.document = { visibilityState: 'visible' }
installFrame()
// eslint-disable-next-line no-console
console.error = () => {}

const { useChatStore, sendMessage, stopReply, regenerateReply, continueReply } =
  await import('./store.js')
const { useSettings, setChatProvider, DEFAULT_CHAT_PROVIDER } = await import('../settings.js')
const { useDrafts } = await import('./drafts.js')
const { useUploads } = await import('../attachments.js')
const { setProviderEngineLoader } = await import('./providerRuntime.js')
const { describeReply } = await import('./describe.js')
const { canContinueReply } = await import('./reply.js')
const { canContinueProviderReply, PROVIDER_CHAT_CONTINUATION_PROMPT } = await import(
  './providerChat.js'
)
const { translate } = await import('../../i18n/index.js')

const T = 1_000_000

type FetchCall = { readonly url: string; readonly init: RequestInit | undefined }
let fetchCalls: FetchCall[] = []
let fetchHandler: (url: string, init: RequestInit | undefined) => Promise<Response> = async () => {
  throw new Error('unexpected fetch')
}

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  fetchCalls.push({ url, init })
  return await fetchHandler(url, init)
}) as typeof fetch

const nextTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

const waitForIdle = async (sessionId: string): Promise<void> => {
  for (let attempt = 0; attempt < 400; attempt++) {
    if (useChatStore.getState().streaming[sessionId] === undefined) {
      return
    }
    await nextTurn()
  }
  throw new Error('chat stream did not settle')
}

const waitFor = async (check: () => boolean, label: string): Promise<void> => {
  for (let attempt = 0; attempt < 400; attempt++) {
    if (check()) {
      return
    }
    await nextTurn()
  }
  throw new Error('condition not reached: ' + label)
}

const deferred = <T>() => {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

const gatewaySource: CoreSourceDescriptor = {
  id: 'gateway',
  label: 'Gateway',
  format: 'openai-chat',
  baseUrl: 'https://gateway.example.com',
  capabilities: ['text.generate', 'models.list'],
}

async function* fromArray<T>(items: readonly T[]): AsyncGenerator<T> {
  for (const item of items) {
    await Promise.resolve()
    yield item
  }
}

type RecordedProviderCall = {
  readonly sourceId: string
  readonly payload: CoreTextGeneratePayload
  readonly signal: AbortSignal | undefined
}

type FakeEngineOptions = {
  readonly sources?: CoreSourceDescriptor[]
  readonly ready?: () => Promise<void>
  readonly run?: (
    call: RecordedProviderCall,
    source: CoreSourceDescriptor
  ) => Promise<HostProviderTextResult>
}

const createFakeEngine = (options: FakeEngineOptions = {}) => {
  const calls: RecordedProviderCall[] = []
  const sources = options.sources ?? [gatewaySource]
  let readyCalls = 0
  const engine: MainChatProviderEngine = {
    providersReady: () => {
      readyCalls += 1
      return options.ready ? options.ready() : Promise.resolve()
    },
    sourceRegistry: () =>
      ({ sources }) as unknown as ReturnType<MainChatProviderEngine['sourceRegistry']>,
    hostProviderText: async (sourceId, payload, requestOptions) => {
      const source = sources.find((item) => item.id === sourceId)
      if (source === undefined) {
        throw new Error('fake engine: source missing at invocation')
      }
      const call: RecordedProviderCall = { sourceId, payload, signal: requestOptions?.signal }
      calls.push(call)
      if (options.run !== undefined) {
        return await options.run(call, source)
      }
      return {
        source,
        events: fromArray<CoreSourceStreamEvent>([
          { type: 'text', text: 'ok' },
          { type: 'end', stopReason: 'end_turn' },
        ]),
      }
    },
  }
  return {
    engine,
    calls,
    get readyCalls() {
      return readyCalls
    },
  }
}

const installFakeEngine = (options: FakeEngineOptions = {}) => {
  const fake = createFakeEngine(options)
  setProviderEngineLoader(async () => fake.engine)
  return fake
}

const provider = (overrides: Partial<ChatProviderSettings> = {}): ChatProviderSettings => ({
  mode: 'provider',
  experimental: true,
  sourceId: 'gateway',
  model: 'gpt-x',
  ...overrides,
})

const enableProvider = (sourceId = 'gateway', model = 'gpt-x'): void => {
  assert.equal(setChatProvider(provider({ sourceId, model })), true)
}

const seedDraft = (text: string): void => {
  useDrafts.setState({ drafts: new Map([[null, { text, attachments: [] }]]) })
}

const sendAndWait = async (text: string): Promise<string> => {
  seedDraft(text)
  assert.equal(sendMessage(null), true)
  const sessionId = useChatStore.getState().activeId
  assert.ok(sessionId)
  await waitForIdle(sessionId)
  return sessionId
}

const sessionOf = (id: string): Session => {
  const session = useChatStore.getState().sessionCache[id]
  assert.ok(session, 'session must be cached')
  return session
}

const latestAssistant = (session: Session): AssistantMessage => {
  const reply = session.messages.at(-1)
  assert.ok(reply?.role === 'assistant')
  return reply
}

const replyText = (reply: AssistantMessage): string =>
  reply.blocks.map((block) => (block.type === 'text' ? block.text : '')).join('')

const legacySse = [
  'event: message_start',
  'data: {"type":"message_start","message":{"id":"msg-1","model":"deepseek-flash"}}',
  '',
  'event: content_block_start',
  'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
  '',
  'event: content_block_delta',
  'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"旧路径回答"}}',
  '',
  'event: content_block_stop',
  'data: {"type":"content_block_stop","index":0}',
  '',
  'event: message_delta',
  'data: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null}}',
  '',
  'event: message_stop',
  'data: {"type":"message_stop"}',
  '',
  '',
].join('\n')

const legacyResponse = (): Response =>
  new Response(legacySse, { status: 200, headers: { 'content-type': 'text/event-stream' } })

const fileOf = (id = 'file-local-1'): FileAttachment => ({
  id,
  serverId: 'file-api-1',
  imageSizeChecked: true,
  name: 'picture.png',
  size: 12,
  isImage: true,
  mimeType: 'image/png',
})

const userOf = (id: string, content: string, files: FileAttachment[] = []): UserMessage => ({
  id,
  role: 'user',
  content,
  files,
  createdAt: T,
})

const legacyAssistantOf = (id: string, content = '旧回答'): AssistantMessage => ({
  id,
  role: 'assistant',
  createdAt: T,
  model: 'deepseek-flash',
  prefix: true,
  status: 'done',
  stopReason: 'end_turn',
  blocks: [{ type: 'text', text: content }],
})

const seedSession = (session: Session): void => {
  useChatStore.setState((state) => ({
    sessionCache: { ...state.sessionCache, [session.id]: session },
    sessions: [
      ...state.sessions,
      {
        id: session.id,
        title: session.title,
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
      },
    ],
    activeId: session.id,
  }))
}

const seedMessages = (id: string, messages: Message[], title = '已有标题'): Session => ({
  id,
  title,
  createdAt: T,
  updatedAt: T,
  messages,
})

beforeEach(() => {
  installRuntime()
  fetchCalls = []
  fetchHandler = async () => {
    throw new Error('unexpected fetch')
  }
  ;(host.document as { visibilityState: string }).visibilityState = 'visible'
  useChatStore.setState({
    ready: true,
    initError: false,
    importingHistory: false,
    sessions: [],
    sessionCache: {},
    sessionLoadErrors: {},
    sessionSaveErrors: {},
    activeId: null,
    streaming: {},
  })
  useDrafts.setState({ drafts: new Map() })
  useUploads.setState({ tasks: {} })
  useSettings.setState({
    apiKey: 'sk-host-secret',
    search: false,
    thinking: false,
    locale: 'zh-CN',
    location: null,
    allowLanHttp: false,
    chatProvider: { ...DEFAULT_CHAT_PROVIDER },
  })
  setProviderEngineLoader(async () => null)
})

afterEach(() => {
  const frames = { ...useChatStore.getState().streaming }
  for (const controller of Object.values(frames)) {
    controller.abort()
  }
})

after(() => {
  // eslint-disable-next-line no-console
  console.error = originalConsoleError
  setProviderEngineLoader(null)
  if (originalLocalStorage) {
    Object.defineProperty(globalThis, 'localStorage', originalLocalStorage)
  } else {
    Reflect.deleteProperty(globalThis, 'localStorage')
  }
  for (const [name, descriptor] of [
    ['navigator', originalNavigator],
    ['fetch', originalFetch],
    ['document', originalDocument],
    ['requestAnimationFrame', originalRaf],
    ['cancelAnimationFrame', originalCancelRaf],
  ] as const) {
    if (descriptor) {
      Object.defineProperty(globalThis, name, descriptor)
    } else {
      Reflect.deleteProperty(globalThis, name)
    }
  }
})

test('默认 legacy、实验关、模式 legacy 或缺模型时仍调用旧 streamMessage 且不触碰供应端点运行时', async () => {
  const fake = createFakeEngine()
  let loaderCalls = 0
  setProviderEngineLoader(async () => {
    loaderCalls += 1
    return fake.engine
  })
  fetchHandler = async () => legacyResponse()
  const cases: ChatProviderSettings[] = [
    { ...DEFAULT_CHAT_PROVIDER },
    provider({ experimental: false }),
    provider({ mode: 'legacy' }),
    provider({ model: '   ' }),
  ]
  for (const chatProvider of cases) {
    useSettings.setState({ chatProvider: { ...chatProvider } })
    const before = fetchCalls.length
    seedDraft('旧路径提问')
    assert.equal(sendMessage(null), true)
    const sessionId = useChatStore.getState().activeId
    assert.ok(sessionId)
    await waitForIdle(sessionId)
    assert.equal(fetchCalls.length, before + 1)
    const call = fetchCalls.at(-1)
    assert.ok(call)
    assert.equal(call.url, `${API_ORIGIN}/anthropic/v1/messages`)
    assert.equal(call.init?.method, 'POST')
    assert.ok(call.init?.signal instanceof AbortSignal)
    const headers = new Headers(call.init?.headers)
    assert.equal(headers.get('x-api-key'), 'sk-host-secret')
    assert.equal(headers.get('content-type'), 'application/json')
    const body = JSON.parse(String(call.init?.body)) as Record<string, unknown>
    assert.equal(body.model, 'deepseek-flash')
    assert.equal(body.stream, true)
    assert.equal(body.system, '该助手为 DeepSeek-Chat-Enhanced。')
    assert.deepEqual(body.thinking, { type: 'disabled' })
    assert.deepEqual(body.safety_check, { level: 'high' })
    assert.deepEqual(body.tools, [{ type: 'deepseek_read_url', name: 'deepseek_read_url' }])
    assert.deepEqual(body.title, { enabled: true })
    const reply = latestAssistant(sessionOf(sessionId))
    assert.equal(reply.status, 'done')
    assert.equal(reply.model, 'deepseek-flash')
    assert.equal(reply.provider, undefined)
    assert.equal(reply.prefix, true)
    assert.equal(replyText(reply), '旧路径回答')
  }
  assert.equal(loaderCalls, 0)
  assert.equal(fake.calls.length, 0)
})

test('显式开启并选择 openai source 时走 hostProviderText：不发旧 fetch、并入思考与文本、记录来源并本地兜底标题', async () => {
  enableProvider('gateway', ' gpt-x ')
  const fake = installFakeEngine({
    run: async (_call, source) => ({
      source,
      events: fromArray<CoreSourceStreamEvent>([
        { type: 'thinking', text: '先想' },
        { type: 'text', text: '你' },
        { type: 'text', text: '好' },
        { type: 'end', stopReason: 'end_turn' },
      ]),
    }),
  })
  seedDraft('  第一行  问题 \n第二行')
  assert.equal(sendMessage(null), true)
  const sessionId = useChatStore.getState().activeId
  assert.ok(sessionId)
  await waitForIdle(sessionId)
  assert.equal(fetchCalls.length, 0)
  assert.equal(fake.readyCalls, 1)
  assert.equal(fake.calls.length, 1)
  const call = fake.calls[0]
  assert.ok(call)
  assert.equal(call.sourceId, 'gateway')
  assert.ok(call.signal instanceof AbortSignal)
  assert.equal(call.payload.model, 'gpt-x')
  assert.equal(call.payload.system, '该助手为 DeepSeek-Chat-Enhanced。')
  for (const field of ['thinking', 'search', 'title', 'tools', 'safety_check']) {
    assert.equal(Object.hasOwn(call.payload, field), false, field)
  }
  assert.deepEqual(call.payload.messages.at(-1), {
    role: 'user',
    content: '第一行  问题 \n第二行',
  })
  assert.equal(
    call.payload.messages.some((message) => message.role === 'latest_reminder'),
    true
  )
  const session = sessionOf(sessionId)
  assert.equal(session.title, '第一行 问题')
  const reply = latestAssistant(session)
  assert.equal(reply.status, 'done')
  assert.equal(reply.prefix, false)
  assert.equal(reply.model, 'gpt-x')
  assert.deepEqual(reply.provider, {
    sourceId: 'gateway',
    label: 'Gateway',
    format: 'openai-chat',
    model: 'gpt-x',
  })
  assert.equal(reply.thinking, undefined)
  assert.equal(reply.search, undefined)
  assert.equal(reply.stopReason, 'end_turn')
  assert.equal(Object.hasOwn(reply, 'error'), false)
  assert.equal(Object.hasOwn(reply, 'usage'), false)
  assert.equal(Object.hasOwn(reply, 'stopDetails'), false)
  assert.equal(typeof reply.latestReminder, 'string')
  assert.equal(canContinueReply(reply), false)
  assert.equal(reply.blocks.length, 2)
  const thinking = reply.blocks[0]
  assert.equal(thinking?.type, 'thinking')
  if (thinking?.type === 'thinking') {
    assert.equal(thinking.thinking, '先想')
    assert.equal(typeof thinking.startedAt, 'number')
    assert.equal(typeof thinking.endedAt, 'number')
    assert.equal(Object.hasOwn(thinking, 'signature'), false)
  }
  assert.deepEqual(reply.blocks[1], { type: 'text', text: '你好' })
  assert.equal(JSON.stringify(reply).includes('sk-host-secret'), false)
})

test('供应端点的 title 事件写入首个非空标题并跳过本地兜底，后续 title 不覆盖', async () => {
  enableProvider()
  installFakeEngine({
    run: async (_call, source) => ({
      source,
      events: fromArray<CoreSourceStreamEvent>([
        { type: 'title', title: '  服务端标题  ' },
        { type: 'title', title: '第二个标题' },
        { type: 'text', text: '正文' },
        { type: 'end', stopReason: 'end_turn' },
      ]),
    }),
  })
  const sessionId = await sendAndWait('本地提问标题')
  assert.equal(sessionOf(sessionId).title, '服务端标题')
  assert.equal(latestAssistant(sessionOf(sessionId)).provider?.label, 'Gateway')
  assert.equal(fetchCalls.length, 0)
})

test('发送前等待 providersReady；就绪前不调用 hostProviderText，就绪后正常完成', async () => {
  enableProvider()
  const gate = deferred<undefined>()
  const fake = installFakeEngine({ ready: () => gate.promise })
  seedDraft('等待就绪')
  assert.equal(sendMessage(null), true)
  const sessionId = useChatStore.getState().activeId
  assert.ok(sessionId)
  await waitFor(() => fake.readyCalls === 1, 'providersReady called')
  assert.equal(fake.calls.length, 0)
  assert.ok(useChatStore.getState().streaming[sessionId])
  assert.equal(latestAssistant(sessionOf(sessionId)).status, 'pending')
  gate.resolve(undefined)
  await waitForIdle(sessionId)
  assert.equal(fake.calls.length, 1)
  const reply = latestAssistant(sessionOf(sessionId))
  assert.equal(reply.status, 'done')
  assert.equal(replyText(reply), 'ok')
  assert.equal(fetchCalls.length, 0)
})

test('未安装引擎或生效 source 不存在、格式不支持、缺 text.generate 时给 source-unavailable，不静默回退旧路径', async () => {
  fetchHandler = async () => legacyResponse()
  enableProvider()
  const cases: Array<() => ReturnType<typeof createFakeEngine> | null> = [
    () => null,
    () => createFakeEngine({ sources: [{ ...gatewaySource, id: 'other' }] }),
    () => createFakeEngine({ sources: [{ ...gatewaySource, format: 'anthropic-messages' }] }),
    () => createFakeEngine({ sources: [{ ...gatewaySource, capabilities: ['models.list'] }] }),
  ]
  for (const make of cases) {
    const fake = make()
    setProviderEngineLoader(async () => fake?.engine ?? null)
    const sessionId = await sendAndWait('不可用时提问')
    assert.equal(fetchCalls.length, 0)
    assert.equal(fake?.calls.length ?? 0, 0)
    const reply = latestAssistant(sessionOf(sessionId))
    assert.equal(reply.status, 'error')
    assert.equal(reply.prefix, false)
    assert.equal(reply.error?.kind, 'provider')
    assert.equal(reply.error?.code, 'source-unavailable')
    assert.equal(reply.error?.message, '')
    assert.equal(reply.error?.sourceId, 'gateway')
    assert.equal(JSON.stringify(reply).includes('no registered endpoint'), false)
    assert.deepEqual(reply.provider, {
      sourceId: 'gateway',
      label: 'gateway',
      format: 'openai-chat',
      model: 'gpt-x',
    })
    const notice = describeReply(reply)
    assert.deepEqual(notice, { text: translate('replyProviderUnavailable') })
    assert.equal(notice?.action, undefined)
  }
})

test('停止生成时供应端点流按 stopped 收尾并保留已到达文本，不留下无限 pending', async () => {
  enableProvider()
  installFakeEngine({
    run: async (call, source) => {
      const callSignal = call.signal
      if (callSignal === undefined) {
        throw new Error('provider call must pass an AbortSignal')
      }
      const signal: AbortSignal = callSignal
      async function* events(): AsyncGenerator<CoreSourceStreamEvent> {
        yield { type: 'text', text: '已到达' }
        await new Promise<never>((_, reject) => {
          if (signal.aborted) {
            reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
            return
          }
          signal.addEventListener(
            'abort',
            () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError')),
            { once: true }
          )
        })
      }
      return { source, events: events() }
    },
  })
  seedDraft('停止测试')
  assert.equal(sendMessage(null), true)
  const sessionId = useChatStore.getState().activeId
  assert.ok(sessionId)
  await waitFor(
    () => latestAssistant(sessionOf(sessionId)).blocks.some((block) => block.type === 'text'),
    'first text block'
  )
  stopReply(sessionId)
  await waitForIdle(sessionId)
  const reply = latestAssistant(sessionOf(sessionId))
  assert.equal(reply.status, 'stopped')
  assert.equal(reply.prefix, false)
  assert.equal(replyText(reply), '已到达')
  assert.equal(Object.hasOwn(reply, 'error'), false)
  assert.equal(fetchCalls.length, 0)
})

test('停止生成时 providersReady 仍未完成也立即 stopped，不等待未就绪的引擎', async () => {
  enableProvider()
  const never = new Promise<void>(() => {})
  const fake = installFakeEngine({ ready: () => never })
  seedDraft('等待中停止')
  assert.equal(sendMessage(null), true)
  const sessionId = useChatStore.getState().activeId
  assert.ok(sessionId)
  await waitFor(() => fake.readyCalls === 1, 'providersReady pending')
  stopReply(sessionId)
  await waitForIdle(sessionId)
  const reply = latestAssistant(sessionOf(sessionId))
  assert.equal(reply.status, 'stopped')
  assert.equal(reply.prefix, false)
  assert.deepEqual(reply.blocks, [])
  assert.equal(Object.hasOwn(reply, 'error'), false)
  assert.equal(fake.calls.length, 0)
  assert.equal(fetchCalls.length, 0)
})

test('供应端点错误按 classifyProviderChatError 归类且不保存 detail；流内失败保留已到内容', async () => {
  enableProvider()
  const secret = 'sk-upstream-detail-secret'
  const rejected = Object.assign(new Error('raw ' + secret), {
    name: 'HostProviderError',
    code: 'credential-rejected',
    sourceId: 'gateway',
    status: 401,
    detail: secret,
  })
  installFakeEngine({
    run: async () => {
      throw rejected
    },
  })
  const rejectedSession = await sendAndWait('凭证拒绝')
  const rejectedReply = latestAssistant(sessionOf(rejectedSession))
  assert.equal(rejectedReply.status, 'error')
  assert.equal(rejectedReply.prefix, false)
  assert.equal(rejectedReply.error?.kind, 'provider')
  assert.equal(rejectedReply.error?.code, 'credential-rejected')
  assert.equal(rejectedReply.error?.status, 401)
  assert.equal(rejectedReply.error?.sourceId, 'gateway')
  assert.equal(rejectedReply.error?.message, '')
  assert.equal(rejectedReply.error?.retryable, false)
  assert.equal(JSON.stringify(rejectedReply).includes(secret), false)
  const rejectedNotice = describeReply(rejectedReply)
  assert.deepEqual(rejectedNotice, { text: translate('replyProviderCredentialRejected') })
  assert.equal(rejectedNotice?.action, undefined)
  assert.equal(fetchCalls.length, 0)

  installFakeEngine({
    run: async (_call, source) => {
      async function* events(): AsyncGenerator<CoreSourceStreamEvent> {
        yield { type: 'thinking', text: '想法' }
        yield { type: 'text', text: '部分正文' }
        throw Object.assign(new Error(secret), {
          code: 'protocol-error',
          status: 429,
          detail: secret,
        })
      }
      return { source, events: events() }
    },
  })
  const partialSession = await sendAndWait('流内失败')
  const partialReply = latestAssistant(sessionOf(partialSession))
  assert.equal(partialReply.status, 'error')
  assert.equal(partialReply.prefix, false)
  assert.equal(partialReply.error?.kind, 'provider')
  assert.equal(partialReply.error?.code, 'rate-limited')
  assert.equal(partialReply.error?.status, 429)
  assert.equal(partialReply.error?.retryable, true)
  assert.equal(partialReply.error?.message, '')
  assert.equal(JSON.stringify(partialReply).includes(secret), false)
  assert.equal(replyText(partialReply), '部分正文')
  assert.equal(partialReply.blocks.length, 2)
  assert.deepEqual(describeReply(partialReply), { text: translate('replyProviderRateLimited') })
  assert.equal(fetchCalls.length, 0)

  installFakeEngine({
    run: async () => {
      throw new Error('Bearer ' + secret)
    },
  })
  const unknownSession = await sendAndWait('未知错误')
  const unknownReply = latestAssistant(sessionOf(unknownSession))
  assert.equal(unknownReply.error?.kind, 'provider')
  assert.equal(unknownReply.error?.code, 'unknown')
  assert.equal(unknownReply.error?.status, undefined)
  assert.equal(unknownReply.error?.message, '')
  assert.equal(JSON.stringify(unknownReply).includes(secret), false)
  const unknownNotice = describeReply(unknownReply)
  assert.deepEqual(unknownNotice, { text: translate('replyProviderRequestFailed') })
  assert.equal(unknownNotice?.action, undefined)
})

test('本轮提问或进入上下文的历史带附件时按 attachment-unsupported 拒绝，不加载引擎也不调用任何 fetch', async () => {
  enableProvider()
  let loaderCalls = 0
  const fake = createFakeEngine()
  setProviderEngineLoader(async () => {
    loaderCalls += 1
    return fake.engine
  })
  fetchHandler = async () => legacyResponse()
  const questionOnly = seedMessages('attachment-question', [
    userOf('u1', '带图提问', [fileOf()]),
    legacyAssistantOf('a1'),
  ])
  seedSession(questionOnly)
  regenerateReply(questionOnly.id, 'a1')
  await waitForIdle(questionOnly.id)
  const questionReply = latestAssistant(sessionOf(questionOnly.id))
  assert.equal(questionReply.status, 'error')
  assert.equal(questionReply.error?.code, 'attachment-unsupported')
  assert.equal(questionReply.prefix, false)
  assert.deepEqual(questionReply.blocks, [])
  assert.deepEqual(describeReply(questionReply), {
    text: translate('replyProviderAttachmentUnsupported'),
  })
  assert.equal(loaderCalls, 0)
  assert.equal(fake.calls.length, 0)
  assert.equal(fetchCalls.length, 0)

  const historyWithFiles = seedMessages('attachment-history', [
    userOf('u1', '旧问题带图', [fileOf('file-local-old')]),
    legacyAssistantOf('a1'),
    userOf('u2', '新问题纯文本'),
    legacyAssistantOf('a2'),
  ])
  seedSession(historyWithFiles)
  regenerateReply(historyWithFiles.id, 'a2')
  await waitForIdle(historyWithFiles.id)
  const historyReply = latestAssistant(sessionOf(historyWithFiles.id))
  assert.equal(historyReply.status, 'error')
  assert.equal(historyReply.error?.code, 'attachment-unsupported')
  assert.equal(historyReply.error?.sourceId, 'gateway')
  assert.deepEqual(historyReply.blocks, [])
  assert.equal(loaderCalls, 0)
  assert.equal(fake.calls.length, 0)
  assert.equal(fetchCalls.length, 0)
})

test('智能搜索开启时供应端点路径明确拒绝，不静默忽略开关也不回退旧路径', async () => {
  enableProvider()
  useSettings.setState({ search: true })
  const fake = installFakeEngine()
  const sessionId = await sendAndWait('带搜索的提问')
  const reply = latestAssistant(sessionOf(sessionId))
  assert.equal(reply.status, 'error')
  assert.equal(reply.error?.code, 'search-unsupported')
  assert.equal(fake.calls.length, 0)
  assert.equal(fetchCalls.length, 0)
  assert.deepEqual(describeReply(reply), { text: translate('replyProviderSearchUnsupported') })
})

test('供应端点正常完成的回复不可续写：canContinueReply 保持 false，continueReply 直接拒绝且不重复请求', async () => {
  enableProvider()
  const fake = installFakeEngine()
  const sessionId = await sendAndWait('首轮')
  const reply = latestAssistant(sessionOf(sessionId))
  assert.equal(canContinueReply(reply), false)
  assert.equal(canContinueProviderReply(reply), false)
  assert.equal(reply.status, 'done')
  continueReply(sessionId, reply.id)
  await nextTurn()
  await nextTurn()
  assert.equal(fake.calls.length, 1)
  assert.equal(fetchCalls.length, 0)
  const unchanged = latestAssistant(sessionOf(sessionId))
  assert.equal(unchanged.status, 'done')
  assert.equal(replyText(unchanged), 'ok')
})

test('供应端点中途失败后保留已到达正文与思考，可继续生成并以已到达正文为上下文重发', async () => {
  enableProvider()
  let call = 0
  const fake = installFakeEngine({
    run: async (_call, source) => {
      call += 1
      if (call === 1) {
        const broken = async function* (): AsyncGenerator<CoreSourceStreamEvent> {
          yield { type: 'thinking', text: '已有思考' }
          yield { type: 'text', text: '前半正文' }
          throw new Error('stream broke')
        }
        return { source, events: broken() }
      }
      return {
        source,
        events: fromArray<CoreSourceStreamEvent>([
          { type: 'thinking', text: '续写思考' },
          { type: 'text', text: '后半正文' },
          { type: 'end', stopReason: 'end_turn' },
        ]),
      }
    },
  })
  const sessionId = await sendAndWait('继续生成的提问')
  const failed = latestAssistant(sessionOf(sessionId))
  assert.equal(failed.status, 'error')
  assert.equal(failed.error?.kind, 'provider')
  assert.equal(failed.prefix, false)
  assert.equal(canContinueReply(failed), false)
  assert.equal(canContinueProviderReply(failed), true)
  assert.equal(replyText(failed), '前半正文')
  assert.deepEqual(failed.blocks.map((block) => block.type), ['thinking', 'text'])

  continueReply(sessionId, failed.id)
  await waitForIdle(sessionId)
  assert.equal(fake.calls.length, 2)
  assert.equal(fetchCalls.length, 0)
  const payload = fake.calls[1]?.payload
  assert.ok(payload)
  assert.equal(payload.model, 'gpt-x')
  assert.deepEqual(payload.messages.slice(-2), [
    { role: 'assistant', content: [{ type: 'text', text: '前半正文' }] },
    { role: 'user', content: PROVIDER_CHAT_CONTINUATION_PROMPT },
  ])
  const resumed = latestAssistant(sessionOf(sessionId))
  assert.equal(resumed.id, failed.id)
  assert.equal(resumed.status, 'done')
  assert.equal(resumed.error, undefined)
  assert.equal(resumed.prefix, false)
  assert.equal(replyText(resumed), '前半正文后半正文')
  assert.deepEqual(
    resumed.blocks.map((block) => block.type),
    ['thinking', 'text', 'thinking', 'text']
  )
  assert.equal(resumed.blocks[0]?.type === 'thinking' ? resumed.blocks[0].thinking : '', '已有思考')
  assert.equal(resumed.blocks[2]?.type === 'thinking' ? resumed.blocks[2].thinking : '', '续写思考')
})

test('供应端点停止或达到输出上限的部分回复可继续生成并追加到原回复', async () => {
  enableProvider()
  const fake = installFakeEngine({
    run: async (_call, source) => ({
      source,
      events: fromArray<CoreSourceStreamEvent>([
        { type: 'text', text: '续写成功' },
        { type: 'end', stopReason: 'end_turn' },
      ]),
    }),
  })
  const seeded = seedMessages('continue-provider-stopped', [
    userOf('u1', '问题'),
    {
      id: 'a1',
      role: 'assistant',
      createdAt: T,
      model: 'gpt-x',
      prefix: false,
      status: 'stopped',
      blocks: [{ type: 'text', text: '截断正文' }],
      provider: {
        sourceId: 'gateway',
        label: 'Gateway',
        format: 'openai-chat',
        model: 'gpt-x',
      },
    },
  ])
  seedSession(seeded)
  const before = latestAssistant(sessionOf(seeded.id))
  assert.equal(canContinueProviderReply(before), true)
  continueReply(seeded.id, 'a1')
  await waitForIdle(seeded.id)
  assert.equal(fake.calls.length, 1)
  const after = latestAssistant(sessionOf(seeded.id))
  assert.equal(after.id, 'a1')
  assert.equal(after.status, 'done')
  assert.equal(replyText(after), '截断正文续写成功')
  assert.equal(after.prefix, false)
})

test('供应端点失败后可以重新生成：旧失败回答与已到达正文仍保留，新版本成功', async () => {
  enableProvider()
  let call = 0
  const fake = installFakeEngine({
    run: async (_call, source) => {
      call += 1
      if (call === 1) {
        const broken = async function* (): AsyncGenerator<CoreSourceStreamEvent> {
          yield { type: 'text', text: '旧的部分正文' }
          throw new Error('stream broke')
        }
        return { source, events: broken() }
      }
      return {
        source,
        events: fromArray<CoreSourceStreamEvent>([
          { type: 'text', text: '重新生成成功' },
          { type: 'end', stopReason: 'end_turn' },
        ]),
      }
    },
  })
  const sessionId = await sendAndWait('重新生成的提问')
  const failed = latestAssistant(sessionOf(sessionId))
  assert.equal(failed.status, 'error')
  assert.equal(canContinueProviderReply(failed), true)
  regenerateReply(sessionId, failed.id)
  await waitForIdle(sessionId)
  assert.equal(fake.calls.length, 2)
  const newReply = latestAssistant(sessionOf(sessionId))
  assert.notEqual(newReply.id, failed.id)
  assert.equal(newReply.status, 'done')
  assert.equal(replyText(newReply), '重新生成成功')
  const oldReply = sessionOf(sessionId).messages.find(
    (message) => message.role === 'assistant' && message.id === failed.id
  )
  assert.ok(oldReply?.role === 'assistant')
  assert.equal(oldReply.status, 'error')
  assert.equal(replyText(oldReply), '旧的部分正文')
  assert.equal(fetchCalls.length, 0)
})

test('供应端点 content_filter 的 refusal 保留已到达正文与结束原因，并输出供应端点拒绝提示', async () => {
  enableProvider()
  installFakeEngine({
    run: async (_call, source) => ({
      source,
      events: fromArray<CoreSourceStreamEvent>([
        { type: 'text', text: '已到达正文' },
        { type: 'end', stopReason: 'refusal' },
      ]),
    }),
  })
  const sessionId = await sendAndWait('拒绝测试')
  const reply = latestAssistant(sessionOf(sessionId))
  assert.equal(reply.status, 'done')
  assert.equal(reply.stopReason, 'refusal')
  assert.equal(reply.prefix, false)
  assert.equal(replyText(reply), '已到达正文')
  assert.equal(canContinueReply(reply), false)
  assert.deepEqual(describeReply(reply), { text: translate('replyProviderRefused') })
  assert.equal(fetchCalls.length, 0)
})

test('供应端点请求同样经 chat:request 补丁，只把共享字段映射进载荷', async () => {
  enableProvider()
  const fake = installFakeEngine()
  let preview = ''
  registerRequestPatchSource((value) => {
    preview = value.lastUserMessage
    return {
      temperature: 0.3,
      topP: 0.8,
      maxTokens: 321,
      stop: ['END'],
      systemPromptReplace: '替换系统',
      systemPromptAppend: '追加',
    }
  })
  try {
    const sessionId = await sendAndWait('补丁提问')
    const reply = latestAssistant(sessionOf(sessionId))
    assert.equal(reply.status, 'done')
    assert.equal(preview, '补丁提问')
    assert.equal(fake.calls.length, 1)
    const payload = fake.calls[0]?.payload
    assert.ok(payload)
    assert.equal(payload.model, 'gpt-x')
    assert.equal(payload.system, '替换系统\n追加')
    assert.equal(payload.temperature, 0.3)
    assert.equal(payload.topP, 0.8)
    assert.equal(payload.maxTokens, 321)
    assert.deepEqual(payload.stop, ['END'])
    for (const field of ['thinking', 'search', 'title', 'tools', 'safety_check']) {
      assert.equal(Object.hasOwn(payload, field), false, field)
    }
    assert.equal(fetchCalls.length, 0)
  } finally {
    registerRequestPatchSource(null)
  }
})

test('停止生成不依赖引擎响应 signal：建立调用或事件迭代卡住时也能 stopped 收尾', async () => {
  enableProvider()
  const pendingCall = installFakeEngine({
    run: () => new Promise<HostProviderTextResult>(() => {}),
  })
  seedDraft('建立调用卡住')
  assert.equal(sendMessage(null), true)
  const pendingSession = useChatStore.getState().activeId
  assert.ok(pendingSession)
  await waitFor(() => pendingCall.calls.length === 1, 'hostProviderText pending')
  stopReply(pendingSession)
  await waitForIdle(pendingSession)
  const pendingReply = latestAssistant(sessionOf(pendingSession))
  assert.equal(pendingReply.status, 'stopped')
  assert.equal(pendingReply.prefix, false)
  assert.deepEqual(pendingReply.blocks, [])
  assert.equal(Object.hasOwn(pendingReply, 'error'), false)

  installFakeEngine({
    run: async (_call, source) => {
      async function* events(): AsyncGenerator<CoreSourceStreamEvent> {
        yield { type: 'text', text: '已到达' }
        await new Promise<never>(() => {})
      }
      return { source, events: events() }
    },
  })
  seedDraft('迭代卡住')
  assert.equal(sendMessage(null), true)
  const stuckSession = useChatStore.getState().activeId
  assert.ok(stuckSession)
  await waitFor(
    () => latestAssistant(sessionOf(stuckSession)).blocks.some((block) => block.type === 'text'),
    'first text block before stall'
  )
  stopReply(stuckSession)
  await waitForIdle(stuckSession)
  const stuckReply = latestAssistant(sessionOf(stuckSession))
  assert.equal(stuckReply.status, 'stopped')
  assert.equal(stuckReply.prefix, false)
  assert.equal(replyText(stuckReply), '已到达')
  assert.equal(Object.hasOwn(stuckReply, 'error'), false)
  assert.equal(fetchCalls.length, 0)
})
