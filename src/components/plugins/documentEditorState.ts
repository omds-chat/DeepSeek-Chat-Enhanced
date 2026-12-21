import {
  checkDocumentValue,
  documentPathKey,
  validateDocumentValue,
  type DocumentIssue,
  type DocumentObjectSchema,
  type DocumentPath,
  type DocumentPathError,
  type DocumentSchemaNode,
  type DocumentValue,
  type SlotDocumentSaveOutcome,
} from '../dsc-plugin-engine/pluginDocuments.js'
import type { TranslationKey } from '../../i18n/index.js'
import type { Translate } from './pluginPageText.js'

/**
 * 文档编辑器的纯状态模型: 草稿、baseline、修订号、脏与非法状态都在这里。
 * 不依赖 React 或 DOM, 保存/导入/导出由外面的会话驱动, 以便 Node 测试直接覆盖。
 */

export const cloneDocumentValue = (value: DocumentValue): DocumentValue => {
  if (Array.isArray(value)) {
    return value.map((item) => cloneDocumentValue(item))
  }
  if (value !== null && typeof value === 'object') {
    const copy: { [key: string]: DocumentValue } = {}
    for (const key of Object.keys(value)) {
      copy[key] = cloneDocumentValue(value[key])
    }
    return copy
  }
  return value
}

export const deepEqualDocumentValue = (left: DocumentValue, right: DocumentValue): boolean => {
  if (left === right) {
    return true
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false
    }
    return left.every((item, index) => deepEqualDocumentValue(item, right[index]))
  }
  if (
    left !== null &&
    right !== null &&
    typeof left === 'object' &&
    typeof right === 'object'
  ) {
    const leftKeys = Object.keys(left)
    const rightKeys = Object.keys(right)
    if (leftKeys.length !== rightKeys.length) {
      return false
    }
    return leftKeys.every(
      (key) =>
        Object.hasOwn(right, key) &&
        deepEqualDocumentValue(left[key], right[key])
    )
  }
  return false
}

const isPlainObjectValue = (value: unknown): value is { [key: string]: DocumentValue } =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const getDocumentValueAtPath = (
  root: DocumentValue,
  path: DocumentPath
): DocumentValue | undefined => {
  let current: DocumentValue | undefined = root
  for (const segment of path) {
    if (typeof segment === 'number') {
      if (!Array.isArray(current) || segment < 0 || segment >= current.length) {
        return undefined
      }
      current = current[segment]
      continue
    }
    if (!isPlainObjectValue(current) || !Object.hasOwn(current, segment)) {
      return undefined
    }
    current = current[segment]
  }
  return current
}

/** 不可变写入; 缺失的中间对象/数组按下一段类型补建, 不修改原值 */
export const setDocumentValueAtPath = (
  root: DocumentValue,
  path: DocumentPath,
  value: DocumentValue
): DocumentValue => {
  const assign = (existing: DocumentValue | undefined, index: number): DocumentValue => {
    if (index === path.length) {
      return cloneDocumentValue(value)
    }
    const segment = path[index]
    if (typeof segment === 'number') {
      const array = Array.isArray(existing) ? [...existing] : []
      array[segment] = assign(array[segment], index + 1)
      return array
    }
    const object: { [key: string]: DocumentValue } = isPlainObjectValue(existing)
      ? { ...existing }
      : {}
    object[segment] = assign(object[segment], index + 1)
    return object
  }
  return assign(root, 0)
}

/** 不可变删除; 删除数组下标会前移后续元素, 删除对象键会从对象里移除该键 */
export const deleteDocumentValueAtPath = (
  root: DocumentValue,
  path: DocumentPath
): DocumentValue => {
  if (path.length === 0) {
    return root
  }
  const remove = (existing: DocumentValue | undefined, index: number): DocumentValue | undefined => {
    const segment = path[index]
    const last = index === path.length - 1
    if (typeof segment === 'number') {
      if (!Array.isArray(existing)) {
        return existing
      }
      const array = [...existing]
      if (last) {
        array.splice(segment, 1)
        return array
      }
      const child = remove(array[segment], index + 1)
      if (child === undefined) {
        array.splice(segment, 1)
      } else {
        array[segment] = child
      }
      return array
    }
    if (!isPlainObjectValue(existing)) {
      return existing
    }
    const object: { [key: string]: DocumentValue } = { ...existing }
    if (last) {
      Reflect.deleteProperty(object, segment)
      return object
    }
    const child = remove(object[segment], index + 1)
    if (child === undefined) {
      Reflect.deleteProperty(object, segment)
    } else {
      object[segment] = child
    }
    return object
  }
  return remove(root, 0) ?? root
}

