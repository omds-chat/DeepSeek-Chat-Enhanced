import type {
  DocumentIssue,
  DocumentPathError,
  DocumentValue,
  SlotDocumentExportOutcome,
  SlotDocumentFailureCode,
  SlotDocumentImportOutcome,
  SlotDocumentLoadOutcome,
  SlotDocumentSaveOutcome,
} from '../dsc-plugin-engine/pluginDocuments.js'
import {
  DocumentEditorModel,
  cloneDocumentValue,
  type DocumentEditorSnapshot,
  type PreparedDocumentSave,
} from './documentEditorState.js'

/**
 * 文档会话的纯异步编排: 装载/重试、保存、导入文本、导出取回与清理。
 * 用 epoch 与编辑器身份挡住竞态: 页面切换或重新装载后, 旧回调的迟到结果不再写回。
 * 不依赖 React 与 DOM, 文件读取与下载等浏览器动作由组件/helper 完成。
 */

export type DocumentEditorTransport = {
  load(): Promise<SlotDocumentLoadOutcome>
  save(request: PreparedDocumentSave): Promise<SlotDocumentSaveOutcome>
  importText(text: string): Promise<SlotDocumentImportOutcome>
  exportDocument(request: {
    readonly value: DocumentValue
    readonly revision: string
    readonly dirty: boolean
  }): Promise<SlotDocumentExportOutcome>
}

export type DocumentSessionFailure = {
  readonly code: SlotDocumentFailureCode | 'exception'
  readonly message?: string
}

/** 导入/导出这类会话级操作的失败; 保存失败存在编辑器的 serverErrors 与 saveFailureCode 里 */
export type DocumentOperationError = {
  readonly kind: 'import' | 'export'
  readonly code?: string
  readonly message?: string
  readonly errors?: readonly DocumentPathError[]
  readonly issues?: readonly DocumentIssue[]
}

export type SlotDocumentSessionSnapshot =
  | { readonly kind: 'loading' }
  | ({ readonly kind: 'failed' } & DocumentSessionFailure)
  | {
      readonly kind: 'ready'
      readonly editor: DocumentEditorSnapshot
      readonly importing: boolean
      readonly exporting: boolean
      readonly operationError: DocumentOperationError | null
    }

const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

const exceptionFailure = (error: unknown): DocumentSessionFailure => ({
  code: 'exception',
  message: describeError(error),
})

/**
 * 一个已挂载文档区块的会话。
 * reload() 开始一次装载; 每次 reload、dispose 都递增 epoch, 旧装载与旧保存的响应被丢弃。
 */
export class SlotDocumentSession {
  private readonly transport: DocumentEditorTransport
  private readonly listeners = new Set<() => void>()
  private disposed = false
  private epoch = 0
  private editor: DocumentEditorModel | null = null
  private unsubscribeEditor: (() => void) | null = null
  private phase: 'loading' | 'failed' | 'ready' = 'loading'
  private failureValue: DocumentSessionFailure | null = null
  private importingValue = false
  private exportingValue = false
  private operationErrorValue: DocumentOperationError | null = null
  private snapshotValue: SlotDocumentSessionSnapshot = { kind: 'loading' }

