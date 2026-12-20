/**
 * 离线用例：PEM 文本提取 DER 与 DER 字节比较。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { derEquals, pemToDer } from './pem.js'

const ROOT_CERT_PEM = readFileSync(
  new URL('../../../../../certs/ds-chat/ds-chat-root-ca.crt', import.meta.url),
  'utf8'
)
const SAMPLE_DER = Uint8Array.from({ length: 130 }, (_, index) => (index * 37 + 11) % 256)

const wrappedLines = (text: string, width: number): string => {
  const lines: string[] = []
  for (let offset = 0; offset < text.length; offset += width) {
    lines.push(text.slice(offset, offset + width))
  }
  return lines.join('\n')
}

const pemOf = (label: string, bytes: Uint8Array): string => {
  const base64 = Buffer.from(bytes).toString('base64')
  return (
    '-----BEGIN ' + label + '-----\n' + wrappedLines(base64, 64) + '\n-----END ' + label + '-----\n'
  )
}

test('pemToDer 从 CERTIFICATE 与任意 label 的 PEM 提取同一 DER', () => {
  /* 公开根证书夹具用于覆盖真实 PEM 换行；改标签后的同一 DER 仍可读回。 */
  const rootDer = pemToDer(ROOT_CERT_PEM, 'CERTIFICATE')
  assert.ok(rootDer)
  assert.equal(rootDer.length > 0, true)
  const relabeledRoot = pemToDer(pemOf('CUSTOM ROOT LABEL', rootDer), 'CUSTOM ROOT LABEL')
  assert.ok(relabeledRoot)
  assert.equal(derEquals(rootDer, relabeledRoot), true)
  const certificateDer = pemToDer(pemOf('CERTIFICATE', SAMPLE_DER), 'CERTIFICATE')
  assert.ok(certificateDer)
  assert.equal(certificateDer.length, SAMPLE_DER.length)
  assert.deepEqual(Array.from(certificateDer), Array.from(SAMPLE_DER))
  for (const label of ['PUBLIC KEY', 'X509 CRL', 'CUSTOM LABEL']) {
    const extracted = pemToDer(pemOf(label, SAMPLE_DER), label)
    assert.ok(extracted, label)
    assert.equal(derEquals(extracted, certificateDer), true, label)
  }
})

test('pemToDer 接受 Base64 空白、换行与无换行单行 body', () => {
  const base64 = Buffer.from(SAMPLE_DER).toString('base64')
  const spacedBody =
    base64.slice(0, 12) +
    ' \t\r\n ' +
    base64.slice(12, 27) +
    '\n' +
    base64.slice(27, 55) +
    '   ' +
    base64.slice(55)
  const spacedPem =
    '-----BEGIN CERTIFICATE-----\r\n' + spacedBody + '\r\n-----END CERTIFICATE-----\r\n'
  const parsed = pemToDer(spacedPem, 'CERTIFICATE')
  assert.ok(parsed)
  assert.deepEqual(Array.from(parsed), Array.from(SAMPLE_DER))
  const inlinePem = '-----BEGIN CERTIFICATE-----' + base64 + '-----END CERTIFICATE-----'
  const inline = pemToDer(inlinePem, 'CERTIFICATE')
  assert.ok(inline)
  assert.equal(derEquals(inline, SAMPLE_DER), true)
})

