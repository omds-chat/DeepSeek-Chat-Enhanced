/**
 * 完整备份：聊天记录、用户偏好、宿主非密钥配置、已安装插件记录、插件数据与设置、人性化资产。
 * API Key 与供应端点凭据不读取、不写入；导入先校验整份归档，应用失败时按原快照回滚。
 */
import { APP_NAME } from '../brand.js'
import {
  clearAllPluginData,
  clearPluginSettings,
  readPluginSettingsOverrides,
  writePluginSettingEntry,
  type PluginSettingsStore,
} from '../components/dsc-core/index.js'
import {
  readPluginData,
  writePluginEntry,
  type PluginDataStore,
} from '../components/dsc-core/plugin-data.js'
import {
  readPluginRecords,
  readStoredRecord,
  writePluginRecords,
  type SaveResult,
  type StoredPluginRecord,
} from '../components/dsc-plugin-engine/db.js'
import { formatDate } from '../utils/format.js'
import { exportHistory, importHistory } from './chat/backup.js'
import { BackupError } from './chat/history/errors.js'
import { checkArchiveFormat } from './chat/history/importArchive.js'
import { ArchiveError, isZipFile, readArchive, readEntry } from './chat/history/zipReader.js'
import { writeArchive } from './chat/history/zipWriter.js'
import {
  collectPreferences,
  parsePreferencesFile,
  serializePreferences,
  type PreferencesParseError,
  type PreferencesSnapshot,
} from './preferences.js'
import {
  applyPreferences,
  normalizeChatProviderSettings,
  setChatProvider,
  useSettings,
  type ChatProviderSettings,
} from './settings.js'

export const FULL_BACKUP_FORMAT = 'dsc-full-backup'
export const FULL_BACKUP_VERSION = 1
export const FULL_BACKUP_PATHS = {
  manifest: 'manifest.json',
  chats: 'chats.zip',
  preferences: 'preferences.json',
  config: 'config.json',
  plugins: 'plugins.json',
  pluginData: 'plugin-data.json',
  pluginSettings: 'plugin-settings.json',
  humanizeAssets: 'humanize-assets.json',
} as const

export type FullBackupSectionKind = keyof typeof FULL_BACKUP_PATHS

export type FullBackupSummary = {
  pluginCount: number
  pluginDataCount: number
  pluginSettingsCount: number
  humanizeAssets: boolean
}

export type FullBackupManifest = {
  format: typeof FULL_BACKUP_FORMAT
  version: typeof FULL_BACKUP_VERSION
  createdAt: string
  includesSecrets: false
  summary: FullBackupSummary
}

/** 已校验的完整备份内容；humanizeAssets 为 null 表示备份里没有资产快照 */
export type FullBackupData = {
  preferences: PreferencesSnapshot
  chatProvider: ChatProviderSettings
  plugins: StoredPluginRecord[]
  pluginData: Record<string, PluginDataStore>
  pluginSettings: Record<string, PluginSettingsStore>
  humanizeAssets: unknown
}

export type FullBackupErrorCode =
  | 'invalid-archive'
  | 'invalid-format'
  | 'version-too-new'
  | 'unsupported-version'
  | 'invalid-content'
  | 'too-large'

export class FullBackupError extends Error {
  constructor(readonly code: FullBackupErrorCode) {
    super(`Full backup rejected (${code})`)
    this.name = 'FullBackupError'
  }
}

export class FullBackupApplyError extends Error {
  constructor(
    readonly rollbackFailed: boolean,
    readonly originalError?: unknown
  ) {
    super('Full backup apply failed')
    this.name = 'FullBackupApplyError'
  }
}

export function failFullBackup(code: FullBackupErrorCode): never {
  throw new FullBackupError(code)
}

/** 单条目与总量的解压后大小上限；测试可经 options.limits 收紧 */
export type FullBackupLimits = Record<FullBackupSectionKind | 'total', number>

export const FULL_BACKUP_LIMITS: FullBackupLimits = {
  manifest: 16 * 1024,
  chats: 512 * 1024 * 1024,
  preferences: 64 * 1024,
  config: 8 * 1024,
  plugins: 16 * 1024 * 1024,
  pluginData: 8 * 1024 * 1024,
  pluginSettings: 2 * 1024 * 1024,
  humanizeAssets: 2 * 1024 * 1024 + 64 * 1024,
  total: 600 * 1024 * 1024,
}

