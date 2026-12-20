/**
 * 离线用例：插件原因代码到用户文案的映射与参数回落。
 * 覆盖 REASONS 表的全部 21 个代码、带参代码的冒号参数与 detail 回落、
 * 未知代码（含 Object.prototype 继承名）的统一兜底。
 */
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import type { Locale } from '../services/settings.js'
import { setLocale, useSettings } from '../services/settings.js'
import type { TranslationKey } from './index.js'
import { pluginReasonText } from './pluginReasons.js'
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

type ReasonCase = { code: string; key: TranslationKey; param?: string }

const REASON_CASES: readonly ReasonCase[] = [
  { code: 'invalid-manifest', key: 'pluginReasonInvalidManifest' },
  { code: 'unknown-capability', key: 'pluginReasonUnknownCapability' },
  { code: 'unknown-mount', key: 'pluginReasonUnknownMount' },
  { code: 'unknown-slot', key: 'pluginReasonUnknownSlot' },
  { code: 'incompatible-version', key: 'pluginReasonIncompatibleVersion' },
  { code: 'duplicate', key: 'pluginReasonDuplicate' },
  { code: 'conflict', key: 'pluginReasonConflict' },
  { code: 'missing-dependency', key: 'pluginReasonMissingDependency', param: 'id' },
  { code: 'depended-on', key: 'pluginReasonDependedOn', param: 'id' },
  { code: 'load-failed', key: 'pluginReasonLoadFailed' },
  { code: 'artifact-unreachable', key: 'pluginReasonArtifactUnreachable' },
  { code: 'invalid-plugin', key: 'pluginReasonInvalidPlugin' },
  { code: 'no-plugin-instance', key: 'pluginReasonNoInstance' },
  { code: 'signature-invalid', key: 'pluginReasonSignatureInvalid' },
  { code: 'certificate-revoked', key: 'pluginReasonCertificateRevoked' },
  { code: 'unsupported-package', key: 'pluginReasonUnsupportedPackage' },
  { code: 'corrupt-package', key: 'pluginReasonCorruptPackage' },
  { code: 'missing-meta', key: 'pluginReasonMissingMeta' },
  { code: 'missing-plugin', key: 'pluginReasonMissingPlugin' },
  { code: 'invalid-meta', key: 'pluginReasonInvalidMeta' },
  { code: 'package-too-large', key: 'pluginReasonPackageTooLarge' },
]

const PARAM_CASES = REASON_CASES.filter(
  (entry): entry is ReasonCase & { param: string } => entry.param !== undefined
)
const FIXED_CASES = REASON_CASES.filter((entry) => entry.param === undefined)

const template = (locale: Locale, key: TranslationKey): string => DICTIONARIES[locale][key]

const fillId = (locale: Locale, key: TranslationKey, value: string): string =>
  template(locale, key).replaceAll('{id}', () => value)

test('原因码表覆盖 21 个映射码，其中 19 个固定文案与 2 个带参文案', () => {
  assert.equal(REASON_CASES.length, 21)
  assert.equal(new Set(REASON_CASES.map((entry) => entry.code)).size, 21)
  assert.equal(FIXED_CASES.length, 19)
  assert.deepEqual(
    PARAM_CASES.map((entry) => [entry.code, entry.param]),
    [
      ['missing-dependency', 'id'],
      ['depended-on', 'id'],
    ]
  )
})

test('19 个无参数原因码在中英文下返回各自固定文案', () => {
  for (const locale of LOCALES) {
    setLocale(locale)
    for (const entry of FIXED_CASES) {
      assert.equal(
        pluginReasonText(entry.code),
        template(locale, entry.key),
        `${locale}:${entry.code}`
      )
    }
  }
})

test('无参数原因码带冒号后缀或 detail 时仍忽略后继内容', () => {
  for (const locale of LOCALES) {
    setLocale(locale)
    for (const entry of FIXED_CASES) {
      assert.equal(
        pluginReasonText(`${entry.code}:ignored`, 'ignored detail'),
        template(locale, entry.key),
        `${locale}:${entry.code}`
      )
    }
  }
})

test('带参数原因码从 code:arg 取参数并替换 {id}', () => {
  for (const locale of LOCALES) {
    setLocale(locale)
    for (const entry of PARAM_CASES) {
      assert.ok(template(locale, entry.key).includes('{id}'), `${locale}:${entry.code}`)
      const value = 'dsc-alpha'
      const result = pluginReasonText(`${entry.code}:${value}`)
      assert.equal(result, fillId(locale, entry.key, value), `${locale}:${entry.code}`)
      assert.ok(!result.includes('{id}'), `${locale}:${entry.code}`)
    }
  }
})

