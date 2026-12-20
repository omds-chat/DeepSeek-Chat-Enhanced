/**
 * 离线用例：设置弹窗与导航分组状态、打开设置的跨状态联动及 API Key 首启弹窗判定。
 * 状态存于模块单例，用例前后复位弹窗、面板、移动端抽屉与原 API Key。
 */
import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { useSettings } from '../../services/settings.js'
import { openMobileSider, useMobileSider } from '../sider/mobileSiderState.js'
import { usePluginView } from '../plugins/pluginViewState.js'
import {
  closeSettings,
  ensureApiKey,
  openSettings,
  selectSettingsSection,
  useSettingsDialog,
  type SettingsSection,
} from './settingsDialogState.js'

const originalApiKey = useSettings.getState().apiKey

const resetState = (): void => {
  useSettingsDialog.setState({ open: false, section: 'general' })
  usePluginView.setState({ activePanelId: null })
  useMobileSider.setState({ open: false })
  useSettings.setState({ apiKey: originalApiKey })
}

beforeEach(resetState)

afterEach(resetState)

test('selectSettingsSection 只切换分组，不改弹窗开关与当前面板', () => {
  useSettingsDialog.setState({ open: true, section: 'general' })
  usePluginView.setState({ activePanelId: 'plugins' })
  const sections: SettingsSection[] = ['data', 'plugins', 'general']

  for (const section of sections) {
    selectSettingsSection(section)
    assert.equal(useSettingsDialog.getState().section, section)
    assert.equal(useSettingsDialog.getState().open, true)
    assert.equal(usePluginView.getState().activePanelId, 'plugins')
  }

  useSettingsDialog.setState({ open: false })
  usePluginView.setState({ activePanelId: null })
  selectSettingsSection('data')
  assert.equal(useSettingsDialog.getState().open, false)
  assert.equal(usePluginView.getState().activePanelId, null)
})

test('openSettings 切换分组、激活 settings 面板并关闭移动端抽屉', () => {
  const sections: SettingsSection[] = ['general', 'data', 'plugins']

  for (const section of sections) {
    usePluginView.setState({ activePanelId: 'plugins' })
    openMobileSider()
    assert.equal(useMobileSider.getState().open, true)

    openSettings(section)

    assert.equal(useSettingsDialog.getState().section, section)
    assert.equal(useSettingsDialog.getState().open, false)
    assert.equal(usePluginView.getState().activePanelId, 'settings')
    assert.equal(useMobileSider.getState().open, false)
  }
})

test('openSettings 不清除已经打开的弹窗状态', () => {
  useSettingsDialog.setState({ open: true, section: 'general' })
  openSettings('data')
  assert.equal(useSettingsDialog.getState().open, true)
  assert.equal(useSettingsDialog.getState().section, 'data')
  assert.equal(usePluginView.getState().activePanelId, 'settings')
})

test('closeSettings 只将弹窗开关置为 false，保留分组与当前面板', () => {
  useSettingsDialog.setState({ open: true, section: 'plugins' })
  usePluginView.setState({ activePanelId: 'settings' })
  closeSettings()
  assert.deepEqual(useSettingsDialog.getState(), { open: false, section: 'plugins' })
  assert.equal(usePluginView.getState().activePanelId, 'settings')
})

test('ensureApiKey 在已有 API Key 时返回 true，且不打开弹窗', () => {
  useSettings.setState({ apiKey: 'sk-existing' })
  assert.equal(ensureApiKey(), true)
  assert.equal(useSettingsDialog.getState().open, false)
})

test('ensureApiKey 在已有 API Key 且弹窗已打开时返回 true 并保持打开', () => {
  useSettings.setState({ apiKey: 'sk-existing' })
  useSettingsDialog.setState({ open: true, section: 'data' })
  assert.equal(ensureApiKey(), true)
  assert.equal(useSettingsDialog.getState().open, true)
})

test('ensureApiKey 在没有 API Key 时返回 false 并打开弹窗', () => {
  useSettings.setState({ apiKey: null })
  useSettingsDialog.setState({ open: false, section: 'data' })
  assert.equal(ensureApiKey(), false)
  assert.deepEqual(useSettingsDialog.getState(), { open: true, section: 'data' })
})

test('ensureApiKey 将空字符串 API Key 按 falsy 处理并打开弹窗', () => {
  useSettings.setState({ apiKey: '' })
  assert.equal(ensureApiKey(), false)
  assert.equal(useSettingsDialog.getState().open, true)
  assert.equal(useSettings.getState().apiKey, '')
})
