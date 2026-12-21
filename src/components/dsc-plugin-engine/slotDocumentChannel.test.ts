/**
 * 异步文档通道的离线用例: 登记门槛、错误隔离、大小与类型校验、保存去重、迟到清理。
 * 直接驱动 pluginSlots 的登记表与假的 SlotDocumentHandler, 不启动整个引擎。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  MAX_DOCUMENT_EXPORT_TEXT_BYTES,
  MAX_DOCUMENT_IMPORT_TEXT_BYTES,
  type DocumentObjectSchema,
  type SlotDocumentHandler,
  type SlotDocumentRef,
  type SlotDocumentSaveInput,
} from './pluginDocuments.js'
import {
  exportSlotDocument,
  importSlotDocument,
  loadSlotDocument,
  saveSlotDocument,
} from './slotDocumentChannel.js'
import {
  checkSlotDescriptor,
  declareSlot,
  declareSlotDocumentHandler,
  forgetSlotDocumentHandler,
  forgetSlots,
  slotDocumentHandler,
} from './pluginSlots.js'

const schema: DocumentObjectSchema = {
  type: 'object',
  fields: [{ key: 'text', type: 'string', label: 'Text', required: true }],
}

const ref: SlotDocumentRef = { slot: 'nav.panel', id: 'page', documentId: 'doc' }

type Deferred<T> = {
  readonly promise: Promise<T>
  resolve(value: T): void
}

const deferred = <T>(): Deferred<T> => {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

const registerPage = (pluginId: string, withDocument = true): void => {
  forgetSlots(pluginId)
  const checked = checkSlotDescriptor(
    {
      slot: 'nav.panel',
      id: 'page',
      title: 'Page',
      blocks: withDocument
        ? [{ id: 'doc', type: 'document' }]
        : [{ id: 'note', type: 'text', text: 'no document' }],
    },
    () => false
  )
  if (!checked.ok) {
    throw new Error('fixture descriptor rejected: ' + checked.problem)
  }
  declareSlot(pluginId, checked.descriptor)
}

const baseProvider = (overrides: Partial<SlotDocumentHandler> = {}): SlotDocumentHandler => ({
  load: () => ({ ok: true, schema, value: { text: 'loaded' }, revision: 'rev-1' }),
  save: () => ({ ok: true, revision: 'rev-2' }),
  ...overrides,
})

test('load 只对已登记页面里的 document 区块开放', async () => {
  const pluginId = 'dsc-doc-channel-unregistered'
  forgetSlots(pluginId)
  assert.deepEqual(await loadSlotDocument(pluginId, ref), { ok: false, code: 'no-document' })

  registerPage(pluginId, false)
  declareSlotDocumentHandler(pluginId, baseProvider())
  assert.deepEqual(await loadSlotDocument(pluginId, ref), { ok: false, code: 'no-document' })
  const wrongDoc = await loadSlotDocument(pluginId, { ...ref, documentId: 'other' })
  assert.equal(wrongDoc.ok, false)
  if (!wrongDoc.ok) {
    assert.equal(wrongDoc.code, 'no-document')
  }
  forgetSlots(pluginId)
})

test('load 返回 schema/value/revision, 同步抛错与拒绝都收敛为失败并写日志', async () => {
  const pluginId = 'dsc-doc-channel-load-ok'
  registerPage(pluginId)
  let seen: SlotDocumentRef | null = null
  declareSlotDocumentHandler(
    pluginId,
    baseProvider({
      load: (incoming) => {
        seen = incoming
        return { ok: true, schema, value: { text: 'hello' }, revision: 'rev-9' }
      },
    })
  )
  const ok = await loadSlotDocument(pluginId, ref)
  assert.deepEqual(seen, ref)
  assert.deepEqual(ok, { ok: true, schema, value: { text: 'hello' }, revision: 'rev-9' })

  const logs: string[] = []
  declareSlotDocumentHandler(
    pluginId,
    baseProvider({
      load: () => {
        throw new Error('boom')
      },
    })
  )
  const thrown = await loadSlotDocument(pluginId, ref, (line) => logs.push(line))
  assert.equal(thrown.ok, false)
  if (!thrown.ok) {
    assert.equal(thrown.code, 'exception')
    assert.match(thrown.message ?? '', /boom/)
  }
  assert.ok(logs.some((line) => line.includes('ui:slot-document load: boom')))

  declareSlotDocumentHandler(
    pluginId,
    baseProvider({ load: () => Promise.reject(new Error('nope')) })
  )
  const rejected = await loadSlotDocument(pluginId, ref)
  assert.equal(rejected.ok, false)
  if (!rejected.ok) {
    assert.equal(rejected.code, 'exception')
  }
  forgetSlots(pluginId)
})

test('load 拒绝坏 schema、坏值、坏 revision 与空回调; 超时独立成 code', async () => {
  const pluginId = 'dsc-doc-channel-load-invalid'
  registerPage(pluginId)
  const logs: string[] = []
  declareSlotDocumentHandler(
    pluginId,
    baseProvider({ load: () => ({ ok: true, schema: { type: 'object', fields: [] }, value: {}, revision: 'r' }) })
  )
  const badSchema = await loadSlotDocument(pluginId, ref, (line) => logs.push(line))
  assert.equal(badSchema.ok, false)
  if (!badSchema.ok) {
    assert.equal(badSchema.code, 'invalid-response')
    assert.match(badSchema.message ?? '', /schema/)
  }
  assert.ok(logs.some((line) => line.includes('invalid schema')))

  declareSlotDocumentHandler(
    pluginId,
    baseProvider({ load: () => ({ ok: true, schema, value: { text: 42 }, revision: 'r' }) })
  )
  const badValue = await loadSlotDocument(pluginId, ref)
  assert.equal(badValue.ok, false)
  if (!badValue.ok) {
    assert.equal(badValue.code, 'invalid-response')
    assert.match(badValue.message ?? '', /\$\.text/)
  }

  declareSlotDocumentHandler(
    pluginId,
    baseProvider({ load: () => ({ ok: true, schema, value: { text: 'x' }, revision: '' }) })
  )
  const badRevision = await loadSlotDocument(pluginId, ref)
  assert.equal(badRevision.ok, false)
  if (!badRevision.ok) {
    assert.equal(badRevision.code, 'invalid-response')
  }

  declareSlotDocumentHandler(
    pluginId,
    baseProvider({ load: () => ({ ok: false, message: '  no document here  ' }) })
  )
  const rejected = await loadSlotDocument(pluginId, ref)
  assert.deepEqual(rejected, { ok: false, code: 'rejected', message: 'no document here' })

  declareSlotDocumentHandler(
    pluginId,
    baseProvider({ load: () => new Promise(() => undefined) })
  )
  const timedOut = await loadSlotDocument(pluginId, ref, undefined, 10)
  assert.equal(timedOut.ok, false)
  if (!timedOut.ok) {
    assert.equal(timedOut.code, 'timeout')
  }

  forgetSlotDocumentHandler(pluginId)
  assert.equal(slotDocumentHandler(pluginId), undefined)
  const noProvider = await loadSlotDocument(pluginId, ref)
  assert.deepEqual(noProvider, { ok: false, code: 'no-provider' })
  forgetSlots(pluginId)
})

test('load 的迟到响应在页面撤销或回调替换后按 stale 丢弃', async () => {
  const pluginId = 'dsc-doc-channel-load-stale'
  registerPage(pluginId)
  const gate = deferred<undefined>()
  declareSlotDocumentHandler(
    pluginId,
    baseProvider({
      load: async () => {
        await gate.promise
        return { ok: true, schema, value: { text: 'late' }, revision: 'r' }
      },
    })
  )
  const pending = loadSlotDocument(pluginId, ref)
  gate.resolve(undefined)
  const ok = await pending
  assert.equal(ok.ok, true)
  forgetSlots(pluginId)

  // 替换回调: 旧回调迟到不能写回, 新回调才是当前结果
  registerPage(pluginId)
  const oldGate = deferred<undefined>()
  declareSlotDocumentHandler(
    pluginId,
    baseProvider({
      load: async () => {
        await oldGate.promise
        return { ok: true, schema, value: { text: 'old' }, revision: 'r1' }
      },
    })
  )
  const oldPending = loadSlotDocument(pluginId, ref)
  declareSlotDocumentHandler(
    pluginId,
    baseProvider({ load: () => ({ ok: true, schema, value: { text: 'new' }, revision: 'r2' }) })
  )
  oldGate.resolve(undefined)
  const oldOutcome = await oldPending
  assert.equal(oldOutcome.ok, false)
  if (!oldOutcome.ok) {
    assert.equal(oldOutcome.code, 'stale')
  }
  const fresh = await loadSlotDocument(pluginId, ref)
  assert.equal(fresh.ok, true)
  if (fresh.ok) {
    assert.deepEqual(fresh.value, { text: 'new' })
  }
  forgetSlots(pluginId)
})

test('save 校验请求大小与修订号, 成功返回新 revision 与规范化值', async () => {
  const pluginId = 'dsc-doc-channel-save-ok'
  registerPage(pluginId)
  let received: SlotDocumentSaveInput | null = null
  declareSlotDocumentHandler(
    pluginId,
    baseProvider({
      save: (request) => {
        received = request
        return { ok: true, revision: 'rev-2', value: { text: 'trimmed' } }
      },
    })
  )
  const input: SlotDocumentSaveInput = { ...ref, value: { text: ' raw ' }, revision: 'rev-1' }
  const outcome = await saveSlotDocument(pluginId, input)
  assert.deepEqual(outcome, { ok: true, revision: 'rev-2', value: { text: 'trimmed' } })
  assert.deepEqual(received, { ...ref, value: { text: ' raw ' }, revision: 'rev-1' })

  const badRevision = await saveSlotDocument(pluginId, { ...input, revision: '' })
  assert.equal(badRevision.ok, false)
  if (!badRevision.ok) {
    assert.equal(badRevision.code, 'invalid-request')
  }
  const cyclic: Record<string, unknown> = {}
  cyclic.self = cyclic
  const notJson = await saveSlotDocument(pluginId, {
    ...input,
    value: cyclic as never,
  })
  assert.equal(notJson.ok, false)
  if (!notJson.ok) {
    assert.equal(notJson.code, 'invalid-request')
  }
  forgetSlots(pluginId)
})

test('save 插件拒稿带回路径错误; 同时只允许一次保存; 异常与坏返回被隔离', async () => {
  const pluginId = 'dsc-doc-channel-save-fail'
  registerPage(pluginId)
  declareSlotDocumentHandler(
    pluginId,
    baseProvider({
      save: () => ({
        ok: false,
        message: '语义校验失败',
        errors: [
          { path: ['variants', 1, 'name'], code: 'duplicate', message: '名称重复' },
          { path: [], message: '顶层错误' },
        ],
      }),
    })
  )
  const rejected = await saveSlotDocument(pluginId, {
    ...ref,
    value: { text: 'x' },
    revision: 'rev-1',
  })
  assert.equal(rejected.ok, false)
  if (!rejected.ok) {
    assert.equal(rejected.code, 'rejected')
    assert.equal(rejected.message, '语义校验失败')
    assert.deepEqual(rejected.errors, [
      { path: ['variants', 1, 'name'], code: 'duplicate', message: '名称重复' },
      { path: [], message: '顶层错误' },
    ])
  }

  // 坏路径错误整份响应按 invalid-response 拒绝
  declareSlotDocumentHandler(
    pluginId,
    baseProvider({
      save: () => ({ ok: false, errors: [{ path: ['ok', { bad: true }] }] as never }),
    })
  )
  const malformed = await saveSlotDocument(pluginId, {
    ...ref,
    value: { text: 'x' },
    revision: 'rev-1',
  })
  assert.equal(malformed.ok, false)
  if (!malformed.ok) {
    assert.equal(malformed.code, 'invalid-response')
  }

  const gate = deferred<{ ok: true; revision: string }>()
  declareSlotDocumentHandler(pluginId, baseProvider({ save: () => gate.promise }))
  const first = saveSlotDocument(pluginId, { ...ref, value: { text: 'x' }, revision: 'rev-1' })
  const second = await saveSlotDocument(pluginId, {
    ...ref,
    value: { text: 'y' },
    revision: 'rev-1',
  })
  assert.deepEqual(second, { ok: false, code: 'busy' })
  gate.resolve({ ok: true, revision: 'rev-2' })
  assert.deepEqual(await first, { ok: true, revision: 'rev-2' })

  // 保存完成后名额释放, 下一次可以继续
  declareSlotDocumentHandler(
    pluginId,
    baseProvider({ save: () => ({ ok: true, revision: 'rev-3' }) })
  )
  assert.deepEqual(
    await saveSlotDocument(pluginId, { ...ref, value: { text: 'z' }, revision: 'rev-2' }),
    { ok: true, revision: 'rev-3' }
  )
  forgetSlots(pluginId)
})

test('save 在页面撤销或回调替换后的迟到响应不写回', async () => {
  const pluginId = 'dsc-doc-channel-save-stale'
  registerPage(pluginId)
  const gate = deferred<{ ok: true; revision: string }>()
  declareSlotDocumentHandler(pluginId, baseProvider({ save: () => gate.promise }))
  const pending = saveSlotDocument(pluginId, { ...ref, value: { text: 'x' }, revision: 'rev-1' })
  forgetSlots(pluginId)
  gate.resolve({ ok: true, revision: 'rev-2' })
  const outcome = await pending
  assert.equal(outcome.ok, false)
  if (!outcome.ok) {
    assert.equal(outcome.code, 'stale')
  }
  // 页面撤销后同一保存键不再卡住(被 finally 释放), 只是没有可调用的页面
  assert.deepEqual(
    await saveSlotDocument(pluginId, { ...ref, value: { text: 'x' }, revision: 'rev-1' }),
    { ok: false, code: 'no-document' }
  )
})

test('importText 只把文本交插件解析; 拒绝与坏候选有结构化结果, 超限与不支持分码', async () => {
  const pluginId = 'dsc-doc-channel-import'
  registerPage(pluginId)
  let receivedText = ''
  declareSlotDocumentHandler(
    pluginId,
    baseProvider({
      importText: (request) => {
        receivedText = request.text
        return { ok: true, value: { text: 'imported' } }
      },
    })
  )
  const ok = await importSlotDocument(pluginId, { ...ref, text: '  raw file text  ' })
  assert.deepEqual(ok, { ok: true, value: { text: 'imported' } })
  assert.equal(receivedText, '  raw file text  ')

  declareSlotDocumentHandler(
    pluginId,
    baseProvider({
      importText: () => ({
        ok: false,
        message: '不是有效的资产文件',
        errors: [{ path: ['text'], message: '缺少正文' }],
      }),
    })
  )
  const rejected = await importSlotDocument(pluginId, { ...ref, text: 'bad' })
  assert.equal(rejected.ok, false)
  if (!rejected.ok) {
    assert.equal(rejected.code, 'rejected')
    assert.deepEqual(rejected.errors, [{ path: ['text'], message: '缺少正文' }])
  }

  declareSlotDocumentHandler(
    pluginId,
    baseProvider({ importText: () => ({ ok: true, value: Number.NaN }) })
  )
  const badCandidate = await importSlotDocument(pluginId, { ...ref, text: 'x' })
  assert.equal(badCandidate.ok, false)
  if (!badCandidate.ok) {
    assert.equal(badCandidate.code, 'invalid-response')
  }

  declareSlotDocumentHandler(pluginId, baseProvider())
  assert.deepEqual(await importSlotDocument(pluginId, { ...ref, text: 'x' }), {
    ok: false,
    code: 'unsupported',
  })

  declareSlotDocumentHandler(
    pluginId,
    baseProvider({ importText: () => ({ ok: true, value: { text: 'never reached' } }) })
  )
  const huge = await importSlotDocument(pluginId, {
    ...ref,
    text: 'x'.repeat(MAX_DOCUMENT_IMPORT_TEXT_BYTES + 1),
  })
  assert.equal(huge.ok, false)
  if (!huge.ok) {
    assert.equal(huge.code, 'too-large')
  }
  forgetSlots(pluginId)
})

test('exportDocument 原样返回插件文本并校验文件名/MIME/大小; 未实现为 unsupported', async () => {
  const pluginId = 'dsc-doc-channel-export'
  registerPage(pluginId)
  const exact = '{\n  "exact": "插件生成的一比一文本"\n}\n'
  let receivedDirty: boolean | null = null
  declareSlotDocumentHandler(
    pluginId,
    baseProvider({
      exportDocument: (request) => {
        receivedDirty = request.dirty
        return { ok: true, fileName: '../evil/资产.json', mime: 'application/json', text: exact }
      },
    })
  )
  const ok = await exportSlotDocument(pluginId, {
    ...ref,
    value: { text: 'draft' },
    revision: 'rev-1',
    dirty: true,
  })
  assert.deepEqual(ok, {
    ok: true,
    fileName: '../evil/资产.json',
    mime: 'application/json',
    text: exact,
  })
  assert.equal(receivedDirty, true)

  declareSlotDocumentHandler(
    pluginId,
    baseProvider({
      exportDocument: () => ({ ok: true, fileName: 'x.txt', mime: 'not a mime', text: 'x' }),
    })
  )
  const badMime = await exportSlotDocument(pluginId, {
    ...ref,
    value: { text: 'x' },
    revision: 'rev-1',
    dirty: false,
  })
  assert.equal(badMime.ok, false)
  if (!badMime.ok) {
    assert.equal(badMime.code, 'invalid-response')
  }

  declareSlotDocumentHandler(
    pluginId,
    baseProvider({
      exportDocument: () => ({ ok: true, fileName: '   ', mime: 'text/plain', text: 'x' }),
    })
  )
  const badName = await exportSlotDocument(pluginId, {
    ...ref,
    value: { text: 'x' },
    revision: 'rev-1',
    dirty: false,
  })
  assert.equal(badName.ok, false)
  if (!badName.ok) {
    assert.equal(badName.code, 'invalid-response')
  }

  declareSlotDocumentHandler(
    pluginId,
    baseProvider({
      exportDocument: () => ({
        ok: true,
        fileName: 'big.txt',
        mime: 'text/plain',
        text: 'x'.repeat(MAX_DOCUMENT_EXPORT_TEXT_BYTES + 1),
      }),
    })
  )
  const tooLarge = await exportSlotDocument(pluginId, {
    ...ref,
    value: { text: 'x' },
    revision: 'rev-1',
    dirty: false,
  })
  assert.equal(tooLarge.ok, false)
  if (!tooLarge.ok) {
    assert.equal(tooLarge.code, 'too-large')
  }

  declareSlotDocumentHandler(pluginId, baseProvider())
  assert.deepEqual(
    await exportSlotDocument(pluginId, {
      ...ref,
      value: { text: 'x' },
      revision: 'rev-1',
      dirty: false,
    }),
    { ok: false, code: 'unsupported' }
  )
  forgetSlots(pluginId)
})
