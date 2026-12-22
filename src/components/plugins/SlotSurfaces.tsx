import { useTranslate } from '../../i18n/index.js'
import type { NoticeLevel } from '../dsc-plugin-engine/index.js'
import { useSlotRegistry } from './useSlotRegistry.js'
import { useRefreshableSlotEntries } from './useRefreshableSlotEntries.js'
import { useSlotHostContext } from './useSlotHostContext.js'
import {
  composerNoticeRows,
  composerToolbarRows,
  conversationHeaderActionRows,
  messageCardRows,
  overlayNoticeGroups,
  type MessageCardRow,
} from './slotProjection.js'
import {
  dispatchActionRow,
  dispatchMessageAction,
  type MessageActionTarget,
} from './slotActions.js'
import type { MessageDispatchKey } from '../dsc-plugin-engine/index.js'
import styles from './PluginSlots.module.css'

/**
 * 输入区与全局面板的非页面型槽位渲染:
 * composer.notice 是输入框上方的通知条(颜色随 tone), composer.toolbar 是输入框下方工具条里的按钮,
 * overlay.notice 是右上角的通知栈(按插件分组, 同一插件的多条通知合成一张卡片)。
 * 会话页头动作与消息卡片也在这里渲染. 没有登记或 when 不命中时整块不渲染;
 * 按钮点击经 ui:slot-action 回调插件.
 */

/** 通知强度到样式类; 三个槽位共用同一套颜色语义 */
const levelClass = (level: NoticeLevel): string =>
  level === 'warning' ? styles.warning : level === 'error' ? styles.error : styles.info

/** 输入框上方的通知条; 一条登记一项 */
export const ComposerNotices = () => {
  const t = useTranslate()
  const context = useSlotHostContext()
  const entries = useRefreshableSlotEntries(['composer.notice'], { when: context })
  const rows = composerNoticeRows(entries, t, context)
  if (rows.length === 0) {
    return null
  }
  return (
    <div className={styles.noticeStack} role="status" aria-live="polite">
      {rows.map((row) => (
        <div key={row.key} className={styles.notice + ' ' + levelClass(row.level)}>
          {row.text}
        </div>
      ))}
    </div>
  )
}

/** 输入框下方工具条里的插件按钮; 左右分开渲染, 缺省 side 落在右侧 */
export const ComposerToolbar = ({ side }: { side: 'left' | 'right' }) => {
  const t = useTranslate()
  const context = useSlotHostContext()
  const entries = useRefreshableSlotEntries(['composer.toolbar'], {
    when: context,
    accept: (entry) =>
      entry.descriptor.slot === 'composer.toolbar' && (entry.descriptor.side ?? 'right') === side,
  })
  const rows = composerToolbarRows(entries, t, context, side)
  if (rows.length === 0) {
    return null
  }
  return (
    <div className={styles.toolbarGroup} role="group" aria-label={t('composerPluginToolbarLabel')}>
      {rows.map((row) => (
        <button
          key={row.key}
          type="button"
          className={styles.toolbarButton}
          title={row.label}
          onClick={() => dispatchActionRow(row, 'composer.toolbar')}
        >
          <span className={styles.toolbarLabel}>{row.label}</span>
        </button>
      ))}
    </div>
  )
}

/** 会话页头的插件动作按钮 */
export const ConversationHeaderActions = () => {
  const t = useTranslate()
  const context = useSlotHostContext()
  const entries = useRefreshableSlotEntries(['conversation.header.actions'], { when: context })
  const rows = conversationHeaderActionRows(entries, t, context)
  if (rows.length === 0) {
    return null
  }
  return (
    <div className={styles.headerActions} role="group" aria-label={t('conversationHeaderActionsLabel')}>
      {rows.map((row) => (
        <button
          key={row.key}
          type="button"
          className={styles.toolbarButton}
          title={row.label}
          onClick={() => dispatchActionRow(row, 'conversation.header.actions')}
        >
          <span className={styles.toolbarLabel}>{row.label}</span>
        </button>
      ))}
    </div>
  )
}

/** 全局面板通知栈; 按插件分组, 每组一张悬浮卡片 */
export const PluginNoticeStack = () => {
  const t = useTranslate()
  const { plugins } = useSlotRegistry()
  const context = useSlotHostContext()
  const entries = useRefreshableSlotEntries(['overlay.notice'], { when: context })
  const groups = overlayNoticeGroups(entries, plugins, t, context)
  if (groups.length === 0) {
    return null
  }
  return (
    <div className={styles.overlayStack} role="status" aria-live="polite">
      {groups.map((group) => (
        <div key={group.pluginId} className={styles.overlayCard}>
          <div className={styles.overlayGroupHead}>
            {t('overlayPluginNoticesLabel') + ' · ' + group.pluginName}
          </div>
          {group.items.map((row) => (
            <div key={row.key} className={styles.overlayRow}>
              <span
                className={
                  styles.overlayDot +
                  (row.level === 'warning'
                    ? ' ' + styles.overlayDotWarning
                    : row.level === 'error'
                      ? ' ' + styles.overlayDotError
                      : '')
                }
              />
              <span>{row.text}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

/** 消息底部的插件操作行; itemKey 带消息 id */
export const MessageActionRowButtons = ({
  messageId,
  rows,
  message,
  slot = 'message.actions',
}: {
  messageId: string
  rows: readonly { key: string; pluginId: string; id: string; actionId: string; label: string }[]
  message: MessageActionTarget
  slot?: 'message.actions' | 'message.user-actions' | 'message.card'
}) => (
  <>
    {rows.map((row) => (
      <button
        key={row.key}
        type="button"
        className={styles.messageActionButton}
        onClick={() => dispatchMessageAction(row, messageId, message, slot)}
      >
        {row.label}
      </button>
    ))}
  </>
)

/** 挂在对应角色消息上的受限卡片: 标题、正文、可选动作 */
export const MessagePluginCards = ({
  messageId,
  role,
  isLast,
}: {
  messageId: string
  role: MessageDispatchKey
  isLast: boolean
}) => {
  const t = useTranslate()
  const context = useSlotHostContext({ messageRole: role, isLastMessage: isLast })
  const entries = useRefreshableSlotEntries(['message.card'], {
    when: context,
    accept: (entry) => entry.descriptor.slot === 'message.card' && entry.descriptor.key === role,
  })
  const cards = messageCardRows(entries, t, role, context)
  if (cards.length === 0) {
    return null
  }
  return (
    <div className={styles.messageCards}>
      {cards.map((card) => (
        <MessagePluginCard
          key={card.key}
          messageId={messageId}
          card={card}
          message={{ role, isLastMessage: isLast }}
        />
      ))}
    </div>
  )
}

const MessagePluginCard = ({
  messageId,
  card,
  message,
}: {
  messageId: string
  card: MessageCardRow
  message: MessageActionTarget
}) => (
  <div className={styles.messageCard}>
    <div className={styles.messageCardTitle}>{card.title}</div>
    {card.text === '' ? null : <div className={styles.messageCardText}>{card.text}</div>}
    {card.actions.length === 0 ? null : (
      <div className={styles.messageCardActions}>
        <MessageActionRowButtons
          messageId={messageId}
          rows={card.actions}
          message={message}
          slot="message.card"
        />
      </div>
    )}
  </div>
)
