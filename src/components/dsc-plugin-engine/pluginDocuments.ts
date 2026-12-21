import type { SlotName } from './pluginSlots.js'

/**
 * 通用声明式文档编辑的纯模型与校验。
 * 插件只交受限 schema 与 JSON 值, 宿主负责递归渲染、结构与约束校验和错误路径;
 * 这里不碰 DOM 与引擎状态, 供异步文档通道、页面编辑器与 Node 测试共用。
 */

/** 文档值的路径段; 字符串是对象属性键, 数字是数组下标 */
export type DocumentPathSegment = string | number
export type DocumentPath = readonly DocumentPathSegment[]

/** 文档值只接受 JSON 形态: 字符串、有限数字、布尔、null、数组与普通对象 */
export type DocumentValue =
  | string
  | number
  | boolean
  | null
  | DocumentValue[]
  | { [key: string]: DocumentValue }

export type DocumentObject = { [key: string]: DocumentValue }

/** 枚举选项; value 是保存的值, labelKey 只能走宿主字典, label 是插件直给的纯文本 */
export type DocumentOption = {
  readonly value: string
  readonly label?: string
  readonly labelKey?: string
}

type DocumentNodeBase = {
  readonly label?: string
  readonly labelKey?: string
  readonly description?: string
}

/** 数组元素没有属性键, 其余形态与字段节点相同 */
export type DocumentSchemaNode =
  | (DocumentNodeBase & {
      readonly type: 'string'
      readonly multiline?: boolean
      readonly minLength?: number
      readonly maxLength?: number
      readonly pattern?: string
    })
  | (DocumentNodeBase & {
      readonly type: 'number' | 'integer'
      readonly min?: number
      readonly max?: number
      readonly step?: number
    })
  | (DocumentNodeBase & { readonly type: 'boolean' })
  | (DocumentNodeBase & {
      readonly type: 'enum'
      readonly options: readonly DocumentOption[]
    })
  | (DocumentNodeBase & {
      readonly type: 'object'
      readonly fields: readonly DocumentFieldSchema[]
    })
  | (DocumentNodeBase & {
      readonly type: 'array'
      readonly items: DocumentSchemaNode
      readonly minItems?: number
      readonly maxItems?: number
    })

/** 对象属性字段; key 在同一对象内唯一 */
export type DocumentFieldSchema = DocumentSchemaNode & {
  readonly key: string
  readonly required?: boolean
}

/** 文档根 schema 必须是固定属性的对象 */
export type DocumentObjectSchema = Extract<DocumentSchemaNode, { readonly type: 'object' }>

export const MAX_DOCUMENT_SCHEMA_BYTES = 128 * 1024
export const MAX_DOCUMENT_VALUE_BYTES = 512 * 1024
export const MAX_DOCUMENT_IMPORT_TEXT_BYTES = 1024 * 1024
export const MAX_DOCUMENT_EXPORT_TEXT_BYTES = 1024 * 1024
export const MAX_DOCUMENT_STRING_LENGTH = 200_000
export const MAX_DOCUMENT_SCHEMA_DEPTH = 8
export const MAX_DOCUMENT_SCHEMA_FIELDS = 256
export const MAX_DOCUMENT_OPTIONS = 100
export const MAX_DOCUMENT_ARRAY_ITEMS = 500
export const MAX_DOCUMENT_REVISION_LENGTH = 200
export const MAX_DOCUMENT_MESSAGE_LENGTH = 2000
export const MAX_DOCUMENT_LABEL_LENGTH = 80
export const MAX_DOCUMENT_DESCRIPTION_LENGTH = 1000
export const MAX_DOCUMENT_FILE_NAME_LENGTH = 255

/** 文档字段键: 比页面键宽松, 但仍是可安全用作属性名与路径段的标识符 */
export const DOCUMENT_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/
const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor'])

export type DocumentSchemaProblem =
  | 'not-object'
  | 'invalid-root'
  | 'unsupported-type'
  | 'missing-fields'
  | 'too-many-fields'
  | 'too-deep'
  | 'invalid-key'
  | 'duplicate-key'
  | 'invalid-label'
  | 'invalid-description'
  | 'invalid-range'
  | 'invalid-pattern'
  | 'invalid-options'
  | 'invalid-required'
  | 'invalid-multiline'
  | 'too-large'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
  if (!isRecord(value)) {
    return false
  }
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

