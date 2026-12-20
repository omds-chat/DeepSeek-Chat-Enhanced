/**
 * 离线用例：用全局 fetch 桩覆盖 OpenAI Chat Completions 与模型清单执行路径，
 * 并确认 Anthropic Messages 既有路径不变。所有响应均为本地构造，不访问网络。
 */
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import type { CoreSourceDescriptor } from './source-catalog.js'
import type {
  CoreSourceRunRequest,
  CoreSourceStopReason,
  CoreSourceStreamEvent,
  CoreTextGeneratePayload,
} from './sources.js'

const host = globalThis as unknown as { __API_ORIGIN__?: string; fetch: typeof fetch }
host.__API_ORIGIN__ = 'https://api.example.com'
const originalFetch = host.fetch
const { ApiError } = await import('../../services/api/client.js')
const { CoreSourceError, executeSource } = await import('./sources.js')

afterEach(() => {
  host.fetch = originalFetch
})

type FetchHandler = (input: string, init: RequestInit) => Response | Promise<Response>
type FetchCall = { input: string; init: RequestInit }

/** 换掉全局 fetch，记录调用并按用例给出的响应返回 */
const stubFetch = (handler: FetchHandler): FetchCall[] => {
  const calls: FetchCall[] = []
  host.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const call: FetchCall = { input: String(input), init: init ?? {} }
    calls.push(call)
    return await handler(call.input, call.init)
  }) as typeof fetch
  return calls
}

const API_KEY = 'sk-test-openai-secret'

const openAISource = (overrides: Partial<CoreSourceDescriptor> = {}): CoreSourceDescriptor => ({
  id: 'demo-openai',
  label: 'Demo OpenAI',
  format: 'openai-chat',
  baseUrl: 'https://openai.example.com',
  capabilities: ['text.generate', 'models.list'],
  ...overrides,
})

const anthropicSource = (): CoreSourceDescriptor => ({
  id: 'demo-anthropic',
  label: 'Demo Anthropic',
  format: 'anthropic-messages',
  baseUrl: 'https://anthropic.example.com',
  capabilities: ['text.generate', 'models.list'],
})

const basePayload = (
  overrides: Partial<CoreTextGeneratePayload> = {}
): CoreTextGeneratePayload => ({
  model: 'local-model',
  system: '你是助手',
  messages: [{ role: 'user', content: '你好' }],
  ...overrides,
})

type RunOptions = {
  readonly source?: CoreSourceDescriptor
  readonly apiKey?: string
  readonly signal?: AbortSignal
}

const runOpenAIText = (payload: CoreTextGeneratePayload, options: RunOptions = {}) =>
  executeSource({
    source: options.source ?? openAISource(),
    capability: 'text.generate',
    payload,
    secret: { apiKey: options.apiKey ?? API_KEY },
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  })

const runOpenAIModels = (options: RunOptions = {}) =>
  executeSource({
    source: options.source ?? openAISource(),
    capability: 'models.list',
    payload: {},
    secret: { apiKey: options.apiKey ?? API_KEY },
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  })

const encoder = new TextEncoder()
const bytes = (text: string): Uint8Array => encoder.encode(text)

const sseResponse = (chunks: readonly (string | Uint8Array)[]): Response => {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(typeof chunk === 'string' ? bytes(chunk) : chunk)
      }
      controller.close()
    },
  })
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
  })
}

const jsonResponse = (body: string, status = 200, statusText = ''): Response =>
  new Response(body, {
    status,
    statusText,
    headers: { 'Content-Type': 'application/json' },
  })

type StreamFailure = { readonly events: CoreSourceStreamEvent[]; readonly error: unknown }

const collectEvents = async (
  events: AsyncIterable<CoreSourceStreamEvent>
): Promise<CoreSourceStreamEvent[]> => {
  const received: CoreSourceStreamEvent[] = []
  for await (const event of events) {
    received.push(event)
  }
  return received
}

