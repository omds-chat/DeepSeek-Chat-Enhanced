import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { APP_NAME } from '../../brand.js'
import type { ManifestRevisions } from '../../services/integrity/manifest.js'
import { readPendingConflict } from './pendingConflicts.js'
import { readManifest } from './registry.js'
import { clearLegacyInstalled, readLegacyInstalled, type LegacyPlugin } from './storage.js'
import type {
  PendingConflict,
  PluginManifest,
  PluginSourceType,
  SourceTrustFailure,
  SourceTrustState,
} from './types.js'

/** 独立数据库名，避免与聊天历史库冲突 */
const DB_NAME = `${APP_NAME}-plugins`
/** 版本 2 增加待决定冲突组的存储；升级只为建库，不改动已有的安装记录 */
const DB_VERSION = 2
const STORE = 'plugins'
/** 待决定冲突组的存储名；放在引擎自己的库，不混进插件存储 */
const CONFLICT_STORE = 'conflict-groups'

/** 合法的来源类型 */
const SOURCE_TYPES: readonly string[] = ['inner', 'awesome', 'outer', 'local']

/**
 * 一条安装记录。
 * source_url 只对在线分发的插件存在，只在检查更新时使用；eec 与 sig 是合集对 plugin.js 的证书与 CMS 签名，
 * author_pub 与 author_sig 是作者公钥与作者裸签名，缺省表示这条记录没有对应的签名材料。
 */
export type StoredPluginRecord = {
  id: string
  manifest: PluginManifest
  source_type: PluginSourceType
  source_url?: string
  /** 该版本目录的地址,形如 <base>/plugins/<作者>/<插件>/<版本>/ */
  data_base?: string
  /** 插件目录的地址,形如 <base>/plugins/<作者>/<插件>/ */
  plugin_base?: string
  /** 合集根目录数据是否已按 L1 清单校验通过；旧记录没有该字段 */
  catalog_verified?: boolean
  /** 该版本 meta.json 是否已按 L3 清单校验通过；旧记录没有该字段 */
  meta_verified?: boolean
  /** 各层清单 revision；旧记录没有该字段 */
  manifest_revisions?: ManifestRevisions
  /** 合集 EEC 证书 PEM */
  eec?: string
  /** 证书链是否已在本地用内置根证书校验通过；旧记录没有该字段，按未锚定处理 */
  eec_anchored?: boolean
  /** 来源信任判定；旧记录没有该字段 */
  source_trust?: SourceTrustState
  /** 信任失败原因；旧记录没有该字段 */
  trust_failure?: SourceTrustFailure
  /** plugin.js.sig 的 base64 */
  sig?: string
  /** 作者公钥 PEM */
  author_pub?: string
  /** 作者签名的 base64 */
  author_sig?: string
  /**
   * 插件代码文本。在线插件在安装时下载并保存,本地插件取离线包内的 plugin.js；
   * 启动恢复只用它重建 Blob 模块,不再为启动发起网络请求。
   */
  code?: string
  enabled: boolean
  installed_at: number
  /** 启动校验失败后置为 false；缺省视为可信 */
  trusted?: boolean
}

interface PluginDB extends DBSchema {
  plugins: { key: string; value: StoredPluginRecord }
  'conflict-groups': { key: string; value: PendingConflict }
}

/** 落盘结果；失败不抛错，由调用方记日志 */
export type SaveResult = { ok: true } | { ok: false; reason: string }

/** 读取结果；problem 描述读取与迁移过程中丢弃或降级的内容 */
export type LoadRecordsResult = { records: StoredPluginRecord[]; problem: string | null }

const describe = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const readSourceType = (value: unknown): PluginSourceType | null =>
  typeof value === 'string' && SOURCE_TYPES.includes(value) ? (value as PluginSourceType) : null

/** 合法的来源信任判定 */
const TRUST_STATES: readonly string[] = ['trusted', 'endorsed', 'untrusted', 'unverified']
/** 合法的信任失败原因 */
const TRUST_FAILURES: readonly string[] = ['missing', 'chain', 'revoked']

