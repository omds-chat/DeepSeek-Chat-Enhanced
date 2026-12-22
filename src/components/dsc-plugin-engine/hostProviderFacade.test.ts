/**
 * PluginEngine 宿主执行面的离线门面用例: 真实 installPluginEngine、注册表、内存凭证与 core.txt 流, 只把 fetch 换成内存响应。
 * 不联网、不建真实 IndexedDB; 覆盖就绪信号、注册表订阅、宿主错误码/状态码与插件上下文不可见性。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CoreTextGeneratePayload } from '../dsc-core/sources.js'
import type { CoreSourceDescriptor } from '../dsc-core/source-catalog.js'
import type { PluginEngine } from './index.js'
import type { PluginRecord } from './registry.js'

/* index 与 capabilities 的依赖链在模块顶层读取构建期全局量; 先落到 globalThis, 再动态导入 */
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
/* 异步能力与恢复流程经 window 计时, Node 里用同名实现顶上 */
host.window = {
  setTimeout: (handler: () => void, ms: number) => setTimeout(handler, ms),
  clearTimeout: (timer: Timer) => clearTimeout(timer),
}

const { HostProviderError, PluginProviderRunError, getPluginEngine, installPluginEngine } =
  await import('./index.js')
const sources = await import('./sources.js')
const credentials = await import('./credentials.js')
const { createPluginContext } = await import('./capabilities.js')

const gateway: CoreSourceDescriptor = {
  id: 'gateway',
  label: 'Gateway',
  format: 'openai-chat',
  baseUrl: 'https://gateway.example.com',
  capabilities: ['text.generate', 'models.list'],
}

const modelsOnly: CoreSourceDescriptor = {
  id: 'no-text',
  label: 'Models Only',
  format: 'openai-chat',
  baseUrl: 'https://models.example.com',
  capabilities: ['models.list'],
}

const payload: CoreTextGeneratePayload = {
  model: 'facade-model',
  system: 'facade-system',
  messages: [{ role: 'user', content: 'hi' }],
}

let sharedEngine: PluginEngine | null = null

const readyEngine = async (): Promise<PluginEngine> => {
  if (sharedEngine === null) {
    const installed = installPluginEngine()
    await installed.providersReady()
    sharedEngine = installed
  }
  return sharedEngine
}

type FetchCall = { readonly url: string; readonly init: RequestInit | undefined }

const withFetch = async <T>(
  respond: (url: string, init: RequestInit | undefined) => Response | Promise<Response>,
  run: (calls: FetchCall[]) => Promise<T>
): Promise<T> => {
  const original = globalThis.fetch
  const calls: FetchCall[] = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, init })
    return await respond(url, init)
  }) as typeof fetch
  try {
    return await run(calls)
  } finally {
    globalThis.fetch = original
  }
}

const drain = async (events: AsyncIterable<unknown>): Promise<void> => {
  const seen: unknown[] = []
  for await (const event of events) {
    seen.push(event)
  }
}

const sseBody = [
  'data: {"choices":[{"delta":{"reasoning_content":"think"},"finish_reason":null}]}',
  '',
  'data: {"choices":[{"delta":{"content":"hello"},"finish_reason":null}]}',
  '',
  'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}',
  '',
  'data: [DONE]',
  '',
  '',
].join('\n')

test('providersReady: 等待 restore 完成并 resolve, 重复调用返回同一 Promise', async () => {
  const installed = installPluginEngine()
  sharedEngine = installed
  assert.equal(getPluginEngine(), installed)
  assert.equal(installed.engineLogs().length, 0, '返回时恢复尚未完成')
  let resolved = false
  const ready = installed.providersReady()
  assert.equal(installed.providersReady(), ready)
  void ready.then(() => {
    resolved = true
  })
  assert.equal(resolved, false)
  await ready
  assert.equal(resolved, true)
  await installed.providersReady()
  assert.ok(installed.engineLogs().length > 0, '恢复完成后引擎日志已留下记录')
})