/** 与 dsc-core 的存储配额保持一致的单插件上限 */
export const FULL_BACKUP_PLUGIN_DATA_LIMIT = 64 * 1024
export const FULL_BACKUP_PLUGIN_SETTINGS_LIMIT = 16 * 1024
/** 与 dsc-humanize 的快照上限一致 */
export const FULL_BACKUP_HUMANIZE_LIMIT = 2 * 1024 * 1024

const CONFIG_FORMAT = 'dsc-host-config'
const CONFIG_VERSION = 1
const PLUGINS_FORMAT = 'dsc-plugin-records'
const PLUGIN_DATA_FORMAT = 'dsc-plugin-data'
const PLUGIN_SETTINGS_FORMAT = 'dsc-plugin-settings'
const HUMANIZE_FORMAT = 'dsc-humanize-assets'
const PLUGIN_ID_PATTERN = /^[a-z][a-z0-9-]{2,63}$/
const SETTING_KEY_PATTERN = /^[a-z][a-z0-9-]{0,63}$/
const CHAT_PROVIDER_KEYS = ['mode', 'experimental', 'sourceId', 'model'] as const
const MANIFEST_KEYS = ['format', 'version', 'createdAt', 'includesSecrets', 'summary'] as const
const SUMMARY_KEYS = [
  'pluginCount',
  'pluginDataCount',
  'pluginSettingsCount',
  'humanizeAssets',
] as const
const encoder = new TextEncoder()

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const hasOnlyKeys = (value: Record<string, unknown>, allowed: readonly string[]): boolean =>
  Object.keys(value).every((key) => allowed.includes(key))

const jsonBytes = (value: unknown): number | null => {
  try {
    const text = JSON.stringify(value)
    return text === undefined ? null : encoder.encode(text).byteLength
  } catch {
    return null
  }
}

const parseEnvelope = (
  value: unknown,
  format: string,
  allowed: readonly string[]
): Record<string, unknown> => {
  if (!isRecord(value) || value.format !== format) {
    return failFullBackup('invalid-content')
  }
  if (!hasOnlyKeys(value, allowed)) {
    return failFullBackup('invalid-content')
  }
  const version = value.version
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return failFullBackup('unsupported-version')
  }
  if (version > 1) {
    return failFullBackup('version-too-new')
  }
  if (version !== 1) {
    return failFullBackup('unsupported-version')
  }
  return value
}

const parseChatProvider = (value: unknown): ChatProviderSettings | null => {
  if (!isRecord(value) || !hasOnlyKeys(value, CHAT_PROVIDER_KEYS)) {
    return null
  }
  const { mode, experimental, sourceId, model } = value
  if (mode !== 'legacy' && mode !== 'provider') {
    return null
  }
  if (typeof experimental !== 'boolean') {
    return null
  }
  if (typeof sourceId !== 'string' || sourceId.length > 256) {
    return null
  }
  if (typeof model !== 'string' || model.length > 512) {
    return null
  }
  return { mode, experimental, sourceId: sourceId.trim(), model: model.trim() }
}

const parseHostConfig = (value: unknown): ChatProviderSettings => {
  const envelope = parseEnvelope(value, CONFIG_FORMAT, ['format', 'version', 'chatProvider'])
  const chatProvider = parseChatProvider(envelope.chatProvider)
  if (chatProvider === null) {
    failFullBackup('invalid-content')
  }
  return chatProvider
}

const parsePlugins = (value: unknown): StoredPluginRecord[] => {
  const envelope = parseEnvelope(value, PLUGINS_FORMAT, ['format', 'version', 'records'])
  if (!Array.isArray(envelope.records)) {
    failFullBackup('invalid-content')
  }
  const records: StoredPluginRecord[] = []
  const ids = new Set<string>()
  for (const item of envelope.records) {
    const record = readStoredRecord(item)
    if (record === null || ids.has(record.id)) {
      failFullBackup('invalid-content')
    }
    ids.add(record.id)
    records.push(record)
  }
  return records
}

