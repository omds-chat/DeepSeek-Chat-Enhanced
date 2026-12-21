import { isTranslationKey } from '../../i18n/index.js'
import {
  MAX_DOCUMENT_EXPORT_TEXT_BYTES,
  MAX_DOCUMENT_FILE_NAME_LENGTH,
  MAX_DOCUMENT_IMPORT_TEXT_BYTES,
  MAX_DOCUMENT_MESSAGE_LENGTH,
  MAX_DOCUMENT_VALUE_BYTES,
  checkDocumentSchema,
  checkDocumentValue,
  documentValueBytes,
  formatDocumentPath,
  isSafeDocumentMime,
  isValidDocumentRevision,
  type DocumentPath,
  type DocumentPathError,
  type DocumentValue,
  type SlotDocumentExportInput,
  type SlotDocumentExportOutcome,
  type SlotDocumentFailure,
  type SlotDocumentFailureCode,
  type SlotDocumentImportInput,
  type SlotDocumentImportOutcome,
  type SlotDocumentLoadOutcome,
  type SlotDocumentRef,
  type SlotDocumentSaveInput,
  type SlotDocumentSaveOutcome,
  type SlotDocumentHandler,
} from './pluginDocuments.js'
import {
  PAGE_KEY_PATTERN,
  SLOT_NAMES,
  registeredDocumentBlock,
  slotDocumentHandler,
  type SlotName,
} from './pluginSlots.js'

/**
 * 文档异步通道的宿主侧实现。
 * 只有已登记页面且页面确有对应 document 区块时才接受调用; 插件回调的同步抛错、
 * 异步拒绝、超时与畸形返回都被收敛成带 code 的失败结果, 不向界面抛出。
 * 每次回调返回后都复核页面与回调仍指向同一份登记, 旧提供者的迟到结果按 stale 丢弃。
 */

/** 单次文档回调的宿主超时; 以毫秒计 */
export const SLOT_DOCUMENT_TIMEOUT_MS = 15_000
/** 同一插件同一文档同时只允许一次保存, 防止重复提交与修订号互相覆盖 */
const inFlightSaves = new Set<string>()

class DocumentTimeoutError extends Error {
  constructor() {
    super('document callback timed out')
    this.name = 'DocumentTimeoutError'
  }
}

const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

const invokeWithTimeout = async <T>(call: () => Promise<T> | T, timeoutMs: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      Promise.resolve().then(call),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new DocumentTimeoutError()), timeoutMs)
      }),
    ])
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer)
    }
  }
}

const failure = (
  code: SlotDocumentFailureCode,
  message?: string,
  errors?: readonly DocumentPathError[]
): SlotDocumentFailure => ({
  ok: false,
  code,
  ...(message !== undefined && message.trim() !== '' ? { message: message.trim() } : {}),
  ...(errors !== undefined && errors.length > 0 ? { errors } : {}),
})

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const readMessage = (raw: unknown): { readonly ok: boolean; readonly value?: string } => {
  if (raw === undefined) {
    return { ok: true }
  }
  if (typeof raw !== 'string') {
    return { ok: false }
  }
  const trimmed = raw.trim()
  if (trimmed === '') {
    return { ok: true }
  }
  return { ok: true, value: trimmed.slice(0, MAX_DOCUMENT_MESSAGE_LENGTH) }
}

const readPath = (raw: unknown): DocumentPath | null => {
  if (!Array.isArray(raw) || raw.length > 32) {
    return null
  }
  const path: (string | number)[] = []
  for (const segment of raw) {
    if (typeof segment === 'number') {
      if (!Number.isInteger(segment) || segment < 0 || segment > 1_000_000_000) {
        return null
      }
      path.push(segment)
      continue
    }
    if (typeof segment !== 'string' || segment.length === 0 || segment.length > 200) {
      return null
    }
    path.push(segment)
  }
  return path
}

const readErrors = (
  raw: unknown
): { readonly ok: true; readonly errors?: readonly DocumentPathError[] } | { readonly ok: false } => {
  if (raw === undefined) {
    return { ok: true }
  }
  if (!Array.isArray(raw) || raw.length > 200) {
    return { ok: false }
  }
  const errors: DocumentPathError[] = []
  for (const item of raw) {
    if (!isRecord(item)) {
      return { ok: false }
    }
    const path = readPath(item.path)
    if (path === null) {
      return { ok: false }
    }
    const message = readMessage(item.message)
    if (!message.ok) {
      return { ok: false }
    }
    let code: string | undefined
    if (item.code !== undefined) {
      if (typeof item.code !== 'string' || item.code.length === 0 || item.code.length > 64) {
        return { ok: false }
      }
      code = item.code
    }
    errors.push({
      path,
      ...(code === undefined ? {} : { code }),
      ...(message.value === undefined ? {} : { message: message.value }),
    })
  }
  return errors.length === 0 ? { ok: true } : { ok: true, errors }
}

