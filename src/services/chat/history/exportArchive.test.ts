/**
 * 离线用例：归档导出编排通过注入的 loadFile 读取内存原件，验证 ZIP 条目顺序与图片写出规则。
 * 会话全部由内存对象构造，不访问 IndexedDB；生成的 ZIP 由项目读取器解析。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AssistantMessage, FileAttachment, Session, UserMessage } from '../types.js'
import { EXPORT_FORMAT_VERSION, type FileEntry, type SessionFile, type SessionIndexEntry } from './format.js'
import { INDEX_PATH, MANIFEST_PATH, USER_PATH, imagePath, sessionPath } from './paths.js'
import { readArchive, readEntry } from './zipReader.js'

const host = globalThis as unknown as Record<string, unknown>
host.__API_ORIGIN__ = 'https://api.example.com'

type ExportDeps = NonNullable<Parameters<typeof import('./exportArchive.js')['exportArchive']>[1]>
type Bytes = Uint8Array<ArrayBuffer>
type ReadEntry = { path: string; text: string; bytes: Bytes }

const { exportArchive } = await import('./exportArchive.js')

const T0 = Date.parse('2026-01-01T00:00:00.000Z')
const T1 = Date.parse('2026-01-01T00:00:01.000Z')
const T2 = Date.parse('2026-01-01T00:00:02.000Z')
const T3 = Date.parse('2026-01-01T00:00:03.000Z')
const T4 = Date.parse('2026-01-01T00:00:04.000Z')
const iso = (ms: number): string => new Date(ms).toISOString()
const encoder = new TextEncoder()
const bytesOf = (text: string): Bytes => encoder.encode(text) as Bytes

const user = (
  id: string,
  content: string,
  files: FileAttachment[],
  createdAt: number
): UserMessage => ({ id, role: 'user', content, files, createdAt })

const reply = (id: string, createdAt: number): AssistantMessage => ({
  id,
  role: 'assistant',
  createdAt,
  model: null,
  prefix: false,
  status: 'done',
  stopReason: 'end_turn',
  blocks: [{ type: 'text', text: `answer ${id}` }],
})

const sessionOf = (
  id: string,
  title: string,
  messages: (UserMessage | AssistantMessage)[]
): Session => ({ id, title, createdAt: T0, updatedAt: T4, messages })

const attachment = (id: string, name: string, isImage: boolean): FileAttachment => ({
  id,
  serverId: null,
  name,
  size: 32,
  isImage,
  mimeType: isImage ? 'image/png' : 'application/pdf',
})

const fileEntryOf = (session: Session, id: string): FileEntry => {
  const message = session.messages.find(
    (item) => item.role === 'user' && item.files.some((file) => file.id === id)
  )
  if (!message || message.role !== 'user') {
    throw new Error(`missing attachment ${id}`)
  }
  const file = message.files.find((item) => item.id === id)
  if (!file) {
    throw new Error(`missing attachment ${id}`)
  }
  return {
    id,
    file_name: file.name,
    file_size: file.size,
    token_usage: null,
    inserted_at: iso(message.createdAt),
    export_path: imagePath(session.id, id, file.name),
    is_image: file.isImage,
    width: null,
    height: null,
  }
}

const headersOf = (sessionId: string) => ({
  id: sessionId,
  title: `Title ${sessionId}`,
  pinned: false,
  inserted_at: iso(T0),
  updated_at: iso(T4),
})

const createDeps = (originals: Record<string, string | undefined>) => {
  const calls = new Map<string, number>()
  const deps: ExportDeps = {
    async loadFile(id) {
      calls.set(id, (calls.get(id) ?? 0) + 1)
      const value = originals[id]
      return value === undefined ? undefined : new Blob([bytesOf(value)])
    },
  }
  return {
    deps,
    get calls(): [string, number][] {
      return [...calls]
    },
  }
}

const exportWithoutIndexedDB = async (
  sessions: Iterable<Session> | AsyncIterable<Session>,
  deps: ExportDeps
): Promise<Blob> => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')
  let touched = false
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    get() {
      touched = true
      throw new Error('Injected export must not access IndexedDB')
    },
  })
  try {
    const archive = await exportArchive(sessions, deps)
    assert.equal(touched, false)
    return archive
  } finally {
    if (original) {
      Object.defineProperty(globalThis, 'indexedDB', original)
    } else {
      Reflect.deleteProperty(globalThis, 'indexedDB')
    }
  }
}

const readAll = async (archive: Blob): Promise<ReadEntry[]> => {
  const entries: ReadEntry[] = []
  for await (const entry of readArchive(new File([archive], 'history.zip'))) {
    const blob = await readEntry(entry)
    entries.push({
      path: entry.path,
      text: await blob.text(),
      bytes: new Uint8Array(await blob.arrayBuffer()) as Bytes,
    })
  }
  return entries
}

const textOf = async (entries: ReadEntry[], path: string): Promise<string> => {
  const entry = entries.find((item) => item.path === path)
  assert.ok(entry, `missing archive entry ${path}`)
  return entry.text
}

const bytesOfEntry = async (entries: ReadEntry[], path: string): Promise<Bytes> => {
  const entry = entries.find((item) => item.path === path)
  assert.ok(entry, `missing archive entry ${path}`)
  return entry.bytes
}

test('exportArchive 写入首条 manifest、按输入顺序写会话与索引，且不写 user.json', async () => {
  const first = sessionOf('session-1', 'First', [user('u1', 'first', [], T0)])
  const second = sessionOf('session-2', 'Second', [user('u2', 'second', [], T1)])
  const recorder = createDeps({})

  const archive = await exportWithoutIndexedDB([first, second], recorder.deps)
  const entries = await readAll(archive)
  const paths = entries.map((entry) => entry.path)

  assert.deepEqual(paths, [
    MANIFEST_PATH,
    sessionPath(first.id),
    sessionPath(second.id),
    INDEX_PATH,
  ])
  assert.deepEqual(JSON.parse(await textOf(entries, MANIFEST_PATH)), {
    export_format_version: EXPORT_FORMAT_VERSION,
  })
  assert.deepEqual(recorder.calls, [])
  assert.equal(entries.some((entry) => entry.path === USER_PATH), false)
  assert.deepEqual(
    JSON.parse(await textOf(entries, sessionPath(first.id))) as SessionFile,
    {
      ...headersOf(first.id),
      title: first.title,
      current_message_id: 1,
      messages: [
        {
          id: 1,
          parent_id: null,
          role: 'USER',
          status: 'FINISHED',
          thinking_enabled: false,
          search_enabled: false,
          accumulated_token_usage: 0,
          inserted_at: iso(T0),
          fragments: [{ type: 'REQUEST', content: 'first' }],
        },
      ],
    }
  )
  assert.deepEqual(JSON.parse(await textOf(entries, INDEX_PATH)), [
    { ...headersOf(first.id), title: first.title, message_count: 1 },
    { ...headersOf(second.id), title: second.title, message_count: 1 },
  ] satisfies SessionIndexEntry[])
})

test('exportArchive 接受 AsyncIterable，index 位于会话 JSON 之后图片之前，图片按会话各写一份', async () => {
  const local = attachment('image-local', 'local.png', true)
  const shared = attachment('image-shared', 'shared.png', true)
  const missing = attachment('image-missing', 'missing.png', true)
  const document = attachment('doc-remote', 'notes.pdf', false)
  const first = sessionOf('session-a', 'First', [
    user('u-a', 'first', [local, shared], T0),
    reply('a-a', T1),
  ])
  const second = sessionOf('session-b', 'Second', [
    user('u-b', 'second', [shared, missing, document], T2),
    reply('a-b', T3),
  ])
  const recorder = createDeps({
    [local.id]: 'local-image-bytes',
    [shared.id]: 'shared-image-bytes',
    [document.id]: 'document bytes must not be loaded',
  })
  async function* source(): AsyncGenerator<Session> {
    yield first
    yield second
  }

  const archive = await exportWithoutIndexedDB(source(), recorder.deps)
  const entries = await readAll(archive)
  const paths = entries.map((entry) => entry.path)
  const localPath = imagePath(first.id, local.id, local.name)
  const sharedFirstPath = imagePath(first.id, shared.id, shared.name)
  const sharedSecondPath = imagePath(second.id, shared.id, shared.name)

  assert.deepEqual(paths, [
    MANIFEST_PATH,
    sessionPath(first.id),
    sessionPath(second.id),
    INDEX_PATH,
    localPath,
    sharedFirstPath,
    sharedSecondPath,
  ])
  assert.ok(paths.indexOf(INDEX_PATH) > paths.indexOf(sessionPath(second.id)))
  assert.ok(paths.indexOf(INDEX_PATH) < paths.indexOf(localPath))
  assert.deepEqual(recorder.calls, [
    [local.id, 1],
    [shared.id, 1],
    [missing.id, 1],
  ])
  assert.deepEqual(await bytesOfEntry(entries, localPath), bytesOf('local-image-bytes'))
  assert.deepEqual(await bytesOfEntry(entries, sharedFirstPath), bytesOf('shared-image-bytes'))
  assert.deepEqual(await bytesOfEntry(entries, sharedSecondPath), bytesOf('shared-image-bytes'))
  assert.equal(paths.some((path) => path.includes(missing.id)), false)
  assert.equal(paths.some((path) => path.includes(document.id)), false)
  assert.equal(entries.some((entry) => entry.path === USER_PATH), false)

  const firstFile = JSON.parse(await textOf(entries, sessionPath(first.id))) as SessionFile
  const secondFile = JSON.parse(await textOf(entries, sessionPath(second.id))) as SessionFile
  const firstFragment = firstFile.messages[0].fragments.find((fragment) => fragment.type === 'FILE')
  const secondFragment = secondFile.messages[0].fragments.find((fragment) => fragment.type === 'FILE')
  assert.ok(firstFragment && firstFragment.type === 'FILE')
  assert.ok(secondFragment && secondFragment.type === 'FILE')
  assert.deepEqual(firstFragment.files, [
    fileEntryOf(first, local.id),
    fileEntryOf(first, shared.id),
  ])
  assert.deepEqual(secondFragment.files, [
    fileEntryOf(second, shared.id),
    { ...fileEntryOf(second, missing.id), export_path: null },
    { ...fileEntryOf(second, document.id), export_path: null, is_image: false },
  ])
})
