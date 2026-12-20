/**
 * 离线用例：草稿组合与发送就绪规则、附件整批校验、非图片上传状态机与草稿生命周期。
 * 用内存 Response 替换全局 fetch，不访问网络或 IndexedDB；构建期 __API_ORIGIN__、
 * localStorage 与 navigator 按 settings.test.ts 的方式安装并在结束后还原。
 */
import assert from 'node:assert/strict'
import { after, afterEach, beforeEach, test } from 'node:test'
import type { LinkedMessage } from '../../i18n/index.js'
import type { UploadTask } from '../attachments.js'
import type { DraftAttachment } from './drafts.js'

const SESSION = 'draft-session'
const OTHER_SESSION = 'other-session'
const API_KEY = 'sk-test'
const API_ORIGIN = 'https://api.example.com'
const DELETE_FILES_URL = 'https://api-docs.deepseek.com/api/delete-file'
const MB = 1024 * 1024

type FetchCall = {
  url: string
  init: RequestInit | undefined
}

type ObservedUpload = {
  url: string
  method: string | undefined
  apiKey: string | null
  beta: string | null
  purpose: FormDataEntryValue | null
  fileName: string | null
  content: string | null
}

const createStorage = (): Storage => {
  const entries = new Map<string, string>()
  return {
    get length() {
      return entries.size
    },
    clear: () => entries.clear(),
    getItem: (key) => entries.get(key) ?? null,
    key: (index) => Array.from(entries.keys())[index] ?? null,
    removeItem: (key) => entries.delete(key),
    setItem: (key, value) => {
      entries.set(key, String(value))
    },
  }
}

const restoreGlobal = (name: string, descriptor: PropertyDescriptor | undefined): void => {
  if (descriptor) {
    Object.defineProperty(globalThis, name, descriptor)
  } else {
    Reflect.deleteProperty(globalThis, name)
  }
}

const installRuntimeGlobals = (): void => {
  Object.defineProperty(globalThis, 'localStorage', {
    value: createStorage(),
    configurable: true,
    writable: true,
  })
  Object.defineProperty(globalThis, 'navigator', {
    value: { language: 'zh-CN' },
    configurable: true,
    writable: true,
  })
}

const originalApiOrigin = Object.getOwnPropertyDescriptor(globalThis, '__API_ORIGIN__')
const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
const originalFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch')

installRuntimeGlobals()
const host = globalThis as unknown as Record<string, unknown>
host.__API_ORIGIN__ = API_ORIGIN

const {
  addDraftFiles,
  clearAllDrafts,
  clearDraft,
  clearSentDraft,
  getDraft,
  prepareDraftMessage,
  removeDraftAttachment,
  retryDraftAttachment,
  setDraftText,
  useDrafts,
} = await import('./drafts.js')
const {
  MAX_COUNT,
  MAX_SIZE_MB,
  MAX_USER_DATA_SIZE_MB,
  cancelUpload,
  onUploadNotice,
  uploadAttachment,
  useUploads,
  validateFiles,
} = await import('../attachments.js')
const { useSettings } = await import('../settings.js')
const originalApiKey = useSettings.getState().apiKey

const fileOf = (name: string, type = 'text/plain', content = 'hello'): File =>
  new File([content], name, { type })

const sizedFile = (name: string, size: number, type = 'text/plain'): File => {
  const file = new File(['x'], name, { type })
  Object.defineProperty(file, 'size', { value: size, configurable: true })
  return file
}

const fileResponse = (id: string): Response =>
  new Response(JSON.stringify({ id }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })

const errorResponse = (status: number, message: string): Response =>
  new Response(JSON.stringify({ error: { message } }), {
    status,
    headers: { 'content-type': 'application/json' },
  })

const installFetch = (
  handler: (url: string, init: RequestInit | undefined) => Response | Promise<Response>
): FetchCall[] => {
  const calls: FetchCall[] = []
  const stub = async (
    input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1]
  ): Promise<Response> => {
    const url = typeof input === 'string' ? input : 'href' in input ? input.href : input.url
    calls.push({ url, init })
    return await handler(url, init)
  }
  globalThis.fetch = stub as typeof fetch
  return calls
}

const installAbortPendingFetch = () => {
  const signals: Array<AbortSignal | null | undefined> = []
  const calls = installFetch((_url, init) => {
    const signal = init?.signal
    signals.push(signal)
    return new Promise<Response>((_resolve, reject) => {
      const abort = () => reject(new DOMException('Aborted', 'AbortError'))
      if (signal?.aborted) {
        abort()
      } else {
        signal?.addEventListener('abort', abort, { once: true })
      }
    })
  })
  return { calls, signals }
}

const deferred = <T>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const nextTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

const waitForUploadTask = async (id: string, status: UploadTask['status']): Promise<UploadTask> => {
  for (let attempt = 0; attempt < 50; attempt++) {
    const task = useUploads.getState().tasks[id]
    if (task?.status === status) {
      return task
    }
    await nextTurn()
  }
  throw new Error(`upload task ${id} did not reach ${status}`)
}

