/**
 * 离线用例：归档会话还原为宿主会话，只构造内存对象。
 * i18n 依赖设置状态，因此按 settings.test.ts 的方式安装可还原的 localStorage 与 navigator 桩。
 */
import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import type { ChatMessage, ChatMessageStatus, FileEntry, Fragment, SessionFile } from './format.js'
import { sessionFilesDir } from './paths.js'

const host = globalThis as unknown as Record<string, unknown>
host.__API_ORIGIN__ = 'https://api.example.com'

const ISO0 = '2026-01-01T00:00:00.000Z'
const ISO1 = '2026-01-01T00:00:01.250Z'
const ISO2 = '2026-01-02T00:00:02.123456Z'
const ISO3 = '2026-01-03T00:00:03Z'
const T0 = Date.parse(ISO0)
const T1 = Date.parse(ISO1)
const T2 = Date.parse(ISO2)
const T3 = Date.parse(ISO3)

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

type MessageOverrides = Partial<Omit<ChatMessage, 'id' | 'role'>>

const message = (
  id: number,
  role: ChatMessage['role'],
  overrides: MessageOverrides = {}
): ChatMessage => ({
  id,
  parent_id: id === 1 ? null : id - 1,
  role,
  status: role === 'USER' ? 'FINISHED' : 'FINISHED',
  thinking_enabled: false,
  search_enabled: false,
  accumulated_token_usage: 0,
  inserted_at: ISO1,
  fragments: [],
  ...overrides,
})

const user = (id: number, overrides: MessageOverrides = {}): ChatMessage =>
  message(id, 'USER', {
    fragments: [{ type: 'REQUEST', content: `question-${id}` }],
    ...overrides,
  })

const reply = (id: number, overrides: MessageOverrides = {}): ChatMessage =>
  message(id, 'ASSISTANT', overrides)

const fileOf = (
  id: string,
  isImage: boolean,
  exportPath: string | null = null,
  fileName = `${id}.bin`
): FileEntry => ({
  id,
  file_name: fileName,
  file_size: 128,
  token_usage: null,
  inserted_at: ISO2,
  export_path: exportPath,
  is_image: isImage,
  width: isImage ? 32 : null,
  height: isImage ? 24 : null,
})

const sessionOf = (messages: ChatMessage[], currentId: number): SessionFile => ({
  id: 'session-import',
  title: 'Imported session',
  pinned: false,
  current_message_id: currentId,
  inserted_at: ISO0,
  updated_at: ISO2,
  messages,
})

const isBackupError =
  (key: string) =>
  (error: unknown): boolean =>
    error instanceof BackupError && error.key === key

test('线性消息按 id 排序还原父子关系、时间开关与标题根目录', () => {
  const file = sessionOf(
    [
      user(3, {
        parent_id: 2,
        inserted_at: ISO3,
        fragments: [{ type: 'REQUEST', content: 'third' }],
      }),
      user(1, { inserted_at: ISO0, fragments: [{ type: 'REQUEST', content: 'first' }] }),
      reply(4, {
        parent_id: 3,
        thinking_enabled: true,
        search_enabled: true,
        fragments: [{ type: 'RESPONSE', content: 'fourth' }],
      }),
      reply(2, { fragments: [{ type: 'RESPONSE', content: 'second' }] }),
    ],
    4
  )

  const { session } = toLocalSession(file)
  assert.equal(session.id, 'session-import')
  assert.equal(session.title, 'Imported session')
  assert.equal(session.createdAt, T0)
  assert.equal(session.updatedAt, T2)
  assert.equal(session.rootMessageId, '1')
  assert.deepEqual(
    session.messages.map((item) => [item.id, item.parentId, item.role, item.createdAt]),
    [
      ['1', null, 'user', T0],
      ['2', '1', 'assistant', T1],
      ['3', '2', 'user', T3],
      ['4', '3', 'assistant', T1],
    ]
  )
  assert.deepEqual(
    session.messages.map((item) => item.selectedChildId),
    ['2', '3', '4', undefined]
  )
  assert.deepEqual(
    session.messages.map((item) =>
      item.role === 'assistant' ? [item.thinking, item.search] : null
    ),
    [null, [false, false], null, [true, true]]
  )
})

