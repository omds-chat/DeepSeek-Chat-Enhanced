import { useEffect, useRef } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { IconCloseOutline16 } from '../base/icons.js'
import { IconButton } from '../base/IconButton.js'
import { closeSearchPanel, SEARCH_PANEL_ID, useSearchPanel } from './searchPanelState.js'
import { SourceCard } from './SourceCard.js'
import styles from './SearchPanel.module.css'

/** 右侧「搜索结果」面板 */
export const SearchPanel = () => {
  const t = useTranslate()
  const entry = useSearchPanel((state) => state.entry)
  const sources = useSearchPanel((state) => state.sources)
  const panelRef = useRef<HTMLElement>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)

  // 记录每次都重新打开或换入口时的触发按钮，不在面板内主动抢焦点或设焦点陷阱。
  useEffect(() => {
    if (!entry) {
      return
    }
    const active = document.activeElement
    if (
      active instanceof HTMLElement &&
      active !== document.body &&
      !panelRef.current?.contains(active)
    ) {
      returnFocusRef.current = active
    }
  }, [entry])

  // 仅在焦点位于面板或触发项时响应 Esc；从关闭按钮退出时把焦点还给触发项。
  useEffect(() => {
    if (!entry) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return
      }
      const active = document.activeElement
      const opener = returnFocusRef.current
      const inPanel = panelRef.current?.contains(active) ?? false
      if (!inPanel && active !== opener) {
        return
      }
      event.preventDefault()
      closeSearchPanel()
      if (inPanel) {
        opener?.focus({ preventScroll: true })
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [entry])

  const dismiss = () => {
    const opener = returnFocusRef.current
    const inPanel = panelRef.current?.contains(document.activeElement) ?? false
    closeSearchPanel()
    if (inPanel || document.activeElement === document.body) {
      opener?.focus({ preventScroll: true })
    }
  }

  if (!entry) {
    return null
  }
  return (
    <aside ref={panelRef} id={SEARCH_PANEL_ID} className={styles.panel}>
      <div className={styles.header}>
        <div role="heading" className={styles.title}>
          {t('searchResult')}
        </div>
        <IconButton
          icon={<IconCloseOutline16 />}
          aria-label={t('close')}
          onClick={dismiss}
        />
      </div>
      <div className={styles.content}>
        {sources.map((source) => (
          <SourceCard key={source.url} source={source} className={styles.item} />
        ))}
      </div>
    </aside>
  )
}