const pendingResponse = (signal: AbortSignal | null | undefined): Promise<Response> =>
  new Promise<Response>((_resolve, reject) => {
    const abort = () => reject(new DOMException('Aborted', 'AbortError'))
    if (signal?.aborted) {
      abort()
    } else {
      signal?.addEventListener('abort', abort, { once: true })
    }
  })

const assertDeleteCall = (call: FetchCall | undefined, serverId: string) => {
  assert.ok(call)
  assert.equal(call.url, `${API_ORIGIN}/anthropic/v1/files/${encodeURIComponent(serverId)}`)
  assert.equal(call.init?.method, 'DELETE')
  const headers = new Headers(call.init?.headers)
  assert.equal(headers.get('x-api-key'), API_KEY)
  assert.equal(headers.get('anthropic-beta'), 'files-api-2025-04-14')
}

const rejectUnexpectedFetch = (async () => {
  throw new Error('unexpected fetch')
}) as typeof fetch

let notices: LinkedMessage[] = []
let stopNotices: (() => void) | undefined

beforeEach(() => {
  installRuntimeGlobals()
  useSettings.setState({ apiKey: API_KEY })
  useDrafts.setState({ drafts: new Map() })
  useUploads.setState({ tasks: {} })
  notices = []
  stopNotices = onUploadNotice((notice) => notices.push(notice))
  globalThis.fetch = rejectUnexpectedFetch
})

afterEach(() => {
  stopNotices?.()
  stopNotices = undefined
  useSettings.setState({ apiKey: originalApiKey })
  useDrafts.setState({ drafts: new Map() })
  useUploads.setState({ tasks: {} })
  restoreGlobal('fetch', originalFetch)
  restoreGlobal('localStorage', originalLocalStorage)
  restoreGlobal('navigator', originalNavigator)
})

after(() => {
  restoreGlobal('__API_ORIGIN__', originalApiOrigin)
})

test('prepareDraftMessage 对空草稿与仅空白文本返回 null', () => {
  assert.equal(prepareDraftMessage({ text: '', attachments: [] }, {}), null)
  assert.equal(prepareDraftMessage({ text: ' \n\t ', attachments: [] }, {}), null)
})

test('prepareDraftMessage 对空白文本和已完成附件返回空文本并交付文件', () => {
  const file = fileOf('note.txt', 'text/plain', 'abc')
  const draft = { text: '   ', attachments: [{ id: 'local-1', file, isImage: false }] }
  const result = prepareDraftMessage(draft, {
    'local-1': { status: 'done', serverId: 'file-api-1' },
  })
  assert.notEqual(result, null)
  assert.equal(result?.text, '')
  assert.equal(result?.files.length, 1)
  assert.equal(result?.files[0]?.blob, file)
})

test('prepareDraftMessage 返回 trim 后文本并映射附件全部字段', () => {
  const file = new File(['hello'], 'note.txt', { type: 'text/plain' })
  const draft = {
    text: '  hello draft  \n',
    attachments: [{ id: 'local-1', file, isImage: false }],
  }
  const result = prepareDraftMessage(draft, {
    'local-1': { status: 'done', serverId: 'file-api-9' },
  })
  assert.deepEqual(result, {
    text: 'hello draft',
    files: [
      {
        id: 'local-1',
        serverId: 'file-api-9',
        name: 'note.txt',
        size: 5,
        isImage: false,
        mimeType: 'text/plain',
        blob: file,
      },
    ],
  })
})

test('prepareDraftMessage 在任一附件未完成或缺少 serverId 时返回 null', () => {
  const file = fileOf('note.txt')
  const attachment = { id: 'local-1', file, isImage: false }
  const draft = { text: 'hello', attachments: [attachment] }
  const cases: ReadonlyArray<readonly [string, Record<string, UploadTask>]> = [
    ['uploading', { 'local-1': { status: 'uploading' } }],
    [
      'error',
      {
        'local-1': {
          status: 'error',
          error: { key: 'uploadFileStatusFailed' },
          retryable: false,
        },
      },
    ],
    ['missing task', {}],
    ['empty serverId', { 'local-1': { status: 'done', serverId: '' } }],
    ['missing serverId', { 'local-1': { status: 'done' } as unknown as UploadTask }],
  ]
  for (const [label, tasks] of cases) {
    assert.equal(prepareDraftMessage(draft, tasks), null, label)
  }
  const second = { ...attachment, id: 'local-2' }
  assert.equal(
    prepareDraftMessage(
      { text: 'hello', attachments: [attachment, second] },
      {
        'local-1': { status: 'done', serverId: 'file-api-1' },
        'local-2': { status: 'uploading' },
      }
    ),
    null
  )
})

test('validateFiles 拒绝不支持或无扩展名文件，且格式错误优先', () => {
  const oversizedTxt = sizedFile('huge.txt', MAX_USER_DATA_SIZE_MB * MB + 1)
  const unsupported = fileOf('payload.exe', 'application/octet-stream')
  assert.deepEqual(validateFiles([oversizedTxt, unsupported], MAX_COUNT), {
    key: 'uploadUnsupportedFormat',
  })
  assert.deepEqual(validateFiles([fileOf('README')], 0), { key: 'uploadUnsupportedFormat' })
  assert.equal(validateFiles([fileOf('README.TXT')], 0), null)
})

