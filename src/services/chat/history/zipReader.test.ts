/**
 * 离线用例：ZIP 目录校验、路径拒绝、存储与压缩条目读取、CRC 与结构损坏。
 * 归档全部由内存字节构造，经 File 进入真实的 readArchive/readEntry/skipEntry 流程。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deflateSync, strToU8 } from 'fflate'
import {
  ArchiveError,
  isZipFile,
  readArchive,
  readEntry,
  skipEntry,
  type ArchiveEntry,
} from './zipReader.js'

type Bytes = Uint8Array<ArrayBuffer>

const EMPTY = new Uint8Array(0)
const encoder = new TextEncoder()
const bytesOf = (text: string): Bytes => encoder.encode(text)

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value
  for (let bit = 0; bit < 8; bit++) {
    crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return crc >>> 0
})

const crc32Of = (bytes: Uint8Array): number => {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff]
  }
  return (crc ^ 0xffffffff) >>> 0
}

const concat = (...parts: Bytes[]): Bytes => {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

const fileOf = (bytes: Bytes): File => new File([bytes], 'history.zip')

const assertBytes = (actual: Uint8Array, expected: Uint8Array, message?: string): void => {
  assert.equal(actual.length, expected.length, message)
  for (let index = 0; index < actual.length; index++) {
    if (actual[index] !== expected[index]) {
      assert.fail(`${message ?? 'bytes'} differ at offset ${index}`)
    }
  }
}

const rejectsArchive = async (action: () => Promise<unknown>, message?: string): Promise<void> => {
  await assert.rejects(
    action,
    (error: unknown) => {
      assert.ok(error instanceof ArchiveError, message)
      assert.equal(error.name, 'ArchiveError', message)
      assert.equal(error.message, 'Invalid or unsupported history archive', message)
      return true
    },
    message
  )
}

const entriesOf = async (bytes: Bytes): Promise<ArchiveEntry[]> => {
  const entries: ArchiveEntry[] = []
  for await (const entry of readArchive(fileOf(bytes))) {
    entries.push(entry)
  }
  return entries
}

const readAll = async (bytes: Bytes): Promise<Array<{ path: string; data: Bytes }>> => {
  const result: Array<{ path: string; data: Bytes }> = []
  for await (const entry of readArchive(fileOf(bytes))) {
    const blob = await readEntry(entry)
    result.push({ path: entry.path, data: new Uint8Array(await blob.arrayBuffer()) })
  }
  return result
}

const patternBytes = (length: number, seed: number): Bytes => {
  const bytes = new Uint8Array(length)
  let state = seed >>> 0
  for (let index = 0; index < bytes.length; index++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    bytes[index] = state >>> 24
  }
  return bytes
}

type HeaderOverrides = {
  signature?: number
  flags?: number
  method?: number
  crc?: number
  compressedSize?: number
  size?: number
  name?: Bytes
  extra?: Bytes
}

type CentralOverrides = HeaderOverrides & {
  nameLength?: number
  comment?: Bytes
  diskStart?: number
  internalAttributes?: number
  externalAttributes?: number
  offset?: number
}

type DescriptorSpec = {
  signature?: boolean
  crc?: number
  compressedSize?: number
  size?: number
}

type ZipEntrySpec = {
  path: string | Bytes
  data?: Bytes
  method?: number
  flags?: number
  crc?: number
  compressed?: Bytes
  compressedSize?: number
  size?: number
  extra?: Bytes
  local?: HeaderOverrides
  central?: CentralOverrides
  descriptor?: DescriptorSpec | true
}

type EocdOverrides = {
  signature?: number
  disk?: number
  centralDisk?: number
  diskEntries?: number
  totalEntries?: number
  size?: number
  offset?: number
}

type ZipOptions = {
  centralOrder?: number[]
  comment?: string
  eocd?: EocdOverrides
}

type BuiltEntry = {
  localHeaderOffset: number
  crc: number
  compressedSize: number
  size: number
}

const buildZip = (
  specs: ZipEntrySpec[],
  options: ZipOptions = {}
): { bytes: Bytes; entries: BuiltEntry[] } => {
  const localParts: Bytes[] = []
  const entries: BuiltEntry[] = []
  let offset = 0
  for (const spec of specs) {
    const name = typeof spec.path === 'string' ? strToU8(spec.path) : spec.path
    const data = spec.data ?? EMPTY
    const method = spec.method ?? 0
    const flags = spec.flags ?? 0x800
    const compressed = spec.compressed ?? (method === 8 ? deflateSync(data) : data)
    const crc = spec.crc ?? crc32Of(data)
    const compressedSize = spec.compressedSize ?? compressed.length
    const size = spec.size ?? data.length
    const local = spec.local ?? {}
    const localName = local.name ?? name
    const localExtra = local.extra ?? spec.extra ?? EMPTY
    const hasDescriptor = spec.descriptor !== undefined
    const header = new Uint8Array(30 + localName.length + localExtra.length)
    const view = new DataView(header.buffer)
    view.setUint32(0, local.signature ?? 0x04034b50, true)
    view.setUint16(4, 20, true)
    view.setUint16(6, local.flags ?? flags, true)
    view.setUint16(8, local.method ?? method, true)
    view.setUint32(14, local.crc ?? (hasDescriptor ? 0 : crc), true)
    view.setUint32(18, local.compressedSize ?? (hasDescriptor ? 0 : compressedSize), true)
    view.setUint32(22, local.size ?? (hasDescriptor ? 0 : size), true)
    view.setUint16(26, localName.length, true)
    view.setUint16(28, localExtra.length, true)
    header.set(localName, 30)
    header.set(localExtra, 30 + localName.length)
    localParts.push(header, compressed)
    let descriptorLength = 0
    if (hasDescriptor) {
      const descriptor: DescriptorSpec = spec.descriptor === true ? {} : (spec.descriptor ?? {})
      const signature = descriptor.signature ?? true
      const bytes = new Uint8Array((signature ? 4 : 0) + 12)
      const dv = new DataView(bytes.buffer)
      let cursor = 0
      if (signature) {
        dv.setUint32(0, 0x08074b50, true)
        cursor = 4
      }
      dv.setUint32(cursor, descriptor.crc ?? crc, true)
      dv.setUint32(cursor + 4, descriptor.compressedSize ?? compressedSize, true)
      dv.setUint32(cursor + 8, descriptor.size ?? size, true)
      localParts.push(bytes)
      descriptorLength = bytes.length
    }
    entries.push({ localHeaderOffset: offset, crc, compressedSize, size })
    offset += header.length + compressed.length + descriptorLength
  }
  const centralOrder = options.centralOrder ?? specs.map((_, index) => index)
  const centralParts: Bytes[] = []
  for (const index of centralOrder) {
    const spec = specs[index]
    const entry = entries[index]
    const central = spec.central ?? {}
    const name = central.name ?? (typeof spec.path === 'string' ? strToU8(spec.path) : spec.path)
    const extra = central.extra ?? spec.extra ?? EMPTY
    const comment = central.comment ?? EMPTY
    const header = new Uint8Array(46 + name.length + extra.length + comment.length)
    const view = new DataView(header.buffer)
    view.setUint32(0, central.signature ?? 0x02014b50, true)
    view.setUint16(4, 20, true)
    view.setUint16(6, 20, true)
    view.setUint16(8, central.flags ?? spec.flags ?? 0x800, true)
    view.setUint16(10, central.method ?? spec.method ?? 0, true)
    view.setUint32(16, central.crc ?? entry.crc, true)
    view.setUint32(20, central.compressedSize ?? entry.compressedSize, true)
    view.setUint32(24, central.size ?? entry.size, true)
    view.setUint16(28, central.nameLength ?? name.length, true)
    view.setUint16(30, extra.length, true)
    view.setUint16(32, comment.length, true)
    view.setUint16(34, central.diskStart ?? 0, true)
    view.setUint16(36, central.internalAttributes ?? 0, true)
    view.setUint32(38, central.externalAttributes ?? 0, true)
    view.setUint32(42, central.offset ?? entry.localHeaderOffset, true)
    header.set(name, 46)
    header.set(extra, 46 + name.length)
    header.set(comment, 46 + name.length + extra.length)
    centralParts.push(header)
  }
  const cd = concat(...centralParts)
  const comment = options.comment ? strToU8(options.comment) : EMPTY
  const eocd = new Uint8Array(22 + comment.length)
  const view = new DataView(eocd.buffer)
  const eocdOptions = options.eocd ?? {}
  view.setUint32(0, eocdOptions.signature ?? 0x06054b50, true)
  view.setUint16(4, eocdOptions.disk ?? 0, true)
  view.setUint16(6, eocdOptions.centralDisk ?? 0, true)
  view.setUint16(8, eocdOptions.diskEntries ?? specs.length, true)
  view.setUint16(10, eocdOptions.totalEntries ?? specs.length, true)
  view.setUint32(12, eocdOptions.size ?? cd.length, true)
  view.setUint32(16, eocdOptions.offset ?? offset, true)
  view.setUint16(20, comment.length, true)
  eocd.set(comment, 22)
  return { bytes: concat(...localParts, cd, eocd), entries }
}

test('isZipFile 只认本地文件头签名，过短或其它内容返回 false', async () => {
  const valid = buildZip([{ path: 'a.txt', data: bytesOf('x') }]).bytes
  const signatureOnly = new Uint8Array([0x50, 0x4b, 3, 4])
  assert.equal(await isZipFile(fileOf(valid)), true)
  assert.equal(await isZipFile(fileOf(signatureOnly)), true)
  assert.equal(await isZipFile(fileOf(bytesOf('not a zip archive'))), false)
  assert.equal(await isZipFile(fileOf(signatureOnly.slice(0, 3))), false)
  assert.equal(await isZipFile(fileOf(EMPTY)), false)
  const changed = valid.slice()
  changed[0] = 0
  assert.equal(await isZipFile(fileOf(changed)), false)
  await rejectsArchive(() => entriesOf(signatureOnly))
})

test('readArchive 按物理顺序枚举存储与压缩条目，跳过目录并保留路径、大小与偏移', async () => {
  const stored = bytesOf('stored payload')
  const compressed = bytesOf('compressed payload '.repeat(64))
  const unicode = bytesOf('多条目归档')
  const built = buildZip(
    [
      { path: 'folder/compressed.txt', data: compressed, method: 8 },
      { path: 'folder/' },
      { path: 'stored.bin', data: stored },
      { path: 'folder/说明.txt', data: unicode },
    ],
    { centralOrder: [3, 2, 1, 0], comment: 'offline archive comment' }
  )
  const entries = await entriesOf(built.bytes)
  assert.deepEqual(
    entries.map((entry) => entry.path),
    ['folder/compressed.txt', 'stored.bin', 'folder/说明.txt']
  )
  assert.deepEqual(
    entries.map((entry) => entry.size),
    [compressed.length, stored.length, unicode.length]
  )
  assert.deepEqual(
    entries.map((entry) => entry.offset),
    [
      built.entries[0].localHeaderOffset,
      built.entries[2].localHeaderOffset,
      built.entries[3].localHeaderOffset,
    ]
  )
  const expected = [compressed, stored, unicode]
  for (const [index, entry] of entries.entries()) {
    const blob = await readEntry(entry)
    assert.equal(blob.size, expected[index].length)
    assertBytes(new Uint8Array(await blob.arrayBuffer()), expected[index], entry.path)
  }
})

test('UTF-8 名称按 NFC 归一，未声明 UTF-8 或含非法 UTF-8 字节的名称被拒绝', async () => {
  const [normalized] = await entriesOf(
    buildZip([{ path: 'cafe\u0301.txt', data: bytesOf('x') }]).bytes
  )
  assert.equal(normalized.path, 'caf\u00e9.txt')

  const accepted = await entriesOf(
    buildZip([{ path: '资料/说明.txt', data: bytesOf('内容') }]).bytes
  )
  assert.deepEqual(
    accepted.map((entry) => entry.path),
    ['资料/说明.txt']
  )

  const latin1Name = new Uint8Array([0x63, 0x61, 0x66, 0xe9, 0x2e, 0x74, 0x78, 0x74])
  await rejectsArchive(() => entriesOf(buildZip([{ path: latin1Name, flags: 0 }]).bytes))

  const invalidUtf8Name = new Uint8Array([0x61, 0xff, 0x62])
  await rejectsArchive(() => entriesOf(buildZip([{ path: invalidUtf8Name, flags: 0x800 }]).bytes))
})

test('readEntry 组装 Blob，类型探测最多读取前 16 字节', async () => {
  const short = 'hello'
  const long = '0123456789abcdefghijklmnopqrstuvwxyz'
  const entries = await entriesOf(
    buildZip([
      { path: 'short.txt', data: bytesOf(short) },
      { path: 'long.txt', data: bytesOf(long), method: 8 },
      { path: 'empty.txt' },
      { path: 'plain.txt', data: bytesOf('plain') },
    ]).bytes
  )
  let shortCalls = 0
  const shortPrefixes: Bytes[] = []
  const shortBlob = await readEntry(entries[0], (prefix) => {
    shortCalls++
    shortPrefixes.push(prefix.slice())
    return 'text/x-short'
  })
  assert.equal(shortCalls, 1)
  assert.deepEqual(shortPrefixes, [bytesOf(short)])
  assert.equal(shortBlob.type, 'text/x-short')
  assert.equal(await shortBlob.text(), short)

  const longPrefixes: Bytes[] = []
  const longBlob = await readEntry(entries[1], (prefix) => {
    longPrefixes.push(prefix.slice())
    return 'text/plain'
  })
  assert.equal(longPrefixes.length, 1)
  assert.equal(longPrefixes[0].length, 16)
  assert.deepEqual(longPrefixes[0], bytesOf(long).slice(0, 16))
  assert.equal(longBlob.type, 'text/plain')
  assert.equal(await longBlob.text(), long)

  let emptyPrefixLength = -1
  const emptyBlob = await readEntry(entries[2], (prefix) => {
    emptyPrefixLength = prefix.length
    return 'application/x-empty'
  })
  assert.equal(emptyPrefixLength, 0)
  assert.equal(emptyBlob.size, 0)
  assert.equal(emptyBlob.type, 'application/x-empty')

  const plainBlob = await readEntry(entries[3])
  assert.equal(plainBlob.type, '')
  assert.equal(await plainBlob.text(), 'plain')
})

test('skipEntry 读完并校验条目，CRC 或数据损坏时抛出 ArchiveError', async () => {
  const validEntries = await entriesOf(
    buildZip([
      { path: 'stored.txt', data: bytesOf('stored data') },
      { path: 'deflated.txt', data: bytesOf('deflated data '.repeat(100)), method: 8 },
    ]).bytes
  )
  for (const entry of validEntries) {
    assert.equal(await skipEntry(entry), undefined)
  }

  const original = bytesOf('checksum target')
  const corrupted = original.slice()
  corrupted[0] ^= 0xff
  const [corruptedEntry] = await entriesOf(
    buildZip([{ path: 'corrupted.txt', data: original, compressed: corrupted }]).bytes
  )
  await rejectsArchive(() => skipEntry(corruptedEntry))

  const [wrongCrcEntry] = await entriesOf(
    buildZip([{ path: 'wrong-crc.txt', data: original, crc: 0x12345678 }]).bytes
  )
  await rejectsArchive(() => skipEntry(wrongCrcEntry))
})

test('大条目跨越读取窗口与解压分块时内容保持完整', async () => {
  const stored = patternBytes(600 * 1024 + 17, 0x12345678)
  const compressedSource = patternBytes(180 * 1024 + 5, 0x9e3779b9)
  const deflated = deflateSync(compressedSource)
  assert.ok(deflated.length > 8 * 1024, 'fixture must span multiple inflate input chunks')
  const entries = await entriesOf(
    buildZip([
      { path: 'large/stored.bin', data: stored },
      { path: 'large/deflated.bin', data: compressedSource, method: 8, compressed: deflated },
      { path: 'tail.txt', data: bytesOf('tail') },
    ]).bytes
  )
  const storedBlob = await readEntry(entries[0])
  assert.equal(storedBlob.size, stored.length)
  assertBytes(new Uint8Array(await storedBlob.arrayBuffer()), stored, 'stored')
  const deflatedBlob = await readEntry(entries[1])
  assert.equal(deflatedBlob.size, compressedSource.length)
  assertBytes(new Uint8Array(await deflatedBlob.arrayBuffer()), compressedSource, 'deflated')
  const tailBlob = await readEntry(entries[2])
  assert.equal(await tailBlob.text(), 'tail')
})

test('数据描述符带或不带签名均可读取，缺失或不一致时被拒绝', async () => {
  const compressedData = bytesOf('descriptor payload '.repeat(800))
  const storedData = bytesOf('descriptor without signature')
  const entries = await entriesOf(
    buildZip([
      {
        path: 'deflated.txt',
        data: compressedData,
        method: 8,
        flags: 0x808,
        descriptor: true,
      },
      {
        path: 'stored.txt',
        data: storedData,
        flags: 0x808,
        descriptor: { signature: false },
      },
    ]).bytes
  )
  const deflatedBlob = await readEntry(entries[0])
  assert.equal(await deflatedBlob.text(), 'descriptor payload '.repeat(800))
  const storedBlob = await readEntry(entries[1])
  assert.equal(await storedBlob.text(), 'descriptor without signature')

  const [badDescriptor] = await entriesOf(
    buildZip([
      {
        path: 'bad.txt',
        data: storedData,
        flags: 0x808,
        descriptor: { crc: 0x12345678 },
      },
    ]).bytes
  )
  await rejectsArchive(() => readEntry(badDescriptor))

  const [missingDescriptor] = await entriesOf(
    buildZip([{ path: 'missing.txt', data: storedData, flags: 0x808 }]).bytes
  )
  await rejectsArchive(() => readEntry(missingDescriptor))
})

test('路径校验拒绝路径穿越、反斜杠、NUL、绝对路径、盘符与空段或点段', async () => {
  const invalidPaths = [
    '../escape.txt',
    'dir/../../escape.txt',
    'dir/../inside.txt',
    'dir\\file.txt',
    'nul\0file.txt',
    '/absolute.txt',
    'C:/drive.txt',
    'z:relative.txt',
    'a//b.txt',
    'a/./b.txt',
    './a.txt',
    '.',
    '..',
    '',
    '/',
    'dir//',
  ]
  for (const path of invalidPaths) {
    const { bytes } = buildZip([{ path, data: bytesOf('x') }])
    await rejectsArchive(() => entriesOf(bytes), JSON.stringify(path))
  }
})

test('目录与重名：目录不产出，目录带数据、文件重名及规范化后重名均被拒绝', async () => {
  await rejectsArchive(() =>
    entriesOf(
      buildZip([
        { path: 'a.txt', data: bytesOf('one') },
        { path: 'a.txt', data: bytesOf('two') },
      ]).bytes
    )
  )
  await rejectsArchive(() =>
    entriesOf(
      buildZip([
        { path: 'dir/', data: EMPTY },
        { path: 'dir', data: bytesOf('x') },
      ]).bytes
    )
  )
  await rejectsArchive(() => entriesOf(buildZip([{ path: 'dir/', data: bytesOf('x') }]).bytes))
  await rejectsArchive(() =>
    entriesOf(
      buildZip([
        { path: 'caf\u00e9.txt', data: bytesOf('one') },
        { path: 'cafe\u0301.txt', data: bytesOf('two') },
      ]).bytes
    )
  )
})

test('不支持的 ZIP 特性被拒绝：加密标志、未知方法、存储大小不符、ZIP64、畸形扩展与符号链接', async () => {
  const data = bytesOf('payload')
  const invalidSpecs: Array<{ label: string; spec: ZipEntrySpec }> = [
    { label: '加密标志', spec: { path: 'encrypted.txt', data, flags: 0x801 } },
    { label: '未知方法', spec: { path: 'bzip2.txt', data, method: 12 } },
    {
      label: '存储条目大小不符',
      spec: { path: 'stored.txt', data, compressedSize: data.length - 1 },
    },
    {
      label: 'ZIP64 扩展',
      spec: { path: 'zip64.txt', data, central: { extra: new Uint8Array([1, 0, 0, 0]) } },
    },
    {
      label: '畸形扩展',
      spec: {
        path: 'extra.txt',
        data,
        central: { extra: new Uint8Array([0x55, 0x54, 0]) },
      },
    },
    {
      label: '磁盘起始编号非零',
      spec: { path: 'disk.txt', data, central: { diskStart: 1 } },
    },
    {
      label: '符号链接',
      spec: {
        path: 'link',
        data,
        central: { externalAttributes: (0o120777 << 16) >>> 0 },
      },
    },
  ]
  for (const { label, spec } of invalidSpecs) {
    await rejectsArchive(() => entriesOf(buildZip([spec]).bytes), label)
  }

  const [localExtra] = await entriesOf(
    buildZip([
      {
        path: 'local-extra.txt',
        data,
        local: { extra: new Uint8Array([0x55, 0x54, 0]) },
      },
    ]).bytes
  )
  await rejectsArchive(() => readEntry(localExtra))
})

test('本地文件头与中央目录的标志、方法、名称、CRC 或大小不一致时被拒绝', async () => {
  const base: ZipEntrySpec = { path: 'a.txt', data: bytesOf('hello') }
  const variants: Array<{ label: string; local: HeaderOverrides }> = [
    { label: '签名', local: { signature: 0x04034b51 } },
    { label: '标志', local: { flags: 0x808 } },
    { label: '方法', local: { method: 8 } },
    { label: '名称', local: { name: bytesOf('b.txt') } },
    { label: 'CRC', local: { crc: 0 } },
    { label: '压缩大小', local: { compressedSize: 4 } },
    { label: '原始大小', local: { size: 4 } },
  ]
  for (const { label, local } of variants) {
    const [entry] = await entriesOf(buildZip([{ ...base, local }]).bytes)
    await rejectsArchive(() => readEntry(entry), label)
  }
})

test('EOCD、中央目录签名及目录结构损坏被拒绝', async () => {
  const base: ZipEntrySpec = { path: 'a.txt', data: bytesOf('hello') }
  const valid = buildZip([base]).bytes
  const cases: Array<{ label: string; bytes: Bytes }> = [
    {
      label: 'EOCD 签名',
      bytes: buildZip([base], { eocd: { signature: 0x06054b51 } }).bytes,
    },
    {
      label: '中央目录签名',
      bytes: buildZip([{ ...base, central: { signature: 0x02014b51 } }]).bytes,
    },
    { label: 'EOCD 多分卷', bytes: buildZip([base], { eocd: { disk: 1 } }).bytes },
    {
      label: 'EOCD 中央目录分卷',
      bytes: buildZip([base], { eocd: { centralDisk: 1 } }).bytes,
    },
    {
      label: '磁盘条目数不一致',
      bytes: buildZip([base], { eocd: { diskEntries: 0 } }).bytes,
    },
    {
      label: 'ZIP64 条目数标记',
      bytes: buildZip([base], { eocd: { diskEntries: 0xffff, totalEntries: 0xffff } }).bytes,
    },
    {
      label: '中央目录偏移不一致',
      bytes: buildZip([base], { eocd: { offset: 0 } }).bytes,
    },
    {
      label: '条目数声明多于实际',
      bytes: buildZip([base], { eocd: { diskEntries: 2, totalEntries: 2 } }).bytes,
    },
    {
      label: '条目数声明少于实际',
      bytes: buildZip([base], { eocd: { diskEntries: 0, totalEntries: 0 } }).bytes,
    },
    { label: '尾部截断', bytes: valid.slice(0, -3) },
    { label: '过短文件', bytes: new Uint8Array(21) },
    { label: '尾部多余字节', bytes: concat(valid, bytesOf('x')) },
  ]
  for (const { label, bytes } of cases) {
    await rejectsArchive(() => entriesOf(bytes), label)
  }
})

test('条目数据截断与长度不符被拒绝，损坏的 DEFLATE 流同样抛出 ArchiveError', async () => {
  const data = bytesOf('hello world')
  const storedShort = buildZip([
    {
      path: 'stored.txt',
      data,
      compressed: data.slice(0, 5),
      compressedSize: data.length,
      size: data.length,
    },
  ]).bytes
  await rejectsArchive(() => readAll(storedShort))

  const payload = bytesOf('truncated deflate payload '.repeat(400))
  const compressed = deflateSync(payload)
  const deflateShort = buildZip([
    {
      path: 'deflated.txt',
      data: payload,
      method: 8,
      compressed: compressed.slice(0, -5),
      compressedSize: compressed.length,
    },
  ]).bytes
  await rejectsArchive(() => readAll(deflateShort))

  const brokenStream = buildZip([
    {
      path: 'deflated.txt',
      data: payload,
      method: 8,
      compressed: compressed.slice(0, -5),
    },
  ]).bytes
  await rejectsArchive(() => readAll(brokenStream))

  const invalidBlock = buildZip([
    {
      path: 'deflated.txt',
      data: payload,
      method: 8,
      compressed: new Uint8Array([0xff, 0xff, 0xff, 0xff]),
    },
  ]).bytes
  await rejectsArchive(() => readAll(invalidBlock))

  const oversizedOutput = buildZip([
    {
      path: 'oversized.txt',
      data: bytesOf('hello'),
      method: 8,
      compressed: deflateSync(bytesOf('hello world')),
    },
  ]).bytes
  await rejectsArchive(() => readAll(oversizedOutput))
})

test('同一 File 重复遍历得到相同结果', async () => {
  const file = fileOf(
    buildZip([
      { path: 'a.txt', data: bytesOf('repeatable '.repeat(100)), method: 8 },
      { path: 'b.txt', data: bytesOf('stored') },
    ]).bytes
  )
  const first = await (async () => {
    const result: Array<{ path: string; size: number; text: string }> = []
    for await (const entry of readArchive(file)) {
      const blob = await readEntry(entry)
      result.push({ path: entry.path, size: entry.size, text: await blob.text() })
    }
    return result
  })()
  const second = await (async () => {
    const result: Array<{ path: string; size: number; text: string }> = []
    for await (const entry of readArchive(file)) {
      const blob = await readEntry(entry)
      result.push({ path: entry.path, size: entry.size, text: await blob.text() })
    }
    return result
  })()
  assert.deepEqual(second, first)
  assert.deepEqual(
    first.map((entry) => entry.path),
    ['a.txt', 'b.txt']
  )
})