test('current_message_id 决定选中路径，其余分支默认选择最大 id 子消息', () => {
  const file = sessionOf(
    [
      user(1, { fragments: [{ type: 'REQUEST', content: 'root' }] }),
      reply(2, { parent_id: 1, fragments: [{ type: 'RESPONSE', content: 'first answer' }] }),
      reply(3, { parent_id: 1, fragments: [{ type: 'RESPONSE', content: 'alternate' }] }),
      user(4, { parent_id: 2, fragments: [{ type: 'REQUEST', content: 'follow-up' }] }),
      user(5, { parent_id: 2, fragments: [{ type: 'REQUEST', content: 'sibling question' }] }),
      reply(6, { parent_id: 4, fragments: [{ type: 'RESPONSE', content: 'current' }] }),
      reply(7, { parent_id: 5, fragments: [{ type: 'RESPONSE', content: 'branch first' }] }),
      reply(8, { parent_id: 5, fragments: [{ type: 'RESPONSE', content: 'branch alternate' }] }),
    ],
    4
  )

  const { session } = toLocalSession(file)
  assert.equal(session.rootMessageId, '1')
  /*
   * current_message_id=4 决定 1->2->4 的选中路径，即使兄弟分支 id 更大；
   * 当前消息 4 后面即使还有子消息 6 也不继续展开；
   * 不在当前路径上的分支 5 默认选中 id 最大的子消息 8。
   */
  assert.deepEqual(
    session.messages.map((item) => item.selectedChildId),
    ['2', '4', undefined, undefined, '8', undefined, undefined, undefined]
  )
  assert.deepEqual(
    session.messages.map(({ id, parentId }) => [id, parentId]),
    [
      ['1', null],
      ['2', '1'],
      ['3', '1'],
      ['4', '2'],
      ['5', '2'],
      ['6', '4'],
      ['7', '5'],
      ['8', '5'],
    ]
  )
})

test('空会话还原为空消息、空标题与空图片表', () => {
  const file = sessionOf([], 0)
  file.title = null

  const { session, images } = toLocalSession(file)
  assert.deepEqual(session, {
    id: 'session-import',
    title: '',
    createdAt: T0,
    updatedAt: T2,
    messages: [],
    rootMessageId: null,
  })
  assert.deepEqual(images, new Map())
})

test('消息树拒绝父缺失、重复 id、同角色父子、非 USER 根与未知当前消息', () => {
  const cases: ChatMessage[][] = [
    [user(2, { parent_id: 7 }), reply(3, { parent_id: 2 })],
    [user(1), reply(2, { parent_id: 1 }), reply(2, { parent_id: 1 })],
    [reply(2, { parent_id: null })],
    [user(1), user(2, { parent_id: 1 })],
    [reply(1, { parent_id: null }), user(2, { parent_id: 1 })],
    [user(1), reply(2, { parent_id: 1 })],
  ]
  for (const messages of cases) {
    const file = sessionOf(messages, 999)
    assert.throws(() => toLocalSession(file), isBackupError('backupInvalidBranches'))
  }
})

test('空标题按宿主惯例还原为空字符串', () => {
  const file = sessionOf([user(1)], 1)
  file.title = null
  assert.equal(toLocalSession(file).session.title, '')
})

