import clsx from 'clsx'
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ChangeEvent, type MutableRefObject } from 'react'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import { Button } from '../base/Button.js'
import {
  getPluginEngine,
  slotRegistryRevision,
  subscribeSlotRegistry,
  type PageDocumentBlock,
} from '../dsc-plugin-engine/index.js'
import {
  MAX_DOCUMENT_ARRAY_ITEMS,
  documentPathKey,
  formatDocumentPath,
  type DocumentFieldSchema,
  type DocumentIssue,
  type DocumentPath,
  type DocumentPathError,
  type DocumentSchemaNode,
  type SlotDocumentExportOutcome,
  type SlotDocumentFailureCode,
  type SlotDocumentImportOutcome,
  type SlotDocumentLoadOutcome,
  type SlotDocumentSaveOutcome,
} from '../dsc-plugin-engine/pluginDocuments.js'
import {
  documentFieldLabel,
  documentIssueText,
  emptyDocumentValueForSchema,
  getDocumentValueAtPath,
  type DocumentEditorSnapshot,
} from './documentEditorState.js'
import { downloadDocumentExport, readSelectedTextFile } from './documentFile.js'
import type { SlotPageRef } from './pluginViewState.js'
import {
  SlotDocumentSession,
  type DocumentEditorTransport,
  type SlotDocumentSessionSnapshot,
} from './slotDocumentSession.js'
import type { Translate } from './pluginPageText.js'
import styles from './SlotDocumentEditor.module.css'

/**
 * 通用 document 区块的宿主编辑器。
 * schema 与值由独立异步通道取得, 这里按受限 schema 递归渲染可访问控件;
 * 所有插件文案都以 React 文本节点输出, 不注入 HTML, 不执行插件表达式。
 */

const FAILURE_KEYS: Record<SlotDocumentFailureCode, TranslationKey> = {
  'no-document': 'pluginDocumentErrorNoDocument',
  'no-provider': 'pluginDocumentErrorNoProvider',
  unsupported: 'pluginDocumentErrorUnsupported',
  'invalid-request': 'pluginDocumentErrorInvalidRequest',
  'invalid-response': 'pluginDocumentErrorInvalidResponse',
  'too-large': 'pluginDocumentErrorTooLarge',
  timeout: 'pluginDocumentErrorTimeout',
  stale: 'pluginDocumentErrorStale',
  busy: 'pluginDocumentErrorBusy',
  exception: 'pluginDocumentErrorException',
  rejected: 'pluginDocumentErrorRejected',
}

const failureText = (code: string, t: Translate): string =>
  t(FAILURE_KEYS[code as SlotDocumentFailureCode] ?? 'pluginDocumentErrorGeneric')

/** 一个页面 document 区块的会话; 页面、插件或登记表变化时重建并丢弃旧响应 */
const useSlotDocumentSession = (
  page: SlotPageRef,
  documentId: string
): {
  snapshot: SlotDocumentSessionSnapshot
  sessionRef: MutableRefObject<SlotDocumentSession | null>
} => {
  const revision = useSyncExternalStore(subscribeSlotRegistry, slotRegistryRevision)
  const [snapshot, setSnapshot] = useState<SlotDocumentSessionSnapshot>({ kind: 'loading' })
  const sessionRef = useRef<SlotDocumentSession | null>(null)
  const pluginId = page.pluginId
  const slot = page.slot
  const pageId = page.id

  useEffect(() => {
    const engine = getPluginEngine()
    const ref = { slot, id: pageId, documentId }
    const unavailable = { ok: false as const, code: 'no-provider' as const }
    const transport: DocumentEditorTransport = {
      load: (): Promise<SlotDocumentLoadOutcome> =>
        engine ? engine.loadSlotDocument(pluginId, ref) : Promise.resolve(unavailable),
      save: (request): Promise<SlotDocumentSaveOutcome> =>
        engine
          ? engine.saveSlotDocument(pluginId, {
              ...ref,
              value: request.value,
              revision: request.revision,
            })
          : Promise.resolve(unavailable),
      importText: (text): Promise<SlotDocumentImportOutcome> =>
        engine
          ? engine.importSlotDocument(pluginId, { ...ref, text })
          : Promise.resolve(unavailable),
      exportDocument: (request): Promise<SlotDocumentExportOutcome> =>
        engine
          ? engine.exportSlotDocument(pluginId, {
              ...ref,
              value: request.value,
              revision: request.revision,
              dirty: request.dirty,
            })
          : Promise.resolve(unavailable),
    }
    const session = new SlotDocumentSession(transport)
    sessionRef.current = session
    setSnapshot(session.snapshot())
    const unsubscribe = session.subscribe(() => setSnapshot(session.snapshot()))
    session.reload()
    return () => {
      unsubscribe()
      session.dispose()
      if (sessionRef.current === session) {
        sessionRef.current = null
      }
    }
  }, [pluginId, slot, pageId, documentId, revision])

  return { snapshot, sessionRef }
}