const serializedBytes = (value: unknown): number | null => {
  try {
    const text = JSON.stringify(value)
    return typeof text === 'string' ? new TextEncoder().encode(text).byteLength : null
  } catch {
    return null
  }
}

/** 标签与说明可选: labelKey 只能命中宿主字典, label 与 description 是插件直给的纯文本 */
const checkOptionalLabel = (
  raw: Record<string, unknown>,
  hasTranslationKey: (key: string) => boolean
): boolean => {
  const hasKeyField = raw.labelKey !== undefined
  const hasLabel = raw.label !== undefined
  if (!hasKeyField && !hasLabel) {
    return true
  }
  if (hasKeyField === hasLabel) {
    return false
  }
  if (hasKeyField) {
    return typeof raw.labelKey === 'string' && hasTranslationKey(raw.labelKey)
  }
  if (typeof raw.label !== 'string') {
    return false
  }
  const label = raw.label.trim()
  return label.length > 0 && label.length <= MAX_DOCUMENT_LABEL_LENGTH
}

type LabelFields = { readonly label?: string; readonly labelKey?: string }

const settleLabel = (raw: Record<string, unknown>): LabelFields =>
  typeof raw.labelKey === 'string'
    ? { labelKey: raw.labelKey }
    : typeof raw.label === 'string'
      ? { label: raw.label.trim() }
      : {}

const checkDescription = (raw: Record<string, unknown>): boolean => {
  if (raw.description === undefined) {
    return true
  }
  if (typeof raw.description !== 'string') {
    return false
  }
  const description = raw.description.trim()
  return description.length > 0 && description.length <= MAX_DOCUMENT_DESCRIPTION_LENGTH
}