test('validateFiles 按 purpose 区分 32MB 与 64MB 上限，等于上限时放行', () => {
  assert.equal(MAX_USER_DATA_SIZE_MB, 32)
  assert.equal(MAX_SIZE_MB, 64)
  const userDataLimit = MAX_USER_DATA_SIZE_MB * MB
  const generalLimit = MAX_SIZE_MB * MB
  assert.equal(validateFiles([sizedFile('note.txt', userDataLimit, 'text/plain')], 0), null)
  assert.deepEqual(validateFiles([sizedFile('note.txt', userDataLimit + 1, 'text/plain')], 0), {
    key: 'uploadMaxMBSize',
    params: { size: MAX_USER_DATA_SIZE_MB },
  })
  assert.equal(validateFiles([sizedFile('slides.pdf', generalLimit, 'application/pdf')], 0), null)
  assert.deepEqual(
    validateFiles([sizedFile('slides.pdf', generalLimit + 1, 'application/pdf')], 0),
    { key: 'uploadMaxMBSize', params: { size: MAX_SIZE_MB } }
  )
  assert.deepEqual(validateFiles([sizedFile('photo.png', generalLimit + 1, 'image/png')], 0), {
    key: 'uploadMaxMBSize',
    params: { size: MAX_SIZE_MB },
  })
})

test('validateFiles 在 50 个总数边界放行，超量整批拒绝且大小错误优先', () => {
  assert.equal(MAX_COUNT, 50)
  const batch = (count: number) =>
    Array.from({ length: count }, (_, index) => fileOf(`note-${index}.txt`))
  assert.equal(validateFiles(batch(50), 0), null)
  assert.equal(validateFiles(batch(1), 49), null)
  assert.deepEqual(validateFiles(batch(51), 0), {
    key: 'uploadMaxFiles',
    params: { count: MAX_COUNT },
  })
  assert.deepEqual(validateFiles(batch(2), 49), {
    key: 'uploadMaxFiles',
    params: { count: MAX_COUNT },
  })
  const oversized = sizedFile('huge.txt', MAX_USER_DATA_SIZE_MB * MB + 1)
  assert.deepEqual(validateFiles([oversized], MAX_COUNT), {
    key: 'uploadMaxMBSize',
    params: { size: MAX_USER_DATA_SIZE_MB },
  })
})

test('uploadAttachment 上传非图片 .txt 成功并写入 done task 与 serverId', async () => {
  const observed: ObservedUpload[] = []
  const calls = installFetch(async (url, init) => {
    const body = init?.body
    if (!(body instanceof FormData)) {
      throw new Error('expected FormData')
    }
    const headers = new Headers(init?.headers)
    const sent = body.get('file')
    observed.push({
      url,
      method: init?.method,
      apiKey: headers.get('x-api-key'),
      beta: headers.get('anthropic-beta'),
      purpose: body.get('purpose'),
      fileName: sent instanceof File ? sent.name : null,
      content: sent instanceof File ? await sent.text() : null,
    })
    return fileResponse('file-api-test')
  })
  const file = fileOf('note.txt', 'text/plain', 'hello')
  const upload = uploadAttachment(API_KEY, 'local-1', file, 'note.txt', false)
  assert.deepEqual(useUploads.getState().tasks['local-1'], { status: 'uploading' })
  assert.equal(await upload, 'file-api-test')
  assert.deepEqual(useUploads.getState().tasks['local-1'], {
    status: 'done',
    serverId: 'file-api-test',
  })
  assert.equal(calls.length, 1)
  assert.deepEqual(observed, [
    {
      url: `${API_ORIGIN}/anthropic/v1/files`,
      method: 'POST',
      apiKey: API_KEY,
      beta: 'files-api-2025-04-14',
      purpose: 'user_data',
      fileName: 'note.txt',
      content: 'hello',
    },
  ])
})

test('uploadAttachment 将 500 记为服务器繁忙且可重试', async () => {
  const calls = installFetch(() => errorResponse(500, 'temporarily unavailable'))
  await assert.rejects(
    uploadAttachment(API_KEY, 'local-busy', fileOf('busy.txt'), 'busy.txt', false)
  )
  assert.deepEqual(useUploads.getState().tasks['local-busy'], {
    status: 'error',
    error: { key: 'uploadServerBusy' },
    retryable: true,
  })
  assert.equal(calls.length, 1)
  assert.equal(notices.length, 0)
})

test('uploadAttachment 将 400 解析失败记为不可重试的 uploadParseFailed', async () => {
  const calls = installFetch(() => errorResponse(400, 'You have uploaded an unsupported file'))
  await assert.rejects(
    uploadAttachment(API_KEY, 'local-parse', fileOf('parse.txt'), 'parse.txt', false)
  )
  assert.deepEqual(useUploads.getState().tasks['local-parse'], {
    status: 'error',
    error: { key: 'uploadParseFailed' },
    retryable: false,
  })
  assert.equal(calls.length, 1)
  assert.equal(notices.length, 0)
})

