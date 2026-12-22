/**
 * hostProviderText 的离线用例: 宿主入口用真实注册表与注入的凭证/执行桩覆盖显式端点、凭证与错误归类。
 * 不建 core 门面、不联网; 凭证读取与执行入口都由夹具注入。
 */
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import type { CoreSourceDescriptor } from '../dsc-core/source-catalog.js'
import type {
  CoreSourceRunRequest,
  CoreSourceRunResult,
  CoreTextGeneratePayload,
} from '../dsc-core/sources.js'
import type { ReadCredentialResult } from './credentials.js'
import type { PluginEngine } from './index.js'
import {
  HOST_PROVIDER_ERROR_CODES,
  HostProviderError,
  PluginProviderRunError,
  runHostProviderModels,
  runHostProviderText,
  runProviderCapability,
  type HostProviderTextDeps,
  type HostProviderTextResult,
  type ProviderRunDeps,
} from './providerRun.js'
import { declareSource, resetSources, selectedSource, sourceOwner } from './sources.js'
import type { ProviderCapability } from './types.js'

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
  baseUrl: 'https://api.openai.com',
  capabilities: ['text.generate', 'models.list'],
}

const modelsOnly: CoreSourceDescriptor = {
  id: 'models-only',
  label: 'Models Only',
  format: 'openai-chat',
  baseUrl: 'https://models.example.com',
  capabilities: ['models.list'],
}

const textPayload: CoreTextGeneratePayload = {
  model: 'test-model',
  system: 'sys',
  messages: [{ role: 'user', content: 'hello' }],
}

type Recorded = {
  readonly credentials: { sourceId: string; baseUrl: string }[]
  readonly requests: CoreSourceRunRequest[]
}

type DepsOptions = {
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
): { deps: HostProviderTextDeps; recorded: Recorded } => {
  const recorded: Recorded = { credentials: [], requests: [] }
  const deps: HostProviderTextDeps = {
    selectedSource,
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
      const events = async function* () {
        yield { type: 'text' as const, text: 'hi' }
        yield { type: 'end' as const, stopReason: 'end_turn' as const }
      }
      return { kind: 'stream', events: events() }
    },
  }
  return { deps, recorded }
}

const apiError = (kind: string, message: string, status?: number): Error =>
  Object.assign(new Error(message), {
    name: 'ApiError',
    kind,
    ...(status === undefined ? {} : { status }),
  })

const rejectionOf = async (task: Promise<unknown>): Promise<HostProviderError> => {
  try {
    await task
  } catch (error) {
    assert.ok(error instanceof HostProviderError, '应抛 HostProviderError')
    assert.equal(error instanceof PluginProviderRunError, false, '宿主入口不抛插件错误类型')
    return error
  }
  return assert.fail('预期执行被拒绝')
}

const collect = async (events: AsyncIterable<{ type: string }>): Promise<string[]> => {
  const types: string[] = []
  for await (const event of events) {
    types.push(event.type)
  }
  return types
}

beforeEach(() => {
  resetSources()
})

test('hostProviderText: 显式 sourceId 按注册源读凭证并执行, 不需要调用方归属', async () => {
  declareSource('plugin-a', deepseek)
  declareSource('plugin-b', { ...openai, baseUrl: 'https://api.openai.com/' })
  declareSource('plugin-c', modelsOnly)
  const { deps, recorded } = createDeps()
  const result = await runHostProviderText(deps, 'openai', textPayload)
  assert.equal(result.source.id, 'openai')
  assert.equal(result.source.format, 'openai-chat')
  assert.equal(result.source.baseUrl, 'https://api.openai.com')
  assert.deepEqual(await collect(result.events), ['text', 'end'])
  assert.deepEqual(recorded.credentials, [
    { sourceId: 'openai', baseUrl: 'https://api.openai.com' },
  ])
  const request = recorded.requests[0]
  assert.equal(request?.source.id, 'openai')
  assert.equal(request?.capability, 'text.generate')
  assert.deepEqual(request?.payload, textPayload)
  assert.deepEqual(request?.secret, { apiKey: 'sk-openai' })
})

