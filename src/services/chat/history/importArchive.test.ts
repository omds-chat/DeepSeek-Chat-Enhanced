/**
 * 离线用例：归档格式预检与导入前的错误映射。
 * ZIP 全部由内存字节构造，未 mock IndexedDB，只覆盖到达数据库之前的路径。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deflateSync, strToU8 } from 'fflate'
import { BackupError } from './errors.js'
import { EXPORT_FORMAT_VERSION } from './format.js'
import { checkArchiveFormat, importArchive } from './importArchive.js'
import { INDEX_PATH, MANIFEST_PATH } from './paths.js'

type Bytes = Uint8Array<ArrayBuffer>
type BackupKey = BackupError['key']

const EMPTY = new Uint8Array(0)
const encoder = new TextEncoder()
const bytesOf = (text: string): Bytes => encoder.encode(text)
const jsonOf = (value: unknown): Bytes => bytesOf(JSON.stringify(value))
const fileOf = (bytes: Bytes): File => new File([bytes], 'history.zip')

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

type ZipEntrySpec = {
  path: string | Bytes
  data?: Bytes
  method?: number
  flags?: number
  crc?: number
  compressed?: Bytes
  compressedSize?: number
  size?: number
  localSignature?: number
  centralSignature?: number
}

const buildZip = (entries: ZipEntrySpec[]): Bytes => {
  const localParts: Bytes[] = []
  const centralParts: Bytes[] = []
  let offset = 0
  for (const entry of entries) {
    const name = typeof entry.path === 'string' ? strToU8(entry.path) : entry.path
    const data = entry.data ?? EMPTY
    const method = entry.method ?? 0
    const flags = entry.flags ?? 0x800
    const compressed = entry.compressed ?? (method === 8 ? deflateSync(data) : data)
    const crc = entry.crc ?? crc32Of(data)
    const compressedSize = entry.compressedSize ?? compressed.length
    const size = entry.size ?? data.length
    const local = new Uint8Array(30 + name.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, entry.localSignature ?? 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(6, flags, true)
    lv.setUint16(8, method, true)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, compressedSize, true)
    lv.setUint32(22, size, true)
    lv.setUint16(26, name.length, true)
    local.set(name, 30)
    localParts.push(local, compressed)
    const central = new Uint8Array(46 + name.length)
    const cv = new DataView(central.buffer)
    cv.setUint32(0, entry.centralSignature ?? 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(8, flags, true)
    cv.setUint16(10, method, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, compressedSize, true)
    cv.setUint32(24, size, true)
    cv.setUint16(28, name.length, true)
    cv.setUint32(42, offset, true)
    central.set(name, 46)
    centralParts.push(central)
    offset += local.length + compressed.length
  }
  const cd = concat(...centralParts)
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, entries.length, true)
  ev.setUint16(10, entries.length, true)
  ev.setUint32(12, cd.length, true)
  ev.setUint32(16, offset, true)
  return concat(...localParts, cd, eocd)
}

const manifestBytes = (): Bytes => jsonOf({ export_format_version: EXPORT_FORMAT_VERSION })

const validManifestArchive = (extra: ZipEntrySpec[] = []): Bytes =>
  buildZip([{ path: MANIFEST_PATH, data: manifestBytes() }, ...extra])

const rejectsBackup = async (
  action: () => Promise<unknown>,
  key: BackupKey,
  message?: string
): Promise<void> => {
  await assert.rejects(
    action,
    (error: unknown) => {
      assert.ok(error instanceof BackupError, message)
      assert.equal(error.name, 'BackupError', message)
      assert.equal(error.key, key, message)
      return true
    },
    message
  )
}

const corruptedArchives = (): Array<{ label: string; bytes: Bytes }> => {
  const valid = validManifestArchive()
  const manifest = manifestBytes()
  const corrupted = manifest.slice()
  corrupted[0] ^= 0x01
  const padded = jsonOf({
    export_format_version: EXPORT_FORMAT_VERSION,
    padding: 'abcdef0123456789'.repeat(200),
  })
  const deflated = deflateSync(padded)
  return [
    { label: '仅本地签名无目录', bytes: new Uint8Array([0x50, 0x4b, 3, 4]) },
    { label: 'EOCD 尾部截断', bytes: valid.slice(0, -3) },
    {
      label: '中央目录签名损坏',
      bytes: buildZip([{ path: MANIFEST_PATH, data: manifest, centralSignature: 0x02014b51 }]),
    },
    {
      label: 'manifest 本地文件头签名损坏',
      bytes: buildZip([
        { path: 'folder/', data: EMPTY },
        {
          path: MANIFEST_PATH,
          data: manifest,
          localSignature: 0x04034b51,
        },
      ]),
    },
    {
      label: '文件名非法 UTF-8',
      bytes: buildZip([
        {
          path: new Uint8Array([0x61, 0xff, 0x62]),
          data: manifest,
          flags: 0x800,
        },
      ]),
    },
    {
      label: 'manifest CRC 不匹配',
      bytes: buildZip([{ path: MANIFEST_PATH, data: manifest, compressed: corrupted }]),
    },
    {
      label: 'manifest 数据截断',
      bytes: buildZip([
        {
          path: MANIFEST_PATH,
          data: manifest,
          compressed: manifest.slice(0, -1),
          compressedSize: manifest.length,
        },
      ]),
    },
    {
      label: 'manifest DEFLATE 流截断',
      bytes: buildZip([
        {
          path: MANIFEST_PATH,
          data: padded,
          method: 8,
          compressed: deflated.slice(0, -5),
        },
      ]),
    },
    {
      label: 'manifest DEFLATE 非法块',
      bytes: buildZip([
        {
          path: MANIFEST_PATH,
          data: padded,
          method: 8,
          compressed: new Uint8Array([0xff, 0xff, 0xff, 0xff]),
        },
      ]),
    },
  ]
}

test('checkArchiveFormat 接受仅含合法 manifest 的最小归档', async () => {
  for (const method of [0, 8]) {
    const bytes = buildZip([{ path: MANIFEST_PATH, data: manifestBytes(), method }])
    assert.equal(await checkArchiveFormat(fileOf(bytes)), undefined)
  }
})

test('checkArchiveFormat 对非 ZIP 或过短内容报 backupUnrecognized', async () => {
  const inputs = [EMPTY, bytesOf('not a zip archive'), new Uint8Array([0x50, 0x4b, 3])]
  for (const bytes of inputs) {
    await rejectsBackup(() => checkArchiveFormat(fileOf(bytes)), 'backupUnrecognized')
  }
})

test('checkArchiveFormat 要求首个条目为 manifest，空归档同样被拒绝', async () => {
  await rejectsBackup(() => checkArchiveFormat(fileOf(buildZip([]))), 'backupUnrecognized')
  const bytes = buildZip([
    { path: 'user.json', data: bytesOf('{}') },
    { path: MANIFEST_PATH, data: manifestBytes() },
  ])
  await rejectsBackup(() => checkArchiveFormat(fileOf(bytes)), 'backupUnrecognized')
})

test('checkArchiveFormat 将 manifest 非法 JSON 报为 backupInvalidJson', async () => {
  for (const text of ['', '{', '{"export_format_version":3']) {
    const bytes = buildZip([{ path: MANIFEST_PATH, data: bytesOf(text) }])
    await rejectsBackup(() => checkArchiveFormat(fileOf(bytes)), 'backupInvalidJson')
  }
})

test('checkArchiveFormat 按 manifest 版本和结构返回对应的 BackupError', async () => {
  const cases: Array<{ value: unknown; key: BackupKey }> = [
    { value: { export_format_version: EXPORT_FORMAT_VERSION + 1 }, key: 'backupNewerVersion' },
    { value: { export_format_version: EXPORT_FORMAT_VERSION - 1 }, key: 'backupInvalidVersion' },
    {
      value: { export_format_version: String(EXPORT_FORMAT_VERSION) },
      key: 'backupInvalidVersion',
    },
    { value: {}, key: 'backupInvalidVersion' },
    { value: null, key: 'backupIncomplete' },
    { value: [], key: 'backupIncomplete' },
  ]
  for (const { value, key } of cases) {
    const bytes = buildZip([{ path: MANIFEST_PATH, data: jsonOf(value) }])
    await rejectsBackup(() => checkArchiveFormat(fileOf(bytes)), key, JSON.stringify(value))
  }
})

test('checkArchiveFormat 将损坏或截断归档的 ArchiveError 映射为 backupIncomplete', async () => {
  for (const { label, bytes } of corruptedArchives()) {
    await rejectsBackup(() => checkArchiveFormat(fileOf(bytes)), 'backupIncomplete', label)
  }
})

test('checkArchiveFormat 只检查首个 manifest，manifest 后的多余条目留给 importArchive 拒绝', async () => {
  const bytes = validManifestArchive([{ path: 'unexpected.txt', data: bytesOf('extra') }])
  assert.equal(await checkArchiveFormat(fileOf(bytes)), undefined)
  await rejectsBackup(() => importArchive(fileOf(bytes)), 'backupIncomplete')
})

test('importArchive 在触碰数据库前按原因拒绝非 ZIP、错误首条与非法 manifest', async () => {
  await rejectsBackup(
    () => importArchive(fileOf(bytesOf('not a zip archive'))),
    'backupUnrecognized'
  )
  await rejectsBackup(() => importArchive(fileOf(buildZip([]))), 'backupUnrecognized')

  const wrongFirst = buildZip([
    { path: 'user.json', data: bytesOf('{}') },
    { path: MANIFEST_PATH, data: manifestBytes() },
  ])
  await rejectsBackup(() => importArchive(fileOf(wrongFirst)), 'backupUnrecognized')

  const invalidJson = buildZip([{ path: MANIFEST_PATH, data: bytesOf('{') }])
  await rejectsBackup(() => importArchive(fileOf(invalidJson)), 'backupInvalidJson')

  const manifestCases: Array<{ value: unknown; key: BackupKey }> = [
    { value: { export_format_version: EXPORT_FORMAT_VERSION + 1 }, key: 'backupNewerVersion' },
    { value: { export_format_version: EXPORT_FORMAT_VERSION - 1 }, key: 'backupInvalidVersion' },
    { value: null, key: 'backupIncomplete' },
  ]
  for (const { value, key } of manifestCases) {
    const bytes = buildZip([{ path: MANIFEST_PATH, data: jsonOf(value) }])
    await rejectsBackup(() => importArchive(fileOf(bytes)), key)
  }
})

test('importArchive 对缺少 index、user.json 后缺 index 或 manifest 后的意外条目报 backupIncomplete', async () => {
  await rejectsBackup(() => importArchive(fileOf(validManifestArchive())), 'backupIncomplete')

  const withUser = validManifestArchive([{ path: 'user.json', data: bytesOf('{}') }])
  await rejectsBackup(() => importArchive(fileOf(withUser)), 'backupIncomplete')

  const withExtra = validManifestArchive([{ path: 'unexpected.txt', data: bytesOf('extra') }])
  await rejectsBackup(() => importArchive(fileOf(withExtra)), 'backupIncomplete')
})

test('importArchive 在触碰数据库前校验 index 与会话 JSON 并报对应 BackupError', async () => {
  const cases: Array<{ label: string; extra: ZipEntrySpec[]; key: BackupKey }> = [
    {
      label: 'index 非法 JSON',
      extra: [{ path: INDEX_PATH, data: bytesOf('{') }],
      key: 'backupInvalidJson',
    },
    {
      label: 'index 结构错误',
      extra: [{ path: INDEX_PATH, data: bytesOf('{}') }],
      key: 'backupIncomplete',
    },
    {
      label: '会话非法 JSON',
      extra: [{ path: 'chat_sessions/s1.json', data: bytesOf('not json') }],
      key: 'backupInvalidJson',
    },
    {
      label: '会话结构错误',
      extra: [{ path: 'chat_sessions/s1.json', data: bytesOf('{}') }],
      key: 'backupIncomplete',
    },
  ]
  for (const { label, extra, key } of cases) {
    await rejectsBackup(() => importArchive(fileOf(validManifestArchive(extra))), key, label)
  }
})

test('importArchive 在进入数据库前将损坏归档的 ArchiveError 映射为 backupIncomplete', async () => {
  for (const { label, bytes } of corruptedArchives()) {
    await rejectsBackup(() => importArchive(fileOf(bytes)), 'backupIncomplete', label)
  }
})

test('importArchive 对仅含合法 manifest 与空 index 的归档完成空导入且不访问 IndexedDB', async () => {
  const bytes = validManifestArchive([{ path: INDEX_PATH, data: bytesOf('[]') }])
  const original = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')
  let touched = false
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    get() {
      touched = true
      throw new Error('IndexedDB must not be accessed by an empty import')
    },
  })
  try {
    const progress: Array<[number, number]> = []
    await importArchive(fileOf(bytes), (processed, total) => {
      progress.push([processed, total])
    })
    assert.equal(touched, false)
    assert.deepEqual(progress, [[0, 0]])
  } finally {
    if (original) {
      Object.defineProperty(globalThis, 'indexedDB', original)
    } else {
      Reflect.deleteProperty(globalThis, 'indexedDB')
    }
  }
})