const isBoundedInteger = (value: unknown, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max

type SchemaContext = {
  readonly hasTranslationKey: (key: string) => boolean
  count: number
}

type NodeCheck =
  | { readonly ok: true; readonly node: DocumentSchemaNode }
  | { readonly ok: false; readonly problem: DocumentSchemaProblem }

const checkNode = (
  raw: unknown,
  depth: number,
  context: SchemaContext
): NodeCheck => {
  if (depth > MAX_DOCUMENT_SCHEMA_DEPTH) {
    return { ok: false, problem: 'too-deep' }
  }
  if (!isRecord(raw)) {
    return { ok: false, problem: 'not-object' }
  }
  context.count += 1
  if (context.count > MAX_DOCUMENT_SCHEMA_FIELDS) {
    return { ok: false, problem: 'too-many-fields' }
  }
  if (!checkOptionalLabel(raw, context.hasTranslationKey)) {
    return { ok: false, problem: 'invalid-label' }
  }
  if (!checkDescription(raw)) {
    return { ok: false, problem: 'invalid-description' }
  }
  const common = {
    ...settleLabel(raw),
    ...(typeof raw.description === 'string' ? { description: raw.description.trim() } : {}),
  }
  const type = raw.type
  if (type === 'string') {
    if (raw.multiline !== undefined && typeof raw.multiline !== 'boolean') {
      return { ok: false, problem: 'invalid-multiline' }
    }
    const min = raw.minLength
    const max = raw.maxLength
    if (min !== undefined && !isBoundedInteger(min, MAX_DOCUMENT_STRING_LENGTH)) {
      return { ok: false, problem: 'invalid-range' }
    }
    if (max !== undefined && !isBoundedInteger(max, MAX_DOCUMENT_STRING_LENGTH)) {
      return { ok: false, problem: 'invalid-range' }
    }
    if (min !== undefined && max !== undefined && min > max) {
      return { ok: false, problem: 'invalid-range' }
    }
    if (raw.pattern !== undefined) {
      if (typeof raw.pattern !== 'string' || raw.pattern.length > 200) {
        return { ok: false, problem: 'invalid-pattern' }
      }
      try {
        new RegExp(raw.pattern)
      } catch {
        return { ok: false, problem: 'invalid-pattern' }
      }
    }
    const node: DocumentSchemaNode = {
      ...common,
      type: 'string',
      ...(raw.multiline === true ? { multiline: true } : {}),
      ...(min !== undefined ? { minLength: min as number } : {}),
      ...(max !== undefined ? { maxLength: max as number } : {}),
      ...(raw.pattern !== undefined ? { pattern: raw.pattern as string } : {}),
    }
    return { ok: true, node }
  }
  if (type === 'number' || type === 'integer') {
    const min = raw.min
    const max = raw.max
    if (min !== undefined && !(typeof min === 'number' && Number.isFinite(min))) {
      return { ok: false, problem: 'invalid-range' }
    }
    if (max !== undefined && !(typeof max === 'number' && Number.isFinite(max))) {
      return { ok: false, problem: 'invalid-range' }
    }
    if (min !== undefined && max !== undefined && (min as number) > (max as number)) {
      return { ok: false, problem: 'invalid-range' }
    }
    const step = raw.step
    if (step !== undefined && !(typeof step === 'number' && Number.isFinite(step) && step > 0)) {
      return { ok: false, problem: 'invalid-range' }
    }
    const node: DocumentSchemaNode = {
      ...common,
      type,
      ...(min !== undefined ? { min: min as number } : {}),
      ...(max !== undefined ? { max: max as number } : {}),
      ...(step !== undefined ? { step: step as number } : {}),
    }
    return { ok: true, node }
  }
  if (type === 'boolean') {
    return { ok: true, node: { ...common, type: 'boolean' } }
  }
  if (type === 'enum') {
    const options = raw.options
    if (!Array.isArray(options) || options.length === 0 || options.length > MAX_DOCUMENT_OPTIONS) {
      return { ok: false, problem: 'invalid-options' }
    }
    const seen = new Set<string>()
    const settled: DocumentOption[] = []
    for (const rawOption of options) {
      if (!isRecord(rawOption) || typeof rawOption.value !== 'string') {
        return { ok: false, problem: 'invalid-options' }
      }
      const value = rawOption.value
      if (value.length === 0 || value.length > 200 || seen.has(value)) {
        return { ok: false, problem: 'invalid-options' }
      }
      if (!checkOptionalLabel(rawOption, context.hasTranslationKey)) {
        return { ok: false, problem: 'invalid-options' }
      }
      seen.add(value)
      settled.push({ value, ...settleLabel(rawOption) })
    }
    return { ok: true, node: { ...common, type: 'enum', options: settled } }
  }
  if (type === 'object') {
    const rawFields = raw.fields
    if (!Array.isArray(rawFields) || rawFields.length === 0) {
      return { ok: false, problem: 'missing-fields' }
    }
    const seen = new Set<string>()
    const fields: DocumentFieldSchema[] = []
    for (const rawField of rawFields) {
      if (!isRecord(rawField)) {
        return { ok: false, problem: 'not-object' }
      }
      const key = rawField.key
      if (
        typeof key !== 'string' ||
        !DOCUMENT_KEY_PATTERN.test(key) ||
        FORBIDDEN_KEYS.has(key)
      ) {
        return { ok: false, problem: 'invalid-key' }
      }
      if (seen.has(key)) {
        return { ok: false, problem: 'duplicate-key' }
      }
      if (rawField.required !== undefined && typeof rawField.required !== 'boolean') {
        return { ok: false, problem: 'invalid-required' }
      }
      seen.add(key)
      const child = checkNode(rawField, depth + 1, context)
      if (!child.ok) {
        return child
      }
      fields.push({
        ...child.node,
        key,
        ...(rawField.required === true ? { required: true } : {}),
      })
    }
    return { ok: true, node: { ...common, type: 'object', fields } }
  }
  if (type === 'array') {
    const minItems = raw.minItems
    const maxItems = raw.maxItems
    if (minItems !== undefined && !isBoundedInteger(minItems, MAX_DOCUMENT_ARRAY_ITEMS)) {
      return { ok: false, problem: 'invalid-range' }
    }
    if (maxItems !== undefined && !isBoundedInteger(maxItems, MAX_DOCUMENT_ARRAY_ITEMS)) {
      return { ok: false, problem: 'invalid-range' }
    }
    if (minItems !== undefined && maxItems !== undefined && minItems > maxItems) {
      return { ok: false, problem: 'invalid-range' }
    }
    const child = checkNode(raw.items, depth + 1, context)
    if (!child.ok) {
      return child
    }
    return {
      ok: true,
      node: {
        ...common,
        type: 'array',
        items: child.node,
        ...(minItems !== undefined ? { minItems: minItems as number } : {}),
        ...(maxItems !== undefined ? { maxItems: maxItems as number } : {}),
      },
    }
  }
  return { ok: false, problem: 'unsupported-type' }
}

/**
 * 校验并收敛文档 schema。根必须是固定属性对象;
 * 非法 key、重复属性、坏正则、越界范围、依赖未知词典的 labelKey 都整份拒绝。
 */
export const checkDocumentSchema = (
  raw: unknown,
  hasTranslationKey: (key: string) => boolean
): { readonly ok: true; readonly schema: DocumentObjectSchema } | { readonly ok: false; readonly problem: DocumentSchemaProblem } => {
  if (!isRecord(raw)) {
    return { ok: false, problem: 'not-object' }
  }
  if (raw.type !== 'object') {
    return { ok: false, problem: 'invalid-root' }
  }
  const context: SchemaContext = { hasTranslationKey, count: 0 }
  const check = checkNode(raw, 0, context)
  if (!check.ok) {
    return check
  }
  if (check.node.type !== 'object') {
    return { ok: false, problem: 'invalid-root' }
  }
  const bytes = serializedBytes(check.node)
  if (bytes === null || bytes > MAX_DOCUMENT_SCHEMA_BYTES) {
    return { ok: false, problem: bytes === null ? 'not-object' : 'too-large' }
  }
  return { ok: true, schema: check.node }
}

/** 宿主可判定的字段问题码; 插件拒稿的错误用 DocumentPathError 另行携带 */
export type DocumentIssueCode =
  | 'required'
  | 'type'
  | 'integer'
  | 'unknown-key'
  | 'min-length'
  | 'max-length'
  | 'pattern'
  | 'min'
  | 'max'
  | 'enum'
  | 'min-items'
  | 'max-items'
  | 'too-large'
  | 'not-serializable'
  | 'invalid-number'

export type DocumentIssue = {
  readonly path: DocumentPath
  readonly code: DocumentIssueCode
  /** 约束边界的字符串形式, 供宿主按当前语言填进提示 */
  readonly detail?: string
}

/** 插件返回的结构化路径错误; message 是插件直给纯文本, 宿主原样显示不解析标记 */
export type DocumentPathError = {
  readonly path: DocumentPath
  readonly code?: string
  readonly message?: string
}

/** 判断一个值是否为纯 JSON 文档值; 拒绝 undefined、非有限数字、非普通对象与循环引用 */
export const isJsonDocumentValue = (value: unknown): value is DocumentValue => {
  const seen = new Set<object>()
  const visit = (item: unknown, depth: number): boolean => {
    if (depth > 64) {
      return false
    }
    if (item === null || typeof item === 'string' || typeof item === 'boolean') {
      return true
    }
    if (typeof item === 'number') {
      return Number.isFinite(item)
    }
    if (typeof item !== 'object') {
      return false
    }
    if (seen.has(item)) {
      return false
    }
    seen.add(item)
    let valid = true
    if (Array.isArray(item)) {
      for (const child of item) {
        if (!visit(child, depth + 1)) {
          valid = false
          break
        }
      }
    } else if (isPlainRecord(item)) {
      for (const key of Object.keys(item)) {
        if (!visit(item[key], depth + 1)) {
          valid = false
          break
        }
      }
    } else {
      valid = false
    }
    seen.delete(item)
    return valid
  }
  return visit(value, 0)
}

/** 文档值的 JSON 字节数; 不是纯 JSON 值或不可序列化时返回 null */
export const documentValueBytes = (value: unknown): number | null => {
  if (!isJsonDocumentValue(value)) {
    return null
  }
  return serializedBytes(value)
}

const pushIssue = (
  issues: DocumentIssue[],
  path: DocumentPath,
  code: DocumentIssueCode,
  detail?: string
): void => {
  issues.push(detail === undefined ? { path, code } : { path, code, detail })
}

const collectValueIssues = (
  node: DocumentSchemaNode,
  value: unknown,
  path: DocumentPath,
  issues: DocumentIssue[]
): void => {
  if (node.type === 'string') {
    if (typeof value !== 'string') {
      pushIssue(issues, path, 'type')
      return
    }
    if (node.minLength !== undefined && value.length < node.minLength) {
      pushIssue(issues, path, 'min-length', String(node.minLength))
    }
    if (node.maxLength !== undefined && value.length > node.maxLength) {
      pushIssue(issues, path, 'max-length', String(node.maxLength))
    }
    if (node.pattern !== undefined && !new RegExp(node.pattern).test(value)) {
      pushIssue(issues, path, 'pattern')
    }
    return
  }
  if (node.type === 'number' || node.type === 'integer') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      pushIssue(issues, path, 'type')
      return
    }
    if (node.type === 'integer' && !Number.isInteger(value)) {
      pushIssue(issues, path, 'integer')
    }
    if (node.min !== undefined && value < node.min) {
      pushIssue(issues, path, 'min', String(node.min))
    }
    if (node.max !== undefined && value > node.max) {
      pushIssue(issues, path, 'max', String(node.max))
    }
    return
  }
  if (node.type === 'boolean') {
    if (typeof value !== 'boolean') {
      pushIssue(issues, path, 'type')
    }
    return
  }
  if (node.type === 'enum') {
    if (typeof value !== 'string') {
      pushIssue(issues, path, 'type')
      return
    }
    if (!node.options.some((option) => option.value === value)) {
      pushIssue(issues, path, 'enum')
    }
    return
  }
  if (node.type === 'array') {
    if (!Array.isArray(value)) {
      pushIssue(issues, path, 'type')
      return
    }
    if (node.minItems !== undefined && value.length < node.minItems) {
      pushIssue(issues, path, 'min-items', String(node.minItems))
    }
    const maxItems = node.maxItems === undefined ? MAX_DOCUMENT_ARRAY_ITEMS : Math.min(node.maxItems, MAX_DOCUMENT_ARRAY_ITEMS)
    if (value.length > maxItems) {
      pushIssue(issues, path, 'max-items', String(maxItems))
    }
    for (let index = 0; index < value.length; index += 1) {
      collectValueIssues(node.items, value[index], [...path, index], issues)
    }
    return
  }
  if (node.type === 'object') {
    // 固定属性: 未知键与缺失必填项都按路径报告
    if (!isPlainRecord(value)) {
      pushIssue(issues, path, 'type')
      return
    }
    const fields = new Map(node.fields.map((field) => [field.key, field]))
    for (const key of Object.keys(value)) {
      if (!fields.has(key)) {
        pushIssue(issues, [...path, key], 'unknown-key')
      }
    }
    for (const field of node.fields) {
      const fieldPath = [...path, field.key]
      if (Object.hasOwn(value, field.key)) {
        collectValueIssues(field, value[field.key], fieldPath, issues)
      } else if (field.required === true) {
        pushIssue(issues, fieldPath, 'required')
      }
    }
  }
}