test('hostProviderText: 冲突落败方的定义不生效, 按当前生效端点读凭证与执行', async () => {
  declareSource('plugin-a', openai)
  declareSource('plugin-squatter', {
    ...openai,
    baseUrl: 'https://squatter.example.com',
  })
  const { deps, recorded } = createDeps()
  const result = await runHostProviderText(deps, 'openai', textPayload)
  assert.equal(result.source.baseUrl, 'https://api.openai.com')
  assert.deepEqual(recorded.credentials, [
    { sourceId: 'openai', baseUrl: 'https://api.openai.com' },
  ])
  assert.equal(recorded.requests[0]?.source.baseUrl, 'https://api.openai.com')
})

test('hostProviderText: 未知 sourceId 按 source-unavailable 拒绝, 不读凭证不执行', async () => {
  declareSource('plugin-a', deepseek)
  declareSource('plugin-b', openai)
  const { deps, recorded } = createDeps()
  const error = await rejectionOf(runHostProviderText(deps, 'missing-source', textPayload))
  assert.equal(error.code, 'source-unavailable')
  assert.ok(HOST_PROVIDER_ERROR_CODES.includes(error.code))
  assert.equal(error.sourceId, 'missing-source')
  assert.ok(error.detail.includes('missing-source'))
  assert.equal(error.status, undefined)
  assert.equal(recorded.credentials.length, 0)
  assert.equal(recorded.requests.length, 0)
})

test('hostProviderText: 生效端点未声明 text.generate 按 source-unavailable 拒绝', async () => {
  declareSource('plugin-a', deepseek)
  declareSource('plugin-c', modelsOnly)
  const { deps, recorded } = createDeps()
  const error = await rejectionOf(runHostProviderText(deps, 'models-only', textPayload))
  assert.equal(error.code, 'source-unavailable')
  assert.equal(error.sourceId, 'models-only')
  assert.ok(error.detail.includes('models-only'))
  assert.ok(error.detail.includes('text.generate'))
  assert.equal(recorded.credentials.length, 0)
  assert.equal(recorded.requests.length, 0)
})

test('hostProviderText: 缺凭证与空凭证按 credential-missing 拒绝, 不执行', async () => {
  declareSource('plugin-b', openai)
  const missing = createDeps({
    readCredential: async () => ({ status: 'missing', credential: null, problem: null }),
  })
  const missingError = await rejectionOf(runHostProviderText(missing.deps, 'openai', textPayload))
  assert.equal(missingError.code, 'credential-missing')
  assert.equal(missingError.sourceId, 'openai')
  assert.ok(missingError.detail.includes('openai'))
  assert.ok(missingError.detail.includes('https://api.openai.com'))
  assert.equal(missing.recorded.requests.length, 0)
  const empty = createDeps({
    readCredential: async (sourceId, baseUrl) => ({
      status: 'ok',
      credential: { sourceId, baseUrl, apiKey: '   ', updatedAt: 0 },
      problem: null,
    }),
  })
  const emptyError = await rejectionOf(runHostProviderText(empty.deps, 'openai', textPayload))
  assert.equal(emptyError.code, 'credential-missing')
  assert.equal(empty.recorded.requests.length, 0)
})

test('hostProviderText: stale 凭证按 credential-stale 拒绝, 凭证存储读取失败按 credential-missing', async () => {
  declareSource('plugin-b', openai)
  const stale = createDeps({
    readCredential: async () => ({ status: 'stale', credential: null, problem: null }),
  })
  const staleError = await rejectionOf(runHostProviderText(stale.deps, 'openai', textPayload))
  assert.equal(staleError.code, 'credential-stale')
  assert.equal(staleError.sourceId, 'openai')
  assert.equal(stale.recorded.requests.length, 0)
  const broken = createDeps({
    readCredential: async () => {
      throw new Error('credential store offline')
    },
  })
  const brokenError = await rejectionOf(runHostProviderText(broken.deps, 'openai', textPayload))
  assert.equal(brokenError.code, 'credential-missing')
  assert.ok(brokenError.detail.includes('credential store offline'))
  assert.equal(broken.recorded.requests.length, 0)
})

