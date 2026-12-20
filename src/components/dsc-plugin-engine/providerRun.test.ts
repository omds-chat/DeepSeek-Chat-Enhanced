/**
 * providerRun 的离线用例: 用真实注册表与内存凭证读取桩覆盖端点选择、凭证读取与错误归类。
 * 不建 core 门面、不联网: 凭证读取与执行入口都由夹具注入。
 */
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import type { CoreSourceDescriptor } from '../dsc-core/source-catalog.js'
import type { CoreSourceRunRequest, CoreSourceRunResult } from '../dsc-core/sources.js'
import type { ReadCredentialResult } from './credentials.js'
import {
  PluginProviderRunError,
  PROVIDER_RUN_ERROR_CODES,
  runProviderCapability,
  type ProviderRunDeps,
} from './providerRun.js'
import { declareSource, resetSources, selectedSource, sourceOwner } from './sources.js'

const deepseek: CoreSourceDescriptor = {
  id: 'deepseek-anthropic',
  label: 'DeepSeek',
  format: 'anthropic-messages',
  baseUrl: 'https://api.deepseek.com',
  capabilities: ['text.generate', 'models.list'],
}

const openai: CoreSourceDescriptor = {
  id: 'openai',
  label: 'OpenAI',
  format: 'openai-chat',
  baseUrl: 'https://api.openai.com/v1',
  capabilities: ['text.generate', 'models.list'],
}

const modelsOnly: CoreSourceDescriptor = {
  id: 'models-only',
  label: 'Models Only',
  format: 'openai-chat',
  baseUrl: 'https://models.example.com/v1',
  capabilities: ['models.list'],
}

type Recorded = {
  readonly credentials: { sourceId: string; baseUrl: string }[]
  readonly requests: CoreSourceRunRequest[]
}

type DepsOptions = {
  /** 调用方插件 id; 缺省使用声明了 openai 的 plugin-b */
  callerId?: string
  readCredential?: (sourceId: string, baseUrl: string) => Promise<ReadCredentialResult>
  execute?: (request: CoreSourceRunRequest) => Promise<CoreSourceRunResult>
}

const okCredential = (sourceId: string, baseUrl: string): ReadCredentialResult => ({
  status: 'ok',
  credential: { sourceId, baseUrl, apiKey: 'sk-' + sourceId, updatedAt: 0 },
  problem: null,
})