test('用户消息拼接 REQUEST 并按顺序转换 FILE，图片收集到 session 目录', () => {
  const imageA = fileOf(
    'img-a',
    true,
    imagePathFor('session-import', 'img-a', 'café.png'),
    'café.png'
  )
  const imageB = fileOf('img-b', true, imagePathFor('session-import', 'img-b', 'b.png'), 'b.png')
  const document = fileOf('doc-1', false)
  const missingImage = fileOf('img-missing', true, null)
  const foreignImage = fileOf(
    'img-foreign',
    true,
    imagePathFor('other-session', 'img-foreign', 'x.png'),
    'x.png'
  )
  const file = sessionOf(
    [
      user(1, {
        inserted_at: ISO3,
        fragments: [
          { type: 'REQUEST', content: 'first ' },
          { type: 'FILE', files: [imageA, document, missingImage] },
          { type: 'REQUEST', content: 'second' },
          { type: 'FILE', files: [imageB] },
        ],
      }),
    ],
    1
  )

  const { session, images } = toLocalSession(file)
  const local = session.messages[0]
  assert.equal(local.role, 'user')
  if (local.role !== 'user') {
    return
  }
  assert.equal(local.content, 'first second')
  assert.deepEqual(local.files, [
    {
      id: 'img-a',
      serverId: null,
      name: 'café.png',
      size: 128,
      isImage: true,
      mimeType: '',
    },
    {
      id: 'doc-1',
      serverId: null,
      name: 'doc-1.bin',
      size: 128,
      isImage: false,
      mimeType: '',
    },
    {
      id: 'img-missing',
      serverId: null,
      name: 'img-missing.bin',
      size: 128,
      isImage: true,
      mimeType: '',
    },
    {
      id: 'img-b',
      serverId: null,
      name: 'b.png',
      size: 128,
      isImage: true,
      mimeType: '',
    },
  ])
  assert.deepEqual(
    images,
    new Map([
      [imagePathFor('session-import', 'img-a', 'café.png'), 'img-a'],
      [imagePathFor('session-import', 'img-b', 'b.png'), 'img-b'],
    ])
  )

  const invalid = sessionOf([user(1, { fragments: [{ type: 'FILE', files: [foreignImage] }] })], 1)
  assert.throws(() => toLocalSession(invalid), isBackupError('backupInvalidFiles'))
})

test('同一图片条目映射到不同文件 id 时拒绝导入', () => {
  const path = imagePathFor('session-import', 'img-a', 'same.png')
  const file = sessionOf(
    [
      user(1, {
        fragments: [
          {
            type: 'FILE',
            files: [fileOf('img-a', true, path, 'same.png')],
          },
        ],
      }),
      reply(2, {
        parent_id: 1,
        fragments: [
          {
            type: 'FILE',
            files: [fileOf('img-b', true, path, 'same.png')],
          },
        ],
      }),
    ],
    2
  )

  assert.throws(() => toLocalSession(file), isBackupError('backupInvalidFiles'))
})

test('RESPONSE、TEMPLATE_RESPONSE、THINK 按实际块结构还原', () => {
  const file = sessionOf(
    [
      user(1),
      reply(2, {
        parent_id: 1,
        fragments: [
          { type: 'RESPONSE', content: 'answer' },
          { type: 'TEMPLATE_RESPONSE', content: 'template' },
          { type: 'THINK', content: 'timed', elapsed_secs: 2.5 },
          { type: 'THINK', content: 'untimed', elapsed_secs: null },
        ],
      }),
    ],
    2
  )

  const message = toLocalSession(file).session.messages[1]
  assert.equal(message.role, 'assistant')
  if (message.role !== 'assistant') {
    return
  }
  assert.deepEqual(message.blocks, [
    { type: 'text', text: 'answer' },
    { type: 'text', text: 'template', isTemplate: true },
    { type: 'thinking', thinking: 'timed', elapsedSeconds: 2.5 },
    { type: 'thinking', thinking: 'untimed' },
  ])
  assert.equal(message.model, null)
  assert.equal(message.prefix, false)
  assert.equal(message.stopReason, undefined)
})