const readProviderFailure = (
  raw: Record<string, unknown>
): { readonly ok: true; readonly failure: SlotDocumentFailure } | { readonly ok: false } => {
  if (raw.ok !== false) {
    return { ok: false }
  }
  const message = readMessage(raw.message)
  if (!message.ok) {
    return { ok: false }
  }
  const errors = readErrors(raw.errors)
  if (!errors.ok) {
    return { ok: false }
  }
  return { ok: true, failure: failure('rejected', message.value, errors.errors) }
}

const normalizeRef = (raw: unknown): SlotDocumentRef | null => {
  if (!isRecord(raw)) {
    return null
  }
  const { slot, id, documentId } = raw
  if (
    typeof slot !== 'string' ||
    !SLOT_NAMES.includes(slot as SlotName) ||
    typeof id !== 'string' ||
    !PAGE_KEY_PATTERN.test(id) ||
    typeof documentId !== 'string' ||
    !PAGE_KEY_PATTERN.test(documentId)
  ) {
    return null
  }
  return { slot: slot as SlotName, id, documentId }
}

const saveKeyOf = (pluginId: string, ref: SlotDocumentRef): string =>
  [pluginId, ref.slot, ref.id, ref.documentId].join('\n')

/** 异步返回后复核: 页面登记与回调都仍是发起时那一份, 否则结果作废 */
const stillCurrent = (
  pluginId: string,
  ref: SlotDocumentRef,
  handler: SlotDocumentHandler
): boolean =>
  slotDocumentHandler(pluginId) === handler &&
  registeredDocumentBlock(pluginId, ref.slot, ref.id, ref.documentId) !== null

/** 读文档: 返回 schema、已保存值与修订号; 任何不合格响应都被拒绝并记插件日志 */
export const loadSlotDocument = async (
  pluginId: string,
  rawRef: SlotDocumentRef,
  log?: (message: string) => void,
  timeoutMs = SLOT_DOCUMENT_TIMEOUT_MS
): Promise<SlotDocumentLoadOutcome> => {
  const ref = normalizeRef(rawRef)
  if (!ref) {
    return failure('invalid-request', 'invalid document reference')
  }
  if (!registeredDocumentBlock(pluginId, ref.slot, ref.id, ref.documentId)) {
    return failure('no-document')
  }
  const handler = slotDocumentHandler(pluginId)
  if (!handler || typeof handler.load !== 'function') {
    return failure('no-provider')
  }
  let raw: unknown
  try {
    raw = await invokeWithTimeout(() => handler.load(ref), timeoutMs)
  } catch (error) {
    const code = error instanceof DocumentTimeoutError ? 'timeout' : 'exception'
    log?.('ui:slot-document load: ' + describeError(error))
    return failure(code, describeError(error))
  }
  if (!stillCurrent(pluginId, ref, handler)) {
    return failure('stale', 'document page or provider changed')
  }
  if (!isRecord(raw)) {
    log?.('ui:slot-document load: response is not an object')
    return failure('invalid-response', 'load response is not an object')
  }
  if (raw.ok !== true) {
    const rejected = readProviderFailure(raw)
    if (rejected.ok) {
      log?.('ui:slot-document load rejected' + (rejected.failure.message ? ': ' + rejected.failure.message : ''))
      return rejected.failure
    }
    log?.('ui:slot-document load: invalid failure response')
    return failure('invalid-response', 'invalid load response')
  }
  const schemaCheck = checkDocumentSchema(raw.schema, isTranslationKey)
  if (!schemaCheck.ok) {
    log?.('ui:slot-document load: invalid schema (' + schemaCheck.problem + ')')
    return failure('invalid-response', 'invalid document schema: ' + schemaCheck.problem)
  }
  const valueCheck = checkDocumentValue(schemaCheck.schema, raw.value)
  if (!valueCheck.ok) {
    const first = valueCheck.issues[0]
    const where = first ? formatDocumentPath(first.path) : '$'
    log?.('ui:slot-document load: invalid value at ' + where + ' (' + (first?.code ?? 'invalid') + ')')
    return failure('invalid-response', 'invalid document value at ' + where)
  }
  if (!isValidDocumentRevision(raw.revision)) {
    log?.('ui:slot-document load: invalid revision')
    return failure('invalid-response', 'invalid document revision')
  }
  return { ok: true, schema: schemaCheck.schema, value: valueCheck.value, revision: raw.revision }
}