/** 新数组项或新对象的空值; 对象只生成空壳, 必填项留给校验提示用户补全 */
export const emptyDocumentValueForSchema = (node: DocumentSchemaNode): DocumentValue => {
  switch (node.type) {
    case 'string':
      return ''
    case 'number':
    case 'integer':
      return 0
    case 'boolean':
      return false
    case 'enum':
      return node.options[0]?.value ?? ''
    case 'array':
      return []
    case 'object':
      return {}
  }
}

/** 兼容旧值: schema 的 labelKey 走宿主字典, 没有时直给 label, 再兜底到键名 */
export const documentFieldLabel = (
  node: { readonly label?: string; readonly labelKey?: string },
  fallback: string,
  t: Translate
): string =>
  typeof node.labelKey === 'string'
    ? t(node.labelKey as TranslationKey)
    : (node.label ?? fallback)

/** 宿主校验问题按当前语言给出提示; 插件路径错误由调用方直接显示 message */
export const documentIssueText = (issue: DocumentIssue, t: Translate): string => {
  const detail = issue.detail ?? ''
  switch (issue.code) {
    case 'required':
      return t('pluginDocumentIssueRequired')
    case 'type':
      return t('pluginDocumentIssueType')
    case 'integer':
      return t('pluginDocumentIssueInteger')
    case 'unknown-key':
      return t('pluginDocumentIssueUnknownKey')
    case 'min-length':
      return t('pluginDocumentIssueMinLength', { min: detail })
    case 'max-length':
      return t('pluginDocumentIssueMaxLength', { max: detail })
    case 'pattern':
      return t('pluginDocumentIssuePattern')
    case 'min':
      return t('pluginDocumentIssueMin', { min: detail })
    case 'max':
      return t('pluginDocumentIssueMax', { max: detail })
    case 'enum':
      return t('pluginDocumentIssueEnum')
    case 'min-items':
      return t('pluginDocumentIssueMinItems', { min: detail })
    case 'max-items':
      return t('pluginDocumentIssueMaxItems', { max: detail })
    case 'too-large':
      return t('pluginDocumentIssueTooLarge')
    case 'not-serializable':
      return t('pluginDocumentIssueNotSerializable')
    case 'invalid-number':
      return t('pluginDocumentIssueInvalidNumber')
  }
}

/** 组件渲染所需的冻结视图; 每次 snapshot() 生成新对象 */
export type DocumentEditorSnapshot = {
  readonly schema: DocumentObjectSchema
  readonly value: DocumentValue
  readonly revision: string
  readonly dirty: boolean
  readonly issues: readonly DocumentIssue[]
  readonly invalid: boolean
  readonly saving: boolean
  readonly serverErrors: readonly DocumentPathError[]
  readonly saveFailureCode?: string
  readonly saveFailureMessage?: string
  readonly numberTexts: Readonly<Record<string, string>>
  readonly canSave: boolean
  readonly canCancel: boolean
}

/** 保存请求里交给会话的值与基线修订号 */
export type PreparedDocumentSave = {
  readonly value: DocumentValue
  readonly revision: string
}

const NUMERIC_TEXT_PATTERN = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/

/**
 * 一份已加载文档的编辑模型。
 * 改动只落草稿; 保存成功用插件返回的新修订号与值重建 baseline 并清脏;
 * 插件拒稿时保留草稿并把结构化路径错误留着显示, 取消只回退到 baseline。
 */
