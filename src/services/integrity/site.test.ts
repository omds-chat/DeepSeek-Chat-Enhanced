/**
 * 离线用例：整站清单路径判定、地址拼接、清单解析、取件编排与证书/CMS 校验早退分支。
 * 公开证书夹具只读；CMS 成功验签需要真实签名材料，这里只验证无需私钥的路径。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { ManifestReader } from './manifest.js'
import {
  SITE_MANIFEST_FILE,
  SITE_SCHEMA_VERSION,
  SITE_SIGNATURE_SUFFIX,
  fetchSiteManifest,
  isSitePath,
  parseSiteManifest,
  siteUrlOf,
  verifySiteChain,
  verifySiteFile,
  verifySiteManifest,
  type SiteFileCheck,
  type SiteManifest,
  type SiteManifestFetch,
} from './site.js'

const CERTS_URL = new URL('../../../../../certs/', import.meta.url)
const readCertificatePem = (path: string): string => readFileSync(new URL(path, CERTS_URL), 'utf8')
const ROOT_PEM = readCertificatePem('ds-chat/ds-chat-root-ca.crt')
const PAGES_EEC_PEM = readCertificatePem('ds-chat-pages/ds-chat-pages-eec.crt')

const bytesOf = (text: string): Uint8Array<ArrayBuffer> =>
  new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>

const manifestBytesOf = (value: unknown): Uint8Array<ArrayBuffer> => bytesOf(JSON.stringify(value))

const validManifestBytes = (): Uint8Array<ArrayBuffer> =>
  manifestBytesOf({ schemaVersion: SITE_SCHEMA_VERSION, files: ['index.html', 'assets/app.js'] })

const manifestOf = (
  files: string[] = ['index.html', 'assets/app.js'],
  signedBytes: Uint8Array<ArrayBuffer> = validManifestBytes()
): SiteManifest => ({ files, signedBytes })

const fetchedOf = (overrides: Partial<SiteManifestFetch> = {}): SiteManifestFetch => ({
  manifest: manifestOf(),
  signature: bytesOf('cms-signature'),
  failure: null,
  ...overrides,
})

const fileCheckOf = (overrides: Partial<SiteFileCheck> = {}): SiteFileCheck => ({
  path: 'index.html',
  bytes: bytesOf('<html></html>'),
  signature: bytesOf('cms-signature'),
  manifest: manifestOf(),
  certPem: PAGES_EEC_PEM,
  rootCa: ROOT_PEM,
  ...overrides,
})

test('isSitePath 接受站内相对路径与常规路径字符', () => {
  for (const value of [
    'web_files.json',
    'index.html',
    'assets/app.js',
    'nested/dir/file.css',
    './index.html',
    'file.name.min.js',
    'a_b-c+d@e~f.json',
    '中文/页面.html',
  ]) {
    assert.equal(isSitePath(value), true, value)
  }
})

test('isSitePath 拒绝空串、绝对路径、上跳片段、反斜杠与 scheme', () => {
  for (const value of [
    '',
    '/',
    '/index.html',
    '//evil.example/x.js',
    '..',
    '../index.html',
    'assets/../index.html',
    'foo..bar',
    'assets\\app.js',
    '\\index.html',
    'https://evil.example/index.html',
    'HTTP://evil.example/index.html',
    'data:text/html,hi',
    'javascript:alert(1)',
    'custom+scheme:payload',
  ]) {
    assert.equal(isSitePath(value), false, JSON.stringify(value))
  }
})

test('isSitePath 不修剪空白，也不拒绝含空白或中文的相对路径', () => {
  for (const value of [' index.html', 'index.html ', 'my file.js', '   ', '\t']) {
    assert.equal(isSitePath(value), true, JSON.stringify(value))
  }
  assert.equal(isSitePath('中文 页面/文件.html'), true)
})

test('siteUrlOf 把 base 与 path 都按目录处理并补齐斜杠', () => {
  assert.equal(
    siteUrlOf('https://example.com/site', SITE_MANIFEST_FILE),
    'https://example.com/site/web_files.json'
  )
  assert.equal(
    siteUrlOf('https://example.com/site/', SITE_MANIFEST_FILE),
    'https://example.com/site/web_files.json'
  )
  assert.equal(
    siteUrlOf('https://example.com/site', 'assets/app.js'),
    'https://example.com/site/assets/app.js'
  )
  assert.equal(
    siteUrlOf('https://example.com/site/', 'assets/app.js'),
    'https://example.com/site/assets/app.js'
  )
})

test('siteUrlOf 对中文与空格路径做 URL 编码', () => {
  assert.equal(
    siteUrlOf('https://example.com/base', '中文/文件 名.html'),
    'https://example.com/base/%E4%B8%AD%E6%96%87/%E6%96%87%E4%BB%B6%20%E5%90%8D.html'
  )
  assert.equal(
    siteUrlOf('https://example.com/base/', 'my file.js'),
    'https://example.com/base/my%20file.js'
  )
})

test('siteUrlOf 按 WHATWG URL 规则解析绝对路径与上跳路径，不额外拒绝', () => {
  assert.equal(
    siteUrlOf('https://example.com/base/dir', '/root.js'),
    'https://example.com/root.js'
  )
  assert.equal(
    siteUrlOf('https://example.com/base/dir', '../up.js'),
    'https://example.com/base/up.js'
  )
})

test('siteUrlOf 在 base 或 path 无法组成 URL 时回退为 base + path', () => {
  assert.equal(siteUrlOf('not a base', 'a.js'), 'not a base/a.js')
  assert.equal(siteUrlOf('not a base/', 'a.js'), 'not a base/a.js')
  assert.equal(
    siteUrlOf('https://example.com/base/', 'http://[bad'),
    'https://example.com/base/http://[bad'
  )
})

test('parseSiteManifest 解析有效清单，按原顺序去重并保留 signedBytes 同一引用', () => {
  const bytes = manifestBytesOf({
    schemaVersion: SITE_SCHEMA_VERSION,
    files: ['index.html', 'assets/app.js', 'index.html', 'styles/site.css', 'assets/app.js'],
  })
  const parsed = parseSiteManifest(bytes)
  assert.deepEqual(parsed, {
    files: ['index.html', 'assets/app.js', 'styles/site.css'],
    signedBytes: bytes,
  })
  assert.equal(parsed?.signedBytes, bytes)
})

test('parseSiteManifest 忽略未知根字段并接受 JSON 外围空白', () => {
  const bytes = bytesOf(
    ' \n{ "schemaVersion": 1, "files": ["index.html"], "extra": { "ignored": true }, "revision": 9 }\t '
  )
  const parsed = parseSiteManifest(bytes)
  assert.deepEqual(parsed, { files: ['index.html'], signedBytes: bytes })
  assert.equal(parsed?.signedBytes, bytes)
})

test('parseSiteManifest 拒绝非对象、结构版本不符、files 非数组或元素非字符串', () => {
  const cases: Array<[string, unknown]> = [
    ['null', null],
    ['数组根', []],
    ['字符串根', 'manifest'],
    ['缺少 schemaVersion', { files: ['index.html'] }],
    ['schemaVersion 为 0', { schemaVersion: 0, files: ['index.html'] }],
    ['schemaVersion 为 2', { schemaVersion: 2, files: ['index.html'] }],
    ['schemaVersion 为字符串', { schemaVersion: '1', files: ['index.html'] }],
    ['缺少 files', { schemaVersion: 1 }],
    ['files 为字符串', { schemaVersion: 1, files: 'index.html' }],
    ['files 为对象', { schemaVersion: 1, files: {} }],
    ['files 含数字', { schemaVersion: 1, files: ['index.html', 1] }],
    ['files 含 null', { schemaVersion: 1, files: [null] }],
    ['files 含对象', { schemaVersion: 1, files: [{ path: 'index.html' }] }],
    ['files 含数组', { schemaVersion: 1, files: [['index.html']] }],
  ]
  for (const [label, value] of cases) {
    assert.equal(parseSiteManifest(manifestBytesOf(value)), null, label)
  }
})

test('parseSiteManifest 在任一路径非法时整份返回 null', () => {
  for (const path of [
    '',
    '/index.html',
    '../index.html',
    'assets/../index.html',
    'foo..bar',
    'assets\\app.js',
    'https://evil.example/index.html',
    'data:text/html,x',
  ]) {
    assert.equal(
      parseSiteManifest(manifestBytesOf({ schemaVersion: 1, files: ['index.html', path] })),
      null,
      JSON.stringify(path)
    )
  }
})

test('parseSiteManifest 拒绝空文件列表，纯重复列表去重后仍有效', () => {
  assert.equal(parseSiteManifest(manifestBytesOf({ schemaVersion: 1, files: [] })), null)
  const bytes = manifestBytesOf({ schemaVersion: 1, files: ['index.html', 'index.html'] })
  assert.deepEqual(parseSiteManifest(bytes), { files: ['index.html'], signedBytes: bytes })
})

test('parseSiteManifest 对非法 UTF-8、非法 JSON 与尾随内容返回 null', () => {
  assert.equal(parseSiteManifest(new Uint8Array([0xff, 0xfe, 0xfd])), null)
  for (const text of [
    'not-json',
    '{',
    '{"schemaVersion":1,"files":["index.html"]',
    '{"schemaVersion":1,"files":["index.html"]} trailing',
    '{"schemaVersion":1,"files":["index.html"]}{"schemaVersion":1,"files":["a.js"]}',
  ]) {
    assert.equal(parseSiteManifest(bytesOf(text)), null, text)
  }
})

test('fetchSiteManifest 并行读取清单与签名并从 base 目录取址', async () => {
  const manifestUrl = 'https://example.com/site/web_files.json'
  const signatureUrl = manifestUrl + SITE_SIGNATURE_SUFFIX
  const manifestBytes = validManifestBytes()
  const signature = bytesOf('cms-signature')
  const calls: string[] = []
  const read: ManifestReader = async (url) => {
    calls.push(url)
    if (url === manifestUrl) {
      return manifestBytes
    }
    if (url === signatureUrl) {
      return signature
    }
    return null
  }
  const fetched = await fetchSiteManifest('https://example.com/site', read)
  assert.deepEqual(calls, [manifestUrl, signatureUrl])
  assert.deepEqual(fetched.manifest, {
    files: ['index.html', 'assets/app.js'],
    signedBytes: manifestBytes,
  })
  assert.equal(fetched.manifest?.signedBytes, manifestBytes)
  assert.equal(fetched.signature, signature)
  assert.equal(fetched.failure, null)
})

test('fetchSiteManifest 在清单字节缺失时仍返回签名并报 missing', async () => {
  const signature = bytesOf('sig')
  const calls: string[] = []
  const read: ManifestReader = async (url) => {
    calls.push(url)
    return url.endsWith(SITE_SIGNATURE_SUFFIX) ? signature : null
  }
  const fetched = await fetchSiteManifest('https://example.com/site/', read)
  assert.deepEqual(calls, [
    'https://example.com/site/web_files.json',
    'https://example.com/site/web_files.json.sig',
  ])
  assert.deepEqual(fetched, { manifest: null, signature, failure: 'missing' })
  const missing = await fetchSiteManifest('https://example.com/site', async () => null)
  assert.deepEqual(missing, { manifest: null, signature: null, failure: 'missing' })
})

test('fetchSiteManifest 在签名缺失时保留清单并报 missing', async () => {
  const manifestBytes = validManifestBytes()
  const calls: string[] = []
  const read: ManifestReader = async (url) => {
    calls.push(url)
    return url.endsWith(SITE_SIGNATURE_SUFFIX) ? null : manifestBytes
  }
  const fetched = await fetchSiteManifest('https://example.com/site', read)
  assert.deepEqual(calls, [
    'https://example.com/site/web_files.json',
    'https://example.com/site/web_files.json.sig',
  ])
  assert.deepEqual(fetched.manifest, {
    files: ['index.html', 'assets/app.js'],
    signedBytes: manifestBytes,
  })
  assert.equal(fetched.signature, null)
  assert.equal(fetched.failure, 'missing')
})

test('fetchSiteManifest 在清单结构不符时报 structure，优先于签名缺失', async () => {
  const invalid = bytesOf('{"schemaVersion":2,"files":["index.html"]}')
  const signature = bytesOf('sig')
  const withSignature = await fetchSiteManifest('https://example.com/site', async (url) =>
    url.endsWith(SITE_SIGNATURE_SUFFIX) ? signature : invalid
  )
  assert.deepEqual(withSignature, { manifest: null, signature, failure: 'structure' })
  const withoutSignature = await fetchSiteManifest('https://example.com/site', async (url) =>
    url.endsWith(SITE_SIGNATURE_SUFFIX) ? null : invalid
  )
  assert.deepEqual(withoutSignature, { manifest: null, signature: null, failure: 'structure' })
})

test('verifySiteChain 在证书或根证书为空白时返回 none', async () => {
  const cases: Array<[string, string, string]> = [
    ['空证书', '', ROOT_PEM],
    ['空白证书', ' \n\t', ROOT_PEM],
    ['空根证书', PAGES_EEC_PEM, ''],
    ['空白根证书', PAGES_EEC_PEM, ' \t '],
  ]
  for (const [label, certPem, rootCa] of cases) {
    assert.equal(await verifySiteChain(certPem, rootCa), 'none', label)
  }
})

test('verifySiteChain 用公开根证书校验 pages EEC 返回 ok（当前时间处于证书有效期内）', async () => {
  /* 公开根证书与 pages EEC 的有效期覆盖当前运行时间；该断言不使用固定 now。 */
  assert.equal(await verifySiteChain(PAGES_EEC_PEM, ROOT_PEM), 'ok')
})

