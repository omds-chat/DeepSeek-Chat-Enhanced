/**
 * 离线用例：最新系统提醒的日期、星期、地点与语言五段输出。
 * i18n 依赖设置状态，因此安装可还原的 localStorage 与 navigator 桩，
 * 通过真实 setLocale 切换当前语言，并在每个用例后还原。
 */
import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import type { UserLocation } from '../location.js'

const createStorage = (): Storage => {
  const entries = new Map<string, string>()
  return {
    get length() {
      return entries.size
    },
    clear: () => entries.clear(),
    getItem: (key) => entries.get(key) ?? null,
    key: (index) => Array.from(entries.keys())[index] ?? null,
    removeItem: (key) => entries.delete(key),
    setItem: (key, value) => {
      entries.set(key, String(value))
    },
  }
}

const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')

const installGlobals = (): void => {
  Object.defineProperty(globalThis, 'localStorage', {
    value: createStorage(),
    configurable: true,
    writable: true,
  })
  Object.defineProperty(globalThis, 'navigator', {
    value: { language: 'zh-CN' },
    configurable: true,
    writable: true,
  })
}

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

installGlobals()
const { setLocale, useSettings } = await import('../settings.js')
const { translate } = await import('../../i18n/index.js')
const { getRegionName } = await import('../location.js')
const { formatDate } = await import('../../utils/format.js')
const { createLatestReminder } = await import('./latestReminder.js')
const originalLocale = useSettings.getState().locale

beforeEach(() => {
  installGlobals()
  setLocale('zh-CN')
})

afterEach(() => {
  setLocale(originalLocale)
  restoreGlobal('localStorage', originalLocalStorage)
  restoreGlobal('navigator', originalNavigator)
})

const NOW = new Date(2024, 5, 15, 0, 5)
const NEXT_DAY = new Date(2024, 5, 16, 0, 5)
const ZHEJIANG = '330000'
const HANGZHOU: UserLocation = { region: 'CN', province: ZHEJIANG, city: '330100' }

test('zh-CN 且地点为空时输出五段逗号串：日期、中文星期、空地点、Web 与当前中文译文', () => {
  setLocale('zh-CN')
  const result = createLatestReminder({ locale: 'zh-CN', location: null }, NOW)
  assert.equal(formatDate(NOW), '2024-06-15')
  assert.equal(translate('latestReminderLanguage'), '中文')
  assert.deepEqual(result.split(','), [
    formatDate(NOW),
    '星期六',
    '',
    'Web',
    translate('latestReminderLanguage'),
  ])
  assert.equal(result, '2024-06-15,星期六,,Web,中文')
})

test('zh-CN 下 CN 省市均有效时地点段使用城市名', () => {
  setLocale('zh-CN')
  assert.equal(
    createLatestReminder({ locale: 'zh-CN', location: HANGZHOU }, NOW),
    '2024-06-15,星期六,杭州市,Web,中文'
  )
})

test('zh-CN 下 CN 省份有效但城市无效、缺失或属于其他省份时回退省份名', () => {
  setLocale('zh-CN')
  const locations: UserLocation[] = [
    { region: 'CN', province: ZHEJIANG },
    { region: 'CN', province: ZHEJIANG, city: '999999' },
    { region: 'CN', province: ZHEJIANG, city: '440100' },
  ]
  for (const location of locations) {
    assert.equal(
      createLatestReminder({ locale: 'zh-CN', location }, NOW),
      '2024-06-15,星期六,浙江省,Web,中文'
    )
  }
})

test('zh-CN 下 CN 省份非法或缺失时地点段回退 getRegionName(CN, zh-CN)', () => {
  setLocale('zh-CN')
  const expected = getRegionName('CN', 'zh-CN')
  assert.equal(expected, '中国')
  const locations: UserLocation[] = [
    { region: 'CN' },
    { region: 'CN', province: '999999' },
    { region: 'CN', province: '999999', city: '330100' },
    { region: 'CN', city: '330100' },
  ]
  for (const location of locations) {
    const result = createLatestReminder({ locale: 'zh-CN', location }, NOW)
    assert.deepEqual(result.split(','), ['2024-06-15', '星期六', expected, 'Web', '中文'])
  }
})

test('en-US 下 CN 省市即使有效也按 getRegionName(CN, en-US) 取国家名，星期与语言为英文', () => {
  setLocale('en-US')
  const expected = getRegionName('CN', 'en-US')
  assert.equal(expected, 'China')
  const result = createLatestReminder({ locale: 'en-US', location: HANGZHOU }, NOW)
  assert.equal(result, '2024-06-15,Saturday,China,Web,English')
})

test('非 CN 地区的地点段取 getRegionName(region, locale)，中英文各自本地化', () => {
  setLocale('zh-CN')
  assert.equal(getRegionName('JP', 'zh-CN'), '日本')
  assert.equal(
    createLatestReminder({ locale: 'zh-CN', location: { region: 'JP' } }, NOW),
    '2024-06-15,星期六,日本,Web,中文'
  )
  setLocale('en-US')
  assert.equal(getRegionName('US', 'en-US'), 'United States')
  assert.equal(
    createLatestReminder({ locale: 'en-US', location: { region: 'US' } }, NOW),
    '2024-06-15,Saturday,United States,Web,English'
  )
})

test('en-US 且地点为空时星期使用英文长名称，第五段取当前英文译文', () => {
  setLocale('en-US')
  assert.equal(formatDate(NEXT_DAY), '2024-06-16')
  assert.equal(translate('latestReminderLanguage'), 'English')
  const result = createLatestReminder({ locale: 'en-US', location: null }, NEXT_DAY)
  assert.equal(result, '2024-06-16,Sunday,,Web,English')
})

test('非 CN 地区英文覆盖名原样拼入地点段，名称自带逗号时不转义', () => {
  setLocale('en-US')
  assert.equal(getRegionName('HK', 'en-US'), 'Hong Kong, China')
  const result = createLatestReminder({ locale: 'en-US', location: { region: 'HK' } }, NOW)
  assert.equal(result, '2024-06-15,Saturday,Hong Kong, China,Web,English')
})
