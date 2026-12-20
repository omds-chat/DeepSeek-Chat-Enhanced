/**
 * 离线用例：偏好快照写回设置状态与本地存储、保护无关状态、按浏览器语言规范化位置、
 * 存储写入失败时仍更新内存状态，以及端点放行策略随恢复结果变化。
 * 用内存 Storage 替换全局 localStorage，用可还原的 navigator 替换控制浏览器语言。
 */
import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { APP_NAME } from '../brand.js'
import type { PreferencesSnapshot } from './preferences.js'
import {
  applyPreferences,
  setAllowLanHttp,
  setLocale,
  setLocation,
  setSearch,
  setThemePreference,
  setThinking,
  setTtsVoice,
  sourceEndpointPolicy,
  useSettings,
} from './settings.js'

const prefKey = (name: string): string => `${APP_NAME}:${name}`

const PREF_KEYS = {
  locale: prefKey('locale'),
  themePreference: prefKey('theme-preference'),
  location: prefKey('location'),
  ttsVoice: prefKey('tts-voice'),
  thinking: prefKey('thinking'),
  search: prefKey('search'),
  allowLanHttp: prefKey('allow-lan-http'),
} as const

const API_KEY_KEY = prefKey('api-key')
const SIDER_KEY = prefKey('sider-collapsed')

const BASELINE = {
  locale: 'zh-CN',
  themePreference: 'system',
  location: null,
  ttsVoice: 'stella',
  thinking: false,
  search: false,
  allowLanHttp: false,
} as const

const FULL: PreferencesSnapshot = {
  locale: 'en-US',
  themePreference: 'dark',
  location: { region: 'CN', province: '110000', city: '110100' },
  ttsVoice: 'tide',
  thinking: true,
  search: true,
  allowLanHttp: true,
}

const BASELINE_STATE = {
  apiKey: null,
  ...BASELINE,
  siderCollapsed: false,
}

/** 已存在于存储中的基线值，用于确认失败的写入不会覆盖原值。 */
const STORED_BASELINE: Record<string, string> = {
  [PREF_KEYS.locale]: 'zh-CN',
  [PREF_KEYS.themePreference]: 'system',
  [PREF_KEYS.location]: '{"region":"CN"}',
  [PREF_KEYS.ttsVoice]: 'stella',
  [PREF_KEYS.thinking]: 'false',
  [PREF_KEYS.search]: 'false',
  [PREF_KEYS.allowLanHttp]: 'false',
}

type ThrowOnKey = boolean | ((key: string) => boolean)

type FakeStorageOptions = {
  throwOnSet?: ThrowOnKey
  throwOnRemove?: ThrowOnKey
}

const shouldThrow = (option: ThrowOnKey | undefined, key: string): boolean =>
  typeof option === 'function' ? option(key) : option === true

const createFakeStorage = (initial: Record<string, string>, options: FakeStorageOptions) => {
  const entries = new Map<string, string>(Object.entries(initial))
  const storage: Storage = {
    get length() {
      return entries.size
    },
    clear: () => {
      entries.clear()
    },
    getItem: (key: string) => entries.get(key) ?? null,
    key: (index: number) => Array.from(entries.keys())[index] ?? null,
    removeItem: (key: string) => {
      if (shouldThrow(options.throwOnRemove, key)) {
        throw new Error('storage remove failed')
      }
      entries.delete(key)
    },
    setItem: (key: string, value: string) => {
      if (shouldThrow(options.throwOnSet, key)) {
        throw new Error('storage quota exceeded')
      }
      entries.set(key, String(value))
    },
  }
  return { entries, storage }
}

const installStorage = (
  initial: Record<string, string> = {},
  options: FakeStorageOptions = {}
): Map<string, string> => {
  const { entries, storage } = createFakeStorage(initial, options)
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  })
  return entries
}

const setBrowserLanguage = (language: string): void => {
  Object.defineProperty(globalThis, 'navigator', {
    value: { language },
    configurable: true,
    writable: true,
  })
}

