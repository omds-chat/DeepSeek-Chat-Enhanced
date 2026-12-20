/**
 * 离线真实夹具用例：公开单分支快照的 CMS 分离签名、整站清单与逐文件验签。
 * 仅只读公开证书、签名与站点产物，不依赖私钥、网络或证书生成。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ContentInfo, SignedData, type Certificate } from 'pkijs'
import { verifyDetachedCms } from './cms.js'
import { parseCertificate } from './x509.js'
import {
  SITE_MANIFEST_FILE,
  SITE_SIGNATURE_SUFFIX,
  parseSiteManifest,
  verifySiteFile,
  verifySiteManifest,
  type SiteManifest,
  type SiteManifestFetch,
} from './site.js'

const CERTS_URL = new URL('../../../../../certs/', import.meta.url)
/* 夹具取自公开发布的 alpha.1 站点快照并随仓库提交，使全新检出的测试可离线复现。 */
const SNAPSHOT_URL = new URL('../../../../../test-fixtures/site-snapshot/', import.meta.url)

const readBytes = (url: URL): Uint8Array<ArrayBuffer> => new Uint8Array(readFileSync(url))
const bytesOf = (text: string): Uint8Array<ArrayBuffer> =>
  new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>
const readCertificatePem = (path: string): string => readFileSync(new URL(path, CERTS_URL), 'utf8')

const ROOT_PEM = readCertificatePem('ds-chat/ds-chat-root-ca.crt')
const PAGES_EEC_PEM = readCertificatePem('ds-chat-pages/ds-chat-pages-eec.crt')
const SNAPSHOT_PAGES_EEC_PEM = readFileSync(
  new URL('certs/ds-chat-pages/ds-chat-pages-eec.crt', SNAPSHOT_URL),
  'utf8'
)
const INNER_EEC_PEM = readCertificatePem('dsc-inner-plugin/dsc-inner-plugin-eec.crt')
const AWESOME_EEC_PEM = readCertificatePem('awesome-dsc-plugin/awesome-dsc-plugin-eec.crt')

const certificateOf = (pem: string): Certificate => {
  const certificate = parseCertificate(pem)
  assert.ok(certificate)
  return certificate
}

const ROOT = certificateOf(ROOT_PEM)
const PAGES_EEC = certificateOf(PAGES_EEC_PEM)
const SNAPSHOT_PAGES_EEC = certificateOf(SNAPSHOT_PAGES_EEC_PEM)
const INNER_EEC = certificateOf(INNER_EEC_PEM)
const AWESOME_EEC = certificateOf(AWESOME_EEC_PEM)

const INDEX_PATH = 'index.html'
const REAL_FILE_PATH = 'static/js/async/4959.594012e5.js'
const FAVICON_PATH = 'favicon.ico'
const INDEX_BYTES = readBytes(new URL(INDEX_PATH, SNAPSHOT_URL))
const INDEX_SIGNATURE = readBytes(new URL(INDEX_PATH + SITE_SIGNATURE_SUFFIX, SNAPSHOT_URL))
const MANIFEST_BYTES = readBytes(new URL(SITE_MANIFEST_FILE, SNAPSHOT_URL))
const MANIFEST_SIGNATURE = readBytes(
  new URL(SITE_MANIFEST_FILE + SITE_SIGNATURE_SUFFIX, SNAPSHOT_URL)
)
const REAL_FILE_BYTES = readBytes(new URL(REAL_FILE_PATH, SNAPSHOT_URL))
const REAL_FILE_SIGNATURE = readBytes(new URL(REAL_FILE_PATH + SITE_SIGNATURE_SUFFIX, SNAPSHOT_URL))
const FAVICON_BYTES = readBytes(new URL(FAVICON_PATH, SNAPSHOT_URL))