const readTrustState = (value: unknown): SourceTrustState | undefined =>
  typeof value === 'string' && TRUST_STATES.includes(value) ? (value as SourceTrustState) : undefined

const readTrustFailure = (value: unknown): SourceTrustFailure | undefined =>
  typeof value === 'string' && TRUST_FAILURES.includes(value)
    ? (value as SourceTrustFailure)
    : undefined

const readOptionalText = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

/** 各层 revision 的合法键 */
const REVISION_LAYERS = ['l1', 'l2', 'l3'] as const

/** 读取各层 revision；非法值丢弃，一项都读不出时返回 undefined */
const readRevisions = (value: unknown): ManifestRevisions | undefined => {
  if (!isRecord(value)) {
    return undefined
  }
  const revisions: ManifestRevisions = {}
  for (const layer of REVISION_LAYERS) {
    const item = value[layer]
    if (typeof item === 'number' && Number.isInteger(item) && item > 0) {
      revisions[layer] = item
    }
  }
  return revisions
}

/** 收敛一条存储记录；字段不合法时返回 null，由调用方丢弃该条 */
export const readStoredRecord = (value: unknown): StoredPluginRecord | null => {
  if (!isRecord(value)) {
    return null
  }
  const manifest = readManifest(value.manifest)
  const sourceType = readSourceType(value.source_type)
  if (!manifest || !sourceType) {
    return null
  }
  if (typeof value.id !== 'string' || value.id !== manifest.id) {
    return null
  }
  const record: StoredPluginRecord = {
    id: value.id,
    manifest,
    source_type: sourceType,
    enabled: value.enabled === true,
    installed_at: typeof value.installed_at === 'number' ? value.installed_at : 0,
  }
  const sourceUrl = readOptionalText(value.source_url)
  if (sourceUrl) {
    record.source_url = sourceUrl
  }
  const dataBase = readOptionalText(value.data_base)
  if (dataBase) {
    record.data_base = dataBase
  }
  const pluginBase = readOptionalText(value.plugin_base)
  if (pluginBase) {
    record.plugin_base = pluginBase
  }
  if (value.catalog_verified === true) {
    record.catalog_verified = true
  }
  if (value.meta_verified === true) {
    record.meta_verified = true
  }
  const revisions = readRevisions(value.manifest_revisions)
  if (revisions !== undefined) {
    record.manifest_revisions = revisions
  }
  const eec = readOptionalText(value.eec)
  if (eec) {
    record.eec = eec
  }
  if (value.eec_anchored === true) {
    record.eec_anchored = true
  }
  const sourceTrust = readTrustState(value.source_trust)
  if (sourceTrust) {
    record.source_trust = sourceTrust
  }
  const trustFailure = readTrustFailure(value.trust_failure)
  if (trustFailure) {
    record.trust_failure = trustFailure
  }
  const sig = readOptionalText(value.sig)
  if (sig) {
    record.sig = sig
  }
  const authorPub = readOptionalText(value.author_pub)
  if (authorPub) {
    record.author_pub = authorPub
  }
  const authorSig = readOptionalText(value.author_sig)
  if (authorSig) {
    record.author_sig = authorSig
  }
  const code = readOptionalText(value.code)
  if (code) {
    record.code = code
  }
  if (value.trusted === false) {
    record.trusted = false
  }
  return record
}

/**
 * 是否为旧版本安装的在线目录记录：目录来源(inner、awesome)没有任何一项校验字段。
 * 旧版本经目录安装时不写目录清单与信任清单的落盘字段，拿不到证书与签名材料，
 * 界面据此提示重新安装，重新安装后这些字段才会齐备。
 * outer 由地址直接安装，本来就没有目录校验字段；local 由用户上传，没有来源判定。
 * 两者都不按校验字段缺失判为旧版，避免给当前版本的新记录补上误导提示。
 */
export const isLegacyInstallRecord = (entry: StoredPluginRecord): boolean =>
  (entry.source_type === 'inner' || entry.source_type === 'awesome') &&
  entry.catalog_verified === undefined &&
  entry.meta_verified === undefined &&
  entry.manifest_revisions === undefined &&
  entry.source_trust === undefined