type ValueEditorProps = {
  readonly node: DocumentSchemaNode
  readonly path: DocumentPath
  readonly ariaLabel: string
  readonly controlId: string
  readonly errorId: string
  readonly labelId: string
  readonly snapshot: DocumentEditorSnapshot
  readonly sessionRef: MutableRefObject<SlotDocumentSession | null>
  readonly busy: boolean
  readonly t: Translate
}

const issuesAt = (
  snapshot: DocumentEditorSnapshot,
  path: DocumentPath
): { readonly issues: DocumentIssue[]; readonly errors: DocumentPathError[] } => {
  const key = documentPathKey(path)
  return {
    issues: snapshot.issues.filter((issue) => documentPathKey(issue.path) === key),
    errors: snapshot.serverErrors.filter((error) => documentPathKey(error.path) === key),
  }
}

const FieldProblems = ({
  issues,
  errors,
  errorId,
  t,
}: {
  issues: readonly DocumentIssue[]
  errors: readonly DocumentPathError[]
  errorId: string
  t: Translate
}) =>
  issues.length === 0 && errors.length === 0 ? null : (
    <div id={errorId} className={styles.problems}>
      {issues.map((issue, index) => (
        <div key={'host-' + index} className={styles.problem} role="alert">
          {documentIssueText(issue, t)}
        </div>
      ))}
      {errors.map((error, index) => (
        <div key={'plugin-' + index} className={styles.problem} role="alert">
          {error.message ?? error.code ?? t('pluginDocumentFieldError')}
        </div>
      ))}
    </div>
  )

/** 数组的一项: 标题行给上移/下移/删除, 内容按元素 schema 递归渲染 */
const ArrayItemEditor = ({
  node,
  path,
  index,
  length,
  arrayPath,
  snapshot,
  sessionRef,
  busy,
  t,
}: {
  node: DocumentSchemaNode
  path: DocumentPath
  index: number
  length: number
  arrayPath: DocumentPath
  snapshot: DocumentEditorSnapshot
  sessionRef: MutableRefObject<SlotDocumentSession | null>
  busy: boolean
  t: Translate
}) => {
  const baseId = useId()
  const labelId = baseId + '-label'
  const controlId = baseId + '-control'
  const errorId = baseId + '-error'
  const itemLabel = t('pluginDocumentItemLabel', { index: index + 1 })
  return (
    <div className={styles.arrayItem}>
      <div className={styles.arrayItemHead}>
        <span id={labelId} className={styles.arrayItemTitle}>
          {itemLabel}
        </span>
        <span className={styles.arrayItemActions}>
          <Button
            variant="outlined"
            size="s"
            disabled={busy || index === 0}
            onClick={() => sessionRef.current?.moveArrayItem(arrayPath, index, -1)}
          >
            {t('pluginDocumentMoveUp')}
          </Button>
          <Button
            variant="outlined"
            size="s"
            disabled={busy || index === length - 1}
            onClick={() => sessionRef.current?.moveArrayItem(arrayPath, index, 1)}
          >
            {t('pluginDocumentMoveDown')}
          </Button>
          <Button
            variant="outlined"
            size="s"
            disabled={busy}
            onClick={() => sessionRef.current?.removeArrayItem(arrayPath, index)}
          >
            {t('pluginDocumentRemoveItem')}
          </Button>
        </span>
      </div>
      <ValueEditor
        node={node}
        path={path}
        ariaLabel={itemLabel}
        controlId={controlId}
        errorId={errorId}
        labelId={labelId}
        snapshot={snapshot}
        sessionRef={sessionRef}
        busy={busy}
        t={t}
      />
    </div>
  )
}

