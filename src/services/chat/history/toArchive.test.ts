/**
 * 离线用例：会话导出转换只消费内存对象，覆盖消息树规范化、片段内容、状态与索引字段。
 * i18n 依赖设置状态，因此按 settings.test.ts 的方式安装可还原的 localStorage 与 navigator 桩。
 */
import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import type {
  ServerToolUseBlock,
  WebFetchResult,
  WebFetchToolResultBlock,
  WebSearchResult,
  WebSearchToolResultBlock,
} from '../../api/types.js'
import type {
  AssistantMessage,
  FileAttachment,
  Message,
  ReplyBlock,
  Session,
  UserMessage,
} from '../types.js'
import type { ExportImage } from './toArchive.js'
import type { Fragment, SessionFile } from './format.js'

const host = globalThis as unknown as Record<string, unknown>
host.__API_ORIGIN__ = 'https://api.example.com'

const T0 = Date.parse('2026-01-01T00:00:00.000Z')
const T1 = Date.parse('2026-01-01T00:00:01.000Z')
const T2 = Date.parse('2026-01-01T00:00:02.000Z')
const T3 = Date.parse('2026-01-01T00:00:03.000Z')
const T4 = Date.parse('2026-01-01T00:00:04.000Z')
const T5 = Date.parse('2026-01-01T00:00:05.000Z')
const T6 = Date.parse('2026-01-01T00:00:06.000Z')
const iso = (ms: number): string => new Date(ms).toISOString()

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

const installGlobals = (): void => {
  Object.defineProperty(globalThis, 'localStorage', {
    value: createStorage(),
    configurable: true,
    writable: true,
  })
  Object.defineProperty(globalThis, 'navigator', {
    value: { language: 'en-US' },
    configurable: true,
    writable: true,
  })
}

const restoreGlobal = (
  name: 'localStorage' | 'navigator',
  original: PropertyDescriptor | undefined
): void => {
  if (original) {
    Object.defineProperty(globalThis, name, original)
  } else {
    Reflect.deleteProperty(globalThis, name)
  }
}

installGlobals()
const { useSettings } = await import('../../settings.js')
const { BackupError } = await import('./errors.js')
const { toIndexEntry, toSessionFile } = await import('./toArchive.js')
const { readSessionFile } = await import('./schema.js')
const { toLocalSession } = await import('./toLocal.js')

beforeEach(() => {
  installGlobals()
  useSettings.setState({
    apiKey: null,
    locale: 'en-US',
    themePreference: 'system',
    location: null,
    ttsVoice: 'stella',
    thinking: false,
    search: false,
    allowLanHttp: false,
    siderCollapsed: false,
  })
})

afterEach(() => {
  restoreGlobal('localStorage', originalLocalStorage)
  restoreGlobal('navigator', originalNavigator)
})

const usage = (
  input: number,
  creation: number,
  read: number,
  output: number
) => ({
  input_tokens: input,
  cache_creation_input_tokens: creation,
  cache_read_input_tokens: read,
  output_tokens: output,
})

const attachment = (
  id: string,
  name: string,
  isImage: boolean,
  size: number
): FileAttachment => ({
  id,
  serverId: null,
  ...(isImage ? { imageSizeChecked: true } : {}),
  name,
  size,
  isImage,
  mimeType: isImage ? 'image/png' : 'application/pdf',
})

const user = (id: string, overrides: Partial<UserMessage> = {}): UserMessage => ({
  id,
  role: 'user',
  content: 'question',
  files: [],
  createdAt: T0,
  ...overrides,
})

const reply = (id: string, overrides: Partial<AssistantMessage> = {}): AssistantMessage => ({
  id,
  role: 'assistant',
  createdAt: T1,
  model: null,
  prefix: false,
  status: 'done',
  stopReason: 'end_turn',
  blocks: [{ type: 'text', text: 'answer' }],
  usage: usage(10, 2, 3, 4),
  ...overrides,
})

const sessionOf = (messages: Message[], overrides: Partial<Session> = {}): Session => ({
  id: 'session-1',
  title: 'Session title',
  createdAt: T0,
  updatedAt: T5,
  messages,
  ...overrides,
})

type ExportImageCall = { id: string; name: string; isImage: boolean }