test('hostProviderText: HTTP 失败保留 status, 401/403 仍是 credential-rejected', async () => {
  declareSource('plugin-b', openai)
  const cases: { status: number; code: HostProviderError['code'] }[] = [
    { status: 401, code: 'credential-rejected' },
    { status: 403, code: 'credential-rejected' },
    { status: 402, code: 'protocol-error' },
    { status: 429, code: 'protocol-error' },
    { status: 500, code: 'protocol-error' },
  ]
  for (const item of cases) {
    const { deps } = createDeps({
      execute: async () => {
        throw apiError('http', 'upstream said ' + String(item.status), item.status)
      },
    })
    const error = await rejectionOf(runHostProviderText(deps, 'openai', textPayload))
    assert.equal(error.code, item.code, 'status ' + String(item.status) + ' 的归类')
    assert.equal(error.status, item.status)
    assert.equal(error.sourceId, 'openai')
    assert.ok(error.detail.includes(String(item.status)))
  }
})

test('hostProviderText: 网络失败按 endpoint-unreachable 拒绝且不带 status', async () => {
  declareSource('plugin-b', openai)
  const { deps } = createDeps({
    execute: async () => {
      throw apiError('network', 'connection refused')
    },
  })
  const error = await rejectionOf(runHostProviderText(deps, 'openai', textPayload))
  assert.equal(error.code, 'endpoint-unreachable')
  assert.equal(error.status, undefined)
  assert.ok(error.detail.includes('connection refused'))
})

test('hostProviderText: 流迭代期的失败也收敛为 HostProviderError 并保留 status', async () => {
  declareSource('plugin-b', openai)
  const { deps } = createDeps({
    execute: async () => {
      const events = async function* () {
        yield { type: 'text' as const, text: 'partial' }
        throw apiError('http', 'rate limited', 429)
      }
      return { kind: 'stream', events: events() }
    },
  })
  const result = await runHostProviderText(deps, 'openai', textPayload)
  const seen: string[] = []
  await assert.rejects(
    async () => {
      for await (const event of result.events) {
        seen.push(event.type)
      }
    },
    (error: unknown) => {
      assert.ok(error instanceof HostProviderError)
      assert.equal(error.code, 'protocol-error')
      assert.equal(error.status, 429)
      assert.equal(error.sourceId, 'openai')
      return true
    }
  )
  assert.deepEqual(seen, ['text'])
})

test('hostProviderText: 已取消的建立调用原样抛出取消原因, 并透传 signal', async () => {
  declareSource('plugin-b', openai)
  const controller = new AbortController()
  controller.abort()
  const abortError = new Error('aborted by caller')
  let seenSignal: AbortSignal | undefined
  const { deps, recorded } = createDeps({
    execute: async (request) => {
      seenSignal = request.signal
      throw abortError
    },
  })
  await assert.rejects(
    runHostProviderText(deps, 'openai', textPayload, { signal: controller.signal }),
    (error: unknown) => error === abortError
  )
  assert.equal(seenSignal, controller.signal)
  assert.equal(recorded.requests.length, 1)
})

test('hostProviderText: 迭代中取消原样抛出取消原因, 不包装成宿主错误', async () => {
  declareSource('plugin-b', openai)
  const controller = new AbortController()
  const abortError = new Error('aborted during stream')
  const { deps } = createDeps({
    execute: async () => {
      const events = async function* () {
        yield { type: 'text' as const, text: 'partial' }
        controller.abort()
        throw abortError
      }
      return { kind: 'stream', events: events() }
    },
  })
  const result = await runHostProviderText(deps, 'openai', textPayload, {
    signal: controller.signal,
  })
  const seen: string[] = []
  await assert.rejects(
    async () => {
      for await (const event of result.events) {
        seen.push(event.type)
      }
    },
    (error: unknown) => error === abortError
  )
  assert.deepEqual(seen, ['text'])
})