const parsePluginData = (value: unknown): Record<string, PluginDataStore> => {
  const envelope = parseEnvelope(value, PLUGIN_DATA_FORMAT, ['format', 'version', 'data'])
  if (!isRecord(envelope.data)) {
    failFullBackup('invalid-content')
  }
  const data: Record<string, PluginDataStore> = {}
  for (const [pluginId, store] of Object.entries(envelope.data)) {
    if (!PLUGIN_ID_PATTERN.test(pluginId) || !isRecord(store)) {
      failFullBackup('invalid-content')
    }
    for (const [key, entry] of Object.entries(store)) {
      if (key.trim() === '' || key.length > 64 || jsonBytes(entry) === null) {
        failFullBackup('invalid-content')
      }
    }
    const bytes = jsonBytes(store)
    if (bytes === null || bytes > FULL_BACKUP_PLUGIN_DATA_LIMIT) {
      failFullBackup('invalid-content')
    }
    data[pluginId] = store as PluginDataStore
  }
  return data
}

const parsePluginSettings = (value: unknown): Record<string, PluginSettingsStore> => {
  const envelope = parseEnvelope(value, PLUGIN_SETTINGS_FORMAT, ['format', 'version', 'settings'])
  if (!isRecord(envelope.settings)) {
    failFullBackup('invalid-content')
  }
  const settings: Record<string, PluginSettingsStore> = {}
  for (const [pluginId, store] of Object.entries(envelope.settings)) {
    if (!PLUGIN_ID_PATTERN.test(pluginId) || !isRecord(store)) {
      failFullBackup('invalid-content')
    }
    for (const [key, entry] of Object.entries(store)) {
      if (!SETTING_KEY_PATTERN.test(key)) {
        failFullBackup('invalid-content')
      }
      const scalar =
        typeof entry === 'string' ||
        typeof entry === 'boolean' ||
        (typeof entry === 'number' && Number.isFinite(entry))
      if (!scalar) {
        failFullBackup('invalid-content')
      }
    }
    const bytes = jsonBytes(store)
    if (bytes === null || bytes > FULL_BACKUP_PLUGIN_SETTINGS_LIMIT) {
      failFullBackup('invalid-content')
    }
    settings[pluginId] = store as PluginSettingsStore
  }
  return settings
}

const parseHumanizeAssets = (value: unknown): unknown => {
  const envelope = parseEnvelope(value, HUMANIZE_FORMAT, ['format', 'version', 'snapshot'])
  const snapshot = envelope.snapshot
  if (snapshot === null) {
    return null
  }
  // 资产快照的具体结构由 dsc-humanize 自己校验；宿主只确认它是带版本号的 JSON 对象并限制体积。
  if (!isRecord(snapshot)) {
    failFullBackup('invalid-content')
  }
  const snapshotVersion = snapshot.snapshotVersion
  if (
    typeof snapshotVersion !== 'number' ||
    !Number.isInteger(snapshotVersion) ||
    snapshotVersion < 1
  ) {
    failFullBackup('invalid-content')
  }
  const bytes = jsonBytes(snapshot)
  if (bytes === null || bytes > FULL_BACKUP_HUMANIZE_LIMIT) {
    failFullBackup('invalid-content')
  }
  return snapshot
}

const parseManifest = (value: unknown): FullBackupManifest => {
  if (!isRecord(value) || value.format !== FULL_BACKUP_FORMAT) {
    return failFullBackup('invalid-format')
  }
  if (!hasOnlyKeys(value, MANIFEST_KEYS)) {
    failFullBackup('invalid-content')
  }
  const version = value.version
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    failFullBackup('unsupported-version')
  }
  if (version > FULL_BACKUP_VERSION) {
    failFullBackup('version-too-new')
  }
  if (version !== FULL_BACKUP_VERSION) {
    failFullBackup('unsupported-version')
  }
  const createdAt = value.createdAt
  if (typeof createdAt !== 'string' || Number.isNaN(Date.parse(createdAt))) {
    failFullBackup('invalid-content')
  }
  if (value.includesSecrets !== false) {
    failFullBackup('invalid-content')
  }
  const summary = value.summary
  if (!isRecord(summary) || !hasOnlyKeys(summary, SUMMARY_KEYS)) {
    failFullBackup('invalid-content')
  }
  const { pluginCount, pluginDataCount, pluginSettingsCount, humanizeAssets } = summary
  const countOk = (count: unknown): count is number =>
    typeof count === 'number' && Number.isInteger(count) && count >= 0
  if (
    !countOk(pluginCount) ||
    !countOk(pluginDataCount) ||
    !countOk(pluginSettingsCount) ||
    typeof humanizeAssets !== 'boolean'
  ) {
    failFullBackup('invalid-content')
  }
  return {
    format: FULL_BACKUP_FORMAT,
    version: FULL_BACKUP_VERSION,
    createdAt,
    includesSecrets: false,
    summary: { pluginCount, pluginDataCount, pluginSettingsCount, humanizeAssets },
  }
}

