import { useTranslate } from '../../i18n/index.js'
import clsx from 'clsx'
import { getFileViewType } from '../../services/attachments.js'
import { memo, useLayoutEffect, useRef, useState } from 'react'
import { useIsMobile } from '../../app/viewport.js'
import { IconEditOutline16 } from '../base/icons.js'
import { editMessage, retryUpload } from '../../services/chat/store.js'
import { stopReadAloud } from '../../services/speech/readAloud.js'
import type { UserMessage as UserMessageType } from '../../services/chat/types.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { showToast } from '../base/toastState.js'
import { ensureChatCredentials } from '../settings/settingsDialogState.js'
import { isChatProviderRouteActive, useSettings } from '../../services/settings.js'
import {
  BranchSwitcher,
  type MessageVersions,
  type SelectMessageVersion,
} from './BranchSwitcher.js'
import { MessageFile } from './MessageFile.js'
import { CopyButton } from './CopyButton.js'
import { ContextMenu, useContextMenu } from '../base/ContextMenu.js'
import { usePluginMenuItems } from '../plugins/pluginContextMenu.js'
import { MessageActionRowButtons, MessagePluginCards } from '../plugins/SlotSurfaces.js'
import { useRefreshableSlotEntries } from '../plugins/useRefreshableSlotEntries.js'
import { useSlotHostContext } from '../plugins/useSlotHostContext.js'
import { messageActionRows, messageUserActionRows } from '../plugins/slotProjection.js'
import { copyText as copyToClipboard } from '../../utils/clipboard.js'
import styles from './UserMessage.module.css'

export const UserMessage = memo(function UserMessage({
  sessionId,
  message,
  retryUploadId,
  isFirst,
  isLast,
  busy,
  versions,
  onSelectVersion,
}: {
  sessionId: string
  message: UserMessageType
  /** 回答因补传附件失败可重试时为该回答 id */
  retryUploadId: string | null
  isFirst: boolean
  isLast: boolean
  busy: boolean
  versions: MessageVersions
  onSelectVersion: SelectMessageVersion
}) {
  const t = useTranslate()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(message.content)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const sendingRef = useRef(false)
  const isMobile = useIsMobile()
  const canSend = !busy && (draft.trim() !== '' || message.files.length > 0)
  const slotContext = useSlotHostContext({ messageRole: 'user', isLastMessage: isLast })
  const contextMenu = useContextMenu()
  const entries = useRefreshableSlotEntries(['message.actions', 'message.user-actions'], {
    when: slotContext,
    enabled: !editing,
    accept: (entry) =>
      entry.descriptor.slot === 'message.user-actions' ||
      (entry.descriptor.slot === 'message.actions' &&
        (entry.descriptor.key ?? 'assistant') === 'user'),
  })
  const pluginDispatchRows = messageActionRows(entries, t, 'user', slotContext)
  const pluginUserActionRows = messageUserActionRows(entries, t, slotContext)
  const pluginMenuItems = usePluginMenuItems('message', message.id, {
    messageRole: 'user',
    isLastMessage: isLast,
  }, contextMenu.point !== null)

  useLayoutEffect(() => {
    const textarea = textareaRef.current
    if (editing && textarea) {
      textarea.style.height = 'auto'
      textarea.style.height = `${Math.min(textarea.scrollHeight, 202)}px`
    }
  }, [editing, draft])

  const sendEdit = async () => {
    if (!canSend || sendingRef.current) {
      return
    }
    // 供应端点模式不改写带附件的历史提问：重新发送会被端点拒绝，也不能退回 DeepSeek 上传
    if (
      message.files.length > 0 &&
      isChatProviderRouteActive(useSettings.getState().chatProvider)
    ) {
      showToast({ key: 'replyProviderAttachmentUnsupported' })
      return
    }
    sendingRef.current = true
    try {
      if ((await ensureChatCredentials()) && editMessage(sessionId, message.id, draft.trim())) {
        stopReadAloud()
        setEditing(false)
      }
    } finally {
      sendingRef.current = false
    }
  }

  return (
    <div
      className={clsx(styles.container, isFirst && styles.isFirst)}
      onContextMenu={editing ? undefined : contextMenu.open}
    >
      {message.files.length > 0 ? (
        <div
          className={clsx(
            styles.files,
            // 与消息侧门控一致：按后缀判型，缩略图与文件混排时缩小图片
            message.files.some((file) => !getFileViewType(file.name).startsWith('image/')) &&
              styles.filesWithDocuments
          )}
        >
          {message.files.map((file) => (
            <MessageFile
              key={file.id}
              file={file}
              onRetry={retryUploadId ? () => retryUpload(sessionId, retryUploadId) : null}
            />
          ))}
        </div>
      ) : null}
      {editing ? (
        <div className={styles.editor}>
          <textarea
            ref={textareaRef}
            className={styles.textarea}
            aria-label={t('editMessage')}
            autoFocus
            rows={1}
            value={draft}
            disabled={busy}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) {
                return
              }
              if (event.key === 'Escape') {
                setEditing(false)
              } else if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !isMobile) {
                event.preventDefault()
                void sendEdit()
              }
            }}
          />
          <div className={styles.editorActions}>
            <Button size="s" variant="outlined" onClick={() => setEditing(false)}>
              {t('cancel')}
            </Button>
            <Button
              size="s"
              disabled={!canSend}
              onClick={() => {
                void sendEdit()
              }}
            >
              {t('send')}
            </Button>
          </div>
        </div>
      ) : (
        <>
          {message.content ? <div className={styles.bubble}>{message.content}</div> : null}
          <MessagePluginCards messageId={message.id} role="user" isLast={isLast} />
          <div className={styles.bottom}>
            <div className={clsx(styles.actions, isLast && styles.alwaysShow)}>
              {message.content ? <CopyButton text={message.content} /> : null}
              <IconButton
                icon={<IconEditOutline16 />}
                tooltip={t('editMessage')}
                tooltipPlacement="bottom"
                disabled={busy}
                onClick={() => {
                  setDraft(message.content)
                  setEditing(true)
                }}
              />
              {pluginDispatchRows.length > 0 ? (
                <MessageActionRowButtons
                  messageId={message.id}
                  rows={pluginDispatchRows}
                  message={{ role: 'user', isLastMessage: isLast }}
                />
              ) : null}
              {pluginUserActionRows.length > 0 ? (
                <MessageActionRowButtons
                  messageId={message.id}
                  rows={pluginUserActionRows}
                  message={{ role: 'user', isLastMessage: isLast }}
                  slot="message.user-actions"
                />
              ) : null}
            </div>
            <BranchSwitcher versions={versions} disabled={busy} onSelect={onSelectVersion} />
          </div>
        </>
      )}
      {contextMenu.point ? (
        <ContextMenu
          point={contextMenu.point}
          items={[
            ...(message.content
              ? [
                  {
                    key: 'copy',
                    label: t('copy'),
                    onSelect: () => {
                      void copyToClipboard(message.content).then((ok) => {
                        if (!ok) {
                          showToast({ key: 'copyFailed' })
                        }
                      })
                    },
                  },
                ]
              : []),
            ...pluginMenuItems,
          ]}
          onClose={contextMenu.close}
        />
      ) : null}
    </div>
  )
})