test('verifySiteChain 对无法解析或链不匹配的证书返回 chain', async () => {
  assert.equal(await verifySiteChain('not a certificate', ROOT_PEM), 'chain')
  assert.equal(await verifySiteChain(PAGES_EEC_PEM, 'not a root certificate'), 'chain')
  assert.equal(await verifySiteChain(PAGES_EEC_PEM, PAGES_EEC_PEM), 'chain')
  assert.equal(await verifySiteChain(ROOT_PEM, PAGES_EEC_PEM), 'chain')
  assert.equal(await verifySiteChain(ROOT_PEM, ROOT_PEM), 'chain')
})

test('verifySiteManifest 在清单或签名缺失时返回 unverified', async () => {
  assert.equal(
    await verifySiteManifest(fetchedOf({ manifest: null, failure: 'structure' }), PAGES_EEC_PEM, ROOT_PEM),
    'unverified'
  )
  assert.equal(
    await verifySiteManifest(fetchedOf({ signature: null, failure: 'missing' }), PAGES_EEC_PEM, ROOT_PEM),
    'unverified'
  )
  assert.equal(
    await verifySiteManifest(fetchedOf({ manifest: null, signature: null, failure: 'missing' }), '', ''),
    'unverified'
  )
})

test('verifySiteManifest 在证书或根证书为空白时返回 unverified', async () => {
  const cases: Array<[string, string]> = [
    ['', ROOT_PEM],
    [' \n\t', ROOT_PEM],
    [PAGES_EEC_PEM, ''],
    [PAGES_EEC_PEM, ' \t '],
  ]
  for (const [certPem, rootCa] of cases) {
    assert.equal(await verifySiteManifest(fetchedOf(), certPem, rootCa), 'unverified')
  }
})