const summarize = (data: FullBackupData): FullBackupSummary => ({
  pluginCount: data.plugins.length,
  pluginDataCount: Object.keys(data.pluginData).length,
  pluginSettingsCount: Object.keys(data.pluginSettings).length,
  humanizeAssets: data.humanizeAssets !== null && data.humanizeAssets !== undefined,
})

const sameSummary = (left: FullBackupSummary, right: FullBackupSummary): boolean =>
  left.pluginCount === right.pluginCount &&
  left.pluginDataCount === right.pluginDataCount &&
  left.pluginSettingsCount === right.pluginSettingsCount &&
  left.humanizeAssets === right.humanizeAssets

const sortedMap = <T>(source: Record<string, T>): Record<string, T> => {
  const sorted: Record<string, T> = {}
  for (const key of Object.keys(source).sort()) {
    sorted[key] = source[key]
  }
  return sorted
}

const jsonBlob = (value: unknown): Blob =>
  new Blob([JSON.stringify(value)], { type: 'application/json' })

export type FullBackupArchiveInput = {
  data: FullBackupData
  chatsZip: Blob
  now?: Date
}

export const fullBackupFileName = (date: Date): string =>
  `${APP_NAME}_full_${formatDate(date) ?? 'backup'}.zip`

/** 由已收集的数据构造完整备份 ZIP；只写出白名单字段，额外传入的字段不会进包 */
export const buildFullBackupArchive = async (
  input: FullBackupArchiveInput
): Promise<Blob> => {
  const { data, chatsZip } = input
  const now = input.now ?? new Date()
  const humanizeAssets = data.humanizeAssets ?? null
  const plugins: StoredPluginRecord[] = []
  for (const item of data.plugins) {
    const record = readStoredRecord(item)
    if (record === null) {
      failFullBackup('invalid-content')
    }
    plugins.push(record)
  }
  const clean: FullBackupData = {
    preferences: collectPreferences(data.preferences),
    chatProvider: normalizeChatProviderSettings(data.chatProvider),
    plugins,
    pluginData: sortedMap(data.pluginData),
    pluginSettings: sortedMap(data.pluginSettings),
    humanizeAssets,
  }
  const manifest: FullBackupManifest = {
    format: FULL_BACKUP_FORMAT,
    version: FULL_BACKUP_VERSION,
    createdAt: now.toISOString(),
    includesSecrets: false,
    summary: summarize(clean),
  }
  const entries = [
    { name: FULL_BACKUP_PATHS.manifest, blob: jsonBlob(manifest) },
    { name: FULL_BACKUP_PATHS.chats, blob: chatsZip },
    {
      name: FULL_BACKUP_PATHS.preferences,
      blob: new Blob([serializePreferences(clean.preferences)], { type: 'application/json' }),
    },
    {
      name: FULL_BACKUP_PATHS.config,
      blob: jsonBlob({
        format: CONFIG_FORMAT,
        version: CONFIG_VERSION,
        chatProvider: clean.chatProvider,
      }),
    },
    {
      name: FULL_BACKUP_PATHS.plugins,
      blob: jsonBlob({ format: PLUGINS_FORMAT, version: 1, records: clean.plugins }),
    },
    {
      name: FULL_BACKUP_PATHS.pluginData,
      blob: jsonBlob({ format: PLUGIN_DATA_FORMAT, version: 1, data: clean.pluginData }),
    },
    {
      name: FULL_BACKUP_PATHS.pluginSettings,
      blob: jsonBlob({
        format: PLUGIN_SETTINGS_FORMAT,
        version: 1,
        settings: clean.pluginSettings,
      }),
    },
    {
      name: FULL_BACKUP_PATHS.humanizeAssets,
      blob: jsonBlob({ format: HUMANIZE_FORMAT, version: 1, snapshot: clean.humanizeAssets }),
    },
  ]
  return writeArchive(entries)
}