test('状态按枚举映射为宿主回复状态，CONTENT_FILTER 追加拒绝原因', () => {
  const statuses: ChatMessageStatus[] = [
    'FINISHED',
    'CONTENT_FILTER',
    'FAILED',
    'CONTEXT_LENGTH_EXCEEDED',
    'INCOMPLETE',
    'TIMEOUT',
    'WIP',
  ]
  const file = sessionOf(
    statuses.flatMap((status, index) => [
      user(index * 2 + 1),
      reply(index * 2 + 2, { status, fragments: [] }),
    ]),
    statuses.length * 2
  )

  const messages = toLocalSession(file).session.messages
  assert.equal(messages.length, statuses.length * 2)
  const replies = messages.filter((message) => message.role === 'assistant')
  assert.equal(replies.length, statuses.length)
  assert.deepEqual(
    replies.map((message) => (message.role === 'assistant' ? message.status : null)),
    ['done', 'done', 'error', 'error', 'stopped', 'error', 'stopped']
  )
  assert.deepEqual(
    replies.map((message) => (message.role === 'assistant' ? message.stopReason : null)),
    [undefined, 'refusal', undefined, undefined, undefined, undefined, undefined]
  )
})

test('CONTENT_FILTER 保留模板与工具块，丢弃正文和思考', () => {
  const file = sessionOf(
    [
      user(1),
      reply(2, {
        parent_id: 1,
        status: 'CONTENT_FILTER',
        fragments: [
          { type: 'RESPONSE', content: 'hidden answer' },
          { type: 'THINK', content: 'hidden thinking', elapsed_secs: 1 },
          { type: 'TEMPLATE_RESPONSE', content: 'visible template' },
          {
            type: 'READ_LINK',
            results: [
              {
                url: 'https://source.example/page',
                title: 'Source',
                signature: 'signed  ',
              },
            ],
          },
        ],
      }),
    ],
    2
  )

  const message = toLocalSession(file).session.messages[1]
  assert.equal(message.role, 'assistant')
  if (message.role !== 'assistant') {
    return
  }
  assert.equal(message.status, 'done')
  assert.equal(message.stopReason, 'refusal')
  assert.deepEqual(message.blocks, [
    { type: 'text', text: 'visible template', isTemplate: true },
    {
      type: 'server_tool_use',
      id: 'history-2-3-0',
      name: 'deepseek_read_url',
      input: { action: 'read_link', url: 'https://source.example/page' },
      kind: 'read_link',
      caller: { type: 'direct' },
    },
    {
      type: 'web_fetch_tool_result',
      tool_use_id: 'history-2-3-0',
      kind: 'read_link',
      content: {
        type: 'web_fetch_result',
        url: 'https://source.example/page',
        content: {
          type: 'document',
          source: { type: 'text', media_type: 'text/plain', data: '' },
          title: 'Source',
        },
        published_at: null,
      },
      signature: 'signed  ',
    },
  ])
})

