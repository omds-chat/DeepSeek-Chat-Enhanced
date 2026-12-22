import { useEffect, useState } from 'react'
import clsx from 'clsx'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import type { Session } from '../../services/chat/types.js'
import { ChatInput } from '../chatInput/ChatInput.js'
import { MessageList } from '../messages/MessageList.js'
import { ConversationTabs } from '../plugins/ConversationTabs.js'
import {
  SessionPanel,
  SessionPanelToggle,
  useHasSessionPanelContent,
} from '../plugins/SessionPanel.js'
import { ConversationHeaderActions } from '../plugins/SlotSurfaces.js'
import { useSlotPanels } from '../plugins/useSlotPanels.js'
import { BackToBottom } from './BackToBottom.js'
import { MobileHeader } from './MobileHeader.js'
import styles from './SessionView.module.css'

/** 会话页：标题栏（移动端为顶栏）+ 消息列表，输入框吸底 */
export const SessionView = ({
  session,
  streaming,
  siderCollapsed,
}: {
  session: Session
  streaming: boolean
  /** 兼容保留: 折叠窄轨已参与布局流, 页面不再按折叠态做让位。 */
  siderCollapsed?: boolean
}) => {
  // 仅为兼容既有调用保留, 不参与任何样式或布局
  void siderCollapsed
  const t = useTranslate()
  const isMobile = useIsMobile()
  const title = session.title || t('untitledChat')
  const hasPanelContent = useHasSessionPanelContent()
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false)
  const mobilePanelVisible = isMobile && mobilePanelOpen && hasPanelContent
  // 移动端整页只属于当前会话与移动布局; 切换会话、转桌面或右栏失去可见内容时收起
  useEffect(() => {
    setMobilePanelOpen(false)
  }, [session.id, isMobile])
  useEffect(() => {
    if (!hasPanelContent) {
      setMobilePanelOpen(false)
    }
  }, [hasPanelContent])
  /* 没有插件登记 conversation.tabs 时页签行不存在, 页头随之塌一档, 不留空行 */
  const hasTabs = useSlotPanels().some((item) => item.slot === 'conversation.tabs')
  if (mobilePanelVisible) {
    return (
      <div className={styles.view}>
        <SessionPanel mobileOpen onMobileClose={() => setMobilePanelOpen(false)} />
      </div>
    )
  }
  return (
    <div className={styles.view}>
      {isMobile ? (
        <>
          <MobileHeader
            title={title}
            extra={
              <>
                <ConversationHeaderActions />
                <SessionPanelToggle onOpenMobile={() => setMobilePanelOpen(true)} />
              </>
            }
          />
          {/* 会话视图标签栏属于会话自身的页头，不单独占一行主区 */}
          <ConversationTabs />
        </>
      ) : (
        <div className={clsx(styles.header, !hasTabs && styles.headerCompact)}>
          <div className={styles.titleRow}>
            <div className={styles.title}>{title}</div>
            <ConversationHeaderActions />
            {/* 右栏开关: 没有插件登记右栏内容时自己退出, 页头与既有外观一致 */}
            <SessionPanelToggle />
          </div>
          {/* 页签落在标题行下方, 左对齐 */}
          {hasTabs ? (
            <div className={styles.tabsRow}>
              <ConversationTabs />
            </div>
          ) : null}
        </div>
      )}
      {/* 右栏只在有 session.panel.section 或 nav.side 登记时占宽, 否则这段包装不改变既有版面 */}
      <div className={styles.body}>
        <div className={styles.conversation}>
          <MessageList
            session={session}
            streaming={streaming}
            footer={
              <div className={styles.inputContainer}>
                {/* 回到底部钮挂在吸底座位内: 定位父级是不随正文滚动的座位 */}
                <BackToBottom />
                <ChatInput sessionId={session.id} />
                <div className={styles.caveat}>{t('contentCaveat')}</div>
              </div>
            }
          />
        </div>
        <SessionPanel />
      </div>
    </div>
  )
}
