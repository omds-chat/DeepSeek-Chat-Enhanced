/**
 * 离线用例：三层哈希清单的结构解析、结构校验、文件哈希比对与 revision 记忆。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  MANIFEST_SCHEMA_VERSION,
  createRevisionMemory,
  hashMatches,
  isManifestStructureValid,
  layerUrlOf,
  manifestLayerKey,
  parseManifest,
  sha512Hex,
  type Manifest,
} from './manifest.js'

const HASH = 'a'.repeat(128)
const EMPTY_SHA512 = 'cf83e1357eefb8bdf1542850d66d8007d620e4050b5715dc83f4a921d36ce9ce47d0d13c5d85f2b0ff8318d2877eec2f63b931bd47417a81a538327af927da3e'
const ABC_SHA512 = 'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f'

const bytesOf = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>

const manifestOf = (overrides: Partial<Manifest> = {}): Manifest => ({
  schemaVersion: MANIFEST_SCHEMA_VERSION,
  revision: 1,
  files: [{ path: 'meta.json', sha512: HASH }],
  signedBytes: new Uint8Array(),
  ...overrides,
})

test('解析合法清单并保留原始签名字节', () => {
  const bytes = bytesOf(JSON.stringify({ schemaVersion: 1, revision: 2, files: [{ path: 'meta.json', sha512: HASH }] }))
  const parsed = parseManifest(bytes)
  assert.deepEqual(parsed, {
    schemaVersion: 1,
    revision: 2,
    files: [{ path: 'meta.json', sha512: HASH }],
    signedBytes: bytes,
  })
  assert.equal(parsed?.signedBytes, bytes)
})

test('缺少数字字段按 0 收敛，结构校验再判断版本与 revision', () => {
  const parsed = parseManifest(bytesOf(JSON.stringify({ files: [] })))
  assert.deepEqual(parsed?.schemaVersion, 0)
  assert.deepEqual(parsed?.revision, 0)
  assert.deepEqual(parsed?.files, [])
})

test('非法 JSON、非对象或非法文件条目返回 null', () => {
  assert.equal(parseManifest(bytesOf('not-json')), null)
  for (const value of [
    null,
    [],
    { files: 'not-an-array' },
    { files: [null] },
    { files: [{ path: '', sha512: HASH }] },
    { files: [{ path: '/abs.json', sha512: HASH }] },
    { files: [{ path: '../up.json', sha512: HASH }] },
    { files: [{ path: 'a\\b.json', sha512: HASH }] },
    { files: [{ path: 'https://evil.example/a.json', sha512: HASH }] },
    { files: [{ path: 'meta.json', sha512: 'A'.repeat(128) }] },
    { files: [{ path: 'meta.json', sha512: 'a'.repeat(127) }] },
    { files: [{ path: 'meta.json', sha512: 123 }] },
  ]) {
    assert.equal(parseManifest(bytesOf(JSON.stringify(value))), null, JSON.stringify(value))
  }
})

test('结构校验要求版本匹配、正整数 revision 与合法非空文件列表', () => {
  assert.equal(isManifestStructureValid(manifestOf()), true)
  assert.equal(isManifestStructureValid(manifestOf({ schemaVersion: 2 })), false)
  assert.equal(isManifestStructureValid(manifestOf({ revision: 0 })), false)
  assert.equal(isManifestStructureValid(manifestOf({ revision: -1 })), false)
  assert.equal(isManifestStructureValid(manifestOf({ revision: 1.5 })), false)
  assert.equal(isManifestStructureValid(manifestOf({ files: [] })), false)
  assert.equal(isManifestStructureValid(manifestOf({ files: [{ path: '../x', sha512: HASH }] })), false)
  assert.equal(isManifestStructureValid(manifestOf({ files: [{ path: 'x', sha512: 'not-a-hash' }] })), false)
})

test('层地址拼接与记忆键按目录处理，缺尾斜杠时补齐', () => {
  assert.equal(layerUrlOf('https://example.com/base', ''), 'https://example.com/base/')
  assert.equal(layerUrlOf('https://example.com/base', 'plugins/acme'), 'https://example.com/base/plugins/acme/')
  assert.equal(layerUrlOf('https://example.com/base/', 'plugins/acme/'), 'https://example.com/base/plugins/acme/')
  assert.equal(manifestLayerKey('https://example.com/base', 'plugins/acme'), layerUrlOf('https://example.com/base', 'plugins/acme'))
})

test('SHA-512 哈希与清单哈希比对识别缺失、匹配与不匹配', async () => {
  assert.equal(await sha512Hex(new Uint8Array()), EMPTY_SHA512)
  assert.equal(await sha512Hex(bytesOf('abc')), ABC_SHA512)
  const manifest = manifestOf({ files: [{ path: 'abc.txt', sha512: ABC_SHA512 }] })
  assert.equal(await hashMatches(manifest, 'abc.txt', bytesOf('abc')), true)
  assert.equal(await hashMatches(manifest, 'abc.txt', bytesOf('abd')), false)
  assert.equal(await hashMatches(manifest, 'missing.txt', bytesOf('abc')), false)
})

test('revision 记忆记录最大值，低版本只标记回退不覆盖', () => {
  const memory = createRevisionMemory()
  assert.equal(memory.seen('l1'), null)
  assert.deepEqual(memory.check('l1', 2), { regressed: false, seen: null })
  assert.deepEqual(memory.record('l1', 2), { regressed: false, seen: null })
  assert.equal(memory.seen('l1'), 2)
  assert.deepEqual(memory.check('l1', 1), { regressed: true, seen: 2 })
  assert.deepEqual(memory.record('l1', 1), { regressed: true, seen: 2 })
  assert.equal(memory.seen('l1'), 2)
  assert.deepEqual(memory.record('l1', 3), { regressed: false, seen: 2 })
  assert.equal(memory.seen('l1'), 3)
})

test('revision 记忆写回后端、可清空，并过滤后端中的非法条目', () => {
  let stored: Record<string, number> = {}
  const backend = {
    read: () => stored,
    write: (value: Record<string, number>) => {
      stored = value
    },
  }
  const memory = createRevisionMemory(backend)
  memory.record('layer', 5)
  assert.deepEqual(stored, { layer: 5 })
  assert.equal(createRevisionMemory(backend).seen('layer'), 5)
  memory.clear()
  assert.deepEqual(stored, {})
  const filtered = createRevisionMemory({
    read: () => ({ good: 3, zero: 0, negative: -2, fraction: 1.5, text: 'x' }) as unknown as Record<string, number>,
    write: () => undefined,
  })
  assert.equal(filtered.seen('good'), 3)
  assert.equal(filtered.seen('zero'), null)
  assert.equal(filtered.seen('negative'), null)
  assert.equal(filtered.seen('fraction'), null)
  assert.equal(filtered.seen('text'), null)
})
