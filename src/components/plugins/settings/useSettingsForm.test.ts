/**
 * SettingsFormModel 的 secret 草稿与提交路径；不依赖 DOM 或 React。
 * 保存回调照 useSettingsForm 的口径把 secret 条目映射到门面 set。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type {
  SettingDescriptor,
  SettingFieldDescriptor,
  SettingValue,
  SettingValueView,
  SettingWriteResult,
} from '../../dsc-plugin-engine/index.js'
import { SettingsFormModel, type SettingsSaveEntry } from './useSettingsForm.js'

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

const initialValues: readonly SettingValueView[] = [
  { key: 'endpoint', type: 'text', value: 'https://api.example.com', overridden: false },
  { key: 'api-key', type: 'secret', overridden: false, secretConfigured: false },
]

type RecordedCall = { readonly key: string; readonly value: SettingValue }

const createForm = (responses: readonly boolean[] = []) => {
  const entriesSeen: SettingsSaveEntry[][] = []
  const calls: RecordedCall[] = []
  let responseIndex = 0
  const set = async (key: string, value: SettingValue): Promise<SettingWriteResult> => {
    calls.push({ key, value })
    const ok = responses[responseIndex] ?? true
    responseIndex += 1
    return ok ? { ok: true } : { ok: false, code: 'invalid-input' }
  }
  const model = new SettingsFormModel(descriptor, initialValues, async (entries) => {
    entriesSeen.push([...entries])
    for (const entry of entries) {
      const result = await set(entry.key, entry.type === 'secret' ? entry.secret : entry.value)
      if (!result.ok) {
        return false
      }
    }
    return true
  })
  return { model, entriesSeen, calls }
}

test('初始快照：secret 草稿为空且不可保存', () => {
  const { model } = createForm()
  const snapshot = model.snapshot()
  assert.deepEqual(snapshot.secrets, [{ key: 'api-key', draft: '', configured: false }])
  assert.equal(
    snapshot.fields.find((item) => item.key === 'endpoint')?.draft,
    endpointField.default
  )
  assert.equal(snapshot.canSave, false)
  assert.equal(snapshot.dirtyCount, 0)
})

test('changeSecret 更新 secret 草稿，canSave 变为 true，并通知订阅者', () => {
  const { model } = createForm()
  let notifications = 0
  const unsubscribe = model.subscribe(() => {
    notifications += 1
  })
  model.changeSecret('api-key', 'sk-draft-fixture')
  const snapshot = model.snapshot()
  assert.deepEqual(snapshot.secrets, [
    { key: 'api-key', draft: 'sk-draft-fixture', configured: false },
  ])
  assert.equal(snapshot.canSave, true)
  assert.equal(snapshot.dirtyCount, 1)
  assert.equal(snapshot.fields.find((item) => item.key === 'endpoint')?.dirty, false)
  assert.equal(notifications, 1)
  unsubscribe()
  model.changeSecret('api-key', 'sk-next-fixture')
  assert.equal(notifications, 1)
})

test('普通 change 只写普通字段草稿，保存数据不含 secret', async () => {
  const { model, entriesSeen, calls } = createForm()
  model.change('endpoint', 'https://override.example.com', endpointField)
  assert.equal(model.snapshot().secrets.find((item) => item.key === 'api-key')?.draft, '')
  assert.equal(model.snapshot().canSave, true)
  assert.equal(await model.save(), true)
  assert.deepEqual(entriesSeen, [
    [{ key: 'endpoint', type: 'text', value: 'https://override.example.com' }],
  ])
  assert.deepEqual(calls, [{ key: 'endpoint', value: 'https://override.example.com' }])
  assert.equal(model.snapshot().secrets.find((item) => item.key === 'api-key')?.draft, '')
})

test('普通 change 不写 secret 草稿，changeSecret 不写普通字段草稿', () => {
  const { model } = createForm()
  model.change('api-key', 'sk-wrong-route', secretField)
  let snapshot = model.snapshot()
  assert.deepEqual(snapshot.secrets, [{ key: 'api-key', draft: '', configured: false }])
  assert.equal(snapshot.canSave, false)
  assert.equal(snapshot.dirtyCount, 0)
  model.changeSecret('endpoint', 'wrong-route')
  snapshot = model.snapshot()
  assert.equal(
    snapshot.fields.find((item) => item.key === 'endpoint')?.draft,
    'https://api.example.com'
  )
  assert.equal(snapshot.canSave, false)
})

test('secret-only 修改经 save 作为 secret 条目交给门面 set，成功后清空草稿并标记已配置', async () => {
  const { model, entriesSeen, calls } = createForm()
  model.changeSecret('api-key', 'sk-only-fixture')
  assert.equal(model.snapshot().canSave, true)
  assert.equal(await model.save(), true)
  assert.deepEqual(entriesSeen, [[{ key: 'api-key', type: 'secret', secret: 'sk-only-fixture' }]])
  assert.deepEqual(calls, [{ key: 'api-key', value: 'sk-only-fixture' }])
  const snapshot = model.snapshot()
  assert.deepEqual(snapshot.secrets, [{ key: 'api-key', draft: '', configured: true }])
  assert.equal(snapshot.canSave, false)
  assert.equal(snapshot.dirtyCount, 0)
  assert.equal(snapshot.saveFailed, false)
})

test('secret 草稿仅空白时不可保存，两端空白在提交前去除', async () => {
  const { model, entriesSeen, calls } = createForm()
  model.changeSecret('api-key', '   ')
  let snapshot = model.snapshot()
  assert.equal(snapshot.canSave, false)
  assert.equal(snapshot.dirtyCount, 0)
  assert.equal(await model.save(), true)
  assert.equal(entriesSeen.length, 0)
  assert.equal(calls.length, 0)
  model.changeSecret('api-key', '  sk-trimmed-fixture  ')
  snapshot = model.snapshot()
  assert.equal(snapshot.canSave, true)
  assert.equal(await model.save(), true)
  assert.deepEqual(entriesSeen, [
    [{ key: 'api-key', type: 'secret', secret: 'sk-trimmed-fixture' }],
  ])
  assert.deepEqual(calls, [{ key: 'api-key', value: 'sk-trimmed-fixture' }])
})

test('secret 保存失败保留草稿，重试成功后清空', async () => {
  const { model, entriesSeen, calls } = createForm([false, true])
  model.changeSecret('api-key', 'sk-retry-fixture')
  assert.equal(await model.save(), false)
  let snapshot = model.snapshot()
  assert.equal(snapshot.saveFailed, true)
  assert.equal(snapshot.canSave, true)
  assert.deepEqual(snapshot.secrets, [
    { key: 'api-key', draft: 'sk-retry-fixture', configured: false },
  ])
  assert.equal(snapshot.dirtyCount, 1)
  assert.equal(await model.save(), true)
  assert.equal(calls.length, 2)
  assert.deepEqual(entriesSeen, [
    [{ key: 'api-key', type: 'secret', secret: 'sk-retry-fixture' }],
    [{ key: 'api-key', type: 'secret', secret: 'sk-retry-fixture' }],
  ])
  snapshot = model.snapshot()
  assert.equal(snapshot.saveFailed, false)
  assert.deepEqual(snapshot.secrets, [{ key: 'api-key', draft: '', configured: true }])
  assert.equal(snapshot.canSave, false)
})