const collectFailure = async (
  events: AsyncIterable<CoreSourceStreamEvent>
): Promise<StreamFailure> => {
  const received: CoreSourceStreamEvent[] = []
  try {
    for await (const event of events) {
      received.push(event)
    }
  } catch (error) {
    return { events: received, error }
  }
  return { events: received, error: null }
}

const textFailureOf = async (
  payload: CoreTextGeneratePayload = basePayload()
): Promise<StreamFailure> => {
  const result = await runOpenAIText(payload)
  assert.equal(result.kind, 'stream')
  if (result.kind !== 'stream') {
    return { events: [], error: null }
  }
  return await collectFailure(result.events)
}

const rejectionOf = async (action: () => Promise<unknown>): Promise<unknown> => {
  try {
    await action()
    return null
  } catch (error) {
    return error
  }
}

test('openai-chat text.generate 组装请求并回流文本、思考与结束事件', async () => {
  const calls = stubFetch(() =>
    sseResponse([
      'data: {"choices":[{"delta":{"role":"assistant","reasoning_content":"先想","content":""}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"你好"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"世界"}}]}\n\n',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
      'data: [DONE]\n\n',
    ])
  )
  const payload: CoreTextGeneratePayload = {
    model: 'local-model',
    system: '系统提示',
    messages: [
      { role: 'latest_reminder', content: '2026-12-20,星期日,,Web,中文' },
      { role: 'user', content: '你好' },
      {
        role: 'assistant',
        content: [
          { type: 'text', text: '上' },
          { type: 'text', text: '次' },
        ],
      },
      {
        role: 'user',
        content: [
          { type: 'text', text: '多段一' },
          { type: 'text', text: '多段二' },
        ],
      },
    ],
    thinking: true,
    search: true,
    title: true,
    temperature: 0.3,
    topP: 0.8,
    maxTokens: 128,
    stop: ['END', 'STOP'],
  }
  const result = await runOpenAIText(payload)
  assert.equal(result.kind, 'stream')
  if (result.kind !== 'stream') {
    return
  }
  assert.deepEqual(await collectEvents(result.events), [
    { type: 'thinking', text: '先想' },
    { type: 'text', text: '你好' },
    { type: 'text', text: '世界' },
    { type: 'end', stopReason: 'end_turn' },
  ])
  assert.equal(calls.length, 1)
  const call = calls[0]
  assert.equal(call.input, 'https://openai.example.com/v1/chat/completions')
  assert.equal(call.init.method, 'POST')
  assert.deepEqual(call.init.headers, {
    Authorization: `Bearer ${API_KEY}`,
    'Content-Type': 'application/json',
  })
  assert.ok(call.init.signal instanceof AbortSignal)
  const body: unknown = JSON.parse(String(call.init.body))
  assert.deepEqual(body, {
    model: 'local-model',
    messages: [
      { role: 'system', content: '系统提示' },
      { role: 'user', content: '2026-12-20,星期日,,Web,中文' },
      { role: 'user', content: '你好' },
      { role: 'assistant', content: '上次' },
      {
        role: 'user',
        content: [
          { type: 'text', text: '多段一' },
          { type: 'text', text: '多段二' },
        ],
      },
    ],
    stream: true,
    temperature: 0.3,
    top_p: 0.8,
    max_tokens: 128,
    stop: ['END', 'STOP'],
  })
  assert.deepEqual(Object.keys(body as Record<string, unknown>).sort(), [
    'max_tokens',
    'messages',
    'model',
    'stop',
    'stream',
    'temperature',
    'top_p',
  ])
})

test('openai-chat 省略可选参数、规范化基址，并在无 [DONE] 的正常结束时产出 end', async () => {
  const calls = stubFetch(() =>
    sseResponse(['data: {"choices":[{"delta":{"content":"无结束标记"}}]}\n\n'])
  )
  const result = await runOpenAIText(basePayload(), {
    source: openAISource({ baseUrl: '  https://openai.example.com/  ' }),
  })
  assert.equal(result.kind, 'stream')
  if (result.kind !== 'stream') {
    return
  }
  assert.deepEqual(await collectEvents(result.events), [
    { type: 'text', text: '无结束标记' },
    { type: 'end', stopReason: null },
  ])
  assert.equal(calls.length, 1)
  const call = calls[0]
  assert.equal(call.input, 'https://openai.example.com/v1/chat/completions')
  assert.deepEqual(JSON.parse(String(call.init.body)), {
    model: 'local-model',
    messages: [
      { role: 'system', content: '你是助手' },
      { role: 'user', content: '你好' },
    ],
    stream: true,
  })
})

