import { create } from 'zustand'
import { APP_NAME } from '../brand.js'
import type { HttpEndpointPolicy } from '../utils/url.js'
import type { TtsVoice } from './api/speech.js'
import { normalizeLocation, type UserLocation } from './location.js'
import type { PreferencesSnapshot } from './preferences.js'

export type Locale = 'zh-CN' | 'en-US'

/** 主题偏好；默认跟随系统 */
export type ThemePreference = 'light' | 'dark' | 'system'

/** 主聊天路由模式：内置 DeepSeek 直连（默认）或用户在设置中显式选择的已登记供应端点。 */
export type ChatProviderMode = 'legacy' | 'provider'

/** 主聊天供应端点实验设置；默认关闭，关闭实验开关或缺少必需字段时保留选择但不改道。 */
export type ChatProviderSettings = {
  mode: ChatProviderMode
  /** 实验开关；只有本项为 true 且 mode、sourceId、model 齐全时才走供应端点 */
  experimental: boolean
  sourceId: string
  model: string
}

export type ChatProviderRoute = {
  readonly sourceId: string
  readonly model: string
}

export const DEFAULT_CHAT_PROVIDER: ChatProviderSettings = {
  mode: 'legacy',
  experimental: false,
  sourceId: '',
  model: '',
}

/**
 * 本地设置，存 localStorage：API Key、语言、主题、位置、朗读音色、
 * 深度思考与智能搜索开关、供应端点的局域网 http 开关、主聊天供应端点设置、侧边栏收起状态
 */
type Settings = {
  apiKey: string | null
  locale: Locale
  themePreference: ThemePreference
  location: UserLocation | null
  ttsVoice: TtsVoice
  thinking: boolean
  search: boolean
  /** 允许 http 的局域网地址作为供应端点；默认关闭，只影响供应端点校验 */
  allowLanHttp: boolean
  /** 主聊天供应端点设置；默认内置 DeepSeek 直连，实验开关关闭 */
  chatProvider: ChatProviderSettings
  siderCollapsed: boolean
}

const KEYS = {
  apiKey: `${APP_NAME}:api-key`,
  locale: `${APP_NAME}:locale`,
  location: `${APP_NAME}:location`,
  themePreference: `${APP_NAME}:theme-preference`,
  ttsVoice: `${APP_NAME}:tts-voice`,
  thinking: `${APP_NAME}:thinking`,
  search: `${APP_NAME}:search`,
  allowLanHttp: `${APP_NAME}:allow-lan-http`,
  chatProvider: `${APP_NAME}:chat-provider`,
  siderCollapsed: `${APP_NAME}:sider-collapsed`,
} as const

const read = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

const write = (key: string, value: string | null): boolean => {
  try {
    if (value === null) {
      localStorage.removeItem(key)
    } else {
      localStorage.setItem(key, value)
    }
    return true
  } catch {
    // 存储不可用时只在内存中生效
    return false
  }
}

/** 位置选择模式跟随浏览器语言，与应用内选择的界面语言无关。 */
export const isChineseBrowser = (): boolean =>
  (typeof navigator === 'undefined' ? 'zh' : navigator.language).toLowerCase().startsWith('zh')

const initialLocale = (): Locale => {
  const saved = read(KEYS.locale)
  if (saved === 'zh-CN' || saved === 'en-US') {
    return saved
  }
  return isChineseBrowser() ? 'zh-CN' : 'en-US'
}

/** 位置偏好按浏览器语言收敛：中文浏览器保留 CN 省市，其它浏览器只保留地区 */
const locationForBrowser = (location: UserLocation | null): UserLocation | null => {
  if (location === null) {
    return null
  }
  return isChineseBrowser()
    ? location.region === 'CN' && location.province
      ? location
      : null
    : { region: location.region }
}

const initialLocation = (): UserLocation | null => {
  try {
    return locationForBrowser(normalizeLocation(JSON.parse(read(KEYS.location) ?? 'null')))
  } catch {
    return null
  }
}

/** 未保存过时跟随系统 */
const initialThemePreference = (): ThemePreference => {
  const saved = read(KEYS.themePreference)
  return saved === 'light' || saved === 'dark' ? saved : 'system'
}

/** 未保存过时使用服务端默认音色 stella（海星） */
const initialTtsVoice = (): TtsVoice => (read(KEYS.ttsVoice) === 'tide' ? 'tide' : 'stella')

/** 将持久化或调用方给出的任意值收敛为完整设置；无法识别时回到默认内置直连。 */
export const normalizeChatProviderSettings = (value: unknown): ChatProviderSettings => {
  if (typeof value !== 'object' || value === null) {
    return { ...DEFAULT_CHAT_PROVIDER }
  }
  const raw = value as Record<string, unknown>
  return {
    mode: raw.mode === 'provider' ? 'provider' : 'legacy',
    experimental: raw.experimental === true,
    sourceId: typeof raw.sourceId === 'string' ? raw.sourceId.trim() : '',
    model: typeof raw.model === 'string' ? raw.model.trim() : '',
  }
}

