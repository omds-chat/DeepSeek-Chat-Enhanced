import type { TranslationKey, TranslationParams } from '../../i18n/index.js'
import { showToast } from '../base/toastState.js'
import { loadSession } from '../../services/chat/db.js'
import { renameSession, useChatStore } from '../../services/chat/store.js'
import type { Message, ReplyBlock, Session, SessionSummary, TextPart } from '../../services/chat/types.js'
import { useSettings, type Locale } from '../../services/settings.js'
import { isCredential, recordBypass, type CoreCredential } from './guard.js'
import { readAssetBytes, readAssetText } from './assets.js'
import { fetchText, postJson } from './net.js'
import {
  clearPluginData,
  readPluginEntry,
  removePluginEntry,
  writePluginEntry,
} from './plugin-data.js'
import { registerRequestPatchSource } from './request-patch.js'
import { registerCoreService, requireCoreService } from './registry.js'
import { executeSource } from './sources.js'
import { isSessionGenerating, toCoreSessionSummary } from './sessionSummary.js'
import {
  CORE_VERSION,
  type CoreApi,
  type CoreAttachmentView,
  type CoreEvent,
  type CoreGenerationChange,
  type CoreMessageView,
  type CoreSessionSummary,
  type CoreSessionView,
  type CoreStorageCall,
} from './types.js'

/** 会话标题上限 */
const MAX_TITLE_LENGTH = 120

const toSummary = (session: SessionSummary): CoreSessionSummary =>
  toCoreSessionSummary(
    session,
    isSessionGenerating(session.id, useChatStore.getState().streaming)
  )

const toAttachmentView = (file: { name: string; size: number; isImage: boolean }): CoreAttachmentView => ({
  name: file.name,
  size: file.size,
  isImage: file.isImage,
})

const isTextPart = (block: ReplyBlock): block is TextPart => block.type === 'text'

const toMessageView = (message: Message): CoreMessageView => ({
  id: message.id,
  role: message.role,
  createdAt: message.createdAt,
  text:
    message.role === 'user'
      ? message.content
      : message.blocks
          .filter(isTextPart)
          .map((block) => block.text)
          .join('\n'),
  attachments: message.role === 'user' ? message.files.map(toAttachmentView) : [],
})

const toSessionView = (session: Session): CoreSessionView => ({
  ...toSummary(session),
  messages: session.messages.map(toMessageView),
})

const listSessions = async (): Promise<CoreSessionSummary[]> =>
  useChatStore.getState().sessions.map(toSummary)

const readSession = async (id: string): Promise<CoreSessionView | null> => {
  const cached = useChatStore.getState().sessionCache
  const session = Object.hasOwn(cached, id) ? cached[id] : await loadSession(id)
  return session ? toSessionView(session) : null
}

const renameSessionTitle = (id: string, title: string): boolean => {
  const trimmed = title.trim().slice(0, MAX_TITLE_LENGTH)
  const exists = useChatStore.getState().sessions.some((session) => session.id === id)
  if (trimmed === '' || !exists) {
    return false
  }
  renameSession(id, trimmed)
  return true
}

const currentLocale = (): Locale => useSettings.getState().locale

const notify = (key: TranslationKey, params?: TranslationParams) => {
  showToast({ key, params })
}

/** 插件数据的三条操作共用一个服务入口，配额与序列化校验都在 plugin-data 内完成 */
const pluginDataService = (call: CoreStorageCall): unknown => {
  if (call.op === 'read') {
    return readPluginEntry(call.pluginId, call.key)
  }
  if (call.op === 'write') {
    writePluginEntry(call.pluginId, call.key, call.value)
    return null
  }
  removePluginEntry(call.pluginId, call.key)
  return null
}

const activeGenerating = (state: ReturnType<typeof useChatStore.getState>): boolean =>
  state.activeId !== null && isSessionGenerating(state.activeId, state.streaming)

