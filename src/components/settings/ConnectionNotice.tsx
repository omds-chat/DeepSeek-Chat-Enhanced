import clsx from 'clsx'
import { useTranslate } from '../../i18n/index.js'
import type { ModelConnectionResult } from '../../services/chat/modelConnection.js'
import styles from './Settings.module.css'

/** 统一显示测试结果：成功只给结论，失败同时给原因、修复提示与已脱敏的补充信息。 */
export const ConnectionResultNotice = ({
  result,
  successText,
}: {
  result: ModelConnectionResult
  successText: string
}) => {
  const t = useTranslate()
  if (result.ok) {
    return (
      <div className={clsx(styles.connectionNotice, styles.connectionSuccess)} role="status">
        {successText}
      </div>
    )
  }
  return (
    <div className={clsx(styles.connectionNotice, styles.connectionFailure)} role="alert">
      <div>
        {t('modelConnectionFailurePrefix')}
        {t(result.reason)}
      </div>
      <div>
        {t('modelConnectionHintPrefix')}
        {t(result.hint)}
      </div>
      {result.detail ? (
        <div className={styles.connectionDetail}>
          {t('modelConnectionDetailPrefix')}
          {result.detail}
        </div>
      ) : null}
    </div>
  )
}