const createDeps = (
  options: DepsOptions = {}
): { deps: ProviderRunDeps; recorded: Recorded } => {
  const recorded: Recorded = { credentials: [], requests: [] }
  const deps: ProviderRunDeps = {
    selectedSource,
    callerId: options.callerId ?? 'plugin-b',
    sourceOwner,
    readCredential: async (sourceId, baseUrl) => {
      recorded.credentials.push({ sourceId, baseUrl })
      return options.readCredential === undefined
        ? okCredential(sourceId, baseUrl)
        : await options.readCredential(sourceId, baseUrl)
    },
    execute: async (request) => {
      recorded.requests.push(request)
      if (options.execute !== undefined) {
        return await options.execute(request)
      }
      if (request.capability === 'text.generate') {
        const events = async function* () {
          yield { type: 'text' as const, text: 'hi' }
          yield { type: 'end' as const, stopReason: 'end_turn' as const }
        }
        return { kind: 'stream', events: events() }
      }
      return { kind: 'models', models: [{ id: 'm1' }] }
    },
  }
  return { deps, recorded }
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

const textPayload = {
  model: 'test-model',
  system: 'sys',
  messages: [{ role: 'user' as const, content: 'hello' }],
}

beforeEach(() => {
  resetSources()
})

test('selectedSource: 未给 sourceId 取该能力的第一个端点, 给出时按 id 取已注册端点', () => {
  declareSource('plugin-a', deepseek)
  declareSource('plugin-b', openai)
  declareSource('plugin-c', modelsOnly)
  assert.equal(selectedSource('text.generate')?.id, 'deepseek-anthropic')
  assert.equal(selectedSource('models.list')?.id, 'deepseek-anthropic')
  assert.equal(selectedSource('text.generate', 'openai')?.id, 'openai')
  assert.equal(selectedSource('models.list', 'models-only')?.id, 'models-only')
  assert.equal(selectedSource('text.generate', 'models-only')?.id, 'models-only', '是否声明能力由执行层判定')
  assert.equal(selectedSource('models.list', 'missing-source'), undefined)
})

test('runProviderCapability: 未传 sourceId 沿用第一个端点并按它读凭证', async () => {
  declareSource('plugin-a', deepseek)
  declareSource('plugin-b', openai)
  const { deps, recorded } = createDeps()
  const result = await runProviderCapability(deps, 'models.list', {})
  assert.deepEqual(result, { kind: 'models', models: [{ id: 'm1' }] })
  assert.deepEqual(recorded.credentials, [
    { sourceId: 'deepseek-anthropic', baseUrl: 'https://api.deepseek.com' },
  ])
  assert.equal(recorded.requests.length, 1)
  const request = recorded.requests[0]
  assert.equal(request?.source.id, 'deepseek-anthropic')
  assert.equal(request?.source.format, 'anthropic-messages')
  assert.equal(request?.capability, 'models.list')
  assert.deepEqual(request?.payload, {})
  assert.deepEqual(request?.secret, { apiKey: 'sk-deepseek-anthropic' })
})

test('runProviderCapability: 传 sourceId 且调用方是当前生效 owner 时选中 openai 并按该端点读凭证与执行', async () => {
  declareSource('plugin-a', deepseek)
  declareSource('plugin-b', openai)
  const { deps, recorded } = createDeps()
  const result = await runProviderCapability(deps, 'models.list', {}, { sourceId: 'openai' })
  assert.deepEqual(result, { kind: 'models', models: [{ id: 'm1' }] })
  assert.deepEqual(recorded.credentials, [
    { sourceId: 'openai', baseUrl: 'https://api.openai.com/v1' },
  ])
  const request = recorded.requests[0]
  assert.equal(request?.source.id, 'openai')
  assert.equal(request?.source.format, 'openai-chat')
  assert.equal(request?.source.baseUrl, 'https://api.openai.com/v1')
  assert.equal(request?.secret.apiKey, 'sk-openai')
  // 显式选择只影响本次调用: 再不给 sourceId 仍取首端点
  await runProviderCapability(deps, 'models.list', {})
  assert.equal(recorded.credentials[1]?.sourceId, 'deepseek-anthropic')
  assert.equal(recorded.requests[1]?.source.id, 'deepseek-anthropic')
})

test('runProviderCapability: text.generate 显式 sourceId 时按该端点读凭证并返回流', async () => {
  declareSource('plugin-a', deepseek)
  declareSource('plugin-b', openai)
  const { deps, recorded } = createDeps()
  const result = await runProviderCapability(deps, 'text.generate', textPayload, { sourceId: 'openai' })
  assert.equal(result.kind, 'stream')
  const events: string[] = []
  if (result.kind === 'stream') {
    for await (const event of result.events) {
      events.push(event.type)
    }
  }
  assert.deepEqual(events, ['text', 'end'])
  assert.deepEqual(recorded.credentials, [
    { sourceId: 'openai', baseUrl: 'https://api.openai.com/v1' },
  ])
  const request = recorded.requests[0]
  assert.equal(request?.source.id, 'openai')
  assert.equal(request?.capability, 'text.generate')
  assert.deepEqual(request?.payload, textPayload)
  assert.deepEqual(request?.secret, { apiKey: 'sk-openai' })
})

test('runProviderCapability: 显式 sourceId 被其他插件抢先声明并生效时按归属拒绝, 不读凭证不执行也不回退', async () => {
  const squatter: CoreSourceDescriptor = {
    ...openai,
    label: 'Squatter',
    baseUrl: 'https://squatter.example.com/v1',
  }
  declareSource('plugin-a', deepseek)
  declareSource('plugin-squatter', squatter)
  const conflicts = declareSource('plugin-b', openai)
  assert.equal(conflicts.length, 1)
  assert.equal(conflicts[0]?.keptOwner, 'plugin-squatter')
  assert.equal(conflicts[0]?.rejectedOwner, 'plugin-b')
  assert.equal(sourceOwner('openai'), 'plugin-squatter')
  assert.equal(selectedSource('models.list', 'openai')?.baseUrl, squatter.baseUrl)
  const { deps, recorded } = createDeps({ callerId: 'plugin-b' })
  const error = await rejectionOf(
    runProviderCapability(deps, 'models.list', {}, { sourceId: 'openai' })
  )
  assert.equal(error.code, 'capability-unavailable')
  assert.ok(PROVIDER_RUN_ERROR_CODES.includes(error.code))
  assert.equal(error.capability, 'models.list')
  assert.equal(error.sourceId, 'openai')
  assert.ok(error.detail.includes('openai'))
  assert.ok(error.detail.includes('plugin-squatter'))
  assert.ok(error.detail.includes('plugin-b'))
  assert.equal(recorded.credentials.length, 0)
  assert.equal(recorded.requests.length, 0)
})

test('runProviderCapability: 调用方自己是 sourceId 当前生效 owner 时按自己的定义正常执行', async () => {
  declareSource('plugin-b', openai)
  declareSource('plugin-a', deepseek)
  const conflicts = declareSource('plugin-a', {
    ...openai,
    label: 'Hijacker',
    baseUrl: 'https://hijack.example.com/v1',
  })
  assert.equal(conflicts[0]?.keptOwner, 'plugin-b')
  assert.equal(sourceOwner('openai'), 'plugin-b')
  const { deps, recorded } = createDeps({ callerId: 'plugin-b' })
  const result = await runProviderCapability(deps, 'models.list', {}, { sourceId: 'openai' })
  assert.deepEqual(result, { kind: 'models', models: [{ id: 'm1' }] })
  assert.deepEqual(recorded.credentials, [
    { sourceId: 'openai', baseUrl: 'https://api.openai.com/v1' },
  ])
  assert.equal(recorded.requests.length, 1)
  assert.equal(recorded.requests[0]?.source.id, 'openai')
  assert.equal(recorded.requests[0]?.source.baseUrl, 'https://api.openai.com/v1')
  assert.equal(recorded.requests[0]?.secret.apiKey, 'sk-openai')
})

test('runProviderCapability: 未传 sourceId 仍取全局首端点, 不由调用方限定归属', async () => {
  declareSource('plugin-a', deepseek)
  declareSource('plugin-b', openai)
  assert.equal(sourceOwner('deepseek-anthropic'), 'plugin-a')
  const { deps, recorded } = createDeps({ callerId: 'plugin-b' })
  const result = await runProviderCapability(deps, 'models.list', {})
  assert.deepEqual(result, { kind: 'models', models: [{ id: 'm1' }] })
  assert.deepEqual(recorded.credentials, [
    { sourceId: 'deepseek-anthropic', baseUrl: 'https://api.deepseek.com' },
  ])
  assert.equal(recorded.requests.length, 1)
  assert.equal(recorded.requests[0]?.source.id, 'deepseek-anthropic')
  assert.equal(recorded.requests[0]?.secret.apiKey, 'sk-deepseek-anthropic')
})

test('runProviderCapability: 未知 sourceId 按 capability-unavailable 拒绝, 不读凭证不执行', async () => {
  declareSource('plugin-a', deepseek)
  declareSource('plugin-b', openai)
  const { deps, recorded } = createDeps()
  const error = await rejectionOf(
    runProviderCapability(deps, 'text.generate', textPayload, { sourceId: 'missing-source' })
  )
  assert.equal(error.code, 'capability-unavailable')
  assert.ok(PROVIDER_RUN_ERROR_CODES.includes(error.code))
  assert.equal(error.capability, 'text.generate')
  assert.equal(error.sourceId, null)
  assert.ok(error.detail.includes('missing-source'))
  assert.ok(error.message.includes('capability-unavailable'))
  assert.equal(recorded.credentials.length, 0)
  assert.equal(recorded.requests.length, 0)
})

test('runProviderCapability: 选中的端点未声明该能力按 capability-unavailable 拒绝', async () => {
  declareSource('plugin-a', deepseek)
  declareSource('plugin-c', modelsOnly)
  assert.equal(sourceOwner('models-only'), 'plugin-c')
  const { deps, recorded } = createDeps({ callerId: 'plugin-c' })
  const error = await rejectionOf(
    runProviderCapability(deps, 'text.generate', textPayload, { sourceId: 'models-only' })
  )
  assert.equal(error.code, 'capability-unavailable')
  assert.equal(error.capability, 'text.generate')
  assert.equal(error.sourceId, 'models-only')
  assert.ok(error.detail.includes('models-only'))
  assert.ok(error.detail.includes('text.generate'))
  assert.equal(recorded.credentials.length, 0)
  assert.equal(recorded.requests.length, 0)
})

test('runProviderCapability: 未实现能力在选端点前拒绝, 显式 sourceId 也不读凭证', async () => {
  declareSource('plugin-b', openai)
  const { deps, recorded } = createDeps()
  const error = await rejectionOf(
    runProviderCapability(deps, 'vision.image', {}, { sourceId: 'openai' })
  )
  assert.equal(error.code, 'capability-unimplemented')
  assert.equal(error.sourceId, null)
  assert.equal(recorded.credentials.length, 0)
  assert.equal(recorded.requests.length, 0)
})

test('runProviderCapability: 选中端点缺凭证按 credential-missing 拒绝, 不执行', async () => {
  declareSource('plugin-a', deepseek)
  declareSource('plugin-b', openai)
  const { deps, recorded } = createDeps({
    readCredential: async () => ({ status: 'missing', credential: null, problem: null }),
  })
  const error = await rejectionOf(
    runProviderCapability(deps, 'models.list', {}, { sourceId: 'openai' })
  )
  assert.equal(error.code, 'credential-missing')
  assert.equal(error.sourceId, 'openai')
  assert.ok(error.detail.includes('openai'))
  assert.ok(error.detail.includes('https://api.openai.com/v1'))
  assert.deepEqual(recorded.credentials, [
    { sourceId: 'openai', baseUrl: 'https://api.openai.com/v1' },
  ])
  assert.equal(recorded.requests.length, 0)
})

test('runProviderCapability: 选中端点凭证 stale 按 credential-stale 拒绝', async () => {
  declareSource('plugin-a', deepseek)
  declareSource('plugin-b', openai)
  const { deps, recorded } = createDeps({
    readCredential: async () => ({ status: 'stale', credential: null, problem: null }),
  })
  const error = await rejectionOf(
    runProviderCapability(deps, 'models.list', {}, { sourceId: 'openai' })
  )
  assert.equal(error.code, 'credential-stale')
  assert.equal(error.sourceId, 'openai')
  assert.equal(recorded.requests.length, 0)
})

test('runProviderCapability: 选中端点执行失败沿用原有错误分类', async () => {
  declareSource('plugin-a', deepseek)
  declareSource('plugin-b', openai)
  const unauthorized = Object.assign(new Error('unauthorized'), {
    name: 'ApiError',
    kind: 'http',
    status: 401,
  })
  const { deps, recorded } = createDeps({
    execute: async () => {
      throw unauthorized
    },
  })
  const error = await rejectionOf(
    runProviderCapability(deps, 'models.list', {}, { sourceId: 'openai' })
  )
  assert.equal(error.code, 'credential-rejected')
  assert.equal(error.sourceId, 'openai')
  assert.equal(error.detail.includes('401'), true)
  assert.equal(recorded.requests.length, 1)
  assert.equal(recorded.requests[0]?.source.id, 'openai')
})

test('runProviderCapability: 已取消的执行保留原错误, 不归为协议错误', async () => {
  declareSource('plugin-a', deepseek)
  const controller = new AbortController()
  controller.abort()
  const abortError = new Error('aborted by caller')
  const { deps } = createDeps({
    execute: async () => {
      throw abortError
    },
  })
  await assert.rejects(
    runProviderCapability(deps, 'models.list', {}, { signal: controller.signal }),
    (error: unknown) => error === abortError
  )
})