/**
 * 按 schema 校验文档值: 结构、类型、必填、范围、长度、正则、枚举与数组边界。
 * 返回空数组表示通过; 每个问题带从根开始的路径。大小上限与纯 JSON 形态在遍历前判。
 */
export const validateDocumentValue = (
  schema: DocumentObjectSchema,
  value: unknown
): DocumentIssue[] => {
  const issues: DocumentIssue[] = []
  const bytes = documentValueBytes(value)
  if (bytes === null) {
    pushIssue(issues, [], 'not-serializable')
    return issues
  }
  if (bytes > MAX_DOCUMENT_VALUE_BYTES) {
    pushIssue(issues, [], 'too-large')
    return issues
  }
  collectValueIssues(schema, value, [], issues)
  return issues
}

export type DocumentValueCheck =
  | { readonly ok: true; readonly value: DocumentValue }
  | { readonly ok: false; readonly issues: readonly DocumentIssue[] }

/** 校验成功时返回原值引用; 调用方需要隔离插件后续改动时自行深拷贝 */
export const checkDocumentValue = (
  schema: DocumentObjectSchema,
  value: unknown
): DocumentValueCheck => {
  const issues = validateDocumentValue(schema, value)
  if (issues.length > 0) {
    return { ok: false, issues }
  }
  return { ok: true, value: value as DocumentValue }
}

