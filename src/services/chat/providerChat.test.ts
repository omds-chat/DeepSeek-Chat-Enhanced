/**
 * 离线用例：主聊天供应端点适配器的载荷映射、能力边界与流事件归并。
 * 只构造内存请求、回复与假异步迭代，不访问 store、网络或浏览器 API。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CoreSourceDescriptor } from '../../components/dsc-core/source-catalog.js'
import type { CoreSourceStreamEvent } from '../../components/dsc-core/sources.js'
import type { CreateMessageRequest, MessageParam } from '../api/types.js'
import { applyEvent, canContinueReply, settleReply } from './reply.js'
import {
  applyProviderChatEvent,
  appendProviderContinuationMessages,
  canContinueProviderReply,
  checkMainChatProviderCapabilities,
  checkMainChatProviderSource,
  classifyProviderChatError,
  createProviderChatStreamState,
  isMainChatProvider,
  MAIN_CHAT_PROVIDER_CAPABILITIES,
  normalizeProviderChatStream,
  PROVIDER_CHAT_CONTINUATION_PROMPT,
  PROVIDER_CHAT_LOCAL_TITLE_MAX_LENGTH,
  ProviderChatAdapterError,
  settleProviderChatReply,
  toCoreSourceMessages,
  toProviderChatLocalTitle,
  toProviderChatPayload,
  UNSUPPORTED_MAIN_CHAT_PROVIDER_CAPABILITIES,
  type ProviderChatStreamEvent,
} from './providerChat.js'
import type { AssistantMessage } from './types.js'

async function* fromArray<T>(items: readonly T[]): AsyncGenerator<T> {
  yield* items
}

const collect = async <T>(events: AsyncIterable<T>): Promise<T[]> => {
  const items: T[] = []
  for await (const event of events) {
    items.push(event)
  }
  return items
}

const hasCode =
  (code: string) =>
  (error: unknown): boolean => {
    assert.ok(error instanceof ProviderChatAdapterError)
    assert.equal(error.code, code)
    return true
  }

const source = (overrides: Partial<CoreSourceDescriptor> = {}): CoreSourceDescriptor => ({
  id: 'demo-source',
  label: '演示端点',
  format: 'openai-chat',
  baseUrl: 'https://example.com',
  capabilities: ['text.generate'],
  ...overrides,
})

const createReply = (overrides: Partial<AssistantMessage> = {}): AssistantMessage => ({
  id: 'reply-1',
  role: 'assistant',
  createdAt: 1000,
  model: null,
  prefix: false,
  status: 'pending',
  blocks: [],
  ...overrides,
})

const createRequest = (overrides: Partial<CreateMessageRequest> = {}): CreateMessageRequest => ({
  model: 'deepseek-flash',
  system: '系统提示',
  messages: [{ role: 'user', content: '你好' }],
  thinking: { type: 'disabled' },
  tools: [],
  safety_check: { level: 'high' },
  ...overrides,
})

const assertNoInventedFields = (reply: AssistantMessage): void => {
  assert.equal(Object.hasOwn(reply, 'usage'), false)
  assert.equal(Object.hasOwn(reply, 'stopDetails'), false)
  assert.equal(Object.hasOwn(reply, 'error'), false)
  for (const block of reply.blocks) {
    if (block.type === 'thinking') {
      assert.equal(Object.hasOwn(block, 'signature'), false)
    }
    if (block.type === 'text') {
      assert.equal(Object.hasOwn(block, 'citations'), false)
      assert.equal(Object.hasOwn(block, 'isTemplate'), false)
    }
  }
}

test('主聊天只接受声明 text.generate 的 openai-chat 端点', () => {
  assert.deepEqual(checkMainChatProviderSource(source()), { supported: true })
  assert.equal(isMainChatProvider(source()), true)

  assert.deepEqual(checkMainChatProviderSource(source({ format: 'anthropic-messages' })), {
    supported: false,
    reason: 'unsupported-format',
  })
  assert.deepEqual(checkMainChatProviderSource(source({ capabilities: ['models.list'] })), {
    supported: false,
    reason: 'missing-capability',
  })
  assert.deepEqual(checkMainChatProviderSource(null), {
    supported: false,
    reason: 'missing-source',
  })
  assert.equal(isMainChatProvider(undefined), false)
})

test('MVP 能力矩阵显式列出附件、搜索、工具、续写与 usage 等不支持项', () => {
  assert.equal(MAIN_CHAT_PROVIDER_CAPABILITIES.text, true)
  assert.equal(MAIN_CHAT_PROVIDER_CAPABILITIES.thinkingDelta, true)
  assert.equal(MAIN_CHAT_PROVIDER_CAPABILITIES.titleEvent, true)
  assert.equal(MAIN_CHAT_PROVIDER_CAPABILITIES.localTitle, true)
  assert.equal(MAIN_CHAT_PROVIDER_CAPABILITIES.alternativeContinuation, true)
  for (const capability of UNSUPPORTED_MAIN_CHAT_PROVIDER_CAPABILITIES) {
    assert.equal(MAIN_CHAT_PROVIDER_CAPABILITIES[capability], false)
  }
  assert.deepEqual(
    checkMainChatProviderCapabilities(['text', 'thinkingDelta', 'titleEvent', 'localTitle']),
    { supported: true, unsupported: [] }
  )
  const requested = [
    'text',
    'attachments',
    'search',
    'tools',
    'thinkingControl',
    'thinkingSignature',
    'citations',
    'usage',
    'continuation',
  ] as const
  assert.deepEqual(checkMainChatProviderCapabilities(requested), {
    supported: false,
    unsupported: [...UNSUPPORTED_MAIN_CHAT_PROVIDER_CAPABILITIES],
  })
})

test('请求装配只映射共享字段并为 Core 载荷改名，不泄漏 DeepSeek 专属字段', () => {
  const messages: MessageParam[] = [
    { role: 'latest_reminder', content: '提醒' },
    { role: 'user', content: '第一问' },
    {
      role: 'assistant',
      content: [
        { type: 'text', text: '前半' },
        { type: 'thinking', thinking: '旧思考', signature: 'old-signature' },
        {
          type: 'server_tool_use',
          id: 'tool-1',
          name: 'deepseek_read_url',
          input: { action: 'read_link', url: 'https://example.com' },
          kind: 'read_link',
        },
        { type: 'web_search_tool_result', tool_use_id: 'tool-2', kind: 'search', content: [] },
        { type: 'text', text: '后半' },
      ],
    },
    {
      role: 'user',
      content: [
        { type: 'text', text: '块一' },
        { type: 'text', text: '块二' },
      ],
    },
  ]
  const request = createRequest({
    messages,
    temperature: 0.7,
    top_p: 0.9,
    max_tokens: 2048,
    stop_sequences: ['END'],
    title: { enabled: true },
    thinking: { type: 'enabled' },
    tools: [
      { type: 'deepseek_web_search', name: 'deepseek_web_search' },
      { type: 'deepseek_read_url', name: 'deepseek_read_url' },
    ],
  })
  const payload = toProviderChatPayload({ source: source(), request, model: '  my-model  ' })
  assert.deepEqual(payload, {
    model: 'my-model',
    system: '系统提示',
    messages: [
      { role: 'latest_reminder', content: '提醒' },
      { role: 'user', content: '第一问' },
      { role: 'assistant', content: [{ type: 'text', text: '前半后半' }] },
      {
        role: 'user',
        content: [
          { type: 'text', text: '块一' },
          { type: 'text', text: '块二' },
        ],
      },
    ],
    temperature: 0.7,
    topP: 0.9,
    maxTokens: 2048,
    stop: ['END'],
  })
  assert.deepEqual(
    Object.keys(payload).sort(),
    ['maxTokens', 'messages', 'model', 'stop', 'system', 'temperature', 'topP'].sort()
  )
  for (const forbidden of [
    'thinking',
    'search',
    'title',
    'tools',
    'safety_check',
    'top_p',
    'max_tokens',
    'stop_sequences',
  ]) {
    assert.equal(Object.hasOwn(payload, forbidden), false)
  }
  const serialized = JSON.stringify(payload)
  for (const marker of [
    'deepseek_web_search',
    'deepseek_read_url',
    'safety_check',
    'old-signature',
    '旧思考',
    'tool-1',
    'tool-2',
  ]) {
    assert.equal(serialized.includes(marker), false)
  }
  assert.notStrictEqual(payload.stop, request.stop_sequences)
  request.stop_sequences?.push('TAIL')
  assert.deepEqual(payload.stop, ['END'])
})

test('缺省参数不写入载荷，模型仍是唯一必填项', () => {
  const payload = toProviderChatPayload({
    source: source(),
    request: createRequest(),
    model: 'model-x',
  })
  assert.deepEqual(payload, {
    model: 'model-x',
    system: '系统提示',
    messages: [{ role: 'user', content: '你好' }],
  })
  assert.deepEqual(Object.keys(payload).sort(), ['messages', 'model', 'system'])
})

test('装配拒绝缺模型、不支持格式、缺 text.generate、缺端点与非有限参数', () => {
  const request = createRequest()
  assert.throws(
    () => toProviderChatPayload({ source: source(), request, model: '   ' }),
    hasCode('missing-model')
  )
  assert.throws(
    () =>
      toProviderChatPayload({
        source: source(),
        request,
        model: undefined as unknown as string,
      }),
    hasCode('missing-model')
  )
  assert.throws(
    () =>
      toProviderChatPayload({
        source: source({ format: 'anthropic-messages' }),
        request,
        model: 'm',
      }),
    hasCode('unsupported-format')
  )
  assert.throws(
    () =>
      toProviderChatPayload({
        source: source({ capabilities: ['models.list'] }),
        request,
        model: 'm',
      }),
    hasCode('missing-capability')
  )
  assert.throws(
    () =>
      toProviderChatPayload({
        source: null as unknown as CoreSourceDescriptor,
        request,
        model: 'm',
      }),
    hasCode('missing-source')
  )
  for (const overrides of [
    { temperature: Number.NaN },
    { top_p: Number.POSITIVE_INFINITY },
    { max_tokens: Number.NEGATIVE_INFINITY },
  ]) {
    assert.throws(
      () =>
        toProviderChatPayload({
          source: source(),
          request: createRequest(overrides),
          model: 'm',
        }),
      hasCode('invalid-parameter')
    )
  }
})

test('附件块被显式拒绝，不会被丢弃或当作提示文本', () => {
  for (const type of ['image', 'document'] as const) {
    const message: MessageParam = {
      role: 'user',
      content: [
        { type, source: { type: 'file', file_id: 'file-1' } },
        { type: 'text', text: '描述' },
      ],
    }
    assert.throws(() => toCoreSourceMessages([message]), hasCode('unsupported-attachment'))
    assert.throws(
      () =>
        toProviderChatPayload({
          source: source(),
          request: createRequest({ messages: [message] }),
          model: 'm',
        }),
      hasCode('unsupported-attachment')
    )
  }
})

test('assistant 只回放文本块，仅思考或工具的轮次不发送空消息', () => {
  const messages: MessageParam[] = [
    {
      role: 'assistant',
      content: [{ type: 'thinking', thinking: '只想不说', signature: 'sig' }],
    },
    {
      role: 'assistant',
      content: [
        { type: 'text', text: '正文' },
        { type: 'thinking', thinking: '想', signature: 's' },
        { type: 'text', text: '继续' },
      ],
    },
  ]
  assert.deepEqual(toCoreSourceMessages(messages), [
    { role: 'assistant', content: [{ type: 'text', text: '正文继续' }] },
  ])
})

const streamedReply = async (
  raw: readonly CoreSourceStreamEvent[],
  times: readonly number[],
  initial: AssistantMessage = createReply()
): Promise<{
  reply: AssistantMessage
  state: ReturnType<typeof createProviderChatStreamState>
  normalized: ProviderChatStreamEvent[]
}> => {
  const normalized = await collect(normalizeProviderChatStream(fromArray(raw)))
  const state = createProviderChatStreamState()
  let reply = initial
  for (let index = 0; index < normalized.length; index += 1) {
    reply = applyProviderChatEvent(
      reply,
      normalized[index],
      times[index] ?? times.at(-1) ?? 0,
      state
    )
  }
  return { reply, state, normalized }
}

test('文本与思考交替时按块归并，只写起止时间、不写签名/引用/用量', async () => {
  const raw: CoreSourceStreamEvent[] = [
    { type: 'thinking', text: '先想' },
    { type: 'thinking', text: '再想' },
    { type: 'text', text: '答' },
    { type: 'text', text: '案' },
    { type: 'thinking', text: '再想' },
    { type: 'text', text: '完' },
    { type: 'end', stopReason: 'end_turn' },
  ]
  const times = [1000, 1000, 1100, 1100, 1200, 1300, 1400]
  const original = createReply()
  const before = structuredClone(original)
  const { reply, state, normalized } = await streamedReply(raw, times, original)
  assert.deepEqual(normalized, [
    { type: 'thinking_delta', thinking: '先想' },
    { type: 'thinking_delta', thinking: '再想' },
    { type: 'text_delta', text: '答' },
    { type: 'text_delta', text: '案' },
    { type: 'thinking_delta', thinking: '再想' },
    { type: 'text_delta', text: '完' },
    { type: 'end', stopReason: 'end_turn' },
  ])
  assert.deepEqual(reply.blocks, [
    { type: 'thinking', thinking: '先想再想', startedAt: 1000, endedAt: 1100 },
    { type: 'text', text: '答案' },
    { type: 'thinking', thinking: '再想', startedAt: 1200, endedAt: 1300 },
    { type: 'text', text: '完' },
  ])
  assert.equal(reply.status, 'streaming')
  assert.equal(reply.stopReason, 'end_turn')
  assert.equal(state.ended, true)
  assert.equal(state.stopReason, 'end_turn')
  assert.equal(state.openBlockType, null)
  assert.equal(state.openBlockIndex, null)
  assertNoInventedFields(reply)
  assert.deepEqual(original, before)

  const settled = settleProviderChatReply(reply, 'done', 1500)
  assert.equal(settled.status, 'done')
  assert.equal(settled.prefix, false)
  assert.equal(settled.stopReason, 'end_turn')
  assert.deepEqual(settled.blocks, reply.blocks)
  assertNoInventedFields(settled)
})

test('空流与没有 end 的自然结束不伪造事件或结束原因，仍按完成收尾', async () => {
  assert.deepEqual(await collect(normalizeProviderChatStream(fromArray([]))), [])
  const empty = settleProviderChatReply(createReply(), 'done', 1500)
  assert.equal(empty.status, 'done')
  assert.equal(empty.prefix, false)
  assert.deepEqual(empty.blocks, [])
  assert.equal(Object.hasOwn(empty, 'stopReason'), false)
  assertNoInventedFields(empty)

  const raw: CoreSourceStreamEvent[] = [{ type: 'text', text: '半截' }]
  const { reply, state, normalized } = await streamedReply(raw, [1000])
  assert.deepEqual(normalized, [{ type: 'text_delta', text: '半截' }])
  assert.equal(state.ended, false)
  const settled = settleProviderChatReply(reply, 'done', 1200)
  assert.equal(settled.status, 'done')
  assert.equal(Object.hasOwn(settled, 'stopReason'), false)
  assert.deepEqual(settled.blocks, [{ type: 'text', text: '半截' }])
  assertNoInventedFields(settled)
})

test('title 事件去空白，只记录第一条非空标题且不改变正文块', async () => {
  const raw: CoreSourceStreamEvent[] = [
    { type: 'title', title: '  第一标题  ' },
    { type: 'title', title: '第二标题' },
    { type: 'title', title: '   ' },
    { type: 'text', text: '正文' },
    { type: 'end', stopReason: 'end_turn' },
  ]
  const { reply, state, normalized } = await streamedReply(raw, [1000, 1001, 1002, 1100, 1200])
  assert.deepEqual(normalized, [
    { type: 'title', title: '第一标题' },
    { type: 'title', title: '第二标题' },
    { type: 'text_delta', text: '正文' },
    { type: 'end', stopReason: 'end_turn' },
  ])
  assert.equal(state.title, '第一标题')
  assert.deepEqual(reply.blocks, [{ type: 'text', text: '正文' }])
  assert.equal(reply.status, 'streaming')
  assertNoInventedFields(reply)

  const direct = createProviderChatStreamState()
  let titled = createReply()
  titled = applyProviderChatEvent(titled, { type: 'title', title: '   ' }, 1000, direct)
  assert.equal(direct.title, null)
  titled = applyProviderChatEvent(titled, { type: 'title', title: ' 唯一 ' }, 1001, direct)
  assert.equal(direct.title, '唯一')
  assert.equal(titled.status, 'streaming')
  assert.deepEqual(titled.blocks, [])
})

test('end 的 stopReason 原样写入，null 不推断，refusal 保留正文且禁止续写', async () => {
  for (const stopReason of ['end_turn', 'max_tokens', 'tool_use', 'refusal'] as const) {
    const raw: CoreSourceStreamEvent[] = [
      { type: 'text', text: '已到达的正文' },
      { type: 'end', stopReason },
    ]
    const { reply, state } = await streamedReply(raw, [1000, 1100])
    assert.equal(reply.stopReason, stopReason)
    assert.equal(state.stopReason, stopReason)
    const settled = settleProviderChatReply(reply, 'done', 1200)
    assert.deepEqual(settled.blocks, [{ type: 'text', text: '已到达的正文' }])
    assert.equal(settled.stopReason, stopReason)
    assert.equal(settled.prefix, false)
    assert.equal(canContinueReply(settled), false)
    assertNoInventedFields(settled)
  }

  const raw: CoreSourceStreamEvent[] = [
    { type: 'thinking', text: '未完的思考' },
    { type: 'end', stopReason: null },
  ]
  const { reply, state } = await streamedReply(raw, [1000, 1100])
  assert.equal(Object.hasOwn(reply, 'stopReason'), false)
  assert.equal(state.stopReason, null)
  assert.deepEqual(reply.blocks, [
    { type: 'thinking', thinking: '未完的思考', startedAt: 1000, endedAt: 1100 },
  ])
  assertNoInventedFields(reply)
})

test('迭代抛错原样传播且不伪造 end；错误收尾关闭未结束的思考并保留已到内容', async () => {
  const boom = new Error('stream broke')
  async function* broken(): AsyncGenerator<CoreSourceStreamEvent> {
    yield { type: 'thinking', text: '想法' }
    yield { type: 'text', text: '部分正文' }
    throw boom
  }
  const state = createProviderChatStreamState()
  let reply = createReply()
  await assert.rejects(
    async () => {
      for await (const event of normalizeProviderChatStream(broken())) {
        reply = applyProviderChatEvent(reply, event, 1000, state)
      }
    },
    (error: unknown) => error === boom
  )
  assert.equal(state.ended, false)
  assert.equal(Object.hasOwn(reply, 'stopReason'), false)
  assert.deepEqual(reply.blocks, [
    { type: 'thinking', thinking: '想法', startedAt: 1000, endedAt: 1000 },
    { type: 'text', text: '部分正文' },
  ])

  const secondState = createProviderChatStreamState()
  let unfinished = createReply()
  unfinished = applyProviderChatEvent(
    unfinished,
    { type: 'thinking_delta', thinking: '还没结束' },
    1000,
    secondState
  )
  unfinished = settleProviderChatReply(unfinished, 'error', 2000, {
    kind: 'protocol',
    message: 'stream broke',
  })
  assert.equal(unfinished.status, 'error')
  assert.equal(unfinished.prefix, false)
  assert.deepEqual(unfinished.blocks, [
    { type: 'thinking', thinking: '还没结束', startedAt: 1000, endedAt: 2000 },
  ])
  assert.deepEqual(unfinished.error, { kind: 'protocol', message: 'stream broke' })
  assert.equal(Object.hasOwn(unfinished, 'usage'), false)

  const stopped = settleProviderChatReply(reply, 'stopped', 3000)
  assert.equal(stopped.status, 'stopped')
  assert.equal(stopped.prefix, false)
  assert.equal(canContinueReply(stopped), false)
})

test('未知事件、非法载荷与 end 之后的事件都报适配器错误', async () => {
  await assert.rejects(
    collect(
      normalizeProviderChatStream(
        fromArray([{ type: 'ping' }] as unknown as CoreSourceStreamEvent[])
      )
    ),
    hasCode('unknown-stream-event')
  )
  await assert.rejects(
    collect(
      normalizeProviderChatStream(
        fromArray([{ type: 'usage', inputTokens: 1 }] as unknown as CoreSourceStreamEvent[])
      )
    ),
    hasCode('unknown-stream-event')
  )

  const invalidInputs: unknown[][] = [
    [null],
    ['text'],
    [{ type: 'text', text: 42 }],
    [{ type: 'thinking', text: null }],
    [{ type: 'title', title: 42 }],
    [{ type: 'end' }],
    [{ type: 'end', stopReason: 'stop' }],
  ]
  for (const raw of invalidInputs) {
    await assert.rejects(
      collect(normalizeProviderChatStream(fromArray(raw as unknown as CoreSourceStreamEvent[]))),
      hasCode('invalid-stream-event')
    )
  }

  for (const tail of [
    { type: 'text', text: '后到' },
    { type: 'thinking', text: '后到' },
    { type: 'title', title: '后到' },
    { type: 'end', stopReason: 'end_turn' },
  ] as unknown as CoreSourceStreamEvent[]) {
    await assert.rejects(
      collect(
        normalizeProviderChatStream(
          fromArray([{ type: 'end', stopReason: 'end_turn' }, tail] as CoreSourceStreamEvent[])
        )
      ),
      hasCode('stream-event-after-end')
    )
  }

  const state = createProviderChatStreamState()
  let reply = createReply()
  reply = applyProviderChatEvent(reply, { type: 'end', stopReason: 'end_turn' }, 1000, state)
  assert.throws(
    () => applyProviderChatEvent(reply, { type: 'text_delta', text: '后到' }, 1001, state),
    hasCode('stream-event-after-end')
  )
  assert.throws(
    () => applyProviderChatEvent(reply, { type: 'end', stopReason: null }, 1002, state),
    hasCode('stream-event-after-end')
  )
})

test('文本流与现有 applyEvent 的块索引契约等价，并避免其占位引用与签名', async () => {
  const raw: CoreSourceStreamEvent[] = [
    { type: 'text', text: '你' },
    { type: 'text', text: '好' },
    { type: 'end', stopReason: 'max_tokens' },
  ]
  const { reply } = await streamedReply(raw, [1000, 1000, 1100])
  const settled = settleProviderChatReply(reply, 'done', 1200)

  const indexes = new Map<number, number>()
  let legacy = createReply()
  legacy = applyEvent(
    legacy,
    { type: 'message_start', message: { id: 'msg-1', model: 'model' } },
    1000,
    indexes
  )
  legacy = applyEvent(
    legacy,
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    1000,
    indexes
  )
  legacy = applyEvent(
    legacy,
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '你' } },
    1000,
    indexes
  )
  legacy = applyEvent(
    legacy,
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '好' } },
    1000,
    indexes
  )
  legacy = applyEvent(legacy, { type: 'content_block_stop', index: 0 }, 1000, indexes)
  legacy = applyEvent(
    legacy,
    { type: 'message_delta', delta: { stop_reason: 'max_tokens', stop_sequence: null } },
    1000,
    indexes
  )
  legacy = applyEvent(legacy, { type: 'message_stop' }, 1000, indexes)
  legacy = settleReply(legacy, 'done', 1200)

  const textOnly = (blocks: AssistantMessage['blocks']) =>
    blocks.map((block) => (block.type === 'text' ? { type: block.type, text: block.text } : block))
  assert.deepEqual(textOnly(settled.blocks), textOnly(legacy.blocks))
  assert.equal(settled.stopReason, legacy.stopReason)
  assert.equal(canContinueReply(settled), false)
  assert.equal(Object.hasOwn(legacy.blocks[0] ?? {}, 'citations'), true)
  assert.equal(Object.hasOwn(settled.blocks[0] ?? {}, 'citations'), false)

  /**
   * 若把思考块交给现有 applyEvent，其 content_block_start 必须带 signature 字段，并会写入 citations 空数组；
   * 供应端点没有签名，因此思考由 applyProviderChatEvent 独立归并，不经过旧 reducer。
   */
  let legacyThinking = createReply()
  const thinkingIndexes = new Map<number, number>()
  legacyThinking = applyEvent(
    legacyThinking,
    {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'thinking', thinking: '', signature: '' },
    },
    1000,
    thinkingIndexes
  )
  const block = legacyThinking.blocks[0]
  assert.equal(block?.type, 'thinking')
  assert.equal(Object.hasOwn(block ?? {}, 'signature'), true)
  const ours = createProviderChatStreamState()
  const providerThinking = applyProviderChatEvent(
    createReply(),
    { type: 'thinking_delta', thinking: '想' },
    1000,
    ours
  )
  assert.equal(Object.hasOwn(providerThinking.blocks[0] ?? {}, 'signature'), false)
})