/** 保存: 提交草稿与基线修订号; 同时只允许一次, 成功返回新修订号与可选规范化值 */
export const saveSlotDocument = async (
  pluginId: string,
  rawRequest: SlotDocumentSaveInput,
  log?: (message: string) => void,
  timeoutMs = SLOT_DOCUMENT_TIMEOUT_MS
): Promise<SlotDocumentSaveOutcome> => {
  if (!isRecord(rawRequest)) {
    return failure('invalid-request', 'invalid save request')
  }
  const ref = normalizeRef(rawRequest)
  if (!ref) {
    return failure('invalid-request', 'invalid document reference')
  }
  if (!isValidDocumentRevision(rawRequest.revision)) {
    return failure('invalid-request', 'invalid document revision')
  }
  const valueBytes = documentValueBytes(rawRequest.value)
  if (valueBytes === null) {
    return failure('invalid-request', 'document value is not JSON serializable')
  }
  if (valueBytes > MAX_DOCUMENT_VALUE_BYTES) {
    return failure('too-large', 'document value exceeds the size limit')
  }
  if (!registeredDocumentBlock(pluginId, ref.slot, ref.id, ref.documentId)) {
    return failure('no-document')
  }
  const handler = slotDocumentHandler(pluginId)
  if (!handler || typeof handler.save !== 'function') {
    return failure('no-provider')
  }
  const key = saveKeyOf(pluginId, ref)
  if (inFlightSaves.has(key)) {
    return failure('busy')
  }
  inFlightSaves.add(key)
  try {
    const request: SlotDocumentSaveInput = {
      ...ref,
      value: rawRequest.value as DocumentValue,
      revision: rawRequest.revision,
    }
    let raw: unknown
    try {
      raw = await invokeWithTimeout(() => handler.save(request), timeoutMs)
    } catch (error) {
      const code = error instanceof DocumentTimeoutError ? 'timeout' : 'exception'
      log?.('ui:slot-document save: ' + describeError(error))
      return failure(code, describeError(error))
    }
    if (!stillCurrent(pluginId, ref, handler)) {
      return failure('stale', 'document page or provider changed')
    }
    if (!isRecord(raw)) {
      log?.('ui:slot-document save: response is not an object')
      return failure('invalid-response', 'save response is not an object')
    }
    if (raw.ok === true) {
      if (!isValidDocumentRevision(raw.revision)) {
        log?.('ui:slot-document save: invalid revision')
        return failure('invalid-response', 'invalid document revision')
      }
      let value: DocumentValue | undefined
      if (raw.value !== undefined) {
        const bytes = documentValueBytes(raw.value)
        if (bytes === null) {
          return failure('invalid-response', 'saved value is not JSON serializable')
        }
        if (bytes > MAX_DOCUMENT_VALUE_BYTES) {
          return failure('too-large', 'saved value exceeds the size limit')
        }
        value = raw.value as DocumentValue
      }
      return value === undefined
        ? { ok: true, revision: raw.revision }
        : { ok: true, revision: raw.revision, value }
    }
    const rejected = readProviderFailure(raw)
    if (rejected.ok) {
      return rejected.failure
    }
    log?.('ui:slot-document save: invalid response')
    return failure('invalid-response', 'invalid save response')
  } finally {
    inFlightSaves.delete(key)
  }
}