test('插件执行入口仍抛 PluginProviderRunError, 原错误码不变并同样保留 status', async () => {
  declareSource('plugin-b', openai)
  assert.equal(sourceOwner('openai'), 'plugin-b')
  const { deps } = createDeps({
    execute: async () => {
      throw apiError('http', 'payment required', 402)
    },
  })
  const pluginDeps: ProviderRunDeps = { ...deps, callerId: 'plugin-b', sourceOwner }
  try {
    await runProviderCapability(pluginDeps, 'text.generate', textPayload, { sourceId: 'openai' })
    assert.fail('预期插件执行被拒绝')
  } catch (error) {
    assert.ok(error instanceof PluginProviderRunError)
    assert.equal(error instanceof HostProviderError, false)
    assert.equal(error.code, 'protocol-error')
    assert.equal(error.capability, 'text.generate')
    assert.equal(error.sourceId, 'openai')
    assert.equal(error.status, 402)
  }
})

test('hostProviderModels: 显式 sourceId 按 models.list 读凭证并返回只读模型清单', async () => {
  declareSource('plugin-c', modelsOnly)
  const controller = new AbortController()
  const { deps, recorded } = createDeps({
    execute: async (request) => {
      assert.equal(request.capability, 'models.list')
      assert.deepEqual(request.payload, {})
      assert.equal(request.signal, controller.signal)
      return { kind: 'models', models: [{ id: 'm1' }, { id: 'm2' }] }
    },
  })
  const result = await runHostProviderModels(deps, 'models-only', { signal: controller.signal })
  assert.equal(result.source.id, 'models-only')
  assert.deepEqual(result.models, [{ id: 'm1' }, { id: 'm2' }])
  assert.deepEqual(recorded.credentials, [
    { sourceId: 'models-only', baseUrl: 'https://models.example.com' },
  ])
  assert.equal(recorded.requests[0]?.capability, 'models.list')
  assert.deepEqual(recorded.requests[0]?.payload, {})
  assert.equal(recorded.requests[0]?.source.id, 'models-only')
})

test('hostProviderModels: 未知端点、未声明 models.list 与缺凭证分别拒绝, 不越权执行', async () => {
  declareSource('plugin-b', {
    ...openai,
    id: 'text-only',
    capabilities: ['text.generate'],
  })
  const missing = createDeps()
  const unknown = await rejectionOf(runHostProviderModels(missing.deps, 'missing-source'))
  assert.equal(unknown.code, 'source-unavailable')
  assert.equal(unknown.sourceId, 'missing-source')
  assert.equal(missing.recorded.credentials.length, 0)
  const undeclared = await rejectionOf(runHostProviderModels(missing.deps, 'text-only'))
  assert.equal(undeclared.code, 'source-unavailable')
  assert.ok(undeclared.detail.includes('models.list'))
  assert.equal(missing.recorded.credentials.length, 0)
  assert.equal(missing.recorded.requests.length, 0)

  declareSource('plugin-c', modelsOnly)
  const noCredential = createDeps({
    readCredential: async () => {
      throw new Error('credential store offline')
    },
  })
  const error = await rejectionOf(runHostProviderModels(noCredential.deps, 'models-only'))
  assert.equal(error.code, 'credential-missing')
  assert.equal(noCredential.recorded.requests.length, 0)
})

test('hostProviderModels: 执行失败同样保留 upstream status 并归类', async () => {
  declareSource('plugin-c', modelsOnly)
  const { deps } = createDeps({
    execute: async () => {
      throw apiError('http', 'rate limited', 429)
    },
  })
  const error = await rejectionOf(runHostProviderModels(deps, 'models-only'))
  assert.equal(error.code, 'protocol-error')
  assert.equal(error.status, 429)
  assert.equal(error.sourceId, 'models-only')
})

/* 类型断言: 宿主门面必须显式给 sourceId, 且该成员不挂在插件上下文的 provider 上 */
type FirstHostArgument = Parameters<PluginEngine['hostProviderText']>[0]
const sourceIdIsRequiredString: FirstHostArgument extends string
  ? string extends FirstHostArgument
    ? true
    : never
  : never = true
void sourceIdIsRequiredString

const callEngineWithoutSourceId = (engine: PluginEngine): Promise<HostProviderTextResult> =>
  // @ts-expect-error 宿主门面必须先传 sourceId, 没有缺省端点可选
  engine.hostProviderText(textPayload)
void callEngineWithoutSourceId

// @ts-expect-error 宿主执行面只给 PluginEngine, 插件上下文的 provider 没有该成员
export type PluginProviderHasNoHostText = ProviderCapability['hostProviderText']
