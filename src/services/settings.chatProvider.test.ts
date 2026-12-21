/**
 * 离线用例：主聊天供应端点设置的默认值、归一化、持久化与路由门槛。
 * 用内存 Storage 替换全局 localStorage；设置状态与存储写入都只在内存中完成。
 */
import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { APP_NAME } from '../brand.js'
import {
  DEFAULT_CHAT_PROVIDER,
  isChatProviderRouteActive,
  normalizeChatProviderSettings,
  resolveChatProviderRoute,
  setChatProvider,
  setChatProviderExperimental,
  useSettings,
  type ChatProviderSettings,
} from './settings.js'

const CHAT_PROVIDER_KEY = `${APP_NAME}:chat-provider`

type FakeStorageOptions = { throwOnSet?: boolean }

const installStorage = (initial: Record<string, string> = {}, options: FakeStorageOptions = {}) => {
  const entries = new Map<string, string>(Object.entries(initial))
  const storage: Storage = {
    get length() {
      return entries.size
    },
    clear: () => entries.clear(),
    getItem: (key) => entries.get(key) ?? null,
    key: (index) => Array.from(entries.keys())[index] ?? null,
    removeItem: (key) => {
      entries.delete(key)
    },
    setItem: (key, value) => {
      if (options.throwOnSet) {
        throw new Error('storage quota exceeded')
      }
      entries.set(key, String(value))
    },
  }
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  })
  return entries
}

const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
const originalState = useSettings.getState().chatProvider

const resetChatProvider = (): void => {
  useSettings.setState({ chatProvider: { ...DEFAULT_CHAT_PROVIDER } })
}

beforeEach(() => {
  installStorage()
  resetChatProvider()
})

afterEach(() => {
  useSettings.setState({ chatProvider: { ...originalState } })
  if (originalLocalStorage) {
    Object.defineProperty(globalThis, 'localStorage', originalLocalStorage)
  } else {
    Reflect.deleteProperty(globalThis, 'localStorage')
  }
})

const provider = (overrides: Partial<ChatProviderSettings> = {}): ChatProviderSettings => ({
  mode: 'provider',
  experimental: true,
  sourceId: 'gateway',
  model: 'gpt-compatible',
  ...overrides,
})

test('默认设置是 legacy、实验开关关闭，且不产生任何持久化写入', () => {
  assert.deepEqual(DEFAULT_CHAT_PROVIDER, {
    mode: 'legacy',
    experimental: false,
    sourceId: '',
    model: '',
  })
  assert.deepEqual(useSettings.getState().chatProvider, DEFAULT_CHAT_PROVIDER)
  assert.equal(resolveChatProviderRoute(DEFAULT_CHAT_PROVIDER), null)
})

test('normalizeChatProviderSettings 对损坏或部分数据回退默认，并修剪合法字符串', () => {
  assert.deepEqual(normalizeChatProviderSettings(null), DEFAULT_CHAT_PROVIDER)
  assert.deepEqual(normalizeChatProviderSettings('legacy'), DEFAULT_CHAT_PROVIDER)
  assert.deepEqual(normalizeChatProviderSettings({ mode: 'unknown', experimental: 'true' }), {
    mode: 'legacy',
    experimental: false,
    sourceId: '',
    model: '',
  })
  assert.deepEqual(
    normalizeChatProviderSettings({
      mode: 'provider',
      experimental: true,
      sourceId: '  gateway ',
      model: ' gpt-x ',
    }),
    provider({ sourceId: 'gateway', model: 'gpt-x' })
  )
})

test('路由仅在实验开关开启、模式为 provider 且 sourceId 与非空模型齐全时启用', () => {
  assert.deepEqual(resolveChatProviderRoute(provider()), {
    sourceId: 'gateway',
    model: 'gpt-compatible',
  })
  assert.equal(resolveChatProviderRoute(provider({ experimental: false })), null)
  assert.equal(resolveChatProviderRoute(provider({ mode: 'legacy' })), null)
  assert.equal(resolveChatProviderRoute(provider({ sourceId: '  ' })), null)
  assert.equal(resolveChatProviderRoute(provider({ model: '  ' })), null)
  assert.deepEqual(
    resolveChatProviderRoute(provider({ sourceId: ' gateway ', model: ' gpt-x ' })),
    {
      sourceId: 'gateway',
      model: 'gpt-x',
    }
  )
})