/** 递归控件本体: 标量用原生可访问控件, 对象/数组按固定属性与元素 schema 继续展开 */
const ValueEditor = (props: ValueEditorProps) => {
  const { node, path, ariaLabel, controlId, errorId, labelId, snapshot, sessionRef, busy, t } = props
  const current = getDocumentValueAtPath(snapshot.value, path)
  const { issues, errors } = issuesAt(snapshot, path)
  const invalid = issues.length > 0 || errors.length > 0
  const describedBy = invalid ? errorId : undefined

  if (node.type === 'string') {
    const value = typeof current === 'string' ? current : ''
    return (
      <>
        {node.multiline === true ? (
          <textarea
            id={controlId}
            className={clsx(styles.input, styles.textarea)}
            rows={4}
            value={value}
            disabled={busy}
            aria-label={ariaLabel}
            aria-invalid={invalid}
            aria-describedby={describedBy}
            spellCheck={false}
            onChange={(event) => sessionRef.current?.changeValue(path, event.target.value)}
          />
        ) : (
          <input
            id={controlId}
            type="text"
            className={clsx(styles.input, invalid && styles.inputInvalid)}
            value={value}
            disabled={busy}
            aria-label={ariaLabel}
            aria-invalid={invalid}
            aria-describedby={describedBy}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => sessionRef.current?.changeValue(path, event.target.value)}
          />
        )}
        <FieldProblems issues={issues} errors={errors} errorId={errorId} t={t} />
      </>
    )
  }
  if (node.type === 'number' || node.type === 'integer') {
    const key = documentPathKey(path)
    const text =
      snapshot.numberTexts[key] ??
      (typeof current === 'number' ? String(current) : '')
    return (
      <>
        <input
          id={controlId}
          type="text"
          inputMode={node.type === 'integer' ? 'numeric' : 'decimal'}
          className={clsx(styles.input, invalid && styles.inputInvalid)}
          value={text}
          disabled={busy}
          aria-label={ariaLabel}
          aria-invalid={invalid}
          aria-describedby={describedBy}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => sessionRef.current?.setNumberText(path, event.target.value)}
        />
        <FieldProblems issues={issues} errors={errors} errorId={errorId} t={t} />
      </>
    )
  }
  if (node.type === 'boolean') {
    const checked = current === true
    return (
      <>
        <button
          id={controlId}
          type="button"
          role="switch"
          aria-checked={checked}
          aria-label={ariaLabel}
          aria-invalid={invalid}
          aria-describedby={describedBy}
          disabled={busy}
          className={clsx(styles.switch, checked && styles.switchOn)}
          onClick={() => sessionRef.current?.changeValue(path, !checked)}
        >
          <span className={styles.switchThumb} />
        </button>
        <FieldProblems issues={issues} errors={errors} errorId={errorId} t={t} />
      </>
    )
  }
  if (node.type === 'enum') {
    const value = typeof current === 'string' ? current : ''
    return (
      <>
        <select
          id={controlId}
          className={clsx(styles.input, styles.select, invalid && styles.inputInvalid)}
          value={value}
          disabled={busy}
          aria-label={ariaLabel}
          aria-invalid={invalid}
          aria-describedby={describedBy}
          onChange={(event) => {
            if (event.target.value !== '') {
              sessionRef.current?.changeValue(path, event.target.value)
            }
          }}
        >
          <option value="" disabled>
            {t('pluginDocumentSelectPlaceholder')}
          </option>
          {node.options.map((option) => (
            <option key={option.value} value={option.value}>
              {documentFieldLabel(option, option.value, t)}
            </option>
          ))}
        </select>
        <FieldProblems issues={issues} errors={errors} errorId={errorId} t={t} />
      </>
    )
  }
  if (node.type === 'array') {
    const items = Array.isArray(current) ? current : []
    const maxItems =
      node.maxItems === undefined
        ? MAX_DOCUMENT_ARRAY_ITEMS
        : Math.min(node.maxItems, MAX_DOCUMENT_ARRAY_ITEMS)
    return (
      <div role="group" aria-labelledby={labelId} className={styles.array}>
        {items.length === 0 ? (
          <div className={styles.emptyNote}>{t('pluginDocumentListEmpty')}</div>
        ) : (
          items.map((_item, index) => (
            <ArrayItemEditor
              key={index}
              node={node.items}
              path={[...path, index]}
              index={index}
              length={items.length}
              arrayPath={path}
              snapshot={snapshot}
              sessionRef={sessionRef}
              busy={busy}
              t={t}
            />
          ))
        )}
        <div className={styles.arrayAddRow}>
          <Button
            variant="outlined"
            size="s"
            disabled={busy || items.length >= maxItems}
            onClick={() => sessionRef.current?.addArrayItem(path, emptyDocumentValueForSchema(node.items))}
          >
            {t('pluginDocumentAddItem')}
          </Button>
        </div>
        <FieldProblems issues={issues} errors={errors} errorId={errorId} t={t} />
      </div>
    )
  }
  if (node.type === 'object') {
    return (
      <div role="group" aria-labelledby={labelId} className={styles.object}>
        {node.fields.map((child) => (
          <DocumentFieldEditor
            key={child.key}
            node={child}
            path={[...path, child.key]}
            snapshot={snapshot}
            sessionRef={sessionRef}
            busy={busy}
            t={t}
          />
        ))}
        <FieldProblems issues={issues} errors={errors} errorId={errorId} t={t} />
      </div>
    )
  }
  return null
}