export type FullBackupInspectOptions = {
  onProgress?: (processed: number, total: number) => void
  limits?: Partial<FullBackupLimits>
}

export type ParsedFullBackup = {
  data: FullBackupData
  chats: File
  manifest: FullBackupManifest
}

const PATH_KIND = Object.fromEntries(
  Object.entries(FULL_BACKUP_PATHS).map(([kind, path]) => [path, kind])
) as Record<string, FullBackupSectionKind>
const FULL_BACKUP_ENTRY_COUNT = Object.keys(FULL_BACKUP_PATHS).length

const decodeUtf8 = (buffer: ArrayBuffer): string => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    return failFullBackup('invalid-content')
  }
}

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return failFullBackup('invalid-content')
  }
}

const preferenceErrorCode = (code: PreferencesParseError['code']): FullBackupErrorCode => {
  if (code === 'version-too-new') {
    return 'version-too-new'
  }
  if (code === 'unsupported-version') {
    return 'unsupported-version'
  }
  return 'invalid-content'
}

/** 流式读取并校验整份备份；仅解析，不写任何本地数据。通过后才返回可应用的内容。 */
export const inspectFullBackup = async (
  file: File,
  options: FullBackupInspectOptions = {}
): Promise<ParsedFullBackup> => {
  const limits: FullBackupLimits = { ...FULL_BACKUP_LIMITS, ...(options.limits ?? {}) }
  try {
    if (!(await isZipFile(file))) {
      failFullBackup('invalid-format')
    }
  } catch (error) {
    if (error instanceof FullBackupError) {
      throw error
    }
    failFullBackup('invalid-format')
  }
  let manifest: FullBackupManifest | null = null
  let chatsBlob: Blob | null = null
  let preferences: PreferencesSnapshot | null = null
  let chatProvider: ChatProviderSettings | null = null
  let plugins: StoredPluginRecord[] | null = null
  let pluginData: Record<string, PluginDataStore> | null = null
  let pluginSettings: Record<string, PluginSettingsStore> | null = null
  let humanizeAssets: unknown = null
  const seen = new Set<FullBackupSectionKind>()
  let count = 0
  let totalSize = 0
  try {
    for await (const entry of readArchive(file)) {
      count += 1
      if (count > FULL_BACKUP_ENTRY_COUNT) {
        failFullBackup('invalid-content')
      }
      const kind = PATH_KIND[entry.path]
      if (kind === undefined) {
        failFullBackup('invalid-content')
      }
      if (count === 1 && kind !== 'manifest') {
        failFullBackup('invalid-format')
      }
      if (kind !== 'manifest' && manifest === null) {
        failFullBackup('invalid-content')
      }
      if (seen.has(kind)) {
        failFullBackup('invalid-content')
      }
      seen.add(kind)
      if (entry.size > limits[kind]) {
        failFullBackup('too-large')
      }
      totalSize += entry.size
      if (totalSize > limits.total) {
        failFullBackup('too-large')
      }
      const blob = await readEntry(entry)
      if (kind === 'chats') {
        chatsBlob = blob
      } else {
        const text = decodeUtf8(await blob.arrayBuffer())
        if (kind === 'manifest') {
          manifest = parseManifest(parseJson(text))
        } else if (kind === 'preferences') {
          const result = parsePreferencesFile(text)
          if (!result.ok) {
            failFullBackup(preferenceErrorCode(result.error.code))
          }
          preferences = result.preferences
        } else if (kind === 'config') {
          chatProvider = parseHostConfig(parseJson(text))
        } else if (kind === 'plugins') {
          plugins = parsePlugins(parseJson(text))
        } else if (kind === 'pluginData') {
          pluginData = parsePluginData(parseJson(text))
        } else if (kind === 'pluginSettings') {
          pluginSettings = parsePluginSettings(parseJson(text))
        } else {
          humanizeAssets = parseHumanizeAssets(parseJson(text))
        }
      }
      options.onProgress?.(count, FULL_BACKUP_ENTRY_COUNT)
    }
  } catch (error) {
    if (error instanceof FullBackupError) {
      throw error
    }
    if (error instanceof ArchiveError) {
      failFullBackup('invalid-archive')
    }
    throw error
  }
  if (
    count !== FULL_BACKUP_ENTRY_COUNT ||
    seen.size !== FULL_BACKUP_ENTRY_COUNT ||
    manifest === null ||
    chatsBlob === null ||
    preferences === null ||
    chatProvider === null ||
    plugins === null ||
    pluginData === null ||
    pluginSettings === null ||
    !seen.has('humanizeAssets')
  ) {
    failFullBackup('invalid-content')
  }
  const chats = new File([chatsBlob], 'chats.zip', { type: 'application/zip' })
  try {
    await checkArchiveFormat(chats)
  } catch (error) {
    if (error instanceof BackupError || error instanceof ArchiveError) {
      failFullBackup('invalid-content')
    }
    throw error
  }
  const data: FullBackupData = {
    preferences,
    chatProvider,
    plugins,
    pluginData,
    pluginSettings,
    humanizeAssets,
  }
  if (!sameSummary(summarize(data), manifest.summary)) {
    failFullBackup('invalid-content')
  }
  return { data, chats, manifest }
}