test('本地标题取首条非空行、合并空白并截断', () => {
  assert.equal(toProviderChatLocalTitle('\n  \n  第一行  内容 \n第二行'), '第一行 内容')
  assert.equal(toProviderChatLocalTitle('   \n\t  '), null)
  assert.equal(toProviderChatLocalTitle(''), null)
  const long = '字'.repeat(100)
  assert.equal(toProviderChatLocalTitle(long), '字'.repeat(PROVIDER_CHAT_LOCAL_TITLE_MAX_LENGTH))
  assert.equal(toProviderChatLocalTitle('a'.repeat(59) + '   bb'), 'a'.repeat(59))
})

test('供应端点错误按 code/status 归类，不复用宿主 DeepSeek 的改 Key 或充值动作', () => {
  const hostError = (code: string, status?: number) => ({
    name: 'HostProviderError',
    code,
    sourceId: 'demo-source',
    detail: 'raw upstream detail',
    ...(status === undefined ? {} : { status }),
  })
  assert.deepEqual(classifyProviderChatError(hostError('credential-missing')), {
    kind: 'credential-missing',
    retryable: false,
    needsCredential: true,
  })
  assert.deepEqual(classifyProviderChatError(hostError('credential-stale')), {
    kind: 'credential-stale',
    retryable: false,
    needsCredential: true,
  })
  assert.deepEqual(classifyProviderChatError(hostError('credential-rejected', 401)), {
    kind: 'credential-rejected',
    status: 401,
    retryable: false,
    needsCredential: true,
  })
  assert.deepEqual(classifyProviderChatError(hostError('source-unavailable')), {
    kind: 'source-unavailable',
    retryable: false,
    needsCredential: false,
  })
  assert.deepEqual(classifyProviderChatError(hostError('capability-unimplemented')), {
    kind: 'capability-unimplemented',
    retryable: false,
    needsCredential: false,
  })
  assert.deepEqual(classifyProviderChatError(hostError('endpoint-unreachable')), {
    kind: 'endpoint-unreachable',
    retryable: true,
    needsCredential: false,
  })
  assert.deepEqual(classifyProviderChatError(hostError('protocol-error', 402)), {
    kind: 'insufficient-balance',
    status: 402,
    retryable: false,
    needsCredential: false,
  })
  assert.deepEqual(classifyProviderChatError(hostError('protocol-error', 429)), {
    kind: 'rate-limited',
    status: 429,
    retryable: true,
    needsCredential: false,
  })
  assert.deepEqual(classifyProviderChatError(hostError('protocol-error', 503)), {
    kind: 'server-busy',
    status: 503,
    retryable: true,
    needsCredential: false,
  })
  assert.deepEqual(classifyProviderChatError(hostError('protocol-error', 400)), {
    kind: 'protocol-error',
    status: 400,
    retryable: false,
    needsCredential: false,
  })
  assert.deepEqual(classifyProviderChatError(hostError('protocol-error')), {
    kind: 'protocol-error',
    retryable: false,
    needsCredential: false,
  })
  const abort = new Error('aborted')
  abort.name = 'AbortError'
  assert.deepEqual(classifyProviderChatError(abort), {
    kind: 'aborted',
    retryable: false,
    needsCredential: false,
  })
  assert.deepEqual(classifyProviderChatError(new Error('boom')), {
    kind: 'unknown',
    retryable: false,
    needsCredential: false,
  })
  assert.deepEqual(classifyProviderChatError({ code: 'ERR_OTHER', status: 401 }), {
    kind: 'unknown',
    retryable: false,
    needsCredential: false,
  })
  assert.deepEqual(classifyProviderChatError(null), {
    kind: 'unknown',
    retryable: false,
    needsCredential: false,
  })
  assert.deepEqual(
    Object.keys(classifyProviderChatError(hostError('protocol-error', 503))).sort(),
    ['kind', 'needsCredential', 'retryable', 'status']
  )
})

