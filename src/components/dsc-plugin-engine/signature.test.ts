/**
 * 离线用例：签名材料存在性、文本编解码、来源结论矩阵与内嵌根证书读取。
 * 只覆盖不依赖网络或密码学验签的纯逻辑，输入均为内存构造。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  decodeSignature,
  embeddedRootCa,
  encodeSignature,
  hasSignatureMaterial,
  sourceVerdictOf,
  type ChainState,
  type SignatureMaterial,
  type SourceVerdictResult,
} from './signature.js'

type Bytes = Uint8Array<ArrayBuffer>

const bytes = (...values: number[]): Bytes => Uint8Array.from(values) as Bytes

const materialOf = (overrides: Partial<SignatureMaterial> = {}): SignatureMaterial => ({
  eec: '',
  sig: null,
  authorPub: '',
  authorSig: null,
  ...overrides,
})

const allByteValues = (): Bytes => Uint8Array.from({ length: 256 }, (_, index) => index) as Bytes

test('hasSignatureMaterial 要求 CMS 或作者签名的两项材料同时完整', () => {
  const sig = bytes(1)
  const authorSig = bytes(2)
  assert.equal(hasSignatureMaterial(materialOf({ eec: 'cert', sig })), true)
  assert.equal(hasSignatureMaterial(materialOf({ authorPub: 'pub', authorSig })), true)
  assert.equal(
    hasSignatureMaterial(materialOf({ eec: 'cert', sig, authorPub: 'pub', authorSig })),
    true
  )
  assert.equal(hasSignatureMaterial(materialOf()), false)
  assert.equal(hasSignatureMaterial(materialOf({ eec: '', sig, authorPub: '', authorSig })), false)
  assert.equal(hasSignatureMaterial(materialOf({ eec: 'cert', sig: null })), false)
  assert.equal(hasSignatureMaterial(materialOf({ authorPub: 'pub', authorSig: null })), false)
  assert.equal(
    hasSignatureMaterial(materialOf({ eec: 'cert', sig: null, authorPub: '', authorSig })),
    false
  )
  assert.equal(
    hasSignatureMaterial(materialOf({ eec: '', sig, authorPub: 'pub', authorSig: null })),
    false
  )
  assert.equal(
    hasSignatureMaterial(materialOf({ eec: 'cert', sig: null, authorPub: 'pub', authorSig: null })),
    false
  )
  assert.equal(hasSignatureMaterial(materialOf({ eec: ' ', sig })), true)
})

test('hasSignatureMaterial 把非 null 的零长度签名数组视为已提供', () => {
  const empty = new Uint8Array(0)
  assert.equal(hasSignatureMaterial(materialOf({ eec: 'cert', sig: empty })), true)
  assert.equal(hasSignatureMaterial(materialOf({ authorPub: 'pub', authorSig: empty })), true)
  assert.equal(
    hasSignatureMaterial(materialOf({ eec: 'cert', sig: empty, authorPub: 'pub', authorSig: empty })),
    true
  )
  assert.equal(
    hasSignatureMaterial(materialOf({ eec: '', sig: empty, authorPub: '', authorSig: empty })),
    false
  )
})

test('encodeSignature 仅写入非空字符串与非 null 字节，空材料得到 {}', () => {
  assert.deepEqual(encodeSignature(materialOf()), {})
  assert.deepEqual(encodeSignature(materialOf({ eec: 'cert' })), { eec: 'cert' })
  assert.deepEqual(encodeSignature(materialOf({ authorPub: 'pub' })), { authorPub: 'pub' })
  assert.deepEqual(
    encodeSignature(materialOf({ eec: 'cert', sig: null, authorPub: 'pub', authorSig: null })),
    { eec: 'cert', authorPub: 'pub' }
  )
  assert.deepEqual(encodeSignature(materialOf({ sig: bytes(1) })), { sig: 'AQ==' })
  assert.deepEqual(encodeSignature(materialOf({ authorSig: bytes(2) })), { authorSig: 'Ag==' })
})

test('encodeSignature 按字节编码 base64，且不修改输入', () => {
  const sig = bytes(0, 255, 1, 128)
  const authorSig = allByteValues()
  const material = materialOf({ eec: 'cert-pem', sig, authorPub: 'pub-pem', authorSig })
  const snapshot = structuredClone(material)
  const encoded = encodeSignature(material)
  assert.deepEqual(encoded, {
    eec: 'cert-pem',
    sig: 'AP8BgA==',
    authorPub: 'pub-pem',
    authorSig: Buffer.from(authorSig).toString('base64'),
  })
  assert.deepEqual(material, snapshot)
  assert.equal(material.sig, sig)
  assert.equal(material.authorSig, authorSig)
})

test('encodeSignature 把非 null 的空数组保留为空串字段', () => {
  const material = materialOf({
    eec: 'cert',
    sig: new Uint8Array(0),
    authorPub: 'pub',
    authorSig: new Uint8Array(0),
  })
  assert.deepEqual(encodeSignature(material), {
    eec: 'cert',
    sig: '',
    authorPub: 'pub',
    authorSig: '',
  })
})

test('decodeSignature 对缺失与 undefined 字段回填空串或 null', () => {
  assert.deepEqual(decodeSignature({}), materialOf())
  assert.deepEqual(decodeSignature({ eec: 'only-cert' }), materialOf({ eec: 'only-cert' }))
  assert.deepEqual(decodeSignature({ authorPub: 'only-pub' }), materialOf({ authorPub: 'only-pub' }))
  assert.deepEqual(
    decodeSignature({ eec: undefined, sig: undefined, authorPub: undefined, authorSig: undefined }),
    materialOf()
  )
  assert.deepEqual(decodeSignature({ eec: '', authorPub: '' }), materialOf())
})

test('decodeSignature 还原合法 base64 字节，非法字段独立落为 null', () => {
  const authorSig = allByteValues()
  assert.deepEqual(
    decodeSignature({ sig: 'AP8BgA==', authorSig: Buffer.from(authorSig).toString('base64') }),
    materialOf({ sig: bytes(0, 255, 1, 128), authorSig })
  )
  assert.deepEqual(
    decodeSignature({ eec: 'cert', sig: '%%%', authorPub: 'pub', authorSig: 'A' }),
    materialOf({ eec: 'cert', authorPub: 'pub' })
  )
  const oneInvalid = decodeSignature({ sig: '5Lit', authorSig: '***' })
  assert.deepEqual(oneInvalid.sig, bytes(0xe4, 0xb8, 0xad))
  assert.equal(oneInvalid.authorSig, null)
})

test('encodeSignature 与 decodeSignature 往返保留多字节、空数组与全部缺失', () => {
  const original = materialOf({
    eec: 'cert-pem\n第二行',
    sig: allByteValues(),
    authorPub: 'pub-pem\n第二行',
    authorSig: bytes(0xe4, 0xb8, 0xad, 0xf0, 0x9f, 0x98, 0x80),
  })
  assert.deepEqual(decodeSignature(encodeSignature(original)), original)
  const emptyArrays = materialOf({
    eec: 'cert',
    sig: new Uint8Array(0),
    authorPub: 'pub',
    authorSig: new Uint8Array(0),
  })
  const encodedEmpty = encodeSignature(emptyArrays)
  assert.deepEqual(encodedEmpty, { eec: 'cert', sig: '', authorPub: 'pub', authorSig: '' })
  const decodedEmpty = decodeSignature(encodedEmpty)
  assert.deepEqual(decodedEmpty, emptyArrays)
  assert.ok(decodedEmpty.sig instanceof Uint8Array)
  assert.ok(decodedEmpty.authorSig instanceof Uint8Array)
  assert.deepEqual(decodeSignature(encodeSignature(materialOf())), materialOf())
})

const chains: ChainState[] = ['ok', 'chain', 'revoked', 'none']
const cmsResults: Array<boolean | null> = [true, false, null]

test('sourceVerdictOf 在 hasSource 为 false 时忽略链与 CMS，返回 unknown/null', () => {
  for (const chain of chains) {
    for (const cms of cmsResults) {
      assert.deepEqual(
        sourceVerdictOf({ hasSource: false, chain, cms }),
        { verdict: 'unknown', reason: null },
        'chain=' + chain + ' cms=' + String(cms)
      )
    }
  }
})

test('sourceVerdictOf 在 hasSource 为 true 时覆盖链、CMS 与原因矩阵', () => {
  const cases: Array<[ChainState, boolean | null, SourceVerdictResult]> = [
    ['chain', true, { verdict: 'failed', reason: 'chain' }],
    ['chain', false, { verdict: 'failed', reason: 'chain' }],
    ['chain', null, { verdict: 'failed', reason: 'chain' }],
    ['revoked', true, { verdict: 'failed', reason: 'revoked' }],
    ['revoked', false, { verdict: 'failed', reason: 'revoked' }],
    ['revoked', null, { verdict: 'failed', reason: 'revoked' }],
    ['ok', true, { verdict: 'confirmed', reason: null }],
    ['ok', false, { verdict: 'failed', reason: 'other' }],
    ['ok', null, { verdict: 'unknown', reason: null }],
    ['none', true, { verdict: 'unknown', reason: null }],
    ['none', false, { verdict: 'failed', reason: 'other' }],
    ['none', null, { verdict: 'unknown', reason: null }],
  ]
  assert.equal(cases.length, chains.length * cmsResults.length)
  for (const [chain, cms, expected] of cases) {
    assert.deepEqual(
      sourceVerdictOf({ hasSource: true, chain, cms }),
      expected,
      'chain=' + chain + ' cms=' + String(cms)
    )
  }
})

test('embeddedRootCa 读取全局注入值，缺失、空串与非字符串时返回空串并恢复全局', () => {
  const host = globalThis as unknown as Record<string, unknown>
  const key = '__ROOT_CA_PEM__'
  const original = Object.getOwnPropertyDescriptor(globalThis, key)
  try {
    Reflect.deleteProperty(globalThis, key)
    assert.equal(embeddedRootCa(), '')
    host[key] = ''
    assert.equal(embeddedRootCa(), '')
    const synthetic = 'synthetic-root-pem-for-offline-test\nsecond-line'
    host[key] = synthetic
    assert.equal(embeddedRootCa(), synthetic)
    host[key] = null
    assert.equal(embeddedRootCa(), '')
  } finally {
    if (original === undefined) {
      Reflect.deleteProperty(globalThis, key)
    } else {
      Object.defineProperty(globalThis, key, original)
    }
  }
  assert.deepEqual(Object.getOwnPropertyDescriptor(globalThis, key), original)
})
