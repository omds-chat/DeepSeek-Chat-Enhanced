/**
 * 离线用例：网络状态判定与订阅、离线说明文案，以及 Service Worker 注册的兼容分支与失败兜底。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { en } from '../../i18n/en.js'
import { zh } from '../../i18n/zh.js'
import {
  canRegisterOfflineShell,
  registerOfflineShellWith,
  type OfflineShellRegistrationEnv,
} from './register.js'
import {
  getBrowserOnline,
  isNetworkOffline,
  subscribeBrowserOnline,
  type NetworkEventTarget,
} from './status.js'

test('网络状态只有明确离线才显示说明，并随 online/offline 事件重新读取', () => {
  assert.equal(isNetworkOffline(false), true)
  assert.equal(isNetworkOffline(true), false)
  assert.equal(isNetworkOffline(undefined), false)
  assert.equal(getBrowserOnline(), true)
  const listeners: Record<'online' | 'offline', (() => void)[]> = { online: [], offline: [] }
  const target: NetworkEventTarget = {
    addEventListener(type, listener) {
      listeners[type].push(listener)
    },
    removeEventListener(type, listener) {
      listeners[type] = listeners[type].filter((item) => item !== listener)
    },
  }
  let calls = 0
  const unsubscribe = subscribeBrowserOnline(() => {
    calls += 1
  }, target)
  assert.equal(listeners.online.length, 1)
  assert.equal(listeners.offline.length, 1)
  for (const type of ['offline', 'online'] as const) {
    for (const listener of listeners[type]) {
      listener()
    }
  }
  assert.equal(calls, 2)
  unsubscribe()
  assert.equal(listeners.online.length, 0)
  assert.equal(listeners.offline.length, 0)
  unsubscribe()
})

test('中英文离线说明都明确聊天需要网络，不暗示离线模型可用', () => {
  assert.ok(zh.offlineShellBody.includes('聊天'))
  assert.ok(zh.offlineShellBody.includes('网络'))
  assert.ok(en.offlineShellBody.toLowerCase().includes('chatting'))
  assert.ok(en.offlineShellBody.toLowerCase().includes('network'))
  assert.notEqual(zh.offlineShellTitle, en.offlineShellTitle)
})

const fakeRegistration = {
  scope: 'https://example.test/app/',
} as unknown as ServiceWorkerRegistration
const baseEnv: OfflineShellRegistrationEnv = {
  dev: false,
  protocol: 'https:',
  secureContext: true,
  baseUrl: 'https://example.test/app/index.html',
  serviceWorker: { register: async () => fakeRegistration },
}

test('生产安全上下文按页面地址注册 sw.js，并关闭 HTTP 缓存检查更新', async () => {
  const calls: { url: string; options?: RegistrationOptions }[] = []
  const env: OfflineShellRegistrationEnv = {
    ...baseEnv,
    serviceWorker: {
      register: async (url, options) => {
        calls.push({ url, options })
        return fakeRegistration
      },
    },
  }
  assert.equal(canRegisterOfflineShell(env), true)
  assert.equal(canRegisterOfflineShell({ ...baseEnv, protocol: 'http:' }), true)
  const result = await registerOfflineShellWith(env)
  assert.equal(result, fakeRegistration)
  assert.deepEqual(calls, [
    {
      url: 'https://example.test/app/sw.js',
      options: { scope: 'https://example.test/app/', updateViaCache: 'none' },
    },
  ])
})

test('开发态、旧浏览器、非安全上下文与 file:// 安静跳过且不调用 register', async () => {
  let calls = 0
  const env: OfflineShellRegistrationEnv = {
    ...baseEnv,
    serviceWorker: {
      register: async () => {
        calls += 1
        return fakeRegistration
      },
    },
  }
  const skipped: OfflineShellRegistrationEnv[] = [
    { ...env, dev: true },
    { ...env, secureContext: false },
    { ...env, protocol: 'file:' },
    { ...env, serviceWorker: undefined },
    { ...env, serviceWorker: null },
  ]
  for (const candidate of skipped) {
    assert.equal(canRegisterOfflineShell(candidate), false, candidate.protocol)
    assert.equal(await registerOfflineShellWith(candidate), null)
  }
  assert.equal(calls, 0)
  const invalidBase = { ...env, baseUrl: 'not a url' }
  assert.equal(canRegisterOfflineShell(invalidBase), true)
  assert.equal(await registerOfflineShellWith(invalidBase), null)
  assert.equal(calls, 0)
})

test('注册被拒绝或抛错时返回 null，不影响页面继续使用', async () => {
  const env: OfflineShellRegistrationEnv = {
    ...baseEnv,
    serviceWorker: {
      register: async () => {
        throw new Error('registration blocked')
      },
    },
  }
  assert.equal(canRegisterOfflineShell(env), true)
  assert.equal(await registerOfflineShellWith(env), null)
})
