/**
 * 插件设置 secret 字段到供应端点凭证库的映射测试。
 * 用内存 localStorage 夹具承载设置覆盖层; Node 下没有 IndexedDB, 凭证库走其内存镜像。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readPluginSecretConfigured, readSourceCredential } from './credentials.js'
import {
  checkSettingDescriptor,
  declareSettings,
  forgetSettings,
  pluginSettingOverridesForPlugin,
  pluginSettingsFacade,
  type SettingDescriptor,
  type SettingFieldDescriptor,
} from './pluginSettings.js'

class MemoryStorage {
  private readonly values = new Map<string, string>()

  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value)
  }

  removeItem(key: string): void {
    this.values.delete(key)
  }
}

Object.defineProperty(globalThis, 'localStorage', {
  value: new MemoryStorage(),
  configurable: true,
})

const accept = (fields: readonly SettingFieldDescriptor[]): SettingDescriptor => {
  const checked = checkSettingDescriptor({ fields }, () => false)
  if (!checked.ok) {
    throw new Error('descriptor rejected: ' + checked.problem)
  }
  return checked.descriptor
}

const register = (
  pluginId: string,
  fields: readonly SettingFieldDescriptor[]
): { descriptor: SettingDescriptor; facade: ReturnType<typeof pluginSettingsFacade> } => {
  forgetSettings(pluginId)
  const descriptor = accept(fields)
  declareSettings(pluginId, descriptor)
  return { descriptor, facade: pluginSettingsFacade(pluginId) }
}

const mappedFields = (sourceId: string): SettingFieldDescriptor[] => [
  { key: 'base-url', type: 'text', label: 'Base URL', default: 'https://default.example.com/v1', maxLength: 200 },
  {
    key: 'api-key',
    type: 'secret',
    label: 'API Key',
    sourceCredential: { sourceId, baseUrlFieldKey: 'base-url' },
  },
]

const secretView = async (
  facade: ReturnType<typeof pluginSettingsFacade>
): Promise<boolean | undefined> =>
  (await facade.values()).find((view) => view.key === 'api-key')?.secretConfigured

test('sourceCredential: 固定 baseUrl 的 secret 字段被接受, 基址规范化后进入描述', () => {
  const checked = checkSettingDescriptor(
    {
      fields: [
        {
          key: 'api-key',
          type: 'secret',
          label: 'API Key',
          sourceCredential: { sourceId: 'fixed-source', baseUrl: 'HTTPS://API.Example.com:443/v1/' },
        },
      ],
    },
    () => false
  )
  assert.equal(checked.ok, true)
  if (!checked.ok) {
    return
  }
  assert.deepEqual(checked.descriptor.fields[0]?.sourceCredential, {
    sourceId: 'fixed-source',
    baseUrl: 'https://api.example.com/v1',
  })
  assert.ok(JSON.stringify(checked.descriptor).includes('"sourceCredential"'), '映射计入描述序列化')
})

test('sourceCredential: 非法映射整份描述被拒绝', () => {
  const cases: readonly { readonly name: string; readonly fields: readonly unknown[] }[] = [
    {
      name: '非 secret 字段带映射',
      fields: [
        {
          key: 'api-key',
          type: 'text',
          label: 'Text',
          default: '',
          sourceCredential: { sourceId: 'mapped-source', baseUrl: 'https://api.example.com' },
        },
      ],
    },
    {
      name: '映射不是对象',
      fields: [{ key: 'api-key', type: 'secret', label: 'API Key', sourceCredential: null }],
    },
    {
      name: 'sourceId 不合法',
      fields: [
        {
          key: 'api-key',
          type: 'secret',
          label: 'API Key',
          sourceCredential: { sourceId: 'Bad:Id', baseUrl: 'https://api.example.com' },
        },
      ],
    },
    {
      name: '同时给出两种基址',
      fields: [
        { key: 'base-url', type: 'text', label: 'Base URL', default: '' },
        {
          key: 'api-key',
          type: 'secret',
          label: 'API Key',
          sourceCredential: {
            sourceId: 'mapped-source',
            baseUrl: 'https://api.example.com',
            baseUrlFieldKey: 'base-url',
          },
        },
      ],
    },
    {
      name: '两种基址都不给',
      fields: [{ key: 'api-key', type: 'secret', label: 'API Key', sourceCredential: { sourceId: 'mapped-source' } }],
    },
    {
      name: '固定 baseUrl 非 https 且非回环',
      fields: [
        {
          key: 'api-key',
          type: 'secret',
          label: 'API Key',
          sourceCredential: { sourceId: 'mapped-source', baseUrl: 'http://api.example.com' },
        },
      ],
    },
    {
      name: '固定 baseUrl 带 query',
      fields: [
        {
          key: 'api-key',
          type: 'secret',
          label: 'API Key',
          sourceCredential: { sourceId: 'mapped-source', baseUrl: 'https://api.example.com?x=1' },
        },
      ],
    },
    {
      name: 'baseUrlFieldKey 不合法',
      fields: [
        {
          key: 'api-key',
          type: 'secret',
          label: 'API Key',
          sourceCredential: { sourceId: 'mapped-source', baseUrlFieldKey: 'BadKey' },
        },
      ],
    },
    {
      name: 'baseUrlFieldKey 指向不存在的字段',
      fields: [
        {
          key: 'api-key',
          type: 'secret',
          label: 'API Key',
          sourceCredential: { sourceId: 'mapped-source', baseUrlFieldKey: 'missing-url' },
        },
      ],
    },
    {
      name: 'baseUrlFieldKey 指向 switch 字段',
      fields: [
        { key: 'enabled', type: 'switch', label: 'Enabled', default: true },
        {
          key: 'api-key',
          type: 'secret',
          label: 'API Key',
          sourceCredential: { sourceId: 'mapped-source', baseUrlFieldKey: 'enabled' },
        },
      ],
    },
    {
      name: 'baseUrlFieldKey 指向 secret 字段',
      fields: [
        { key: 'other-key', type: 'secret', label: 'Other Key' },
        {
          key: 'api-key',
          type: 'secret',
          label: 'API Key',
          sourceCredential: { sourceId: 'mapped-source', baseUrlFieldKey: 'other-key' },
        },
      ],
    },
  ]
  for (const item of cases) {
    const checked = checkSettingDescriptor({ fields: item.fields }, () => false)
    assert.equal(checked.ok, false, item.name)
    if (!checked.ok) {
      assert.equal(checked.problem, 'invalid-source-credential', item.name)
    }
  }
})

test('固定映射的 secret: 写入 source credential 而不写 plugin-secret, reset 清除', async () => {
  const pluginId = 'dsc-fixed-credential'
  const sourceId = 'fixed-credential-source'
  const baseUrl = 'https://fixed.example.com/v1'
  const { facade } = register(pluginId, [
    {
      key: 'api-key',
      type: 'secret',
      label: 'API Key',
      sourceCredential: { sourceId, baseUrl },
    },
  ])
  assert.deepEqual(await facade.set('api-key', '  sk-fixed  '), { ok: true })
  const stored = await readSourceCredential(sourceId, baseUrl)
  assert.equal(stored.status, 'ok')
  assert.equal(stored.credential?.apiKey, 'sk-fixed')
  assert.equal(await readPluginSecretConfigured(pluginId, 'api-key'), false, '映射字段不双写 plugin-secret')
  assert.equal(await secretView(facade), true)
  assert.deepEqual(await pluginSettingOverridesForPlugin(pluginId), {
    'api-key': { overridden: false, secretConfigured: true },
  })
  assert.deepEqual(await facade.reset('api-key'), { ok: true })
  assert.equal((await readSourceCredential(sourceId, baseUrl)).status, 'missing')
  assert.equal(await secretView(facade), false)
})

test('字段映射的 secret: 按 baseUrl 生效值写入, 改基址后旧凭证 stale 不再算已配置', async () => {
  const pluginId = 'dsc-derived-credential'
  const sourceId = 'derived-credential-source'
  const baseA = 'https://a.example.com/v1'
  const baseB = 'https://b.example.com/v1'
  const baseC = 'https://c.example.com/v1'
  const { facade } = register(pluginId, mappedFields(sourceId))
  assert.deepEqual(await facade.set('base-url', baseA), { ok: true })
  assert.deepEqual(await facade.set('api-key', 'key-a'), { ok: true })
  assert.equal((await readSourceCredential(sourceId, baseA)).status, 'ok')
  assert.equal(await secretView(facade), true)
  assert.deepEqual(await facade.set('base-url', baseB), { ok: true })
  assert.equal(await secretView(facade), false, '新基址没有凭证, 不能沿用旧基址的 Key')
  assert.equal((await readSourceCredential(sourceId, baseB)).status, 'stale', '同端点 id 的旧基址记录使新基址为 stale')
  assert.equal((await readSourceCredential(sourceId, baseA)).status, 'ok', '旧基址记录保留')
  assert.deepEqual(await facade.set('api-key', 'key-b'), { ok: true })
  assert.equal((await readSourceCredential(sourceId, baseB)).credential?.apiKey, 'key-b')
  assert.deepEqual(await facade.set('base-url', baseC), { ok: true })
  assert.equal(await secretView(facade), false)
  assert.equal((await readSourceCredential(sourceId, baseC)).status, 'stale', '同端点 id 的其它基址记录使新基址为 stale')
  assert.deepEqual(await facade.set('api-key', 'key-c'), { ok: true })
  assert.equal((await readSourceCredential(sourceId, baseC)).credential?.apiKey, 'key-c')
  assert.equal(await secretView(facade), true)
})

test('字段映射的 secret: baseUrl 为空或非法时返回 invalid-input, 不写任何凭证', async () => {
  const pluginId = 'dsc-unresolved-credential'
  const sourceId = 'unresolved-credential-source'
  const { facade } = register(pluginId, [
    { key: 'base-url', type: 'text', label: 'Base URL', default: '', maxLength: 200 },
    {
      key: 'api-key',
      type: 'secret',
      label: 'API Key',
      sourceCredential: { sourceId, baseUrlFieldKey: 'base-url' },
    },
  ])
  const empty = await facade.set('api-key', 'sk-empty')
  assert.equal(empty.ok, false)
  if (!empty.ok) {
    assert.equal(empty.code, 'invalid-input')
  }
  assert.equal(await secretView(facade), false)
  assert.equal(await readPluginSecretConfigured(pluginId, 'api-key'), false)
  assert.deepEqual(await facade.set('base-url', 'http://remote.example.com/v1'), { ok: true })
  const invalid = await facade.set('api-key', 'sk-invalid')
  assert.equal(invalid.ok, false)
  if (!invalid.ok) {
    assert.equal(invalid.code, 'invalid-input')
  }
  assert.equal(await secretView(facade), false)
})

test('字段映射的 secret: 回环 http 基址按默认策略允许', async () => {
  const pluginId = 'dsc-loopback-credential'
  const sourceId = 'loopback-credential-source'
  const baseUrl = 'http://127.0.0.1:11434/v1'
  const { facade } = register(pluginId, [
    { key: 'base-url', type: 'text', label: 'Base URL', default: baseUrl, maxLength: 200 },
    {
      key: 'api-key',
      type: 'secret',
      label: 'API Key',
      sourceCredential: { sourceId, baseUrlFieldKey: 'base-url' },
    },
  ])
  assert.deepEqual(await facade.set('api-key', 'sk-local'), { ok: true })
  assert.equal((await readSourceCredential(sourceId, baseUrl)).credential?.apiKey, 'sk-local')
  assert.equal(await secretView(facade), true)
})

test('reset: 只清除当前映射基址的凭证, 同端点其它基址记录不受影响', async () => {
  const pluginId = 'dsc-reset-isolation'
  const sourceId = 'reset-isolation-source'
  const baseA = 'https://reset-a.example.com/v1'
  const baseB = 'https://reset-b.example.com/v1'
  const { facade } = register(pluginId, mappedFields(sourceId))
  assert.deepEqual(await facade.set('base-url', baseA), { ok: true })
  assert.deepEqual(await facade.set('api-key', 'key-a'), { ok: true })
  assert.deepEqual(await facade.set('base-url', baseB), { ok: true })
  assert.deepEqual(await facade.set('api-key', 'key-b'), { ok: true })
  assert.deepEqual(await facade.reset('api-key'), { ok: true })
  assert.equal((await readSourceCredential(sourceId, baseA)).credential?.apiKey, 'key-a')
  assert.equal((await readSourceCredential(sourceId, baseB)).status, 'stale', '当前基址记录已删, 旧基址仍保留')
  assert.equal(await secretView(facade), false)
  assert.deepEqual(await facade.set('base-url', baseA), { ok: true })
  assert.equal(await secretView(facade), true, '切回旧基址仍可读到旧记录')
  assert.deepEqual(await facade.reset('api-key'), { ok: true })
  assert.equal((await readSourceCredential(sourceId, baseA)).status, 'missing')
})

test('resetAll: 按重置前的覆盖值清理映射凭证, 并同时清理无映射 secret', async () => {
  const pluginId = 'dsc-reset-all-credential'
  const sourceId = 'reset-all-credential-source'
  const baseA = 'https://default.example.com/v1'
  const baseB = 'https://override.example.com/v1'
  const { facade } = register(pluginId, [
    ...mappedFields(sourceId),
    { key: 'legacy-key', type: 'secret', label: 'Legacy Key' },
  ])
  assert.deepEqual(await facade.set('base-url', baseB), { ok: true })
  assert.deepEqual(await facade.set('api-key', 'key-b'), { ok: true })
  assert.deepEqual(await facade.set('legacy-key', 'legacy-value'), { ok: true })
  await facade.resetAll()
  assert.equal((await readSourceCredential(sourceId, baseB)).status, 'missing', '应清理覆盖后的基址记录')
  assert.equal((await readSourceCredential(sourceId, baseA)).status, 'missing')
  assert.equal(await readPluginSecretConfigured(pluginId, 'legacy-key'), false)
  const views = await facade.values()
  assert.equal(views.find((view) => view.key === 'base-url')?.value, baseA)
  assert.equal(views.find((view) => view.key === 'base-url')?.overridden, false)
  assert.equal(views.find((view) => view.key === 'api-key')?.secretConfigured, false)
  assert.equal(views.find((view) => view.key === 'legacy-key')?.secretConfigured, false)
})

test('无映射的 secret 回归: 仍写 plugin-secret, 不产生 source credential', async () => {
  const pluginId = 'dsc-unmapped-secret'
  const { facade } = register(pluginId, [{ key: 'token', type: 'secret', label: 'Token' }])
  assert.deepEqual(await facade.set('token', 'legacy-secret'), { ok: true })
  assert.equal(await readPluginSecretConfigured(pluginId, 'token'), true)
  const views = await facade.values()
  assert.deepEqual(views, [{ key: 'token', type: 'secret', overridden: false, secretConfigured: true }])
  assert.deepEqual(await pluginSettingOverridesForPlugin(pluginId), {
    token: { overridden: false, secretConfigured: true },
  })
  assert.deepEqual(await facade.reset('token'), { ok: true })
  assert.equal(await readPluginSecretConfigured(pluginId, 'token'), false)
  assert.equal((await facade.values())[0]?.secretConfigured, false)
})

test('映射的 secret: 超过长度上限或映射无法解析时拒绝, 不影响已有凭证', async () => {
  const pluginId = 'dsc-mapped-secret-limit'
  const sourceId = 'mapped-secret-limit-source'
  const baseUrl = 'https://limit.example.com/v1'
  const { facade } = register(pluginId, [
    { key: 'base-url', type: 'text', label: 'Base URL', default: baseUrl, maxLength: 200 },
    {
      key: 'api-key',
      type: 'secret',
      label: 'API Key',
      sourceCredential: { sourceId, baseUrlFieldKey: 'base-url' },
    },
  ])
  assert.deepEqual(await facade.set('api-key', 'sk-keep'), { ok: true })
  const tooLong = await facade.set('api-key', 'x'.repeat(4097))
  assert.equal(tooLong.ok, false)
  if (!tooLong.ok) {
    assert.equal(tooLong.code, 'invalid-input')
  }
  assert.equal((await readSourceCredential(sourceId, baseUrl)).credential?.apiKey, 'sk-keep')
  assert.deepEqual(await facade.set('base-url', ''), { ok: true })
  const unresolvedReset = await facade.reset('api-key')
  assert.equal(unresolvedReset.ok, false)
  if (!unresolvedReset.ok) {
    assert.equal(unresolvedReset.code, 'invalid-input')
  }
  assert.equal((await readSourceCredential(sourceId, baseUrl)).credential?.apiKey, 'sk-keep')
})
