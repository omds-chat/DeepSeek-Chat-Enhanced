import { useTranslate } from '../../i18n/index.js'
import clsx from 'clsx'
import { memo } from 'react'
import { IconRefreshOutline16, IconWarningOutline16 } from '../base/icons.js'
import { describeReply } from '../../services/chat/describe.js'
import { canContinueProviderReply } from '../../services/chat/providerChat.js'
import { canContinueReply } from '../../services/chat/reply.js'
import { continueReply, regenerateReply } from '../../services/chat/store.js'
import { stopReadAloud } from '../../services/speech/readAloud.js'
import { copyText as copyToClipboard } from '../../utils/clipboard.js'
import { showToast } from '../base/toastState.js'
import type { AssistantMessage as AssistantMessageType } from '../../services/chat/types.js'
import { openSettings } from '../settings/settingsDialogState.js'
import { IconButton } from '../base/IconButton.js'
import { Button } from '../base/Button.js'
import { Markdown } from '../markdown/Markdown.js'
import { SiteThumbnails } from '../search/SiteLogo.js'
import {
  isSearchPanelOpen,
  SEARCH_PANEL_ID,
  toggleSearchPanel,
  useSearchPanel,
} from '../search/searchPanelState.js'
import { ReadAloudButton } from './ReadAloudButton.js'
import { CopyButton } from './CopyButton.js'
import { ReplyArea } from './ReplyArea.js'
import { useReplyView } from './useReplyView.js'
import {
  BranchSwitcher,
  type MessageVersions,
  type SelectMessageVersion,
} from './BranchSwitcher.js'
import { ContextMenu, useContextMenu } from '../base/ContextMenu.js'
import { usePluginMenuItems } from '../plugins/pluginContextMenu.js'
import { MessageActionRowButtons, MessagePluginCards } from '../plugins/SlotSurfaces.js'
import { useRefreshableSlotEntries } from '../plugins/useRefreshableSlotEntries.js'
import { useSlotHostContext } from '../plugins/useSlotHostContext.js'
import { messageActionRows } from '../plugins/slotProjection.js'
import styles from './AssistantMessage.module.css'

const TOP_UP_URL = 'https://platform.deepseek.com/top_up'