/** 比较前后 streaming 表, 把新增/移除的会话还原为生成开始/结束变化 */
const generationChanges = (
  state: ReturnType<typeof useChatStore.getState>,
  previous: ReturnType<typeof useChatStore.getState>
): CoreGenerationChange[] => {
  const changes: CoreGenerationChange[] = []
  for (const sessionId of Object.keys(state.streaming)) {
    if (!Object.hasOwn(previous.streaming, sessionId)) {
      changes.push({ sessionId, generating: true })
    }
  }
  for (const sessionId of Object.keys(previous.streaming)) {
    if (!Object.hasOwn(state.streaming, sessionId)) {
      changes.push({ sessionId, generating: false })
    }
  }
  return changes
}

const subscribe = (listener: (event: CoreEvent) => void): (() => void) =>
  useChatStore.subscribe((state, previous) => {
    const sessionsChanged =
      state.activeId !== previous.activeId || state.sessions !== previous.sessions
    const streamingChanged = state.streaming !== previous.streaming
    if (!sessionsChanged && !streamingChanged) {
      return
    }
    const base = {
      type: 'session:changed' as const,
      activeId: state.activeId,
      generating: activeGenerating(state),
    }
    if (sessionsChanged) {
      listener(base)
    }
    if (streamingChanged) {
      for (const generation of generationChanges(state, previous)) {
        listener({ ...base, generation })
      }
    }
  })

let opened = false

/** 打开核心门面；只有持凭证的引擎可以调用 */
export const openCore = (credential: CoreCredential): CoreApi => {
  if (!isCredential(credential)) {
    recordBypass('openCore', 'credential')
    throw new Error('dsc-core: openCore requires an engine credential')
  }
  if (!opened) {
    registerCoreService('sessions:list', listSessions)
    registerCoreService('sessions:read', readSession)
    registerCoreService('sessions:rename', renameSessionTitle)
    registerCoreService('events:session', subscribe)
    registerCoreService('notify', notify)
    registerCoreService('settings:locale', currentLocale)
    registerCoreService('net:fetch', fetchText)
    registerCoreService('net:fetch-post', postJson)
    registerCoreService('assets:read', { text: readAssetText, bytes: readAssetBytes })
    registerCoreService('plugins:storage', pluginDataService)
    registerCoreService('plugins:data-clear', clearPluginData)
    registerCoreService('chat:request-source', registerRequestPatchSource)
    registerCoreService('source:run', executeSource)
    opened = true
  }
  return {
    version: CORE_VERSION,
    listSessions: (call) => requireCoreService(call, 'sessions:list')(),
    readSession: (call, id) => requireCoreService(call, 'sessions:read')(id),
    renameSession: (call, id, title) => requireCoreService(call, 'sessions:rename')(id, title),
    currentLocale: (call) => requireCoreService(call, 'settings:locale')(),
    notify: (call, key, params) => requireCoreService(call, 'notify')(key, params),
    subscribe: (call, listener) => requireCoreService(call, 'events:session')(listener),
    fetchText: (call, url, signal) => requireCoreService(call, 'net:fetch')(url, signal),
    postJson: (call, url, body, signal) =>
      requireCoreService(call, 'net:fetch-post')(url, body, signal),
    readAssetText: (call, url, signal) =>
      requireCoreService(call, 'assets:read').text(url, signal),
    readAssetBytes: (call, url, signal) =>
      requireCoreService(call, 'assets:read').bytes(url, signal),
    readPluginEntry: (call, pluginId, key) =>
      requireCoreService(call, 'plugins:storage')({
        op: 'read',
        pluginId,
        key,
      }) as { value: unknown } | null,
    writePluginEntry: (call, pluginId, key, value) => {
      requireCoreService(call, 'plugins:storage')({ op: 'write', pluginId, key, value })
    },
    removePluginEntry: (call, pluginId, key) => {
      requireCoreService(call, 'plugins:storage')({ op: 'remove', pluginId, key })
    },
    clearPluginData: (call, pluginId) =>
      requireCoreService(call, 'plugins:data-clear')(pluginId),
    setRequestPatchSource: (call, source) =>
      requireCoreService(call, 'chat:request-source')(source),
    executeSource: (call, request) => requireCoreService(call, 'source:run')(request),
  }
}

