/**
 * 文档会话的离线用例: 装载/重试、竞态、取消、保存去重与 revision、导入导出结果与清理。
 * 用假传输驱动纯类, 不渲染 React, 不访问真实引擎。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type {
  DocumentObjectSchema,
  SlotDocumentExportOutcome,
  SlotDocumentImportOutcome,
  SlotDocumentLoadOutcome,
  SlotDocumentSaveOutcome,
} from '../dsc-plugin-engine/pluginDocuments.js'
import type { DocumentEditorTransport } from './slotDocumentSession.js'
import { SlotDocumentSession, type SlotDocumentSessionSnapshot } from './slotDocumentSession.js'

const schema: DocumentObjectSchema = {
  type: 'object',
  fields: [{ key: 'title', type: 'string', label: 'Title', required: true, minLength: 1 }],
}

type Deferred<T> = {
  promise: Promise<T>
  resolve(value: T): void
  reject(error: unknown): void
}

const deferred = <T>(): Deferred<T> => {
  let resolve: (value: T) => void = () => undefined
  let reject: (error: unknown) => void = () => undefined
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

const loaded = (title = 'loaded', revision = 'rev-1'): SlotDocumentLoadOutcome => ({
  ok: true,
  schema,
  value: { title },
  revision,
})

const readyEditor = (snapshot: SlotDocumentSessionSnapshot) => {
  assert.equal(snapshot.kind, 'ready')
  if (snapshot.kind !== 'ready') {
    throw new Error('session is not ready')
  }
  return snapshot.editor
}

const makeTransport = (overrides: Partial<DocumentEditorTransport> = {}): DocumentEditorTransport => ({
  load: async () => loaded(),
  save: async () => ({ ok: true, revision: 'rev-2' }),
  importText: async () => ({ ok: true, value: { title: 'imported' } }),
  exportDocument: async () => ({
    ok: true,
    fileName: 'asset.json',
    mime: 'application/json',
    text: '{"exact":true}',
  }),
  ...overrides,
})

const open = async (transport: DocumentEditorTransport): Promise<SlotDocumentSession> => {
  const session = new SlotDocumentSession(transport)
  session.reload()
  await tick()
  assert.equal(session.snapshot().kind, 'ready')
  return session
}

test('装载成功进入 ready; 失败进入 failed 并可重试成功', async () => {
  let calls = 0
  const transport = makeTransport({
    load: async () => {
      calls += 1
      return calls === 1
        ? { ok: false, code: 'exception', message: 'first failed' }
        : loaded('retried', 'rev-2')
    },
  })
  const session = new SlotDocumentSession(transport)
  session.reload()
  await tick()
  const failed = session.snapshot()
  assert.deepEqual(failed, { kind: 'failed', code: 'exception', message: 'first failed' })
  session.reload()
  await tick()
  const editor = readyEditor(session.snapshot())
  assert.deepEqual(editor.value, { title: 'retried' })
  assert.equal(editor.revision, 'rev-2')
  assert.equal(calls, 2)
  session.dispose()
})

test('装载竞态: 后发起的 reload 结果先到, 旧响应随后到也不得覆盖新状态', async () => {
  const gates = [deferred<SlotDocumentLoadOutcome>(), deferred<SlotDocumentLoadOutcome>()]
  let calls = 0
  const session = new SlotDocumentSession(
    makeTransport({
      load: () => {
        const gate = gates[calls]
        calls += 1
        return gate.promise
      },
    })
  )
  session.reload()
  session.reload()
  assert.equal(calls, 2)
  gates[1].resolve(loaded('second', 'rev-2'))
  await tick()
  assert.equal(readyEditor(session.snapshot()).revision, 'rev-2')
  gates[0].resolve(loaded('first', 'rev-1'))
  await tick()
  const editor = readyEditor(session.snapshot())
  assert.deepEqual(editor.value, { title: 'second' })
  assert.equal(editor.revision, 'rev-2')
  session.dispose()
})

test('dispose 后的迟到装载与解除订阅不再写回或通知', async () => {
  const gate = deferred<SlotDocumentLoadOutcome>()
  const session = new SlotDocumentSession(makeTransport({ load: () => gate.promise }))
  let notifications = 0
  session.subscribe(() => {
    notifications += 1
  })
  session.reload()
  const afterReload = notifications
  session.dispose()
  gate.resolve(loaded('late', 'rev-late'))
  await tick()
  assert.equal(notifications, afterReload)
  assert.equal(session.snapshot().kind, 'loading')
})

test('保存异步期间防重复、冻结编辑; 成功用新 revision 与规范化值清脏', async () => {
  const gate = deferred<SlotDocumentSaveOutcome>()
  const saves: { value: unknown; revision: string }[] = []
  const session = await open(
    makeTransport({
      save: (request) => {
        saves.push({ value: request.value, revision: request.revision })
        return gate.promise
      },
    })
  )
  assert.equal(session.changeValue(['title'], 'changed'), true)
  const first = session.save()
  assert.equal(await session.save(), null)
  assert.equal(saves.length, 1)
  assert.deepEqual(saves[0], { value: { title: 'changed' }, revision: 'rev-1' })
  const during = readyEditor(session.snapshot())
  assert.equal(during.saving, true)
  assert.equal(session.changeValue(['title'], 'during save'), false)
  assert.equal(session.cancel(), false)
  gate.resolve({ ok: true, revision: 'rev-2', value: { title: 'normalized' } })
  const outcome = await first
  assert.deepEqual(outcome, { ok: true, revision: 'rev-2', value: { title: 'normalized' } })
  const editor = readyEditor(session.snapshot())
  assert.equal(editor.revision, 'rev-2')
  assert.deepEqual(editor.value, { title: 'normalized' })
  assert.equal(editor.dirty, false)
  assert.equal(editor.saving, false)
  session.dispose()
})

test('保存拒稿保留草稿与路径错误; 取消不调用插件只回退到 baseline', async () => {
  let saveCalls = 0
  const session = await open(
    makeTransport({
      save: async () => {
        saveCalls += 1
        return {
          ok: false,
          code: 'rejected',
          message: '语义校验失败',
          errors: [{ path: ['title'], message: '标题重复' }],
        }
      },
    })
  )
  session.changeValue(['title'], 'draft')
  await session.save()
  let editor = readyEditor(session.snapshot())
  assert.equal(editor.dirty, true)
  assert.equal((editor.value as { title: string }).title, 'draft')
  assert.equal(editor.revision, 'rev-1')
  assert.deepEqual(editor.serverErrors, [{ path: ['title'], message: '标题重复' }])
  assert.equal(editor.saveFailureCode, 'rejected')
  const callsBeforeCancel = saveCalls
  assert.equal(session.cancel(), true)
  editor = readyEditor(session.snapshot())
  assert.deepEqual(editor.value, { title: 'loaded' })
  assert.equal(editor.dirty, false)
  assert.equal(editor.serverErrors.length, 0)
  assert.equal(saveCalls, callsBeforeCancel)
  session.dispose()
})

test('保存期间 reload: 旧保存响应不得覆盖新装载的基线、草稿与 revision', async () => {
  const saveGate = deferred<SlotDocumentSaveOutcome>()
  let loadCalls = 0
  const session = await open(
    makeTransport({
      load: async () => {
        loadCalls += 1
        return loadCalls === 1 ? loaded('first', 'rev-1') : loaded('reloaded', 'rev-10')
      },
      save: () => saveGate.promise,
    })
  )
  session.changeValue(['title'], 'dirty draft')
  const pendingSave = session.save()
  session.reload()
  await tick()
  let editor = readyEditor(session.snapshot())
  assert.deepEqual(editor.value, { title: 'reloaded' })
  assert.equal(editor.revision, 'rev-10')
  saveGate.resolve({ ok: true, revision: 'rev-2', value: { title: 'stale normalized' } })
  assert.equal(await pendingSave, null)
  editor = readyEditor(session.snapshot())
  assert.deepEqual(editor.value, { title: 'reloaded' })
  assert.equal(editor.revision, 'rev-10')
  assert.equal(editor.dirty, false)
  session.dispose()
})

test('导入成功只换草稿保持 revision; 导入解析失败或候选不合法时保留现草稿并记错误', async () => {
  let nextImport: Deferred<SlotDocumentImportOutcome> | null = null
  const session = await open(
    makeTransport({
      importText: () => {
        nextImport = deferred<SlotDocumentImportOutcome>()
        return nextImport.promise
      },
    })
  )
  session.changeValue(['title'], 'current draft')
  const pending = session.importText('file content')
  assert.equal(readyEditor(session.snapshot()).dirty, true)
  let during = session.snapshot()
  assert.equal(during.kind === 'ready' && during.importing, true)
  // 导入进行中编辑被阻止
  assert.equal(session.changeValue(['title'], 'blocked during import'), false)
  if (nextImport === null) {
    throw new Error('import gate missing')
  }
  ;(nextImport as Deferred<SlotDocumentImportOutcome>).resolve({ ok: true, value: { title: 'imported' } })
  await pending
  let editor = readyEditor(session.snapshot())
  assert.deepEqual(editor.value, { title: 'imported' })
  assert.equal(editor.dirty, true)
  assert.equal(editor.revision, 'rev-1')
  assert.equal(session.cancel(), true)
  assert.deepEqual(readyEditor(session.snapshot()).value, { title: 'loaded' })

  // 插件解析失败: 保留当前草稿并显示 message/路径错误
  session.changeValue(['title'], 'keep me')
  const failedGate = deferred<SlotDocumentImportOutcome>()
  const failedSession = await open(
    makeTransport({
      importText: () => failedGate.promise,
    })
  )
  failedSession.changeValue(['title'], 'keep me')
  const failedPending = failedSession.importText('bad file')
  failedGate.resolve({
    ok: false,
    code: 'rejected',
    message: '不是有效的资产文件',
    errors: [{ path: ['title'], message: '缺少标题' }],
  })
  await failedPending
  editor = readyEditor(failedSession.snapshot())
  assert.deepEqual(editor.value, { title: 'keep me' })
  const failedSnap = failedSession.snapshot()
  assert.equal(failedSnap.kind === 'ready' && failedSnap.operationError?.kind, 'import')
  if (failedSnap.kind === 'ready') {
    assert.equal(failedSnap.operationError?.message, '不是有效的资产文件')
    assert.deepEqual(failedSnap.operationError?.errors, [{ path: ['title'], message: '缺少标题' }])
  }
  failedSession.dispose()

  // 插件解析成功但候选不符合 schema: 不替换草稿, 记录宿主按路径给的问题
  const invalidSession = await open(
    makeTransport({ importText: async () => ({ ok: true, value: { title: '' } }) })
  )
  invalidSession.changeValue(['title'], 'untouched')
  await invalidSession.importText('invalid candidate')
  editor = readyEditor(invalidSession.snapshot())
  assert.deepEqual(editor.value, { title: 'untouched' })
  const invalidSnap = invalidSession.snapshot()
  if (invalidSnap.kind === 'ready') {
    assert.equal(invalidSnap.operationError?.kind, 'import')
    assert.equal(invalidSnap.operationError?.issues?.[0]?.path[0], 'title')
  }
  invalidSession.dispose()
  session.dispose()
})

test('导出把草稿值、revision 与 dirty 交给插件; 成功原样返回, 失败记导出错误, 过期结果丢弃', async () => {
  const exportGate = deferred<SlotDocumentExportOutcome>()
  const requests: { value: unknown; revision: string; dirty: boolean }[] = []
  const session = await open(
    makeTransport({
      exportDocument: (request) => {
        requests.push({ value: request.value, revision: request.revision, dirty: request.dirty })
        return exportGate.promise
      },
    })
  )
  session.changeValue(['title'], 'draft for export')
  const pending = session.exportDocument()
  const during = session.snapshot()
  assert.equal(during.kind === 'ready' && during.exporting, true)
  assert.equal(session.changeValue(['title'], 'blocked during export'), false)
  assert.equal(requests.length, 1)
  assert.deepEqual(requests[0], {
    value: { title: 'draft for export' },
    revision: 'rev-1',
    dirty: true,
  })
  exportGate.resolve({
    ok: true,
    fileName: '../raw.json',
    mime: 'application/json',
    text: 'line1\nline2  ',
  })
  const outcome = await pending
  assert.deepEqual(outcome, {
    ok: true,
    fileName: '../raw.json',
    mime: 'application/json',
    text: 'line1\nline2  ',
  })
  const editor = readyEditor(session.snapshot())
  assert.equal(editor.dirty, true)
  assert.equal(editor.revision, 'rev-1')

  // 导出失败走 operationError, 不改文档状态
  const failing = await open(
    makeTransport({
      exportDocument: async () => ({ ok: false, code: 'unsupported' }),
    })
  )
  await failing.exportDocument()
  const failed = failing.snapshot()
  if (failed.kind === 'ready') {
    assert.equal(failed.operationError?.kind, 'export')
    assert.equal(failed.operationError?.code, 'unsupported')
    assert.deepEqual(failed.editor.value, { title: 'loaded' })
    assert.equal(failed.editor.dirty, false)
  }
  failing.dispose()

  // 导出等待期间 reload: 旧导出结果不再交给界面, 也不写回状态
  const staleGate = deferred<SlotDocumentExportOutcome>()
  let loadCalls = 0
  const stale = await open(
    makeTransport({
      load: async () => {
        loadCalls += 1
        return loadCalls === 1 ? loaded('first', 'rev-1') : loaded('second', 'rev-2')
      },
      exportDocument: () => staleGate.promise,
    })
  )
  stale.changeValue(['title'], 'draft')
  const stalePending = stale.exportDocument()
  stale.reload()
  await tick()
  staleGate.resolve({ ok: true, fileName: 'a.txt', mime: 'text/plain', text: 'late' })
  assert.equal(await stalePending, null)
  const afterStale = readyEditor(stale.snapshot())
  assert.deepEqual(afterStale.value, { title: 'second' })
  assert.equal(afterStale.revision, 'rev-2')
  stale.dispose()
  session.dispose()
})