/** 对象里的固定属性字段: 标签、说明、可选标记/清除按钮 + 递归控件 + 路径错误 */
const DocumentFieldEditor = ({
  node,
  path,
  snapshot,
  sessionRef,
  busy,
  t,
}: {
  node: DocumentFieldSchema
  path: DocumentPath
  snapshot: DocumentEditorSnapshot
  sessionRef: MutableRefObject<SlotDocumentSession | null>
  busy: boolean
  t: Translate
}) => {
  const baseId = useId()
  const labelId = baseId + '-label'
  const controlId = baseId + '-control'
  const errorId = baseId + '-error'
  const label = documentFieldLabel(node, node.key, t)
  const current = getDocumentValueAtPath(snapshot.value, path)
  const optional = node.required !== true
  const scalar =
    node.type === 'string' ||
    node.type === 'number' ||
    node.type === 'integer' ||
    node.type === 'boolean' ||
    node.type === 'enum'
  const canClear = optional && current !== undefined && !busy
  return (
    <div className={styles.field}>
      <div className={styles.fieldHead}>
        {scalar ? (
          <label id={labelId} htmlFor={controlId} className={styles.label}>
            {label}
          </label>
        ) : (
          <span id={labelId} className={styles.label}>
            {label}
          </span>
        )}
        {optional ? <span className={styles.badge}>{t('pluginDocumentOptional')}</span> : null}
        {canClear ? (
          <button
            type="button"
            className={styles.clearButton}
            onClick={() => sessionRef.current?.clearValue(path)}
          >
            {t('pluginDocumentRemoveField')}
          </button>
        ) : null}
      </div>
      {node.description ? <p className={styles.description}>{node.description}</p> : null}
      <ValueEditor
        node={node}
        path={path}
        ariaLabel={label}
        controlId={controlId}
        errorId={errorId}
        labelId={labelId}
        snapshot={snapshot}
        sessionRef={sessionRef}
        busy={busy}
        t={t}
      />
    </div>
  )
}

