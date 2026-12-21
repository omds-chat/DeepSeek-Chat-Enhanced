/**
 * 文档编辑状态模型的离线用例: 草稿/baseline/脏、数组增删移动、数字文本、
 * 宿主校验阻塞、保存修订号、拒稿保留路径错误、取消回退与导入只进草稿。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  checkDocumentSchema,
  type DocumentObjectSchema,
  type DocumentValue,
} from '../dsc-plugin-engine/pluginDocuments.js'
import {
  DocumentEditorModel,
  cloneDocumentValue,
  deepEqualDocumentValue,
  deleteDocumentValueAtPath,
  documentIssueText,
  emptyDocumentValueForSchema,
  getDocumentValueAtPath,
  setDocumentValueAtPath,
} from './documentEditorState.js'

const accept = (raw: unknown): DocumentObjectSchema => {
  const checked = checkDocumentSchema(raw, () => false)
  if (!checked.ok) {
    throw new Error(checked.problem)
  }
  return checked.schema
}

const schema = accept({
  type: 'object',
  fields: [
    { key: 'title', type: 'string', label: 'Title', required: true, minLength: 1, maxLength: 50 },
    { key: 'body', type: 'string', label: 'Body', multiline: true, maxLength: 20000 },
    { key: 'count', type: 'integer', label: 'Count', min: 0, max: 100 },
    { key: 'enabled', type: 'boolean', label: 'Enabled' },
    {
      key: 'tone',
      type: 'enum',
      label: 'Tone',
      options: [
        { value: 'a', label: 'A' },
        { value: 'b', label: 'B' },
      ],
    },
    {
      key: 'items',
      type: 'array',
      label: 'Items',
      items: {
        type: 'object',
        fields: [
          { key: 'id', type: 'string', label: 'ID', required: true, minLength: 1 },
          { key: 'text', type: 'string', label: 'Text', multiline: true },
        ],
      },
    },
    { key: 'tags', type: 'array', label: 'Tags', items: { type: 'string', maxLength: 10 } },
  ],
})

const base = (): DocumentValue => ({ title: 'Hello' })
const make = (value: DocumentValue = base()): DocumentEditorModel =>
  new DocumentEditorModel(schema, value, 'rev-1')

test('初始快照不脏不非法; 改动即脏, 必填/最短长度问题按路径阻塞保存', () => {
  const model = make()
  let snap = model.snapshot()
  assert.equal(snap.dirty, false)
  assert.equal(snap.invalid, false)
  assert.equal(snap.canSave, false)
  assert.equal(snap.canCancel, false)
  assert.equal(snap.revision, 'rev-1')

  assert.equal(model.change(['title'], 'Hello 2'), true)
  snap = model.snapshot()
  assert.equal(snap.dirty, true)
  assert.equal(snap.canSave, true)
  assert.equal(snap.canCancel, true)

  model.change(['title'], '')
  snap = model.snapshot()
  assert.equal(snap.invalid, true)
  assert.equal(snap.canSave, false)
  assert.equal(snap.issues.some((issue) => issue.path[0] === 'title' && issue.code === 'min-length'), true)
  assert.equal(model.prepareSave(), null)
  assert.equal(model.snapshot().saving, false)

  model.clearValue(['title'])
  snap = model.snapshot()
  assert.equal(snap.issues.some((issue) => issue.path[0] === 'title' && issue.code === 'required'), true)
  assert.equal(snap.value !== null && typeof snap.value === 'object' && !Array.isArray(snap.value) && Object.hasOwn(snap.value, 'title'), false)

  model.change(['title'], 'Good')
  assert.equal(model.prepareSave() !== null, true)
})

test('可省略字段可清除; 对象/数组的不可变写入与删除不修改旧引用', () => {
  const start: DocumentValue = { title: 'T', body: 'body', items: [{ id: 'a' }, { id: 'b' }] }
  const snapshotBefore = cloneDocumentValue(start)
  const model = make(start)
  assert.equal(model.clearValue(['body']), true)
  assert.equal(Object.hasOwn(model.value as object, 'body'), false)
  assert.equal(model.snapshot().invalid, false)
  assert.equal(model.change(['items', 0, 'text'], 'multi\nline'), true)
  assert.equal(getDocumentValueAtPath(model.value, ['items', 0, 'text']), 'multi\nline')
  assert.equal(model.clearValue(['items', 1]), true)
  assert.deepEqual(getDocumentValueAtPath(model.value, ['items']), [{ id: 'a', text: 'multi\nline' }])
  assert.equal(model.snapshot().invalid, false)
  assert.equal(model.snapshot().issues.some((issue) => issue.path.join('.') === 'items.0.id'), false)
  assert.deepEqual(start, snapshotBefore)
})

test('数组可增删与调整顺序; 首次添加到缺省可选数组会补建数组', () => {
  const model = make({ title: 'T', items: [{ id: 'a' }, { id: 'b' }] })
  assert.equal(model.addArrayItem(['items'], { id: 'c' }), true)
  const ids = (): string[] =>
    (getDocumentValueAtPath(model.value, ['items']) as DocumentValue[]).map(
      (item) => (item as { id: string }).id
    )
  assert.deepEqual(ids(), ['a', 'b', 'c'])
  assert.equal(model.moveArrayItem(['items'], 2, -1), true)
  assert.deepEqual(ids(), ['a', 'c', 'b'])
  assert.equal(model.moveArrayItem(['items'], 0, -1), false)
  assert.equal(model.moveArrayItem(['items'], 2, 1), false)
  assert.equal(model.removeArrayItem(['items'], 1), true)
  assert.deepEqual(ids(), ['a', 'b'])
  assert.equal(model.removeArrayItem(['items'], 9), false)

  const withoutItems = make({ title: 'T' })
  assert.equal(withoutItems.addArrayItem(['items'], { id: 'first' }), true)
  assert.deepEqual(getDocumentValueAtPath(withoutItems.value, ['items']), [{ id: 'first' }])
  assert.deepEqual(emptyDocumentValueForSchema({ type: 'array', items: { type: 'string' } }), [])
  assert.deepEqual(emptyDocumentValueForSchema({ type: 'object', fields: [{ key: 'a', type: 'boolean' }] }), {})
  assert.equal(emptyDocumentValueForSchema({ type: 'integer' }), 0)
  assert.equal(emptyDocumentValueForSchema({ type: 'enum', options: [{ value: 'x' }] }), 'x')
})

test('数字输入以文本暂存: 空串/半截输入只记 invalid-number 阻塞保存, 不覆盖上一个合法值', () => {
  const model = make({ title: 'T', count: 2 })
  model.change(['title'], 'T2')
  assert.equal(model.setNumberText(['count'], ''), false)
  let snap = model.snapshot()
  assert.equal(snap.issues.some((issue) => issue.path.join('.') === 'count' && issue.code === 'invalid-number'), true)
  assert.equal(snap.canSave, false)
  assert.equal(snap.value !== null && typeof snap.value === 'object' && !Array.isArray(snap.value) ? (snap.value as { count?: number }).count : undefined, 2)
  assert.equal(snap.numberTexts[JSON.stringify(['count'])], '')
  assert.equal(model.prepareSave(), null)

  assert.equal(model.setNumberText(['count'], '-'), false)
  assert.equal(model.setNumberText(['count'], '3'), true)
  snap = model.snapshot()
  assert.equal((snap.value as { count?: number }).count, 3)
  assert.equal(snap.issues.some((issue) => issue.code === 'invalid-number'), false)
  assert.equal(snap.canSave, true)

  assert.equal(model.setNumberText(['count'], '3.5'), true)
  snap = model.snapshot()
  assert.equal(snap.issues.some((issue) => issue.path.join('.') === 'count' && issue.code === 'integer'), true)
  assert.equal(snap.canSave, false)
  assert.equal(model.setNumberText(['count'], '4'), true)
  assert.equal(model.snapshot().canSave, true)
  assert.equal((model.snapshot().value as { count?: number }).count, 4)
})

test('取消只回到 baseline, 清掉草稿与错误, revision 不变', () => {
  const model = make()
  model.change(['title'], 'Changed')
  model.setNumberText(['count'], 'bad')
  model.clearValue(['title'])
  assert.equal(model.snapshot().dirty, true)
  assert.equal(model.snapshot().invalid, true)
  assert.equal(model.cancelChanges(), true)
  const snap = model.snapshot()
  assert.deepEqual(snap.value, base())
  assert.equal(snap.dirty, false)
  assert.equal(snap.invalid, false)
  assert.equal(snap.canSave, false)
  assert.equal(snap.saveFailureCode, undefined)
  assert.deepEqual(snap.numberTexts, {})
  assert.equal(snap.revision, 'rev-1')
})

test('prepareSave 防重复并冻结编辑; 成功后用返回的新 revision 与值清脏', () => {
  const model = make()
  model.change(['title'], '  padded  ')
  const first = model.prepareSave()
  assert.ok(first)
  assert.deepEqual(first, { value: { title: '  padded  ' }, revision: 'rev-1' })
  assert.equal(model.prepareSave(), null)
  assert.equal(model.snapshot().saving, true)
  assert.equal(model.change(['title'], 'during save'), false)
  assert.equal(model.cancelChanges(), false)
  assert.equal(model.snapshot().value !== null && (model.snapshot().value as { title?: string }).title, '  padded  ')

  const saved = model.applySaveOutcome({
    ok: true,
    revision: 'rev-2',
    value: { title: 'padded' },
  })
  assert.equal(saved, true)
  const snap = model.snapshot()
  assert.equal(snap.revision, 'rev-2')
  assert.deepEqual(snap.value, { title: 'padded' })
  assert.equal(snap.dirty, false)
  assert.equal(snap.saving, false)
  assert.equal(snap.canSave, false)

  // 无规范化值回传时沿用刚提交的草稿作为新 baseline, revision 仍前移
  model.change(['title'], 'second')
  assert.ok(model.prepareSave())
  assert.equal(model.applySaveOutcome({ ok: true, revision: 'rev-3' }), true)
  assert.deepEqual(model.snapshot().value, { title: 'second' })
  assert.equal(model.snapshot().revision, 'rev-3')
  assert.equal(model.snapshot().dirty, false)
})

test('插件拒稿: 保留草稿与修订号, 路径错误常驻到下一次改动或重试, 可再次保存', () => {
  const model = make()
  model.change(['title'], 'Rejected title')
  assert.ok(model.prepareSave())
  const ok = model.applySaveOutcome({
    ok: false,
    code: 'rejected',
    message: '语义校验失败',
    errors: [{ path: ['title'], code: 'duplicate', message: '标题重复' }],
  })
  assert.equal(ok, false)
  let snap = model.snapshot()
  assert.equal(snap.dirty, true)
  assert.equal(snap.saving, false)
  assert.equal(snap.revision, 'rev-1')
  assert.equal((snap.value as { title: string }).title, 'Rejected title')
  assert.equal(snap.saveFailureCode, 'rejected')
  assert.equal(snap.saveFailureMessage, '语义校验失败')
  assert.deepEqual(snap.serverErrors, [{ path: ['title'], code: 'duplicate', message: '标题重复' }])
  assert.equal(snap.canSave, true)

  // 重试: 上一次的路径错误在开始保存时清掉, 但保存期间不能再发第二次
  assert.ok(model.prepareSave())
  snap = model.snapshot()
  assert.deepEqual(snap.serverErrors, [])
  assert.equal(snap.saveFailureCode, undefined)
  assert.equal(model.prepareSave(), null)
  model.applySaveOutcome({ ok: true, revision: 'rev-2' })
  assert.equal(model.snapshot().serverErrors.length, 0)

  // 再次拒稿后编辑任一处会清掉旧路径错误
  model.change(['title'], 'X')
  model.prepareSave()
  model.applySaveOutcome({ ok: false, code: 'rejected', errors: [{ path: ['title'], message: '还是不行' }] })
  assert.equal(model.snapshot().serverErrors.length, 1)
  model.change(['title'], 'XY')
  assert.equal(model.snapshot().serverErrors.length, 0)
  assert.equal(model.snapshot().saveFailureMessage, undefined)
})

test('插件成功响应里的值若不符合本 schema, 按失败处理并保留草稿', () => {
  const model = make()
  model.change(['title'], 'Mine')
  assert.ok(model.prepareSave())
  const ok = model.applySaveOutcome({ ok: true, revision: 'rev-2', value: { title: 42 } })
  assert.equal(ok, false)
  const snap = model.snapshot()
  assert.equal(snap.dirty, true)
  assert.equal(snap.revision, 'rev-1')
  assert.equal(snap.saving, false)
  assert.equal(snap.saveFailureCode, 'invalid-response')
  assert.equal((snap.value as { title: string }).title, 'Mine')
})

test('导入候选先按 schema 校验: 通过只换草稿(仍需保存), 失败保留现草稿与现 revision', () => {
  const model = make({ title: 'Saved' })
  model.change(['title'], 'Current draft')
  const invalid = model.applyImportedValue({ title: '' })
  assert.equal(invalid.ok, false)
  if (!invalid.ok) {
    assert.equal(invalid.issues.some((issue) => issue.path[0] === 'title'), true)
  }
  assert.equal((model.snapshot().value as { title: string }).title, 'Current draft')
  assert.equal(model.snapshot().revision, 'rev-1')

  const imported = model.applyImportedValue({ title: 'Imported', count: 5 })
  assert.deepEqual(imported, { ok: true })
  let snap = model.snapshot()
  assert.deepEqual(snap.value, { title: 'Imported', count: 5 })
  assert.equal(snap.dirty, true)
  assert.equal(snap.revision, 'rev-1')
  // 取消后回到仍未被导入覆盖的已保存 baseline
  model.cancelChanges()
  assert.deepEqual(model.snapshot().value, { title: 'Saved' })

  // 导入为脏草稿后保存仍带原 revision, 成功才更新 baseline
  model.applyImportedValue({ title: 'Imported again' })
  const prepared = model.prepareSave()
  assert.ok(prepared)
  assert.equal(prepared.revision, 'rev-1')
  model.applySaveOutcome({ ok: true, revision: 'rev-2' })
  snap = model.snapshot()
  assert.equal(snap.revision, 'rev-2')
  assert.equal(snap.dirty, false)
  assert.deepEqual(snap.value, { title: 'Imported again' })
})

test('深拷贝/深比较与路径工具的小边界', () => {
  const original: DocumentValue = { title: 'x', tags: ['a', 'b'], items: [{ id: '1' }] }
  const copy = cloneDocumentValue(original)
  assert.deepEqual(copy, original)
  assert.notEqual(copy, original)
  assert.equal(deepEqualDocumentValue(original, copy), true)
  assert.equal(deepEqualDocumentValue(original, { ...original, tags: ['b', 'a'] } as DocumentValue), false)
  const changed = setDocumentValueAtPath(original, ['items', 0, 'id'], '2')
  assert.equal(getDocumentValueAtPath(changed, ['items', 0, 'id']), '2')
  assert.equal(getDocumentValueAtPath(original, ['items', 0, 'id']), '1')
  const removed = deleteDocumentValueAtPath(original, ['tags', 0])
  assert.deepEqual(getDocumentValueAtPath(removed, ['tags']), ['b'])
  assert.deepEqual(getDocumentValueAtPath(original, ['tags']), ['a', 'b'])
})

test('宿主问题码到提示键的映射覆盖全部码并带边界参数', () => {
  const calls: string[] = []
  const t = ((key: string, params?: Record<string, string | number>) => {
    calls.push(key + (params === undefined ? '' : ' ' + JSON.stringify(params)))
    return key
  }) as never
  const codes = [
    'required',
    'type',
    'integer',
    'unknown-key',
    'min-length',
    'max-length',
    'pattern',
    'min',
    'max',
    'enum',
    'min-items',
    'max-items',
    'too-large',
    'not-serializable',
    'invalid-number',
  ] as const
  for (const code of codes) {
    const text = documentIssueText({ path: [], code, detail: '7' }, t)
    assert.equal(text.startsWith('pluginDocumentIssue'), true, code)
  }
  assert.equal(calls.some((call) => call.includes('{"min":"7"}')), true)
  assert.equal(calls.some((call) => call.includes('{"max":"7"}')), true)
})