export type FullBackupDeps = {
  exportChats: () => Promise<Blob>
  importChats: (file: File) => Promise<void>
  readPreferences: () => PreferencesSnapshot
  writePreferences: (preferences: PreferencesSnapshot) => boolean
  readChatProvider: () => ChatProviderSettings
  writeChatProvider: (chatProvider: ChatProviderSettings) => boolean
  readPlugins: () => Promise<StoredPluginRecord[]>
  writePlugins: (records: StoredPluginRecord[]) => Promise<SaveResult>
  readPluginData: () => Record<string, PluginDataStore>
  replacePluginData: (data: Record<string, PluginDataStore>) => void
  readPluginSettings: () => Record<string, PluginSettingsStore>
  replacePluginSettings: (settings: Record<string, PluginSettingsStore>) => void
  readHumanizeAssets: () => Promise<unknown>
  writeHumanizeAssets: (snapshot: unknown) => Promise<void>
}

/** 应用已校验的备份：先取全量旧快照，任一步失败都按相反顺序恢复 */
export const applyFullBackup = async (
  parsed: ParsedFullBackup,
  deps: FullBackupDeps = createBrowserFullBackupDeps()
): Promise<void> => {
  const previous = {
    chats: await deps.exportChats(),
    preferences: deps.readPreferences(),
    chatProvider: deps.readChatProvider(),
    plugins: await deps.readPlugins(),
    pluginData: deps.readPluginData(),
    pluginSettings: deps.readPluginSettings(),
    humanizeAssets: await deps.readHumanizeAssets(),
  }
  const applied = {
    chats: false,
    preferences: false,
    chatProvider: false,
    plugins: false,
    pluginData: false,
    pluginSettings: false,
    humanizeAssets: false,
  }
  let failure: unknown = null
  try {
    applied.chats = true
    await deps.importChats(parsed.chats)
    applied.preferences = true
    if (!deps.writePreferences(parsed.data.preferences)) {
      throw new Error('preferences write failed')
    }
    applied.chatProvider = true
    if (!deps.writeChatProvider(parsed.data.chatProvider)) {
      throw new Error('chat provider write failed')
    }
    applied.plugins = true
    const saved = await deps.writePlugins(parsed.data.plugins)
    if (!saved.ok) {
      throw new Error(saved.reason)
    }
    applied.pluginData = true
    deps.replacePluginData(parsed.data.pluginData)
    applied.pluginSettings = true
    deps.replacePluginSettings(parsed.data.pluginSettings)
    applied.humanizeAssets = true
    await deps.writeHumanizeAssets(parsed.data.humanizeAssets)
  } catch (error) {
    failure = error
  }
  if (failure === null) {
    return
  }
  let rollbackFailed = false
  const attempt = async (action: () => Promise<unknown> | unknown): Promise<void> => {
    try {
      await action()
    } catch {
      rollbackFailed = true
    }
  }
  if (applied.humanizeAssets) {
    await attempt(() => deps.writeHumanizeAssets(previous.humanizeAssets))
  }
  if (applied.pluginSettings) {
    await attempt(() => deps.replacePluginSettings(previous.pluginSettings))
  }
  if (applied.pluginData) {
    await attempt(() => deps.replacePluginData(previous.pluginData))
  }
  if (applied.plugins) {
    await attempt(async () => {
      const restored = await deps.writePlugins(previous.plugins)
      if (!restored.ok) {
        throw new Error(restored.reason)
      }
    })
  }
  if (applied.chatProvider) {
    await attempt(() => {
      if (!deps.writeChatProvider(previous.chatProvider)) {
        throw new Error('chat provider rollback failed')
      }
    })
  }
  if (applied.preferences) {
    await attempt(() => {
      if (!deps.writePreferences(previous.preferences)) {
        throw new Error('preferences rollback failed')
      }
    })
  }
  if (applied.chats) {
    await attempt(async () => {
      await deps.importChats(
        new File([previous.chats], 'chats-rollback.zip', { type: 'application/zip' })
      )
    })
  }
  throw new FullBackupApplyError(rollbackFailed, failure)
}

