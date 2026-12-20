/**
 * 离线用例：插件面板标签页与详情视图的状态转换。
 * 状态存于模块单例，用例前后均复位，避免污染同进程内的其它用例。
 */
import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import {
  closePluginDetail,
  openPluginDetail,
  setPluginPanelTab,
  usePluginPanel,
} from './pluginPanelState.js'

const resetState = (): void => {
  usePluginPanel.setState({ tab: 'installed', detailPluginId: null })
}

beforeEach(resetState)

afterEach(resetState)

test('初始状态为已安装标签页，且没有打开插件详情', () => {
  assert.deepEqual(usePluginPanel.getState(), { tab: 'installed', detailPluginId: null })
})

test('setPluginPanelTab 切换两个标签页并清空详情', () => {
  setPluginPanelTab('market')
  openPluginDetail('dsc-alpha')
  assert.equal(usePluginPanel.getState().detailPluginId, 'dsc-alpha')

  setPluginPanelTab('installed')
  assert.deepEqual(usePluginPanel.getState(), { tab: 'installed', detailPluginId: null })

  openPluginDetail('dsc-beta')
  setPluginPanelTab('market')
  assert.deepEqual(usePluginPanel.getState(), { tab: 'market', detailPluginId: null })
})

test('openPluginDetail 写入详情 id 并保留当前标签页', () => {
  setPluginPanelTab('market')

  openPluginDetail('dsc-alpha')
  assert.deepEqual(usePluginPanel.getState(), { tab: 'market', detailPluginId: 'dsc-alpha' })

  openPluginDetail('dsc-beta')
  assert.deepEqual(usePluginPanel.getState(), { tab: 'market', detailPluginId: 'dsc-beta' })
})

test('closePluginDetail 只清空详情 id，保留当前标签页', () => {
  for (const tab of ['installed', 'market'] as const) {
    setPluginPanelTab(tab)
    openPluginDetail('dsc-alpha')
    closePluginDetail()
    assert.deepEqual(usePluginPanel.getState(), { tab, detailPluginId: null })
  }
})

test('openPluginDetail 接收空字符串时按原值进入详情，不归一化为 null', () => {
  setPluginPanelTab('market')
  openPluginDetail('')
  assert.equal(usePluginPanel.getState().detailPluginId, '')
  assert.deepEqual(usePluginPanel.getState(), { tab: 'market', detailPluginId: '' })
})