const chatProviderFromStorage = (): ChatProviderSettings => {
  try {
    const saved = read(KEYS.chatProvider)
    return saved === null
      ? { ...DEFAULT_CHAT_PROVIDER }
      : normalizeChatProviderSettings(JSON.parse(saved))
  } catch {
    return { ...DEFAULT_CHAT_PROVIDER }
  }
}

/** 路由判定的唯一入口：仅显式开启实验开关、选择供应端点并填写非空模型时改道。 */
export const resolveChatProviderRoute = (
  settings: ChatProviderSettings
): ChatProviderRoute | null => {
  if (!settings.experimental || settings.mode !== 'provider') {
    return null
  }
  const sourceId = settings.sourceId.trim()
  const model = settings.model.trim()
  if (sourceId === '' || model === '') {
    return null
  }
  return { sourceId, model }
}

/** 主聊天是否已显式改道到供应端点：实验开关开启、模式为 provider 且端点与模型有效。 */
export const isChatProviderRouteActive = (settings: ChatProviderSettings): boolean =>
  resolveChatProviderRoute(settings) !== null

export const useSettings = create<Settings>(() => ({
  apiKey: read(KEYS.apiKey),
  locale: initialLocale(),
  location: initialLocation(),
  themePreference: initialThemePreference(),
  ttsVoice: initialTtsVoice(),
  thinking: read(KEYS.thinking) === 'true',
  search: read(KEYS.search) === 'true',
  allowLanHttp: read(KEYS.allowLanHttp) === 'true',
  chatProvider: chatProviderFromStorage(),
  siderCollapsed: read(KEYS.siderCollapsed) === 'true',
}))

export const setLocale = (locale: Locale): boolean => {
  const persisted = write(KEYS.locale, locale)
  useSettings.setState({ locale })
  return persisted
}

export const setLocation = (value: UserLocation | null): boolean => {
  const location = normalizeLocation(value)
  const persisted = write(KEYS.location, location ? JSON.stringify(location) : null)
  useSettings.setState({ location })
  return persisted
}

export const setThemePreference = (themePreference: ThemePreference): boolean => {
  const persisted = write(KEYS.themePreference, themePreference)
  useSettings.setState({ themePreference })
  return persisted
}

export const setTtsVoice = (ttsVoice: TtsVoice): boolean => {
  const persisted = write(KEYS.ttsVoice, ttsVoice)
  useSettings.setState({ ttsVoice })
  return persisted
}

export const setApiKey = (apiKey: string | null) => {
  write(KEYS.apiKey, apiKey)
  useSettings.setState({ apiKey })
}

export const setThinking = (thinking: boolean): boolean => {
  const persisted = write(KEYS.thinking, String(thinking))
  useSettings.setState({ thinking })
  return persisted
}

export const setSearch = (search: boolean): boolean => {
  const persisted = write(KEYS.search, String(search))
  useSettings.setState({ search })
  return persisted
}

export const setAllowLanHttp = (allowLanHttp: boolean): boolean => {
  const persisted = write(KEYS.allowLanHttp, String(allowLanHttp))
  useSettings.setState({ allowLanHttp })
  return persisted
}

/** 保存主聊天供应端点设置；存储失败时仍更新内存并返回 false，沿用现有写失败口径。 */
export const setChatProvider = (value: ChatProviderSettings): boolean => {
  const chatProvider = normalizeChatProviderSettings(value)
  const persisted = write(KEYS.chatProvider, JSON.stringify(chatProvider))
  useSettings.setState({ chatProvider })
  return persisted
}

/** 只切换实验开关：保留已选择的端点与模型，关闭时路由回到内置 DeepSeek 直连。 */
export const setChatProviderExperimental = (experimental: boolean): boolean =>
  setChatProvider({ ...useSettings.getState().chatProvider, experimental })

/**
 * 供应端点的 http 放行策略：只有供应端点校验取这一份，
 * net:fetch、assets:read 等其余通道仍按 url 工具的默认口径。
 */
export const sourceEndpointPolicy = (): HttpEndpointPolicy => ({
  allowLanHttp: useSettings.getState().allowLanHttp,
})

export const setSiderCollapsed = (siderCollapsed: boolean) => {
  write(KEYS.siderCollapsed, String(siderCollapsed))
  useSettings.setState({ siderCollapsed })
}

/**
 * 应用一份已校验的用户偏好；只覆盖白名单内的七项设置，不触碰 API Key、
 * 侧边栏状态、聊天、插件或供应端点配置。位置信息沿用加载时同一套浏览器语言规则。
 */
export const applyPreferences = (preferences: PreferencesSnapshot): boolean => {
  /* 先收集七项写入结果，任一项失败也不跳过其余项的写入与内存更新。 */
  const persisted = [
    setLocale(preferences.locale),
    setThemePreference(preferences.themePreference),
    setLocation(locationForBrowser(preferences.location)),
    setTtsVoice(preferences.ttsVoice),
    setThinking(preferences.thinking),
    setSearch(preferences.search),
    setAllowLanHttp(preferences.allowLanHttp),
  ]
  return persisted.every(Boolean)
}
