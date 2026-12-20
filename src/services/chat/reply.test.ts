/**
 * 离线用例：回复事件归并、落定状态与请求上下文转换。
 * 仅构造内存消息与事件，不访问网络、存储或浏览器 API。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { MessageStreamEvent, MessageUsage } from '../api/types.js'
import {
  applyEvent,
  canContinueReply,
  getContextRounds,
  getReplyText,
  getThinkingSeconds,
  settleReply,
  toRequestMessages,
} from './reply.js'
import type { AssistantMessage, FileAttachment, ReplyBlock, UserMessage } from './types.js'

const usage = (outputTokens: number): MessageUsage => ({
  input_tokens: 10,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 0,
  output_tokens: outputTokens,
})

const citation = {
  type: 'web_search_result_location' as const,
  url: 'https://example.com',
  title: 'Example',
  cited_text: 'quoted',
  encrypted_index: '',
}

const createReply = (overrides: Partial<AssistantMessage> = {}): AssistantMessage => ({
  id: 'reply-1',
  role: 'assistant',
  createdAt: 1000,
  model: 'deepseek-flash',
  prefix: true,
  status: 'done',
  blocks: [],
  ...overrides,
})

const createQuestion = (overrides: Partial<UserMessage> = {}): UserMessage => ({
  id: 'question-1',
  role: 'user',
  content: '最新提问',
  files: [],
  createdAt: 900,
  ...overrides,
})

const attachment = (
  id: string,
  serverId: string | null,
  isImage: boolean
): FileAttachment => ({
  id,
  serverId,
  name: `${id}.bin`,
  size: 1,
  isImage,
  mimeType: '',
})

const readLinkUse = (id: string) => ({
  type: 'server_tool_use' as const,
  id,
  name: 'deepseek_read_url' as const,
  input: { action: 'read_link' as const, url: 'https://example.com' },
  caller: { type: 'direct' as const },
  kind: 'read_link' as const,
})

const readLinkResult = (toolUseId: string, signature?: string) => ({
  type: 'web_fetch_tool_result' as const,
  tool_use_id: toolUseId,
  kind: 'read_link' as const,
  content: {
    type: 'web_fetch_result' as const,
    url: 'https://example.com',
    content: {
      type: 'document' as const,
      source: { type: 'text' as const, media_type: 'text/plain' as const, data: '' },
      title: null,
    },
    published_at: null,
  },
  ...(signature === undefined ? {} : { signature }),
})

const context = (text: string, latestReminder?: string): [UserMessage, AssistantMessage] => [
  createQuestion({ id: `question-${text}`, content: text }),
  createReply({
    id: `reply-${text}`,
    blocks: [{ type: 'text', text: `回答：${text}` }],
    ...(latestReminder === undefined ? {} : { latestReminder }),
  }),
]

test('applyEvent 归并用量、文本、思考、签名、引用与结束状态且不修改原回复', () => {
  const original = createReply({ status: 'pending', blocks: [] })
  const originalSnapshot = structuredClone(original)
  const indexes = new Map<number, number>()
  let reply = applyEvent(
    original,
    { type: 'message_start', message: { id: 'msg-1', model: 'model', usage: usage(0) } },
    1000,
    indexes
  )
  assert.equal(reply.status, 'streaming')
  assert.deepEqual(reply.usage, usage(0))

  const events: MessageStreamEvent[] = [
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '开始' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '回答' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'citations_delta', citation } },
    { type: 'content_block_start', index: 1, content_block: { type: 'thinking', thinking: '推', signature: '' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'thinking_delta', thinking: '理' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'signature_delta', signature: 'sig' } },
    { type: 'content_block_stop', index: 1 },
    { type: 'content_block_stop', index: 0 },
    {
      type: 'message_delta',
      delta: { stop_reason: 'end_turn', stop_sequence: null },
      usage: usage(12),
    },
  ]
  for (const event of events) {
    reply = applyEvent(reply, event, 2000, indexes)
  }

  assert.deepEqual(reply.blocks, [
    { type: 'text', text: '开始回答', citations: [citation] },
    { type: 'thinking', thinking: '推理', signature: 'sig', startedAt: 2000, endedAt: 2000 },
  ])
  assert.equal(reply.stopReason, 'end_turn')
  assert.deepEqual(reply.stopDetails, undefined)
  assert.deepEqual(reply.usage, usage(12))
  assert.deepEqual(indexes, new Map())
  assert.deepEqual(original, originalSnapshot)
})

test('applyEvent 跳过未知增量，客户端工具调用关闭续写且不占块索引', () => {
  const indexes = new Map<number, number>()
  const withText = applyEvent(
    createReply({ status: 'pending' }),
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '正文' } },
    1000,
    indexes
  )
  assert.deepEqual(indexes, new Map([[0, 0]]))
  assert.deepEqual(
    applyEvent(
      withText,
      { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{}' } },
      1000,
      indexes
    ).blocks,
    [{ type: 'text', text: '正文', citations: [] }]
  )
  const withTool = applyEvent(
    withText,
    {
      type: 'content_block_start',
      index: 1,
      content_block: { type: 'tool_use', id: 'client-1', name: 'client', input: {} },
    },
    1000,
    indexes
  )
  assert.equal(withTool.prefix, false)
  assert.equal(withTool.blocks.length, 1)
  assert.equal(indexes.has(1), false)
})

test('settleReply 保存错误与结束状态，并为未收尾思考补上结束时间', () => {
  const reply = createReply({
    status: 'streaming',
    blocks: [
      { type: 'text', text: '部分正文' },
      { type: 'thinking', thinking: '未收尾思考', startedAt: 1000 },
    ],
  })
  const error = { kind: 'network' as const, message: '请求失败' }
  const settled = settleReply(reply, 'error', 3700, error)
  assert.equal(settled.status, 'error')
  assert.deepEqual(settled.error, error)
  assert.deepEqual(settled.blocks, [
    { type: 'text', text: '部分正文' },
    { type: 'thinking', thinking: '未收尾思考', startedAt: 1000, endedAt: 3700 },
  ])
  assert.equal(settleReply(reply, 'stopped', 3700).status, 'stopped')
  assert.equal(settleReply(reply, 'done', 3700).status, 'done')
})

test('settleReply 在拒绝回复中丢弃正文与思考，保留模板和工具块', () => {
  const reply = createReply({
    status: 'streaming',
    stopReason: 'refusal',
    blocks: [
      { type: 'thinking', thinking: '不能展示', startedAt: 1000 },
      { type: 'text', text: '不能展示的正文' },
      { type: 'text', text: '可复制模板', isTemplate: true },
      readLinkUse('tool-1'),
      readLinkResult('tool-1', 'signed'),
    ],
  })
  const settled = settleReply(reply, 'done', 2000)
  assert.deepEqual(settled.blocks, [
    { type: 'text', text: '可复制模板', isTemplate: true },
    readLinkUse('tool-1'),
    readLinkResult('tool-1', 'signed'),
  ])
  assert.equal(settled.status, 'done')
})

test('getReplyText 只拼接正文且忽略空文本块，getThinkingSeconds 至少一秒', () => {
  const blocks: ReplyBlock[] = [
    { type: 'thinking', thinking: '思考内容' },
    { type: 'text', text: '第一段' },
    { type: 'text', text: '' },
    readLinkUse('tool-1'),
    { type: 'text', text: '第二段' },
  ]
  assert.equal(getReplyText(createReply({ blocks })), '第一段第二段')
  assert.equal(getReplyText(createReply()), '')
  assert.equal(getThinkingSeconds(1000, 1000), 1)
  assert.equal(getThinkingSeconds(1000, 1400), 1)
  assert.equal(getThinkingSeconds(1000, 3800), 3)
})

test('canContinueReply 只接受可续写的前缀与停止状态', () => {
  const normal = createReply({
    status: 'stopped',
    stopReason: 'max_tokens',
    blocks: [{ type: 'text', text: '未完正文' }],
  })
  assert.equal(canContinueReply(normal), true)
  assert.equal(
    canContinueReply(createReply({ status: 'done', stopReason: 'max_tokens', blocks: normal.blocks })),
    true
  )
  const blocked: AssistantMessage[] = [
    createReply({ status: 'error', stopReason: 'max_tokens', blocks: normal.blocks }),
    createReply({ status: 'done', stopReason: 'end_turn', blocks: normal.blocks }),
    createReply({ ...normal, prefix: false }),
    createReply({ status: 'done', stopReason: 'refusal', blocks: normal.blocks }),
    createReply({ status: 'done', stopReason: 'tool_use', blocks: normal.blocks }),
    createReply({ status: 'stopped', blocks: [readLinkUse('tool-1')] }),
    createReply({ status: 'stopped', blocks: [readLinkResult('tool-1', 'signed')] }),
    createReply({ status: 'stopped', blocks: [{ type: 'text', text: '模板', isTemplate: true }] }),
  ]
  for (const reply of blocked) {
    assert.equal(canContinueReply(reply), false)
  }
})

test('getContextRounds 只保留有可用回答的成对问答轮次', () => {
  const [firstQuestion, firstReply] = context('第一轮')
  const [secondQuestion, secondReply] = context('第二轮')
  const history = [
    createQuestion({ id: 'orphan', content: '无回答' }),
    firstQuestion,
    firstReply,
    createQuestion({ id: 'failed-question', content: '失败轮次' }),
    createReply({ id: 'failed-reply', status: 'error', blocks: [{ type: 'text', text: '失败' }] }),
    createQuestion({ id: 'empty-question', content: '空回答' }),
    createReply({ id: 'empty-reply', blocks: [] }),
    createQuestion({ id: 'refused-question', content: '拒绝轮次' }),
    createReply({ id: 'refused-reply', stopReason: 'refusal', blocks: [{ type: 'text', text: '拒绝' }] }),
    createQuestion({ id: 'template-question', content: '模板轮次' }),
    createReply({ id: 'template-reply', blocks: [{ type: 'text', text: '模板', isTemplate: true }] }),
    secondQuestion,
    secondReply,
  ]
  assert.deepEqual(getContextRounds(history), [[firstQuestion, firstReply], [secondQuestion, secondReply]])
})

test('toRequestMessages 过滤不可用上下文与无 serverId 附件，并只对变化提醒落快照', () => {
  const [firstQuestion, firstReply] = context('第一轮', '提醒一')
  const [secondQuestion, secondReply] = context('第二轮', '提醒一')
  const [thirdQuestion, thirdReply] = context('第三轮', '提醒二')
  const failedQuestion = createQuestion({ id: 'failed-question', content: '失败轮次' })
  const failedReply = createReply({ id: 'failed-reply', status: 'error', blocks: [{ type: 'text', text: '失败' }] })
  const localOnly = createQuestion({
    id: 'local-only',
    content: '',
    files: [attachment('local', null, false)],
  })
  const localReply = createReply({ id: 'local-reply', blocks: [{ type: 'text', text: '有回答' }] })
  const uploaded = createQuestion({
    id: 'uploaded-question',
    content: '带文件',
    files: [attachment('doc', 'file-doc', false), attachment('image', 'file-image', true), attachment('missing', null, true)],
  })
  const uploadedReply = createReply({ id: 'uploaded-reply', blocks: [{ type: 'text', text: '已收到' }] })
  const messages = toRequestMessages(
    [
      firstQuestion,
      firstReply,
      failedQuestion,
      failedReply,
      localOnly,
      localReply,
      secondQuestion,
      secondReply,
      thirdQuestion,
      thirdReply,
      uploaded,
      uploadedReply,
    ],
    createQuestion({
      id: 'question-with-file',
      files: [attachment('question-file', 'file-question', true)],
    }),
    undefined,
    false,
    '提醒二'
  )
  assert.deepEqual(messages, [
    { role: 'latest_reminder', content: '提醒一' },
    { role: 'user', content: '第一轮' },
    { role: 'assistant', content: [{ type: 'text', text: '回答：第一轮' }] },
    { role: 'user', content: '第二轮' },
    { role: 'assistant', content: [{ type: 'text', text: '回答：第二轮' }] },
    { role: 'latest_reminder', content: '提醒二' },
    { role: 'user', content: '第三轮' },
    { role: 'assistant', content: [{ type: 'text', text: '回答：第三轮' }] },
    {
      role: 'user',
      content: [
        { type: 'document', source: { type: 'file', file_id: 'file-doc' } },
        { type: 'image', source: { type: 'file', file_id: 'file-image' } },
        { type: 'text', text: '带文件' },
      ],
    },
    { role: 'assistant', content: [{ type: 'text', text: '已收到' }] },
    {
      role: 'user',
      content: [
        { type: 'image', source: { type: 'file', file_id: 'file-question' } },
        { type: 'text', text: '最新提问' },
      ],
    },
  ])
})

test('toRequestMessages 将已上传文件块放在正文前且排除无 serverId 附件', () => {
  const question = createQuestion({
    content: '请处理附件',
    files: [attachment('image', 'file-image', true), attachment('missing', null, false)],
  })
  assert.deepEqual(toRequestMessages([], question), [
    {
      role: 'user',
      content: [
        { type: 'image', source: { type: 'file', file_id: 'file-image' } },
        { type: 'text', text: '请处理附件' },
      ],
    },
  ])
})

test('toRequestMessages 省略历史思考、工具块与模板提示，按间隔合并正文', () => {
  const [question, reply] = context('历史轮次')
  reply.blocks = [
    { type: 'text', text: '第一段' },
    { type: 'text', text: '续段' },
    { type: 'thinking', thinking: '历史思考', signature: 'secret-signature' },
    { type: 'text', text: '思考后' },
    readLinkResult('unsigned', '   '),
  ]
  assert.deepEqual(toRequestMessages([question, reply], createQuestion()), [
    { role: 'user', content: '历史轮次' },
    {
      role: 'assistant',
      content: [
        { type: 'text', text: '第一段续段' },
        { type: 'text', text: '\n\n思考后' },
      ],
    },
    { role: 'user', content: '最新提问' },
  ])

  reply.blocks.push({ type: 'text', text: '模板提示', isTemplate: true })
  assert.deepEqual(toRequestMessages([question, reply], createQuestion()), [
    { role: 'user', content: '最新提问' },
  ])
})

test('toRequestMessages 只在签名有效时回传成对的 read_link 调用与结果', () => {
  const [question, reply] = context('阅读链接')
  reply.blocks = [
    { type: 'text', text: '正文' },
    readLinkUse('signed'),
    readLinkResult('signed', 'signature'),
    readLinkUse('unsigned'),
    readLinkResult('unsigned'),
    readLinkUse('empty-signature'),
    readLinkResult('empty-signature', '   '),
  ]
  assert.deepEqual(toRequestMessages([question, reply], createQuestion()), [
    { role: 'user', content: '阅读链接' },
    {
      role: 'assistant',
      content: [
        { type: 'text', text: '正文' },
        { type: 'server_tool_use', id: 'signed', name: 'deepseek_read_url', input: { action: 'read_link', url: 'https://example.com' }, kind: 'read_link' },
        readLinkResult('signed', 'signature'),
      ],
    },
    { role: 'user', content: '最新提问' },
  ])
})

test('toRequestMessages 续写前缀只含非空白正文或思考，历史思考不回传', () => {
  const prefix = createReply({
    status: 'done',
    stopReason: 'max_tokens',
    thinking: true,
    blocks: [
      { type: 'thinking', thinking: '   ', signature: 'empty' },
      { type: 'text', text: '   ' },
    ],
  })
  assert.deepEqual(toRequestMessages([], createQuestion(), prefix, true), [
    { role: 'user', content: '最新提问' },
  ])
  prefix.blocks = [{ type: 'thinking', thinking: '本轮思考', signature: 'current' }, { type: 'text', text: '续写正文' }]
  assert.deepEqual(toRequestMessages([], createQuestion(), prefix, true), [
    { role: 'user', content: '最新提问' },
    {
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: '本轮思考', signature: 'current' },
        { type: 'text', text: '续写正文' },
      ],
    },
  ])
  assert.deepEqual(toRequestMessages([], createQuestion(), prefix, false), [
    { role: 'user', content: '最新提问' },
    { role: 'assistant', content: [{ type: 'text', text: '续写正文' }] },
  ])
})

test('toRequestMessages 只在首次或内容变化时插入提醒，并在无变化时跳过末尾快照', () => {
  const [question, reply] = context('有提醒', '提醒一')
  assert.deepEqual(toRequestMessages([question, reply], createQuestion(), undefined, false, '提醒一'), [
    { role: 'latest_reminder', content: '提醒一' },
    { role: 'user', content: '有提醒' },
    { role: 'assistant', content: [{ type: 'text', text: '回答：有提醒' }] },
    { role: 'user', content: '最新提问' },
  ])
  assert.deepEqual(toRequestMessages([], createQuestion(), undefined, false, '提醒二'), [
    { role: 'latest_reminder', content: '提醒二' },
    { role: 'user', content: '最新提问' },
  ])
})