const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')

const restoreGlobal = (
  name: 'localStorage' | 'navigator',
  original: PropertyDescriptor | undefined
): void => {
  if (original) {
    Object.defineProperty(globalThis, name, original)
  } else {
    Reflect.deleteProperty(globalThis, name)
  }
}

let entries: Map<string, string>

beforeEach(() => {
  entries = installStorage()
  setBrowserLanguage('zh-CN')
  useSettings.setState(BASELINE_STATE)
})

afterEach(() => {
  restoreGlobal('localStorage', originalLocalStorage)
  restoreGlobal('navigator', originalNavigator)
})

test('完整快照更新七项设置状态并写入对应的 localStorage 键', () => {
  assert.equal(applyPreferences(FULL), true)

  const state = useSettings.getState()
  assert.equal(state.locale, 'en-US')
  assert.equal(state.themePreference, 'dark')
  assert.deepEqual(state.location, { region: 'CN', province: '110000', city: '110100' })
  assert.equal(state.ttsVoice, 'tide')
  assert.equal(state.thinking, true)
  assert.equal(state.search, true)
  assert.equal(state.allowLanHttp, true)

  assert.equal(entries.get(PREF_KEYS.locale), 'en-US')
  assert.equal(entries.get(PREF_KEYS.themePreference), 'dark')
  assert.equal(
    entries.get(PREF_KEYS.location),
    '{"region":"CN","province":"110000","city":"110100"}'
  )
  assert.equal(entries.get(PREF_KEYS.ttsVoice), 'tide')
  assert.equal(entries.get(PREF_KEYS.thinking), 'true')
  assert.equal(entries.get(PREF_KEYS.search), 'true')
  assert.equal(entries.get(PREF_KEYS.allowLanHttp), 'true')
  assert.deepEqual([...entries.keys()].sort(), Object.values(PREF_KEYS).sort())
})

test('七个 setter 写入成功时返回 true，并同步更新状态与存储', () => {
  assert.equal(setLocale('en-US'), true)
  assert.equal(useSettings.getState().locale, 'en-US')
  assert.equal(entries.get(PREF_KEYS.locale), 'en-US')

  assert.equal(setThemePreference('dark'), true)
  assert.equal(useSettings.getState().themePreference, 'dark')
  assert.equal(entries.get(PREF_KEYS.themePreference), 'dark')

  assert.equal(setLocation(FULL.location), true)
  assert.deepEqual(useSettings.getState().location, {
    region: 'CN',
    province: '110000',
    city: '110100',
  })
  assert.equal(
    entries.get(PREF_KEYS.location),
    '{"region":"CN","province":"110000","city":"110100"}'
  )

  assert.equal(setTtsVoice('tide'), true)
  assert.equal(useSettings.getState().ttsVoice, 'tide')
  assert.equal(entries.get(PREF_KEYS.ttsVoice), 'tide')

  assert.equal(setThinking(true), true)
  assert.equal(useSettings.getState().thinking, true)
  assert.equal(entries.get(PREF_KEYS.thinking), 'true')

  assert.equal(setSearch(true), true)
  assert.equal(useSettings.getState().search, true)
  assert.equal(entries.get(PREF_KEYS.search), 'true')

  assert.equal(setAllowLanHttp(true), true)
  assert.equal(useSettings.getState().allowLanHttp, true)
  assert.equal(entries.get(PREF_KEYS.allowLanHttp), 'true')

  assert.equal(setLocation(null), true)
  assert.equal(useSettings.getState().location, null)
  assert.equal(entries.has(PREF_KEYS.location), false)
})

test('removeItem 成功时 applyPreferences 返回 true，并清空内存与存储中的位置', () => {
  entries = installStorage({ [PREF_KEYS.location]: STORED_BASELINE[PREF_KEYS.location] })

  assert.equal(applyPreferences({ ...FULL, location: null }), true)
  assert.equal(useSettings.getState().location, null)
  assert.equal(entries.has(PREF_KEYS.location), false)
  assert.equal(entries.get(PREF_KEYS.locale), 'en-US')
})