export { CORE_CAPABILITIES, CORE_VERSION } from './types.js'
export { isSessionGenerating, toCoreSessionSummary } from './sessionSummary.js'
export type {
  CoreApi,
  CoreAssetBytesResult,
  CoreAssetTextResult,
  CoreAttachmentView,
  CoreCapabilityId,
  CoreEvent,
  CoreGenerationChange,
  CoreFetchResult,
  CoreMessageView,
  CoreRequestPatch,
  CoreRequestPatchSource,
  CoreRequestPreview,
  CoreSessionSummary,
  CoreSessionView,
  CoreStorageCall,
} from './types.js'
/** 请求补丁的宿主侧入口：发送路径直接调用，不经凭证门面 */
export {
  applyRequestPatch,
  collectRequestPatch,
  patchRequestForSend,
  readRequestPreview,
  registerRequestPatchSource,
} from './request-patch.js'
export { PluginFetchError } from './net.js'
export type { FetchRejectReason, FetchTextResult } from './net.js'
export { PluginAssetError } from './assets.js'
export type { AssetBytesResult, AssetRejectReason, AssetTextResult } from './assets.js'
export { PluginDataError } from './plugin-data.js'
export type {
  PluginDataRejectReason,
  PluginDataStore,
  PluginDataUsage,
} from './plugin-data.js'
/** 插件数据的宿主侧入口：只给引擎与设置界面的数据管理使用，不经过凭证门面 */
export { clearAllPluginData, clearPluginData, hasPluginData, listPluginData } from './plugin-data.js'
/** 插件设置覆盖值的宿主侧入口：只给引擎使用，插件侧只有 context.settings.values() 的只读面 */
export {
  clearPluginSettings,
  PluginSettingsError,
  readPluginSettingsOverrides,
  removePluginSettingEntry,
  writePluginSettingEntry,
  type PluginSettingsRejectReason,
  type PluginSettingsStore,
} from './plugin-settings.js'
export {
  createCredential,
  issueTicket,
  isCredential,
  readBypassEvents,
  setAlertSink,
} from './guard.js'
export type { BypassEvent, CoreCall, CoreCredential, CoreTicket } from './guard.js'
/** 来源能力标识与来源描述：引擎注册表与插件声明共用这一份 */
export {
  checkSourceDescriptor,
  IMPLEMENTED_SOURCE_CAPABILITIES,
  isSourceCapabilityId,
  isSourceFormat,
  isSourceId,
  normalizeSourceBaseUrl,
  normalizeSourceDescriptor,
  SOURCE_CAPABILITIES,
  SOURCE_CAPABILITY_IDS,
  SOURCE_FORMATS,
  sourceEndpoint,
} from './source-catalog.js'
export type {
  CoreSourceDescriptor,
  SourceCapabilityId,
  SourceEndpointCapability,
  SourceEndpointOverrides,
  SourceFormat,
  SourceProblem,
} from './source-catalog.js'
/** 按来源执行：请求组装、执行入口与与协议无关的回流事件 */
export { assembleTextGenerateRequest, CoreSourceError, executeSource } from './sources.js'
export type {
  CoreModelsListPayload,
  CorePendingSourceCapability,
  CorePendingSourcePayload,
  CoreSourceContentBlock,
  CoreSourceFileBlock,
  CoreSourceMessage,
  CoreSourceModel,
  CoreSourceRejectReason,
  CoreSourceRunRequest,
  CoreSourceRunResult,
  CoreSourceSecret,
  CoreSourceStopReason,
  CoreSourceStreamEvent,
  CoreSourceTextBlock,
  CoreTextGeneratePayload,
} from './sources.js'