const recordingExportImage = (resolve: (file: ExportImageCall) => string | null): {
  exportImage: ExportImage
  calls: ExportImageCall[]
} => {
  const calls: ExportImageCall[] = []
  const exportImage: ExportImage = (file) => {
    const call = { id: file.id, name: file.name, isImage: file.isImage }
    calls.push(call)
    return resolve(call)
  }
  return { exportImage, calls }
}

const noExport = recordingExportImage(() => null).exportImage

const fragmentsOf = (blocks: ReplyBlock[]): Fragment[] =>
  toSessionFile(sessionOf([reply('a1', { blocks })]), noExport).messages[0].fragments

const toolUse = (
  id: string,
  input: ServerToolUseBlock['input'],
  kind: ServerToolUseBlock['kind'] = 'search',
  name: ServerToolUseBlock['name'] = 'deepseek_web_search'
): ServerToolUseBlock => ({
  type: 'server_tool_use',
  id,
  name,
  input,
  caller: { type: 'direct' },
  kind,
})

const searchResultOf = (
  url: string,
  title: string,
  pageAge: string | null
): WebSearchResult => ({
  type: 'web_search_result',
  title,
  url,
  snippet: 'snippet',
  site_icon: null,
  site_name: 'Example',
  encrypted_content: 'encrypted',
  page_age: pageAge,
})

const searchResultsOf = (
  toolUseId: string,
  content: WebSearchToolResultBlock['content']
): WebSearchToolResultBlock => ({
  type: 'web_search_tool_result',
  tool_use_id: toolUseId,
  content,
  kind: 'search',
})

const fetchResultOf = (
  url: string,
  title: string | null,
  publishedAt: string | null
): WebFetchResult => ({
  type: 'web_fetch_result',
  url,
  content: {
    type: 'document',
    source: { type: 'text', media_type: 'text/plain', data: '' },
    title,
  },
  published_at: publishedAt,
})

const fetchResultOfBlock = (
  toolUseId: string,
  kind: WebFetchToolResultBlock['kind'],
  content: WebFetchToolResultBlock['content'],
  signature?: string
): WebFetchToolResultBlock => ({
  type: 'web_fetch_tool_result',
  tool_use_id: toolUseId,
  content,
  kind,
  ...(signature === undefined ? {} : { signature }),
})

test('线性会话按创建顺序重编号并保留当前路径终点', () => {
  const { exportImage } = recordingExportImage(() => null)
  const file = toSessionFile(
    sessionOf(
      [
        user('u1', { createdAt: T0, content: 'first' }),
        reply('a1', {
          createdAt: T1,
          blocks: [{ type: 'text', text: 'first answer' }],
        }),
        user('u2', { createdAt: T2, content: 'second' }),
        reply('a2', {
          createdAt: T3,
          thinking: true,
          usage: usage(5, 0, 0, 1),
          blocks: [{ type: 'text', text: 'second answer' }],
        }),
      ],
      { id: 'session-linear', title: 'Linear session', updatedAt: T4 }
    ),
    exportImage
  )

  assert.deepEqual(file, {
    id: 'session-linear',
    title: 'Linear session',
    pinned: false,
    current_message_id: 4,
    inserted_at: iso(T0),
    updated_at: iso(T4),
    messages: [
      {
        id: 1,
        parent_id: null,
        role: 'USER',
        status: 'FINISHED',
        thinking_enabled: false,
        search_enabled: false,
        accumulated_token_usage: 0,
        inserted_at: iso(T0),
        fragments: [{ type: 'REQUEST', content: 'first' }],
      },
      {
        id: 2,
        parent_id: 1,
        role: 'ASSISTANT',
        status: 'FINISHED',
        thinking_enabled: false,
        search_enabled: false,
        accumulated_token_usage: 19,
        inserted_at: iso(T1),
        fragments: [{ type: 'RESPONSE', content: 'first answer' }],
      },
      {
        id: 3,
        parent_id: 2,
        role: 'USER',
        status: 'FINISHED',
        thinking_enabled: true,
        search_enabled: false,
        accumulated_token_usage: 0,
        inserted_at: iso(T2),
        fragments: [{ type: 'REQUEST', content: 'second' }],
      },
      {
        id: 4,
        parent_id: 3,
        role: 'ASSISTANT',
        status: 'FINISHED',
        thinking_enabled: true,
        search_enabled: false,
        accumulated_token_usage: 6,
        inserted_at: iso(T3),
        fragments: [{ type: 'RESPONSE', content: 'second answer' }],
      },
    ],
  })
})

