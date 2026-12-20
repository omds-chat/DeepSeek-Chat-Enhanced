/**
 * 供应端点注册表的内存用例: 同 owner 替换、跨 owner 冲突、按 owner 注销与 provider 门面授权。
 * 不建 core 门面、不联网, 只使用注册表与插件上下文的同步登记成员。
 */
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import type { CoreCapabilityId } from '../dsc-core/index.js'
import type { CoreSourceDescriptor } from '../dsc-core/source-catalog.js'
import type { PluginRecord } from './registry.js'
import {
  declareSource,
  findSource,
  forgetSource,
  listSources,
  resetSources,
  sourceConflicts,
  sourceView,
} from './sources.js'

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
const { PluginCapabilityError, PluginRateLimitError, createPluginContext } = await import(
  './capabilities.js'
)

const sourceId = 'custom-openai'

const atA: CoreSourceDescriptor = {
  id: sourceId,
  label: 'Gateway A',
  format: 'openai-chat',
  baseUrl: 'https://a.example.com/v1',
  capabilities: ['text.generate', 'models.list'],
}

const atB: CoreSourceDescriptor = {
  ...atA,
  baseUrl: 'https://b.example.com/v1',
}

const atC: CoreSourceDescriptor = {
  ...atA,
  baseUrl: 'https://c.example.com/v1',
}

beforeEach(() => {
  resetSources()
})

test('declareSource: 同一 owner 同 id 的新定义替换旧条目, 新 baseUrl 生效且不产生冲突', () => {
  assert.deepEqual(declareSource('plugin-a', atA), [])
  assert.deepEqual(declareSource('plugin-a', atB), [])
  assert.equal(listSources().length, 1)
  assert.equal(findSource(sourceId)?.baseUrl, atB.baseUrl)
  assert.equal(findSource(sourceId)?.label, atB.label)
  assert.deepEqual(sourceConflicts(), [])
  assert.deepEqual(sourceView().owners[sourceId], ['plugin-a'])
  assert.deepEqual(sourceView().matrix['text.generate'], [sourceId])
})

test('declareSource: 同定义重复与仅展示名、能力顺序不同按无操作处理', () => {
  declareSource('plugin-a', atA)
  const repeated = declareSource('plugin-a', {
    ...atA,
    label: 'Renamed',
    capabilities: ['models.list', 'text.generate'],
  })
  assert.deepEqual(repeated, [])
  assert.equal(listSources().length, 1)
  assert.equal(findSource(sourceId)?.label, atA.label)
  assert.deepEqual(sourceConflicts(), [])
})

test('declareSource: 不同 owner 同 id 冲突时先声明者生效, 后声明者仍追加并报告冲突', () => {
  declareSource('plugin-a', atA)
  const conflicts = declareSource('plugin-b', atB)
  assert.equal(conflicts.length, 1)
  assert.equal(conflicts[0]?.keptOwner, 'plugin-a')
  assert.equal(conflicts[0]?.rejectedOwner, 'plugin-b')
  assert.deepEqual(conflicts[0]?.fields, ['baseUrl'])
  assert.equal(conflicts[0]?.kept.baseUrl, atA.baseUrl)
  assert.equal(conflicts[0]?.rejected.baseUrl, atB.baseUrl)
  assert.equal(findSource(sourceId)?.baseUrl, atA.baseUrl)
  assert.deepEqual(sourceView().owners[sourceId], ['plugin-a', 'plugin-b'])
  assert.deepEqual(sourceConflicts(), conflicts)
})

test('declareSource: 非首个 owner 更新自己的冲突声明仍不生效并报告与首声明者的冲突', () => {
  declareSource('plugin-a', atA)
  declareSource('plugin-b', atB)
  const conflicts = declareSource('plugin-b', atC)
  assert.equal(conflicts.length, 1)
  assert.equal(conflicts[0]?.keptOwner, 'plugin-a')
  assert.equal(conflicts[0]?.rejectedOwner, 'plugin-b')
  assert.equal(conflicts[0]?.kept.baseUrl, atA.baseUrl)
  assert.equal(conflicts[0]?.rejected.baseUrl, atC.baseUrl)
  assert.equal(findSource(sourceId)?.baseUrl, atA.baseUrl)
  assert.deepEqual(sourceView().owners[sourceId], ['plugin-a', 'plugin-b'])
  assert.equal(sourceConflicts()[0]?.rejected.baseUrl, atC.baseUrl)
})

