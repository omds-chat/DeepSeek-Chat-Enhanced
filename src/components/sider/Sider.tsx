import clsx from 'clsx'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  IconPanelLeftOutline16,
  IconSearchOutline16,
  IconSettingsOutline16,
  NewChatIcon,
} from '../base/icons.js'
import { setSiderCollapsed } from '../../services/settings.js'
import { groupSessions } from '../../services/chat/sessionGroups.js'
import { filterSessionsByTitle } from '../../services/chat/sessionSearch.js'
import { newChat, removeSession, useChatStore } from '../../services/chat/store.js'
import type { SessionSummary } from '../../services/chat/types.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { Modal } from '../base/Modal.js'
import { showToast } from '../base/toastState.js'
import { openSettings } from '../settings/settingsDialogState.js'
import { SlotPanelList } from './SlotPanelList.js'
import { closeMobileSider, useMobileSider } from './mobileSiderState.js'
import { SessionItem } from './SessionItem.js'
import styles from './Sider.module.css'

/** 指针离开侧栏后等待多久再把滚动条滑块置透明(ms): 留一点缓冲, 滑块本身再 200ms 线性淡出 */
const SCROLLBAR_FADE_DELAY = 500

/**
 * 展开的侧边栏：名称与收起按钮、开启新对话、导航行区域(插件面板与各 nav.panel 登记项)、
 * 会话标题搜索、按时间分组的会话列表与底部设置。
 * 导航行区域对应 dsh 的 sidebar.panellist: 在会话分组之上独立成区, 面板行点击即切换主区,
 * 不是开关语义; 没有插件登记 nav.panel 时区域里只有插件面板一行。
 * 移动端放在抽屉里，收起按钮关闭抽屉。
 */
export const Sider = ({ mobile = false }: { mobile?: boolean }) => {
  const t = useTranslate()
  const sessions = useChatStore((state) => state.sessions)
  const activeId = useChatStore((state) => state.activeId)
  const [now, setNow] = useState(Date.now)
  const [query, setQuery] = useState('')
  const untitledTitle = t('untitledChat')
  const visibleSessions = useMemo(
    () => filterSessionsByTitle(sessions, query, untitledTitle),
    [sessions, query, untitledTitle]
  )
  const groups = useMemo(() => groupSessions(visibleSessions, now, t), [visibleSessions, now, t])
  const searching = query.trim() !== ''
  const [deleting, setDeleting] = useState<SessionSummary | null>(null)
  const [deletePending, setDeletePending] = useState(false)
  const [pointerInside, setPointerInside] = useState(false)
  const leaveTimerRef = useRef(0)

  useEffect(() => () => window.clearTimeout(leaveTimerRef.current), [])

  /** 指针进入即恢复滑块; 离开后延迟置透明, 免得来回移动时忽隐忽现 */
  const trackPointer = (inside: boolean) => {
    window.clearTimeout(leaveTimerRef.current)
    if (inside) {
      setPointerInside(true)
      return
    }
    leaveTimerRef.current = window.setTimeout(
      () => setPointerInside(false),
      SCROLLBAR_FADE_DELAY
    )
  }

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const refresh = () => {
      clearTimeout(timer)
      const time = Date.now()
      setNow(time)
      const midnight = new Date(time).setHours(24, 0, 0, 0)
      timer = setTimeout(refresh, midnight - time)
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refresh()
      }
    }
    refresh()
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('focus', refresh)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('focus', refresh)
    }
  }, [])

  return (
    <div
      className={clsx(styles.sider, mobile && styles.mobile, pointerInside && styles.pointerInside)}
      onPointerEnter={() => trackPointer(true)}
      onPointerLeave={() => trackPointer(false)}
    >
      <div className={styles.top}>
        <div className={styles.appName}>
          <span className={styles.appNameLine}>{t('appNameLine1')}</span>
          <span className={styles.appNameBadge}>{t('appNameBadge')}</span>
        </div>
        <IconButton
          className={styles.topAction}
          size="m"
          icon={<IconPanelLeftOutline16 />}
          tooltip={t('collapseSiderbarButton')}
          tooltipPlacement="bottom"
          onClick={() => (mobile ? closeMobileSider() : setSiderCollapsed(true))}
        />
      </div>
      <button
        type="button"
        className={styles.newChat}
        onClick={() => {
          // 新对话本身就会回到会话视图(见 services/chat/store.ts 的 newChat)
          newChat()
          closeMobileSider()
        }}
      >
        <span className={styles.newChatIcon}>
          <NewChatIcon />
        </span>
        {t('newChat')}
      </button>
      <div className={styles.listWrap}>
        <div className={styles.list}>
          {/* 导航行区域: 会话分组之上的独立面板导航, 面板行与会话条目分区不同形 */}
          <SlotPanelList wide />
          {/* 标题搜索只过滤会话列表, 不检索消息正文; 收起侧栏不放此入口 */}
          <div className={styles.sessionSearch}>
            <span className={styles.sessionSearchIcon} aria-hidden="true">
              <IconSearchOutline16 />
            </span>
            <input
              className={styles.sessionSearchInput}
              type="search"
              value={query}
              placeholder={t('sessionSearchPlaceholder')}
              aria-label={t('sessionSearchPlaceholder')}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          {searching && groups.length === 0 ? (
            <div className={styles.sessionSearchEmpty}>{t('sessionSearchNoMatch')}</div>
          ) : (
            groups.map((group) => (
              <div key={group.key} className={styles.section}>
                <div className={styles.sectionHeader}>{group.label}</div>
                {group.sessions.map((session) => (
                  <SessionItem
                    key={session.id}
                    session={session}
                    active={session.id === activeId}
                    onDelete={() => setDeleting(session)}
                  />
                ))}
              </div>
            ))
          )}
        </div>
      </div>
      <div className={styles.bottom}>
        <button type="button" className={styles.settings} onClick={() => openSettings('general')}>
          <span className={styles.settingsIcon}>
            <IconSettingsOutline16 />
          </span>
          <span className={styles.settingsLabel}>{t('settings')}</span>
        </button>
      </div>
      {deleting ? (
        <Modal
          title={t('deleteSessionModalContentTitle')}
          onClose={() => {
            if (!deletePending) {
              setDeleting(null)
            }
          }}
          footer={
            <>
              <Button variant="outlined" disabled={deletePending} onClick={() => setDeleting(null)}>
                {t('cancel')}
              </Button>
              <Button
                variant="danger"
                disabled={deletePending}
                onClick={async () => {
                  setDeletePending(true)
                  try {
                    if (await removeSession(deleting.id)) {
                      setDeleting(null)
                    } else {
                      showToast({ key: 'sessionDeleteFailed', type: 'error' })
                    }
                  } finally {
                    setDeletePending(false)
                  }
                }}
              >
                {t('delete')}
              </Button>
            </>
          }
        >
          {t('deleteSessionWithFilesDescription')}
        </Modal>
      ) : null}
    </div>
  )
}

/** 移动端抽屉：浮在页面上方，点空白区域关闭。 */
export const MobileSider = () => {
  const open = useMobileSider((state) => state.open)
  if (!open) {
    return null
  }
  return (
    <>
      <div className={styles.drawerMask} onClick={closeMobileSider} />
      <div className={styles.drawer}>
        <Sider mobile />
      </div>
    </>
  )
}
