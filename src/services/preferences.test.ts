/**
 * 离线用例：用户偏好导出文件的结构、版本、字段白名单、导入校验与变更预览。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  PREFERENCES_FORMAT,
  PREFERENCES_VERSION,
  changedPreferenceFields,
  collectPreferences,
  parsePreferencesFile,
  serializePreferences,
  type PreferencesParseError,
  type PreferencesSnapshot,
} from './preferences.js'

const BASE: PreferencesSnapshot = {
  locale: 'zh-CN',
  themePreference: 'system',
  location: null,
  ttsVoice: 'stella',
  thinking: false,
  search: false,
  allowLanHttp: false,
}

const fileOf = (preferences: unknown, version: unknown = PREFERENCES_VERSION): unknown => ({
  format: PREFERENCES_FORMAT,
  version,
  preferences,
})

const errorOf = (value: unknown): PreferencesParseError => {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  const result = parsePreferencesFile(text)
  if (result.ok) {
    throw new Error('expected preferences parse failure')
  }
  return result.error
}

test('收集偏好时只取白名单字段且不泄露 API Key 等无关状态', () => {
  const state = {
    ...BASE,
    apiKey: 'sk-secret-value',
    sessions: [{ id: 'private' }],
    plugins: ['dsc-llm-tune'],
    assets: ['private-asset'],
  }
  const collected = collectPreferences(state)
  assert.deepEqual(Object.keys(collected).sort(), [
    'allowLanHttp',
    'locale',
    'location',
    'search',
    'themePreference',
    'thinking',
    'ttsVoice',
  ])
  const text = serializePreferences(state)
  assert.equal(text.includes('sk-secret-value'), false)
  assert.equal(text.includes('apiKey'), false)
  assert.equal(text.includes('sessions'), false)
  assert.equal(text.includes('plugins'), false)
  assert.equal(text.includes('assets'), false)
})

test('导出文件带格式与版本，序列化结果可完整往返', () => {
  const location = { region: 'CN', province: '110000', city: '110100' }
  const source: PreferencesSnapshot = {
    ...BASE,
    locale: 'en-US',
    themePreference: 'dark',
    location,
    ttsVoice: 'tide',
    thinking: true,
    search: true,
    allowLanHttp: true,
  }
  const text = serializePreferences(source)
  assert.equal(text.endsWith('\n'), true)
  const raw = JSON.parse(text) as { format: string; version: number; preferences: unknown }
  assert.equal(raw.format, PREFERENCES_FORMAT)
  assert.equal(raw.version, PREFERENCES_VERSION)
  const parsed = parsePreferencesFile(text)
  assert.ok(parsed.ok)
  assert.deepEqual(parsed.preferences, source)
})

test('非法 JSON、格式标识不符与版本不兼容分别返回结构化原因', () => {
  assert.equal(errorOf('{').code, 'invalid-json')
  assert.equal(errorOf({ format: 'other', version: 1, preferences: BASE }).code, 'invalid-format')
  assert.deepEqual(errorOf(fileOf(BASE, PREFERENCES_VERSION + 1)), {
    code: 'version-too-new',
    version: PREFERENCES_VERSION + 1,
  })
  assert.equal(errorOf(fileOf(BASE, 0)).code, 'unsupported-version')
  assert.equal(errorOf(fileOf(BASE, '1')).code, 'unsupported-version')
  assert.equal(errorOf(fileOf(BASE, 1.5)).code, 'unsupported-version')
})

test('偏好字段缺失、未知字段、非法枚举、非法位置与错误布尔类型都被拒绝', () => {
  const missing = { ...BASE } as Record<string, unknown>
  delete missing.search
  assert.deepEqual(errorOf(fileOf(missing)), { code: 'invalid-value', field: 'search' })
  assert.deepEqual(errorOf(fileOf({ ...BASE, apiKey: 'sk-x' })), {
    code: 'unknown-preference',
    field: 'apiKey',
  })
  assert.deepEqual(errorOf(fileOf({ ...BASE, locale: 'zh-TW' })), {
    code: 'invalid-value',
    field: 'locale',
  })
  assert.deepEqual(errorOf(fileOf({ ...BASE, themePreference: 'blue' })), {
    code: 'invalid-value',
    field: 'themePreference',
  })
  assert.deepEqual(errorOf(fileOf({ ...BASE, location: { region: 'XX' } })), {
    code: 'invalid-value',
    field: 'location',
  })
  assert.deepEqual(errorOf(fileOf({ ...BASE, location: { region: 'CN', city: '110100' } })), {
    code: 'invalid-value',
    field: 'location',
  })
  assert.deepEqual(errorOf(fileOf({ ...BASE, thinking: 'yes' })), {
    code: 'invalid-value',
    field: 'thinking',
  })
  assert.equal(errorOf(fileOf(null)).code, 'invalid-preferences')
})

test('有效位置被规范化', () => {
  const parsed = parsePreferencesFile(
    JSON.stringify(fileOf({ ...BASE, location: { region: 'CN', province: '110000' } }))
  )
  assert.ok(parsed.ok)
  assert.deepEqual(parsed.preferences.location, { region: 'CN', province: '110000' })
})

test('顶层未知字段整份拒绝，与 preferences 内部未知字段口径一致', () => {
  assert.deepEqual(
    errorOf({ ...(fileOf(BASE) as Record<string, unknown>), apiKey: 'sk-top-level' }),
    { code: 'unknown-top-level-field', field: 'apiKey' }
  )
  assert.deepEqual(
    errorOf({ ...(fileOf(BASE) as Record<string, unknown>), extra: true }),
    { code: 'unknown-top-level-field', field: 'extra' }
  )
  assert.deepEqual(errorOf(fileOf({ ...BASE, apiKey: 'sk-inside' })), {
    code: 'unknown-preference',
    field: 'apiKey',
  })
  assert.deepEqual(
    errorOf({
      ...(fileOf({ ...BASE, locale: 'zh-TW' }) as Record<string, unknown>),
      extra: true,
    }),
    { code: 'unknown-top-level-field', field: 'extra' }
  )
})

test('变更预览列出会变化的偏好字段，位置按地区、省份与城市比较', () => {
  assert.deepEqual(changedPreferenceFields(BASE, BASE), [])
  assert.deepEqual(
    changedPreferenceFields(BASE, {
      ...BASE,
      locale: 'en-US',
      thinking: true,
      location: { region: 'CN', province: '110000' },
    }),
    ['locale', 'location', 'thinking']
  )
  assert.deepEqual(
    changedPreferenceFields(
      { ...BASE, location: { region: 'CN', province: '110000', city: '110100' } },
      { ...BASE, location: { region: 'CN', province: '110000' } }
    ),
    ['location']
  )
})