test('pemToDer 对无头尾、错误标签、错尾与非法 Base64 返回 null', () => {
  const body = Buffer.from(SAMPLE_DER).toString('base64')
  const valid = pemOf('CERTIFICATE', SAMPLE_DER)
  const cases: Array<[string, string, string]> = [
    ['空串', '', 'CERTIFICATE'],
    ['普通文本', 'not a pem', 'CERTIFICATE'],
    ['无头尾', body, 'CERTIFICATE'],
    ['只有头标记', '-----BEGIN CERTIFICATE-----\n' + body + '\n', 'CERTIFICATE'],
    ['只有尾标记', body + '\n-----END CERTIFICATE-----\n', 'CERTIFICATE'],
    ['标签不匹配', valid, 'PUBLIC KEY'],
    ['错误头标签', valid.replaceAll('CERTIFICATE', 'PUBLIC KEY'), 'CERTIFICATE'],
    [
      '错误尾标签',
      valid.replace('-----END CERTIFICATE-----', '-----END X509 CRL-----'),
      'CERTIFICATE',
    ],
    [
      '尾部截断',
      valid.replace('-----END CERTIFICATE-----', '-----END CERTIFICATE--'),
      'CERTIFICATE',
    ],
    [
      '错误头大小写',
      valid.replace('-----BEGIN CERTIFICATE-----', '-----BEGIN certificate-----'),
      'CERTIFICATE',
    ],
    ['非法 Base64', '-----BEGIN CERTIFICATE-----\n***\n-----END CERTIFICATE-----\n', 'CERTIFICATE'],
    [
      '非法 Base64 字符',
      '-----BEGIN CERTIFICATE-----\nnot base64!\n-----END CERTIFICATE-----\n',
      'CERTIFICATE',
    ],
  ]
  for (const [name, pem, label] of cases) {
    assert.equal(pemToDer(pem, label), null, name)
  }
})

test('pemToDer 对空 body 与仅空白 body 返回空字节数组而非 null', () => {
  /* atob 对空串成功，源码只检查 Base64 解码；空 body 得到零字节，DER 解析由调用方负责。 */
  const cases = [
    '-----BEGIN CERTIFICATE----------END CERTIFICATE-----',
    '-----BEGIN CERTIFICATE-----\n-----END CERTIFICATE-----\n',
    '-----BEGIN CERTIFICATE-----\r\n \t \r\n-----END CERTIFICATE-----\r\n',
  ]
  for (const pem of cases) {
    const parsed = pemToDer(pem, 'CERTIFICATE')
    assert.ok(parsed !== null)
    assert.equal(parsed.length, 0)
    assert.equal(derEquals(parsed, new Uint8Array(0)), true)
  }
})

test('pemToDer 不锚定整段文本：BEGIN 前与 END 后的垃圾仍可解析', () => {
  const valid = pemOf('CERTIFICATE', SAMPLE_DER)
  const parsed = pemToDer('leading garbage\n' + valid + 'trailing garbage\n', 'CERTIFICATE')
  assert.ok(parsed)
  assert.deepEqual(Array.from(parsed), Array.from(SAMPLE_DER))
  const withOtherBlock = '-----BEGIN OTHER-----\nAQID\n-----END OTHER-----\n' + valid
  const second = pemToDer(withOtherBlock, 'CERTIFICATE')
  assert.ok(second)
  assert.deepEqual(Array.from(second), Array.from(SAMPLE_DER))
})

test('derEquals 比较等长相同、等长不同、长度不同与空数组', () => {
  const base = Uint8Array.from([0, 1, 2, 127, 128, 255])
  assert.equal(derEquals(base, base), true)
  assert.equal(derEquals(base, Uint8Array.from([0, 1, 2, 127, 128, 255])), true)
  assert.equal(derEquals(new Uint8Array(0), new Uint8Array(0)), true)
  const changedFirst = Uint8Array.from(base)
  changedFirst[0] = 1
  assert.equal(derEquals(base, changedFirst), false)
  const changedMiddle = Uint8Array.from(base)
  changedMiddle[3] ^= 0x01
  assert.equal(derEquals(base, changedMiddle), false)
  const changedLast = Uint8Array.from(base)
  changedLast[changedLast.length - 1] = 0
  assert.equal(derEquals(base, changedLast), false)
  assert.equal(derEquals(base, base.slice(0, base.length - 1)), false)
  assert.equal(derEquals(base.slice(0, base.length - 1), base), false)
  assert.equal(derEquals(new Uint8Array(0), base), false)
  assert.equal(derEquals(base, new Uint8Array(0)), false)
  assert.equal(derEquals(new Uint8Array(0), Uint8Array.of(0)), false)
  assert.equal(derEquals(Uint8Array.of(0), new Uint8Array(0)), false)
  const padded = new Uint8Array(base.length + 2)
  padded[0] = 9
  padded.set(base, 1)
  padded[padded.length - 1] = 9
  const view = padded.subarray(1, 1 + base.length)
  assert.equal(derEquals(base, view), true)
  assert.equal(derEquals(view, base), true)
  view[2] ^= 0x01
  assert.equal(derEquals(base, view), false)
})
