/**
 * 离线用例：DeepSeek 与已登记端点的连接测试、错误原因/修复提示映射与脱敏。
 * 只使用内存假引擎与假错误，不访问网络，也不含真实密钥。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CoreSourceDescriptor } from '../../components/dsc-core/source-catalog.js'
import type { MainChatProviderEngine } from './providerRuntime.js'

const host = globalThis as unknown as { __API_ORIGIN__?: string }
host.__API_ORIGIN__ = 'https://api.example.test'
const { ApiError } = await import('../api/client.js')
const { HostProviderError } = await import('../../components/dsc-plugin-engine/providerRun.js')
type ApiErrorInstance = InstanceType<typeof ApiError>
const {
  describeDeepSeekConnectionFailure,
  describeProviderConnectionFailure,
  probeChatProviderConnection,
  sanitizeConnectionDetail,
  testDeepSeekApiKey,
} = await import('./modelConnection.js')

const gateway: CoreSourceDescriptor = {
  id: 'gateway',
  label: 'Gateway',
  format: 'openai-chat',
  baseUrl: 'https://gateway.example.test',
  capabilities: ['text.generate', 'models.list'],
}

const fakeEngine = (
  sources: CoreSourceDescriptor[],
  execute: MainChatProviderEngine['hostProviderText'] = async () => ({
    source: gateway,
    events: (async function* () {
      yield { type: 'text' as const, text: 'OK' }
      yield { type: 'end' as const, stopReason: 'end_turn' as const }
    })(),
  })
) => {
  let readyCalls = 0
  const engine: MainChatProviderEngine = {
    providersReady: async () => {
      readyCalls += 1
    },
    sourceRegistry: () =>
      ({ sources }) as unknown as ReturnType<MainChatProviderEngine['sourceRegistry']>,
    hostProviderText: execute,
  }
  return { engine, readyCalls: () => readyCalls }
}

test('testDeepSeekApiKey 通过注入的校验函数测试并保存前判定成功', async () => {
  let seen = ''
  const result = await testDeepSeekApiKey('  sk-test-only-not-real  ', async (key) => {
    seen = key
  })
  assert.equal(seen, 'sk-test-only-not-real')
  assert.deepEqual(result, { ok: true })
})

test('testDeepSeekApiKey 将 401 归为密钥无效并给出修复建议，详情不回显密钥', async () => {
  const secret = 'sk-test-only-not-real'
  const result = await testDeepSeekApiKey(secret, async () => {
    throw new ApiError('http', `rejected ${secret}; Authorization: Bearer another-fake-token`, 401)
  })
  assert.equal(result.ok, false)
  if (result.ok) {
    return
  }
  assert.equal(result.reason, 'modelConnectionReasonInvalidKey')
  assert.equal(result.hint, 'modelConnectionHintInvalidKey')
  assert.ok(result.detail?.includes('[redacted]'))
  assert.ok(!result.detail?.includes(secret))
  assert.ok(!result.detail?.includes('another-fake-token'))
})

test('testDeepSeekApiKey 按网络、余额、限流、服务端、地址与请求错误给出不同原因', async () => {
  const cases: Array<[ApiErrorInstance, string, string]> = [
    [new ApiError('network', 'fetch failed'), 'modelConnectionReasonNetwork', 'modelConnectionHintNetwork'],
    [
      new ApiError('http', 'insufficient balance', 402),
      'modelConnectionReasonInsufficientBalance',
      'modelConnectionHintInsufficientBalance',
    ],
    [
      new ApiError('http', 'rate limited', 429),
      'modelConnectionReasonRateLimited',
      'modelConnectionHintRateLimited',
    ],
    [
      new ApiError('http', 'upstream unavailable', 503),
      'modelConnectionReasonServer',
      'modelConnectionHintServer',
    ],
    [
      new ApiError('http', 'no such model', 404),
      'modelConnectionReasonNotFound',
      'modelConnectionHintNotFound',
    ],
    [
      new ApiError('http', 'bad request', 400),
      'modelConnectionReasonBadRequest',
      'modelConnectionHintBadRequest',
    ],
  ]
  for (const [error, reason, hint] of cases) {
    const result = await testDeepSeekApiKey('sk-test-only-not-real', async () => {
      throw error
    })
    assert.equal(result.ok, false)
    if (result.ok) {
      continue
    }
    assert.equal(result.reason, reason)
    assert.equal(result.hint, hint)
  }
})

test('testDeepSeekApiKey 空值与中止信号分别给出可读原因', async () => {
  const missing = await testDeepSeekApiKey('   ', async () => undefined)
  assert.equal(missing.ok, false)
  if (!missing.ok) {
    assert.equal(missing.reason, 'modelConnectionReasonApiKeyMissing')
    assert.equal(missing.hint, 'modelConnectionHintApiKeyMissing')
  }
  const controller = new AbortController()
  controller.abort()
  const timedOut = await testDeepSeekApiKey(
    'sk-test-only-not-real',
    async () => {
      throw new Error('aborted')
    },
    controller.signal
  )
  assert.equal(timedOut.ok, false)
  if (!timedOut.ok) {
    assert.equal(timedOut.reason, 'modelConnectionReasonTimeout')
    assert.equal(timedOut.hint, 'modelConnectionHintTimeout')
  }
})

test('describeDeepSeekConnectionFailure 对未知错误保留脱敏详情', () => {
  const result = describeDeepSeekConnectionFailure(new Error('unexpected sk-test-only-not-real'), 'sk-test-only-not-real')
  assert.equal(result.ok, false)
  assert.equal(result.reason, 'modelConnectionReasonUnknown')
  assert.equal(result.hint, 'modelConnectionHintUnknown')
  assert.ok(result.detail?.includes('[redacted]'))
  assert.ok(!result.detail?.includes('sk-test-only-not-real'))
  assert.equal(sanitizeConnectionDetail('Bearer abc.def sk-abcdefghi'), 'Bearer [redacted] [redacted]')
})

test('describeProviderConnectionFailure 将宿主错误码映射为原因、修复提示与状态', () => {
  const missing = describeProviderConnectionFailure(
    new HostProviderError('credential-missing', 'gateway', 'missing endpoint credential')
  )
  assert.equal(missing.ok, false)
  assert.equal(missing.reason, 'modelConnectionReasonCredentialMissing')
  assert.equal(missing.hint, 'modelConnectionHintCredentialMissing')
  const rejected = describeProviderConnectionFailure(
    new HostProviderError('credential-rejected', 'gateway', 'rejected', 401)
  )
  assert.equal(rejected.ok, false)
  assert.equal(rejected.reason, 'modelConnectionReasonCredentialRejected')
  assert.equal(rejected.hint, 'modelConnectionHintCredentialRejected')
  assert.ok(rejected.detail?.includes('HTTP 401'))
  const unreachable = describeProviderConnectionFailure(
    new HostProviderError('endpoint-unreachable', 'gateway', 'fetch failed')
  )
  assert.equal(unreachable.ok, false)
  assert.equal(unreachable.reason, 'modelConnectionReasonNetwork')
  assert.equal(unreachable.hint, 'modelConnectionHintEndpointUnreachable')
  const protocol = describeProviderConnectionFailure(
    new HostProviderError('protocol-error', 'gateway', 'expected text/event-stream')
  )
  assert.equal(protocol.ok, false)
  assert.equal(protocol.reason, 'modelConnectionReasonProtocol')
  assert.equal(protocol.hint, 'modelConnectionHintEndpointProtocol')
})

test('probeChatProviderConnection 等恢复完成、只选生效 openai-chat 候选并消费事件流到结束', async () => {
  const seen: {
    source?: string
    payload?: Parameters<MainChatProviderEngine['hostProviderText']>[1]
    options?: Parameters<MainChatProviderEngine['hostProviderText']>[2]
  } = {}
  let yielded = 0
  const { engine, readyCalls } = fakeEngine([gateway], async (sourceId, payload, options) => {
    seen.source = sourceId
    seen.payload = payload
    seen.options = options
    return {
      source: gateway,
      events: (async function* () {
        yielded += 1
        yield { type: 'text', text: 'OK' }
        yield { type: 'end', stopReason: 'end_turn' }
      })(),
    }
  })
  const result = await probeChatProviderConnection(engine, ' gateway ', ' gpt-x ')
  assert.deepEqual(result, { ok: true })
  assert.equal(readyCalls(), 1)
  assert.equal(seen.source, 'gateway')
  assert.equal(seen.payload?.model, 'gpt-x')
  assert.equal(seen.payload?.maxTokens, 16)
  assert.equal(seen.payload?.messages.length, 1)
  assert.ok(seen.options?.signal instanceof AbortSignal)
  assert.equal(yielded, 1)
})

test('probeChatProviderConnection 在未选端点、未填模型或没有可用候选时直接给出原因', async () => {
  const { engine } = fakeEngine([gateway])
  const missingSource = await probeChatProviderConnection(engine, '   ', 'gpt-x')
  assert.equal(missingSource.ok, false)
  if (!missingSource.ok) {
    assert.equal(missingSource.reason, 'modelConnectionReasonEndpointMissing')
  }
  const missingModel = await probeChatProviderConnection(engine, 'gateway', '   ')
  assert.equal(missingModel.ok, false)
  if (!missingModel.ok) {
    assert.equal(missingModel.reason, 'modelConnectionReasonModelMissing')
  }
  const noEngine = await probeChatProviderConnection(null, 'gateway', 'gpt-x')
  assert.equal(noEngine.ok, false)
  if (!noEngine.ok) {
    assert.equal(noEngine.reason, 'modelConnectionReasonSourceUnavailable')
    assert.equal(noEngine.hint, 'modelConnectionHintSourceUnavailable')
  }
  let called = 0
  const { engine: noCandidate } = fakeEngine(
    [{ ...gateway, capabilities: ['models.list'] }],
    async () => {
      called += 1
      throw new Error('should not execute')
    }
  )
  const rejected = await probeChatProviderConnection(noCandidate, 'gateway', 'gpt-x')
  assert.equal(rejected.ok, false)
  if (!rejected.ok) {
    assert.equal(rejected.reason, 'modelConnectionReasonSourceUnavailable')
  }
  assert.equal(called, 0)
})

test('probeChatProviderConnection 将宿主执行失败归为可读原因与修复提示', async () => {
  const { engine } = fakeEngine([gateway], async () => {
    throw new HostProviderError('credential-rejected', 'gateway', 'rejected', 403)
  })
  const result = await probeChatProviderConnection(engine, 'gateway', 'gpt-x')
  assert.equal(result.ok, false)
  if (result.ok) {
    return
  }
  assert.equal(result.reason, 'modelConnectionReasonCredentialRejected')
  assert.equal(result.hint, 'modelConnectionHintCredentialRejected')
  assert.ok(result.detail?.includes('HTTP 403'))
})