/** IndexedDB 不可用时的内存镜像；只在本次页面生命周期内有效 */
const memory = new Map<string, StoredPluginRecord>()

/** 是否已降级到内存存储 */
let degraded = false

let dbPromise: Promise<IDBPDatabase<PluginDB> | null> | null = null

/** 打开插件库；不可用时返回 null，由调用方走内存存储 */
const openPluginDB = (): Promise<IDBPDatabase<PluginDB> | null> => {
  if (dbPromise) {
    return dbPromise
  }
  dbPromise = (async (): Promise<IDBPDatabase<PluginDB> | null> => {
    if (typeof indexedDB === 'undefined') {
      return null
    }
    try {
      return await openDB<PluginDB>(DB_NAME, DB_VERSION, {
        upgrade(db) {
          if (!db.objectStoreNames.contains(STORE)) {
            db.createObjectStore(STORE, { keyPath: 'id' })
          }
          if (!db.objectStoreNames.contains(CONFLICT_STORE)) {
            db.createObjectStore(CONFLICT_STORE, { keyPath: 'id' })
          }
        },
      })
    } catch {
      return null
    }
  })().then((db) => {
    if (db === null) {
      degraded = true
      // 打开失败后允许后续调用重试，避免一直复用被拒绝的 Promise
      dbPromise = null
    }
    return db
  })
  return dbPromise
}

/** 插件存储是否已降级为内存存储 */
export const isPluginStorageDegraded = (): boolean => degraded

/** 读取全部安装记录；单条损坏只丢弃该条，IndexedDB 不可用时读内存镜像 */
export const readPluginRecords = async (): Promise<LoadRecordsResult> => {
  const db = await openPluginDB()
  if (!db) {
    return {
      records: [...memory.values()],
      problem: 'IndexedDB is not available; plugin records live in memory only',
    }
  }
  try {
    const rows = await db.getAll(STORE)
    const records: StoredPluginRecord[] = []
    let dropped = 0
    for (const row of rows) {
      const record = readStoredRecord(row)
      if (record) {
        records.push(record)
      } else {
        dropped += 1
      }
    }
    return { records, problem: dropped > 0 ? `${dropped} stored plugin records were dropped` : null }
  } catch (error) {
    degraded = true
    return { records: [...memory.values()], problem: `plugin store read failed: ${describe(error)}` }
  }
}

/** 整体覆盖安装记录；写入失败时同步镜像到内存，保证本次会话仍可读写 */
export const writePluginRecords = async (
  records: readonly StoredPluginRecord[]
): Promise<SaveResult> => {
  const mirror = () => {
    memory.clear()
    for (const record of records) {
      memory.set(record.id, record)
    }
  }
  const db = await openPluginDB()
  if (!db) {
    mirror()
    return { ok: true }
  }
  try {
    const tx = db.transaction(STORE, 'readwrite')
    // 先清空再写入，避免已卸载的记录残留
    const cleared = tx.store.clear()
    const writes = records.map((record) => tx.store.put(record))
    await Promise.all([cleared, ...writes, tx.done])
    return { ok: true }
  } catch (error) {
    degraded = true
    mirror()
    return { ok: false, reason: describe(error) }
  }
}

/** 待决定记录的读取结果；problem 描述读取与清理过程中丢弃的内容 */
export type LoadConflictsResult = { groups: PendingConflict[]; problem: string | null }

/** IndexedDB 不可用时待决定记录的镜像；只在本次页面生命周期内有效 */
const conflictMemory = new Map<string, PendingConflict>()

/**
 * 读取全部待决定记录。
 * 单条损坏只丢弃该条；同一组插件因旧 id 散成两条时保留检测时间较新的一条。
 * IndexedDB 不可用时读内存镜像，与安装记录的降级口径一致。
 */
