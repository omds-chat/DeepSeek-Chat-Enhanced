/**
 * 离线用例：URL 白名单只按协议与回环主机判定，策略开关只放宽供应端点的 http 限制。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isHttpsOrLocalUrl, isWebUrl, type HttpEndpointPolicy } from './url.js'

test('isWebUrl 只接受可解析的 http 与 https 绝对地址', () => {
  for (const value of [
    'https://example.com',
    'http://example.com/path',
    'http://localhost:5173',
    'HTTP://EXAMPLE.COM',
    'HtTp://127.0.0.1:8080',
    'https://user:pass@example.com:8443/path?a=1#frag',
    'http://[::1]:3000',
  ]) {
    assert.equal(isWebUrl(value), true, value)
  }
  for (const value of [
    'ftp://example.com/file',
    'file:///tmp/file',
    'ws://example.com',
    'wss://example.com',
    'data:text/plain,hello',
    '/relative/path',
    './relative',
    '//example.com/path',
    '',
    '   ',
    'not-a-url',
    'http://',
    'http://[::1',
  ]) {
    assert.equal(isWebUrl(value), false, JSON.stringify(value))
  }
  for (const value of [undefined, null, 0, 1, {}, []]) {
    assert.equal(isWebUrl(value as unknown as string), false, JSON.stringify(value))
  }
})

test('isHttpsOrLocalUrl 接受任意 https 与回环 http，按 URL 解析结果归一化主机', () => {
  for (const value of [
    'https://example.com',
    'https://127.0.0.1',
    'https://user:pass@example.com:8443/path?a=1#frag',
    'HTTPS://EXAMPLE.COM',
    'http://localhost',
    'http://LOCALHOST:5173/path',
    'http://127.0.0.1:8080/path',
    'http://[::1]:3000/path',
    'http://user:pass@localhost:8080/path',
  ]) {
    assert.equal(isHttpsOrLocalUrl(value), true, value)
  }
  for (const value of [
    'http://example.com',
    'http://192.168.1.8',
    'http://10.0.0.5:8080',
    'http://172.16.0.1',
    'http://localhost.example.com',
    'ftp://localhost/file',
    'file:///tmp/file',
    'ws://localhost',
    '/relative/path',
    '',
    'not-a-url',
    'http://',
    'http://[::1',
  ]) {
    assert.equal(isHttpsOrLocalUrl(value), false, JSON.stringify(value))
  }
  for (const value of [undefined, null, 0, {}, []]) {
    assert.equal(isHttpsOrLocalUrl(value as unknown as string), false, JSON.stringify(value))
  }
})

test('allowLanHttp 仅放宽 http，放行非回环主机且不影响 https 与非法地址', () => {
  const policies: (HttpEndpointPolicy | undefined)[] = [
    undefined,
    {},
    { allowLanHttp: false },
    { allowLanHttp: true },
  ]
  const expected: Record<string, boolean[]> = {
    'http://192.168.1.8:8080': [false, false, false, true],
    'http://10.0.0.5': [false, false, false, true],
    'http://172.16.0.1': [false, false, false, true],
    'http://example.com': [false, false, false, true],
    'http://user:pass@example.com': [false, false, false, true],
    'http://LOCALHOST:5173': [true, true, true, true],
    'https://example.com': [true, true, true, true],
    'ftp://example.com': [false, false, false, false],
    'not-a-url': [false, false, false, false],
  }
  for (const [value, outcomes] of Object.entries(expected)) {
    policies.forEach((policy, index) => {
      assert.equal(isHttpsOrLocalUrl(value, policy), outcomes[index], `${value} policy ${index}`)
    })
  }
})
