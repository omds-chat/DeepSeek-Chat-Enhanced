/**
 * 离线用例：回复展示视图的来源登记、引用角标、搜索聚合与思考/工具步骤。
 * i18n 依赖设置状态，因此安装可还原的 localStorage 与 navigator 桩，
 * 通过真实 setLocale 切换当前语言，并在每个用例后还原。
 */
import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import type {
  ServerToolKind,
  ServerToolUseBlock,
  TextCitation,
  WebFetchResult,
  WebFetchToolResultBlock,
  WebSearchResult,
  WebSearchToolResultBlock,
} from '../api/types.js'
import type { AssistantMessage, ReplyBlock, ThinkingPart } from './types.js'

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
    value: { language: 'zh-CN' },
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
const { setLocale, useSettings } = await import('../settings.js')
const {
  buildReplyView,
  getAreaTitle,
  getSiteName,
  getTotalThinkingSeconds,
  isDeepSearchKind,
  isImageSearchKind,
} = await import('./view.js')
const originalLocale = useSettings.getState().locale

beforeEach(() => {
  installGlobals()
  setLocale('zh-CN')
})

afterEach(() => {
  setLocale(originalLocale)
  restoreGlobal('localStorage', originalLocalStorage)
  restoreGlobal('navigator', originalNavigator)
})

const createReply = (blocks: ReplyBlock[]): AssistantMessage => ({
  id: 'reply-1',
  role: 'assistant',
  createdAt: 1000,
  model: null,
  prefix: true,
  status: 'done',
  blocks,
})

const viewOf = (blocks: ReplyBlock[], streaming = false) =>
  buildReplyView(createReply(blocks), streaming)

const text = (value: string, citations?: TextCitation[]): ReplyBlock => ({
  type: 'text',
  text: value,
  ...(citations ? { citations } : {}),
})

const template = (value: string): ReplyBlock => ({ type: 'text', text: value, isTemplate: true })

const citation = (url: string, title: string | null = null): TextCitation => ({
  type: 'web_search_result_location',
  url,
  title,
  cited_text: 'quoted',
  encrypted_index: '',
})

type ThinkingTiming = Pick<ThinkingPart, 'signature' | 'startedAt' | 'endedAt' | 'elapsedSeconds'>

const thinking = (value: string, timing: ThinkingTiming = {}): ThinkingPart => ({
  type: 'thinking',
  thinking: value,
  ...timing,
})

const toolUse = (
  id: string,
  input: ServerToolUseBlock['input'],
  kind: ServerToolKind = 'search',
  name: ServerToolUseBlock['name'] = 'deepseek_web_search'
): ServerToolUseBlock => ({
  type: 'server_tool_use',
  id,
  name,
  input,
  caller: { type: 'direct' },
  kind,
})

const searchUse = (id: string, queries: string[], kind: ServerToolKind = 'search') =>
  toolUse(id, { action: 'search', queries }, kind)

const openUse = (id: string, url: string) =>
  toolUse(id, { action: 'open_page', url }, 'deep_search', 'deepseek_read_url')

const findUse = (id: string, url: string, pattern: string) =>
  toolUse(id, { action: 'find_in_page', url, pattern }, 'deep_search', 'deepseek_read_url')

const readUse = (id: string, url: string) =>
  toolUse(id, { action: 'read_link', url }, 'read_link', 'deepseek_read_url')

const searchResult = (
  url: string,
  overrides: Partial<Omit<WebSearchResult, 'type' | 'url'>> = {}
): WebSearchResult => ({
  type: 'web_search_result',
  title: 'Result title',
  url,
  snippet: 'Snippet',
  site_icon: null,
  site_name: 'Example',
  encrypted_content: 'encrypted',
  page_age: null,
  ...overrides,
})

const searchResults = (
  toolUseId: string,
  content: WebSearchToolResultBlock['content'],
  kind: WebSearchToolResultBlock['kind'] = 'search'
): WebSearchToolResultBlock => ({
  type: 'web_search_tool_result',
  tool_use_id: toolUseId,
  content,
  kind,
})

const searchError = {
  type: 'web_search_tool_result_error' as const,
  error_code: 'unavailable' as const,
}

