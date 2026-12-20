/**
 * 离线用例：SHA-512 已知摘要、Ed25519 验签、SPKI 公钥读取与 base64 辅助函数。
 * 测试密钥仅在内存中临时生成；RFC 8032 向量属于公开测试材料。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as ed from '@noble/ed25519'
import {
  base64ToBytes,
  bytesToBase64,
  readPublicKey,
  sha512,
  verifyDetachedSignature,
  verifyEd25519,
} from './ed25519.js'

const encoder = new TextEncoder()

const hexOf = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')

const SHA512_EMPTY =
  'cf83e1357eefb8bdf1542850d66d8007d620e4050b5715dc83f4a921d36ce9ce47d0d13c5d85f2b0ff8318d2877eec2f63b931bd47417a81a538327af927da3e'
const SHA512_ABC =
  'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f'

/** 与 ed25519.ts 相同的 Ed25519 SubjectPublicKeyInfo 前缀 */
const SPKI_PREFIX = new Uint8Array([
  0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
])

const spkiDerOf = (publicKey: Uint8Array): Uint8Array => {
  const der = new Uint8Array(SPKI_PREFIX.length + publicKey.length)
  der.set(SPKI_PREFIX)
  der.set(publicKey, SPKI_PREFIX.length)
  return der
}

const publicKeyPemOf = (publicKey: Uint8Array): string => {
  const base64 = Buffer.from(spkiDerOf(publicKey)).toString('base64')
  const lines: string[] = []
  for (let offset = 0; offset < base64.length; offset += 64) {
    lines.push(base64.slice(offset, offset + 64))
  }
  return `-----BEGIN PUBLIC KEY-----\n${lines.join('\n')}\n-----END PUBLIC KEY-----\n`
}

const makeFixture = async () => {
  const secretKey = ed.utils.randomSecretKey()
  const publicKey = await ed.getPublicKeyAsync(secretKey)
  const message = encoder.encode('test message')
  const signature = await ed.signAsync(message, secretKey)
  return { publicKey, message, signature }
}

test('sha512 对空串与 abc 返回标准摘要并接入 noble 异步哈希路径', async () => {
  assert.equal(ed.hashes.sha512Async, sha512)
  const empty = await sha512(encoder.encode(''))
  assert.equal(empty.length, 64)
  assert.equal(hexOf(empty), SHA512_EMPTY)
  const abc = await sha512(encoder.encode('abc'))
  assert.equal(abc.length, 64)
  assert.equal(hexOf(abc), SHA512_ABC)
  assert.notEqual(hexOf(abc), hexOf(empty))
})

test('verifyEd25519 接受 RFC 8032 TEST 1-3 的公开签名向量', async () => {
  const vectors: Array<{ publicKey: string; message: string; signature: string }> = [
    {
      publicKey: 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
      message: '',
      signature:
        'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
    },
    {
      publicKey: '3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c',
      message: '72',
      signature:
        '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00',
    },
    {
      publicKey: 'fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025',
      message: 'af82',
      signature:
        '6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a',
    },
  ]
  for (const vector of vectors) {
    const publicKey = ed.etc.hexToBytes(vector.publicKey)
    const message = ed.etc.hexToBytes(vector.message)
    const signature = ed.etc.hexToBytes(vector.signature)
    assert.equal(await verifyEd25519(signature, message, publicKey), true, vector.publicKey)
    const pem = publicKeyPemOf(publicKey)
    assert.equal(await verifyDetachedSignature(message, signature, pem), true, vector.publicKey)
  }
})

test('verifyEd25519 对内存临时密钥签名的 test message 返回 true', async () => {
  const { publicKey, message, signature } = await makeFixture()
  assert.equal(publicKey.length, 32)
  assert.equal(signature.length, 64)
  assert.equal(await verifyEd25519(signature, message, publicKey), true)
})

test('verifyEd25519 对改动消息、签名或公钥返回 false', async () => {
  const { publicKey, message, signature } = await makeFixture()
  assert.equal(await verifyEd25519(signature, message, publicKey), true)
  const changedMessage = Uint8Array.from(message)
  changedMessage[0] ^= 0x01
  assert.equal(await verifyEd25519(signature, changedMessage, publicKey), false)
  const extendedMessage = new Uint8Array(message.length + 1)
  extendedMessage.set(message)
  assert.equal(await verifyEd25519(signature, extendedMessage, publicKey), false)
  const changedR = Uint8Array.from(signature)
  changedR[0] ^= 0x01
  assert.equal(await verifyEd25519(changedR, message, publicKey), false)
  const changedS = Uint8Array.from(signature)
  changedS[63] ^= 0x01
  assert.equal(await verifyEd25519(changedS, message, publicKey), false)
  const changedPublicKey = Uint8Array.from(publicKey)
  changedPublicKey[0] ^= 0x01
  assert.equal(await verifyEd25519(signature, message, changedPublicKey), false)
  const other = await makeFixture()
  assert.equal(await verifyEd25519(signature, message, other.publicKey), false)
})