test('TOOL_SEARCH 按状态、URL 过滤与同回复工具类型生成搜索块', () => {
  const fragments: Fragment[] = [
    {
      type: 'TOOL_SEARCH',
      queries: ['first', 'second'],
      status: 'FINISHED',
      results: [
        {
          url: 'https://example.com/a',
          title: 'Result A',
          snippet: 'snippet A',
          published_at: ISO3,
          site_name: 'Example',
          site_icon: 'https://example.com/icon.png',
        },
        {
          url: 'relative/path',
          title: 'Invalid URL',
          snippet: 'ignored',
          published_at: null,
          site_name: null,
          site_icon: '/relative-icon.png',
        },
      ],
    },
    {
      type: 'TOOL_SEARCH',
      queries: ['wip'],
      results: [],
      status: 'WIP',
    },
    {
      type: 'TOOL_SEARCH',
      queries: ['failed'],
      results: [],
      status: 'FAILED',
    },
    {
      type: 'TOOL_SEARCH',
      queries: ['default'],
      results: [],
    },
  ]
  const file = sessionOf([user(1), reply(2, { parent_id: 1, fragments })], 2)
  const message = toLocalSession(file).session.messages[1]
  assert.equal(message.role, 'assistant')
  if (message.role !== 'assistant') {
    return
  }
  assert.deepEqual(
    message.blocks.map((block) => block.type),
    [
      'server_tool_use',
      'web_search_tool_result',
      'server_tool_use',
      'server_tool_use',
      'web_search_tool_result',
      'server_tool_use',
      'web_search_tool_result',
    ]
  )
  const first = message.blocks[0]
  const firstResult = message.blocks[1]
  assert.equal(first.type, 'server_tool_use')
  if (first.type === 'server_tool_use') {
    assert.equal(first.id, 'history-2-0')
    assert.equal(first.name, 'deepseek_web_search')
    assert.equal(first.kind, 'search')
    assert.deepEqual(first.input, {
      action: 'search',
      query: 'first',
      queries: ['first', 'second'],
    })
  }
  assert.equal(firstResult.type, 'web_search_tool_result')
  if (firstResult.type === 'web_search_tool_result') {
    assert.equal(firstResult.kind, 'search')
    assert.equal(firstResult.tool_use_id, 'history-2-0')
    assert.deepEqual(firstResult.content, [
      {
        type: 'web_search_result',
        url: 'https://example.com/a',
        title: 'Result A',
        snippet: 'snippet A',
        site_icon: 'https://example.com/icon.png',
        site_name: 'Example',
        page_age: ISO3,
        encrypted_content: '',
      },
    ])
  }
  const wip = message.blocks[2]
  assert.equal(wip.type, 'server_tool_use')
  if (wip.type === 'server_tool_use') {
    assert.equal(wip.id, 'history-2-1')
    assert.equal(wip.kind, 'search')
    assert.deepEqual(wip.input, {
      action: 'search',
      query: 'wip',
      queries: ['wip'],
    })
  }
  const failedResult = message.blocks[4]
  assert.equal(failedResult.type, 'web_search_tool_result')
  if (failedResult.type === 'web_search_tool_result') {
    assert.deepEqual(failedResult.content, [
      { type: 'web_search_tool_result_error', error_code: 'unavailable' },
    ])
  }
  const defaultResult = message.blocks[6]
  assert.equal(defaultResult.type, 'web_search_tool_result')
  if (defaultResult.type === 'web_search_tool_result') {
    assert.deepEqual(defaultResult.content, [])
  }
})

test('TOOL_SEARCH 有空 queries 时 query 字段为空串', () => {
  const file = sessionOf(
    [
      user(1),
      reply(2, {
        parent_id: 1,
        fragments: [{ type: 'TOOL_SEARCH', queries: [], results: [], status: 'FINISHED' }],
      }),
    ],
    2
  )
  const message = toLocalSession(file).session.messages[1]
  assert.equal(message.role, 'assistant')
  if (message.role !== 'assistant') {
    return
  }
  const use = message.blocks[0]
  assert.equal(use.type, 'server_tool_use')
  if (use.type === 'server_tool_use') {
    assert.deepEqual(use.input, { action: 'search', query: '', queries: [] })
  }
})