/** 先完整校验再应用；校验失败不会调用任何写入口 */
export const importFullBackup = async (
  file: File,
  deps: FullBackupDeps = createBrowserFullBackupDeps(),
  options: FullBackupInspectOptions = {}
): Promise<FullBackupManifest> => {
  const parsed = await inspectFullBackup(file, options)
  await applyFullBackup(parsed, deps)
  return parsed.manifest
}

const PLUGIN_DATA_PREFIX = `${APP_NAME}:plugin-data:`
const PLUGIN_SETTINGS_PREFIX = `${APP_NAME}:plugin-settings:`
const HUMANIZE_DB_NAME = 'dsc-humanize'
const HUMANIZE_STORE_NAME = 'snapshot'
const HUMANIZE_RECORD_KEY = 'active'

const browserStorageKeys = (): string[] => {
  if (typeof localStorage === 'undefined') {
    return []
  }
  const keys: string[] = []
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index)
      if (key !== null) {
        keys.push(key)
      }
    }
  } catch {
    return []
  }
  return keys
}

const readStoredPluginData = (): Record<string, PluginDataStore> => {
  const data: Record<string, PluginDataStore> = {}
  for (const key of browserStorageKeys()) {
    if (!key.startsWith(PLUGIN_DATA_PREFIX)) {
      continue
    }
    const pluginId = key.slice(PLUGIN_DATA_PREFIX.length)
    if (!PLUGIN_ID_PATTERN.test(pluginId)) {
      continue
    }
    const store = readPluginData(pluginId)
    if (Object.keys(store).length > 0) {
      data[pluginId] = store
    }
  }
  return sortedMap(data)
}

const replaceStoredPluginData = (data: Record<string, PluginDataStore>): void => {
  clearAllPluginData()
  for (const [pluginId, store] of Object.entries(data)) {
    for (const [key, value] of Object.entries(store)) {
      writePluginEntry(pluginId, key, value)
    }
  }
}

const readStoredPluginSettings = (): Record<string, PluginSettingsStore> => {
  const settings: Record<string, PluginSettingsStore> = {}
  for (const key of browserStorageKeys()) {
    if (!key.startsWith(PLUGIN_SETTINGS_PREFIX)) {
      continue
    }
    const pluginId = key.slice(PLUGIN_SETTINGS_PREFIX.length)
    if (!PLUGIN_ID_PATTERN.test(pluginId)) {
      continue
    }
    const store = readPluginSettingsOverrides(pluginId)
    if (Object.keys(store).length > 0) {
      settings[pluginId] = store
    }
  }
  return sortedMap(settings)
}

const replaceStoredPluginSettings = (settings: Record<string, PluginSettingsStore>): void => {
  for (const key of browserStorageKeys()) {
    if (!key.startsWith(PLUGIN_SETTINGS_PREFIX)) {
      continue
    }
    const pluginId = key.slice(PLUGIN_SETTINGS_PREFIX.length)
    if (PLUGIN_ID_PATTERN.test(pluginId)) {
      clearPluginSettings(pluginId)
    }
  }
  for (const [pluginId, store] of Object.entries(settings)) {
    for (const [key, value] of Object.entries(store)) {
      writePluginSettingEntry(pluginId, key, value)
    }
  }
}