test('无分支字段的会话按线性列表补齐父子关系', () => {
  const file = toSessionFile(
    sessionOf([
      user('u1', { createdAt: T0 }),
      reply('a1', { createdAt: T1 }),
      user('u2', { createdAt: T2 }),
    ]),
    noExport
  )

  assert.deepEqual(
    file.messages.map(({ id, parent_id }) => [id, parent_id]),
    [
      [1, null],
      [2, 1],
      [3, 2],
    ]
  )
  assert.equal(file.current_message_id, 3)
})

test('分支会话按父节点优先排序并取选中路径终点为当前消息', () => {
  const file = toSessionFile(
    sessionOf(
      [
        user('u1', { createdAt: T0, content: 'root', parentId: null, selectedChildId: 'a1' }),
        reply('a1', {
          createdAt: T1,
          parentId: 'u1',
          selectedChildId: 'u2',
          blocks: [{ type: 'text', text: 'main answer' }],
        }),
        reply('a2', {
          createdAt: T2,
          parentId: 'u1',
          blocks: [{ type: 'text', text: 'alternate answer' }],
        }),
        user('u2', {
          createdAt: T3,
          content: 'follow-up',
          parentId: 'a1',
          selectedChildId: 'a3',
        }),
        reply('a3', {
          createdAt: T4,
          parentId: 'u2',
          blocks: [{ type: 'text', text: 'final answer' }],
        }),
      ],
      { id: 'session-branch', rootMessageId: 'u1' }
    ),
    noExport
  )

  assert.deepEqual(
    file.messages.map(({ id, parent_id, role }) => [id, parent_id, role]),
    [
      [1, null, 'USER'],
      [2, 1, 'ASSISTANT'],
      [3, 1, 'ASSISTANT'],
      [4, 2, 'USER'],
      [5, 4, 'ASSISTANT'],
    ]
  )
  assert.deepEqual(
    file.messages.map((message) => message.fragments.at(-1)),
    [
      { type: 'REQUEST', content: 'root' },
      { type: 'RESPONSE', content: 'main answer' },
      { type: 'RESPONSE', content: 'alternate answer' },
      { type: 'REQUEST', content: 'follow-up' },
      { type: 'RESPONSE', content: 'final answer' },
    ]
  )
  assert.equal(file.current_message_id, 5)
})

test('空会话导出空消息列表且当前消息为零', () => {
  assert.deepEqual(
    toSessionFile(sessionOf([], { id: 'session-empty', title: '' }), noExport),
    {
      id: 'session-empty',
      title: null,
      pinned: false,
      current_message_id: 0,
      inserted_at: iso(T0),
      updated_at: iso(T5),
      messages: [],
    }
  )
})

test('父节点缺失或成环时抛出 backupInvalidBranches', () => {
  const isInvalidBranches = (error: unknown): boolean =>
    error instanceof BackupError && error.key === 'backupInvalidBranches'
  const missingParent = sessionOf(
    [user('u1', { parentId: 'missing' })],
    { rootMessageId: 'u1' }
  )
  assert.throws(() => toSessionFile(missingParent, noExport), isInvalidBranches)

  const cycle = sessionOf(
    [
      user('u1', { parentId: 'a1' }),
      reply('a1', { parentId: 'u1' }),
    ],
    { rootMessageId: 'u1' }
  )
  assert.throws(() => toSessionFile(cycle, noExport), isInvalidBranches)
})

test('用户附件写入 FILE 片段，图片按回调结果记录导出路径', () => {
  const imageFile = attachment('img-1', 'photo.png', true, 120)
  const missingImage = attachment('img-2', 'missing.png', true, 240)
  const document = attachment('doc-1', 'notes.pdf', false, 360)
  const { exportImage, calls } = recordingExportImage((file) =>
    file.name === 'photo.png' ? 'chat_sessions/s_files/img-1_photo.png' : null
  )
  const file = toSessionFile(
    sessionOf([
      user('u1', {
        createdAt: T2,
        content: 'with files',
        files: [imageFile, missingImage, document],
      }),
    ]),
    exportImage
  )

  assert.deepEqual(calls, [
    { id: 'img-1', name: 'photo.png', isImage: true },
    { id: 'img-2', name: 'missing.png', isImage: true },
    { id: 'doc-1', name: 'notes.pdf', isImage: false },
  ])
  assert.deepEqual(file.messages[0].fragments, [
    {
      type: 'FILE',
      files: [
        {
          id: 'img-1',
          file_name: 'photo.png',
          file_size: 120,
          token_usage: null,
          inserted_at: iso(T2),
          export_path: 'chat_sessions/s_files/img-1_photo.png',
          is_image: true,
          width: null,
          height: null,
        },
        {
          id: 'img-2',
          file_name: 'missing.png',
          file_size: 240,
          token_usage: null,
          inserted_at: iso(T2),
          export_path: null,
          is_image: true,
          width: null,
          height: null,
        },
        {
          id: 'doc-1',
          file_name: 'notes.pdf',
          file_size: 360,
          token_usage: null,
          inserted_at: iso(T2),
          export_path: null,
          is_image: false,
          width: null,
          height: null,
        },
      ],
    },
    { type: 'REQUEST', content: 'with files' },
  ])
})