test('TOOL_OPEN 按 URL、状态与相邻查找片段生成 deep_search 调用结果', () => {
  const fragments: Fragment[] = [
    {
      type: 'TOOL_OPEN',
      status: 'FINISHED',
      url: 'https://example.com/open',
      title: 'Opened page',
      published_at: ISO3,
    },
    {
      type: 'TOOL_OPEN',
      status: 'FAILED',
      url: 'https://example.com/blocked',
      title: null,
      published_at: null,
    },
    {
      type: 'TOOL_OPEN',
      status: 'WIP',
      url: 'https://example.com/wip',
      title: null,
      published_at: null,
    },
    {
      type: 'TOOL_OPEN',
      status: 'FINISHED',
      url: 'relative/open',
      title: null,
      published_at: null,
    },
    {
      type: 'TOOL_OPEN',
      status: 'FINISHED',
      url: null,
      title: null,
      published_at: null,
    },
    {
      type: 'TOOL_FIND',
      status: 'FINISHED',
      pattern: 'needle',
    },
    {
      type: 'TOOL_FIND',
      status: 'NO_RESULT',
    },
    {
      type: 'TOOL_FIND',
      status: 'FAILED',
      pattern: 'failed',
    },
    {
      type: 'TOOL_FIND',
      status: 'WIP',
      pattern: 'pending',
    },
  ]
  const file = sessionOf([user(1), reply(2, { parent_id: 1, fragments })], 2)
  const message = toLocalSession(file).session.messages[1]
  assert.equal(message.role, 'assistant')
  if (message.role !== 'assistant') {
    return
  }
  assert.deepEqual(
    message.blocks.map((block) => block.type),
    [
      'server_tool_use',
      'web_fetch_tool_result',
      'server_tool_use',
      'web_fetch_tool_result',
      'server_tool_use',
      'server_tool_use',
      'web_fetch_tool_result',
      'server_tool_use',
      'web_fetch_tool_result',
      'server_tool_use',
      'web_fetch_tool_result',
      'server_tool_use',
    ]
  )
  const use = message.blocks[0]
  assert.equal(use.type, 'server_tool_use')
  if (use.type === 'server_tool_use') {
    assert.equal(use.id, 'history-2-0')
    assert.equal(use.name, 'deepseek_web_search')
    assert.equal(use.kind, 'deep_search')
    assert.deepEqual(use.input, {
      action: 'open_page',
      url: 'https://example.com/open',
    })
  }
  const result = message.blocks[1]
  assert.equal(result.type, 'web_fetch_tool_result')
  if (result.type === 'web_fetch_tool_result') {
    assert.equal(result.kind, 'deep_search')
    assert.equal(result.tool_use_id, 'history-2-0')
    assert.deepEqual(result.content, {
      type: 'web_fetch_result',
      url: 'https://example.com/open',
      content: {
        type: 'document',
        source: { type: 'text', media_type: 'text/plain', data: '' },
        title: 'Opened page',
      },
      published_at: ISO3,
    })
  }
  const failed = message.blocks[3]
  assert.equal(failed.type, 'web_fetch_tool_result')
  if (failed.type === 'web_fetch_tool_result') {
    assert.deepEqual(failed.content, {
      type: 'web_fetch_tool_result_error',
      error_code: 'unavailable',
    })
  }
  const findUse = message.blocks[5]
  assert.equal(findUse.type, 'server_tool_use')
  if (findUse.type === 'server_tool_use') {
    assert.equal(findUse.id, 'history-2-5')
    assert.deepEqual(findUse.input, {
      action: 'find_in_page',
      url: '',
      pattern: 'needle',
    })
  }
  const findResult = message.blocks[6]
  assert.equal(findResult.type, 'web_fetch_tool_result')
  if (findResult.type === 'web_fetch_tool_result') {
    assert.deepEqual(findResult.content, {
      type: 'web_fetch_result',
      url: '',
      content: {
        type: 'document',
        source: { type: 'text', media_type: 'text/plain', data: '' },
        title: null,
      },
      published_at: null,
    })
  }
  const noPattern = message.blocks[7]
  assert.equal(noPattern.type, 'server_tool_use')
  if (noPattern.type === 'server_tool_use') {
    assert.deepEqual(noPattern.input, {
      action: 'find_in_page',
      url: '',
      pattern: '',
    })
  }
})

