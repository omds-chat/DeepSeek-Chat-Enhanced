/**
 * 离线用例：市场来源配置的地址规范化、内置默认项、持久化解析与存储读写桩。
 * 构建期注入的链接先在 globalThis 落为空串，动态导入后再断言默认地址。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { MarketSource } from './types.js'

const host = globalThis as unknown as Record<string, unknown>
host.__DSC_INNER_PLUGIN_PAGES_LINK__ = ''
host.__AWESOME_DSC_PLUGIN_PAGES_LINK__ = ''

const {
  DEFAULT_SOURCES,
  KEY_SOURCES,
  isBrowsableSource,
  isBuiltinSource,
  isSourceUrl,
  normalizeBaseUrl,
  normalizeBaseUrls,
  parseSources,
  readSources,
  splitUrls,
  writeSources,
} = await import('./sources.js')

test('来源地址接受 https 与回环 http，拒绝其它协议与畸形地址', () => {
  assert.equal(isSourceUrl('https://cdn.example/site/'), true)
  assert.equal(isSourceUrl('https://127.0.0.1/site/'), true)
  assert.equal(isSourceUrl('http://localhost:5173/site/'), true)
  assert.equal(isSourceUrl('http://127.0.0.1:5173/site/'), true)
  assert.equal(isSourceUrl('http://[::1]:5173/site/'), true)
  assert.equal(isSourceUrl('http://cdn.example/site/'), false)
  assert.equal(isSourceUrl('http://192.168.1.8/site/'), false)
  assert.equal(isSourceUrl('ftp://cdn.example/site/'), false)
  assert.equal(isSourceUrl('file:///tmp/site'), false)
  assert.equal(isSourceUrl('/site'), false)
  assert.equal(isSourceUrl('not-a-url'), false)
})

test('规范化单个基址时修剪空白、清理查询与哈希并补齐尾斜杠', () => {
  assert.equal(
    normalizeBaseUrl('  https://cdn.example/site/plugins?token=secret#frag  '),
    'https://cdn.example/site/plugins/'
  )
  assert.equal(normalizeBaseUrl('https://cdn.example/site'), 'https://cdn.example/site/')
  assert.equal(normalizeBaseUrl('http://localhost:5173/site#frag'), 'http://localhost:5173/site/')
  assert.equal(normalizeBaseUrl('http://[::1]:5173/site?x=1'), 'http://[::1]:5173/site/')
  assert.equal(normalizeBaseUrl('   '), null)
  assert.equal(normalizeBaseUrl('http://cdn.example/site/'), null)
  assert.equal(normalizeBaseUrl('ftp://cdn.example/site/'), null)
})

test('规范化一组基址时保留顺序并丢弃非法项与重复项', () => {
  assert.deepEqual(
    normalizeBaseUrls([
      'https://cdn.example/site/?a=1',
      'https://cdn.example/site/#b',
      'http://localhost:5173/site',
      'http://cdn.example/site/',
      '',
    ]),
    ['https://cdn.example/site/', 'http://localhost:5173/site/']
  )
  assert.deepEqual(normalizeBaseUrls([]), [])
})

test('多行文本按换行切分地址并忽略空行与两侧空白', () => {
  assert.deepEqual(
    splitUrls('  https://a.example/  \r\n\r\nhttp://localhost:5173/\n  \nhttps://b.example/'),
    ['https://a.example/', 'http://localhost:5173/', 'https://b.example/']
  )
  assert.deepEqual(splitUrls(''), [])
})

test('内置默认来源固定字段、地址与优先级顺序', () => {
  assert.deepEqual(DEFAULT_SOURCES, [
    {
      id: 'dsc-inner-plugin',
      name: 'dsc-inner-plugin',
      collectionName: 'dsc-inner-plugin',
      builtin: true,
      kind: 'inner',
      baseUrls: ['https://omds-chat.github.io/dsc-inner-plugin/'],
    },
    {
      id: 'awesome-dsc-plugin',
      name: 'awesome-dsc-plugin',
      collectionName: 'awesome-dsc-plugin',
      builtin: true,
      kind: 'awesome',
      baseUrls: [
        'https://omds-chat.github.io/awesome-dsc-plugin/',
        'https://raw.githubusercontent.com/omds-chat/awesome-dsc-plugin/latest/',
        'https://cdn.jsdelivr.net/gh/omds-chat/awesome-dsc-plugin@latest/',
      ],
    },
  ])
})

test('内置来源按 kind 判定，只有 awesome 与 user 可浏览', () => {
  const source = (kind: MarketSource['kind']): MarketSource => ({
    id: 'source',
    name: 'source',
    collectionName: 'source',
    baseUrls: ['https://cdn.example/'],
    builtin: false,
    kind,
  })
  assert.equal(isBuiltinSource(source('inner')), true)
  assert.equal(isBuiltinSource(source('awesome')), true)
  assert.equal(isBuiltinSource(source('user')), false)
  assert.equal(isBrowsableSource(source('inner')), false)
  assert.equal(isBrowsableSource(source('awesome')), true)
  assert.equal(isBrowsableSource(source('user')), true)
})

test('解析持久化来源时保留合法字段、补齐 collectionName 并推断类别', () => {
  const parsed = parseSources({
    sources: [
      {
        id: '  user-source  ',
        name: '  Custom Source  ',
        baseUrls: [
          ' https://cdn.example/site?a=1 ',
          'https://cdn.example/site/',
          'http://localhost:5173/',
        ],
        builtin: false,
      },
      { id: 'legacy-awesome', name: 'Legacy', baseUrls: ['https://cdn.example/'], builtin: true },
      { id: 'stored-kind', name: 'Stored', baseUrls: ['https://cdn.example/'], kind: 'awesome' },
    ],
  })
  assert.deepEqual(parsed, [
    {
      id: 'user-source',
      name: 'Custom Source',
      collectionName: 'Custom Source',
      baseUrls: ['https://cdn.example/site/', 'http://localhost:5173/'],
      builtin: false,
      kind: 'user',
    },
    {
      id: 'legacy-awesome',
      name: 'Legacy',
      collectionName: 'Legacy',
      baseUrls: ['https://cdn.example/'],
      builtin: true,
      kind: 'awesome',
    },
    {
      id: 'stored-kind',
      name: 'Stored',
      collectionName: 'Stored',
      baseUrls: ['https://cdn.example/'],
      builtin: true,
      kind: 'awesome',
    },
  ])
})

test('解析时迁移旧 id，显式 collectionName 与持久化 kind 优先，内置身份由迁移后的 id 决定', () => {
  const parsed = parseSources({
    sources: [
      {
        id: 'awesome',
        name: '旧社区来源',
        collectionName: '  fixed-collection  ',
        baseUrls: ['https://mirror.example/'],
        builtin: true,
        kind: 'user',
      },
      {
        id: 'inner',
        name: '旧内部来源',
        baseUrls: ['https://mirror.example/'],
        builtin: false,
        kind: 'user',
      },
      {
        id: 'DUPLICATE-INNER',
        name: '重复 id 条目',
        baseUrls: ['https://mirror.example/'],
        builtin: false,
        kind: 'awesome',
      },
    ],
  })
  assert.deepEqual(
    parsed?.map((source) => [source.id, source.collectionName, source.builtin, source.kind]),
    [
      ['awesome-dsc-plugin', 'fixed-collection', true, 'awesome'],
      ['dsc-inner-plugin', '旧内部来源', true, 'inner'],
      ['DUPLICATE-INNER', '重复 id 条目', true, 'awesome'],
    ]
  )
  const migratedBuiltin = parseSources({
    sources: [
      { id: 'awesome', name: '旧社区来源', baseUrls: ['https://mirror.example/'], builtin: false },
    ],
  })
  assert.deepEqual(
    migratedBuiltin?.map((source) => [source.id, source.builtin, source.kind]),
    [['awesome-dsc-plugin', true, 'awesome']]
  )
})

test('解析时跳过重复、非法与缺失地址的条目，全部无效则返回 null', () => {
  const parsed = parseSources({
    sources: [
      { id: 'dup', name: 'First', baseUrls: ['https://cdn.example/'] },
      { id: 'dup', name: 'Duplicate', baseUrls: ['https://other.example/'] },
      { id: '', name: 'No id', baseUrls: ['https://cdn.example/'] },
      { id: 'no-name', name: '   ', baseUrls: ['https://cdn.example/'] },
      { id: 'no-urls', name: 'No urls', baseUrls: [] },
      { id: 'bad-url', name: 'Bad url', baseUrls: ['http://cdn.example/'] },
      { id: 'bad-item', name: 'Bad item', baseUrls: [42] },
      { id: 'missing-urls', name: 'Missing urls' },
      'not-a-source',
      null,
    ],
  })
  assert.deepEqual(parsed, [
    {
      id: 'dup',
      name: 'First',
      collectionName: 'First',
      baseUrls: ['https://cdn.example/'],
      builtin: false,
      kind: 'user',
    },
  ])
  assert.equal(parseSources({ sources: [] }), null)
  assert.equal(
    parseSources({ sources: [{ id: 'bad', name: 'Bad', baseUrls: ['ftp://cdn.example/'] }] }),
    null
  )
  assert.equal(parseSources({ sources: 'not-an-array' }), null)
  assert.equal(parseSources(null), null)
  assert.equal(parseSources('not-a-record'), null)
})

test('读取来源时从存储键解析持久化配置', () => {
  const raw = {
    sources: [
      {
        id: 'persisted',
        name: 'Persisted',
        collectionName: 'Persisted',
        baseUrls: ['https://cdn.example/'],
        builtin: false,
        kind: 'user',
      },
    ],
  }
  const calls: string[] = []
  const storage = {
    get: (key: string) => {
      calls.push(key)
      return raw
    },
    set: () => undefined,
    remove: () => undefined,
  }
  assert.deepEqual(readSources(storage), raw.sources)
  assert.deepEqual(calls, [KEY_SOURCES])
})

test('读取缺失或损坏的配置时返回深拷贝的默认来源', () => {
  for (const stored of [undefined, null, { sources: [] }, 'broken']) {
    const defaults = readSources({
      get: () => stored,
      set: () => undefined,
      remove: () => undefined,
    })
    assert.deepEqual(defaults, DEFAULT_SOURCES)
    assert.notEqual(defaults, DEFAULT_SOURCES)
    assert.notEqual(defaults[0], DEFAULT_SOURCES[0])
    assert.notEqual(defaults[0]?.baseUrls, DEFAULT_SOURCES[0]?.baseUrls)
  }
  const unreadable = readSources({
    get: () => {
      throw new Error('storage unavailable')
    },
    set: () => undefined,
    remove: () => undefined,
  })
  assert.deepEqual(unreadable, DEFAULT_SOURCES)
})

test('写入来源时按固定键持久化并在失败时返回 false', () => {
  const sources: MarketSource[] = [
    {
      id: 'user-source',
      name: 'User Source',
      collectionName: 'User Source',
      baseUrls: ['https://cdn.example/'],
      builtin: false,
      kind: 'user',
    },
  ]
  const writes: { key: string; value: unknown }[] = []
  const ok = writeSources(
    {
      get: () => null,
      set: (key: string, value: unknown) => writes.push({ key, value }),
      remove: () => undefined,
    },
    sources
  )
  assert.equal(ok, true)
  assert.deepEqual(writes, [{ key: KEY_SOURCES, value: { sources } }])
  const write = writes[0]
  assert.ok(write !== undefined)
  assert.equal((write.value as { sources: MarketSource[] }).sources, sources)

  const failed = writeSources(
    {
      get: () => null,
      set: () => {
        throw new Error('quota exceeded')
      },
      remove: () => undefined,
    },
    sources
  )
  assert.equal(failed, false)
})
