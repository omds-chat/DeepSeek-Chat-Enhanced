/**
 * 离线用例：plugins.json 的登记名带作用域，站点目录按去掉作用域的段分层。
 * 取件全部走伪造的 net 能力，fetch 一并打桩，用例不产生任何网络请求。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

/**
 * 构建期注入的全局量；client 的依赖链在模块顶层读取它们，
 * 因此先落到 globalThis，再动态导入被测模块。
 */
const host = globalThis as unknown as Record<string, unknown>
host.__API_ORIGIN__ = 'https://api.example.com'
host.__ROOT_CA_PEM__ = ''
host.__PAGES_EEC_PEM__ = ''
host.__DS_CHAT_PAGES_LINK__ = ''
host.__DSC_INNER_PLUGIN_PAGES_LINK__ = ''
host.__AWESOME_DSC_PLUGIN_PAGES_LINK__ = ''
host.__DS_CHAT_CERTS_LINK__ = ''
host.__DS_CHAT_TRUSTED_MANIFEST_LINK__ = ''
host.__DEV__ = false

const { createMarketClient, parsePluginsIndex } = await import('./client.js')

/** 伪造来源的根地址 */
const BASE = 'https://mirror.example/'

/** 伪造站点的文件表：键是相对来源根目录的路径，目录按去掉作用域的段分层 */
const SITE: Record<string, string> = {
  'meta.json': JSON.stringify({
    DOWNLOAD_COUNT_ENABLE: false,
    DOWNLOAD_COUNT_API: '',
    API_NEED_IP: false,
  }),
  'plugins.json': JSON.stringify([{ plugin_name: '@scope/dsc-x', author: 'acme', tag: ['ui'] }]),
  'plugins/acme/dsc-x/versions.json': JSON.stringify({
    latest: '1.1.0',
    versions: ['1.0.0', '1.1.0'],
  }),
  'plugins/acme/dsc-x/1.1.0/meta.json': JSON.stringify({
    name: '@scope/dsc-x',
    version: '1.1.0',
    author: 'acme',
    capabilities: ['net:fetch'],
  }),
}

/** 相对来源根目录的路径；站外地址原样返回，便于在断言里看出越界请求 */
const pathOf = (url: string): string => (url.startsWith(BASE) ? url.slice(BASE.length) : url)

/** 已发出的文本取件地址，用来确认没有按登记名拼路径 */
const requested: string[] = []

/** 伪造的 net 能力：只认站点文件表，缺失按请求失败处理 */
const net = {
  getText: async (url: string) => {
    requested.push(url)
    const text = SITE[pathOf(url)]
    if (text === undefined) {
      throw new Error('404 ' + pathOf(url))
    }
    return { text }
  },
  postJson: async () => undefined,
}

/** 空存储：来源配置为空时退回内置默认值，用例只关心自己新增的来源 */
const store = { get: () => null, set: () => true }

/** 清单按字节取件走 fetch：与 net 共用同一份文件表，缺失按 404 处理 */
const stubFetch = async (input: unknown): Promise<Response> => {
  const text = SITE[pathOf(String(input))]
  return text === undefined ? new Response('', { status: 404 }) : new Response(text, { status: 200 })
}

globalThis.fetch = stubFetch as typeof fetch

/** 拉一次目录；返回运行态与其中的条目 */
const loadOnce = async () => {
  const client = createMarketClient(net as never, store as never)
  const sourceId = client.addSource('mirror', [BASE])
  assert.notEqual(sourceId, null, '来源应登记成功')
  const runtime = await client.refresh(String(sourceId), true)
  assert.notEqual(runtime, null, '来源应拉取成功')
  return { client, sourceId: String(sourceId), runtime }
}

test('索引把登记名与路径段分开，带作用域的条目不再被跳过', () => {
  const index = parsePluginsIndex(SITE['plugins.json'])
  assert.notEqual(index, null)
  assert.equal(index?.skipped, 0)
  assert.equal(index?.entries[0]?.name, '@scope/dsc-x')
  assert.equal(index?.entries[0]?.segment, 'dsc-x')
})

test('结构不符与落到同一目录的条目仍然计入 skipped', () => {
  const index = parsePluginsIndex(
    JSON.stringify([
      { plugin_name: '@scope/dsc-x', author: 'acme' },
      { plugin_name: 'dsc-x', author: 'acme' },
      { plugin_name: 'bad name!', author: 'acme' },
      { plugin_name: '@other/dsc-x', author: 'acme' },
    ])
  )
  assert.equal(index?.skipped, 3)
  assert.equal(index?.entries.length, 1)
})

test('目录按去掉作用域的段取件，versions.json 与 meta.json 都取到', async () => {
  const { runtime } = await loadOnce()
  assert.equal(runtime?.state, 'ready')
  assert.equal(runtime?.skipped, 0)
  assert.equal(runtime?.plugins.length, 1)
  const plugin = runtime?.plugins[0]
  assert.equal(plugin?.name, '@scope/dsc-x')
  assert.equal(plugin?.segment, 'dsc-x')
  assert.equal(plugin?.latest, '1.1.0')
  assert.equal(plugin?.meta?.version, '1.1.0')
  assert.ok(requested.includes(BASE + 'plugins/acme/dsc-x/versions.json'))
  assert.ok(requested.includes(BASE + 'plugins/acme/dsc-x/1.1.0/meta.json'))
  assert.ok(requested.every((url) => !url.includes('@scope')))
})

test('安装计划的产物、签名与作者公钥都用路径段拼接', async () => {
  const { client, sourceId, runtime } = await loadOnce()
  const plugin = runtime?.plugins[0]
  assert.notEqual(plugin, undefined)
  const plan = client.plan(sourceId, plugin ?? (null as never))
  assert.notEqual(plan, null)
  assert.equal(plan?.url, BASE + 'plugins/acme/dsc-x/1.1.0/plugin.js')
  assert.equal(plan?.pluginBase, BASE + 'plugins/acme/dsc-x/')
  assert.equal(plan?.dataBase, BASE + 'plugins/acme/dsc-x/1.1.0/')
  assert.equal(plan?.sigUrl, BASE + 'plugins/acme/dsc-x/1.1.0/plugin.js.sig')
  assert.equal(plan?.authorSigUrl, BASE + 'plugins/acme/dsc-x/1.1.0/plugin.js.author.sig')
  assert.equal(plan?.authorPubUrl, BASE + 'plugins/acme/author_pub.pem')
})
