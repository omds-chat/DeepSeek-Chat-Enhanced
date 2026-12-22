import { useSyncExternalStore } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { getBrowserOnline, subscribeBrowserOnline } from '../../services/offline/status.js'
import styles from './OfflineNotice.module.css'

/** 离线时的顶部飘窗：说明缓存界面可打开，聊天与模型调用仍需联网 */
export const OfflineNotice = () => {
  const t = useTranslate()
  const online = useSyncExternalStore(subscribeBrowserOnline, getBrowserOnline)
  if (online) {
    return null
  }
  return (
    <div className={styles.notice} role="status" aria-live="polite">
      <div className={styles.title}>{t('offlineShellTitle')}</div>
      <div className={styles.body}>{t('offlineShellBody')}</div>
    </div>
  )
}