export class DocumentEditorModel {
  readonly schema: DocumentObjectSchema
  private baseline: DocumentValue
  private draft: DocumentValue
  private revisionValue: string
  private savingFlag = false
  private serverErrorsValue: readonly DocumentPathError[] = []
  private saveFailureCodeValue: string | undefined
  private saveFailureMessageValue: string | undefined
  private readonly numericTexts = new Map<string, string>()
  private readonly numericIssues = new Map<string, DocumentIssue>()
  private readonly listeners = new Set<() => void>()

  constructor(schema: DocumentObjectSchema, value: DocumentValue, revision: string) {
    this.schema = schema
    this.baseline = cloneDocumentValue(value)
    this.draft = cloneDocumentValue(value)
    this.revisionValue = revision
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private notify = (): void => {
    for (const listener of [...this.listeners]) {
      listener()
    }
  }

  private clearServerErrors = (): void => {
    this.serverErrorsValue = []
    this.saveFailureCodeValue = undefined
    this.saveFailureMessageValue = undefined
  }

  private clearNumericState = (): void => {
    this.numericTexts.clear()
    this.numericIssues.clear()
  }

  private hostIssues = (): DocumentIssue[] => {
    const issues = validateDocumentValue(this.schema, this.draft)
    for (const issue of this.numericIssues.values()) {
      issues.push(issue)
    }
    return issues
  }

  get revision(): string {
    return this.revisionValue
  }

  get value(): DocumentValue {
    return this.draft
  }

  snapshot = (): DocumentEditorSnapshot => {
    const issues = this.hostIssues()
    const dirty = !deepEqualDocumentValue(this.draft, this.baseline)
    const numberTexts: { [key: string]: string } = {}
    for (const [key, text] of this.numericTexts) {
      numberTexts[key] = text
    }
    return {
      schema: this.schema,
      value: this.draft,
      revision: this.revisionValue,
      dirty,
      issues,
      invalid: issues.length > 0,
      saving: this.savingFlag,
      serverErrors: this.serverErrorsValue,
      ...(this.saveFailureCodeValue === undefined ? {} : { saveFailureCode: this.saveFailureCodeValue }),
      ...(this.saveFailureMessageValue === undefined
        ? {}
        : { saveFailureMessage: this.saveFailureMessageValue }),
      numberTexts,
      canSave: dirty && !this.savingFlag && issues.length === 0,
      canCancel: dirty && !this.savingFlag,
    }
  }

  /** 改一个路径上的值; 保存中拒绝改动, 免得响应回来时把新草稿误当已保存 */
  change = (path: DocumentPath, value: DocumentValue): boolean => {
    if (this.savingFlag) {
      return false
    }
    this.draft = setDocumentValueAtPath(this.draft, path, value)
    const key = documentPathKey(path)
    this.numericTexts.delete(key)
    this.numericIssues.delete(key)
    this.clearServerErrors()
    this.notify()
    return true
  }

  /**
   * 数字输入以文本暂存: 合法数字立即写进草稿, 空串或半截输入只记一条阻塞保存的
   * invalid-number, 不改动上一个合法值, 从而不会静默保存用户没打完的内容。
   */
  setNumberText = (path: DocumentPath, text: string): boolean => {
    if (this.savingFlag) {
      return false
    }
    const key = documentPathKey(path)
    this.numericTexts.set(key, text)
    const trimmed = text.trim()
    const valid = trimmed !== '' && NUMERIC_TEXT_PATTERN.test(trimmed) && Number.isFinite(Number(trimmed))
    if (!valid) {
      this.numericIssues.set(key, { path, code: 'invalid-number' })
      this.clearServerErrors()
      this.notify()
      return false
    }
    this.numericIssues.delete(key)
    this.draft = setDocumentValueAtPath(this.draft, path, Number(trimmed))
    this.clearServerErrors()
    this.notify()
    return true
  }

  addArrayItem = (path: DocumentPath, value: DocumentValue): boolean => {
    if (this.savingFlag) {
      return false
    }
    const current = getDocumentValueAtPath(this.draft, path)
    if (current !== undefined && !Array.isArray(current)) {
      return false
    }
    const next = Array.isArray(current) ? [...current] : []
    next.push(cloneDocumentValue(value))
    this.draft = setDocumentValueAtPath(this.draft, path, next)
    this.clearNumericState()
    this.clearServerErrors()
    this.notify()
    return true
  }

  moveArrayItem = (path: DocumentPath, index: number, delta: -1 | 1): boolean => {
    if (this.savingFlag) {
      return false
    }
    const current = getDocumentValueAtPath(this.draft, path)
    if (!Array.isArray(current)) {
      return false
    }
    const target = index + delta
    if (index < 0 || index >= current.length || target < 0 || target >= current.length) {
      return false
    }
    const next = [...current]
    const moved = next[index]
    next[index] = next[target]
    next[target] = moved
    this.draft = setDocumentValueAtPath(this.draft, path, next)
    this.clearNumericState()
    this.clearServerErrors()
    this.notify()
    return true
  }

  removeArrayItem = (path: DocumentPath, index: number): boolean => {
    if (this.savingFlag) {
      return false
    }
    const current = getDocumentValueAtPath(this.draft, path)
    if (!Array.isArray(current) || index < 0 || index >= current.length) {
      return false
    }
    const next = [...current]
    next.splice(index, 1)
    this.draft = setDocumentValueAtPath(this.draft, path, next)
    this.clearNumericState()
    this.clearServerErrors()
    this.notify()
    return true
  }

  /** 清除一个可选字段或数组下标: 对象键直接删除, 数组下标连同其项移除 */
  clearValue = (path: DocumentPath): boolean => {
    if (this.savingFlag || path.length === 0) {
      return false
    }
    this.draft = deleteDocumentValueAtPath(this.draft, path)
    this.clearNumericState()
    this.clearServerErrors()
    this.notify()
    return true
  }

  /** 取消只回到 baseline, 清掉一切仅属于草稿的错误与数字文本; 不触发任何插件回调 */
  cancelChanges = (): boolean => {
    if (this.savingFlag) {
      return false
    }
    this.draft = cloneDocumentValue(this.baseline)
    this.clearNumericState()
    this.clearServerErrors()
    this.notify()
    return true
  }

  /** 保存前先做宿主校验; 不脏、非法或正在保存时返回 null, 否则置保存中并给出请求 */
  prepareSave = (): PreparedDocumentSave | null => {
    if (this.savingFlag) {
      return null
    }
    if (deepEqualDocumentValue(this.draft, this.baseline) || this.hostIssues().length > 0) {
      return null
    }
    this.savingFlag = true
    this.clearServerErrors()
    this.notify()
    return { value: cloneDocumentValue(this.draft), revision: this.revisionValue }
  }

  /** 把异步保存结果落回状态; 成功清脏并更新 revision, 失败保留草稿与路径错误 */
  applySaveOutcome = (outcome: SlotDocumentSaveOutcome): boolean => {
    this.savingFlag = false
    if (!outcome.ok) {
      this.serverErrorsValue = outcome.errors === undefined ? [] : [...outcome.errors]
      this.saveFailureCodeValue = outcome.code
      this.saveFailureMessageValue = outcome.message
      this.notify()
      return false
    }
    let nextValue = cloneDocumentValue(this.draft)
    if (outcome.value !== undefined) {
      const checked = checkDocumentValue(this.schema, outcome.value)
      if (!checked.ok) {
        this.serverErrorsValue = []
        this.saveFailureCodeValue = 'invalid-response'
        this.saveFailureMessageValue = undefined
        this.notify()
        return false
      }
      nextValue = cloneDocumentValue(checked.value)
    }
    this.baseline = nextValue
    this.draft = cloneDocumentValue(nextValue)
    this.revisionValue = outcome.revision
    this.clearNumericState()
    this.clearServerErrors()
    this.notify()
    return true
  }

  /** 导入候选值先按 schema 校验; 通过则只替换草稿(保持 baseline 与 revision 不动) */
  applyImportedValue = (
    value: unknown
  ): { readonly ok: true } | { readonly ok: false; readonly issues: readonly DocumentIssue[] } => {
    const checked = checkDocumentValue(this.schema, value)
    if (!checked.ok) {
      return { ok: false, issues: checked.issues }
    }
    this.draft = cloneDocumentValue(checked.value)
    this.clearNumericState()
    this.clearServerErrors()
    this.notify()
    return { ok: true }
  }
}
