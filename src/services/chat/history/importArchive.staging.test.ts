/**
 * 离线用例：通过注入的暂存记录器覆盖非空归档导入、批次写入、跨会话图片去重与 MIME 回填。
 * ZIP 全部由内存字节构造，不访问 IndexedDB，也不使用模块 mock。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deflateSync, strToU8 } from 'fflate'
import { EXPORT_FORMAT_VERSION } from './format.js'
import { importArchive } from './importArchive.js'
import { INDEX_PATH, MANIFEST_PATH, imagePath, sessionPath } from './paths.js'

type Bytes = Uint8Array<ArrayBuffer>
type ZipEntrySpec = {
  path: string
  data?: Bytes
  method?: number
}
type ImportDb = NonNullable<Parameters<typeof importArchive>[2]>
type ImageSpec = { id: string; name: string; bytes: Bytes }
type SnapshotFile = { id: string; type: string; bytes: Bytes }
type RecorderCall =
  | { kind: 'sessions'; ids: string[] }
  | { kind: 'files'; files: SnapshotFile[] }
  | { kind: 'types'; types: Array<[string, string]>; targets: string[] }

const EMPTY = new Uint8Array(0)
const encoder = new TextEncoder()
const bytesOf = (text: string): Bytes => encoder.encode(text)
const jsonOf = (value: unknown): Bytes => bytesOf(JSON.stringify(value))
const fileOf = (bytes: Bytes): File => new File([bytes], 'history.zip')
const TIME = '2026-01-01T00:00:00.000Z'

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

const buildZip = (entries: ZipEntrySpec[]): Bytes => {
  const localParts: Bytes[] = []
  const centralParts: Bytes[] = []
  let offset = 0
  for (const entry of entries) {
    const name = strToU8(entry.path)
    const data = entry.data ?? EMPTY
    const method = entry.method ?? 0
    const flags = 0x800
    const compressed = method === 8 ? deflateSync(data) : data
    const crc = crc32Of(data)
    const local = new Uint8Array(30 + name.length)
    const localView = new DataView(local.buffer)
    localView.setUint32(0, 0x04034b50, true)
    localView.setUint16(4, 20, true)
    localView.setUint16(6, flags, true)
    localView.setUint16(8, method, true)
    localView.setUint32(14, crc, true)
    localView.setUint32(18, compressed.length, true)
    localView.setUint32(22, data.length, true)
    localView.setUint16(26, name.length, true)
    local.set(name, 30)
    localParts.push(local, compressed)
    const central = new Uint8Array(46 + name.length)
    const centralView = new DataView(central.buffer)
    centralView.setUint32(0, 0x02014b50, true)
    centralView.setUint16(4, 20, true)
    centralView.setUint16(6, 20, true)
    centralView.setUint16(8, flags, true)
    centralView.setUint16(10, method, true)
    centralView.setUint32(16, crc, true)
    centralView.setUint32(20, compressed.length, true)
    centralView.setUint32(24, data.length, true)
    centralView.setUint16(28, name.length, true)
    centralView.setUint32(42, offset, true)
    central.set(name, 46)
    centralParts.push(central)
    offset += local.length + compressed.length
  }
  const centralDirectory = concat(...centralParts)
  const end = new Uint8Array(22)
  const endView = new DataView(end.buffer)
  endView.setUint32(0, 0x06054b50, true)
  endView.setUint16(8, entries.length, true)
  endView.setUint16(10, entries.length, true)
  endView.setUint32(12, centralDirectory.length, true)
  endView.setUint32(16, offset, true)
  return concat(...localParts, centralDirectory, end)
}

const tagged = (prefix: Bytes, tag: string): Bytes => concat(prefix, bytesOf(tag))
const pngBytes = (tag: string): Bytes =>
  tagged(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), tag)
const jpegBytes = (tag: string): Bytes => tagged(new Uint8Array([0xff, 0xd8, 0xff]), tag)
const gifBytes = (tag: string): Bytes => tagged(bytesOf('GIF89a'), tag)
const unknownBytes = (tag: string): Bytes => tagged(bytesOf('not-an-image'), tag)

const fileEntry = (sessionId: string, image: ImageSpec) => ({
  id: image.id,
  file_name: image.name,
  file_size: image.bytes.length,
  token_usage: null,
  inserted_at: TIME,
  export_path: imagePath(sessionId, image.id, image.name),
  is_image: true,
  width: 1,
  height: 1,
})

const sessionJson = (sessionId: string, images: ImageSpec[], request = 'request'): Bytes => {
  const fragments: unknown[] = [{ type: 'REQUEST', content: request }]
  if (images.length > 0) {
    fragments.push({ type: 'FILE', files: images.map((image) => fileEntry(sessionId, image)) })
  }
  return jsonOf({
    id: sessionId,
    title: sessionId,
    pinned: false,
    current_message_id: 1,
    inserted_at: TIME,
    updated_at: TIME,
    messages: [
      {
        id: 1,
        parent_id: null,
        role: 'USER',
        status: 'FINISHED',
        thinking_enabled: false,
        search_enabled: false,
        accumulated_token_usage: 0,
        inserted_at: TIME,
        fragments,
      },
    ],
  })
}

const indexJson = (sessionIds: string[]): Bytes =>
  jsonOf(
    sessionIds.map((id) => ({
      id,
      title: id,
      pinned: false,
      message_count: 1,
      inserted_at: TIME,
      updated_at: TIME,
    }))
  )

const archiveOf = (
  sessions: Array<{ id: string; json: Bytes }>,
  images: Array<{ sessionId: string; image: ImageSpec }>
): Bytes =>
  buildZip([
    { path: MANIFEST_PATH, data: jsonOf({ export_format_version: EXPORT_FORMAT_VERSION }) },
    ...sessions.map((session) => ({
      path: sessionPath(session.id),
      data: session.json,
      method: 8,
    })),
    { path: INDEX_PATH, data: indexJson(sessions.map((session) => session.id)), method: 8 },
    ...images.map(({ sessionId, image }) => ({
      path: imagePath(sessionId, image.id, image.name),
      data: image.bytes,
    })),
  ])

const createRecorder = () => {
  const calls: RecorderCall[] = []
  const recorder: ImportDb = {
    async addStagingSessions(sessions) {
      calls.push({ kind: 'sessions', ids: sessions.map((session) => session.id) })
    },
    async saveStagingFiles(files) {
      const filesSnapshot = await Promise.all(
        files.map(async (file) => ({
          id: file.id,
          type: file.blob.type,
          bytes: new Uint8Array(await file.blob.arrayBuffer()) as Bytes,
        }))
      )
      calls.push({ kind: 'files', files: filesSnapshot })
    },
    async updateStagingFileTypes(types, sessionIds) {
      calls.push({
        kind: 'types',
        types: [...types].map(([id, type]) => [id, type] as [string, string]),
        targets: [...sessionIds],
      })
    },
  }
  return { recorder, calls }
}

const fileCalls = (calls: RecorderCall[]) =>
  calls.filter((call): call is Extract<RecorderCall, { kind: 'files' }> => call.kind === 'files')
const sessionCalls = (calls: RecorderCall[]) =>
  calls.filter(
    (call): call is Extract<RecorderCall, { kind: 'sessions' }> => call.kind === 'sessions'
  )
const typeCalls = (calls: RecorderCall[]) =>
  calls.filter((call): call is Extract<RecorderCall, { kind: 'types' }> => call.kind === 'types')

const importWithoutIndexedDB = async (
  bytes: Bytes,
  recorder: ImportDb,
  progress: Array<[number, number]>
): Promise<void> => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')
  let touched = false
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    get() {
      touched = true
      throw new Error('Injected import must not access IndexedDB')
    },
  })
  try {
    await importArchive(
      fileOf(bytes),
      (processed, total) => {
        progress.push([processed, total])
      },
      recorder
    )
    assert.equal(touched, false)
  } finally {
    if (original) {
      Object.defineProperty(globalThis, 'indexedDB', original)
    } else {
      Reflect.deleteProperty(globalThis, 'indexedDB')
    }
  }
}

test('importArchive 写入非空会话，并按 16 张触发图片分批和完整进度序列', async () => {
  const images = Array.from({ length: 17 }, (_, index) => ({
    id: `image-${index}`,
    name: `${index}.png`,
    bytes: pngBytes(`image-${index}`),
  }))
  const bytes = archiveOf(
    [{ id: 'session-count', json: sessionJson('session-count', images) }],
    images.map((image) => ({ sessionId: 'session-count', image }))
  )
  const { recorder, calls } = createRecorder()
  const progress: Array<[number, number]> = []

  await importWithoutIndexedDB(bytes, recorder, progress)

  assert.deepEqual(
    calls.map((call) => call.kind),
    ['files', 'files', 'sessions', 'types']
  )
  const fileCallsSnapshot = fileCalls(calls)
  assert.deepEqual(
    fileCallsSnapshot.map((call) => call.files.map((file) => file.id)),
    [images.slice(0, 16).map((image) => image.id), [images[16].id]]
  )
  assert.ok(
    fileCallsSnapshot.every((call) => call.files.every((file) => file.type === 'image/png'))
  )
  assert.deepEqual(
    sessionCalls(calls).map((call) => call.ids),
    [['session-count']]
  )
  assert.deepEqual(
    typeCalls(calls).map((call) => call.targets),
    [['session-count']]
  )
  assert.equal(typeCalls(calls)[0].types.length, 17)
  assert.deepEqual(progress, [
    [0, 1],
    [1, 1],
  ])
})

test('importArchive 在会话条目超过体积阈值时提前分批写入', async () => {
  const bigJson = sessionJson('session-big', [], 'x'.repeat(2 * 1024 * 1024))
  assert.ok(bigJson.length > 2 * 1024 * 1024)
  const bytes = archiveOf(
    [
      { id: 'session-big', json: bigJson },
      { id: 'session-small', json: sessionJson('session-small', []) },
    ],
    []
  )
  const { recorder, calls } = createRecorder()
  const progress: Array<[number, number]> = []

  await importWithoutIndexedDB(bytes, recorder, progress)

  assert.deepEqual(
    calls.map((call) => call.kind),
    ['sessions', 'sessions']
  )
  assert.deepEqual(
    sessionCalls(calls).map((call) => call.ids),
    [['session-big'], ['session-small']]
  )
  assert.deepEqual(fileCalls(calls), [])
  assert.deepEqual(typeCalls(calls), [])
  assert.deepEqual(progress, [
    [0, 2],
    [1, 2],
    [2, 2],
  ])
})

test('同一图片 ID 跨会话只保存最早物理偏移原件并把 MIME 回填到全部引用会话', async () => {
  const original = pngBytes('earliest-original')
  const duplicate = jpegBytes('later-duplicate')
  const motion = gifBytes('motion')
  const unknown = unknownBytes('unknown')
  const shared: ImageSpec = { id: 'shared-image', name: 'shared.png', bytes: original }
  const duplicateShared: ImageSpec = { id: 'shared-image', name: 'shared.jpg', bytes: duplicate }
  const motionImage: ImageSpec = { id: 'motion-image', name: 'motion.gif', bytes: motion }
  const unknownImage: ImageSpec = { id: 'unknown-image', name: 'unknown.bin', bytes: unknown }
  const bytes = archiveOf(
    [
      { id: 'session-a', json: sessionJson('session-a', [shared]) },
      { id: 'session-b', json: sessionJson('session-b', [duplicateShared, motionImage]) },
      { id: 'session-c', json: sessionJson('session-c', [unknownImage]) },
    ],
    [
      { sessionId: 'session-a', image: shared },
      { sessionId: 'session-b', image: duplicateShared },
      { sessionId: 'session-b', image: motionImage },
      { sessionId: 'session-c', image: unknownImage },
    ]
  )
  const { recorder, calls } = createRecorder()
  const progress: Array<[number, number]> = []

  await importWithoutIndexedDB(bytes, recorder, progress)

  assert.deepEqual(
    calls.map((call) => call.kind),
    ['files', 'sessions', 'types']
  )
  const saved = fileCalls(calls)[0].files
  assert.deepEqual(
    saved.map((file) => file.id),
    ['shared-image', 'motion-image', 'unknown-image']
  )
  assert.deepEqual(saved[0].bytes, original)
  assert.notDeepEqual(saved[0].bytes, duplicate)
  assert.deepEqual(
    saved.map((file) => file.type),
    ['image/png', 'image/gif', '']
  )
  assert.deepEqual(
    sessionCalls(calls).map((call) => call.ids),
    [['session-a', 'session-b', 'session-c']]
  )
  const typesCall = typeCalls(calls)[0]
  assert.deepEqual(typesCall.types, [
    ['shared-image', 'image/png'],
    ['motion-image', 'image/gif'],
    ['unknown-image', ''],
  ])
  assert.deepEqual([...typesCall.targets].sort(), ['session-a', 'session-b'])
  assert.equal(typesCall.targets.includes('session-c'), false)
  assert.deepEqual(progress, [
    [0, 3],
    [3, 3],
  ])
})