test('READ_LINK 保留 URL、签名与标题，跳过空 URL 和空白签名', () => {
  const fragments: Fragment[] = [
    {
      type: 'READ_LINK',
      results: [
        {
          url: 'https://source.example/a',
          title: 'Page A',
          signature: 'signed-a',
        },
        { signature: 'signed-only' },
        {
          url: 'relative/path',
          title: 'Ignored',
          signature: '   ',
        },
        { url: null as unknown as string, title: null, signature: 'signed-empty-url' },
        {
          url: 'https://source.example/b',
          title: null,
          signature: 'signed-b',
        },
      ],
    },
  ]
  const file = sessionOf([user(1), reply(2, { parent_id: 1, fragments })], 2)
  const message = toLocalSession(file).session.messages[1]
  assert.equal(message.role, 'assistant')
  if (message.role !== 'assistant') {
    return
  }
  assert.deepEqual(
    message.blocks.map((block) => block.type),
    [
      'server_tool_use',
      'web_fetch_tool_result',
      'server_tool_use',
      'web_fetch_tool_result',
      'server_tool_use',
      'web_fetch_tool_result',
      'server_tool_use',
      'web_fetch_tool_result',
    ]
  )
  const use = message.blocks[0]
  assert.equal(use.type, 'server_tool_use')
  if (use.type === 'server_tool_use') {
    assert.equal(use.id, 'history-2-0-0')
    assert.equal(use.name, 'deepseek_read_url')
    assert.equal(use.kind, 'read_link')
    assert.deepEqual(use.input, {
      action: 'read_link',
      url: 'https://source.example/a',
    })
  }
  const result = message.blocks[1]
  assert.equal(result.type, 'web_fetch_tool_result')
  if (result.type === 'web_fetch_tool_result') {
    assert.equal(result.kind, 'read_link')
    assert.equal(result.tool_use_id, 'history-2-0-0')
    assert.equal(result.signature, 'signed-a')
    assert.deepEqual(result.content, {
      type: 'web_fetch_result',
      url: 'https://source.example/a',
      content: {
        type: 'document',
        source: { type: 'text', media_type: 'text/plain', data: '' },
        title: 'Page A',
      },
      published_at: null,
    })
  }
  const signatureOnly = message.blocks[2]
  assert.equal(signatureOnly.type, 'server_tool_use')
  if (signatureOnly.type === 'server_tool_use') {
    assert.deepEqual(signatureOnly.input, { action: 'read_link', url: '' })
  }
  const signatureOnlyResult = message.blocks[3]
  assert.equal(signatureOnlyResult.type, 'web_fetch_tool_result')
  if (signatureOnlyResult.type === 'web_fetch_tool_result') {
    assert.equal(signatureOnlyResult.signature, 'signed-only')
    assert.deepEqual(signatureOnlyResult.content, {
      type: 'web_fetch_result',
      url: '',
      content: {
        type: 'document',
        source: { type: 'text', media_type: 'text/plain', data: '' },
        title: null,
      },
      published_at: null,
    })
  }
  const emptyUrl = message.blocks[4]
  assert.equal(emptyUrl.type, 'server_tool_use')
  if (emptyUrl.type === 'server_tool_use') {
    assert.deepEqual(emptyUrl.input, { action: 'read_link', url: '' })
  }
})

test('TIP、CONTENT_RISK、PARTIAL_FILE_READ 与 TOOL_IMAGE_SEARCH 按实际行为丢弃', () => {
  const fragments: Fragment[] = [
    { type: 'TIP', content: 'notice', style: 'INFO' },
    { type: 'CONTENT_RISK', content: 'risk', style: 'WARNING' },
    { type: 'PARTIAL_FILE_READ', ratio: 42 },
    {
      type: 'TOOL_IMAGE_SEARCH',
      status: 'FINISHED',
      results: [
        {
          title: 'Image result',
          source_page_url: 'https://example.com/source',
          snippet: 'snippet',
          site_name: null,
          published_at: null,
        },
      ],
    },
  ]
  const file = sessionOf([user(1), reply(2, { parent_id: 1, fragments })], 2)
  const message = toLocalSession(file).session.messages[1]
  assert.equal(message.role, 'assistant')
  if (message.role !== 'assistant') {
    return
  }
  assert.deepEqual(message.blocks, [])
})

function imagePathFor(sessionId: string, fileId: string, fileName: string): string {
  return `${sessionFilesDir(sessionId)}${fileId}_${fileName}`.normalize('NFC')
}