test('hostProviderText 门面: 显式端点读内存凭证并经 core 执行 OpenAI SSE 流, 不需要插件归属', async () => {
  const engine = await readyEngine()
  sources.declareSource('plugin-host-source', gateway)
  assert.deepEqual(
    await credentials.writeSourceCredential('gateway', gateway.baseUrl, 'sk-facade-secret'),
    {
      ok: true,
    }
  )
  try {
    await withFetch(
      () =>
        new Response(sseBody, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }),
      async (calls) => {
        const controller = new AbortController()
        const result = await engine.hostProviderText('gateway', payload, {
          signal: controller.signal,
        })
        assert.equal(result.source.id, 'gateway')
        assert.equal(result.source.baseUrl, gateway.baseUrl)
        const events: unknown[] = []
        for await (const event of result.events) {
          events.push(event)
        }
        assert.deepEqual(events, [
          { type: 'thinking', text: 'think' },
          { type: 'text', text: 'hello' },
          { type: 'end', stopReason: 'end_turn' },
        ])
        assert.equal(calls.length, 1)
        const call = calls[0]
        assert.equal(call?.url, 'https://gateway.example.com/v1/chat/completions')
        assert.equal(call?.init?.method, 'POST')
        const headers = call?.init?.headers as Record<string, string>
        assert.equal(headers.Authorization, 'Bearer sk-facade-secret')
        assert.equal(call?.init?.signal, controller.signal)
        assert.deepEqual(JSON.parse(String(call?.init?.body)), {
          model: 'facade-model',
          messages: [
            { role: 'system', content: 'facade-system' },
            { role: 'user', content: 'hi' },
          ],
          stream: true,
        })
      }
    )
  } finally {
    sources.forgetSource('plugin-host-source', 'gateway')
    await credentials.clearSourceCredential('gateway', gateway.baseUrl)
  }
})