test('verifyEd25519 对签名长度不为 64 或公钥长度不为 32 的输入返回 false', async () => {
  const { publicKey, message, signature } = await makeFixture()
  const extendedSignature = new Uint8Array(signature.length + 1)
  extendedSignature.set(signature)
  const signatures = [new Uint8Array(0), signature.slice(0, 63), extendedSignature]
  for (const candidate of signatures) {
    assert.equal(
      await verifyEd25519(candidate, message, publicKey),
      false,
      'signature length ' + candidate.length
    )
  }
  const extendedPublicKey = new Uint8Array(publicKey.length + 1)
  extendedPublicKey.set(publicKey)
  const publicKeys = [new Uint8Array(0), publicKey.slice(0, 31), extendedPublicKey]
  for (const candidate of publicKeys) {
    assert.equal(
      await verifyEd25519(signature, message, candidate),
      false,
      'public key length ' + candidate.length
    )
  }
})

test('verifyEd25519 对非规范 S、随机 64 字节与非法公钥返回 false 且不抛异常', async () => {
  const { publicKey, message, signature } = await makeFixture()
  /* Ed25519 子群阶 L 的小端编码；S 必须满足 0 <= S < L，S = L 即非规范签名 */
  const groupOrder = ed.etc.hexToBytes(
    'edd3f55c1a631258d69cf7a2def9de1400000000000000000000000000000010'
  )
  const nonCanonicalS = Uint8Array.from(signature)
  nonCanonicalS.set(groupOrder, 32)
  assert.equal(await verifyEd25519(nonCanonicalS, message, publicKey), false)
  const oversizedS = Uint8Array.from(signature)
  oversizedS.fill(0xff, 32)
  assert.equal(await verifyEd25519(oversizedS, message, publicKey), false)
  for (let trial = 0; trial < 4; trial += 1) {
    const randomSignature = ed.etc.randomBytes(64)
    assert.equal(await verifyEd25519(randomSignature, message, publicKey), false)
  }
  assert.equal(await verifyEd25519(new Uint8Array(64), message, publicKey), false)
  const invalidPublicKey = new Uint8Array(32).fill(0xff)
  assert.equal(await verifyEd25519(signature, message, invalidPublicKey), false)
})

test('readPublicKey 从临时密钥与 RFC 8032 公钥的 SPKI PEM 读出 32 字节', async () => {
  const { publicKey } = await makeFixture()
  const parsed = readPublicKey(publicKeyPemOf(publicKey))
  assert.ok(parsed)
  assert.equal(parsed.length, 32)
  assert.deepEqual(Array.from(parsed), Array.from(publicKey))
  const rfcPublicKey = ed.etc.hexToBytes(
    'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a'
  )
  const rfcParsed = readPublicKey(publicKeyPemOf(rfcPublicKey))
  assert.ok(rfcParsed)
  assert.deepEqual(Array.from(rfcParsed), Array.from(rfcPublicKey))
  const base64 = Buffer.from(spkiDerOf(publicKey)).toString('base64')
  const spacedBody =
    base64.slice(0, 16) +
    ' \t' +
    base64.slice(16, 32) +
    '\r\n' +
    base64.slice(32, 48) +
    '\n  ' +
    base64.slice(48)
  const spacedPem =
    '-----BEGIN PUBLIC KEY-----\r\n ' + spacedBody + '\r\n-----END PUBLIC KEY-----\r\n'
  const spaced = readPublicKey(spacedPem)
  assert.ok(spaced)
  assert.deepEqual(Array.from(spaced), Array.from(publicKey))
})