test('助手状态按结束原因映射为导出状态', () => {
  const file = toSessionFile(
    sessionOf([
      user('u1', { createdAt: T0 }),
      reply('a1', { createdAt: T1, stopReason: 'end_turn' }),
      reply('a2', { createdAt: T2, stopReason: 'max_tokens' }),
      reply('a3', { createdAt: T3, status: 'stopped' }),
      reply('a4', {
        createdAt: T4,
        status: 'error',
        error: { kind: 'stream', message: 'boom' },
      }),
      reply('a5', { createdAt: T5, stopReason: 'refusal' }),
      reply('a6', { createdAt: T6, status: 'pending' }),
      reply('a7', { createdAt: T6, status: 'streaming' }),
    ]),
    noExport
  )

  assert.deepEqual(
    file.messages.slice(1).map((message) => message.status),
    [
      'FINISHED',
      'INCOMPLETE',
      'INCOMPLETE',
      'FAILED',
      'CONTENT_FILTER',
      'WIP',
      'WIP',
    ]
  )
})

test('相邻正文合并，联网工具调用时剥除引用标记', () => {
  const toolId = 'srv-search-1'
  const pageAge = '2026-01-02T00:00:00.000Z'
  assert.deepEqual(
    fragmentsOf([
      { type: 'text', text: 'A [citation:1]' },
      { type: 'text', text: 'B [citation:22]' },
      toolUse(toolId, { action: 'search', queries: ['q'] }),
      searchResultsOf(toolId, [searchResultOf('https://example.com/a', 'Result A', pageAge)]),
      { type: 'text', text: 'C [citation:3]' },
      { type: 'text', text: 'D' },
    ]),
    [
      { type: 'RESPONSE', content: 'A B ' },
      {
        type: 'TOOL_SEARCH',
        queries: ['q'],
        status: 'FINISHED',
        results: [
          {
            url: 'https://example.com/a',
            title: 'Result A',
            snippet: 'snippet',
            published_at: iso(Date.parse(pageAge)),
            site_name: 'Example',
            site_icon: null,
          },
        ],
      },
      { type: 'RESPONSE', content: 'C D' },
    ]
  )
})

test('未调用联网工具时保留正文引用标记', () => {
  assert.deepEqual(
    fragmentsOf([{ type: 'text', text: 'see [citation:7]' }]),
    [{ type: 'RESPONSE', content: 'see [citation:7]' }]
  )
})

test('模板正文独立于相邻普通正文且顺序保持不变', () => {
  assert.deepEqual(
    fragmentsOf([
      { type: 'text', text: 'main' },
      { type: 'text', text: 'overload', isTemplate: true },
      { type: 'text', text: 'after' },
    ]),
    [
      { type: 'RESPONSE', content: 'main' },
      { type: 'TEMPLATE_RESPONSE', content: 'overload' },
      { type: 'RESPONSE', content: 'after' },
    ]
  )
})