test('verifySiteManifest 对无法解析的证书或根证书返回 failed', async () => {
  assert.equal(await verifySiteManifest(fetchedOf(), 'not a certificate', ROOT_PEM), 'failed')
  assert.equal(await verifySiteManifest(fetchedOf(), PAGES_EEC_PEM, 'not a root certificate'), 'failed')
})

test('verifySiteManifest 对链不匹配或非法 CMS 签名返回 failed', async () => {
  const fetched = fetchedOf({ signature: bytesOf('not a cms signature') })
  assert.equal(await verifySiteManifest(fetched, PAGES_EEC_PEM, PAGES_EEC_PEM), 'failed')
  assert.equal(await verifySiteManifest(fetched, PAGES_EEC_PEM, ROOT_PEM), 'failed')
})

test('verifySiteFile 对未登记在清单中的路径返回 failed 且优先于签名缺失', async () => {
  assert.equal(await verifySiteFile(fileCheckOf({ path: 'other.html' })), 'failed')
  assert.equal(
    await verifySiteFile(
      fileCheckOf({ path: 'other.html', signature: null, certPem: '', rootCa: '' })
    ),
    'failed'
  )
})

test('verifySiteFile 在签名缺失时返回 unverified', async () => {
  assert.equal(await verifySiteFile(fileCheckOf({ signature: null })), 'unverified')
  assert.equal(
    await verifySiteFile(fileCheckOf({ signature: null, certPem: '', rootCa: '' })),
    'unverified'
  )
})

test('verifySiteFile 在证书或根证书为空白时返回 unverified', async () => {
  const cases: Array<[string, string]> = [
    ['', ROOT_PEM],
    [' \n\t', ROOT_PEM],
    [PAGES_EEC_PEM, ''],
    [PAGES_EEC_PEM, ' \t '],
  ]
  for (const [certPem, rootCa] of cases) {
    assert.equal(await verifySiteFile(fileCheckOf({ certPem, rootCa })), 'unverified')
  }
})

test('verifySiteFile 对无法解析的证书或根证书返回 failed', async () => {
  assert.equal(await verifySiteFile(fileCheckOf({ certPem: 'not a certificate' })), 'failed')
  assert.equal(await verifySiteFile(fileCheckOf({ rootCa: 'not a root certificate' })), 'failed')
})

test('verifySiteFile 对链不匹配或非法 CMS 签名返回 failed', async () => {
  assert.equal(await verifySiteFile(fileCheckOf({ rootCa: PAGES_EEC_PEM })), 'failed')
  assert.equal(
    await verifySiteFile(fileCheckOf({ signature: bytesOf('not a cms signature') })),
    'failed'
  )
})