test('openai-chat SSE 跨字节分块、多行 data、注释与 CRLF 均正确解析', async () => {
  const full = [
    ': keep-alive\r\n',
    '\r\n',
    'event: ignored\r\n',
    'data: {"choices":[{"delta":{"reasoning":"先想"}}]}\r\n',
    '\r\n',
    'data: {"choices":[{"delta":\r\n',
    'data: {"content":"多行"}}]}\r\n',
    '\r\n',
    'data: {"choices":[{"delta":{"content":"你好"},"finish_reason":"length"}]}\r\n',
    '\r\n',
    'data: [DONE]\r\n',
    '\r\n',
    'data: {"choices":[{"delta":{"content":"不应出现"}}]}\r\n',
    '\r\n',
  ].join('')
  const raw = bytes(full)
  const chunks: Uint8Array[] = []
  for (let i = 0; i < raw.length; i += 1) {
    chunks.push(raw.slice(i, i + 1))
  }
  stubFetch(() => sseResponse(chunks))
  const outcome = await textFailureOf()
  assert.equal(outcome.error, null)
  assert.deepEqual(outcome.events, [
    { type: 'thinking', text: '先想' },
    { type: 'text', text: '多行' },
    { type: 'text', text: '你好' },
    { type: 'end', stopReason: 'max_tokens' },
  ])
})

test('openai-chat finish_reason 映射到停止原因，null 与未知取值保留 null', async () => {
  const cases: readonly (readonly [string | null, CoreSourceStopReason | null])[] = [
    ['stop', 'end_turn'],
    ['length', 'max_tokens'],
    ['tool_calls', 'tool_use'],
    ['function_call', 'tool_use'],
    ['content_filter', 'refusal'],
    [null, null],
    ['other', null],
  ]
  let response = sseResponse([])
  stubFetch(() => response)
  for (const [finishReason, expected] of cases) {
    response = sseResponse([
      `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: finishReason }] })}\n\n`,
      'data: [DONE]\n\n',
    ])
    const result = await runOpenAIText(basePayload())
    assert.equal(result.kind, 'stream')
    if (result.kind !== 'stream') {
      continue
    }
    assert.deepEqual(
      await collectEvents(result.events),
      [{ type: 'end', stopReason: expected }],
      String(finishReason)
    )
  }
})

test('openai-chat 非 2xx 抛可读 ApiError，含状态与截断响应且不泄露 Key', async () => {
  const key = API_KEY
  const responseBody = `{"error":{"message":"invalid key ${key}: ${'x'.repeat(2000)}"}}`
  stubFetch(() => jsonResponse(responseBody, 401, 'Unauthorized'))
  const outcome = await textFailureOf(basePayload())
  assert.deepEqual(outcome.events, [])
  assert.ok(outcome.error instanceof ApiError)
  if (!(outcome.error instanceof ApiError)) {
    return
  }
  assert.equal(outcome.error.kind, 'http')
  assert.equal(outcome.error.status, 401)
  assert.match(outcome.error.message, /401/)
  assert.match(outcome.error.message, /Unauthorized/)
  assert.match(outcome.error.message, /invalid key/)
  assert.match(outcome.error.message, /\[redacted\]/)
  assert.ok(!outcome.error.message.includes(key))
  assert.ok(outcome.error.message.length < 800)
})