test('uploadAttachment 将 400 配额错误记为通用失败并按类型触发上传提示', async () => {
  const cases: ReadonlyArray<{ message: string; expected: LinkedMessage }> = [
    {
      message: 'User file count limit exceeded: limit 20 files are allowed',
      expected: {
        type: 'error',
        key: 'uploadFileCountLimit',
        params: { limit: '20' },
        link: { key: 'uploadDeleteFiles', href: DELETE_FILES_URL },
      },
    },
    {
      message: 'User storage quota exceeded across all sub keys, limit 1024.5 GB',
      expected: {
        type: 'error',
        key: 'uploadStorageLimit',
        params: { limit: '1024.5' },
        link: { key: 'uploadDeleteFiles', href: DELETE_FILES_URL },
      },
    },
  ]
  for (const [index, item] of cases.entries()) {
    notices.length = 0
    const name = `quota-${index}.txt`
    installFetch(() => errorResponse(400, item.message))
    const id = `local-quota-${index}`
    await assert.rejects(uploadAttachment(API_KEY, id, fileOf(name), name, false))
    assert.deepEqual(useUploads.getState().tasks[id], {
      status: 'error',
      error: { key: 'uploadFileStatusFailed' },
      retryable: false,
    })
    assert.deepEqual(notices, [item.expected])
  }
})

test('cancelUpload 中止进行中的非图片上传并清空 task', async () => {
  const { calls, signals } = installAbortPendingFetch()
  const upload = uploadAttachment(
    API_KEY,
    'local-cancel',
    fileOf('cancel.txt'),
    'cancel.txt',
    false
  )
  assert.equal(calls.length, 1)
  assert.deepEqual(useUploads.getState().tasks['local-cancel'], { status: 'uploading' })
  assert.equal(signals[0]?.aborted, false)
  cancelUpload('local-cancel')
  assert.equal(signals[0]?.aborted, true)
  assert.equal(useUploads.getState().tasks['local-cancel'], undefined)
  await assert.rejects(upload)
  await nextTurn()
  assert.equal(useUploads.getState().tasks['local-cancel'], undefined)
  assert.equal(notices.length, 0)
})

test('addDraftFiles 校验失败时整批不添加、不发起上传并保留原草稿', () => {
  const calls = installFetch(() => fileResponse('unexpected'))
  setDraftText(SESSION, 'keep me')
  const valid = fileOf('valid.txt')
  const unsupported = fileOf('payload.exe', 'application/octet-stream')
  assert.deepEqual(addDraftFiles(SESSION, [valid, unsupported], API_KEY), {
    key: 'uploadUnsupportedFormat',
  })
  const oversized = sizedFile('huge.txt', MAX_USER_DATA_SIZE_MB * MB + 1)
  assert.deepEqual(addDraftFiles(SESSION, [oversized], API_KEY), {
    key: 'uploadMaxMBSize',
    params: { size: MAX_USER_DATA_SIZE_MB },
  })
  assert.equal(addDraftFiles(SESSION, [], API_KEY), null)
  assert.equal(calls.length, 0)
  assert.deepEqual(getDraft(SESSION), { text: 'keep me', attachments: [] })
  assert.deepEqual(useUploads.getState().tasks, {})
})

test('addDraftFiles 校验通过后加入全部附件并等待非图片上传完成', async () => {
  const serverIds = ['file-api-1', 'file-api-2'] as const
  let index = 0
  const calls = installFetch(() => fileResponse(serverIds[index++] ?? 'file-api-extra'))
  setDraftText(SESSION, '  hello  ')
  const files = [
    fileOf('first.txt', 'text/plain', 'first'),
    fileOf('second.md', 'text/markdown', 'second'),
  ]
  assert.equal(addDraftFiles(SESSION, files, API_KEY), null)
  const draft = getDraft(SESSION)
  assert.equal(draft.text, '  hello  ')
  assert.equal(draft.attachments.length, 2)
  assert.equal(new Set(draft.attachments.map((item) => item.id)).size, 2)
  for (const [fileIndex, attachment] of draft.attachments.entries()) {
    assert.equal(attachment.file, files[fileIndex])
    assert.equal(attachment.isImage, false)
    assert.equal(attachment.id.length > 0, true)
    assert.deepEqual(useUploads.getState().tasks[attachment.id], { status: 'uploading' })
  }
  assert.equal(calls.length, 2)
  for (const [fileIndex, attachment] of draft.attachments.entries()) {
    assert.deepEqual(await waitForUploadTask(attachment.id, 'done'), {
      status: 'done',
      serverId: serverIds[fileIndex],
    })
  }
  assert.equal(calls.length, 2)
})

test('retryDraftAttachment 在附件已有进行中上传时不重复 fetch', async () => {
  const pending = deferred<Response>()
  const calls = installFetch(() => pending.promise)
  let attachment: DraftAttachment | undefined
  try {
    assert.equal(addDraftFiles(SESSION, [fileOf('retry.txt')], API_KEY), null)
    attachment = getDraft(SESSION).attachments[0]
    assert.ok(attachment)
    assert.equal(calls.length, 1)
    assert.deepEqual(useUploads.getState().tasks[attachment.id], { status: 'uploading' })
    retryDraftAttachment(SESSION, attachment.id, API_KEY)
    retryDraftAttachment(SESSION, 'missing-id', API_KEY)
    assert.equal(calls.length, 1)
  } finally {
    pending.resolve(fileResponse('file-api-retry'))
    await nextTurn()
  }
  assert.ok(attachment)
  assert.deepEqual(await waitForUploadTask(attachment.id, 'done'), {
    status: 'done',
    serverId: 'file-api-retry',
  })
  assert.equal(calls.length, 1)
})