test('isChatProviderRouteActive 与 resolveChatProviderRoute 同口径：默认关闭、不完整或 legacy 均为 false', () => {
  assert.equal(isChatProviderRouteActive(DEFAULT_CHAT_PROVIDER), false)
  assert.equal(isChatProviderRouteActive(provider()), true)
  assert.equal(isChatProviderRouteActive(provider({ experimental: false })), false)
  assert.equal(isChatProviderRouteActive(provider({ mode: 'legacy' })), false)
  assert.equal(isChatProviderRouteActive(provider({ sourceId: '  ' })), false)
  assert.equal(isChatProviderRouteActive(provider({ model: '  ' })), false)
})

test('setChatProvider 持久化到 chat-provider 键并同步状态；关闭实验开关保留已选端点与模型', () => {
  const entries = installStorage()
  assert.equal(setChatProvider(provider({ sourceId: ' gateway ', model: ' gpt-x ' })), true)
  assert.deepEqual(
    useSettings.getState().chatProvider,
    provider({ sourceId: 'gateway', model: 'gpt-x' })
  )
  assert.deepEqual(JSON.parse(entries.get(CHAT_PROVIDER_KEY) ?? 'null'), {
    mode: 'provider',
    experimental: true,
    sourceId: 'gateway',
    model: 'gpt-x',
  })
  assert.deepEqual(resolveChatProviderRoute(useSettings.getState().chatProvider), {
    sourceId: 'gateway',
    model: 'gpt-x',
  })

  assert.equal(setChatProviderExperimental(false), true)
  assert.deepEqual(
    useSettings.getState().chatProvider,
    provider({ sourceId: 'gateway', model: 'gpt-x', experimental: false })
  )
  assert.equal(resolveChatProviderRoute(useSettings.getState().chatProvider), null)
  assert.deepEqual(JSON.parse(entries.get(CHAT_PROVIDER_KEY) ?? 'null'), {
    mode: 'provider',
    experimental: false,
    sourceId: 'gateway',
    model: 'gpt-x',
  })

  assert.equal(setChatProviderExperimental(true), true)
  assert.deepEqual(resolveChatProviderRoute(useSettings.getState().chatProvider), {
    sourceId: 'gateway',
    model: 'gpt-x',
  })
})

test('存储写入失败时 setChatProvider 返回 false，但内存设置仍更新且旧存储保留', () => {
  const initial = JSON.stringify(DEFAULT_CHAT_PROVIDER)
  const entries = installStorage({ [CHAT_PROVIDER_KEY]: initial }, { throwOnSet: true })
  assert.equal(setChatProvider(provider()), false)
  assert.deepEqual(useSettings.getState().chatProvider, provider())
  assert.equal(entries.get(CHAT_PROVIDER_KEY), initial)
})

test('模块加载时从 chat-provider 键恢复合法设置，损坏的持久化数据回到默认', async () => {
  const saved = provider({ sourceId: 'saved-gateway', model: 'saved-model' })
  installStorage({ [CHAT_PROVIDER_KEY]: JSON.stringify(saved) })
  const restored = (await import(
    new URL('./settings.js?case=saved-chat-provider', import.meta.url).href
  )) as {
    useSettings: typeof useSettings
  }
  assert.deepEqual(restored.useSettings.getState().chatProvider, saved)

  installStorage({ [CHAT_PROVIDER_KEY]: '{not json' })
  const broken = (await import(
    new URL('./settings.js?case=broken-chat-provider', import.meta.url).href
  )) as {
    useSettings: typeof useSettings
  }
  assert.deepEqual(broken.useSettings.getState().chatProvider, DEFAULT_CHAT_PROVIDER)
})
