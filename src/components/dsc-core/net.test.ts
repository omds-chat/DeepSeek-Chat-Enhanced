/**
 * 离线用例：只验证 fetchText 的内容类型判定与体积上限，不发网络请求。
 * 用构造的 Response 冒充来源站点的静态服务，静态服务把 .crt 标成
 * application/x-x509-ca-cert，而证书本身仍是 PEM 文本。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PluginFetchError, fetchText } from './net.js'

/** 与来源站点发布的一份合集 EEC 同形的 PEM 文本 */
const PEM = [
  '-----BEGIN CERTIFICATE-----',
  'MIIBszCCAVmgAwIBAgIUQ2VydE1pbWVUZXN0MDAwMDAwMDAwCgYIKoZIzj0EAwIw',
  'HjEcMBoGA1UEAwwTZHNjLXRlc3Qtcm9vdC1jYS0wMTAeFw0yNjAxMDEwMDAwMDBa',
  '-----END CERTIFICATE-----',
  '',
].join('\n')

const TARGET = 'https://example.com/certs/dsc/dsc-eec.crt'

type Timer = ReturnType<typeof setTimeout>

/** net.ts 用 window.setTimeout 计时，Node 里用同名实现顶上 */
const host = globalThis as unknown as {
  window?: {
    setTimeout: (handler: () => void, ms: number) => Timer
    clearTimeout: (timer: Timer) => void
  }
  fetch: (input: string, init?: unknown) => Promise<Response>
}

host.window = {
  setTimeout: (handler, ms) => setTimeout(handler, ms),
  clearTimeout: (timer) => clearTimeout(timer),
}

/** 换掉全局 fetch，按给定内容类型回一份 200 响应；Response.url 为空，net.ts 会退回请求地址 */
const stubFetch = (contentType: string, body: string): void => {
  host.fetch = async () =>
    new Response(body, { status: 200, headers: { 'content-type': contentType } })
}

/** 取一次错误；正常返回时给出 null */
const failureOf = async (): Promise<unknown> => fetchText(TARGET).then(
  () => null,
  (error: unknown) => error
)

test('同一份 PEM 在 text/* 与证书类 MIME 下都可读', async () => {
  const readable = [
    'text/plain',
    'text/plain; charset=utf-8',
    'application/x-x509-ca-cert',
    'application/pkix-cert',
    'application/x-pem-file',
  ]
  for (const contentType of readable) {
    stubFetch(contentType, PEM)
    const result = await fetchText(TARGET)
    assert.equal(result.text, PEM, contentType)
    assert.equal(result.contentType, contentType)
    assert.equal(result.url, TARGET)
  }
})

test('image/png 与其它非文本类型仍被拒绝', async () => {
  for (const contentType of ['image/png', 'application/zip', 'application/octet-stream']) {
    stubFetch(contentType, PEM)
    const error = await failureOf()
    assert.ok(error instanceof PluginFetchError, contentType)
    assert.equal(error.reason, 'content-type', contentType)
  }
})

test('体积上限不变，内容类型放宽不放大可读体积', async () => {
  stubFetch('application/x-x509-ca-cert', 'A'.repeat(512 * 1024 + 1))
  const error = await failureOf()
  assert.ok(error instanceof PluginFetchError)
  assert.equal(error.reason, 'too-large')
})

test('证书类 MIME 之外仍只走 https 与回环 http', async () => {
  stubFetch('application/x-x509-ca-cert', PEM)
  const error = await fetchText('http://example.com/eec.pem').then(
    () => null,
    (reason: unknown) => reason
  )
  assert.ok(error instanceof PluginFetchError)
  assert.equal(error.reason, 'protocol')
})