test('retryDraftAttachment 在上传失败后重新上传并写入 done task', async () => {
  let attempt = 0
  const calls = installFetch(() => {
    attempt += 1
    return attempt === 1 ? errorResponse(500, 'busy') : fileResponse('file-api-retried')
  })
  assert.equal(addDraftFiles(SESSION, [fileOf('retry-after-error.txt')], API_KEY), null)
  const attachment = getDraft(SESSION).attachments[0]
  assert.ok(attachment)
  assert.deepEqual(await waitForUploadTask(attachment.id, 'error'), {
    status: 'error',
    error: { key: 'uploadServerBusy' },
    retryable: true,
  })
  assert.equal(calls.length, 1)
  await nextTurn()
  retryDraftAttachment(SESSION, attachment.id, API_KEY)
  assert.deepEqual(await waitForUploadTask(attachment.id, 'done'), {
    status: 'done',
    serverId: 'file-api-retried',
  })
  assert.equal(calls.length, 2)
  assert.equal(notices.length, 0)
})

test('removeDraftAttachment 只取消指定上传并在草稿清空时移除记录', async () => {
  const { calls, signals } = installAbortPendingFetch()
  const files = [fileOf('keep.txt'), fileOf('drop.txt')]
  assert.equal(addDraftFiles(SESSION, files, API_KEY), null)
  const first = getDraft(SESSION).attachments[0]
  const second = getDraft(SESSION).attachments[1]
  assert.ok(first)
  assert.ok(second)
  assert.equal(calls.length, 2)
  removeDraftAttachment(SESSION, 'missing-id')
  assert.equal(calls.length, 2)
  assert.equal(signals[0]?.aborted, false)
  assert.equal(signals[1]?.aborted, false)
  removeDraftAttachment(SESSION, first.id)
  assert.equal(signals[0]?.aborted, true)
  assert.equal(signals[1]?.aborted, false)
  assert.equal(useUploads.getState().tasks[first.id], undefined)
  assert.deepEqual(useUploads.getState().tasks[second.id], { status: 'uploading' })
  assert.deepEqual(
    getDraft(SESSION).attachments.map((item) => item.id),
    [second.id]
  )
  assert.equal(useDrafts.getState().drafts.has(SESSION), true)
  await nextTurn()
  assert.equal(useUploads.getState().tasks[first.id], undefined)
  removeDraftAttachment(SESSION, second.id)
  assert.equal(signals[1]?.aborted, true)
  assert.deepEqual(useUploads.getState().tasks, {})
  assert.deepEqual(getDraft(SESSION), { text: '', attachments: [] })
  assert.equal(useDrafts.getState().drafts.has(SESSION), false)
  await nextTurn()
  assert.deepEqual(useUploads.getState().tasks, {})
  assert.equal(notices.length, 0)
})

test('clearDraft 取消目标会话全部上传并保留其它会话草稿', async () => {
  const { signals } = installAbortPendingFetch()
  setDraftText(SESSION, 'draft text')
  assert.equal(addDraftFiles(SESSION, [fileOf('a.txt'), fileOf('b.txt')], API_KEY), null)
  assert.equal(addDraftFiles(OTHER_SESSION, [fileOf('c.txt')], API_KEY), null)
  const first = getDraft(SESSION).attachments[0]
  const second = getDraft(SESSION).attachments[1]
  const other = getDraft(OTHER_SESSION).attachments[0]
  assert.ok(first)
  assert.ok(second)
  assert.ok(other)
  assert.equal(signals.length, 3)
  clearDraft(SESSION)
  assert.equal(signals[0]?.aborted, true)
  assert.equal(signals[1]?.aborted, true)
  assert.equal(signals[2]?.aborted, false)
  assert.equal(useUploads.getState().tasks[first.id], undefined)
  assert.equal(useUploads.getState().tasks[second.id], undefined)
  assert.deepEqual(useUploads.getState().tasks[other.id], { status: 'uploading' })
  assert.deepEqual(getDraft(SESSION), { text: '', attachments: [] })
  assert.equal(useDrafts.getState().drafts.has(SESSION), false)
  assert.deepEqual(
    getDraft(OTHER_SESSION).attachments.map((item) => item.id),
    [other.id]
  )
  await nextTurn()
  assert.equal(useUploads.getState().tasks[first.id], undefined)
  assert.equal(useUploads.getState().tasks[second.id], undefined)
  clearDraft(OTHER_SESSION)
  assert.equal(signals[2]?.aborted, true)
  assert.deepEqual(useUploads.getState().tasks, {})
  assert.equal(useDrafts.getState().drafts.size, 0)
  await nextTurn()
  assert.equal(notices.length, 0)
})