test('错误与拒绝答复追加模板提示，已有模板不重复追加', () => {
  const refusalFragments = toSessionFile(
    sessionOf([
      reply('r1', {
        createdAt: T1,
        stopReason: 'refusal',
        blocks: [{ type: 'text', text: 'hidden' }],
      }),
    ]),
    noExport
  ).messages[0].fragments
  assert.deepEqual(refusalFragments, [
    { type: 'RESPONSE', content: 'hidden' },
    {
      type: 'TEMPLATE_RESPONSE',
      content: "Sorry, that's beyond my current scope. Let's talk about something else.",
    },
  ])

  const existingTemplate = toSessionFile(
    sessionOf([
      reply('r2', {
        createdAt: T1,
        stopReason: 'refusal',
        blocks: [{ type: 'text', text: 'already shown', isTemplate: true }],
      }),
    ]),
    noExport
  ).messages[0].fragments
  assert.deepEqual(existingTemplate, [
    { type: 'TEMPLATE_RESPONSE', content: 'already shown' },
  ])

  const errorFragments = toSessionFile(
    sessionOf([
      reply('r3', {
        createdAt: T1,
        status: 'error',
        error: { kind: 'stream', message: 'boom' },
        blocks: [],
      }),
    ]),
    noExport
  ).messages[0].fragments
  assert.deepEqual(errorFragments, [{ type: 'TEMPLATE_RESPONSE', content: 'boom' }])
})

test('思考块导出内容与时耗，空思考不输出', () => {
  assert.deepEqual(
    fragmentsOf([
      { type: 'thinking', thinking: 'elapsed', elapsedSeconds: 2.5 },
      { type: 'thinking', thinking: 'timed', startedAt: T0, endedAt: T0 + 3000 },
      { type: 'thinking', thinking: 'untimed' },
      { type: 'thinking', thinking: '' },
    ]),
    [
      { type: 'THINK', content: 'elapsed', elapsed_secs: 2.5 },
      { type: 'THINK', content: 'timed', elapsed_secs: 3 },
      { type: 'THINK', content: 'untimed', elapsed_secs: null },
    ]
  )
})

test('搜索工具按结果映射状态并导出可见结果', () => {
  const pageAge = '2026-01-03T00:00:00.000Z'
  const success = fragmentsOf([
    toolUse('s1', { action: 'search', queries: ['alpha'] }),
    searchResultsOf('s1', [searchResultOf('https://example.com/a', 'Result A', pageAge)]),
  ])
  assert.deepEqual(success, [
    {
      type: 'TOOL_SEARCH',
      queries: ['alpha'],
      status: 'FINISHED',
      results: [
        {
          url: 'https://example.com/a',
          title: 'Result A',
          snippet: 'snippet',
          published_at: iso(Date.parse(pageAge)),
          site_name: 'Example',
          site_icon: null,
        },
      ],
    },
  ])

  const failed = fragmentsOf([
    toolUse('s2', { action: 'search', queries: ['beta'] }),
    searchResultsOf('s2', [{ type: 'web_search_tool_result_error', error_code: 'unavailable' }]),
  ])
  assert.deepEqual(failed, [
    { type: 'TOOL_SEARCH', queries: ['beta'], status: 'FAILED', results: [] },
  ])

  const pending = fragmentsOf([toolUse('s3', { action: 'search', queries: ['gamma'] })])
  assert.deepEqual(pending, [
    { type: 'TOOL_SEARCH', queries: ['gamma'], status: 'WIP', results: [] },
  ])
})

test('read_link 仅在成功且签名有效时导出结果', () => {
  const use = toolUse(
    'rl1',
    { action: 'read_link', url: 'https://source.example/a' },
    'read_link',
    'deepseek_read_url'
  )
  const result = fetchResultOfBlock(
    'rl1',
    'read_link',
    fetchResultOf('https://resolved.example/a', 'Page title', null),
    'signed  '
  )
  assert.deepEqual(fragmentsOf([use, result]), [
    {
      type: 'READ_LINK',
      results: [
        {
          url: 'https://resolved.example/a',
          title: 'Page title',
          signature: 'signed  ',
        },
      ],
    },
  ])

  const invalid = fetchResultOfBlock(
    'rl1',
    'read_link',
    fetchResultOf('https://resolved.example/a', 'Page title', null),
    '   '
  )
  assert.deepEqual(fragmentsOf([use, invalid]), [])
  const failed = fetchResultOfBlock('rl1', 'read_link', {
    type: 'web_fetch_tool_result_error',
    error_code: 'url_not_accessible',
  })
  assert.deepEqual(fragmentsOf([use, failed]), [])
})

