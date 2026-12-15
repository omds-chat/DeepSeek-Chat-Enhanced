import { APP_NAME } from '../brand.js'
import { normalizeLocation, type UserLocation } from './location.js'
import type { Locale, ThemePreference } from './settings.js'
import type { TtsVoice } from './api/speech.js'

/** 用户偏好导出文件格式标识与当前版本 */
export const PREFERENCES_FORMAT = 'dsc-user-preferences'
export const PREFERENCES_VERSION = 1

/** 导出文件名；内容由 serializePreferences 生成 */
export const PREFERENCES_FILE_NAME = `${APP_NAME}-preferences.json`

/** 导出与导入覆盖的用户偏好字段，顺序同时用于变更预览 */
export const PREFERENCE_FIELDS = [
  'themePreference',
  'locale',
  'location',
  'ttsVoice',
  'thinking',
  'search',
  'allowLanHttp',
] as const

export type PreferenceField = (typeof PREFERENCE_FIELDS)[number]

/** 可导出的用户偏好快照；不包含 API Key、聊天、插件、资产或供应端点配置 */
export type PreferencesSnapshot = {
  locale: Locale
  themePreference: ThemePreference
  location: UserLocation | null
  ttsVoice: TtsVoice
  thinking: boolean
  search: boolean
  allowLanHttp: boolean
}

/** 导出文件顶层结构：格式标识、整数版本与偏好快照 */
export type PreferencesFile = {
  format: typeof PREFERENCES_FORMAT
  version: typeof PREFERENCES_VERSION
  preferences: PreferencesSnapshot
}

export type PreferencesParseError =
  | { code: 'invalid-json' }
  | { code: 'invalid-format' }
  | { code: 'unknown-top-level-field'; field: string }
  | { code: 'version-too-new'; version: number }
  | { code: 'unsupported-version' }
  | { code: 'invalid-preferences' }
  | { code: 'unknown-preference'; field: string }
  | { code: 'invalid-value'; field: PreferenceField }

export type PreferencesParseResult =
  | { ok: true; preferences: PreferencesSnapshot }
  | { ok: false; error: PreferencesParseError }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isLocale = (value: unknown): value is Locale => value === 'zh-CN' || value === 'en-US'

const isTheme = (value: unknown): value is ThemePreference =>
  value === 'light' || value === 'dark' || value === 'system'

const isTtsVoice = (value: unknown): value is TtsVoice => value === 'stella' || value === 'tide'

const PREFERENCE_FIELD_SET = new Set<string>(PREFERENCE_FIELDS)

/** 导出文件顶层只允许这三个字段,出现其他字段整份拒绝 */
const TOP_LEVEL_FIELD_SET = new Set<string>(['format', 'version', 'preferences'])

const invalidField = (field: PreferenceField): PreferencesParseResult => ({
  ok: false,
  error: { code: 'invalid-value', field },
})

/**
 * 从当前设置状态中收集可导出的偏好快照。
 * 只取白名单字段；位置对象复制一份，避免导出结果引用可变状态。
 */
export const collectPreferences = (state: PreferencesSnapshot): PreferencesSnapshot => ({
  locale: state.locale,
  themePreference: state.themePreference,
  location: state.location ? { ...state.location } : null,
  ttsVoice: state.ttsVoice,
  thinking: state.thinking,
  search: state.search,
  allowLanHttp: state.allowLanHttp,
})

/** 序列化为带格式版本、字段完整的 JSON 文本；不包含白名单之外的任何字段 */
export const serializePreferences = (preferences: PreferencesSnapshot): string => {
  const file: PreferencesFile = {
    format: PREFERENCES_FORMAT,
    version: PREFERENCES_VERSION,
    preferences: collectPreferences(preferences),
  }
  return JSON.stringify(file, null, 2) + '\n'
}

/** 校验并收敛偏好对象；未知字段、缺失字段与非法值都整份拒绝 */
const parsePreferences = (value: unknown): PreferencesParseResult => {
  if (!isRecord(value)) {
    return { ok: false, error: { code: 'invalid-preferences' } }
  }
  for (const key of Object.keys(value)) {
    if (!PREFERENCE_FIELD_SET.has(key)) {
      return { ok: false, error: { code: 'unknown-preference', field: key } }
    }
  }
  for (const field of PREFERENCE_FIELDS) {
    if (!Object.hasOwn(value, field)) {
      return invalidField(field)
    }
  }
  const { themePreference, locale, location, ttsVoice, thinking, search, allowLanHttp } = value
  if (!isTheme(themePreference)) {
    return invalidField('themePreference')
  }
  if (!isLocale(locale)) {
    return invalidField('locale')
  }
  const normalizedLocation = location === null ? null : normalizeLocation(location)
  if (location !== null && normalizedLocation === null) {
    return invalidField('location')
  }
  if (!isTtsVoice(ttsVoice)) {
    return invalidField('ttsVoice')
  }
  if (typeof thinking !== 'boolean') {
    return invalidField('thinking')
  }
  if (typeof search !== 'boolean') {
    return invalidField('search')
  }
  if (typeof allowLanHttp !== 'boolean') {
    return invalidField('allowLanHttp')
  }
  return {
    ok: true,
    preferences: {
      locale,
      themePreference,
      location: normalizedLocation,
      ttsVoice,
      thinking,
      search,
      allowLanHttp,
    },
  }
}

/** 解析导入文本；格式错误或版本不兼容时返回结构化原因，不修改任何设置 */
export const parsePreferencesFile = (text: string): PreferencesParseResult => {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, error: { code: 'invalid-json' } }
  }
  if (!isRecord(raw) || raw.format !== PREFERENCES_FORMAT) {
    return { ok: false, error: { code: 'invalid-format' } }
  }
  for (const key of Object.keys(raw)) {
    if (!TOP_LEVEL_FIELD_SET.has(key)) {
      return { ok: false, error: { code: 'unknown-top-level-field', field: key } }
    }
  }
  const version = raw.version
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return { ok: false, error: { code: 'unsupported-version' } }
  }
  if (version > PREFERENCES_VERSION) {
    return { ok: false, error: { code: 'version-too-new', version } }
  }
  if (version !== PREFERENCES_VERSION) {
    return { ok: false, error: { code: 'unsupported-version' } }
  }
  return parsePreferences(raw.preferences)
}

const sameLocation = (left: UserLocation | null, right: UserLocation | null): boolean => {
  if (left === null || right === null) {
    return left === right
  }
  return (
    left.region === right.region &&
    (left.province ?? null) === (right.province ?? null) &&
    (left.city ?? null) === (right.city ?? null)
  )
}

/** 返回导入后会改变的偏好字段，顺序与 PREFERENCE_FIELDS 一致，供导入前预览 */
export const changedPreferenceFields = (
  current: PreferencesSnapshot,
  incoming: PreferencesSnapshot
): PreferenceField[] => {
  const changed: PreferenceField[] = []
  if (current.themePreference !== incoming.themePreference) {
    changed.push('themePreference')
  }
  if (current.locale !== incoming.locale) {
    changed.push('locale')
  }
  if (!sameLocation(current.location, incoming.location)) {
    changed.push('location')
  }
  if (current.ttsVoice !== incoming.ttsVoice) {
    changed.push('ttsVoice')
  }
  if (current.thinking !== incoming.thinking) {
    changed.push('thinking')
  }
  if (current.search !== incoming.search) {
    changed.push('search')
  }
  if (current.allowLanHttp !== incoming.allowLanHttp) {
    changed.push('allowLanHttp')
  }
  return changed
}