const fetchResult = (
  url: string,
  title: string | null = null,
  publishedAt: string | null = null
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

const fetchBlock = (
  toolUseId: string,
  content: WebFetchToolResultBlock['content'],
  kind: WebFetchToolResultBlock['kind'] = 'deep_search'
): WebFetchToolResultBlock => ({
  type: 'web_fetch_tool_result',
  tool_use_id: toolUseId,
  content,
  kind,
})

const fetchError = {
  type: 'web_fetch_tool_result_error' as const,
  error_code: 'url_not_accessible' as const,
}

const thinkingSeconds = (timings: ThinkingTiming[], now = 5000): number | null =>
  getTotalThinkingSeconds(
    viewOf(timings.map((timing, index) => thinking('t' + index, timing))).steps,
    now
  )

test('getSiteName 去掉开头的 www，保留子域并忽略端口与路径', () => {
  assert.equal(getSiteName('https://www.example.com/a/b?x=1#h'), 'example.com')
  assert.equal(getSiteName('https://docs.example.com:8443/path'), 'docs.example.com')
  assert.equal(getSiteName('http://example.com'), 'example.com')
  assert.equal(getSiteName('https://WWW.Example.COM:443/'), 'example.com')
  assert.equal(getSiteName('https://www.www.example.com/'), 'www.example.com')
})

test('getSiteName 对非法或没有主机的 URL 返回空串', () => {
  assert.equal(getSiteName('not a url'), '')
  assert.equal(getSiteName(''), '')
  assert.equal(getSiteName('/relative/path'), '')
  assert.equal(getSiteName('mailto:user@example.com'), '')
})

test('isDeepSearchKind 与 isImageSearchKind 按 ServerToolKind 枚举值判定', () => {
  const kinds: ServerToolKind[] = [
    'search',
    'deep_search',
    'read_link',
    'image_search',
    'deep_image_search',
  ]
  assert.deepEqual(kinds.filter(isDeepSearchKind), ['deep_search', 'deep_image_search'])
  assert.deepEqual(kinds.filter(isImageSearchKind), ['image_search', 'deep_image_search'])
})

test('空 blocks 返回空步骤、空来源与 null answer', () => {
  assert.deepEqual(viewOf([]), { steps: [], answer: null, sources: [], searchResults: [] })
  assert.deepEqual(viewOf([], true), { steps: [], answer: null, sources: [], searchResults: [] })
})

test('纯正文的相邻 text 合并为单一 answer 且不产生步骤', () => {
  assert.deepEqual(viewOf([text('第一段'), text('，第二段。'), text('')]), {
    steps: [],
    answer: { markdown: '第一段，第二段。', text: '第一段，第二段。' },
    sources: [],
    searchResults: [],
  })
})

test('模板文本不进入 answer，也不打断相邻正文合并', () => {
  assert.deepEqual(viewOf([text('正文一'), template('模板提示'), text('正文二')]), {
    steps: [],
    answer: { markdown: '正文一正文二', text: '正文一正文二' },
    sources: [],
    searchResults: [],
  })
  assert.equal(viewOf([template('只有模板')]).answer, null)
})

test('模板文本提前返回，不重置相邻 thinking 的合并', () => {
  const first = thinking('先想')
  const second = thinking('再想')
  const view = viewOf([first, template('模板提示'), second])
  assert.deepEqual(view.steps, [{ type: 'thinking', key: 'thinking-0', blocks: [first, second] }])
  assert.equal(view.answer, null)
})

test('没有正文时 answer 为 null，空字符串 text 也不产生 answer', () => {
  assert.equal(viewOf([thinking('只在思考')]).answer, null)
  const toolView = viewOf([
    searchUse('s1', ['q']),
    searchResults('s1', [searchResult('https://a.example/1')]),
  ])
  assert.equal(toolView.answer, null)
  assert.equal(toolView.steps.length, 1)
  assert.equal(viewOf([text('')]).answer, null)
})

test('text 引用在块尾空白前插入角标并登记来源，text 保留原文', () => {
  const view = viewOf([
    {
      type: 'text',
      text: '正文一  \n',
      citations: [
        citation('https://alpha.example/a', 'Alpha'),
        citation('https://beta.example/b', 'Beta'),
      ],
    },
    text(' 正文二'),
  ])
  assert.deepEqual(view, {
    steps: [],
    answer: {
      markdown: '正文一[citation:1][citation:2]  \n 正文二',
      text: '正文一  \n 正文二',
    },
    sources: [
      {
        url: 'https://alpha.example/a',
        title: 'Alpha',
        siteName: 'alpha.example',
        publishedAt: null,
        snippet: null,
        siteIcon: null,
        index: 1,
      },
      {
        url: 'https://beta.example/b',
        title: 'Beta',
        siteName: 'beta.example',
        publishedAt: null,
        snippet: null,
        siteIcon: null,
        index: 2,
      },
    ],
    searchResults: [],
  })
})

test('引用 URL 去重且非法 URL 不登记、不加角标也不触发块尾裁剪', () => {
  const view = viewOf([
    {
      type: 'text',
      text: 'A ',
      citations: [
        citation('https://dup.example/x', 'Dup'),
        citation('https://dup.example/x', 'Dup again'),
        citation('javascript:alert(1)', 'Bad'),
        citation('ftp://example.com/file', 'FTP'),
      ],
    },
    {
      type: 'text',
      text: 'B ',
      citations: [citation('https://dup.example/x', 'Dup 2'), citation('not-a-url', '')],
    },
    {
      type: 'text',
      text: 'C \n',
      citations: [citation('data:text/plain,hi', 'Data')],
    },
  ])
  assert.deepEqual(view.sources, [
    {
      url: 'https://dup.example/x',
      title: 'Dup',
      siteName: 'dup.example',
      publishedAt: null,
      snippet: null,
      siteIcon: null,
      index: 1,
    },
  ])
  assert.deepEqual(view.answer, { markdown: 'A[citation:1] B[citation:1] C \n', text: 'A B C \n' })
  assert.deepEqual(view.steps, [])
  assert.deepEqual(view.searchResults, [])
})

test('citation 标题缺失时回退 URL，站点名取去掉 www 的 hostname', () => {
  const url = 'https://www.example.org/a?b=1#c'
  const view = viewOf([text('看这里', [citation(url, null)])])
  assert.deepEqual(view.answer, { markdown: '看这里[citation:1]', text: '看这里' })
  assert.deepEqual(view.sources, [
    {
      url,
      title: url,
      siteName: 'example.org',
      publishedAt: null,
      snippet: null,
      siteIcon: null,
      index: 1,
    },
  ])
})

test('搜索结果按调用顺序登记来源：重复 URL 不重复编号，非法 URL 跳过，元数据缺失时回退', () => {
  const alpha = searchResult('https://www.alpha.example/article', {
    title: 'Alpha 文章',
    snippet: '  Alpha snippet  ',
    site_icon: '  https://www.alpha.example/icon.png  ',
    site_name: '  Alpha 站点  ',
    page_age: '2026-01-02T03:04:05Z',
  })
  const beta = searchResult('https://beta.example/post', {
    title: '',
    snippet: '   ',
    site_icon: '',
    site_name: '   ',
    page_age: null,
  })
  const invalid = searchResult('mailto:reader@example.com', { title: 'Mail', site_name: 'Mail' })
  const delta = searchResult('https://delta.example/d', {
    title: 'Delta',
    site_name: null,
    page_age: null,
  })
  const view = viewOf([
    searchUse('s1', ['alpha'], 'search'),
    searchResults('s1', [alpha, beta, invalid], 'search'),
    searchUse('i1', ['beta'], 'image_search'),
    searchResults('i1', [alpha, delta], 'image_search'),
  ])
  const alphaSource = {
    url: 'https://www.alpha.example/article',
    title: 'Alpha 文章',
    siteName: 'Alpha 站点',
    publishedAt: '2026-01-02T03:04:05Z',
    snippet: 'Alpha snippet',
    siteIcon: 'https://www.alpha.example/icon.png',
    index: 1,
  }
  const betaSource = {
    url: 'https://beta.example/post',
    title: 'https://beta.example/post',
    siteName: 'beta.example',
    publishedAt: null,
    snippet: null,
    siteIcon: null,
    index: 2,
  }
  const deltaSource = {
    url: 'https://delta.example/d',
    title: 'Delta',
    siteName: 'delta.example',
    publishedAt: null,
    snippet: 'Snippet',
    siteIcon: null,
    index: 3,
  }
  assert.deepEqual(view.sources, [alphaSource, betaSource, deltaSource])
  assert.deepEqual(
    view.sources.map((source) => source.index),
    [1, 2, 3]
  )
  assert.deepEqual(view.searchResults, [alphaSource, betaSource, deltaSource])
  assert.deepEqual(view.steps, [
    {
      type: 'search',
      key: 's1',
      kind: 'search',
      queries: ['alpha'],
      results: [alphaSource, betaSource],
      status: 'done',
    },
    {
      type: 'search',
      key: 'i1',
      kind: 'image_search',
      queries: ['beta'],
      results: [alphaSource, deltaSource],
      status: 'done',
    },
  ])
})

test('来源编号按 server_tool_use 出现顺序，结果块可位于调用之前或之后', () => {
  const first = searchResult('https://a.example/1', { title: 'A' })
  const second = searchResult('https://b.example/2', { title: 'B' })
  const view = viewOf([
    searchResults('s2', [second]),
    searchUse('s1', ['one']),
    searchResults('s1', [first]),
    searchUse('s2', ['two']),
  ])
  assert.deepEqual(
    view.searchResults.map((source) => [source.url, source.index]),
    [
      ['https://a.example/1', 1],
      ['https://b.example/2', 2],
    ]
  )
  assert.deepEqual(view.sources, view.searchResults)
  assert.equal(view.steps.length, 1)
  assert.deepEqual(view.steps[0], {
    type: 'search',
    key: 's1',
    kind: 'search',
    queries: ['one', 'two'],
    results: view.searchResults,
    status: 'done',
  })
})

test('普通搜索同 kind 跨中间步骤全局聚合，queries 原样追加不去重，results 去重', () => {
  const a = searchResult('https://a.example/1', { title: 'A' })
  const b = searchResult('https://b.example/2', { title: 'B' })
  const c = searchResult('https://c.example/3', { title: 'C' })
  const middleThought = thinking('中间思考')
  const view = viewOf([
    searchUse('s1', ['alpha'], 'search'),
    searchResults('s1', [a], 'search'),
    middleThought,
    searchUse('i1', ['image'], 'image_search'),
    searchResults('i1', [c], 'image_search'),
    searchUse('s2', ['alpha', 'beta'], 'search'),
    searchResults('s2', [a, b], 'search'),
  ])
  assert.deepEqual(
    view.sources.map((source) => [source.url, source.index]),
    [
      ['https://a.example/1', 1],
      ['https://c.example/3', 2],
      ['https://b.example/2', 3],
    ]
  )
  assert.deepEqual(view.searchResults, view.sources)
  assert.deepEqual(view.steps, [
    {
      type: 'search',
      key: 's1',
      kind: 'search',
      queries: ['alpha', 'alpha', 'beta'],
      results: [view.sources[0], view.sources[2]],
      status: 'done',
    },
    { type: 'thinking', key: 'thinking-2', blocks: [middleThought] },
    {
      type: 'search',
      key: 'i1',
      kind: 'image_search',
      queries: ['image'],
      results: [view.sources[1]],
      status: 'done',
    },
  ])
})

test('搜索状态合并：任一 wip 则 wip，全部 failed 才 failed，其余 done', () => {
  const a = searchResult('https://a.example/1', { title: 'A' })

  const wipAfterDone = viewOf(
    [searchUse('s1', ['first']), searchResults('s1', [a]), searchUse('s2', ['second'])],
    true
  )
  assert.deepEqual(wipAfterDone.steps, [
    {
      type: 'search',
      key: 's1',
      kind: 'search',
      queries: ['first', 'second'],
      results: wipAfterDone.sources,
      status: 'wip',
    },
  ])

  const wipBeforeDone = viewOf(
    [searchUse('s1', ['first']), searchUse('s2', ['second']), searchResults('s2', [a])],
    true
  )
  assert.deepEqual(wipBeforeDone.steps, [
    {
      type: 'search',
      key: 's1',
      kind: 'search',
      queries: ['first', 'second'],
      results: wipBeforeDone.sources,
      status: 'wip',
    },
  ])

  const allFailed = viewOf(
    [searchUse('s1', ['one']), searchUse('s2', ['two']), searchResults('s2', [searchError])],
    false
  )
  assert.deepEqual(allFailed.steps, [
    {
      type: 'search',
      key: 's1',
      kind: 'search',
      queries: ['one', 'two'],
      results: [],
      status: 'failed',
    },
  ])
  assert.deepEqual(allFailed.sources, [])

  const mixed = viewOf(
    [searchUse('s1', ['one']), searchUse('s2', ['two']), searchResults('s2', [a])],
    false
  )
  assert.deepEqual(mixed.steps, [
    {
      type: 'search',
      key: 's1',
      kind: 'search',
      queries: ['one', 'two'],
      results: mixed.sources,
      status: 'done',
    },
  ])
})

test('deep_search 只合并相邻同 kind，遇到其他步骤后另起一步，不同 kind 不合并', () => {
  const a = searchResult('https://a.example/d1', { title: 'A' })
  const b = searchResult('https://b.example/d2', { title: 'B' })
  const c = searchResult('https://c.example/d3', { title: 'C' })
  const interruption = thinking('打断')
  const view = viewOf(
    [
      searchUse('d1', ['deep one'], 'deep_search'),
      searchResults('d1', [a], 'deep_search'),
      searchUse('d2', ['deep two'], 'deep_search'),
      searchResults('d2', [b], 'deep_search'),
      interruption,
      searchUse('d3', ['deep three'], 'deep_search'),
      searchResults('d3', [c], 'deep_search'),
      searchUse('d4', ['deep four'], 'deep_search'),
      searchUse('di1', ['image deep'], 'deep_image_search'),
      searchUse('d5', ['deep five'], 'deep_search'),
    ],
    true
  )
  assert.deepEqual(
    view.sources.map((source) => [source.url, source.index]),
    [
      ['https://a.example/d1', 1],
      ['https://b.example/d2', 2],
      ['https://c.example/d3', 3],
    ]
  )
  assert.deepEqual(view.searchResults, view.sources)
  assert.deepEqual(view.steps, [
    {
      type: 'search',
      key: 'd1',
      kind: 'deep_search',
      queries: ['deep one', 'deep two'],
      results: [view.sources[0], view.sources[1]],
      status: 'done',
    },
    { type: 'thinking', key: 'thinking-4', blocks: [interruption] },
    {
      type: 'search',
      key: 'd3',
      kind: 'deep_search',
      queries: ['deep three', 'deep four'],
      results: [view.sources[2]],
      status: 'wip',
    },
    {
      type: 'search',
      key: 'di1',
      kind: 'deep_image_search',
      queries: ['image deep'],
      results: [],
      status: 'wip',
    },
    {
      type: 'search',
      key: 'd5',
      kind: 'deep_search',
      queries: ['deep five'],
      results: [],
      status: 'wip',
    },
  ])
})

test('image_search 与 deep_image_search 保留 kind：前者全局聚合，后者只合并相邻同 kind', () => {
  const a = searchResult('https://a.example/i1', { title: 'A' })
  const b = searchResult('https://b.example/i2', { title: 'B' })
  const c = searchResult('https://c.example/di1', { title: 'C' })
  const d = searchResult('https://d.example/di2', { title: 'D' })
  const e = searchResult('https://e.example/di3', { title: 'E' })
  const firstBreak = thinking('第一次打断')
  const secondBreak = thinking('第二次打断')
  const view = viewOf([
    searchUse('i1', ['cat'], 'image_search'),
    searchResults('i1', [a], 'image_search'),
    firstBreak,
    searchUse('i2', ['dog'], 'image_search'),
    searchResults('i2', [b], 'image_search'),
    searchUse('di1', ['cat'], 'deep_image_search'),
    searchResults('di1', [c], 'deep_image_search'),
    searchUse('di2', ['dog'], 'deep_image_search'),
    searchResults('di2', [d], 'deep_image_search'),
    secondBreak,
    searchUse('di3', ['bird'], 'deep_image_search'),
    searchResults('di3', [e], 'deep_image_search'),
  ])
  assert.deepEqual(
    view.sources.map((source) => [source.url, source.index]),
    [
      ['https://a.example/i1', 1],
      ['https://b.example/i2', 2],
      ['https://c.example/di1', 3],
      ['https://d.example/di2', 4],
      ['https://e.example/di3', 5],
    ]
  )
  assert.deepEqual(view.searchResults, view.sources)
  assert.deepEqual(view.steps, [
    {
      type: 'search',
      key: 'i1',
      kind: 'image_search',
      queries: ['cat', 'dog'],
      results: [view.sources[0], view.sources[1]],
      status: 'done',
    },
    { type: 'thinking', key: 'thinking-2', blocks: [firstBreak] },
    {
      type: 'search',
      key: 'di1',
      kind: 'deep_image_search',
      queries: ['cat', 'dog'],
      results: [view.sources[2], view.sources[3]],
      status: 'done',
    },
    { type: 'thinking', key: 'thinking-9', blocks: [secondBreak] },
    {
      type: 'search',
      key: 'di3',
      kind: 'deep_image_search',
      queries: ['bird'],
      results: [view.sources[4]],
      status: 'done',
    },
  ])
})

test('搜索错误项不登记来源；成功与错误混合时保留有效结果但状态为 failed', () => {
  const failed = viewOf([searchUse('s1', ['bad']), searchResults('s1', [searchError])])
  assert.deepEqual(failed, {
    steps: [
      {
        type: 'search',
        key: 's1',
        kind: 'search',
        queries: ['bad'],
        results: [],
        status: 'failed',
      },
    ],
    answer: null,
    sources: [],
    searchResults: [],
  })

  const ok = searchResult('https://ok.example/1', { title: 'OK' })
  const mixed = viewOf([searchUse('s2', ['mixed']), searchResults('s2', [searchError, ok])])
  assert.deepEqual(mixed.steps, [
    {
      type: 'search',
      key: 's2',
      kind: 'search',
      queries: ['mixed'],
      results: mixed.sources,
      status: 'failed',
    },
  ])
  assert.deepEqual(
    mixed.sources.map((source) => [source.url, source.index]),
    [['https://ok.example/1', 1]]
  )
  assert.deepEqual(mixed.searchResults, mixed.sources)
})

test('结果缺失时 streaming 为 wip、非 streaming 为 failed，read_link 非 streaming 不展示', () => {
  const blocks: ReplyBlock[] = [
    searchUse('s1', ['q']),
    openUse('o1', 'https://example.com/open'),
    findUse('f1', 'https://example.com/open', 'needle'),
    readUse('r1', 'https://example.com/read'),
  ]
  assert.deepEqual(viewOf(blocks, true), {
    steps: [
      {
        type: 'search',
        key: 's1',
        kind: 'search',
        queries: ['q'],
        results: [],
        status: 'wip',
      },
      {
        type: 'open',
        pages: [
          {
            id: 'o1',
            url: 'https://example.com/open',
            title: 'https://example.com/open',
            status: 'wip',
          },
        ],
      },
      {
        type: 'find',
        patterns: [{ id: 'f1', pattern: 'needle', status: 'wip' }],
      },
      {
        type: 'read_link',
        links: [
          {
            id: 'r1',
            url: 'https://example.com/read',
            title: 'https://example.com/read',
            status: 'wip',
          },
        ],
      },
    ],
    answer: null,
    sources: [],
    searchResults: [],
  })

  assert.deepEqual(viewOf(blocks, false), {
    steps: [
      {
        type: 'search',
        key: 's1',
        kind: 'search',
        queries: ['q'],
        results: [],
        status: 'failed',
      },
      {
        type: 'open',
        pages: [
          {
            id: 'o1',
            url: 'https://example.com/open',
            title: 'https://example.com/open',
            status: 'failed',
          },
        ],
      },
      {
        type: 'find',
        patterns: [{ id: 'f1', pattern: 'needle', status: 'failed' }],
      },
    ],
    answer: null,
    sources: [],
    searchResults: [],
  })
})

test('open_page 相邻合并 pages、独立另起步骤，标题回退 input.url，非 HTTP URL 省略 url 字段', () => {
  const a = 'https://example.com/a'
  const b = 'https://example.com/b'
  const c = 'ftp://example.com/c'
  const d = 'https://example.com/d'
  const interruption = thinking('打断')
  const view = viewOf(
    [
      openUse('o1', a),
      fetchBlock('o1', fetchResult(a, 'Page A', '2026-01-03T00:00:00Z')),
      openUse('o2', b),
      fetchBlock('o2', fetchResult(b, null, null)),
      openUse('o3', c),
      interruption,
      openUse('o4', d),
      fetchBlock('o4', fetchError),
    ],
    true
  )
  const sourceA = {
    url: a,
    title: 'Page A',
    siteName: 'example.com',
    publishedAt: '2026-01-03T00:00:00Z',
    snippet: null,
    siteIcon: null,
    index: 1,
  }
  const sourceB = {
    url: b,
    title: b,
    siteName: 'example.com',
    publishedAt: null,
    snippet: null,
    siteIcon: null,
    index: 2,
  }
  assert.deepEqual(view.sources, [sourceA, sourceB])
  assert.deepEqual(view.searchResults, [])
  assert.deepEqual(view.steps, [
    {
      type: 'open',
      pages: [
        { id: 'o1', url: a, title: 'Page A', status: 'done' },
        { id: 'o2', url: b, title: b, status: 'done' },
        { id: 'o3', title: c, status: 'wip' },
      ],
    },
    { type: 'thinking', key: 'thinking-5', blocks: [interruption] },
    {
      type: 'open',
      pages: [{ id: 'o4', url: d, title: d, status: 'failed' }],
    },
  ])

  const nonHttpDone = viewOf([
    openUse('o5', 'file:///tmp/page'),
    fetchBlock('o5', fetchResult('file:///tmp/page', 'Local', null)),
  ])
  assert.deepEqual(nonHttpDone.steps, [
    { type: 'open', pages: [{ id: 'o5', title: 'Local', status: 'done' }] },
  ])
  assert.deepEqual(nonHttpDone.sources, [])
})

test('find_in_page 归为 find 步骤，相邻合并 patterns 并保留各自状态', () => {
  const interruption = thinking('打断')
  const view = viewOf(
    [
      findUse('f1', 'https://example.com/a', 'needle'),
      findUse('f2', 'https://example.com/a', 'other'),
      fetchBlock('f2', fetchResult('', null, null)),
      findUse('f3', 'https://example.com/a', 'third'),
      fetchBlock('f3', fetchError),
      interruption,
      findUse('f4', 'https://example.com/a', 'alone'),
    ],
    true
  )
  assert.deepEqual(view, {
    steps: [
      {
        type: 'find',
        patterns: [
          { id: 'f1', pattern: 'needle', status: 'wip' },
          { id: 'f2', pattern: 'other', status: 'done' },
          { id: 'f3', pattern: 'third', status: 'failed' },
        ],
      },
      { type: 'thinking', key: 'thinking-5', blocks: [interruption] },
      {
        type: 'find',
        patterns: [{ id: 'f4', pattern: 'alone', status: 'wip' }],
      },
    ],
    answer: null,
    sources: [],
    searchResults: [],
  })
})

test('read_link 仅 wip 展示并相邻合并，成功或失败后隐藏，空 URL 被跳过', () => {
  const interruption = thinking('打断')
  const wipView = viewOf(
    [
      readUse('r1', 'https://example.com/a'),
      readUse('r2', 'https://example.com/b'),
      readUse('r3', ''),
      readUse('r4', 'https://example.com/c'),
      interruption,
      readUse('r5', 'https://example.com/e'),
    ],
    true
  )
  assert.deepEqual(wipView, {
    steps: [
      {
        type: 'read_link',
        links: [
          { id: 'r1', url: 'https://example.com/a', title: 'https://example.com/a', status: 'wip' },
          { id: 'r2', url: 'https://example.com/b', title: 'https://example.com/b', status: 'wip' },
          { id: 'r4', url: 'https://example.com/c', title: 'https://example.com/c', status: 'wip' },
        ],
      },
      { type: 'thinking', key: 'thinking-4', blocks: [interruption] },
      {
        type: 'read_link',
        links: [
          { id: 'r5', url: 'https://example.com/e', title: 'https://example.com/e', status: 'wip' },
        ],
      },
    ],
    answer: null,
    sources: [],
    searchResults: [],
  })

  const hiddenView = viewOf(
    [
      readUse('r6', 'https://example.com/done'),
      fetchBlock('r6', fetchResult('https://example.com/done', 'Done', null), 'read_link'),
      readUse('r7', 'https://example.com/fail'),
      fetchBlock('r7', fetchError, 'read_link'),
      readUse('r8', ''),
    ],
    true
  )
  assert.deepEqual(hiddenView, { steps: [], answer: null, sources: [], searchResults: [] })
})

test('相邻 thinking 合并为同一 step 并追加 blocks，中间其他块重置合并', () => {
  const first = thinking('第一段', { signature: 'sig-a' })
  const second = thinking('第二段')
  const merged = viewOf([first, second])
  assert.deepEqual(merged.steps, [{ type: 'thinking', key: 'thinking-0', blocks: [first, second] }])
  assert.equal(merged.answer, null)

  const before = thinking('之前')
  const after = thinking('之后')
  const separated = viewOf([before, text('中间正文'), after])
  assert.deepEqual(separated.steps, [
    { type: 'thinking', key: 'thinking-0', blocks: [before] },
    { type: 'text', key: 'text-1', markdown: '中间正文' },
    { type: 'thinking', key: 'thinking-2', blocks: [after] },
  ])
  assert.equal(separated.answer, null)

  const resetByResult = viewOf([before, searchResults('orphan', []), after])
  assert.deepEqual(resetByResult.steps, [
    { type: 'thinking', key: 'thinking-0', blocks: [before] },
    { type: 'thinking', key: 'thinking-2', blocks: [after] },
  ])
})

test('前导空 thinking 被跳过不建步骤，相邻空 thinking 仍追加到已有步骤', () => {
  const empty = thinking('')
  assert.deepEqual(viewOf([empty]).steps, [])
  const valid = thinking('有效')
  const trailing = thinking('')
  const view = viewOf([empty, valid, trailing])
  assert.deepEqual(view.steps, [{ type: 'thinking', key: 'thinking-1', blocks: [valid, trailing] }])
})

test('getTotalThinkingSeconds 优先 elapsedSeconds，回退 startedAt/endedAt/now，缺失返回 null', () => {
  assert.equal(thinkingSeconds([{ elapsedSeconds: 2.4, startedAt: 0, endedAt: 999999 }]), 2)
  assert.equal(thinkingSeconds([{ elapsedSeconds: 2.5 }]), 3)
  assert.equal(thinkingSeconds([{ startedAt: 1000, endedAt: 2500 }]), 2)
  assert.equal(thinkingSeconds([{ startedAt: 1000, endedAt: 3500 }], 999999), 3)
  assert.equal(thinkingSeconds([{ startedAt: 1000 }], 1600), 1)
  assert.equal(thinkingSeconds([{ startedAt: 1000 }], 3000), 2)
  assert.equal(thinkingSeconds([{}]), null)
  assert.equal(thinkingSeconds([{ endedAt: 2000 }]), null)
  assert.equal(thinkingSeconds([{ elapsedSeconds: 0 }]), 1)
  assert.equal(thinkingSeconds([{ elapsedSeconds: 0.6 }, { elapsedSeconds: 0.6 }]), 1)
  assert.equal(thinkingSeconds([{ elapsedSeconds: 1.2 }, { startedAt: 0, endedAt: 1300 }]), 3)
})

test('getTotalThinkingSeconds 汇总跨步骤的思考块并忽略非思考步骤，没有思考时返回 1', () => {
  const across = viewOf([
    thinking('一', { elapsedSeconds: 1 }),
    text('隔开'),
    thinking('二', { startedAt: 1000, endedAt: 2500 }),
  ])
  assert.equal(getTotalThinkingSeconds(across.steps, 0), 3)
  assert.equal(getTotalThinkingSeconds([], 5000), 1)
  assert.equal(getTotalThinkingSeconds(viewOf([text('正文')]).steps, 5000), 1)
})

test('getAreaTitle 有回答时按思考总用时取单复数译文，缺用时回落 thinkingSwitch', () => {
  const oneSecond = viewOf([thinking('想', { elapsedSeconds: 1 }), text('回答')])
  setLocale('en-US')
  assert.equal(getAreaTitle(oneSecond, false, 0), 'Thought for 1 second')
  setLocale('zh-CN')
  assert.equal(getAreaTitle(oneSecond, false, 0), '已思考（用时 1 秒）')

  const twoSeconds = viewOf([thinking('想', { elapsedSeconds: 2.4 }), text('回答')])
  setLocale('en-US')
  assert.equal(getAreaTitle(twoSeconds, false, 0), 'Thought for 2 seconds')
  setLocale('zh-CN')
  assert.equal(getAreaTitle(twoSeconds, false, 0), '已思考（用时 2 秒）')

  const untimed = viewOf([thinking('没有时间'), text('回答')])
  setLocale('en-US')
  assert.equal(getAreaTitle(untimed, false, 0), 'DeepThink')
  setLocale('zh-CN')
  assert.equal(getAreaTitle(untimed, false, 0), '深度思考')

  const noThinking = viewOf([text('回答')])
  setLocale('en-US')
  assert.equal(getAreaTitle(noThinking, false, 0), 'Thought for 1 second')
  setLocale('zh-CN')
  assert.equal(getAreaTitle(noThinking, false, 0), '已思考（用时 1 秒）')
})

test('getAreaTitle 无回答且非 streaming 为 messageThinkStopped，显式 hasResponse=false 覆盖有回答判定', () => {
  const answered = viewOf([thinking('想', { elapsedSeconds: 5 }), text('回答')])
  setLocale('en-US')
  assert.equal(getAreaTitle(answered, false, 0), 'Thought for 5 seconds')
  assert.equal(getAreaTitle(answered, false, 0, false), 'Stopped')
  assert.equal(getAreaTitle(answered, true, 0, false), 'Thinking')
  setLocale('zh-CN')
  assert.equal(getAreaTitle(answered, false, 0, false), '已停止')
  assert.equal(getAreaTitle(answered, true, 0, false), '正在思考')

  const unanswered = viewOf([
    searchUse('s1', ['q']),
    searchResults('s1', [searchResult('https://a.example/1')]),
  ])
  setLocale('en-US')
  assert.equal(getAreaTitle(unanswered, false, 0), 'Stopped')
  setLocale('zh-CN')
  assert.equal(getAreaTitle(unanswered, false, 0), '已停止')
})

test('getAreaTitle streaming 按最后一步选择搜索、图搜、浏览、阅读或思考文案', () => {
  const wipSearch = (kind: ServerToolKind) => viewOf([searchUse('s', ['q'], kind)], true)
  const openWip = viewOf([openUse('o', 'https://example.com/open')], true)
  const openMixed = viewOf(
    [
      openUse('o1', 'https://example.com/a'),
      fetchBlock('o1', fetchResult('https://example.com/a', 'A', null)),
      openUse('o2', 'https://example.com/b'),
    ],
    true
  )
  const findWip = viewOf([findUse('f', 'https://example.com/open', 'needle')], true)
  const readWip = viewOf([readUse('r', 'https://example.com/read')], true)
  const thinkingOnly = viewOf([thinking('想')], true)
  const searchDone = viewOf(
    [searchUse('s', ['q']), searchResults('s', [searchResult('https://a.example/1')])],
    true
  )
  const openDone = viewOf(
    [
      openUse('o', 'https://example.com/open'),
      fetchBlock('o', fetchResult('https://example.com/open', 'Page', null)),
    ],
    true
  )
  const cases: { view: ReturnType<typeof viewOf>; zh: string; en: string }[] = [
    { view: wipSearch('search'), zh: '正在搜索', en: 'Searching the web' },
    { view: wipSearch('deep_search'), zh: '正在搜索', en: 'Searching the web' },
    { view: wipSearch('image_search'), zh: '图像搜索中...', en: 'Searching by image...' },
    { view: wipSearch('deep_image_search'), zh: '图像搜索中...', en: 'Searching by image...' },
    { view: openWip, zh: '正在浏览网页', en: 'Browsing the web' },
    { view: openMixed, zh: '正在浏览网页', en: 'Browsing the web' },
    { view: findWip, zh: '正在浏览网页', en: 'Browsing the web' },
    { view: readWip, zh: '正在阅读', en: 'Reading' },
    { view: thinkingOnly, zh: '正在思考', en: 'Thinking' },
    { view: searchDone, zh: '正在思考', en: 'Thinking' },
    { view: openDone, zh: '正在思考', en: 'Thinking' },
  ]
  for (const item of cases) {
    setLocale('zh-CN')
    assert.equal(getAreaTitle(item.view, true, 0), item.zh)
    setLocale('en-US')
    assert.equal(getAreaTitle(item.view, true, 0), item.en)
  }
})

test('同一 URL 先打开后搜索时补齐 title、siteName、publishedAt、snippet 与 siteIcon', () => {
  const url = 'https://www.example.com/page'
  const view = viewOf([
    openUse('o1', url),
    fetchBlock('o1', fetchResult(url, null, null)),
    searchUse('s1', ['q'], 'search'),
    searchResults('s1', [
      searchResult(url, {
        title: '搜索标题',
        snippet: '  搜索摘要  ',
        site_icon: '  https://www.example.com/icon.png  ',
        site_name: '  示例站点  ',
        page_age: '2026-02-03T04:05:06Z',
      }),
    ]),
    searchUse('s2', ['q2'], 'search'),
    searchResults('s2', [
      searchResult(url, {
        title: '后到标题',
        snippet: '后到摘要',
        site_icon: 'https://www.example.com/later.png',
        site_name: '后到站点',
        page_age: '2030-01-01T00:00:00Z',
      }),
    ]),
    text('看这里', [citation(url, '引用标题')]),
  ])
  const source = {
    url,
    title: '搜索标题',
    siteName: '示例站点',
    publishedAt: '2026-02-03T04:05:06Z',
    snippet: '搜索摘要',
    siteIcon: 'https://www.example.com/icon.png',
    index: 1,
  }
  assert.deepEqual(view.sources, [source])
  assert.deepEqual(view.searchResults, [source])
  assert.deepEqual(view.steps, [
    { type: 'open', pages: [{ id: 'o1', url, title: url, status: 'done' }] },
    {
      type: 'search',
      key: 's1',
      kind: 'search',
      queries: ['q', 'q2'],
      results: [source],
      status: 'done',
    },
  ])
  assert.deepEqual(view.answer, { markdown: '看这里[citation:1]', text: '看这里' })
})

test('先打开已有标题的页面：搜索不覆盖标题，但站点名、摘要与图标按规则补齐且保留旧发布时间', () => {
  const url = 'https://known.example/page'
  const view = viewOf([
    openUse('o1', url),
    fetchBlock('o1', fetchResult(url, '已打开标题', '2025-12-31')),
    searchUse('s1', ['known']),
    searchResults('s1', [
      searchResult(url, {
        title: '搜索标题',
        snippet: '搜索摘要',
        site_icon: 'https://known.example/icon.png',
        site_name: 'Known Site',
        page_age: '2026-01-01T00:00:00Z',
      }),
    ]),
  ])
  const source = {
    url,
    title: '已打开标题',
    siteName: 'Known Site',
    publishedAt: '2025-12-31',
    snippet: '搜索摘要',
    siteIcon: 'https://known.example/icon.png',
    index: 1,
  }
  assert.deepEqual(view.sources, [source])
  assert.deepEqual(view.searchResults, [source])
  assert.deepEqual(view.steps, [
    { type: 'open', pages: [{ id: 'o1', url, title: '已打开标题', status: 'done' }] },
    {
      type: 'search',
      key: 's1',
      kind: 'search',
      queries: ['known'],
      results: [source],
      status: 'done',
    },
  ])
})

test('复杂混合回复：搜索、打开、查找、思考与带引用正文生成完整步骤、答案和来源', () => {
  const alphaUrl = 'https://www.alpha.example/article'
  const betaUrl = 'https://beta.example/post'
  const gammaUrl = 'https://gamma.example/info'
  const firstThinking = thinking('先想一下', { elapsedSeconds: 1.2, startedAt: 0, endedAt: 1200 })
  const secondThinking = thinking('整理答案', { elapsedSeconds: 2.5 })
  const alphaResult = searchResult(alphaUrl, {
    title: 'Alpha 文章',
    snippet: '  Alpha snippet  ',
    site_icon: '  https://www.alpha.example/icon.png  ',
    site_name: '  Alpha 站点  ',
    page_age: '2026-01-02T03:04:05Z',
  })
  const betaResult = searchResult(betaUrl, {
    title: '',
    snippet: '   ',
    site_icon: '',
    site_name: '   ',
    page_age: null,
  })
  const blocks: ReplyBlock[] = [
    firstThinking,
    text('我先搜索资料。'),
    searchUse('s1', ['alpha', 'beta'], 'search'),
    searchResults('s1', [alphaResult, betaResult], 'search'),
    openUse('o1', alphaUrl),
    fetchBlock('o1', fetchResult(alphaUrl, 'Alpha 文章', '2026-01-02T03:04:05Z')),
    findUse('f1', alphaUrl, '引用'),
    fetchBlock('f1', fetchResult(alphaUrl, null, null)),
    secondThinking,
    { type: 'text', text: '结论一。\n', citations: [citation(alphaUrl, 'Alpha 文章')] },
    {
      type: 'text',
      text: '结论二。',
      citations: [citation(gammaUrl, null), citation(betaUrl, 'Beta 标题')],
    },
    template('模板说明'),
    text(' 结尾'),
  ]
  const reply = createReply(blocks)
  const snapshot = structuredClone(reply)
  const view = buildReplyView(reply, false)
  assert.deepEqual(reply, snapshot)

  const alphaSource = {
    url: alphaUrl,
    title: 'Alpha 文章',
    siteName: 'Alpha 站点',
    publishedAt: '2026-01-02T03:04:05Z',
    snippet: 'Alpha snippet',
    siteIcon: 'https://www.alpha.example/icon.png',
    index: 1,
  }
  const betaSource = {
    url: betaUrl,
    title: 'Beta 标题',
    siteName: 'beta.example',
    publishedAt: null,
    snippet: null,
    siteIcon: null,
    index: 2,
  }
  const gammaSource = {
    url: gammaUrl,
    title: gammaUrl,
    siteName: 'gamma.example',
    publishedAt: null,
    snippet: null,
    siteIcon: null,
    index: 3,
  }
  assert.deepEqual(view, {
    steps: [
      { type: 'thinking', key: 'thinking-0', blocks: [firstThinking] },
      { type: 'text', key: 'text-1', markdown: '我先搜索资料。' },
      {
        type: 'search',
        key: 's1',
        kind: 'search',
        queries: ['alpha', 'beta'],
        results: [alphaSource, betaSource],
        status: 'done',
      },
      { type: 'open', pages: [{ id: 'o1', url: alphaUrl, title: 'Alpha 文章', status: 'done' }] },
      { type: 'find', patterns: [{ id: 'f1', pattern: '引用', status: 'done' }] },
      { type: 'thinking', key: 'thinking-8', blocks: [secondThinking] },
    ],
    answer: {
      markdown: '结论一。[citation:1]\n结论二。[citation:3][citation:2] 结尾',
      text: '结论一。\n结论二。 结尾',
    },
    sources: [alphaSource, betaSource, gammaSource],
    searchResults: [alphaSource, betaSource],
  })
  assert.equal(getTotalThinkingSeconds(view.steps, 0), 4)
  assert.equal(getAreaTitle(view, false, 0), '已思考（用时 4 秒）')
})
