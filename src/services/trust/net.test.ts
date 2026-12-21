/**
 * 离线用例：材料请求的超时口径。
 * fetch 与定时器均由用例替换，不产生网络请求，也不等待真实超时。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { REQUEST_TIMEOUT, requestBytes, requestText } from './net.js'

const MATERIAL_URL = 'https://example.com/plugin.js.sig'

/** 取 fetch 收到的中止信号；requestWith 每次请求都应创建并传入 */
const signalOf = (init?: RequestInit): AbortSignal => {
  const signal = init?.signal
  assert.ok(signal instanceof AbortSignal)
  return signal
}

/** 延迟返回响应；中止信号触发时按中止原因失败 */
const delayedResponse = (signal: AbortSignal, delay: number, body: string): Promise<Response> =>
  new Promise<Response>((resolve, reject) => {
    const onAbort = (): void => {
      reject(signal.reason)
    }
    setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve(new Response(body))
    }, delay)
    signal.addEventListener('abort', onAbort, { once: true })
  })

/** 一直不响应，直到收到中止信号才失败 */
const pendingUntilAbort = (signal: AbortSignal): Promise<Response> =>
  new Promise<Response>((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })

test('材料请求超时为 8000ms，覆盖已观测的 3.6s 慢响应', () => {
  assert.equal(REQUEST_TIMEOUT, 8000)
  assert.ok(REQUEST_TIMEOUT > 3600)
})

test('阈值内的慢响应不被中止并返回材料，成功后清理定时器', async (t) => {
  t.mock.timers.enable(['setTimeout'])
  const delays = [3600, REQUEST_TIMEOUT - 1]
  const bodies = ['slow-text-material', 'slow-byte-material']
  const signals: AbortSignal[] = []
  let call = 0
  t.mock.method(
    globalThis,
    'fetch',
    (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const signal = signalOf(init)
      signals.push(signal)
      const index = call
      call += 1
      return delayedResponse(signal, delays[index], bodies[index])
    }
  )

  const textPending = requestText(MATERIAL_URL)
  t.mock.timers.tick(delays[0])
  assert.equal(await textPending, bodies[0])
  t.mock.timers.tick(REQUEST_TIMEOUT - delays[0])
  assert.equal(signals[0].aborted, false)

  const bytesPending = requestBytes(MATERIAL_URL)
  t.mock.timers.tick(delays[1])
  const bytes = await bytesPending
  assert.ok(bytes !== null)
  assert.equal(new TextDecoder().decode(bytes), bodies[1])
  t.mock.timers.tick(1)
  assert.equal(signals[1].aborted, false)
})

test('超过阈值仍中止请求并返回 null', async (t) => {
  t.mock.timers.enable(['setTimeout'])
  const signals: AbortSignal[] = []
  t.mock.method(
    globalThis,
    'fetch',
    (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const signal = signalOf(init)
      signals.push(signal)
      return pendingUntilAbort(signal)
    }
  )

  const pending = requestText(MATERIAL_URL)
  assert.equal(signals.length, 1)
  t.mock.timers.tick(REQUEST_TIMEOUT - 1)
  assert.equal(signals[0].aborted, false)
  t.mock.timers.tick(1)
  assert.equal(signals[0].aborted, true)
  assert.equal(await pending, null)
})

test('网络失败与非 2xx 响应立即返回 null，并清理定时器', async (t) => {
  t.mock.timers.enable(['setTimeout'])
  const signals: AbortSignal[] = []
  let call = 0
  t.mock.method(
    globalThis,
    'fetch',
    (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const signal = signalOf(init)
      signals.push(signal)
      call += 1
      return call === 1
        ? Promise.reject(new TypeError('Failed to fetch'))
        : Promise.resolve(new Response('', { status: 503 }))
    }
  )

  assert.equal(await requestText(MATERIAL_URL), null)
  assert.equal(await requestText(MATERIAL_URL), null)
  t.mock.timers.tick(REQUEST_TIMEOUT)
  assert.deepEqual(
    signals.map((signal) => signal.aborted),
    [false, false]
  )
})