test('打开页面与页内查找按结果映射 WIP、FINISHED 与 FAILED', () => {
  const publishedAt = '2026-01-04T00:00:00.000Z'
  const openUse = toolUse(
    'op1',
    { action: 'open_page', url: 'https://example.com/open' },
    'deep_search',
    'deepseek_read_url'
  )
  assert.deepEqual(
    fragmentsOf([
      openUse,
      fetchResultOfBlock(
        'op1',
        'deep_search',
        fetchResultOf('https://example.com/resolved', 'Opened page', publishedAt)
      ),
    ]),
    [
      {
        type: 'TOOL_OPEN',
        status: 'FINISHED',
        url: 'https://example.com/open',
        title: 'Opened page',
        snippet: '',
        site_name: null,
        published_at: iso(Date.parse(publishedAt)),
      },
    ]
  )

  const failedUse = toolUse(
    'op2',
    { action: 'open_page', url: 'https://example.com/blocked' },
    'deep_search',
    'deepseek_read_url'
  )
  assert.deepEqual(
    fragmentsOf([
      failedUse,
      fetchResultOfBlock('op2', 'deep_search', {
        type: 'web_fetch_tool_result_error',
        error_code: 'url_not_accessible',
      }),
    ]),
    [
      {
        type: 'TOOL_OPEN',
        status: 'FAILED',
        url: 'https://example.com/blocked',
        title: null,
        snippet: null,
        site_name: null,
        published_at: null,
      },
    ]
  )

  assert.deepEqual(
    fragmentsOf([
      toolUse(
        'op3',
        { action: 'open_page', url: 'https://example.com/wip' },
        'deep_search',
        'deepseek_read_url'
      ),
    ]),
    [
      {
        type: 'TOOL_OPEN',
        status: 'WIP',
        url: 'https://example.com/wip',
        title: null,
        snippet: null,
        site_name: null,
        published_at: null,
      },
    ]
  )

  const findUse = (id: string) =>
    toolUse(
      id,
      { action: 'find_in_page', url: 'https://example.com/open', pattern: 'needle' },
      'deep_search',
      'deepseek_read_url'
    )
  assert.deepEqual(fragmentsOf([findUse('f1')]), [
    { type: 'TOOL_FIND', status: 'WIP', pattern: 'needle' },
  ])
  assert.deepEqual(
    fragmentsOf([
      findUse('f2'),
      fetchResultOfBlock('f2', 'deep_search', fetchResultOf('', null, null)),
    ]),
    [{ type: 'TOOL_FIND', status: 'FINISHED', pattern: 'needle' }]
  )
  assert.deepEqual(
    fragmentsOf([
      findUse('f3'),
      fetchResultOfBlock('f3', 'deep_search', {
        type: 'web_fetch_tool_result_error',
        error_code: 'url_not_accessible',
      }),
    ]),
    [{ type: 'TOOL_FIND', status: 'FAILED', pattern: 'needle' }]
  )
})

test('用户消息沿用首个回答的开关，助手消息使用自身用量', () => {
  const file = toSessionFile(
    sessionOf(
      [
        user('u1', { createdAt: T0, parentId: null, selectedChildId: 'a1' }),
        reply('a1', {
          createdAt: T1,
          parentId: 'u1',
          thinking: true,
          search: true,
          usage: usage(10, 2, 3, 4),
        }),
        reply('a2', {
          createdAt: T2,
          parentId: 'u1',
          thinking: false,
          search: false,
          usage: usage(1, 0, 0, 2),
        }),
        user('u2', { createdAt: T3, parentId: 'a1', selectedChildId: 'a3' }),
        reply('a3', {
          createdAt: T4,
          parentId: 'u2',
          thinking: false,
          search: true,
          usage: usage(4, 1, 0, 2),
        }),
      ],
      { rootMessageId: 'u1' }
    ),
    noExport
  )

  assert.deepEqual(
    file.messages.map(({ thinking_enabled, search_enabled, accumulated_token_usage }) => [
      thinking_enabled,
      search_enabled,
      accumulated_token_usage,
    ]),
    [
      [true, true, 0],
      [true, true, 19],
      [false, false, 3],
      [false, true, 0],
      [false, true, 7],
    ]
  )
})

test('toIndexEntry 只保留索引字段并固定 pinned 为 false', () => {
  const source: SessionFile = {
    id: 'session-index',
    title: 'Index source',
    pinned: true,
    current_message_id: 9,
    inserted_at: iso(T0),
    updated_at: iso(T5),
    messages: [],
  }
  assert.deepEqual(toIndexEntry(source), {
    id: 'session-index',
    title: 'Index source',
    pinned: false,
    message_count: 0,
    inserted_at: iso(T0),
    updated_at: iso(T5),
  })

  const converted = toSessionFile(
    sessionOf([user('u1'), reply('a1')], { id: 'session-converted', title: 'Converted' }),
    noExport
  )
  assert.deepEqual(toIndexEntry(converted), {
    id: 'session-converted',
    title: 'Converted',
    pinned: false,
    message_count: 2,
    inserted_at: iso(T0),
    updated_at: iso(T5),
  })
})