test('declareSource: 首个 owner 更新自己的定义后, 与后声明者的冲突仍可见且以新定义为准', () => {
  declareSource('plugin-a', atA)
  declareSource('plugin-b', atB)
  assert.deepEqual(declareSource('plugin-a', atC), [])
  const conflicts = sourceConflicts()
  assert.equal(conflicts.length, 1)
  assert.equal(conflicts[0]?.keptOwner, 'plugin-a')
  assert.equal(conflicts[0]?.kept.baseUrl, atC.baseUrl)
  assert.equal(conflicts[0]?.rejectedOwner, 'plugin-b')
  assert.equal(conflicts[0]?.rejected.baseUrl, atB.baseUrl)
  assert.equal(findSource(sourceId)?.baseUrl, atC.baseUrl)
  assert.deepEqual(sourceView().owners[sourceId], ['plugin-a', 'plugin-b'])
})

test('declareSource: 后声明者改成与生效定义一致后冲突消失并合入能力', () => {
  declareSource('plugin-a', { ...atA, capabilities: ['models.list'] })
  assert.equal(declareSource('plugin-b', atB).length, 1)
  assert.deepEqual(declareSource('plugin-b', { ...atA, capabilities: ['text.generate'] }), [])
  assert.deepEqual(sourceConflicts(), [])
  assert.deepEqual([...(findSource(sourceId)?.capabilities ?? [])], ['text.generate', 'models.list'])
  assert.deepEqual(sourceView().owners[sourceId], ['plugin-a', 'plugin-b'])
})

test('forgetSource: 只撤销指定 owner 的指定 id, 其他 owner 的声明保留并接替生效', () => {
  const otherId: CoreSourceDescriptor = {
    id: 'other-source',
    label: 'Other',
    format: 'anthropic-messages',
    baseUrl: 'https://other.example.com',
    capabilities: ['text.generate'],
  }
  declareSource('plugin-a', atA)
  declareSource('plugin-a', otherId)
  declareSource('plugin-b', atB)
  forgetSource('plugin-a', 'other-source')
  assert.equal(findSource('other-source'), undefined)
  assert.equal(findSource(sourceId)?.baseUrl, atA.baseUrl)
  forgetSource('plugin-c', sourceId)
  assert.equal(sourceConflicts().length, 1)
  forgetSource('plugin-a', sourceId)
  assert.equal(findSource(sourceId)?.baseUrl, atB.baseUrl)
  assert.deepEqual(sourceView().owners[sourceId], ['plugin-b'])
  assert.deepEqual(sourceConflicts(), [])
  forgetSource('plugin-a', sourceId)
  assert.equal(findSource(sourceId)?.baseUrl, atB.baseUrl)
})

const createContext = (id: string, capabilities: CoreCapabilityId[]) => {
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
    core: {} as never,
    credential: {} as never,
    report: () => {},
    announceAsset: () => {},
    download: async () => new Uint8Array(),
    declareSource: (pluginId, descriptor) => declareSource(pluginId, descriptor),
  })
}

test('provider.unregisterSource: 只撤销本插件自己的声明, 不动其他插件的同 id 与其他 id', () => {
  declareSource('plugin-a', atA)
  declareSource('plugin-b', atB)
  declareSource('plugin-b', {
    id: 'other-source',
    label: 'Other',
    format: 'anthropic-messages',
    baseUrl: 'https://other.example.com',
    capabilities: ['text.generate'],
  })
  const context = createContext('plugin-a', ['provider:source'])
  context.provider.unregisterSource(sourceId)
  assert.equal(findSource(sourceId)?.baseUrl, atB.baseUrl)
  assert.deepEqual(sourceView().owners[sourceId], ['plugin-b'])
  assert.deepEqual(sourceConflicts(), [])
  context.provider.unregisterSource('other-source')
  assert.equal(findSource('other-source')?.baseUrl, 'https://other.example.com')
  context.provider.unregisterSource('not-declared')
  assert.equal(findSource(sourceId)?.baseUrl, atB.baseUrl)
})

test('provider.registerSource: 同插件同 id 的新定义替换旧定义, unregisterSource 未授权时拒绝', () => {
  const allowed = createContext('plugin-a', ['provider:source'])
  allowed.provider.registerSource(atA)
  allowed.provider.registerSource(atB)
  assert.equal(findSource(sourceId)?.baseUrl, atB.baseUrl)
  assert.deepEqual(sourceConflicts(), [])
  const denied = createContext('plugin-c', [])
  assert.throws(
    () => denied.provider.unregisterSource(sourceId),
    (error: unknown) => error instanceof PluginCapabilityError
  )
  assert.equal(findSource(sourceId)?.baseUrl, atB.baseUrl)
})

test('provider.unregisterSource: 不占 provider:source 的限流名额, 注销后仍可重新声明', () => {
  const context = createContext('plugin-a', ['provider:source'])
  for (let index = 0; index < 50; index += 1) {
    context.provider.registerSource(atA)
  }
  assert.doesNotThrow(() => context.provider.unregisterSource(sourceId))
  assert.equal(findSource(sourceId), undefined)
  assert.throws(
    () => context.provider.registerSource(atB),
    (error: unknown) => error instanceof PluginRateLimitError
  )
})