test('clearAllDrafts 取消所有会话附件上传并清空全部草稿与任务', async () => {
  const { signals } = installAbortPendingFetch()
  setDraftText('text-session', 'just text')
  assert.equal(addDraftFiles(SESSION, [fileOf('a.txt')], API_KEY), null)
  assert.equal(addDraftFiles(OTHER_SESSION, [fileOf('b.txt')], API_KEY), null)
  assert.equal(signals.length, 2)
  assert.equal(useDrafts.getState().drafts.size, 3)
  assert.equal(Object.keys(useUploads.getState().tasks).length, 2)
  clearAllDrafts()
  assert.equal(signals[0]?.aborted, true)
  assert.equal(signals[1]?.aborted, true)
  assert.equal(useDrafts.getState().drafts.size, 0)
  assert.deepEqual(useUploads.getState().tasks, {})
  await nextTurn()
  assert.deepEqual(useUploads.getState().tasks, {})
  assert.equal(notices.length, 0)
})

test('setDraftText 原样保存文本并在清空后移除草稿，clearSentDraft 仅清空目标会话', () => {
  assert.deepEqual(getDraft(SESSION), { text: '', attachments: [] })
  setDraftText(SESSION, '  hello  ')
  assert.equal(getDraft(SESSION).text, '  hello  ')
  setDraftText(SESSION, '')
  assert.equal(useDrafts.getState().drafts.has(SESSION), false)
  setDraftText(SESSION, 'to send')
  setDraftText(OTHER_SESSION, 'keep')
  clearSentDraft(SESSION)
  assert.deepEqual(getDraft(SESSION), { text: '', attachments: [] })
  assert.equal(useDrafts.getState().drafts.has(SESSION), false)
  assert.equal(getDraft(OTHER_SESSION).text, 'keep')
  clearSentDraft('missing-session')
  assert.equal(getDraft(OTHER_SESSION).text, 'keep')
})

test('removeDraftAttachment 对已上传完成的附件发送 DELETE 并清理草稿', async () => {
  const calls = installFetch((_url, init) =>
    init?.method === 'DELETE'
      ? new Response(null, { status: 200 })
      : fileResponse('file-api-removed')
  )
  assert.equal(addDraftFiles(SESSION, [fileOf('remove-done.txt')], API_KEY), null)
  const attachment = getDraft(SESSION).attachments[0]
  assert.ok(attachment)
  assert.deepEqual(await waitForUploadTask(attachment.id, 'done'), {
    status: 'done',
    serverId: 'file-api-removed',
  })
  assert.equal(calls.length, 1)
  removeDraftAttachment(SESSION, attachment.id)
  await nextTurn()
  assert.equal(calls.length, 2)
  assertDeleteCall(calls[1], 'file-api-removed')
  assert.deepEqual(useUploads.getState().tasks, {})
  assert.deepEqual(getDraft(SESSION), { text: '', attachments: [] })
  assert.equal(useDrafts.getState().drafts.has(SESSION), false)
  removeDraftAttachment(SESSION, attachment.id)
  clearDraft(SESSION)
  clearAllDrafts()
  await nextTurn()
  assert.equal(calls.length, 2)
  assert.equal(notices.length, 0)
})

test('DELETE 返回错误或网络异常时仍完成本地清理且不产生未处理拒绝', async () => {
  const unhandled: unknown[] = []
  const onUnhandled = (reason: unknown) => {
    unhandled.push(reason)
  }
  process.on('unhandledRejection', onUnhandled)
  try {
    const cases: ReadonlyArray<{ label: string; onDelete: () => Response }> = [
      { label: 'HTTP 500', onDelete: () => errorResponse(500, 'delete failed') },
      {
        label: 'network error',
        onDelete: () => {
          throw new TypeError('network down')
        },
      },
    ]
    for (const [index, item] of cases.entries()) {
      useDrafts.setState({ drafts: new Map() })
      useUploads.setState({ tasks: {} })
      const serverId = `file-api-delete-fails-${index}`
      const calls = installFetch((_url, init) =>
        init?.method === 'DELETE' ? item.onDelete() : fileResponse(serverId)
      )
      assert.equal(addDraftFiles(SESSION, [fileOf(`delete-fails-${index}.txt`)], API_KEY), null)
      const attachment = getDraft(SESSION).attachments[0]
      assert.ok(attachment, item.label)
      assert.deepEqual(await waitForUploadTask(attachment.id, 'done'), {
        status: 'done',
        serverId,
      })
      removeDraftAttachment(SESSION, attachment.id)
      assert.deepEqual(getDraft(SESSION), { text: '', attachments: [] }, item.label)
      assert.equal(useDrafts.getState().drafts.has(SESSION), false, item.label)
      assert.deepEqual(useUploads.getState().tasks, {}, item.label)
      await nextTurn()
      await nextTurn()
      assert.equal(calls.length, 2, item.label)
      assertDeleteCall(calls[1], serverId)
      assert.deepEqual(unhandled, [], item.label)
      assert.equal(notices.length, 0, item.label)
    }
  } finally {
    process.off('unhandledRejection', onUnhandled)
  }
})

