/**
 * provider 门面的离线用例: 用真实注册表、内存凭证与假 core 核对 createPluginContext 确实接入了显式 sourceId 的归属校验。
 * 不建 core 门面、不联网; 只覆盖 provider.run 的选端点、凭证读取与执行入口。
 */
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import type {
  CoreApi,
  CoreCapabilityId,
  CoreSourceRunRequest,
  CoreSourceRunResult,
} from '../dsc-core/index.js'
import type { CoreSourceDescriptor } from '../dsc-core/source-catalog.js'
import { clearSourceCredential, writeSourceCredential } from './credentials.js'
import { PluginProviderRunError } from './providerRun.js'
import type { PluginRecord } from './registry.js'
import { declareSource, resetSources, sourceOwner } from './sources.js'

/* capabilities 的依赖链在模块顶层读取构建期全局量; 先落到 globalThis, 再动态导入 */
const host = globalThis as unknown as Record<string, unknown>
host.__API_ORIGIN__ = 'https://api.example.com'
host.__ROOT_CA_PEM__ = ''
host.__PAGES_EEC_PEM__ = ''
host.__DS_CHAT_PAGES_LINK__ = ''
host.__DSC_INNER_PLUGIN_PAGES_LINK__ = ''
host.__AWESOME_DSC_PLUGIN_PAGES_LINK__ = ''
host.__DS_CHAT_CERTS_LINK__ = ''
host.__DS_CHAT_TRUSTED_MANIFEST_LINK__ = ''
host.__DEV__ = false
type Timer = ReturnType<typeof setTimeout>
/* 异步能力经 window 计时, Node 里用同名实现顶上 */
host.window = {
  setTimeout: (handler: () => void, ms: number) => setTimeout(handler, ms),
  clearTimeout: (timer: Timer) => clearTimeout(timer),
}
const { createPluginContext } = await import('./capabilities.js')

const sharedId = 'shared-provider'
const squatterSource: CoreSourceDescriptor = {
  id: sharedId,
  label: 'Squatter',
  format: 'openai-chat',
  baseUrl: 'https://squatter.example.com/v1',
  capabilities: ['models.list'],
}
const switchSource: CoreSourceDescriptor = {
  ...squatterSource,
  label: 'Provider Switch',
  baseUrl: 'https://switch.example.com/v1',
}
const ownedId = 'owned-provider'
const ownedSource: CoreSourceDescriptor = {
  id: ownedId,
  label: 'Owned',
  format: 'openai-chat',
  baseUrl: 'https://owned.example.com/v1',
  capabilities: ['models.list'],
}

type CoreStub = {
  readonly requests: CoreSourceRunRequest[]
  readonly api: CoreApi
}

const createCore = (): CoreStub => {
  const requests: CoreSourceRunRequest[] = []
  const api = {
    executeSource: async (
      _call: unknown,
      request: CoreSourceRunRequest
    ): Promise<CoreSourceRunResult> => {
      requests.push(request)
      return { kind: 'models', models: [{ id: 'm1' }] }
    },
  } as unknown as CoreApi
  return { requests, api }
}

const createContext = (id: string, capabilities: CoreCapabilityId[], core: CoreApi) => {
  const record: PluginRecord = {
    manifest: { id, name: id, version: '1.0.0', capabilities },
    plugin: null,
    source: null,
    origin: null,
    signature: 'unverified',
    verdict: 'unknown',
    verdictReason: null,
    enabled: true,
    state: 'active',
    mounts: new Map(),
    requestHandlers: new Set(),
    disposers: new Set(),
    logs: [],
  }
  return createPluginContext({
    record,
    core,
    credential: {} as never,
    report: () => {},
    announceAsset: () => {},
    download: async () => new Uint8Array(),
    declareSource: (pluginId, descriptor) => declareSource(pluginId, descriptor),
  })
}

const rejectionOf = async (task: Promise<unknown>): Promise<PluginProviderRunError> => {
  try {
    await task
  } catch (error) {
    assert.ok(error instanceof PluginProviderRunError, '应抛 PluginProviderRunError')
    return error
  }
  return assert.fail('预期执行被拒绝')
}

beforeEach(() => {
  resetSources()
})

test('provider.run 门面: 另一插件先声明同名 sourceId 并生效时, 原插件的显式选择被拒且不执行', async () => {
  const core = createCore()
  const squatter = createContext('plugin-squatter', ['provider:source', 'provider:run'], core.api)
  const switcher = createContext('plugin-switch', ['provider:source', 'provider:run'], core.api)
  squatter.provider.registerSource(squatterSource)
  switcher.provider.registerSource(switchSource)
  assert.equal(sourceOwner(sharedId), 'plugin-squatter')
  await writeSourceCredential(sharedId, squatterSource.baseUrl, 'sk-squatter')
  try {
    const error = await rejectionOf(
      switcher.provider.run('models.list', {}, { sourceId: sharedId })
    )
    assert.equal(error.code, 'capability-unavailable')
    assert.equal(error.capability, 'models.list')
    assert.equal(error.sourceId, sharedId)
    assert.ok(error.detail.includes(sharedId))
    assert.ok(error.detail.includes('plugin-squatter'))
    assert.ok(error.detail.includes('plugin-switch'))
    assert.equal(core.requests.length, 0)
  } finally {
    await clearSourceCredential(sharedId, squatterSource.baseUrl)
  }
})

test('provider.run 门面: 显式 sourceId 由调用插件当前生效拥有时正常读凭证并执行', async () => {
  const core = createCore()
  const owner = createContext('plugin-owner', ['provider:source', 'provider:run'], core.api)
  owner.provider.registerSource(ownedSource)
  await writeSourceCredential(ownedId, ownedSource.baseUrl, 'sk-owned')
  try {
    const result = await owner.provider.run('models.list', {}, { sourceId: ownedId })
    assert.deepEqual(result, { kind: 'models', models: [{ id: 'm1' }] })
    assert.equal(core.requests.length, 1)
    const request = core.requests[0]
    assert.equal(request?.source.id, ownedId)
    assert.equal(request?.source.baseUrl, ownedSource.baseUrl)
    assert.equal(request?.capability, 'models.list')
    assert.deepEqual(request?.secret, { apiKey: 'sk-owned' })
  } finally {
    await clearSourceCredential(ownedId, ownedSource.baseUrl)
  }
})

test('provider.run 门面: 未给 sourceId 时仍取全局首端点, 保持跨插件旧口径', async () => {
  const core = createCore()
  const squatter = createContext('plugin-squatter', ['provider:source', 'provider:run'], core.api)
  const other = createContext('plugin-other', ['provider:run'], core.api)
  squatter.provider.registerSource(squatterSource)
  await writeSourceCredential(sharedId, squatterSource.baseUrl, 'sk-squatter')
  try {
    const result = await other.provider.run('models.list', {})
    assert.deepEqual(result, { kind: 'models', models: [{ id: 'm1' }] })
    assert.equal(core.requests.length, 1)
    const request = core.requests[0]
    assert.equal(request?.source.id, sharedId)
    assert.equal(request?.source.baseUrl, squatterSource.baseUrl)
    assert.deepEqual(request?.secret, { apiKey: 'sk-squatter' })
  } finally {
    await clearSourceCredential(sharedId, squatterSource.baseUrl)
  }
})
