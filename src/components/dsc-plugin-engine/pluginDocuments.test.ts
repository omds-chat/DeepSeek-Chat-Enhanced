/**
 * 文档编辑模型的离线用例: schema 收敛、值校验与路径、上限、旧页面模型回归。
 * 不启动引擎、不依赖 DOM; 槽位描述的旧四种区块与未知区块口径一起锁定。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  MAX_DOCUMENT_STRING_LENGTH,
  MAX_DOCUMENT_VALUE_BYTES,
  checkDocumentSchema,
  checkDocumentValue,
  documentPathKey,
  documentValueBytes,
  formatDocumentPath,
  isJsonDocumentValue,
  isSafeDocumentMime,
  isValidDocumentRevision,
  validateDocumentValue,
  type DocumentObjectSchema,
} from './pluginDocuments.js'
import { checkPageDescriptor, checkSlotDescriptor } from './pluginSlots.js'

const hasKey = (key: string): boolean => key === 'host.body' || key === 'host.casual'

const acceptSchema = (raw: unknown): DocumentObjectSchema => {
  const checked = checkDocumentSchema(raw, hasKey)
  if (!checked.ok) {
    throw new Error('schema rejected: ' + checked.problem)
  }
  return checked.schema
}

const rawSchema = {
  type: 'object',
  fields: [
    {
      key: 'id',
      type: 'string',
      label: 'ID',
      required: true,
      minLength: 1,
      maxLength: 60,
      pattern: '^[a-z0-9-]+$',
    },
    { key: 'title', type: 'string', label: '标题', required: true, maxLength: 120 },
    { key: 'body', type: 'string', labelKey: 'host.body', multiline: true, maxLength: 100000 },
    {
      key: 'tone',
      type: 'enum',
      label: '语气',
      options: [
        { value: 'formal', label: '正式' },
        { value: 'casual', labelKey: 'host.casual' },
      ],
    },
    { key: 'count', type: 'integer', label: '次数', min: 0, max: 10 },
    { key: 'ratio', type: 'number', label: '比例', min: 0, max: 1, step: 0.01 },
    { key: 'enabled', type: 'boolean', label: '启用' },
    {
      key: 'tags',
      type: 'array',
      label: '标签',
      items: { type: 'string', maxLength: 20 },
      minItems: 1,
      maxItems: 10,
    },
    {
      key: 'variants',
      type: 'array',
      label: '变体',
      items: {
        type: 'object',
        fields: [
          { key: 'name', type: 'string', label: '名称', required: true },
          { key: 'note', type: 'string', label: '备注' },
        ],
      },
    },
    {
      key: 'meta',
      type: 'object',
      label: '元数据',
      fields: [
        { key: 'author', type: 'string', label: '作者', required: true },
        { key: 'year', type: 'number', label: '年份' },
      ],
    },
  ],
}

const schema = acceptSchema(rawSchema)

const minimalValue = () => ({
  id: 'asset-1',
  title: '示例',
  meta: { author: 'alice' },
})

test('schema 接受对象、长文本、整数/数字/布尔/枚举、字符串数组、对象数组与可选字段', () => {
  assert.equal(schema.type, 'object')
  const body = schema.fields.find((field) => field.key === 'body')
  assert.ok(body && body.type === 'string' && body.multiline === true)
  const tone = schema.fields.find((field) => field.key === 'tone')
  assert.ok(tone && tone.type === 'enum' && tone.options[1]?.labelKey === 'host.casual')
  const variants = schema.fields.find((field) => field.key === 'variants')
  assert.ok(variants && variants.type === 'array' && variants.items.type === 'object')
  assert.equal(schema.fields.find((field) => field.key === 'meta')?.required, undefined)
})

test('schema 拒绝坏形状: 根类型、未知类型、重复键、危险键、坏正则、坏范围与未知文案键', () => {
  const problem = (raw: unknown): string => {
    const checked = checkDocumentSchema(raw, hasKey)
    return checked.ok ? 'ok' : checked.problem
  }
  assert.equal(problem(null), 'not-object')
  assert.equal(problem({ type: 'string' }), 'invalid-root')
  assert.equal(problem({ type: 'object', fields: [{ key: 'a', type: 'json' }] }), 'unsupported-type')
  assert.equal(
    problem({
      type: 'object',
      fields: [
        { key: 'a', type: 'string' },
        { key: 'a', type: 'number' },
      ],
    }),
    'duplicate-key'
  )
  assert.equal(
    problem({ type: 'object', fields: [{ key: '__proto__', type: 'string' }] }),
    'invalid-key'
  )
  assert.equal(problem({ type: 'object', fields: [] }), 'missing-fields')
  assert.equal(
    problem({ type: 'object', fields: [{ key: 'a', type: 'string', pattern: '(' }] }),
    'invalid-pattern'
  )
  assert.equal(
    problem({ type: 'object', fields: [{ key: 'a', type: 'string', minLength: 5, maxLength: 2 }] }),
    'invalid-range'
  )
  assert.equal(
    problem({ type: 'object', fields: [{ key: 'a', type: 'string', maxLength: MAX_DOCUMENT_STRING_LENGTH + 1 }] }),
    'invalid-range'
  )
  assert.equal(
    problem({ type: 'object', fields: [{ key: 'a', type: 'string', labelKey: 'not.in.dictionary' }] }),
    'invalid-label'
  )
  assert.equal(
    problem({
      type: 'object',
      fields: [{ key: 'a', type: 'enum', options: [{ value: 'x' }, { value: 'x' }] }],
    }),
    'invalid-options'
  )
  assert.equal(
    problem({ type: 'object', fields: [{ key: 'a', type: 'array' }] }),
    'not-object'
  )
})

test('schema 限制嵌套深度、字段数量与 128 KB 体积', () => {
  let nested: Record<string, unknown> = { type: 'string' }
  for (let index = 0; index < 9; index += 1) {
    nested = { type: 'array', items: nested }
  }
  const deep = checkDocumentSchema(
    { type: 'object', fields: [{ key: 'deep', ...nested }] },
    hasKey
  )
  assert.equal(deep.ok, false)
  if (!deep.ok) {
    assert.equal(deep.problem, 'too-deep')
  }

  const manyFields = Array.from({ length: 260 }, (_item, index) => ({
    key: 'field_' + String(index),
    type: 'string',
  }))
  const tooMany = checkDocumentSchema({ type: 'object', fields: manyFields }, hasKey)
  assert.equal(tooMany.ok, false)
  if (!tooMany.ok) {
    assert.ok(['too-many-fields', 'too-large'].includes(tooMany.problem))
  }

  const hugeFields = Array.from({ length: 200 }, (_item, index) => ({
    key: 'field_' + String(index),
    type: 'string',
    description: 'x'.repeat(1000),
  }))
  const tooLarge = checkDocumentSchema({ type: 'object', fields: hugeFields }, hasKey)
  assert.equal(tooLarge.ok, false)
  if (!tooLarge.ok) {
    assert.equal(tooLarge.problem, 'too-large')
  }
})

test('值校验: 最小合法值与可选字段缺省可通过, 多余键被拒', () => {
  assert.deepEqual(validateDocumentValue(schema, minimalValue()), [])
  assert.equal(checkDocumentValue(schema, minimalValue()).ok, true)
  assert.deepEqual(
    validateDocumentValue(schema, { ...minimalValue(), extra: true }).map((issue) => [
      issue.path,
      issue.code,
    ]),
    [[['extra'], 'unknown-key']]
  )
  const full = {
    ...minimalValue(),
    body: '第一行\n第二行',
    tone: 'formal',
    count: 10,
    ratio: 1,
    enabled: true,
    tags: ['a'],
    variants: [{ name: 'v', note: 'n' }],
    meta: { author: 'alice', year: 2026 },
  }
  assert.deepEqual(validateDocumentValue(schema, full), [])
})

test('值校验按路径报告必填、类型、范围、整数、枚举、数组与未知键', () => {
  const broken = {
    id: '',
    title: 5,
    tone: 'angry',
    count: 1.5,
    ratio: 2,
    enabled: 'yes',
    tags: ['ok', 'x'.repeat(21)],
    variants: [{ note: '缺 name' }],
    meta: { author: 'alice', extra: true, year: 'soon' },
  }
  const issues = validateDocumentValue(schema, broken)
  const has = (path: (string | number)[], code: string, detail?: string): boolean =>
    issues.some(
      (issue) =>
        documentPathKey(issue.path) === documentPathKey(path) &&
        issue.code === code &&
        (detail === undefined || issue.detail === detail)
    )
  assert.equal(has(['id'], 'min-length', '1'), true)
  assert.equal(has(['title'], 'type'), true)
  assert.equal(has(['tone'], 'enum'), true)
  assert.equal(has(['count'], 'integer'), true)
  assert.equal(has(['ratio'], 'max', '1'), true)
  assert.equal(has(['enabled'], 'type'), true)
  assert.equal(has(['tags', 1], 'max-length', '20'), true)
  assert.equal(has(['variants', 0, 'name'], 'required'), true)
  assert.equal(has(['meta', 'extra'], 'unknown-key'), true)
  assert.equal(has(['meta', 'year'], 'type'), true)
  // 缺少必填的顶层字段与 minItems 也在自己路径上
  const missing = validateDocumentValue(schema, { tags: [], meta: { author: 'a' } })
  assert.equal(
    missing.some((issue) => documentPathKey(issue.path) === documentPathKey(['id']) && issue.code === 'required'),
    true
  )
  assert.equal(
    missing.some((issue) => documentPathKey(issue.path) === documentPathKey(['tags']) && issue.code === 'min-items' && issue.detail === '1'),
    true
  )
  const tooManyItems = validateDocumentValue(schema, {
    ...minimalValue(),
    tags: Array.from({ length: 11 }, () => 't'),
  })
  assert.equal(
    tooManyItems.some((issue) => issue.path.length === 1 && issue.path[0] === 'tags' && issue.code === 'max-items' && issue.detail === '10'),
    true
  )
})

test('值必须是纯 JSON: 循环、undefined、NaN、Date 都不可序列化; 超 512 KB 被拒', () => {
  const cyclic: unknown[] = []
  cyclic.push(cyclic)
  assert.equal(isJsonDocumentValue(cyclic), false)
  assert.equal(isJsonDocumentValue({ a: undefined }), false)
  assert.equal(isJsonDocumentValue({ a: Number.NaN }), false)
  assert.equal(isJsonDocumentValue({ a: new Date() }), false)
  assert.equal(documentValueBytes({ a: 'x' }), 9)
  assert.equal(documentValueBytes(cyclic), null)
  assert.deepEqual(validateDocumentValue(schema, { ...minimalValue(), count: Number.NaN }), [
    { path: [], code: 'not-serializable' },
  ])
  const bigSchema = acceptSchema({ type: 'object', fields: [{ key: 'text', type: 'string', maxLength: MAX_DOCUMENT_STRING_LENGTH }] })
  const big = validateDocumentValue(bigSchema, { text: 'x'.repeat(MAX_DOCUMENT_VALUE_BYTES + 1) })
  assert.deepEqual(big, [{ path: [], code: 'too-large' }])
})

test('路径格式与错误键稳定; MIME 与修订号的判定收口', () => {
  assert.equal(formatDocumentPath([]), '$')
  assert.equal(formatDocumentPath(['assets', 2, 'text']), '$.assets[2].text')
  assert.equal(formatDocumentPath(['a b']), '$["a b"]')
  assert.equal(documentPathKey(['assets', 2]), '["assets",2]')
  assert.equal(isSafeDocumentMime('application/json'), true)
  assert.equal(isSafeDocumentMime('text/plain; charset=utf-8'), true)
  assert.equal(isSafeDocumentMime('text'), false)
  assert.equal(isSafeDocumentMime('text/plain\n'), false)
  assert.equal(isSafeDocumentMime(42), false)
  assert.equal(isValidDocumentRevision('rev-1'), true)
  assert.equal(isValidDocumentRevision(''), false)
  assert.equal(isValidDocumentRevision(1), false)
  assert.equal(isValidDocumentRevision('x'.repeat(201)), false)
})

test('旧页面模型四种区块的收敛结果不变, 未知区块仍被拒绝', () => {
  const legacy = {
    id: 'legacy-page',
    title: '旧页面',
    blocks: [
      { id: 'intro', type: 'text', text: '  说明  ' },
      {
        id: 'items',
        type: 'list',
        items: [{ key: 'first', title: '第一项', description: '说明', badge: '新' }],
        itemAction: { key: 'open', label: '打开' },
      },
      {
        id: 'settings',
        type: 'form',
        fields: [{ key: 'enabled', type: 'switch', label: '开关', default: false }],
      },
      { id: 'buttons', type: 'actions', items: [{ key: 'run', label: '运行' }] },
    ],
  }
  const checked = checkPageDescriptor(legacy, hasKey)
  assert.equal(checked.ok, true)
  if (!checked.ok) {
    return
  }
  assert.deepEqual(checked.descriptor, {
    id: 'legacy-page',
    title: '旧页面',
    blocks: [
      { id: 'intro', type: 'text', text: '说明' },
      {
        id: 'items',
        type: 'list',
        items: [{ key: 'first', title: '第一项', description: '说明', badge: '新' }],
        itemAction: { key: 'open', label: '打开' },
      },
      {
        id: 'settings',
        type: 'form',
        fields: [{ key: 'enabled', type: 'switch', label: '开关', default: false }],
      },
      { id: 'buttons', type: 'actions', items: [{ key: 'run', label: '运行' }] },
    ],
  })
  const unknown = checkPageDescriptor(
    { id: 'bad-page', title: '坏页', blocks: [{ id: 'raw', type: 'html', text: '<b>x</b>' }] },
    hasKey
  )
  assert.equal(unknown.ok, false)
  if (!unknown.ok) {
    assert.equal(unknown.problem, 'unknown-block-type')
  }
})

test('document 区块只带轻量 id/type 与可选标题, 仍归 ui:slot 槽位与 8 KB 页面描述上限', () => {
  const plain = checkSlotDescriptor(
    {
      slot: 'nav.panel',
      id: 'doc-page',
      title: '文档页',
      blocks: [{ id: 'doc', type: 'document' }],
    },
    hasKey
  )
  assert.equal(plain.ok, true)
  if (plain.ok) {
    assert.deepEqual((plain.descriptor as { blocks: unknown }).blocks, [
      { id: 'doc', type: 'document' },
    ])
  }
  const labelled = checkPageDescriptor(
    {
      id: 'doc-page',
      titleKey: 'host.body',
      blocks: [
        { id: 'doc', type: 'document', label: '  资产内容  ' },
        { id: 'doc2', type: 'document', labelKey: 'host.body' },
      ],
    },
    hasKey
  )
  assert.equal(labelled.ok, true)
  if (labelled.ok) {
    assert.deepEqual(labelled.descriptor.blocks, [
      { id: 'doc', type: 'document', label: '资产内容' },
      { id: 'doc2', type: 'document', labelKey: 'host.body' },
    ])
  }
  const badLabel = checkPageDescriptor(
    {
      id: 'doc-page',
      title: '页',
      blocks: [{ id: 'doc', type: 'document', labelKey: 'missing.key' }],
    },
    hasKey
  )
  assert.equal(badLabel.ok, false)
  if (!badLabel.ok) {
    assert.equal(badLabel.problem, 'invalid-document')
  }
  const bothLabels = checkPageDescriptor(
    {
      id: 'doc-page',
      title: '页',
      blocks: [{ id: 'doc', type: 'document', label: '直给', labelKey: 'host.body' }],
    },
    hasKey
  )
  assert.equal(bothLabels.ok, false)
  if (!bothLabels.ok) {
    assert.equal(bothLabels.problem, 'invalid-document')
  }
  const overPageLimit = checkPageDescriptor(
    {
      id: 'big-page',
      title: '大页',
      blocks: Array.from({ length: 10 }, (_item, index) => ({
        id: 'text-' + String(index),
        type: 'text',
        text: 'x'.repeat(1900),
      })),
    },
    hasKey
  )
  assert.equal(overPageLimit.ok, false)
  if (!overPageLimit.ok) {
    assert.equal(overPageLimit.problem, 'descriptor-too-large')
  }
})

test('document 区块不接受插件塞进页面描述的 HTML 或 schema 字段', () => {
  const checked = checkPageDescriptor(
    {
      id: 'doc-page',
      title: '页',
      blocks: [
        {
          id: 'doc',
          type: 'document',
          schema: { type: 'object', fields: [{ key: 'a', type: 'string' }] },
          html: '<script>x</script>',
        },
      ],
    },
    hasKey
  )
  assert.equal(checked.ok, true)
  if (checked.ok) {
    assert.deepEqual(checked.descriptor.blocks, [{ id: 'doc', type: 'document' }])
  }
})
