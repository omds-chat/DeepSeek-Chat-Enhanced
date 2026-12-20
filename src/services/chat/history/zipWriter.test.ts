/**
 * 离线用例：ZIP 写入与项目读取器往返、路径与容量校验、流式读取与取消释放路径。
 * 归档全部由内存 Blob 构造，真实写入后交给 readArchive/readEntry 或 unzipSync 验证。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { unzipSync } from 'fflate'
import { readArchive, readEntry, skipEntry } from './zipReader.js'
import { ArchiveLimitError, writeArchive } from './zipWriter.js'

const encoder = new TextEncoder()

const bytesOf = (text: string): Uint8Array<ArrayBuffer> => encoder.encode(text)

const blobOf = (text: string): Blob => new Blob([bytesOf(text)])

const assertInvalidEntry = async (action: () => Promise<unknown>, message?: string): Promise<void> => {
  await assert.rejects(
    action,
    (error: unknown) => {
      assert.ok(error instanceof Error, message)
      assert.equal(error.name, 'Error', message)
      assert.equal(error.message, 'Invalid history archive entry', message)
      return true
    },
    message
  )
}

const assertLimit = async (action: () => Promise<unknown>, message?: string): Promise<void> => {
  await assert.rejects(action, (error: unknown) => {
    assert.ok(error instanceof ArchiveLimitError, message)
    assert.equal(error.name, 'ArchiveLimitError', message)
    assert.equal(error.message, 'History archive requires unsupported ZIP64 fields', message)
    return true
  }, message)
}

const bytesOfArchive = async (archive: Blob): Promise<Uint8Array<ArrayBuffer>> =>
  new Uint8Array(await archive.arrayBuffer()) as Uint8Array<ArrayBuffer>

const filesOfArchive = async (archive: Blob): Promise<Record<string, Uint8Array>> =>
  unzipSync(await bytesOfArchive(archive))

const collectFile = async (archive: Blob): Promise<{ path: string; text: string }[]> => {
  const result: { path: string; text: string }[] = []
  for await (const entry of readArchive(new File([archive], 'history.zip'))) {
    result.push({ path: entry.path, text: await (await readEntry(entry)).text() })
  }
  return result
}

const findCentralDirectory = (bytes: Uint8Array): number => {
  for (let offset = bytes.length - 22; offset >= 0; offset--) {
    if (
      bytes[offset] === 0x50 &&
      bytes[offset + 1] === 0x4b &&
      bytes[offset + 2] === 0x01 &&
      bytes[offset + 3] === 0x02
    ) {
      return offset
    }
  }
  return -1
}

test('writeArchive 写入单条 STORE 条目，名称、NFC、时间与类型均可读回', async () => {
  const archive = await writeArchive([{ name: 'cafe\u0301.txt', blob: blobOf('single payload') }])
  const files = await filesOfArchive(archive)
  assert.deepEqual(Object.keys(files), ['caf\u00e9.txt'])
  assert.equal(new TextDecoder().decode(files['caf\u00e9.txt']), 'single payload')

  const bytes = await bytesOfArchive(archive)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  assert.equal(view.getUint32(0, true), 0x04034b50)
  assert.equal(view.getUint16(6, true), 0x808)
  assert.equal(view.getUint16(8, true), 0)
  assert.equal(view.getUint16(10, true), 0)
  assert.equal(view.getUint16(12, true), 0x21)
  assert.equal(archive.type, 'application/zip')
  const central = findCentralDirectory(bytes)
  assert.ok(central > 0)
  assert.equal(new TextDecoder().decode(bytes.subarray(central + 46, central + 55)), 'caf\u00e9.txt')
})

test('writeArchive 保留多条目顺序，接受中文、空格与点文件名以及空 Blob', async () => {
  const specs: [string, string][] = [
    ['manifest.json', '{"export_format_version":3}'],
    ['chat_sessions/s1.json', '{"id":"s1"}'],
    ['chat_sessions/s_files/中文 名.称.png', 'image bytes'],
    ['资料/空 文件.txt', ''],
  ]
  const archive = await writeArchive(specs.map(([name, text]) => ({ name, blob: blobOf(text) })))
  const files = await filesOfArchive(archive)
  assert.deepEqual(Object.keys(files), specs.map(([name]) => name))
  for (const [name, text] of specs) {
    assert.equal(new TextDecoder().decode(files[name]), text, name)
  }
  assert.deepEqual(await collectFile(archive), specs.map(([name, text]) => ({ path: name, text })))
})

test('writeArchive 拒绝空名称、反斜杠、NUL、盘符、空段及点段', async () => {
  const invalidPaths = [
    '',
    'dir\\file.txt',
    'nul\0file.txt',
    'C:/drive.txt',
    'z:relative.txt',
    'a//b.txt',
    '/absolute.txt',
    './a.txt',
    'a/./b.txt',
    '..',
    '../escape.txt',
    'a/../b.txt',
    'dir//',
  ]
  for (const name of invalidPaths) {
    await assertInvalidEntry(() => writeArchive([{ name, blob: blobOf('x') }]), JSON.stringify(name))
  }
})

test('writeArchive 拒绝 NFC 后重名、重复路径与孤立代理项', async () => {
  await assertInvalidEntry(() =>
    writeArchive([
      { name: 'caf\u00e9.txt', blob: blobOf('first') },
      { name: 'cafe\u0301.txt', blob: blobOf('second') },
    ])
  )
  await assertInvalidEntry(() =>
    writeArchive([
      { name: 'same.txt', blob: blobOf('first') },
      { name: 'same.txt', blob: blobOf('second') },
    ])
  )
  for (const name of ['\ud800.txt', 'folder/\udfff']) {
    await assertInvalidEntry(() => writeArchive([{ name, blob: blobOf('x') }]), JSON.stringify(name))
  }
})

test('writeArchive 的名称字节数在 0xffff 边界按限制校验', async () => {
  const atLimit = 'n'.repeat(0xffff)
  const overLimit = `${'n'.repeat(0xffff)}.txt`
  assert.equal(bytesOf(atLimit).length, 0xffff)
  assert.equal(bytesOf(overLimit).length, 0x10003)

  const archive = await writeArchive([{ name: atLimit, blob: new Blob() }])
  const bytes = await bytesOfArchive(archive)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const central = findCentralDirectory(bytes)
  assert.equal(view.getUint16(26, true), 0xffff)
  assert.equal(view.getUint16(central + 28, true), 0xffff)
  assert.equal(new TextDecoder().decode(bytes.subarray(central + 46, central + 46 + 0xffff)), atLimit)
  assert.deepEqual(Object.keys(await filesOfArchive(archive)), [atLimit])
  await assertLimit(() => writeArchive([{ name: overLimit, blob: new Blob() }]))
})

test('writeArchive 在条目数达到 ZIP64_COUNT 时抛出 ArchiveLimitError', async () => {
  const entries = Array.from({ length: 0xffff }, (_, index) => ({
    name: `entry-${index.toString().padStart(5, '0')}.txt`,
    blob: new Blob(),
  }))
  await assertLimit(() => writeArchive(entries))
})

test('writeArchive 在 blob.size 达到 ZIP64_SIZE 时抛出 ArchiveLimitError', async () => {
  const huge = { size: 0xffffffff, stream: () => new ReadableStream() } as Blob
  await assertLimit(() => writeArchive([{ name: 'huge.bin', blob: huge }]))
})

const chunkedBlob = (parts: Uint8Array<ArrayBuffer>[]): Blob => {
  let cursor = 0
  const blob = new Blob(parts)
  blob.stream = () => {
    return new ReadableStream<Uint8Array<ArrayBuffer>>({
      pull(controller: ReadableStreamDefaultController<Uint8Array<ArrayBuffer>>) {
        if (cursor >= parts.length) {
          controller.close()
          return
        }
        const part = parts[cursor++]
        controller.enqueue(new Uint8Array(part))
      },
    })
  }
  return blob
}

test('writeArchive 跨多个 reader 分块写入，结束时流已读完', async () => {
  const parts = [bytesOf('first '), bytesOf('second '), bytesOf('third')]
  const blob = chunkedBlob(parts)
  const archive = await writeArchive([{ name: 'chunked.txt', blob }])
  assert.equal(new TextDecoder().decode((await filesOfArchive(archive))['chunked.txt']), 'first second third')
})

test('writeArchive 的 reader 读到不足与超量数据时拒绝', async () => {
  const short = chunkedBlob([])
  Object.defineProperty(short, 'size', { value: 1 })
  await assertInvalidEntry(() => writeArchive([{ name: 'short.txt', blob: short }]))

  const extra = chunkedBlob([bytesOf('a'), bytesOf('b')])
  Object.defineProperty(extra, 'size', { value: 1 })
  await assertInvalidEntry(() => writeArchive([{ name: 'extra.txt', blob: extra }]))
})

test('writeArchive 的 reader 读取失败时释放 reader 锁', async () => {
  const released: string[] = []
  const blob = new Blob([bytesOf('ignored')]) as Blob & {
    stream: () => ReadableStream<Uint8Array<ArrayBuffer>>
  }
  blob.stream = () =>
    new ReadableStream<Uint8Array<ArrayBuffer>>({
      pull(controller) {
        controller.error(new Error('reader failure'))
      },
    })
  const originalReleaseLock = ReadableStreamDefaultReader.prototype.releaseLock
  ReadableStreamDefaultReader.prototype.releaseLock = function (this: ReadableStreamDefaultReader) {
    released.push('released')
    originalReleaseLock.call(this)
  }
  try {
    await assert.rejects(
      () => writeArchive([{ name: 'broken.txt', blob }]),
      (error: unknown) => {
        assert.ok(error instanceof Error)
        assert.equal(error.message, 'reader failure')
        return true
      }
    )
  } finally {
    ReadableStreamDefaultReader.prototype.releaseLock = originalReleaseLock
  }
  assert.deepEqual(released, ['released'])
})

test('writeArchive 写入的条目可由 readArchive 分块读取、跳过与重复遍历', async () => {
  const payload = new Uint8Array(700 * 1024)
  for (let index = 0; index < payload.length; index++) {
    payload[index] = index & 0xff
  }
  const parts: Uint8Array<ArrayBuffer>[] = []
  for (let offset = 0; offset < payload.length; offset += 8192) {
    parts.push(payload.subarray(offset, offset + 8192))
  }
  const blob = chunkedBlob(parts)
  const archive = await writeArchive([
    { name: 'large/stream.bin', blob },
    { name: 'tail.txt', blob: blobOf('tail') },
  ])
  const file = new File([archive], 'history.zip')

  const first: string[] = []
  let chunkCount = 0
  for await (const entry of readArchive(file)) {
    if (entry.path === 'large/stream.bin') {
      assert.equal(entry.size, payload.length)
      for await (const chunk of entry.stream) {
        chunkCount++
        assert.ok(chunk.length <= 256 * 1024)
      }
      continue
    }
    first.push(await (await readEntry(entry)).text())
  }
  assert.equal(chunkCount, 3)
  assert.deepEqual(first, ['tail'])

  const second: string[] = []
  for await (const entry of readArchive(file)) {
    await skipEntry(entry)
    second.push(entry.path)
  }
  assert.deepEqual(second, ['large/stream.bin', 'tail.txt'])
})