const changedByte = (bytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> => {
  const copy = bytes.slice()
  copy[copy.length - 1] ^= 1
  return copy
}

const snapshotManifest = (): SiteManifest => {
  const manifest = parseSiteManifest(MANIFEST_BYTES)
  assert.ok(manifest)
  return manifest
}

const snapshotFetch = (): SiteManifestFetch => ({
  manifest: snapshotManifest(),
  signature: MANIFEST_SIGNATURE,
  failure: null,
})

test('verifyDetachedCms 对公开快照 index.html 的真实签名返回 true', async () => {
  assert.equal(await verifyDetachedCms(INDEX_SIGNATURE, INDEX_BYTES, PAGES_EEC, ROOT), true)
  assert.equal(
    await verifyDetachedCms(INDEX_SIGNATURE, INDEX_BYTES, SNAPSHOT_PAGES_EEC, ROOT),
    true
  )
})

test('verifyDetachedCms 对同一内容改一个字节返回 false', async () => {
  const changed = changedByte(INDEX_BYTES)
  assert.notDeepEqual(changed, INDEX_BYTES)
  assert.equal(await verifyDetachedCms(INDEX_SIGNATURE, changed, PAGES_EEC, ROOT), false)
})

test('verifyDetachedCms 对错签名文件、任意字节与无效 DER 返回 false', async () => {
  const arbitraryBytes: Uint8Array<ArrayBuffer> = Uint8Array.from(
    { length: 128 },
    (_, index) => (index * 73 + 41) % 256
  )
  const invalidDer = bytesOf('not a cms signature')
  const cases: Array<[string, Uint8Array<ArrayBuffer>]> = [
    ['另一份真实签名', MANIFEST_SIGNATURE],
    ['任意字节', arbitraryBytes],
    ['无效 DER 文本', invalidDer],
    ['篡改一个字节的真实签名', changedByte(INDEX_SIGNATURE)],
  ]
  for (const [label, signature] of cases) {
    assert.equal(await verifyDetachedCms(signature, INDEX_BYTES, PAGES_EEC, ROOT), false, label)
  }
})

test('verifyDetachedCms 在签名者不是实际签发密钥时返回 false', async () => {
  assert.equal(await verifyDetachedCms(INDEX_SIGNATURE, INDEX_BYTES, INNER_EEC, ROOT), false)
  assert.equal(await verifyDetachedCms(INDEX_SIGNATURE, INDEX_BYTES, AWESOME_EEC, ROOT), false)
  assert.equal(await verifyDetachedCms(INDEX_SIGNATURE, INDEX_BYTES, ROOT, ROOT), false)
})

test('verifyDetachedCms 在信任根不是签发根时返回 false', async () => {
  assert.equal(await verifyDetachedCms(INDEX_SIGNATURE, INDEX_BYTES, PAGES_EEC, PAGES_EEC), false)
  assert.equal(await verifyDetachedCms(INDEX_SIGNATURE, INDEX_BYTES, PAGES_EEC, INNER_EEC), false)
  assert.equal(await verifyDetachedCms(INDEX_SIGNATURE, INDEX_BYTES, PAGES_EEC, AWESOME_EEC), false)
})

test('verifyDetachedCms 对空签名、短签名与空内容返回 false 且不抛异常', async () => {
  const cases: Array<[string, Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>]> = [
    ['空签名', new Uint8Array(0), INDEX_BYTES],
    ['短签名', INDEX_SIGNATURE.slice(0, 8), INDEX_BYTES],
    ['空内容', INDEX_SIGNATURE, new Uint8Array(0)],
    ['空签名与空内容', new Uint8Array(0), new Uint8Array(0)],
  ]
  for (const [label, signature, content] of cases) {
    assert.equal(await verifyDetachedCms(signature, content, PAGES_EEC, ROOT), false, label)
  }
})

test('公开快照 CMS 签名是裸 DER SignedData 且不内嵌证书', () => {
  assert.equal(INDEX_SIGNATURE[0], 0x30)
  const cms = ContentInfo.fromBER(INDEX_SIGNATURE)
  assert.equal(cms.contentType, ContentInfo.SIGNED_DATA)
  const signedData = new SignedData({ schema: cms.content })
  assert.equal(signedData.certificates, undefined)
})

test('parseSiteManifest 解析公开快照 web_files.json 并保留签名原始字节', () => {
  const manifest = snapshotManifest()
  assert.equal(manifest.signedBytes, MANIFEST_BYTES)
  assert.equal(manifest.files.length, 94)
  assert.equal(new Set(manifest.files).size, manifest.files.length)
  assert.equal(manifest.files[0], INDEX_PATH)
  assert.equal(manifest.files.at(-1), 'static/js/main.d5b4b492.js')
  assert.equal(manifest.files.includes(REAL_FILE_PATH), true)
})

test('verifySiteManifest 对公开快照的真实清单与签名返回 verified', async () => {
  const fetched = snapshotFetch()
  assert.equal(await verifySiteManifest(fetched, PAGES_EEC_PEM, ROOT_PEM), 'verified')
  assert.equal(await verifySiteManifest(fetched, SNAPSHOT_PAGES_EEC_PEM, ROOT_PEM), 'verified')
})

test('verifySiteManifest 对篡改的清单字节或签名返回 failed', async () => {
  const originalText = new TextDecoder().decode(MANIFEST_BYTES)
  const tamperedText = originalText.replace('"index.html"', '"index.htmx"')
  assert.notEqual(tamperedText, originalText)
  const tamperedManifest = parseSiteManifest(bytesOf(tamperedText))
  assert.ok(tamperedManifest)
  assert.equal(tamperedManifest.files[0], 'index.htmx')
  assert.equal(
    await verifySiteManifest(
      { manifest: tamperedManifest, signature: MANIFEST_SIGNATURE, failure: null },
      PAGES_EEC_PEM,
      ROOT_PEM
    ),
    'failed'
  )
  const tamperedSignature = changedByte(MANIFEST_SIGNATURE)
  assert.equal(
    await verifySiteManifest(
      { ...snapshotFetch(), signature: tamperedSignature },
      PAGES_EEC_PEM,
      ROOT_PEM
    ),
    'failed'
  )
})

test('verifySiteFile 对清单登记的嵌套真实文件与对应签名返回 verified', async () => {
  const manifest = snapshotManifest()
  assert.equal(manifest.files.includes(REAL_FILE_PATH), true)
  assert.equal(
    await verifySiteFile({
      path: REAL_FILE_PATH,
      bytes: REAL_FILE_BYTES,
      signature: REAL_FILE_SIGNATURE,
      manifest,
      certPem: PAGES_EEC_PEM,
      rootCa: ROOT_PEM,
    }),
    'verified'
  )
})

test('verifySiteFile 对真实文件改一个字节或错签名返回 failed', async () => {
  const manifest = snapshotManifest()
  const changed = changedByte(REAL_FILE_BYTES)
  assert.notDeepEqual(changed, REAL_FILE_BYTES)
  assert.equal(
    await verifySiteFile({
      path: REAL_FILE_PATH,
      bytes: changed,
      signature: REAL_FILE_SIGNATURE,
      manifest,
      certPem: PAGES_EEC_PEM,
      rootCa: ROOT_PEM,
    }),
    'failed'
  )
  assert.equal(
    await verifySiteFile({
      path: REAL_FILE_PATH,
      bytes: REAL_FILE_BYTES,
      signature: INDEX_SIGNATURE,
      manifest,
      certPem: PAGES_EEC_PEM,
      rootCa: ROOT_PEM,
    }),
    'failed'
  )
})

test('verifySiteFile 对快照存在但清单未登记的 favicon.ico 返回 failed', async () => {
  const manifest = snapshotManifest()
  assert.equal(manifest.files.includes(FAVICON_PATH), false)
  assert.equal(
    await verifySiteFile({
      path: FAVICON_PATH,
      bytes: FAVICON_BYTES,
      signature: null,
      manifest,
      certPem: PAGES_EEC_PEM,
      rootCa: ROOT_PEM,
    }),
    'failed'
  )
  assert.equal(
    await verifySiteFile({
      path: FAVICON_PATH,
      bytes: FAVICON_BYTES,
      signature: INDEX_SIGNATURE,
      manifest,
      certPem: PAGES_EEC_PEM,
      rootCa: ROOT_PEM,
    }),
    'failed'
  )
})

test('verifySiteFile 对登记文件缺失签名返回 unverified', async () => {
  assert.equal(
    await verifySiteFile({
      path: REAL_FILE_PATH,
      bytes: REAL_FILE_BYTES,
      signature: null,
      manifest: snapshotManifest(),
      certPem: PAGES_EEC_PEM,
      rootCa: ROOT_PEM,
    }),
    'unverified'
  )
})