test('hostProviderModels 门面: 显式端点读内存凭证并只读获取兼容端点模型列表', async () => {
  const engine = await readyEngine()
  sources.declareSource('plugin-host-source', gateway)
  assert.deepEqual(
    await credentials.writeSourceCredential('gateway', gateway.baseUrl, 'sk-facade-secret'),
    {
      ok: true,
    }
  )
  try {
    await withFetch(
      () =>
        new Response(JSON.stringify({ data: [{ id: 'model-a' }, { id: 'model-b' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      async (calls) => {
        const controller = new AbortController()
        const result = await engine.hostProviderModels('gateway', {
          signal: controller.signal,
        })
        assert.equal(result.source.id, 'gateway')
        assert.deepEqual(result.models, [{ id: 'model-a' }, { id: 'model-b' }])
        assert.equal(calls.length, 1)
        const call = calls[0]
        assert.equal(call?.url, 'https://gateway.example.com/v1/models')
        assert.equal(call?.init?.method, 'GET')
        assert.equal(call?.init?.signal, controller.signal)
        const headers = call?.init?.headers as Record<string, string>
        assert.equal(headers.Authorization, 'Bearer sk-facade-secret')
      }
    )
  } finally {
    sources.forgetSource('plugin-host-source', 'gateway')
    await credentials.clearSourceCredential('gateway', gateway.baseUrl)
  }
})

test('hostProviderText 门面: 未知端点、未声明能力与缺凭证分别按宿主错误码拒绝', async () => {
  const engine = await readyEngine()
  sources.declareSource('plugin-host-source', modelsOnly)
  sources.declareSource('plugin-host-source', {
    ...gateway,
    id: 'no-credential',
    baseUrl: 'https://no-credential.example.com',
  })
  try {
    await assert.rejects(engine.hostProviderText('missing-gateway', payload), (error: unknown) => {
      assert.ok(error instanceof HostProviderError)
      assert.equal(error.code, 'source-unavailable')
      assert.equal(error.sourceId, 'missing-gateway')
      return true
    })
    await assert.rejects(engine.hostProviderText('no-text', payload), (error: unknown) => {
      assert.ok(error instanceof HostProviderError)
      assert.equal(error.code, 'source-unavailable')
      assert.equal(error.sourceId, 'no-text')
      assert.ok(error.detail.includes('text.generate'))
      return true
    })
    await assert.rejects(engine.hostProviderText('no-credential', payload), (error: unknown) => {
      assert.ok(error instanceof HostProviderError)
      assert.equal(error instanceof PluginProviderRunError, false)
      assert.equal(error.code, 'credential-missing')
      assert.equal(error.sourceId, 'no-credential')
      assert.ok(error.detail.length > 0)
      return true
    })
  } finally {
    sources.forgetSource('plugin-host-source', 'no-text')
    sources.forgetSource('plugin-host-source', 'no-credential')
  }
})

test('hostProviderText 门面: 真实 core 的 HTTP 错误保留 status, 401 与 429 分类正确', async () => {
  const engine = await readyEngine()
  sources.declareSource('plugin-host-source', gateway)
  assert.deepEqual(
    await credentials.writeSourceCredential('gateway', gateway.baseUrl, 'sk-facade-secret'),
    {
      ok: true,
    }
  )
  try {
    await withFetch(
      async () => new Response('denied', { status: 401, statusText: 'Unauthorized' }),
      async () => {
        const result = await engine.hostProviderText('gateway', payload)
        await assert.rejects(drain(result.events), (error: unknown) => {
          assert.ok(error instanceof HostProviderError)
          assert.equal(error instanceof PluginProviderRunError, false)
          assert.equal(error.code, 'credential-rejected')
          assert.equal(error.sourceId, 'gateway')
          assert.equal(error.status, 401)
          return true
        })
      }
    )
    await withFetch(
      async () => new Response('slow down', { status: 429, statusText: 'Too Many Requests' }),
      async () => {
        const result = await engine.hostProviderText('gateway', payload)
        await assert.rejects(drain(result.events), (error: unknown) => {
          assert.ok(error instanceof HostProviderError)
          assert.equal(error.code, 'protocol-error')
          assert.equal(error.sourceId, 'gateway')
          assert.equal(error.status, 429)
          return true
        })
      }
    )
  } finally {
    sources.forgetSource('plugin-host-source', 'gateway')
    await credentials.clearSourceCredential('gateway', gateway.baseUrl)
  }
})

test('subscribeSourceRegistry 门面: 声明与注销通知宿主, dispose 后停止通知', async () => {
  const engine = await readyEngine()
  let calls = 0
  const dispose = engine.subscribeSourceRegistry(() => {
    calls += 1
  })
  const before = engine.sourceRegistryRevision()
  try {
    sources.declareSource('plugin-host-source', gateway)
    assert.equal(calls, 1)
    assert.equal(engine.sourceRegistryRevision(), before + 1)
    assert.ok(engine.sourceRegistry().sources.some((source) => source.id === 'gateway'))
    sources.forgetSource('plugin-host-source', 'gateway')
    assert.equal(calls, 2)
  } finally {
    dispose()
    sources.forgetSource('plugin-host-source', 'gateway')
  }
  const after = calls
  sources.declareSource('plugin-host-source', gateway)
  sources.forgetSource('plugin-host-source', 'gateway')
  assert.equal(calls, after)
})

test('宿主执行面只在 PluginEngine 门面: PluginContext.provider 没有 hostProviderText', async () => {
  const engine = await readyEngine()
  assert.equal(typeof engine.hostProviderText, 'function')
  assert.equal(typeof engine.hostProviderModels, 'function')
  assert.equal(typeof engine.subscribeSourceRegistry, 'function')
  assert.equal(typeof engine.sourceRegistryRevision, 'function')
  assert.equal(typeof engine.providersReady, 'function')
  const record: PluginRecord = {
    manifest: { id: 'plugin-probe', name: 'Probe', version: '1.0.0', capabilities: [] },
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
  const context = createPluginContext({
    record,
    core: {} as never,
    credential: {} as never,
    report: () => {},
    announceAsset: () => {},
    download: async () => new Uint8Array(),
    declareSource: sources.declareSource,
  })
  assert.deepEqual(Object.keys(context.provider).sort(), [
    'registerSource',
    'run',
    'unregisterSource',
  ])
  assert.equal('hostProviderText' in context.provider, false)
  assert.equal('hostProviderModels' in context.provider, false)
})