const readHumanizeAssets = (): Promise<unknown> =>
  new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null)
      return
    }
    let request: IDBOpenDBRequest
    try {
      request = indexedDB.open(HUMANIZE_DB_NAME)
    } catch (error) {
      reject(error)
      return
    }
    let creating = false
    request.onupgradeneeded = () => {
      creating = true
      try {
        request.transaction?.abort()
      } catch {
        // 只读导出不为缺失的插件库建库，忽略中止失败
      }
    }
    request.onerror = () => {
      if (creating) {
        resolve(null)
        return
      }
      reject(request.error ?? new Error('Failed to open humanize snapshot storage'))
    }
    request.onblocked = () => reject(new Error('Humanize snapshot storage is blocked'))
    request.onsuccess = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(HUMANIZE_STORE_NAME)) {
        db.close()
        resolve(null)
        return
      }
      try {
        const tx = db.transaction(HUMANIZE_STORE_NAME, 'readonly')
        const get = tx.objectStore(HUMANIZE_STORE_NAME).get(HUMANIZE_RECORD_KEY)
        get.onsuccess = () => {
          const value: unknown = get.result
          db.close()
          resolve(value === undefined ? null : value)
        }
        get.onerror = () => {
          db.close()
          reject(get.error ?? new Error('Failed to read humanize assets'))
        }
      } catch (error) {
        db.close()
        reject(error)
      }
    }
  })

const writeHumanizeAssets = (snapshot: unknown): Promise<void> =>
  new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available'))
      return
    }
    let request: IDBOpenDBRequest
    try {
      request = indexedDB.open(HUMANIZE_DB_NAME)
    } catch (error) {
      reject(error)
      return
    }
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(HUMANIZE_STORE_NAME)) {
        db.createObjectStore(HUMANIZE_STORE_NAME)
      }
    }
    request.onerror = () =>
      reject(request.error ?? new Error('Failed to open humanize snapshot storage'))
    request.onblocked = () => reject(new Error('Humanize snapshot storage is blocked'))
    request.onsuccess = () => {
      const db = request.result
      try {
        const tx = db.transaction(HUMANIZE_STORE_NAME, 'readwrite')
        const store = tx.objectStore(HUMANIZE_STORE_NAME)
        if (snapshot === null || snapshot === undefined) {
          store.delete(HUMANIZE_RECORD_KEY)
        } else {
          store.put(snapshot, HUMANIZE_RECORD_KEY)
        }
        tx.oncomplete = () => {
          db.close()
          resolve()
        }
        tx.onerror = () => {
          db.close()
          reject(tx.error ?? new Error('Failed to write humanize assets'))
        }
        tx.onabort = () => {
          db.close()
          reject(tx.error ?? new Error('Failed to write humanize assets'))
        }
      } catch (error) {
        db.close()
        reject(error)
      }
    }
  })

export const createBrowserFullBackupDeps = (): FullBackupDeps => ({
  exportChats: async () => (await exportHistory()).blob,
  importChats: async (file) => {
    await importHistory(file)
  },
  readPreferences: () => collectPreferences(useSettings.getState()),
  writePreferences: (preferences) => applyPreferences(preferences),
  readChatProvider: () => normalizeChatProviderSettings(useSettings.getState().chatProvider),
  writeChatProvider: (chatProvider) => setChatProvider(chatProvider),
  readPlugins: async () => (await readPluginRecords()).records,
  writePlugins: (records) => writePluginRecords(records),
  readPluginData: readStoredPluginData,
  replacePluginData: replaceStoredPluginData,
  readPluginSettings: readStoredPluginSettings,
  replacePluginSettings: replaceStoredPluginSettings,
  readHumanizeAssets,
  writeHumanizeAssets,
})

/** 收集当前浏览器的完整备份并打包；API Key 与供应端点凭证库不在读取范围 */
export const exportFullBackup = async (): Promise<{ name: string; blob: Blob }> => {
  const deps = createBrowserFullBackupDeps()
  const [chatsZip, plugins, humanizeAssets] = await Promise.all([
    deps.exportChats(),
    deps.readPlugins(),
    deps.readHumanizeAssets(),
  ])
  const data: FullBackupData = {
    preferences: deps.readPreferences(),
    chatProvider: deps.readChatProvider(),
    plugins,
    pluginData: deps.readPluginData(),
    pluginSettings: deps.readPluginSettings(),
    humanizeAssets,
  }
  const now = new Date()
  const blob = await buildFullBackupArchive({ data, chatsZip, now })
  return { name: fullBackupFileName(now), blob }
}