export const readPendingConflicts = async (): Promise<LoadConflictsResult> => {
  const db = await openPluginDB()
  if (!db) {
    return {
      groups: [...conflictMemory.values()],
      problem: 'IndexedDB is not available; pending conflicts live in memory only',
    }
  }
  try {
    const rows = await db.getAll(CONFLICT_STORE)
    const byId = new Map<string, PendingConflict>()
    let dropped = 0
    for (const row of rows) {
      const group = readPendingConflict(row)
      if (!group) {
        dropped += 1
        continue
      }
      const previous = byId.get(group.id)
      if (previous && previous.at > group.at) {
        continue
      }
      byId.set(group.id, group)
    }
    return {
      groups: [...byId.values()],
      problem: dropped > 0 ? `${dropped} stored pending conflicts were dropped` : null,
    }
  } catch (error) {
    degraded = true
    return {
      groups: [...conflictMemory.values()],
      problem: `pending conflict read failed: ${describe(error)}`,
    }
  }
}

/** 整体覆盖待决定记录；写入失败时同步镜像到内存，保证本次会话仍可读写 */
export const writePendingConflicts = async (
  groups: readonly PendingConflict[]
): Promise<SaveResult> => {
  const mirror = () => {
    conflictMemory.clear()
    for (const group of groups) {
      conflictMemory.set(group.id, group)
    }
  }
  const db = await openPluginDB()
  if (!db) {
    mirror()
    return { ok: true }
  }
  try {
    const tx = db.transaction(CONFLICT_STORE, 'readwrite')
    // 先清空再写入，避免已处理的记录残留
    const cleared = tx.store.clear()
    const writes = groups.map((group) => tx.store.put(group))
    await Promise.all([cleared, ...writes, tx.done])
    return { ok: true }
  } catch (error) {
    degraded = true
    mirror()
    return { ok: false, reason: describe(error) }
  }
}

/**
 * 旧版记录转成新结构：内置来源记为 inner，url 来源记为 outer 并保留地址，
 * 迁移时拿不到证书与签名，eec、sig 与作者材料全部留空。
 */
export const convertLegacyPlugin = (entry: LegacyPlugin): StoredPluginRecord | null => {
  if (entry.source.kind === 'builtin') {
    return {
      id: entry.manifest.id,
      manifest: entry.manifest,
      source_type: 'inner',
      enabled: entry.enabled,
      installed_at: Date.now(),
    }
  }
  if (entry.source.kind === 'url' && entry.source.url !== '') {
    return {
      id: entry.manifest.id,
      manifest: entry.manifest,
      source_type: 'outer',
      source_url: entry.source.url,
      enabled: entry.enabled,
      installed_at: Date.now(),
    }
  }
  return null
}

let migrationDone = false

/** 把旧版 localStorage 记录迁移进 IndexedDB；只执行一次，失败不阻断启动 */
export const migrateLegacyPlugins = async (): Promise<string | null> => {
  if (migrationDone) {
    return null
  }
  migrationDone = true
  const legacy = readLegacyInstalled()
  if (!legacy.present) {
    return legacy.problem
  }
  const current = await readPluginRecords()
  const byId = new Map(current.records.map((record) => [record.id, record]))
  for (const entry of legacy.entries) {
    const converted = convertLegacyPlugin(entry)
    if (converted && !byId.has(converted.id)) {
      byId.set(converted.id, converted)
    }
  }
  const saved = await writePluginRecords([...byId.values()])
  if (!saved.ok) {
    // 写入失败时保留旧键，下次启动重试
    return `legacy plugin migration failed: ${saved.reason}`
  }
  const cleared = clearLegacyInstalled()
  const problems = [legacy.problem, cleared ? null : 'legacy plugin key was not cleared']
  const text = problems.filter((item): item is string => item !== null).join('; ')
  return text === '' ? null : text
}

/** 读取安装记录；先做一次旧版迁移，再返回全部记录 */
export const loadPluginRecords = async (): Promise<LoadRecordsResult> => {
  const migration = await migrateLegacyPlugins()
  const loaded = await readPluginRecords()
  const problems = [migration, loaded.problem].filter(
    (item): item is string => item !== null && item !== ''
  )
  return { records: loaded.records, problem: problems.length > 0 ? problems.join('; ') : null }
}