/** 把路径渲染成便于用户对照的错误位置, 如 $.assets[0].text; 根是 $ */
export const formatDocumentPath = (path: DocumentPath): string => {
  let out = '$'
  for (const segment of path) {
    if (typeof segment === 'number') {
      out += '[' + String(segment) + ']'
    } else if (/^[A-Za-z_][A-Za-z0-9_-]*$/.test(segment)) {
      out += '.' + segment
    } else {
      out += '[' + JSON.stringify(segment) + ']'
    }
  }
  return out
}

/** 路径作为 Map 键的稳定表示 */
export const documentPathKey = (path: DocumentPath): string => JSON.stringify(path)

/** 修订号必须是有限的非空字符串; 插件自定义语义, 宿主只负责原样带上并更新 */
export const isValidDocumentRevision = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_DOCUMENT_REVISION_LENGTH

const MIME_PATTERN =
  /^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*\/[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*(?:;\s*charset=[A-Za-z0-9._-]+)?$/

/** 导出返回的 MIME 必须是合法 type/subtype, 可选附带 charset 参数 */
export const isSafeDocumentMime = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 127 && MIME_PATTERN.test(value)

/** 落点引用: 页面槽位、页面 id 与页面里的 document 区块 id */
export type SlotDocumentRef = {
  readonly slot: SlotName
  readonly id: string
  readonly documentId: string
}

export type SlotDocumentSaveInput = SlotDocumentRef & {
  readonly value: DocumentValue
  /** host 上次加载或保存成功拿到的修订号; 插件据此做乐观并发 */
  readonly revision: string
}

export type SlotDocumentImportInput = SlotDocumentRef & {
  /** 用户在宿主选择的文本文件内容; 插件拿不到 File、路径或文件系统 */
  readonly text: string
}

export type SlotDocumentExportInput = SlotDocumentRef & {
  /** 当前草稿值; 未保存修改也在这里, dirty 告诉插件导出的是不是已保存状态 */
  readonly value: DocumentValue
  /** host 持有的已保存修订号 */
  readonly revision: string
  readonly dirty: boolean
}

/** 插件失败结果; errors 带路径, message 是纯文本 */
export type SlotDocumentProviderFailure = {
  readonly ok: false
  readonly message?: string
  readonly errors?: readonly DocumentPathError[]
}

export type SlotDocumentProviderLoadResult =
  | {
      readonly ok: true
      readonly schema: DocumentObjectSchema
      readonly value: DocumentValue
      readonly revision: string
    }
  | SlotDocumentProviderFailure

export type SlotDocumentProviderSaveResult =
  | {
      readonly ok: true
      readonly revision: string
      /** 插件可回传规范化后的保存值; 未给时宿主沿用刚提交的草稿 */
      readonly value?: DocumentValue
    }
  | SlotDocumentProviderFailure

export type SlotDocumentProviderImportResult =
  | { readonly ok: true; readonly value: DocumentValue }
  | SlotDocumentProviderFailure

export type SlotDocumentProviderExportResult =
  | {
      readonly ok: true
      readonly fileName: string
      readonly mime: string
      readonly text: string
    }
  | SlotDocumentProviderFailure

/** 宿主侧异步文档通道的回调集合; 经 context.ui.onSlotDocument 登记, 同插件后登记替换前一份 */
export type SlotDocumentHandler = {
  load(ref: SlotDocumentRef): Promise<SlotDocumentProviderLoadResult> | SlotDocumentProviderLoadResult
  save(
    request: SlotDocumentSaveInput
  ): Promise<SlotDocumentProviderSaveResult> | SlotDocumentProviderSaveResult
  importText?(
    request: SlotDocumentImportInput
  ): Promise<SlotDocumentProviderImportResult> | SlotDocumentProviderImportResult
  exportDocument?(
    request: SlotDocumentExportInput
  ): Promise<SlotDocumentProviderExportResult> | SlotDocumentProviderExportResult
}

/** 宿主调用文档通道的传输层失败原因; rejected 表示插件返回了 ok:false */
export type SlotDocumentFailureCode =
  | 'no-document'
  | 'no-provider'
  | 'unsupported'
  | 'invalid-request'
  | 'invalid-response'
  | 'too-large'
  | 'timeout'
  | 'stale'
  | 'busy'
  | 'exception'
  | 'rejected'

export type SlotDocumentFailure = {
  readonly ok: false
  readonly code: SlotDocumentFailureCode
  readonly message?: string
  readonly errors?: readonly DocumentPathError[]
}

export type SlotDocumentLoadOutcome =
  | {
      readonly ok: true
      readonly schema: DocumentObjectSchema
      readonly value: DocumentValue
      readonly revision: string
    }
  | SlotDocumentFailure

export type SlotDocumentSaveOutcome =
  | { readonly ok: true; readonly revision: string; readonly value?: DocumentValue }
  | SlotDocumentFailure

export type SlotDocumentImportOutcome =
  | { readonly ok: true; readonly value: DocumentValue }
  | SlotDocumentFailure

export type SlotDocumentExportOutcome =
  | { readonly ok: true; readonly fileName: string; readonly mime: string; readonly text: string }
  | SlotDocumentFailure