/** 页面区块入口: 负责装载/重试、工具条、错误汇总与文件选择 */
export const SlotDocumentEditor = ({
  page,
  block,
}: {
  page: SlotPageRef
  block: PageDocumentBlock
}) => {
  const t = useTranslate()
  const { snapshot, sessionRef } = useSlotDocumentSession(page, block.id)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [fileNotice, setFileNotice] = useState<TranslationKey | null>(null)
  const titleId = useId()
  const title =
    typeof block.labelKey === 'string'
      ? t(block.labelKey as TranslationKey)
      : (block.label ?? t('pluginDocumentDefaultLabel'))

  const onImportClick = () => {
    setFileNotice(null)
    fileInputRef.current?.click()
  }

  const onFileSelected = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) {
      return
    }
    const session = sessionRef.current
    if (!session) {
      return
    }
    setFileNotice(null)
    void readSelectedTextFile(file).then((read) => {
      if (sessionRef.current !== session) {
        return
      }
      if (!read.ok) {
        setFileNotice(
          read.code === 'too-large'
            ? 'pluginDocumentImportTooLarge'
            : read.code === 'not-text'
              ? 'pluginDocumentImportNotText'
              : 'pluginDocumentImportReadFailed'
        )
        return
      }
      void session.importText(read.text)
    })
  }

  const onExport = () => {
    const session = sessionRef.current
    if (!session) {
      return
    }
    setFileNotice(null)
    void session.exportDocument().then((outcome) => {
      if (!outcome || !outcome.ok) {
        return
      }
      if (!downloadDocumentExport(outcome)) {
        setFileNotice('pluginDocumentExportFailed')
      }
    })
  }

  return (
    <section className={styles.document} aria-labelledby={titleId}>
      <div className={styles.documentHead}>
        <h2 id={titleId} className={styles.title}>
          {title}
        </h2>
      </div>
      {snapshot.kind === 'loading' ? (
        <div className={styles.note} role="status">
          {t('pluginDocumentLoading')}
        </div>
      ) : snapshot.kind === 'failed' ? (
        <div className={styles.loadFailure}>
          <div className={styles.problem} role="alert">
            {t('pluginDocumentLoadFailed')}
            {snapshot.message ? ': ' + snapshot.message : ' (' + failureText(snapshot.code, t) + ')'}
          </div>
          <Button variant="outlined" size="s" onClick={() => sessionRef.current?.reload()}>
            {t('pluginDocumentRetry')}
          </Button>
        </div>
      ) : (
        <ReadyDocumentEditor
          snapshot={snapshot}
          sessionRef={sessionRef}
          fileInputRef={fileInputRef}
          fileNotice={fileNotice}
          onImportClick={onImportClick}
          onFileSelected={onFileSelected}
          onExport={onExport}
          t={t}
        />
      )}
    </section>
  )
}