test('上传中、失败或缺少 serverId 的附件移除时不调用 DELETE', async () => {
  const uploading = installAbortPendingFetch()
  assert.equal(addDraftFiles(SESSION, [fileOf('still-uploading.txt')], API_KEY), null)
  const pending = getDraft(SESSION).attachments[0]
  assert.ok(pending)
  removeDraftAttachment(SESSION, pending.id)
  await nextTurn()
  assert.equal(uploading.calls.length, 1)
  assert.equal(uploading.calls[0]?.init?.method, 'POST')
  assert.deepEqual(getDraft(SESSION), { text: '', attachments: [] })
  assert.deepEqual(useUploads.getState().tasks, {})

  const failedCalls = installFetch(() => errorResponse(500, 'busy'))
  assert.equal(addDraftFiles(SESSION, [fileOf('upload-failed.txt')], API_KEY), null)
  const failed = getDraft(SESSION).attachments[0]
  assert.ok(failed)
  assert.deepEqual(await waitForUploadTask(failed.id, 'error'), {
    status: 'error',
    error: { key: 'uploadServerBusy' },
    retryable: true,
  })
  removeDraftAttachment(SESSION, failed.id)
  await nextTurn()
  assert.equal(failedCalls.length, 1)
  assert.deepEqual(getDraft(SESSION), { text: '', attachments: [] })
  assert.deepEqual(useUploads.getState().tasks, {})

  const calls = installFetch(() => new Response(null, { status: 200 }))
  const doneTasks = [
    { status: 'done', serverId: '' },
    { status: 'done' },
  ] as unknown as UploadTask[]
  for (const [index, task] of doneTasks.entries()) {
    const id = `local-missing-server-${index}`
    useDrafts.setState((state) => {
      const drafts = new Map(state.drafts)
      drafts.set(SESSION, {
        text: '',
        attachments: [{ id, file: fileOf(`missing-server-${index}.txt`), isImage: false }],
      })
      return { drafts }
    })
    useUploads.setState({ tasks: { [id]: task } })
    removeDraftAttachment(SESSION, id)
    await nextTurn()
    assert.deepEqual(getDraft(SESSION), { text: '', attachments: [] })
    assert.deepEqual(useUploads.getState().tasks, {})
  }
  assert.equal(calls.length, 0)
  assert.equal(notices.length, 0)
})

test('未知附件或会话 id 不调用 DELETE', async () => {
  const calls = installFetch(() => new Response(null, { status: 200 }))
  setDraftText(SESSION, 'keep me')
  removeDraftAttachment(SESSION, 'missing-id')
  removeDraftAttachment('missing-session', 'missing-id')
  assert.equal(getDraft(SESSION).text, 'keep me')
  clearDraft('missing-session')
  assert.equal(getDraft(SESSION).text, 'keep me')
  clearAllDrafts()
  assert.equal(useDrafts.getState().drafts.size, 0)
  await nextTurn()
  assert.equal(calls.length, 0)
  assert.equal(notices.length, 0)
})

test('clearDraft 删除已完成的草稿文件并仅取消上传中的任务', async () => {
  let posts = 0
  const calls = installFetch((_url, init) => {
    if (init?.method === 'DELETE') {
      return new Response(null, { status: 200 })
    }
    posts += 1
    return posts === 1 ? fileResponse('file-api-clear-done') : pendingResponse(init?.signal)
  })
  setDraftText(SESSION, 'draft text')
  assert.equal(addDraftFiles(SESSION, [fileOf('done.txt'), fileOf('pending.txt')], API_KEY), null)
  const first = getDraft(SESSION).attachments[0]
  const second = getDraft(SESSION).attachments[1]
  assert.ok(first)
  assert.ok(second)
  assert.deepEqual(await waitForUploadTask(first.id, 'done'), {
    status: 'done',
    serverId: 'file-api-clear-done',
  })
  assert.deepEqual(useUploads.getState().tasks[second.id], { status: 'uploading' })
  assert.equal(calls.length, 2)
  clearDraft(SESSION)
  assert.equal(calls[0]?.init?.signal?.aborted, false)
  assert.equal(calls[1]?.init?.signal?.aborted, true)
  assert.deepEqual(getDraft(SESSION), { text: '', attachments: [] })
  assert.equal(useDrafts.getState().drafts.has(SESSION), false)
  await nextTurn()
  assert.deepEqual(useUploads.getState().tasks, {})
  assert.equal(calls.length, 3)
  assertDeleteCall(calls[2], 'file-api-clear-done')
  clearDraft(SESSION)
  clearAllDrafts()
  await nextTurn()
  assert.equal(calls.filter((call) => call.init?.method === 'DELETE').length, 1)
  assert.equal(notices.length, 0)
})