  constructor(transport: DocumentEditorTransport) {
    this.transport = transport
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  snapshot = (): SlotDocumentSessionSnapshot => this.snapshotValue

  private refresh = (): void => {
    if (this.disposed) {
      return
    }
    if (this.phase === 'loading') {
      this.snapshotValue = { kind: 'loading' }
    } else if (this.phase === 'failed' || !this.editor) {
      const failure = this.failureValue ?? { code: 'exception' }
      this.snapshotValue = { kind: 'failed', ...failure }
    } else {
      this.snapshotValue = {
        kind: 'ready',
        editor: this.editor.snapshot(),
        importing: this.importingValue,
        exporting: this.exportingValue,
        operationError: this.operationErrorValue,
      }
    }
    for (const listener of [...this.listeners]) {
      listener()
    }
  }

  private detachEditor = (): void => {
    this.unsubscribeEditor?.()
    this.unsubscribeEditor = null
    this.editor = null
  }

  private isCurrent = (epoch: number, editor: DocumentEditorModel | null): boolean =>
    !this.disposed && epoch === this.epoch && editor !== null && this.editor === editor

  /** 开始(或重试)一次装载; 重新装载会丢弃当前会话里的草稿与所有旧响应 */
  reload = (): void => {
    if (this.disposed) {
      return
    }
    const epoch = ++this.epoch
    this.detachEditor()
    this.phase = 'loading'
    this.failureValue = null
    this.importingValue = false
    this.exportingValue = false
    this.operationErrorValue = null
    this.refresh()
    let pending: Promise<SlotDocumentLoadOutcome>
    try {
      pending = this.transport.load()
    } catch (error) {
      this.phase = 'failed'
      this.failureValue = exceptionFailure(error)
      this.refresh()
      return
    }
    void pending
      .then((outcome) => {
        if (this.disposed || epoch !== this.epoch) {
          return
        }
        if (!outcome.ok) {
          this.phase = 'failed'
          this.failureValue = { code: outcome.code, ...(outcome.message === undefined ? {} : { message: outcome.message }) }
          this.refresh()
          return
        }
        const editor = new DocumentEditorModel(outcome.schema, outcome.value, outcome.revision)
        this.editor = editor
        this.unsubscribeEditor = editor.subscribe(this.refresh)
        this.phase = 'ready'
        this.failureValue = null
        this.refresh()
      })
      .catch((error: unknown) => {
        if (this.disposed || epoch !== this.epoch) {
          return
        }
        this.phase = 'failed'
        this.failureValue = exceptionFailure(error)
        this.refresh()
      })
  }

  /** 保存当前草稿; 不脏/非法/保存中返回 null, 与编辑器的前置校验同源 */
  save = async (): Promise<SlotDocumentSaveOutcome | null> => {
    const editor = this.editor
    if (this.disposed || this.phase !== 'ready' || !editor) {
      return null
    }
    const prepared = editor.prepareSave()
    if (!prepared) {
      return null
    }
    const epoch = this.epoch
    let outcome: SlotDocumentSaveOutcome
    try {
      outcome = await this.transport.save(prepared)
    } catch (error) {
      outcome = { ok: false, code: 'exception', message: describeError(error) }
    }
    if (!this.isCurrent(epoch, editor)) {
      return null
    }
    if (outcome.ok) {
      this.operationErrorValue = null
    }
    editor.applySaveOutcome(outcome)
    return outcome
  }

  /** 取消只回退到 baseline; 保存中不可取消 */
  cancel = (): boolean => {
    const editor = this.editor
    if (this.disposed || !editor) {
      return false
    }
    if (editor.snapshot().saving) {
      return false
    }
    this.operationErrorValue = null
    const reverted = editor.cancelChanges()
    if (reverted) {
      this.refresh()
    }
    return reverted
  }

  /** 可编辑的前提: 已就绪且不在导入/导出中; 保存中由编辑器自己拒绝改动 */
  private editable = (): DocumentEditorModel | null => {
    if (
      this.disposed ||
      this.phase !== 'ready' ||
      !this.editor ||
      this.importingValue ||
      this.exportingValue
    ) {
      return null
    }
    return this.editor
  }

  changeValue = (path: Parameters<DocumentEditorModel['change']>[0], value: Parameters<DocumentEditorModel['change']>[1]): boolean => {
    const editor = this.editable()
    if (!editor) {
      return false
    }
    this.operationErrorValue = null
    return editor.change(path, value)
  }

  setNumberText = (path: Parameters<DocumentEditorModel['setNumberText']>[0], text: string): boolean => {
    const editor = this.editable()
    if (!editor) {
      return false
    }
    this.operationErrorValue = null
    return editor.setNumberText(path, text)
  }

  addArrayItem = (path: Parameters<DocumentEditorModel['addArrayItem']>[0], value: Parameters<DocumentEditorModel['addArrayItem']>[1]): boolean => {
    const editor = this.editable()
    if (!editor) {
      return false
    }
    this.operationErrorValue = null
    return editor.addArrayItem(path, value)
  }

  moveArrayItem = (path: Parameters<DocumentEditorModel['moveArrayItem']>[0], index: number, delta: -1 | 1): boolean => {
    const editor = this.editable()
    if (!editor) {
      return false
    }
    this.operationErrorValue = null
    return editor.moveArrayItem(path, index, delta)
  }

  removeArrayItem = (path: Parameters<DocumentEditorModel['removeArrayItem']>[0], index: number): boolean => {
    const editor = this.editable()
    if (!editor) {
      return false
    }
    this.operationErrorValue = null
    return editor.removeArrayItem(path, index)
  }

  clearValue = (path: Parameters<DocumentEditorModel['clearValue']>[0]): boolean => {
    const editor = this.editable()
    if (!editor) {
      return false
    }
    this.operationErrorValue = null
    return editor.clearValue(path)
  }

  /** 把用户选中的文本交给插件解析; 成功只替换草稿, 失败保留当前草稿并给路径错误 */
  importText = async (text: string): Promise<SlotDocumentImportOutcome | null> => {
    const editor = this.editor
    if (this.disposed || this.phase !== 'ready' || !editor) {
      return null
    }
    if (this.importingValue || editor.snapshot().saving) {
      return null
    }
    const epoch = this.epoch
    this.importingValue = true
    this.operationErrorValue = null
    this.refresh()
    let outcome: SlotDocumentImportOutcome
    try {
      outcome = await this.transport.importText(text)
    } catch (error) {
      outcome = { ok: false, code: 'exception', message: describeError(error) }
    }
    if (!this.isCurrent(epoch, editor)) {
      return null
    }
    this.importingValue = false
    if (!outcome.ok) {
      this.operationErrorValue = {
        kind: 'import',
        code: outcome.code,
        ...(outcome.message === undefined ? {} : { message: outcome.message }),
        ...(outcome.errors === undefined ? {} : { errors: outcome.errors }),
      }
      this.refresh()
      return outcome
    }
    const applied = editor.applyImportedValue(outcome.value)
    if (!applied.ok) {
      this.operationErrorValue = {
        kind: 'import',
        code: 'invalid-response',
        issues: applied.issues,
      }
    } else {
      this.operationErrorValue = null
    }
    this.refresh()
    return outcome
  }

  /** 向插件取回导出的完整内容; 成功原样返回(文件名清洗与下载在 helper 里) */
  exportDocument = async (): Promise<SlotDocumentExportOutcome | null> => {
    const editor = this.editor
    if (this.disposed || this.phase !== 'ready' || !editor) {
      return null
    }
    if (this.exportingValue) {
      return null
    }
    const epoch = this.epoch
    const current = editor.snapshot()
    this.exportingValue = true
    this.operationErrorValue = null
    this.refresh()
    let outcome: SlotDocumentExportOutcome
    try {
      outcome = await this.transport.exportDocument({
        value: cloneDocumentValue(current.value),
        revision: current.revision,
        dirty: current.dirty,
      })
    } catch (error) {
      outcome = { ok: false, code: 'exception', message: describeError(error) }
    }
    if (!this.isCurrent(epoch, editor)) {
      return null
    }
    this.exportingValue = false
    if (!outcome.ok) {
      this.operationErrorValue = {
        kind: 'export',
        code: outcome.code,
        ...(outcome.message === undefined ? {} : { message: outcome.message }),
        ...(outcome.errors === undefined ? {} : { errors: outcome.errors }),
      }
      this.refresh()
      return outcome
    }
    this.operationErrorValue = null
    this.refresh()
    return outcome
  }

  /** 撤销订阅与编辑器; 之后任何在途响应都因 epoch 与 editor 校验被丢弃 */
  dispose = (): void => {
    if (this.disposed) {
      return
    }
    this.disposed = true
    this.epoch += 1
    this.detachEditor()
    this.listeners.clear()
  }
}