test('openai-chat abort 取消底层读取并抛出 signal.reason', async () => {
  let cancelCalls = 0
  let cancelReason: unknown = 'not-called'
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes('data: {"choices":[{"delta":{"content":"第一段"}}]}\n\n'))
    },
    cancel(reason) {
      cancelCalls += 1
      cancelReason = reason
    },
  })
  stubFetch(
    () =>
      new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      })
  )
  const abort = new AbortController()
  const result = await runOpenAIText(basePayload(), { signal: abort.signal })
  assert.equal(result.kind, 'stream')
  if (result.kind !== 'stream') {
    return
  }
  const iterator = result.events[Symbol.asyncIterator]()
  assert.deepEqual(await iterator.next(), {
    done: false,
    value: { type: 'text', text: '第一段' },
  })
  abort.abort()
  const reason = abort.signal.reason
  await assert.rejects(iterator.next(), (error: unknown) => error === reason)
  assert.equal(cancelCalls, 1)
  assert.equal(cancelReason, reason)
  assert.equal(stream.locked, false)
})

test('openai-chat 已中止的信号在发起 fetch 前抛出 AbortError', async () => {
  const calls = stubFetch(() => sseResponse([]))
  const abort = new AbortController()
  abort.abort()
  const result = await runOpenAIText(basePayload(), { signal: abort.signal })
  assert.equal(result.kind, 'stream')
  if (result.kind !== 'stream') {
    return
  }
  const outcome = await collectFailure(result.events)
  assert.deepEqual(outcome.events, [])
  assert.equal(outcome.error, abort.signal.reason)
  assert.ok(outcome.error instanceof DOMException)
  if (outcome.error instanceof DOMException) {
    assert.equal(outcome.error.name, 'AbortError')
  }
  assert.equal(calls.length, 0)
})

test('openai-chat models.list 使用 GET 与 Bearer，并只回传合法 id', async () => {
  const calls = stubFetch(() =>
    jsonResponse(
      JSON.stringify({
        object: 'list',
        data: [{ id: 'gpt-a', owned_by: 'x' }, { id: 'local-b' }, { id: 123 }, { foo: 'bar' }],
      })
    )
  )
  const result = await runOpenAIModels({
    source: openAISource({ baseUrl: 'https://openai.example.com/' }),
  })
  assert.deepEqual(result, {
    kind: 'models',
    models: [{ id: 'gpt-a' }, { id: 'local-b' }],
  })
  assert.equal(calls.length, 1)
  const call = calls[0]
  assert.equal(call.input, 'https://openai.example.com/v1/models')
  assert.equal(call.init.method, 'GET')
  assert.deepEqual(call.init.headers, { Authorization: `Bearer ${API_KEY}` })
  assert.equal(call.init.body, undefined)
})

test('openai-chat models.list 非 2xx 错误含状态、截断且不泄露 Key', async () => {
  const key = 'sk-models-secret-must-not-leak'
  const responseBody = `upstream denied ${key} ${'y'.repeat(1500)}`
  const calls = stubFetch(() => jsonResponse(responseBody, 503, 'Service Unavailable'))
  const error = await rejectionOf(() => runOpenAIModels({ apiKey: key }))
  assert.ok(error instanceof ApiError)
  if (!(error instanceof ApiError)) {
    return
  }
  assert.equal(error.kind, 'http')
  assert.equal(error.status, 503)
  assert.match(error.message, /503/)
  assert.match(error.message, /Service Unavailable/)
  assert.match(error.message, /upstream denied/)
  assert.match(error.message, /\[redacted\]/)
  assert.ok(!error.message.includes(key))
  assert.ok(error.message.length < 800)
  assert.equal(calls.length, 1)
})

test('openai-chat models.list 非预期响应按 protocol 拒绝', async () => {
  let response = jsonResponse('not json')
  stubFetch(() => response)
  const first = await rejectionOf(() => runOpenAIModels())
  assert.ok(first instanceof ApiError)
  if (first instanceof ApiError) {
    assert.equal(first.kind, 'protocol')
    assert.match(first.message, /not valid JSON/)
  }
  response = jsonResponse(JSON.stringify({ data: {} }))
  const second = await rejectionOf(() => runOpenAIModels())
  assert.ok(second instanceof ApiError)
  if (second instanceof ApiError) {
    assert.equal(second.kind, 'protocol')
    assert.match(second.message, /no data array/)
  }
})