test('带参数原因码缺少冒号参数或尾部冒号为空时用 detail 补齐', () => {
  for (const locale of LOCALES) {
    setLocale(locale)
    for (const entry of PARAM_CASES) {
      const detail = 'dsc-from-detail'
      assert.equal(
        pluginReasonText(entry.code, detail),
        fillId(locale, entry.key, detail),
        `${locale}:${entry.code}`
      )
      assert.equal(
        pluginReasonText(`${entry.code}:`, detail),
        fillId(locale, entry.key, detail),
        `${locale}:${entry.code}:`
      )
    }
  }
})

test('带参数原因码的冒号参数优先于 detail', () => {
  for (const locale of LOCALES) {
    setLocale(locale)
    for (const entry of PARAM_CASES) {
      const arg = 'dsc-from-arg'
      const detail = 'dsc-from-detail'
      const result = pluginReasonText(`${entry.code}:${arg}`, detail)
      assert.equal(result, fillId(locale, entry.key, arg), `${locale}:${entry.code}`)
      assert.ok(!result.includes(detail), `${locale}:${entry.code}`)
    }
  }
})

test('带参数原因码参数为空且 detail 空或缺失时回落到通用未知文案', () => {
  for (const locale of LOCALES) {
    setLocale(locale)
    const unknown = template(locale, 'pluginReasonUnknown')
    for (const entry of PARAM_CASES) {
      const cases: readonly (readonly [string, string | undefined])[] = [
        [entry.code, undefined],
        [entry.code, ''],
        [`${entry.code}:`, undefined],
        [`${entry.code}:`, ''],
      ]
      for (const [reason, detail] of cases) {
        assert.equal(
          pluginReasonText(reason, detail),
          unknown,
          `${locale}:${reason}:${detail ?? 'undefined'}`
        )
      }
    }
  }
})

test('含多个冒号的参数只按第一个冒号分段，余下内容保留在参数中', () => {
  for (const locale of LOCALES) {
    setLocale(locale)
    for (const entry of PARAM_CASES) {
      const arg = 'scope:sub:name'
      const result = pluginReasonText(`${entry.code}:${arg}`, 'ignored detail')
      assert.equal(result, fillId(locale, entry.key, arg), `${locale}:${entry.code}`)
      assert.ok(result.includes(arg), `${locale}:${entry.code}`)
    }
  }
})

test('普通未知原因代码（含大小写、空白、空值与冒号后缀）回落到通用未知文案', () => {
  const unknownCodes = [
    'not-a-reason',
    'unknown',
    '__missing__',
    '',
    ':',
    ':some-arg',
    'DUPLICATE',
    'Duplicate',
    ' duplicate',
    'duplicate ',
    'missing_dependency:x',
    'missing-dependency :x',
  ]
  for (const locale of LOCALES) {
    setLocale(locale)
    const unknown = template(locale, 'pluginReasonUnknown')
    for (const code of unknownCodes) {
      assert.equal(pluginReasonText(code), unknown, `${locale}:${JSON.stringify(code)}`)
      assert.equal(
        pluginReasonText(code, 'some-detail'),
        unknown,
        `${locale}:${JSON.stringify(code)}:detail`
      )
      assert.equal(
        pluginReasonText(`${code}:some-arg`, 'some-detail'),
        unknown,
        `${locale}:${JSON.stringify(code)}:arg`
      )
    }
  }
})

test('Object.prototype 的继承属性名不会被当作已知原因，全部回落到通用未知文案', () => {
  const inheritedNames = [
    'toString',
    'constructor',
    'hasOwnProperty',
    'valueOf',
    '__proto__',
    'isPrototypeOf',
    'propertyIsEnumerable',
    'toLocaleString',
    '__defineGetter__',
    '__defineSetter__',
    '__lookupGetter__',
    '__lookupSetter__',
  ]
  for (const locale of LOCALES) {
    setLocale(locale)
    const unknown = template(locale, 'pluginReasonUnknown')
    for (const name of inheritedNames) {
      assert.equal(pluginReasonText(name), unknown, `${locale}:${name}`)
      assert.equal(pluginReasonText(name, 'some-detail'), unknown, `${locale}:${name}:detail`)
      assert.equal(
        pluginReasonText(`${name}:some-arg`, 'some-detail'),
        unknown,
        `${locale}:${name}:arg`
      )
    }
  }
})