/** 导入: 只把用户选择的文本内容交给插件解析; 返回的候选值由界面再按 schema 校验成草稿 */
export const importSlotDocument = async (
  pluginId: string,
  rawRequest: SlotDocumentImportInput,
  log?: (message: string) => void,
  timeoutMs = SLOT_DOCUMENT_TIMEOUT_MS
): Promise<SlotDocumentImportOutcome> => {
  if (!isRecord(rawRequest)) {
    return failure('invalid-request', 'invalid import request')
  }
  const ref = normalizeRef(rawRequest)
  if (!ref) {
    return failure('invalid-request', 'invalid document reference')
  }
  if (typeof rawRequest.text !== 'string') {
    return failure('invalid-request', 'import text is not a string')
  }
  if (new TextEncoder().encode(rawRequest.text).byteLength > MAX_DOCUMENT_IMPORT_TEXT_BYTES) {
    return failure('too-large', 'import text exceeds the size limit')
  }
  if (!registeredDocumentBlock(pluginId, ref.slot, ref.id, ref.documentId)) {
    return failure('no-document')
  }
  const handler = slotDocumentHandler(pluginId)
  const importText = handler?.importText
  if (!handler || typeof importText !== 'function') {
    return failure('unsupported')
  }
  let raw: unknown
  try {
    raw = await invokeWithTimeout(
      () => importText({ ...ref, text: rawRequest.text }),
      timeoutMs
    )
  } catch (error) {
    const code = error instanceof DocumentTimeoutError ? 'timeout' : 'exception'
    log?.('ui:slot-document import: ' + describeError(error))
    return failure(code, describeError(error))
  }
  if (!stillCurrent(pluginId, ref, handler)) {
    return failure('stale', 'document page or provider changed')
  }
  if (!isRecord(raw)) {
    log?.('ui:slot-document import: response is not an object')
    return failure('invalid-response', 'import response is not an object')
  }
  if (raw.ok === true) {
    const bytes = documentValueBytes(raw.value)
    if (bytes === null) {
      log?.('ui:slot-document import: candidate is not JSON serializable')
      return failure('invalid-response', 'imported value is not JSON serializable')
    }
    if (bytes > MAX_DOCUMENT_VALUE_BYTES) {
      return failure('too-large', 'imported value exceeds the size limit')
    }
    return { ok: true, value: raw.value as DocumentValue }
  }
  const rejected = readProviderFailure(raw)
  if (rejected.ok) {
    return rejected.failure
  }
  log?.('ui:slot-document import: invalid response')
  return failure('invalid-response', 'invalid import response')
}

/** 导出: 插件生成完整文件名、MIME 与文本; 宿主只校验类型与大小, 不改写文本 */
export const exportSlotDocument = async (
  pluginId: string,
  rawRequest: SlotDocumentExportInput,
  log?: (message: string) => void,
  timeoutMs = SLOT_DOCUMENT_TIMEOUT_MS
): Promise<SlotDocumentExportOutcome> => {
  if (!isRecord(rawRequest)) {
    return failure('invalid-request', 'invalid export request')
  }
  const ref = normalizeRef(rawRequest)
  if (!ref) {
    return failure('invalid-request', 'invalid document reference')
  }
  if (!isValidDocumentRevision(rawRequest.revision)) {
    return failure('invalid-request', 'invalid document revision')
  }
  if (typeof rawRequest.dirty !== 'boolean') {
    return failure('invalid-request', 'invalid dirty flag')
  }
  const valueBytes = documentValueBytes(rawRequest.value)
  if (valueBytes === null) {
    return failure('invalid-request', 'document value is not JSON serializable')
  }
  if (valueBytes > MAX_DOCUMENT_VALUE_BYTES) {
    return failure('too-large', 'document value exceeds the size limit')
  }
  if (!registeredDocumentBlock(pluginId, ref.slot, ref.id, ref.documentId)) {
    return failure('no-document')
  }
  const handler = slotDocumentHandler(pluginId)
  const exportDocument = handler?.exportDocument
  if (!handler || typeof exportDocument !== 'function') {
    return failure('unsupported')
  }
  let raw: unknown
  try {
    raw = await invokeWithTimeout(
      () =>
        exportDocument({
          ...ref,
          value: rawRequest.value as DocumentValue,
          revision: rawRequest.revision,
          dirty: rawRequest.dirty,
        }),
      timeoutMs
    )
  } catch (error) {
    const code = error instanceof DocumentTimeoutError ? 'timeout' : 'exception'
    log?.('ui:slot-document export: ' + describeError(error))
    return failure(code, describeError(error))
  }
  if (!stillCurrent(pluginId, ref, handler)) {
    return failure('stale', 'document page or provider changed')
  }
  if (!isRecord(raw)) {
    log?.('ui:slot-document export: response is not an object')
    return failure('invalid-response', 'export response is not an object')
  }
  if (raw.ok !== true) {
    const rejected = readProviderFailure(raw)
    return rejected.ok ? rejected.failure : failure('invalid-response', 'invalid export response')
  }
  if (
    typeof raw.fileName !== 'string' ||
    raw.fileName.trim() === '' ||
    raw.fileName.trim().length > MAX_DOCUMENT_FILE_NAME_LENGTH
  ) {
    return failure('invalid-response', 'invalid export file name')
  }
  if (!isSafeDocumentMime(raw.mime)) {
    return failure('invalid-response', 'invalid export MIME type')
  }
  if (typeof raw.text !== 'string') {
    return failure('invalid-response', 'export text is not a string')
  }
  if (new TextEncoder().encode(raw.text).byteLength > MAX_DOCUMENT_EXPORT_TEXT_BYTES) {
    return failure('too-large', 'export text exceeds the size limit')
  }
  return {
    ok: true,
    fileName: raw.fileName.trim(),
    mime: raw.mime.trim(),
    text: raw.text,
  }
}
