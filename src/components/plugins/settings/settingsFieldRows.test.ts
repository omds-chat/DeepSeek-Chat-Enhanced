/**
 * 设置字段行的纯解析逻辑：secret 行不依赖普通草稿，普通行必须有草稿。
 * 不依赖 DOM 或 React。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type {
  SettingDescriptor,
  SettingFieldDescriptor,
  SettingValueView,
} from '../../dsc-plugin-engine/index.js'
import {
  SettingsFormModel,
  settingsFieldRows,
  type SettingsFormSnapshot,
} from './useSettingsForm.js'

const endpointField: SettingFieldDescriptor = {
  key: 'endpoint',
  type: 'text',
  label: 'Endpoint',
  default: 'https://api.example.com',
}

const secretField: SettingFieldDescriptor = {
  key: 'api-key',
  type: 'secret',
  label: 'API Key',
}

const descriptor: SettingDescriptor = { fields: [endpointField, secretField] }

const configuredValues: readonly SettingValueView[] = [
  { key: 'endpoint', type: 'text', value: 'https://api.example.com', overridden: false },
  { key: 'api-key', type: 'secret', overridden: false, secretConfigured: true },
]

const createForm = (values: readonly SettingValueView[] = configuredValues) =>
  new SettingsFormModel(descriptor, values, async () => true)

test('secret 行不依赖普通草稿：fields 缺少条目时仍按描述顺序渲染并读取 secret 状态', () => {
  const snapshot = createForm().snapshot()
  assert.equal(snapshot.fields.some((item) => item.key === 'api-key'), false)
  const rows = settingsFieldRows(descriptor.fields, snapshot)
  assert.deepEqual(
    rows.map((row) => [row.field.key, row.kind]),
    [
      ['endpoint', 'draft'],
      ['api-key', 'secret'],
    ]
  )
  const draftRow = rows[0]
  assert.equal(draftRow.kind, 'draft')
  if (draftRow.kind === 'draft') {
    assert.equal(
      draftRow.draft,
      snapshot.fields.find((item) => item.key === 'endpoint')
    )
    assert.equal(draftRow.secret, null)
  }
  const secretRow = rows[1]
  assert.equal(secretRow.kind, 'secret')
  if (secretRow.kind === 'secret') {
    assert.equal(secretRow.draft, null)
    assert.deepEqual(secretRow.secret, { key: 'api-key', draft: '', configured: true })
  }
})

test('secret 输入与已配置状态只走 secret 状态，canSave 与普通草稿不被伪造数据影响', async () => {
  const model = createForm([
    { key: 'endpoint', type: 'text', value: 'https://api.example.com', overridden: false },
    { key: 'api-key', type: 'secret', overridden: false, secretConfigured: false },
  ])
  model.changeSecret('api-key', 'sk-draft-fixture')
  let snapshot = model.snapshot()
  assert.equal(snapshot.fields.some((item) => item.key === 'api-key'), false)
  assert.equal(snapshot.dirtyCount, 1)
  assert.equal(snapshot.canSave, true)
  let secretRow = settingsFieldRows(descriptor.fields, snapshot).find(
    (row) => row.kind === 'secret'
  )
  assert.equal(secretRow?.kind, 'secret')
  if (secretRow?.kind === 'secret') {
    assert.deepEqual(secretRow.secret, {
      key: 'api-key',
      draft: 'sk-draft-fixture',
      configured: false,
    })
  }
  assert.equal(await model.save(), true)
  snapshot = model.snapshot()
  assert.equal(snapshot.canSave, false)
  assert.equal(snapshot.dirtyCount, 0)
  secretRow = settingsFieldRows(descriptor.fields, snapshot).find(
    (row) => row.kind === 'secret'
  )
  assert.equal(secretRow?.kind, 'secret')
  if (secretRow?.kind === 'secret') {
    assert.deepEqual(secretRow.secret, { key: 'api-key', draft: '', configured: true })
  }
  model.secretCleared('api-key')
  snapshot = model.snapshot()
  secretRow = settingsFieldRows(descriptor.fields, snapshot).find((row) => row.kind === 'secret')
  assert.equal(secretRow?.kind, 'secret')
  if (secretRow?.kind === 'secret') {
    assert.deepEqual(secretRow.secret, { key: 'api-key', draft: '', configured: false })
  }
})

test('残缺或未知字段不显示：普通字段缺草稿、secret 缺状态、未知类型与描述外的快照条目都跳过', () => {
  const missingDraft: SettingFieldDescriptor = {
    key: 'missing-draft',
    type: 'text',
    label: 'Missing draft',
    default: '',
  }
  const missingSecret: SettingFieldDescriptor = {
    key: 'missing-secret',
    type: 'secret',
    label: 'Missing secret',
  }
  const unknownType = {
    key: 'unknown-type',
    type: 'color',
    label: 'Unknown type',
  } as unknown as SettingFieldDescriptor
  const fields: readonly SettingFieldDescriptor[] = [
    endpointField,
    missingDraft,
    unknownType,
    secretField,
    missingSecret,
  ]
  const snapshot: SettingsFormSnapshot = {
    fields: [
      {
        key: 'endpoint',
        draft: 'https://api.example.com',
        dirty: false,
        invalid: false,
        problem: null,
        overridden: false,
      },
      {
        key: 'unknown-type',
        draft: 'red',
        dirty: true,
        invalid: false,
        problem: null,
        overridden: true,
      },
      {
        key: 'api-key',
        draft: 'sk-stale-draft',
        dirty: true,
        invalid: false,
        problem: null,
        overridden: true,
      },
      {
        key: 'missing-secret',
        draft: 'sk-stale-missing',
        dirty: true,
        invalid: false,
        problem: null,
        overridden: true,
      },
      {
        key: 'unlisted',
        draft: 'ghost',
        dirty: true,
        invalid: false,
        problem: null,
        overridden: true,
      },
    ],
    secrets: [
      { key: 'api-key', draft: 'sk-from-secret', configured: true },
      { key: 'unlisted-secret', draft: 'ghost', configured: false },
    ],
    canSave: true,
    dirtyCount: 2,
    saveFailed: false,
  }
  const rows = settingsFieldRows(fields, snapshot)
  assert.deepEqual(
    rows.map((row) => [row.field.key, row.kind]),
    [
      ['endpoint', 'draft'],
      ['api-key', 'secret'],
    ]
  )
  const secretRow = rows[1]
  assert.equal(secretRow.kind, 'secret')
  if (secretRow.kind === 'secret') {
    assert.deepEqual(secretRow.secret, snapshot.secrets[0])
  }
})

test('普通字段行原样透传草稿的脏值、非法问题与覆盖标记', () => {
  const limitedField: SettingFieldDescriptor = {
    key: 'endpoint',
    type: 'text',
    label: 'Endpoint',
    default: 'ok',
    maxLength: 5,
  }
  const model = new SettingsFormModel(
    { fields: [limitedField, secretField] },
    [
      { key: 'endpoint', type: 'text', value: 'ok', overridden: false },
      { key: 'api-key', type: 'secret', overridden: false, secretConfigured: false },
    ],
    async () => true
  )
  model.change('endpoint', 'too-long', limitedField)
  const snapshot = model.snapshot()
  const row = settingsFieldRows([limitedField, secretField], snapshot)[0]
  assert.equal(row.kind, 'draft')
  if (row.kind === 'draft') {
    assert.equal(row.draft.draft, 'too-long')
    assert.equal(row.draft.dirty, true)
    assert.equal(row.draft.invalid, true)
    assert.deepEqual(row.draft.problem, {
      key: 'pluginSettingsTextTooLong',
      params: { max: 5 },
    })
    assert.equal(row.draft.overridden, false)
  }
  assert.equal(snapshot.canSave, false)
})