test('clearAllDrafts 删除各会话已完成的草稿文件并仅取消上传中的任务', async () => {
  let posts = 0
  const calls = installFetch((_url, init) => {
    if (init?.method === 'DELETE') {
      return new Response(null, { status: 200 })
    }
    posts += 1
    return posts <= 2 ? fileResponse(`file-api-all-${posts}`) : pendingResponse(init?.signal)
  })
  setDraftText('text-session', 'just text')
  assert.equal(addDraftFiles(SESSION, [fileOf('all-a.txt')], API_KEY), null)
  assert.equal(addDraftFiles(OTHER_SESSION, [fileOf('all-b.txt')], API_KEY), null)
  assert.equal(addDraftFiles('pending-session', [fileOf('all-c.txt')], API_KEY), null)
  const first = getDraft(SESSION).attachments[0]
  const second = getDraft(OTHER_SESSION).attachments[0]
  const third = getDraft('pending-session').attachments[0]
  assert.ok(first)
  assert.ok(second)
  assert.ok(third)
  assert.deepEqual(await waitForUploadTask(first.id, 'done'), {
    status: 'done',
    serverId: 'file-api-all-1',
  })
  assert.deepEqual(await waitForUploadTask(second.id, 'done'), {
    status: 'done',
    serverId: 'file-api-all-2',
  })
  assert.deepEqual(useUploads.getState().tasks[third.id], { status: 'uploading' })
  assert.equal(useDrafts.getState().drafts.size, 4)
  clearAllDrafts()
  assert.equal(useDrafts.getState().drafts.size, 0)
  assert.equal(calls[0]?.init?.signal?.aborted, false)
  assert.equal(calls[1]?.init?.signal?.aborted, false)
  assert.equal(calls[2]?.init?.signal?.aborted, true)
  await nextTurn()
  assert.deepEqual(useUploads.getState().tasks, {})
  const deletes = calls.filter((call) => call.init?.method === 'DELETE')
  assert.equal(deletes.length, 2)
  assertDeleteCall(deletes[0], 'file-api-all-1')
  assertDeleteCall(deletes[1], 'file-api-all-2')
  clearAllDrafts()
  await nextTurn()
  assert.equal(calls.filter((call) => call.init?.method === 'DELETE').length, 2)
  assert.equal(notices.length, 0)
})

test('clearSentDraft 发送成功后不删除已交付会话的服务端文件', async () => {
  const calls = installFetch((_url, init) =>
    init?.method === 'DELETE' ? new Response(null, { status: 200 }) : fileResponse('file-api-sent')
  )
  setDraftText(SESSION, 'send me')
  assert.equal(addDraftFiles(SESSION, [fileOf('sent.txt')], API_KEY), null)
  const attachment = getDraft(SESSION).attachments[0]
  assert.ok(attachment)
  assert.deepEqual(await waitForUploadTask(attachment.id, 'done'), {
    status: 'done',
    serverId: 'file-api-sent',
  })
  assert.equal(calls.length, 1)
  clearSentDraft(SESSION)
  assert.deepEqual(getDraft(SESSION), { text: '', attachments: [] })
  assert.deepEqual(useUploads.getState().tasks[attachment.id], {
    status: 'done',
    serverId: 'file-api-sent',
  })
  clearAllDrafts()
  await nextTurn()
  await nextTurn()
  assert.equal(calls.length, 1)
  assert.equal(
    calls.some((call) => call.init?.method === 'DELETE'),
    false
  )
  assert.equal(notices.length, 0)
})

test('没有 API Key 时移除或清空已完成附件不调用 DELETE 也不报错', async () => {
  const unhandled: unknown[] = []
  const onUnhandled = (reason: unknown) => {
    unhandled.push(reason)
  }
  process.on('unhandledRejection', onUnhandled)
  try {
    const apiKeys: ReadonlyArray<string | null> = [null, '']
    for (const [index, apiKey] of apiKeys.entries()) {
      useDrafts.setState({ drafts: new Map() })
      useUploads.setState({ tasks: {} })
      const serverId = `file-api-no-key-${index}`
      const calls = installFetch((_url, init) =>
        init?.method === 'DELETE' ? new Response(null, { status: 200 }) : fileResponse(serverId)
      )
      useSettings.setState({ apiKey })
      assert.equal(addDraftFiles(SESSION, [fileOf(`no-key-${index}.txt`)], API_KEY), null)
      const attachment = getDraft(SESSION).attachments[0]
      assert.ok(attachment)
      assert.deepEqual(await waitForUploadTask(attachment.id, 'done'), {
        status: 'done',
        serverId,
      })
      removeDraftAttachment(SESSION, attachment.id)
      await nextTurn()
      assert.equal(calls.length, 1)
      assert.equal(calls[0]?.init?.method, 'POST')
      assert.deepEqual(getDraft(SESSION), { text: '', attachments: [] })
      assert.deepEqual(useUploads.getState().tasks, {})
      assert.equal(addDraftFiles(SESSION, [fileOf(`no-key-clear-${index}.txt`)], API_KEY), null)
      const second = getDraft(SESSION).attachments[0]
      assert.ok(second)
      assert.deepEqual(await waitForUploadTask(second.id, 'done'), {
        status: 'done',
        serverId,
      })
      clearAllDrafts()
      await nextTurn()
      assert.equal(calls.length, 2)
      assert.equal(
        calls.some((call) => call.init?.method === 'DELETE'),
        false
      )
      assert.deepEqual(useUploads.getState().tasks, {})
      assert.deepEqual(unhandled, [])
    }
  } finally {
    process.off('unhandledRejection', onUnhandled)
  }
})