test('导出的会话文件通过归档格式校验', () => {
  const toolId = 'srv-verify'
  const file = toSessionFile(
    sessionOf([
      user('u1', {
        createdAt: T0,
        files: [attachment('img-1', 'verify.png', true, 128)],
      }),
      reply('a1', {
        createdAt: T1,
        thinking: true,
        blocks: [
          { type: 'thinking', thinking: 'verify', elapsedSeconds: 1.5 },
          { type: 'text', text: 'answer [citation:1]' },
          toolUse(toolId, { action: 'search', queries: ['verify'] }),
          searchResultsOf(toolId, [
            searchResultOf('https://example.com/verify', 'Verify', '2026-01-05T00:00:00.000Z'),
          ]),
        ],
      }),
    ]),
    recordingExportImage(() => 'chat_sessions/s_files/img-1_verify.png').exportImage
  )

  assert.deepEqual(readSessionFile(JSON.parse(JSON.stringify(file))), file)
})

test('供应端点 refusal 导出不补模板，经归档校验与导入后保留正文、思考、来源快照和拒绝原因', () => {
  const providerSnapshot = {
    sourceId: 'gateway',
    label: 'Gateway',
    format: 'openai-chat' as const,
    model: 'vendor/reasoning-7',
  }
  const file = toSessionFile(
    sessionOf([
      user('u1', { createdAt: T0 }),
      reply('a1', {
        createdAt: T1,
        model: 'vendor/reasoning-7',
        stopReason: 'refusal',
        provider: providerSnapshot,
        blocks: [
          { type: 'thinking', thinking: '推理', startedAt: T0, endedAt: T1 },
          { type: 'text', text: '已到达正文' },
        ],
      }),
    ]),
    noExport
  )
  const exported = file.messages[1]
  assert.equal(exported?.status, 'FINISHED')
  assert.deepEqual(exported?.fragments, [
    { type: 'THINK', content: '推理', elapsed_secs: 1 },
    { type: 'RESPONSE', content: '已到达正文' },
  ])
  assert.deepEqual(exported?.provider, providerSnapshot)
  assert.equal(exported?.stop_reason, 'refusal')

  const validated = readSessionFile(JSON.parse(JSON.stringify(file)))
  assert.deepEqual(validated, file)
  const message = toLocalSession(validated).session.messages.at(-1)
  assert.ok(message?.role === 'assistant')
  assert.equal(message.status, 'done')
  assert.equal(message.stopReason, 'refusal')
  assert.equal(message.model, 'vendor/reasoning-7')
  assert.deepEqual(message.provider, providerSnapshot)
  assert.equal(message.prefix, false)
  assert.deepEqual(message.blocks, [
    { type: 'thinking', thinking: '推理', elapsedSeconds: 1 },
    { type: 'text', text: '已到达正文' },
  ])
  assert.equal(
    message.blocks.some((block) => block.type === 'text' && block.isTemplate === true),
    false
  )
})

test('供应端点普通回复经归档往返保留来源快照与任意模型 id', () => {
  const providerSnapshot = {
    sourceId: 'gateway',
    label: 'Gateway',
    format: 'openai-chat' as const,
    model: 'vendor/model-7b',
  }
  const file = toSessionFile(
    sessionOf([
      user('u1', { createdAt: T0 }),
      reply('a1', {
        createdAt: T1,
        model: 'vendor/model-7b',
        stopReason: 'max_tokens',
        provider: providerSnapshot,
        blocks: [{ type: 'text', text: '截断的供应商回答' }],
      }),
    ]),
    noExport
  )
  const validated = readSessionFile(JSON.parse(JSON.stringify(file)))
  assert.equal(validated.messages[1]?.status, 'INCOMPLETE')
  const message = toLocalSession(validated).session.messages.at(-1)
  assert.ok(message?.role === 'assistant')
  assert.equal(message.model, 'vendor/model-7b')
  assert.deepEqual(message.provider, providerSnapshot)
  assert.equal(message.stopReason, 'max_tokens')
  assert.equal(message.prefix, false)
  assert.deepEqual(message.blocks, [{ type: 'text', text: '截断的供应商回答' }])
})
