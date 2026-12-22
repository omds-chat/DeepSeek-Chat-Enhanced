import { useTranslate } from '../../i18n/index.js'
import { Modal } from '../base/Modal.js'
import { ModelSetup } from './ModelSetup.js'
import { closeSettings, useSettingsDialog } from './settingsDialogState.js'
import styles from './Settings.module.css'

/**
 * 首启模型配置弹窗：设置本体已改为主区整页（SettingsPage），
 * 只有「尚无可用聊天凭据」这一处保留模态例外——它要能在任何页面之上出现。
 * 内容与设置里的模型配置共用 ModelSetup；保存后不自动关闭，让测试结果与修复提示留在眼前。
 */
export const SettingsDialog = () => {
  const open = useSettingsDialog((state) => state.open)
  return open ? <ModelSetupDialog /> : null
}

const ModelSetupDialog = () => {
  const t = useTranslate()
  return (
    <Modal
      title={t('modelSetupDialogTitle')}
      closable
      className={styles.dialog}
      mainClassName={styles.dialogMain}
      onClose={closeSettings}
    >
      <ModelSetup variant="dialog" />
    </Modal>
  )
}