test('readPublicKey 对非 PEM、截断、错误标签、错 OID、长度错与非法 Base64 返回 null', async () => {
  const { publicKey } = await makeFixture()
  const pem = publicKeyPemOf(publicKey)
  const der = spkiDerOf(publicKey)
  const encodePem = (bytes: Uint8Array): string =>
    '-----BEGIN PUBLIC KEY-----\n' +
    Buffer.from(bytes).toString('base64') +
    '\n-----END PUBLIC KEY-----\n'
  const wrongOid = Uint8Array.from(der)
  wrongOid[8] = 0x6e
  const wrongTag = Uint8Array.from(der)
  wrongTag[0] = 0x31
  const longKey = new Uint8Array(33)
  longKey.set(publicKey)
  longKey[32] = 1
  const cases: Array<[string, string]> = [
    ['空串', ''],
    ['普通文本', 'not a pem'],
    ['裸 DER base64', Buffer.from(der).toString('base64')],
    ['缺少开头标记', pem.replace('-----BEGIN PUBLIC KEY-----', '')],
    ['缺少结尾标记', pem.replace('-----END PUBLIC KEY-----', '')],
    ['截断到一半', pem.slice(0, Math.floor(pem.length / 2))],
    ['错误标签 CERTIFICATE', pem.replaceAll('PUBLIC KEY', 'CERTIFICATE')],
    ['错误标签 PRIVATE KEY', pem.replaceAll('PUBLIC KEY', 'PRIVATE KEY')],
    ['错误 OID X25519', encodePem(wrongOid)],
    ['错误 DER 标签', encodePem(wrongTag)],
    ['公钥少一字节', encodePem(spkiDerOf(publicKey.slice(0, 31)))],
    ['公钥多一字节', encodePem(spkiDerOf(longKey))],
    ['仅裸公钥 DER', encodePem(publicKey)],
    ['空 body', '-----BEGIN PUBLIC KEY-----\n-----END PUBLIC KEY-----\n'],
    ['非法 Base64', '-----BEGIN PUBLIC KEY-----\n***\n-----END PUBLIC KEY-----\n'],
    ['非法 Base64 字符', '-----BEGIN PUBLIC KEY-----\nnot base64!\n-----END PUBLIC KEY-----\n'],
  ]
  for (const [name, value] of cases) {
    assert.equal(readPublicKey(value), null, name)
  }
})

test('bytesToBase64 与 base64ToBytes 对空数组、ASCII 与全部字节值往返一致', () => {
  assert.equal(bytesToBase64(new Uint8Array(0)), '')
  const emptyDecoded = base64ToBytes('')
  assert.ok(emptyDecoded)
  assert.equal(emptyDecoded.length, 0)
  const text = encoder.encode('hello')
  assert.equal(bytesToBase64(text), 'aGVsbG8=')
  const decodedText = base64ToBytes('aGVsbG8=')
  assert.ok(decodedText)
  assert.deepEqual(Array.from(decodedText), Array.from(text))
  const allBytes = Uint8Array.from({ length: 256 }, (_, index) => index)
  const encoded = bytesToBase64(allBytes)
  assert.equal(encoded, Buffer.from(allBytes).toString('base64'))
  const decoded = base64ToBytes(encoded)
  assert.ok(decoded)
  assert.deepEqual(Array.from(decoded), Array.from(allBytes))
  for (let length = 0; length <= 8; length += 1) {
    const bytes = allBytes.subarray(0, length)
    const roundTrip = base64ToBytes(bytesToBase64(bytes))
    assert.ok(roundTrip)
    assert.deepEqual(Array.from(roundTrip), Array.from(bytes))
  }
})

test('base64ToBytes 对非法 Base64 文本返回 null', () => {
  for (const value of ['***', 'not base64!', '%%%%', 'AA=A', '====', 'a']) {
    assert.equal(base64ToBytes(value), null, value)
  }
})

test('verifyDetachedSignature 对正确签名返回 true，对错消息、错签名、错公钥与无效 PEM 返回 false', async () => {
  const { publicKey, message, signature } = await makeFixture()
  const pem = publicKeyPemOf(publicKey)
  assert.equal(await verifyDetachedSignature(message, signature, pem), true)
  const changedMessage = Uint8Array.from(message)
  changedMessage[0] ^= 0x01
  assert.equal(await verifyDetachedSignature(changedMessage, signature, pem), false)
  const changedSignature = Uint8Array.from(signature)
  changedSignature[0] ^= 0x01
  assert.equal(await verifyDetachedSignature(message, changedSignature, pem), false)
  assert.equal(await verifyDetachedSignature(message, signature.slice(0, 63), pem), false)
  const other = await makeFixture()
  assert.equal(
    await verifyDetachedSignature(message, signature, publicKeyPemOf(other.publicKey)),
    false
  )
  const invalidPems = [
    '',
    'not a pem',
    pem.replace('-----END PUBLIC KEY-----', ''),
    pem.replaceAll('PUBLIC KEY', 'CERTIFICATE'),
    '-----BEGIN PUBLIC KEY-----\n***\n-----END PUBLIC KEY-----\n',
  ]
  for (const invalidPem of invalidPems) {
    assert.equal(await verifyDetachedSignature(message, signature, invalidPem), false)
  }
})