test('供应端点继续生成只对停止、出错或达到上限且有正文的回复开放，并用上下文重发而非 prefix', () => {
  const provider = {
    sourceId: 'demo-source',
    label: '演示端点',
    format: 'openai-chat' as const,
    model: 'demo-model',
  }
  const stopped = createReply({
    provider,
    status: 'stopped',
    blocks: [
      { type: 'thinking', thinking: '思考', startedAt: 1, endedAt: 2 },
      { type: 'text', text: '已到达正文' },
    ],
  })
  assert.equal(canContinueProviderReply(stopped), true)
  assert.equal(canContinueProviderReply({ ...stopped, status: 'error' }), true)
  assert.equal(
    canContinueProviderReply({ ...stopped, status: 'done', stopReason: 'max_tokens' }),
    true
  )
  assert.equal(canContinueProviderReply({ ...stopped, status: 'done', stopReason: 'end_turn' }), false)
  assert.equal(canContinueProviderReply({ ...stopped, status: 'done', stopReason: 'refusal' }), false)
  assert.equal(canContinueProviderReply({ ...stopped, status: 'done', stopReason: 'tool_use' }), false)
  assert.equal(canContinueProviderReply({ ...stopped, status: 'pending' }), false)
  assert.equal(canContinueProviderReply({ ...stopped, blocks: [] }), false)
  assert.equal(
    canContinueProviderReply({
      ...stopped,
      blocks: [{ type: 'thinking', thinking: '只有思考', startedAt: 1, endedAt: 2 }],
    }),
    false
  )
  assert.equal(canContinueProviderReply({ ...stopped, provider: undefined }), false)

  const base: MessageParam[] = [{ role: 'user', content: '原问题' }]
  const continued = appendProviderContinuationMessages(base, stopped)
  assert.equal(base.length, 1, '不修改传入的消息数组')
  assert.deepEqual(continued, [
    { role: 'user', content: '原问题' },
    { role: 'assistant', content: [{ type: 'text', text: '已到达正文' }] },
    { role: 'user', content: PROVIDER_CHAT_CONTINUATION_PROMPT },
  ])
  const payload = toProviderChatPayload({
    source: source(),
    request: createRequest({ messages: continued }),
    model: 'demo-model',
  })
  assert.equal(payload.messages.at(-2)?.role, 'assistant')
  assert.deepEqual(payload.messages.at(-1), {
    role: 'user',
    content: PROVIDER_CHAT_CONTINUATION_PROMPT,
  })
  assert.deepEqual(appendProviderContinuationMessages(base, createReply({ provider, status: 'stopped' })), base)
})