test('恢复偏好不改动 API Key、侧边栏状态与无关的 localStorage 键', () => {
  const unrelatedKey = 'unrelated-plugin-state'
  entries = installStorage({
    [API_KEY_KEY]: 'sk-test-secret',
    [SIDER_KEY]: 'true',
    [unrelatedKey]: 'keep-me',
  })
  useSettings.setState({ ...BASELINE_STATE, apiKey: 'sk-test-secret', siderCollapsed: true })

  applyPreferences(FULL)

  const state = useSettings.getState()
  assert.equal(state.apiKey, 'sk-test-secret')
  assert.equal(state.siderCollapsed, true)
  assert.equal(entries.get(API_KEY_KEY), 'sk-test-secret')
  assert.equal(entries.get(SIDER_KEY), 'true')
  assert.equal(entries.get(unrelatedKey), 'keep-me')
  assert.equal(state.locale, 'en-US')
  assert.equal(state.allowLanHttp, true)
})

test('中文浏览器保留 CN 的省与市，并同时写入状态与存储', () => {
  setBrowserLanguage('zh-CN')
  applyPreferences({ ...FULL, locale: 'en-US' })

  const expected = { region: 'CN', province: '110000', city: '110100' }
  assert.deepEqual(useSettings.getState().location, expected)
  assert.deepEqual(JSON.parse(entries.get(PREF_KEYS.location) ?? 'null'), expected)
})

test('非中文浏览器只保留地区，结果同时反映在状态与存储中', () => {
  setBrowserLanguage('en-US')
  applyPreferences(FULL)

  assert.deepEqual(useSettings.getState().location, { region: 'CN' })
  assert.equal(entries.get(PREF_KEYS.location), '{"region":"CN"}')
})

test('浏览器语言规则同样作用于非 CN 地区：中文浏览器丢弃，非中文浏览器只留地区', () => {
  setBrowserLanguage('zh-CN')
  applyPreferences({ ...FULL, location: { region: 'US' } })
  assert.equal(useSettings.getState().location, null)
  assert.equal(entries.has(PREF_KEYS.location), false)

  setBrowserLanguage('fr-FR')
  applyPreferences({ ...FULL, location: { region: 'US' } })
  assert.deepEqual(useSettings.getState().location, { region: 'US' })
  assert.equal(entries.get(PREF_KEYS.location), '{"region":"US"}')

  setBrowserLanguage('zh-CN')
  applyPreferences({ ...FULL, location: { region: 'CN' } })
  assert.equal(useSettings.getState().location, null)
  assert.equal(entries.has(PREF_KEYS.location), false)
})

test('setItem 抛错时返回 false 且不抛出异常，七项状态更新而原存储保持不变', () => {
  const failing = installStorage(STORED_BASELINE, { throwOnSet: true, throwOnRemove: true })
  useSettings.setState({ ...BASELINE_STATE, allowLanHttp: false })

  let persisted = true
  assert.doesNotThrow(() => {
    persisted = applyPreferences(FULL)
  })
  assert.equal(persisted, false)

  const state = useSettings.getState()
  assert.equal(state.locale, 'en-US')
  assert.equal(state.themePreference, 'dark')
  assert.deepEqual(state.location, { region: 'CN', province: '110000', city: '110100' })
  assert.equal(state.ttsVoice, 'tide')
  assert.equal(state.thinking, true)
  assert.equal(state.search, true)
  assert.equal(state.allowLanHttp, true)
  assert.deepEqual(Object.fromEntries(failing), STORED_BASELINE)
})

