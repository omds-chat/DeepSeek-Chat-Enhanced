/**
 * 离线用例: 完整导入应用结果的反馈去向与文案分流。
 * 设置页仍在场时保留单元格状态; importChats 切回会话后写入全局飘窗状态; 同一结果只投递一处。
 */
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'

const host = globalThis as unknown as {
  __API_ORIGIN__?: string
  window?: {
    setTimeout: (handler: () => void, ms: number) => number
    clearTimeout: (timer: number) => void
  }
}
host.__API_ORIGIN__ = 'https://api.example.com'
host.window = {
  // 只验证飘窗状态写入, 不实际排队定时器
  setTimeout: () => 0,
  clearTimeout: () => {},
}

const { FullBackupApplyError } = await import('../../services/fullBackup.js')
const { useToast } = await import('../base/toastState.js')
const { returnToChat, usePluginView } = await import('../plugins/pluginViewState.js')
const { applyFullBackupWithFeedback } = await import('./fullBackupFeedback.js')
type FullBackupInlineStatus = import('./fullBackupFeedback.js').FullBackupInlineStatus

const inlineRecorder = () => {
  const statuses: FullBackupInlineStatus[] = []
  return {
    statuses,
    record: (status: FullBackupInlineStatus) => {
      statuses.push(status)
    },
  }
}

const toastMessage = () => {
  const { message } = useToast.getState()
  assert.ok(message !== null && typeof message !== 'string')
  return message
}

beforeEach(() => {
  usePluginView.setState({ activePanelId: 'settings' })
  useToast.setState({ id: 0, message: null })
})

test('设置页仍在场: 成功写回单元格状态, 不额外弹全局飘窗', async () => {
  const inline = inlineRecorder()
  const outcome = await applyFullBackupWithFeedback(async () => {}, inline.record)
  assert.equal(outcome, 'success')
  assert.deepEqual(inline.statuses, [{ key: 'fullBackupImportSuccess' }])
  assert.equal(useToast.getState().id, 0)
  assert.equal(useToast.getState().message, null)
})

test('importChats 切回会话后: 成功写全局飘窗一次, 不写已卸载页面状态', async () => {
  returnToChat()
  assert.equal(usePluginView.getState().activePanelId, null)
  const inline = inlineRecorder()
  const outcome = await applyFullBackupWithFeedback(async () => {}, inline.record)
  assert.equal(outcome, 'success')
  assert.equal(inline.statuses.length, 0)
  assert.equal(useToast.getState().id, 1)
  assert.deepEqual(useToast.getState().message, { key: 'fullBackupImportSuccess' })
})

test('切回会话后失败: 错误飘窗显示失败文案, 不误报成功', async () => {
  returnToChat()
  const inline = inlineRecorder()
  const outcome = await applyFullBackupWithFeedback(async () => {
    throw new Error('asset write failed')
  }, inline.record)
  assert.equal(outcome, 'failed')
  assert.equal(inline.statuses.length, 0)
  assert.equal(useToast.getState().id, 1)
  assert.deepEqual(toastMessage(), { key: 'fullBackupImportFailed', type: 'error' })
})

test('切回会话后回滚失败: 显示回滚失败错误飘窗', async () => {
  returnToChat()
  const inline = inlineRecorder()
  const outcome = await applyFullBackupWithFeedback(async () => {
    throw new FullBackupApplyError(true)
  }, inline.record)
  assert.equal(outcome, 'rollback-failed')
  assert.equal(inline.statuses.length, 0)
  assert.equal(useToast.getState().id, 1)
  assert.deepEqual(toastMessage(), { key: 'fullBackupImportRollbackFailed', type: 'error' })
})

test('设置页仍在场时失败与回滚失败保留单元格内错误状态, 不弹飘窗', async () => {
  const cases: { error: unknown; key: string }[] = [
    { error: new Error('preferences write failed'), key: 'fullBackupImportFailed' },
    { error: new FullBackupApplyError(false), key: 'fullBackupImportFailed' },
    { error: new FullBackupApplyError(true), key: 'fullBackupImportRollbackFailed' },
  ]
  for (const item of cases) {
    const inline = inlineRecorder()
    const outcome = await applyFullBackupWithFeedback(async () => {
      throw item.error
    }, inline.record)
    assert.notEqual(outcome, 'success')
    assert.deepEqual(inline.statuses, [{ key: item.key, error: true }])
  }
  assert.equal(useToast.getState().id, 0)
  assert.equal(useToast.getState().message, null)
})