test('openai-chat 网络失败折成 ApiError network', async () => {
  const calls = stubFetch(() => Promise.reject(new Error('connection refused')))
  const error = await rejectionOf(() => runOpenAIModels())
  assert.ok(error instanceof ApiError)
  if (error instanceof ApiError) {
    assert.equal(error.kind, 'network')
    assert.match(error.message, /connection refused/)
  }
  assert.equal(calls.length, 1)
})

test('openai-chat 拒绝 image 与 document 文件块且不发出请求', async () => {
  for (const type of ['image', 'document'] as const) {
    const calls = stubFetch(() => sseResponse([]))
    const payload: CoreTextGeneratePayload = {
      model: 'local-model',
      system: '你是助手',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: '前文' },
            { type, fileId: 'file-123' },
          ],
        },
      ],
    }
    const error = await rejectionOf(() => runOpenAIText(payload))
    assert.ok(error instanceof CoreSourceError, type)
    if (error instanceof CoreSourceError) {
      assert.equal(error.reason, 'unsupported', type)
      assert.match(error.message, new RegExp(type))
    }
    assert.equal(calls.length, 0, type)
  }
})

test('未声明能力、不可用基址与空凭证保持原有拒绝顺序', async () => {
  const calls = stubFetch(() => sseResponse([]))
  const run = (request: CoreSourceRunRequest) => rejectionOf(() => executeSource(request))
  const undeclared = await run({
    source: openAISource({ capabilities: ['models.list'], baseUrl: 'http://example.com' }),
    capability: 'text.generate',
    payload: basePayload(),
    secret: { apiKey: '' },
  })
  assert.ok(undeclared instanceof CoreSourceError)
  if (undeclared instanceof CoreSourceError) {
    assert.equal(undeclared.reason, 'capability')
  }
  const badEndpoint = await run({
    source: openAISource({ baseUrl: 'http://example.com' }),
    capability: 'text.generate',
    payload: basePayload(),
    secret: { apiKey: '' },
  })
  assert.ok(badEndpoint instanceof CoreSourceError)
  if (badEndpoint instanceof CoreSourceError) {
    assert.equal(badEndpoint.reason, 'endpoint')
  }
  const emptyKey = await run({
    source: openAISource(),
    capability: 'text.generate',
    payload: basePayload(),
    secret: { apiKey: '   ' },
  })
  assert.ok(emptyKey instanceof CoreSourceError)
  if (emptyKey instanceof CoreSourceError) {
    assert.equal(emptyKey.reason, 'credential')
  }
  assert.equal(calls.length, 0)
})

test('声明但未落地的能力在两种格式下都按 unsupported 拒绝', async () => {
  const calls = stubFetch(() => sseResponse([]))
  for (const format of ['openai-chat', 'anthropic-messages'] as const) {
    const error = await rejectionOf(() =>
      executeSource({
        source: openAISource({ format, capabilities: ['audio.tts'] }),
        capability: 'audio.tts',
        payload: {},
        secret: { apiKey: '' },
      })
    )
    assert.ok(error instanceof CoreSourceError, format)
    if (error instanceof CoreSourceError) {
      assert.equal(error.reason, 'unsupported', format)
    }
  }
  assert.equal(calls.length, 0)
})

