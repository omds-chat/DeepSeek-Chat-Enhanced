/**
 * 离线用例：中英文字典键集与值形态、占位符名称集合，以及 translate 的
 * 语言切换、参数替换、缺参保留、运行时非法参数与未知键回落。
 */
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import type { Locale } from '../services/settings.js'
import { setLocale, useSettings } from '../services/settings.js'
import {
  isTranslationKey,
  translate,
  type TranslationKey,
  type TranslationParams,
} from './index.js'
import { en } from './en.js'
import { zh } from './zh.js'

const LOCALES: readonly Locale[] = ['zh-CN', 'en-US']
const DICTIONARIES: Record<Locale, Record<TranslationKey, string>> = {
  'zh-CN': zh,
  'en-US': en,
}
const INITIAL_LOCALE = useSettings.getState().locale

afterEach(() => {
  setLocale(INITIAL_LOCALE)
})

const keysOf = (dict: object): string[] => Object.keys(dict).sort()

const placeholderNames = (text: string): string[] =>
  [...new Set(Array.from(text.matchAll(/\{(\w+)\}/g), (match) => match[1]))].sort()

test('中英文字典的键集合相同且各自非空', () => {
  const zhKeys = keysOf(zh)
  const enKeys = keysOf(en)
  assert.ok(zhKeys.length > 0)
  assert.ok(enKeys.length > 0)
  assert.deepEqual(zhKeys, enKeys)
})

test('字典的每个值都是非空字符串', () => {
  for (const locale of LOCALES) {
    const dict = DICTIONARIES[locale]
    const keys = keysOf(dict)
    assert.ok(keys.length > 0, locale)
    for (const key of keys) {
      const value: unknown = dict[key as TranslationKey]
      assert.equal(typeof value, 'string', `${locale}:${key}`)
      assert.ok(typeof value === 'string' && value.trim().length > 0, `${locale}:${key}`)
    }
  }
})

test('同一键的中英文占位符名称集合一致', () => {
  let withPlaceholders = 0
  for (const key of keysOf(zh) as TranslationKey[]) {
    const zhNames = placeholderNames(zh[key])
    assert.deepEqual(zhNames, placeholderNames(en[key]), key)
    if (zhNames.length > 0) {
      withPlaceholders += 1
    }
  }
  assert.ok(withPlaceholders > 0)
})

test('isTranslationKey 对全部字典键返回 true', () => {
  for (const key of keysOf(zh)) {
    assert.equal(isTranslationKey(key), true, key)
  }
  for (const key of keysOf(en)) {
    assert.equal(isTranslationKey(key), true, key)
  }
})

test('isTranslationKey 拒绝未知键、原型链属性名与非字符串', () => {
  const invalid: readonly unknown[] = [
    '__missing__',
    '',
    'settings ',
    'Settings',
    'toString',
    '__proto__',
    'constructor',
    'hasOwnProperty',
    'valueOf',
    null,
    undefined,
    0,
    1,
    true,
    false,
    {},
    [],
    ['settings'],
    Symbol('settings'),
    () => 'settings',
  ]
  for (const key of invalid) {
    assert.equal(isTranslationKey(key), false, String(key))
  }
})

test('translate 在 zh-CN 下返回每个键的中文原文', () => {
  setLocale('zh-CN')
  for (const key of keysOf(zh) as TranslationKey[]) {
    assert.equal(translate(key), zh[key], key)
  }
})

test('translate 在 en-US 下返回每个键的英文原文', () => {
  setLocale('en-US')
  for (const key of keysOf(en) as TranslationKey[]) {
    assert.equal(translate(key), en[key], key)
  }
})

test('setLocale 切换后 translate 立即返回当前语言文案', () => {
  assert.notEqual(zh.settings, en.settings)
  setLocale('zh-CN')
  assert.equal(translate('settings'), zh.settings)
  setLocale('en-US')
  assert.equal(translate('settings'), en.settings)
  setLocale('zh-CN')
  assert.equal(translate('settings'), zh.settings)
})

test('translate 用字符串与数字参数替换占位符', () => {
  for (const locale of LOCALES) {
    setLocale(locale)
    const dict = DICTIONARIES[locale]
    const versionText = translate('pageVersionBody', { current: 'v2.1.0', previous: 'v2.0.0' })
    assert.equal(
      versionText,
      dict.pageVersionBody
        .replace('{current}', () => 'v2.1.0')
        .replace('{previous}', () => 'v2.0.0'),
      locale
    )
    assert.ok(!versionText.includes('{current}') && !versionText.includes('{previous}'), locale)
    assert.equal(
      translate('messageSearchSummaries', { count: 0 }),
      dict.messageSearchSummaries.replace('{count}', () => '0'),
      locale
    )
    assert.equal(
      translate('trustListCollectionsRevoked', { ids: 'dsc-a, dsc-b', count: 2 }),
      dict.trustListCollectionsRevoked
        .replace('{ids}', () => 'dsc-a, dsc-b')
        .replace('{count}', () => '2'),
      locale
    )
  }
})

test('translate 会替换同一占位符的全部出现', () => {
  const params: TranslationParams = {
    declarer: 'dsc-a',
    target: 'dsc-b',
    count: 3,
    ids: 'dsc-a, dsc-b',
  }
  for (const locale of LOCALES) {
    setLocale(locale)
    const template = DICTIONARIES[locale].pluginConflictSuspendedSingle
    assert.ok(template.split('{declarer}').length - 1 >= 2, locale)
    const expected = template
      .replaceAll('{declarer}', () => 'dsc-a')
      .replaceAll('{target}', () => 'dsc-b')
      .replaceAll('{count}', () => '3')
      .replaceAll('{ids}', () => 'dsc-a, dsc-b')
    assert.equal(translate('pluginConflictSuspendedSingle', params), expected, locale)
  }
})

test('translate 缺少参数、空参数对象或只给部分参数时保留相应占位符', () => {
  for (const locale of LOCALES) {
    setLocale(locale)
    const template = DICTIONARIES[locale].pageVersionBody
    assert.equal(translate('pageVersionBody'), template, locale)
    assert.equal(translate('pageVersionBody', {}), template, locale)
    const partial = translate('pageVersionBody', { current: 'v2.1.0' })
    assert.equal(
      partial,
      template.replace('{current}', () => 'v2.1.0'),
      locale
    )
    assert.ok(partial.includes('{previous}'), locale)
  }
})

test('translate 对非字符串或数字的运行时参数保留占位符', () => {
  const values: readonly unknown[] = [null, undefined, true, false, {}, [], ['7']]
  for (const locale of LOCALES) {
    setLocale(locale)
    const template = DICTIONARIES[locale].messageSearchSummaries
    for (const value of values) {
      const params = { count: value } as unknown as TranslationParams
      assert.equal(
        translate('messageSearchSummaries', params),
        template,
        `${locale}:${String(value)}`
      )
    }
  }
})

test('translate 对未知键回落为键名本身，不受语言、参数与原型链属性影响', () => {
  const unknownKeys = [
    '__missing__',
    '__missing__{name}',
    'toString',
    '__proto__',
    'constructor',
    'hasOwnProperty',
  ]
  for (const locale of LOCALES) {
    setLocale(locale)
    for (const key of unknownKeys) {
      assert.equal(translate(key as unknown as TranslationKey), key, `${locale}:${key}`)
      assert.equal(
        translate(key as unknown as TranslationKey, { name: 'ignored' }),
        key,
        `${locale}:${key}`
      )
    }
  }
})
