/**
 * 离线用例：消息流事件解析只消费协议必需字段，并按契约过滤无效内容。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readMessageEvent } from './parseEvent.js'

const record = (value: unknown): Record<string, unknown> => value as Record<string, unknown>
const usage = {
  input_tokens: 10,
  cache_creation_input_tokens: 1,
  cache_read_input_tokens: 2,
  output_tokens: 3,
}

const startEvent = (extra: Record<string, unknown> = {}) => ({ type: 'message_start', ...extra })

const startBlock = (contentBlock: unknown, index: unknown = 0) => ({
  type: 'content_block_start',
  index,
  content_block: contentBlock,
})

const deltaEvent = (delta: unknown, index: unknown = 0) => ({
  type: 'content_block_delta',
  index,
  delta,
})

const validCitation = {
  type: 'web_search_result_location',
  url: 'https://example.test/source',
  title: '来源标题',
  cited_text: '引用正文',
  encrypted_index: '',
}

const validSearchResult = {
  type: 'web_search_result',
  title: '结果标题',
  url: 'https://example.test/result',
  snippet: '摘要',
  site_name: null,
  site_icon: null,
  page_age: null,
}

test('message_start 保留有效 usage 与额外字段，usage 缺失或非数字时收敛为 undefined', () => {
  const extra = { request_id: 'req-1', message: { id: 'msg-1', model: 'deepseek-chat', usage, note: 'keep' } }
  const valid = readMessageEvent(startEvent(extra))
  assert.deepEqual(valid, {
    type: 'message_start',
    request_id: 'req-1',
    message: { id: 'msg-1', model: 'deepseek-chat', usage, note: 'keep' },
  })
  assert.equal(record(record(valid).message).usage, usage)

  const withoutUsage = startEvent({ message: { id: 'msg-2', model: 'deepseek-chat' } })
  assert.equal(record(record(readMessageEvent(withoutUsage)).message).usage, undefined)

  for (const invalid of [null, [], 'usage', { ...usage, output_tokens: '3' }, { ...usage, input_tokens: NaN }, { ...usage, cache_read_input_tokens: Infinity }]) {
    const event = readMessageEvent(startEvent({ message: { id: 'msg-3', model: 'deepseek-chat', usage: invalid } }))
    assert.deepEqual(record(record(event).message).usage, undefined, JSON.stringify(invalid))
  }

  for (const message of [undefined, null, [], 'message']) {
    assert.equal(readMessageEvent(startEvent({ message })), null)
  }
})

test('content_block_start 接受 text 与 thinking，正文引用按结构过滤且额外字段原样保留', () => {
  const badCitation = { type: 'web_search_result_location', url: 3, title: null }
  const text = readMessageEvent(
    startBlock(
      { type: 'text', text: '正文', citations: [validCitation, badCitation, null], trace: 'keep' },
      2
    )
  )
  assert.deepEqual(text, {
    type: 'content_block_start',
    index: 2,
    content_block: { type: 'text', text: '正文', citations: [validCitation], trace: 'keep' },
  })
  const textWithoutCitations = readMessageEvent(startBlock({ type: 'text', text: '正文' }))
  assert.equal('citations' in record(record(textWithoutCitations).content_block), false)
  const textWithEmptyCitations = readMessageEvent(startBlock({ type: 'text', text: '正文', citations: 'bad' }))
  assert.deepEqual(record(record(textWithEmptyCitations).content_block).citations, [])

  const thinking = { type: 'thinking', thinking: '思考', signature: 'sig', server: 'keep' }
  assert.deepEqual(readMessageEvent(startBlock(thinking, 1)), {
    type: 'content_block_start',
    index: 1,
    content_block: thinking,
  })
  const optionalSignature = readMessageEvent(startBlock({ type: 'thinking', thinking: '思考', signature: 3 }))
  assert.equal(record(record(optionalSignature).content_block).signature, undefined)

  for (const block of [
    { type: 'text', text: 3 },
    { type: 'thinking', thinking: null },
    { type: 'unknown', text: '正文' },
    null,
    [],
  ]) {
    assert.equal(readMessageEvent(startBlock(block)), null, JSON.stringify(block))
  }
  for (const index of [-1, 1.5, NaN, Infinity, '0']) {
    assert.equal(readMessageEvent(startBlock({ type: 'text', text: '正文' }, index)), null, String(index))
  }
  assert.equal(
    readMessageEvent({ type: 'content_block_start', index: undefined, content_block: { type: 'text', text: '正文' } }),
    null
  )
})

test('content_block_start 的 server_tool_use 正例保留额外字段，缺字段或非法 kind/name/action 被拒绝', () => {
  const block = {
    type: 'server_tool_use',
    id: 'srvtoolu-1',
    kind: 'search',
    name: 'deepseek_web_search',
    caller: { type: 'direct' },
    input: { action: 'search', queries: ['关键词'], query: '关键词' },
  }
  assert.deepEqual(readMessageEvent(startBlock(block, 3)), {
    type: 'content_block_start',
    index: 3,
    content_block: block,
  })
  for (const input of [
    { action: 'open_page', url: 'https://example.test/page' },
    { action: 'read_link', url: 'https://example.test/page' },
    { action: 'find_in_page', url: 'https://example.test/page', pattern: '关键词' },
  ]) {
    assert.equal(
      record(record(readMessageEvent(startBlock({ ...block, input }))).content_block).type,
      'server_tool_use'
    )
  }

  const invalidBlocks = [
    { ...block, id: 3 },
    { ...block, kind: 'unknown' },
    { ...block, name: 'unknown_tool' },
    { ...block, input: null },
    { ...block, input: [] },
    { ...block, input: { action: 'unknown' } },
    { ...block, input: { action: 'search', queries: '关键词' } },
    { ...block, input: { action: 'search', queries: ['ok', 3] } },
    { ...block, input: { action: 'open_page', url: 3 } },
    { ...block, input: { action: 'find_in_page', url: 'https://example.test/page' } },
    { type: 'server_tool_use', kind: 'search', name: 'deepseek_web_search', input: { action: 'search', queries: [] } },
  ]
  for (const invalid of invalidBlocks) {
    assert.equal(readMessageEvent(startBlock(invalid)), null, JSON.stringify(invalid))
  }
})

test('content_block_start 的 web_search_tool_result 过滤非法结果并保留合法结果与错误项', () => {
  const errorItem = { type: 'web_search_tool_result_error', error_code: 'unavailable' }
  const badResult = { ...validSearchResult, url: 3 }
  const block = {
    type: 'web_search_tool_result',
    tool_use_id: 'srvtoolu-2',
    kind: 'image_search',
    content: [validSearchResult, errorItem, badResult, null, { type: 'web_search_result_error' }],
    trace: 'keep',
  }
  assert.deepEqual(readMessageEvent(startBlock(block)), {
    type: 'content_block_start',
    index: 0,
    content_block: { ...block, content: [validSearchResult, errorItem] },
  })

  for (const kind of ['search', 'deep_search', 'image_search', 'deep_image_search']) {
    assert.notEqual(readMessageEvent(startBlock({ ...block, kind })), null)
  }
  const invalidBlocks = [
    { ...block, tool_use_id: 3 },
    { ...block, kind: 'read_link' },
    { ...block, content: 'not-an-array' },
    { type: 'web_search_tool_result', kind: 'search', content: [] },
  ]
  for (const invalid of invalidBlocks) {
    assert.equal(readMessageEvent(startBlock(invalid)), null, JSON.stringify(invalid))
  }
  const filteredBlock = readMessageEvent(
    startBlock({
      ...block,
      content: [
        { type: 'web_search_tool_result_error', error_code: 3 },
        { ...validSearchResult, title: 3 },
        { ...validSearchResult, snippet: 3 },
      ],
    })
  )
  assert.deepEqual(record(record(filteredBlock).content_block).content, [])
})

test('content_block_start 的 web_fetch_tool_result 校验成功与错误内容，缺字段和非法 kind 被拒绝', () => {
  const resultContent = {
    type: 'web_fetch_result',
    url: 'https://example.test/page',
    content: { type: 'document', title: '标题', source: { type: 'text', media_type: 'text/plain', data: '' } },
    published_at: null,
  }
  const errorContent = { type: 'web_fetch_tool_result_error', error_code: 'url_not_accessible' }
  for (const [kind, content] of [['read_link', resultContent], ['deep_search', errorContent]] as const) {
    const block = {
      type: 'web_fetch_tool_result',
      tool_use_id: 'srvtoolu-3',
      kind,
      content,
      signature: 'encrypted-page',
      trace: 'keep',
    }
    assert.deepEqual(readMessageEvent(startBlock(block)), {
      type: 'content_block_start',
      index: 0,
      content_block: block,
    })
  }

  const invalidBlocks = [
    { type: 'web_fetch_tool_result', kind: 'read_link', content: errorContent },
    { type: 'web_fetch_tool_result', tool_use_id: 'srvtoolu-3', kind: 'search', content: errorContent },
    { type: 'web_fetch_tool_result', tool_use_id: 'srvtoolu-3', kind: 'read_link', content: null },
    {
      type: 'web_fetch_tool_result',
      tool_use_id: 'srvtoolu-3',
      kind: 'read_link',
      content: { ...errorContent, error_code: 3 },
    },
    {
      type: 'web_fetch_tool_result',
      tool_use_id: 'srvtoolu-3',
      kind: 'read_link',
      content: { ...resultContent, url: 3 },
    },
    {
      type: 'web_fetch_tool_result',
      tool_use_id: 'srvtoolu-3',
      kind: 'read_link',
      content: { ...resultContent, content: 'not-an-object' },
    },
    {
      type: 'web_fetch_tool_result',
      tool_use_id: 'srvtoolu-3',
      kind: 'read_link',
      content: { ...resultContent, published_at: 3 },
    },
  ]
  for (const invalid of invalidBlocks) {
    assert.equal(readMessageEvent(startBlock(invalid)), null, JSON.stringify(invalid))
  }
  const badSignature = readMessageEvent(
    startBlock({ type: 'web_fetch_tool_result', tool_use_id: 'srvtoolu-3', kind: 'deep_search', content: errorContent, signature: 3 })
  )
  assert.equal(record(record(badSignature).content_block).signature, undefined)
})

test('content_block_start 的 tool_use 原样通过但不展示内容，供归并层关闭续写', () => {
  const block = { type: 'tool_use', id: 'toolu-1', name: 'client_tool', input: { value: 1 }, extra: 'keep' }
  assert.deepEqual(readMessageEvent(startBlock(block, 4)), {
    type: 'content_block_start',
    index: 4,
    content_block: block,
  })
})

test('content_block_delta 接受 text/thinking/signature/citations 四类，并拒绝非法 delta 与 index', () => {
  const deltas = [
    { type: 'text_delta', text: '正文', extra: 'keep' },
    { type: 'thinking_delta', thinking: '思考' },
    { type: 'signature_delta', signature: 'sig' },
    { type: 'citations_delta', citation: validCitation },
  ]
  for (const delta of deltas) {
    assert.deepEqual(readMessageEvent(deltaEvent(delta, 5)), {
      type: 'content_block_delta',
      index: 5,
      delta,
    })
  }

  const invalidDeltas = [
    { type: 'text_delta', text: 3 },
    { type: 'thinking_delta', thinking: null },
    { type: 'signature_delta', signature: 3 },
    { type: 'citations_delta', citation: { ...validCitation, url: 3 } },
    { type: 'citations_delta', citation: { ...validCitation, title: 3 } },
    { type: 'input_json_delta', partial_json: '{}' },
    { type: 'unknown_delta' },
    null,
    [],
  ]
  for (const delta of invalidDeltas) {
    assert.equal(readMessageEvent(deltaEvent(delta)), null, JSON.stringify(delta))
  }
  for (const index of [-1, 1.5, NaN, '0']) {
    assert.equal(readMessageEvent(deltaEvent({ type: 'text_delta', text: '正文' }, index)), null, String(index))
  }
  assert.equal(
    readMessageEvent({ type: 'content_block_delta', index: undefined, delta: { type: 'text_delta', text: '正文' } }),
    null
  )
})

test('content_block_stop 只校验非负整数 index，message_delta 只接受合法 stop_reason', () => {
  assert.deepEqual(readMessageEvent({ type: 'content_block_stop', index: 6, trace: 'keep' }), {
    type: 'content_block_stop',
    index: 6,
    trace: 'keep',
  })
  for (const index of [-1, 1.5, NaN, '0', undefined]) {
    assert.equal(readMessageEvent({ type: 'content_block_stop', index }), null, String(index))
  }

  for (const stopReason of ['end_turn', 'max_tokens', 'tool_use', 'refusal']) {
    const event = readMessageEvent({
      type: 'message_delta',
      delta: { stop_reason: stopReason, stop_sequence: null, stop_details: null },
      usage,
      trace: 'keep',
    })
    assert.equal(record(record(event).delta).stop_reason, stopReason)
    assert.equal(record(event).usage, usage)
    assert.equal(record(event).trace, 'keep')
    assert.equal(record(record(event).delta).title, undefined)
  }
  for (const stopReason of ['stop', '', null, undefined, 3]) {
    assert.equal(readMessageEvent({ type: 'message_delta', delta: { stop_reason: stopReason } }), null, String(stopReason))
  }
  assert.equal(readMessageEvent({ type: 'message_delta', delta: null }), null)
  assert.equal(readMessageEvent({ type: 'message_delta' }), null)
  const invalidUsage = readMessageEvent({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: 'bad' })
  assert.equal(record(invalidUsage).usage, undefined)
  const invalidTitle = readMessageEvent({ type: 'message_delta', delta: { stop_reason: 'end_turn', title: 3 } })
  assert.equal(record(record(invalidTitle).delta).title, undefined)
})

test('message_stop 原样通过，未知事件、非对象与 null 静默丢弃', () => {
  assert.deepEqual(readMessageEvent({ type: 'message_stop', trace: 'keep' }), {
    type: 'message_stop',
    trace: 'keep',
  })
  for (const value of [
    { type: 'ping' },
    { type: 'error', error: { message: 'bad' } },
    {},
    [],
    'message_stop',
    3,
    null,
    undefined,
  ]) {
    assert.equal(readMessageEvent(value), null, JSON.stringify(value))
  }
})
