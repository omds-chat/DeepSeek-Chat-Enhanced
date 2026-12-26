/**
 * 完整导入应用结果的反馈去向: 设置页仍在场时写回单元格状态,
 * importChats 切回会话或已离开设置页时改用全局飘窗; 同一结果只投递一处。
 */
import type { LinkedMessage, TranslationMessage } from '../../i18n/index.js'
import { showToast } from '../base/toastState.js'
import { usePluginView } from '../plugins/pluginViewState.js'
import { FullBackupApplyError } from '../../services/fullBackup.js'

export type FullBackupApplyOutcome = 'success' | 'failed' | 'rollback-failed'
export type FullBackupInlineStatus = TranslationMessage & { error?: boolean }

const outcomeKey = (outcome: FullBackupApplyOutcome): TranslationMessage['key'] => {
  if (outcome === 'success') {
    return 'fullBackupImportSuccess'
  }
  return outcome === 'rollback-failed' ? 'fullBackupImportRollbackFailed' : 'fullBackupImportFailed'
}

const failureOutcome = (error: unknown): FullBackupApplyOutcome =>
  error instanceof FullBackupApplyError && error.rollbackFailed ? 'rollback-failed' : 'failed'

const deliver = (
  outcome: FullBackupApplyOutcome,
  setStatus: (status: FullBackupInlineStatus) => void
): 'inline' | 'toast' => {
  const key = outcomeKey(outcome)
  if (usePluginView.getState().activePanelId === 'settings') {
    setStatus(outcome === 'success' ? { key } : { key, error: true })
    return 'inline'
  }
  const message: LinkedMessage = outcome === 'success' ? { key } : { key, type: 'error' }
  showToast(message)
  return 'toast'
}

/**
 * 运行完整导入的应用阶段并投递一次结果反馈。
 * 成功只在应用完成后报告; 任何拒绝都按回滚失败与普通失败分流, 不进入成功分支。
 */
export const applyFullBackupWithFeedback = async (
  apply: () => Promise<void>,
  setStatus: (status: FullBackupInlineStatus) => void
): Promise<FullBackupApplyOutcome> => {
  let outcome: FullBackupApplyOutcome
  try {
    await apply()
    outcome = 'success'
  } catch (error) {
    outcome = failureOutcome(error)
  }
  deliver(outcome, setStatus)
  return outcome
}