export const AssistantMessage = memo(function AssistantMessage({
  sessionId,
  message,
  isLast,
  streaming,
  busy,
  versions,
  onSelectVersion,
}: {
  sessionId: string
  message: AssistantMessageType
  isLast: boolean
  streaming: boolean
  busy: boolean
  versions: MessageVersions
  onSelectVersion: SelectMessageVersion
}) {
  const t = useTranslate()
  const view = useReplyView(message, streaming)
  const panelEntry = useSearchPanel((state) => state.entry)
  const notice = streaming ? null : describeReply(message)
  // 内置直连的安全拒绝按协议丢弃正文；供应端点的 content_filter 只作提示并保留已到达正文。
  const refused = message.stopReason === 'refusal' && message.provider === undefined
  const answer = refused ? null : view.answer
  const responseText = [answer?.text, notice?.presentation === 'response' ? notice.text : null]
    .filter(Boolean)
    .join('\n\n')
  const copyText = responseText || notice?.text
  const waiting = streaming && view.steps.length === 0 && !view.answer && !message.thinking
  const canContinue =
    message.provider !== undefined ? canContinueProviderReply(message) : canContinueReply(message)
  const summaryEntry = `${message.id}-summary`
  const summaryOpen = isSearchPanelOpen(panelEntry, summaryEntry)
  // 插件登记的消息操作行按钮与右键菜单项; 载荷的 itemKey 带消息 id
  const slotContext = useSlotHostContext({ messageRole: 'assistant', isLastMessage: isLast })
  const contextMenu = useContextMenu()
  const entries = useRefreshableSlotEntries(['message.actions'], {
    when: slotContext,
    enabled: !streaming,
    accept: (entry) =>
      entry.descriptor.slot === 'message.actions' &&
      (entry.descriptor.key ?? 'assistant') === 'assistant',
  })
  const pluginActionRows = messageActionRows(entries, t, 'assistant', slotContext)
  const pluginMenuItems = usePluginMenuItems('message', message.id, {
    messageRole: 'assistant',
    isLastMessage: isLast,
  }, contextMenu.point !== null)
  return (
    <div className={styles.message} onContextMenu={contextMenu.open}>
      {refused ? null : (
        <ReplyArea
          message={message}
          view={view}
          streaming={streaming}
          hasResponse={!!responseText}
        />
      )}
      {answer ? (
        <Markdown
          className="ds-assistant-message-main-content"
          content={answer.markdown}
          loading={streaming}
          cacheKey={message.id}
          disableLink={false}
          sources={view.sources}
        />
      ) : null}
      {waiting ? (
        <div className={styles.waiting}>
          {[0, 1, 2].map((index) => (
            <span key={index} className={styles.waitingDot} />
          ))}
        </div>
      ) : null}
      {notice?.presentation === 'response' ? (
        <Markdown
          className="ds-assistant-message-main-content"
          content={notice.text}
          loading={false}
          cacheKey={`${message.id}-template`}
          disableLink={false}
        />
      ) : notice ? (
        <div className={styles.notice}>
          <IconWarningOutline16 />
          <span>
            {notice.text}
            {notice.action === 'apiKey' ? (
              <>
                {' '}
                <button
                  type="button"
                  className={styles.noticeAction}
                  onClick={() => openSettings('model')}
                >
                  {t('changeApiKey')}
                </button>
              </>
            ) : null}
            {notice.action === 'topUp' ? (
              <>
                {' '}
                <a
                  className={styles.noticeAction}
                  href={TOP_UP_URL}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t('topUp')}
                </a>
              </>
            ) : null}
          </span>
        </div>
      ) : null}
      <MessagePluginCards messageId={message.id} role="assistant" isLast={isLast} />
      {!streaming && !refused && view.searchResults.length > 0 ? (
        <button
          type="button"
          className={clsx(styles.summary, summaryOpen && styles.summaryActive)}
          aria-expanded={summaryOpen}
          aria-controls={summaryOpen ? SEARCH_PANEL_ID : undefined}
          onClick={() => toggleSearchPanel(summaryEntry, view.searchResults)}
        >
          <SiteThumbnails sources={view.searchResults} />
          <span>
            {t(
              view.searchResults.length === 1 ? 'messageSearchSummary' : 'messageSearchSummaries',
              { count: view.searchResults.length }
            )}
          </span>
        </button>
      ) : null}
      {streaming ? null : (
        <div className={styles.bottom}>
          <BranchSwitcher versions={versions} disabled={busy} onSelect={onSelectVersion} />
          <div className={clsx(styles.actions, isLast && styles.alwaysShow)}>
            {copyText ? <CopyButton text={copyText} /> : null}
            {responseText && !refused ? (
              <ReadAloudButton messageId={message.id} text={responseText} />
            ) : null}
            <IconButton
              icon={<IconRefreshOutline16 />}
              tooltip={t('regenerate')}
              tooltipPlacement="bottom"
              disabled={busy || refused}
              onClick={() => {
                stopReadAloud()
                regenerateReply(sessionId, message.id)
              }}
            />
            {pluginActionRows.length > 0 ? (
              <MessageActionRowButtons
                messageId={message.id}
                rows={pluginActionRows}
                message={{ role: 'assistant', isLastMessage: isLast }}
              />
            ) : null}
          </div>
          {isLast && canContinue ? (
            <Button
              variant="outlined"
              size="s"
              className={styles.continueButton}
              disabled={busy}
              title={message.provider !== undefined ? t('continueProviderHint') : undefined}
              onClick={() => {
                stopReadAloud()
                continueReply(sessionId, message.id)
              }}
            >
              {t('continueGenerating')}
            </Button>
          ) : null}
        </div>
      )}
      {contextMenu.point ? (
        <ContextMenu
          point={contextMenu.point}
          items={[
            ...(copyText
              ? [
                  {
                    key: 'copy',
                    label: t('copy'),
                    onSelect: () => {
                      void copyToClipboard(copyText).then((ok) => {
                        if (!ok) {
                          showToast({ key: 'copyFailed' })
                        }
                      })
                    },
                  },
                ]
              : []),
            ...(streaming || busy || refused
              ? []
              : [
                  {
                    key: 'regenerate',
                    label: t('regenerate'),
                    icon: <IconRefreshOutline16 />,
                    onSelect: () => {
                      stopReadAloud()
                      regenerateReply(sessionId, message.id)
                    },
                  },
                ]),
            ...pluginMenuItems,
          ]}
          onClose={contextMenu.close}
        />
      ) : null}
    </div>
  )
})
