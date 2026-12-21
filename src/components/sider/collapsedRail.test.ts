/** 离线用例: 折叠窄轨的显示条件与设置入口当前态, 不加载界面也不依赖 DOM。 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PanelId } from '../plugins/pluginViewState.js'
import { railSettingsCurrent, showCollapsedRail } from './collapsedRail.js'

test('showCollapsedRail 只在桌面视口且折叠状态为真时出现', () => {
  assert.equal(showCollapsedRail(false, false), false)
  assert.equal(showCollapsedRail(false, true), true)
  assert.equal(showCollapsedRail(true, false), false)
  assert.equal(showCollapsedRail(true, true), false)
})

test('railSettingsCurrent 只把设置整页认作当前设置入口', () => {
  const pluginPanel: PanelId = { slot: 'nav.panel', pluginId: 'dsc-alpha', id: 'board' }
  assert.equal(railSettingsCurrent('settings'), true)
  assert.equal(railSettingsCurrent(null), false)
  assert.equal(railSettingsCurrent('plugins'), false)
  assert.equal(railSettingsCurrent(pluginPanel), false)
})