const ReadyDocumentEditor = ({
  snapshot,
  sessionRef,
  fileInputRef,
  fileNotice,
  onImportClick,
  onFileSelected,
  onExport,
  t,
}: {
  snapshot: Extract<SlotDocumentSessionSnapshot, { kind: 'ready' }>
  sessionRef: MutableRefObject<SlotDocumentSession | null>
  fileInputRef: MutableRefObject<HTMLInputElement | null>
  fileNotice: TranslationKey | null
  onImportClick: () => void
  onFileSelected: (event: ChangeEvent<HTMLInputElement>) => void
  onExport: () => void
  t: Translate
}) => {
  const editor = snapshot.editor
  const busy = editor.saving || snapshot.importing || snapshot.exporting
  const saveDisabled = !editor.canSave || snapshot.importing || snapshot.exporting
  const cancelDisabled = !editor.canCancel || snapshot.importing || snapshot.exporting
  const operationError = snapshot.operationError
  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept=".txt,.md,.json,.yaml,.yml,.toml,.csv,.xml,text/*,application/json,application/xml,application/yaml"
        className={styles.fileInput}
        tabIndex={-1}
        aria-hidden="true"
        onChange={onFileSelected}
      />
      <div className={styles.toolbar}>
        <Button
          variant="primary"
          size="s"
          disabled={saveDisabled}
          onClick={() => void sessionRef.current?.save()}
        >
          {editor.saving ? t('pluginDocumentSaving') : t('pluginDocumentSave')}
        </Button>
        <Button
          variant="outlined"
          size="s"
          disabled={cancelDisabled}
          onClick={() => sessionRef.current?.cancel()}
        >
          {t('pluginDocumentCancel')}
        </Button>
        <Button variant="outlined" size="s" disabled={busy} onClick={onImportClick}>
          {snapshot.importing ? t('pluginDocumentImporting') : t('pluginDocumentImport')}
        </Button>
        <Button variant="outlined" size="s" disabled={busy} onClick={onExport}>
          {snapshot.exporting ? t('pluginDocumentExporting') : t('pluginDocumentExport')}
        </Button>
        <span className={styles.status} role="status">
          {editor.dirty ? t('pluginDocumentDirty') : t('pluginDocumentSaved')}
        </span>
      </div>
      {editor.saveFailureCode !== undefined || editor.saveFailureMessage !== undefined ? (
        <div className={styles.alert} role="alert">
          <strong>{t('pluginDocumentSaveFailed')}</strong>
          <span>
            {editor.saveFailureMessage ??
              (editor.saveFailureCode === undefined
                ? t('pluginDocumentSaveRejected')
                : failureText(editor.saveFailureCode, t))}
          </span>
        </div>
      ) : null}
      {operationError !== null ? (
        <div className={styles.alert} role="alert">
          <strong>
            {operationError.kind === 'import'
              ? t('pluginDocumentImportFailed')
              : t('pluginDocumentExportFailed')}
          </strong>
          {operationError.message ? <span>{operationError.message}</span> : null}
          {operationError.errors !== undefined && operationError.errors.length > 0 ? (
            <ul className={styles.errorList}>
              {operationError.errors.map((error, index) => (
                <li key={index}>
                  <code>{formatDocumentPath(error.path)}</code>{' '}
                  {error.message ?? error.code ?? t('pluginDocumentFieldError')}
                </li>
              ))}
            </ul>
          ) : null}
          {operationError.issues !== undefined && operationError.issues.length > 0 ? (
            <ul className={styles.errorList}>
              {operationError.issues.map((issue, index) => (
                <li key={index}>
                  <code>{formatDocumentPath(issue.path)}</code> {documentIssueText(issue, t)}
                </li>
              ))}
            </ul>
          ) : null}
          {operationError.message === undefined &&
          (operationError.errors === undefined || operationError.errors.length === 0) &&
          (operationError.issues === undefined || operationError.issues.length === 0) &&
          operationError.code !== undefined ? (
            <span>{failureText(operationError.code, t)}</span>
          ) : null}
        </div>
      ) : null}
      {fileNotice !== null ? (
        <div className={styles.alert} role="alert">
          {t(fileNotice)}
        </div>
      ) : null}
      {editor.issues.length > 0 || editor.serverErrors.length > 0 ? (
        <div className={styles.errorSummary} role="alert">
          <div>{t('pluginDocumentInvalid')}</div>
          <ul className={styles.errorList}>
            {editor.issues.map((issue, index) => (
              <li key={'host-' + index}>
                <code>{formatDocumentPath(issue.path)}</code> {documentIssueText(issue, t)}
              </li>
            ))}
            {editor.serverErrors.map((error, index) => (
              <li key={'plugin-' + index}>
                <code>{formatDocumentPath(error.path)}</code>{' '}
                {error.message ?? error.code ?? t('pluginDocumentFieldError')}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className={styles.fields}>
        {editor.schema.fields.map((field) => (
          <DocumentFieldEditor
            key={field.key}
            node={field}
            path={[field.key]}
            snapshot={editor}
            sessionRef={sessionRef}
            busy={busy}
            t={t}
          />
        ))}
      </div>
    </>
  )
}
