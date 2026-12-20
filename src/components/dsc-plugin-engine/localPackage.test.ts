/**
 * 离线用例：本地插件包的 UTF-8 解码、tar/zip/tgz 解包、meta 校验与安装前预检。
 * 归档、签名材料全部由内存字节构造，不依赖浏览器与网络。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as ed from '@noble/ed25519'
import { gzipSync, zipSync } from 'fflate'
import {
  decodePluginCode,
  inspectPackageFiles,
  type PackageFiles,
  readLocalPackage,
  readPackageMeta,
  readTarEntries,
} from './localPackage.js'
import { MAX_PLUGIN_CODE_BYTES } from './types.js'

type Bytes = Uint8Array<ArrayBuffer>

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const bytesOf = (text: string): Bytes => encoder.encode(text) as Bytes
const decoded = (bytes: Uint8Array | undefined): string => decoder.decode(bytes ?? new Uint8Array(0))
const metaBytes = (overrides: Record<string, unknown> = {}): Bytes =>
  bytesOf(JSON.stringify({ name: 'Example Plugin', version: '1.2.3', author: 'omds-chat', ...overrides }))
const pluginBytes = (text = 'export default { activate() {} }'): Bytes => bytesOf(text)

const entriesOf = (entries: Record<string, Uint8Array>): PackageFiles => {
  const files: PackageFiles = new Map()
  for (const [path, data] of Object.entries(entries)) {
    files.set(path, data)
  }
  return files
}

const baseFiles = (overrides: Record<string, Uint8Array> = {}): PackageFiles =>
  entriesOf({ 'meta.json': metaBytes(), 'plugin.js': pluginBytes(), ...overrides })

const zipOf = (entries: Record<string, Uint8Array>): Bytes =>
  zipSync(Object.fromEntries(Object.entries(entries).map(([path, data]) => [path, data]))) as Bytes

const tarHeader = (name: string, size: number, type: number, prefix = ''): Bytes => {
  const header = new Uint8Array(512) as Bytes
  const setText = (offset: number, length: number, text: string): void => {
    const encoded = bytesOf(text)
    assert.ok(encoded.length <= length)
    header.set(encoded, offset)
  }
  setText(0, 100, name)
  setText(100, 8, '000644 ')
  setText(108, 8, '000000 ')
  setText(116, 8, '000000 ')
  setText(124, 12, size.toString(8).padStart(11, '0') + ' ')
  setText(136, 12, '00000000000 ')
  header[148] = 0x20
  assert.ok(type === 0 || type === 0x35 || type === 0x78)
  header[156] = type
  setText(257, 6, 'ustar\x00')
  setText(263, 2, '00')
  setText(345, 155, prefix)
  let checksum = 0
  for (const byte of header) {
    checksum += byte
  }
  setText(148, 8, checksum.toString(8).padStart(6, '0') + '\x00 ')
  return header
}

const tarOf = (entries: Array<{ name: string; prefix?: string; data?: Uint8Array; type?: number }>): Bytes => {
  const blocks: Bytes[] = []
  for (const entry of entries) {
    const data = entry.data ?? new Uint8Array(0)
    blocks.push(tarHeader(entry.name, data.length, entry.type ?? 0, entry.prefix ?? ''))
    blocks.push(data as Bytes)
    const padding = (512 - (data.length % 512)) % 512
    if (padding > 0) {
      blocks.push(new Uint8Array(padding) as Bytes)
    }
  }
  blocks.push(new Uint8Array(1024) as Bytes)
  const total = blocks.reduce((sum, block) => sum + block.length, 0)
  const result = new Uint8Array(total) as Bytes
  let offset = 0
  for (const block of blocks) {
    result.set(block, offset)
    offset += block.length
  }
  return result
}

const tgzOf = (entries: Array<{ name: string; prefix?: string; data?: Uint8Array; type?: number }>): Bytes =>
  gzipSync(tarOf(entries)) as Bytes

const publicKeyPemOf = (publicKey: Uint8Array): string => {
  const der = new Uint8Array([
    0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
    ...publicKey,
  ]) as Bytes
  const body = Buffer.from(der).toString('base64').match(/.{1,64}/g)?.join('\n') ?? ''
  return `-----BEGIN PUBLIC KEY-----\n${body}\n-----END PUBLIC KEY-----\n`
}

const signatureFixture = async (message: Uint8Array, valid: boolean): Promise<Bytes> => {
  const secret = ed.utils.randomSecretKey()
  const publicKey = await ed.getPublicKeyAsync(secret)
  const signature = await ed.signAsync(message, secret)
  if (!valid) {
    signature[0] ^= 0x01
  }
  const pem = bytesOf(publicKeyPemOf(publicKey))
  const parts = new Uint8Array(pem.length + signature.length) as Bytes
  parts.set(pem, 0)
  parts.set(signature, pem.length)
  return parts
}

const splitMaterial = (bytes: Uint8Array): { pem: Bytes; signature: Bytes } => {
  const marker = bytesOf('-----END PUBLIC KEY-----\n')
  let cut = 0
  for (let index = 0; index + marker.length <= bytes.length; index += 1) {
    let matched = true
    for (let part = 0; part < marker.length; part += 1) {
      if (bytes[index + part] !== marker[part]) {
        matched = false
        break
      }
    }
    if (matched) {
      cut = index + marker.length
      break
    }
  }
  assert.ok(cut > 0)
  return { pem: bytes.slice(0, cut) as Bytes, signature: bytes.slice(cut) as Bytes }
}

const expectInspectionOk = async (files: PackageFiles) => {
  const result = await inspectPackageFiles(files)
  assert.equal(result.ok, true)
  if (!result.ok) {
    assert.fail('expected inspection to pass')
  }
  return result.inspection
}

test('decodePluginCode 原样还原合法 UTF-8，拒绝非法字节与非规范编码', () => {
  assert.equal(decodePluginCode(bytesOf('')), '')
  assert.equal(decodePluginCode(bytesOf('ASCII')), 'ASCII')
  assert.equal(decodePluginCode(bytesOf('中文插件 😀')), '中文插件 😀')
  assert.equal(decodePluginCode(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]) as Bytes), '\ufeffa')
  assert.equal(decodePluginCode(new Uint8Array([0xff]) as Bytes), null)
  assert.equal(decodePluginCode(new Uint8Array([0xc3, 0x28]) as Bytes), null)
  assert.equal(decodePluginCode(new Uint8Array([0xed, 0xa0, 0x80]) as Bytes), null)
  assert.equal(decodePluginCode(new Uint8Array([0xf4, 0x90, 0x80, 0x80]) as Bytes), null)
})

test('readTarEntries 读取普通文件、目录、空块与前缀，跳过非常规条目', () => {
  const raw = tarOf([
    { name: 'plain.txt', data: bytesOf('plain') },
    { name: 'nested/', type: 0x35 },
    { name: 'empty.txt' },
    { name: 'prefix.txt', prefix: 'package', data: bytesOf('prefaced') },
    { name: 'pax.txt', type: 0x78, data: bytesOf('ignored') },
    { name: 'after.txt', data: bytesOf('after') },
  ])
  const entries = readTarEntries(raw)
  assert.ok(entries)
  assert.deepEqual([...entries.keys()], ['plain.txt', 'empty.txt', 'package/prefix.txt', 'after.txt'])
  assert.equal(decoded(entries.get('plain.txt')), 'plain')
  assert.equal(entries.get('empty.txt')?.length, 0)
  assert.equal(decoded(entries.get('package/prefix.txt')), 'prefaced')
  assert.equal(decoded(entries.get('after.txt')), 'after')
  assert.equal(entries.has('nested/'), false)
  assert.equal(entries.has('pax.txt'), false)
  assert.deepEqual(readTarEntries(new Uint8Array(0) as Bytes), new Map())
})

test('readTarEntries 对非法大小与截断数据返回 null', () => {
  const invalidSize = tarOf([{ name: 'a.txt', data: bytesOf('x') }])
  invalidSize[124] = 0x39
  assert.equal(readTarEntries(invalidSize), null)
  const truncated = tarOf([{ name: 'long.txt', data: bytesOf('0123456789') }]).slice(0, 512 + 4)
  assert.equal(readTarEntries(truncated as Bytes), null)
  const shortHeader = tarOf([{ name: 'a.txt', data: bytesOf('x') }]).slice(0, 511)
  assert.deepEqual(readTarEntries(shortHeader as Bytes), new Map())
})

test('readLocalPackage 解 zip 时只取根目录文件，忽略子目录、重名后写覆盖与路径穿越条目', () => {
  const archiveEntries = {
    'meta.json': metaBytes(),
    'plugin.js': pluginBytes(),
    'notes/secret.txt': bytesOf('ignored'),
    'nested/': new Uint8Array(0),
    '../escape.txt': bytesOf('ignored'),
  }
  const read = readLocalPackage('plugin.ZIP', zipOf(archiveEntries))
  assert.equal(read.ok, true)
  if (!read.ok) {
    assert.fail('expected zip to unpack')
  }
  assert.deepEqual([...read.files.keys()], ['meta.json', 'plugin.js'])
  assert.equal(decoded(read.files.get('plugin.js')), 'export default { activate() {} }')
  const duplicateEntries: Array<[string, Uint8Array]> = [
    ['meta.json', metaBytes()],
    ['plugin.js', bytesOf('second')],
    ['plugin.js', bytesOf('first')],
  ]
  const duplicate = readLocalPackage('duplicate.zip', zipSync(Object.fromEntries(duplicateEntries)) as Bytes)
  assert.equal(duplicate.ok, true)
  if (duplicate.ok) {
    assert.equal(decoded(duplicate.files.get('plugin.js')), 'first')
  }
  assert.deepEqual(readLocalPackage('broken.zip', bytesOf('not a zip')), { ok: false, reason: 'corrupt-package', detail: 'zip' })
})

test('readLocalPackage 解 tgz 时只取 package/dist 根文件并忽略其它层级', () => {
  const tgz = tgzOf([
    { name: 'package.json', data: bytesOf('{}') },
    { name: 'plugin.js', prefix: 'package/dist', data: pluginBytes() },
    { name: 'meta.json', prefix: 'package/dist', data: metaBytes() },
    { name: 'nested/', prefix: 'package/dist', type: 0x35 },
    { name: 'inner.txt', prefix: 'package/dist/nested', data: bytesOf('ignored') },
    { name: 'root.txt', data: bytesOf('ignored') },
    { name: '../escape.js', prefix: 'package/dist', data: bytesOf('ignored') },
  ])
  const read = readLocalPackage('plugin.TGZ', tgz)
  assert.equal(read.ok, true)
  if (!read.ok) {
    assert.fail('expected tgz to unpack')
  }
  assert.deepEqual([...read.files.keys()], ['plugin.js', 'meta.json'])
  assert.deepEqual(JSON.parse(decoded(read.files.get('meta.json'))), JSON.parse(decoded(metaBytes())))
  assert.deepEqual(readLocalPackage('broken.tgz', bytesOf('not gzip')), { ok: false, reason: 'corrupt-package', detail: 'tgz' })
})

test('readLocalPackage 拒绝未知扩展名', () => {
  assert.deepEqual(readLocalPackage('plugin.rar', bytesOf('x')), { ok: false, reason: 'unsupported-package', detail: 'plugin.rar' })
  assert.deepEqual(readLocalPackage('plugin.zip.txt', bytesOf('x')), { ok: false, reason: 'unsupported-package', detail: 'plugin.zip.txt' })
})

test('readPackageMeta 解析合法字段、双语文本、能力白名单输入与版本范围', () => {
  const result = readPackageMeta(JSON.stringify({
    name: '  Example Plugin  ',
    version: ' 1.2.3 ',
    author: ' omds-chat ',
    license: ' Apache-2.0 ',
    description: { 'zh-CN': '中文说明', 'en-US': 'English' },
    capabilities: [' sessions:read ', 'events:on', 'sessions:read'],
    dependencies: { dsc: ' ^1.0.0 ' },
  }))
  assert.equal(result.ok, true)
  if (!result.ok) {
    assert.fail('expected valid meta')
  }
  assert.deepEqual(result.meta, {
    name: 'Example Plugin',
    version: '1.2.3',
    author: 'omds-chat',
    license: 'Apache-2.0',
    description: { 'zh-CN': '中文说明', 'en-US': 'English' },
    capabilities: ['sessions:read', 'events:on'],
    engines: '^1.0.0',
  })
  const stringDescription = readPackageMeta(JSON.stringify({
    name: 'example', version: '1.0.0', author: 'omds', description: '统一文案',
  }))
  assert.deepEqual(stringDescription.ok && stringDescription.meta.description, {
    'zh-CN': '统一文案',
    'en-US': '统一文案',
  })
  const fallbackDescription = readPackageMeta(JSON.stringify({
    name: 'example', version: '1.0.0', author: 'omds', description: { 'en-US': 'only en' },
  }))
  assert.deepEqual(fallbackDescription.ok && fallbackDescription.meta.description, {
    'zh-CN': 'only en',
    'en-US': 'only en',
  })
  const missingFields = readPackageMeta(JSON.stringify({ name: 'example', version: '1.0.0', author: 'omds' }))
  assert.deepEqual(missingFields.ok && missingFields.meta, {
    name: 'example',
    version: '1.0.0',
    author: 'omds',
    license: '',
    description: { 'zh-CN': '', 'en-US': '' },
    capabilities: null,
  })
})

test('readPackageMeta 拒绝非法 JSON、必填字段、版本与组合依赖范围', () => {
  const cases = [
    { text: 'not json', detail: 'meta.json is not a JSON object' },
    { text: '[]', detail: 'meta.json is not a JSON object' },
    { text: '{}', detail: 'meta.json requires non-empty name, version and author' },
    { text: JSON.stringify({ name: 'example', version: '1.0', author: 'omds' }), detail: 'meta.json version must be three numbers' },
    { text: JSON.stringify({ name: 'example', version: '1.0.0-beta', author: 'omds' }), detail: 'meta.json version must be three numbers' },
    { text: JSON.stringify({ name: 'example', version: '1.0.0', author: 'omds', dependencies: { dsc: '^1.0.0 || ^2.0.0' } }), detail: 'meta.json dependencies.dsc must be a single range expression, e.g. ^1.0.0' },
  ]
  for (const { text, detail } of cases) {
    assert.deepEqual(readPackageMeta(text), { ok: false, detail })
  }
  const invalidCapabilities = [null, 'sessions:read', [1], [''], [null]]
  for (const capabilities of invalidCapabilities) {
    const result = readPackageMeta(JSON.stringify({ name: 'example', version: '1.0.0', author: 'omds', capabilities }))
    assert.equal(result.ok && result.meta.capabilities, null)
  }
})

test('inspectPackageFiles 先拒绝缺 meta、缺 plugin 与超过 2 MB 的代码', async () => {
  assert.deepEqual(await inspectPackageFiles(entriesOf({ 'plugin.js': pluginBytes() })), {
    ok: false, reason: 'missing-meta',
  })
  assert.deepEqual(await inspectPackageFiles(entriesOf({ 'meta.json': metaBytes() })), {
    ok: false, reason: 'missing-plugin',
  })
  const oversized = new Uint8Array(MAX_PLUGIN_CODE_BYTES + 1)
  assert.deepEqual(await inspectPackageFiles(baseFiles({ 'plugin.js': oversized })), { ok: false, reason: 'package-too-large', detail: String(MAX_PLUGIN_CODE_BYTES + 1) })
  const exactLimit = new Uint8Array(MAX_PLUGIN_CODE_BYTES)
  const limitInspection = await inspectPackageFiles(baseFiles({ 'plugin.js': exactLimit }))
  assert.equal(limitInspection.ok, true)
})

test('inspectPackageFiles 映射非法 meta、非法代码与清单字段缺口', async () => {
  assert.deepEqual(await inspectPackageFiles(baseFiles({ 'meta.json': new Uint8Array([0xff]) as Bytes })), {
    ok: false, reason: 'invalid-meta', detail: 'meta.json is not valid UTF-8',
  })
  assert.deepEqual(await inspectPackageFiles(baseFiles({ 'meta.json': bytesOf('not json') })), {
    ok: false, reason: 'invalid-meta', detail: 'meta.json is not a JSON object',
  })
  assert.deepEqual(await inspectPackageFiles(baseFiles({ 'plugin.js': new Uint8Array([0xff]) as Bytes })), {
    ok: false, reason: 'corrupt-package', detail: 'plugin.js is not valid UTF-8',
  })
  const noCapabilities = await expectInspectionOk(baseFiles({ 'meta.json': metaBytes({ capabilities: undefined }) }))
  assert.equal(noCapabilities.manifest, null)
  assert.equal(noCapabilities.manifestProblem, null)
  const badName = await expectInspectionOk(baseFiles({ 'meta.json': metaBytes({ name: '@scope/!!!', capabilities: ['sessions:read'] }) }))
  assert.equal(badName.manifest, null)
  assert.match(badName.manifestProblem ?? '', /converges to an empty id/)
  const valid = await expectInspectionOk(baseFiles({ 'meta.json': metaBytes({ capabilities: ['sessions:read'], dependencies: { dsc: '^1.0.0' } }) }))
  assert.deepEqual(valid.manifest, {
    id: 'example-plugin',
    name: 'Example Plugin',
    version: '1.2.3',
    capabilities: ['sessions:read'],
    engines: '^1.0.0',
  })
  assert.equal(valid.manifestProblem, null)
  assert.equal(valid.incompleteSignature, false)
  assert.equal(valid.signatureFailed, false)
  assert.equal(valid.authorPub, undefined)
  assert.equal(valid.authorSig, undefined)
})

test('inspectPackageFiles 对签名材料缺失、齐全且通过、齐全但失败分别映射状态', async () => {
  const code = pluginBytes()
  const validMaterial = splitMaterial(await signatureFixture(code, true))
  const complete = await expectInspectionOk(baseFiles({ 'plugin.js.author.sig': validMaterial.signature, 'author_pub.pem': validMaterial.pem }))
  assert.equal(complete.incompleteSignature, false)
  assert.equal(complete.signatureFailed, false)
  assert.equal(complete.authorPub, decoded(validMaterial.pem))
  assert.equal(complete.authorSig, validMaterial.signature)
  const onlySig = await expectInspectionOk(baseFiles({ 'plugin.js.author.sig': validMaterial.signature }))
  assert.equal(onlySig.incompleteSignature, true)
  assert.equal(onlySig.signatureFailed, false)
  assert.equal(onlySig.authorPub, undefined)
  assert.equal(onlySig.authorSig, undefined)
  const onlyPub = await expectInspectionOk(baseFiles({ 'author_pub.pem': validMaterial.pem }))
  assert.equal(onlyPub.incompleteSignature, true)
  assert.equal(onlyPub.signatureFailed, false)
  const blankPub = await expectInspectionOk(baseFiles({ 'plugin.js.author.sig': validMaterial.signature, 'author_pub.pem': bytesOf('  ') }))
  assert.equal(blankPub.incompleteSignature, true)
  assert.equal(blankPub.authorPub, undefined)
  const failedMaterial = splitMaterial(await signatureFixture(code, false))
  const failedInspection = await expectInspectionOk(baseFiles({ 'plugin.js.author.sig': failedMaterial.signature, 'author_pub.pem': failedMaterial.pem }))
  assert.equal(failedInspection.incompleteSignature, false)
  assert.equal(failedInspection.signatureFailed, true)
  assert.equal(failedInspection.authorSig, failedMaterial.signature)
  const invalidPem = await expectInspectionOk(baseFiles({ 'plugin.js.author.sig': validMaterial.signature, 'author_pub.pem': bytesOf('not a pem') }))
  assert.equal(invalidPem.authorPub, 'not a pem')
  assert.equal(invalidPem.signatureFailed, true)
})

test('同一批文件重复预检得到一致结论，签名状态不改变通过判定', async () => {
  const material = splitMaterial(await signatureFixture(pluginBytes(), true))
  const files = baseFiles({ 'plugin.js.author.sig': material.signature, 'author_pub.pem': material.pem })
  const first = await expectInspectionOk(files)
  const second = await expectInspectionOk(files)
  assert.equal(first.signatureFailed, false)
  assert.equal(second.signatureFailed, false)
  assert.equal(first.codeText, second.codeText)
  assert.deepEqual(first.manifest, second.manifest)
})