test('七个 setter 写入失败时返回 false，仍更新内存且不覆盖原有存储', () => {
  const failing = installStorage(STORED_BASELINE, { throwOnSet: true, throwOnRemove: true })

  assert.equal(setLocale('en-US'), false)
  assert.equal(useSettings.getState().locale, 'en-US')
  assert.equal(setThemePreference('dark'), false)
  assert.equal(useSettings.getState().themePreference, 'dark')
  assert.equal(setLocation(FULL.location), false)
  assert.deepEqual(useSettings.getState().location, {
    region: 'CN',
    province: '110000',
    city: '110100',
  })
  assert.equal(setTtsVoice('tide'), false)
  assert.equal(useSettings.getState().ttsVoice, 'tide')
  assert.equal(setThinking(true), false)
  assert.equal(useSettings.getState().thinking, true)
  assert.equal(setSearch(true), false)
  assert.equal(useSettings.getState().search, true)
  assert.equal(setAllowLanHttp(true), false)
  assert.equal(useSettings.getState().allowLanHttp, true)
  assert.equal(setLocation(null), false)
  assert.equal(useSettings.getState().location, null)
  assert.deepEqual(Object.fromEntries(failing), STORED_BASELINE)
})

test('首项 setItem 失败不短路：返回 false，其余六项写入且七项内存全部更新', () => {
  const failing = installStorage(STORED_BASELINE, {
    throwOnSet: (key) => key === PREF_KEYS.locale,
  })

  assert.equal(applyPreferences(FULL), false)

  const state = useSettings.getState()
  assert.equal(state.locale, 'en-US')
  assert.equal(state.themePreference, 'dark')
  assert.deepEqual(state.location, { region: 'CN', province: '110000', city: '110100' })
  assert.equal(state.ttsVoice, 'tide')
  assert.equal(state.thinking, true)
  assert.equal(state.search, true)
  assert.equal(state.allowLanHttp, true)

  assert.equal(failing.get(PREF_KEYS.locale), STORED_BASELINE[PREF_KEYS.locale])
  assert.equal(failing.get(PREF_KEYS.themePreference), 'dark')
  assert.equal(
    failing.get(PREF_KEYS.location),
    '{"region":"CN","province":"110000","city":"110100"}'
  )
  assert.equal(failing.get(PREF_KEYS.ttsVoice), 'tide')
  assert.equal(failing.get(PREF_KEYS.thinking), 'true')
  assert.equal(failing.get(PREF_KEYS.search), 'true')
  assert.equal(failing.get(PREF_KEYS.allowLanHttp), 'true')
})

test('removeItem 失败不短路：返回 false，位置内存清空且旧存储保留，其余六项仍写入', () => {
  const failing = installStorage(STORED_BASELINE, { throwOnRemove: true })

  assert.equal(applyPreferences({ ...FULL, location: null }), false)

  const state = useSettings.getState()
  assert.equal(state.locale, 'en-US')
  assert.equal(state.themePreference, 'dark')
  assert.equal(state.location, null)
  assert.equal(state.ttsVoice, 'tide')
  assert.equal(state.thinking, true)
  assert.equal(state.search, true)
  assert.equal(state.allowLanHttp, true)

  assert.equal(failing.get(PREF_KEYS.location), STORED_BASELINE[PREF_KEYS.location])
  assert.equal(failing.get(PREF_KEYS.locale), 'en-US')
  assert.equal(failing.get(PREF_KEYS.themePreference), 'dark')
  assert.equal(failing.get(PREF_KEYS.ttsVoice), 'tide')
  assert.equal(failing.get(PREF_KEYS.thinking), 'true')
  assert.equal(failing.get(PREF_KEYS.search), 'true')
  assert.equal(failing.get(PREF_KEYS.allowLanHttp), 'true')
})

test('sourceEndpointPolicy 随 allowLanHttp 的恢复结果变化', () => {
  assert.deepEqual(sourceEndpointPolicy(), { allowLanHttp: false })

  applyPreferences({ ...FULL, allowLanHttp: true })
  assert.deepEqual(sourceEndpointPolicy(), { allowLanHttp: true })

  applyPreferences({ ...FULL, allowLanHttp: false })
  assert.deepEqual(sourceEndpointPolicy(), { allowLanHttp: false })
})