test('anthropic-messages text.generate 仍走原端点、请求头与请求体', async () => {
  const calls = stubFetch(() =>
    sseResponse([
      'event: message_start\ndata: {"type":"message_start","message":{"id":"msg-1","model":"deepseek-flash"}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"旧路径"}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"旧思考"}}\n\n',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null,"title":"旧标题"}}\n\n',
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    ])
  )
  const payload: CoreTextGeneratePayload = {
    model: 'deepseek-flash',
    system: '系统提示',
    messages: [
      { role: 'latest_reminder', content: '提醒' },
      { role: 'user', content: '你好' },
      { role: 'assistant', content: [{ type: 'text', text: '上次' }] },
      { role: 'user', content: [{ type: 'text', text: '这段' }] },
    ],
    thinking: true,
    search: true,
    title: true,
    temperature: 0.2,
    topP: 0.9,
    maxTokens: 256,
    stop: ['END'],
  }
  const result = await executeSource({
    source: anthropicSource(),
    capability: 'text.generate',
    payload,
    secret: { apiKey: API_KEY },
  })
  assert.equal(result.kind, 'stream')
  if (result.kind !== 'stream') {
    return
  }
  assert.deepEqual(await collectEvents(result.events), [
    { type: 'text', text: '旧路径' },
    { type: 'thinking', text: '旧思考' },
    { type: 'title', title: '旧标题' },
    { type: 'end', stopReason: 'end_turn' },
  ])
  assert.equal(calls.length, 1)
  const call = calls[0]
  assert.equal(call.input, 'https://anthropic.example.com/anthropic/v1/messages')
  assert.equal(call.init.method, 'POST')
  assert.deepEqual(call.init.headers, {
    'x-api-key': API_KEY,
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  })
  assert.deepEqual(JSON.parse(String(call.init.body)), {
    model: 'deepseek-flash',
    system: '系统提示',
    messages: [
      { role: 'latest_reminder', content: '提醒' },
      { role: 'user', content: '你好' },
      { role: 'assistant', content: [{ type: 'text', text: '上次' }] },
      { role: 'user', content: [{ type: 'text', text: '这段' }] },
    ],
    thinking: { type: 'enabled' },
    safety_check: { level: 'high' },
    tools: [
      { type: 'deepseek_read_url', name: 'deepseek_read_url' },
      { type: 'deepseek_web_search', name: 'deepseek_web_search' },
    ],
    title: { enabled: true },
    temperature: 0.2,
    top_p: 0.9,
    max_tokens: 256,
    stop_sequences: ['END'],
    stream: true,
  })
})

test('anthropic-messages models.list 仍走原 GET 端点与解析', async () => {
  const calls = stubFetch(() =>
    jsonResponse(JSON.stringify({ data: [{ id: 'deepseek-flash', owned_by: 'x' }, { id: 42 }] }))
  )
  const result = await executeSource({
    source: anthropicSource(),
    capability: 'models.list',
    payload: {},
    secret: { apiKey: API_KEY },
  })
  assert.deepEqual(result, { kind: 'models', models: [{ id: 'deepseek-flash' }] })
  assert.equal(calls.length, 1)
  const call = calls[0]
  assert.equal(call.input, 'https://anthropic.example.com/models')
  assert.equal(call.init.method, 'GET')
  assert.deepEqual(call.init.headers, { Authorization: `Bearer ${API_KEY}` })
})

test('openai-chat 流内错误、非法 JSON 与非 SSE 响应按协议错误抛出', async () => {
  const key = API_KEY
  let response = sseResponse([
    `data: ${JSON.stringify({ error: { message: `quota exceeded ${key}` } })}\n\n`,
  ])
  stubFetch(() => response)
  const streamError = await textFailureOf(basePayload())
  assert.ok(streamError.error instanceof ApiError)
  if (streamError.error instanceof ApiError) {
    assert.equal(streamError.error.kind, 'stream')
    assert.match(streamError.error.message, /quota exceeded/)
    assert.match(streamError.error.message, /\[redacted\]/)
    assert.ok(!streamError.error.message.includes(key))
  }
  response = sseResponse(['data: {not-json}\n\n'])
  const invalidJson = await textFailureOf(basePayload())
  assert.ok(invalidJson.error instanceof ApiError)
  if (invalidJson.error instanceof ApiError) {
    assert.equal(invalidJson.error.kind, 'protocol')
    assert.match(invalidJson.error.message, /invalid JSON/)
  }
  response = new Response('plain upstream error', {
    status: 200,
    headers: { 'Content-Type': 'text/plain' },
  })
  const nonSse = await textFailureOf(basePayload())
  assert.ok(nonSse.error instanceof ApiError)
  if (nonSse.error instanceof ApiError) {
    assert.equal(nonSse.error.kind, 'protocol')
    assert.equal(nonSse.error.status, 200)
    assert.match(nonSse.error.message, /expected text\/event-stream/)
    assert.match(nonSse.error.message, /plain upstream error/)
  }
})
