/**
 * 离线用例：主区面板状态的选择、槽位页识别与撤销守卫。
 * 状态存于模块单例，用例前后均重置 activePanelId，避免污染同进程内的其它用例。
 */
import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import {
  asSlotPage,
  isPanelActive,
  isStaticPanel,
  openSlotPage,
  revokedSlotPage,
  returnToChat,
  selectPanel,
  settleRevokedPage,
  settleUnavailableSlotPage,
  usePluginView,
  type PanelId,
  type SlotPageRef,
} from './pluginViewState.js'

const slotPage = (overrides: Partial<SlotPageRef> = {}): SlotPageRef => ({
  slot: 'nav.panel',
  pluginId: 'dsc-alpha',
  id: 'board',
  ...overrides,
})

const page = slotPage()
const otherPage = slotPage({ slot: 'conversation.tabs', pluginId: 'dsc-beta', id: 'notes' })
const thirdPage = slotPage({ slot: 'settings.page', pluginId: 'dsc-gamma', id: 'prefs' })

const runtimePanelId = (value: string): PanelId => value as unknown as PanelId

const observe = (): { notifications: (PanelId | null)[]; stop: () => void } => {
  const notifications: (PanelId | null)[] = []
  const stop = usePluginView.subscribe((state) => {
    notifications.push(state.activePanelId)
  })
  return { notifications, stop }
}

beforeEach(() => {
  usePluginView.setState({ activePanelId: null })
})

afterEach(() => {
  usePluginView.setState({ activePanelId: null })
})

test('isStaticPanel 只把 plugins 与 settings 识别为静态面板', () => {
  assert.equal(isStaticPanel('plugins'), true)
  assert.equal(isStaticPanel('settings'), true)
  const invalid = [
    '',
    'plugin',
    'Plugins',
    'PLUGINS',
    'plugins ',
    ' settings',
    'settings.page',
    'slot',
    'null',
    'undefined',
  ]
  for (const value of invalid) {
    assert.equal(isStaticPanel(value), false, value)
  }
})

test('isPanelActive：null 仅与 null 相等，静态面板按字符串相等比较', () => {
  assert.equal(isPanelActive(null, null), true)
  assert.equal(isPanelActive(null, 'plugins'), false)
  assert.equal(isPanelActive('plugins', null), false)
  assert.equal(isPanelActive(null, page), false)
  assert.equal(isPanelActive(page, null), false)
  assert.equal(isPanelActive('plugins', 'plugins'), true)
  assert.equal(isPanelActive('settings', 'settings'), true)
  assert.equal(isPanelActive('plugins', 'settings'), false)
  assert.equal(isPanelActive('settings', 'plugins'), false)
})

test('isPanelActive：槽位页按三个字段的值比较，不要求同一引用', () => {
  const active = slotPage()
  const twin = slotPage()
  assert.notEqual(active, twin)
  assert.equal(isPanelActive(active, twin), true)
  assert.equal(isPanelActive(twin, active), true)
  assert.equal(isPanelActive(active, slotPage({ slot: 'nav.side' })), false)
  assert.equal(isPanelActive(active, slotPage({ pluginId: 'dsc-beta' })), false)
  assert.equal(isPanelActive(active, slotPage({ id: 'other' })), false)
  assert.equal(isPanelActive(active, slotPage({ pluginId: 'dsc-beta', id: 'other' })), false)
})

test('isPanelActive：字符串面板与槽位页永不相同', () => {
  assert.equal(isPanelActive('plugins', page), false)
  assert.equal(isPanelActive(page, 'plugins'), false)
  assert.equal(isPanelActive('settings', otherPage), false)
  assert.equal(isPanelActive(otherPage, 'settings'), false)
})

test('asSlotPage：只把非字符串的面板值视为槽位页并保留原引用', () => {
  assert.equal(asSlotPage(null), null)
  assert.equal(asSlotPage('plugins'), null)
  assert.equal(asSlotPage('settings'), null)
  assert.equal(asSlotPage(runtimePanelId('settings.page')), null)
  assert.equal(asSlotPage(page), page)
  assert.equal(asSlotPage(otherPage), otherPage)
})

test('selectPanel：依次设置静态面板、槽位页与会话，并逐次通知订阅者', () => {
  const { notifications, stop } = observe()
  const before = usePluginView.getState()
  assert.equal(before.activePanelId, null)

  selectPanel('plugins')
  assert.equal(usePluginView.getState().activePanelId, 'plugins')
  assert.notEqual(usePluginView.getState(), before)

  selectPanel('settings')
  assert.equal(usePluginView.getState().activePanelId, 'settings')

  selectPanel(page)
  assert.equal(usePluginView.getState().activePanelId, page)

  selectPanel(null)
  assert.equal(usePluginView.getState().activePanelId, null)

  assert.deepEqual(notifications, ['plugins', 'settings', page, null])
  stop()
})

test('selectPanel：运行时的非法字符串面板被忽略，保持当前状态且不通知', () => {
  const { notifications, stop } = observe()
  const initial = usePluginView.getState()
  const invalid = ['', 'plugin', 'Plugins', 'plugins ', ' settings', 'settings.page', 'nav.panel']

  for (const name of invalid) {
    selectPanel(runtimePanelId(name))
    assert.equal(usePluginView.getState(), initial)
    assert.equal(usePluginView.getState().activePanelId, null)
  }

  selectPanel('settings')
  const atSettings = usePluginView.getState()
  for (const name of invalid) {
    selectPanel(runtimePanelId(name))
    assert.equal(usePluginView.getState(), atSettings)
    assert.equal(usePluginView.getState().activePanelId, 'settings')
  }

  selectPanel(page)
  const atPage = usePluginView.getState()
  for (const name of invalid) {
    selectPanel(runtimePanelId(name))
    assert.equal(usePluginView.getState(), atPage)
    assert.equal(usePluginView.getState().activePanelId, page)
  }

  assert.deepEqual(notifications, ['settings', page])
  stop()
})

test('重复选择同一面板不更新状态对象也不通知，槽位页按值判重', () => {
  const { notifications, stop } = observe()
  selectPanel('plugins')
  const atPlugins = usePluginView.getState()
  selectPanel('plugins')
  assert.equal(usePluginView.getState(), atPlugins)

  selectPanel(page)
  const atPage = usePluginView.getState()
  selectPanel(slotPage())
  assert.equal(usePluginView.getState(), atPage)
  assert.equal(usePluginView.getState().activePanelId, page)
  openSlotPage(page)
  assert.equal(usePluginView.getState(), atPage)
  assert.equal(usePluginView.getState().activePanelId, page)

  assert.deepEqual(notifications, ['plugins', page])
  stop()
})

test('openSlotPage 与 selectPanel 写入相同的槽位页面状态', () => {
  const selected: SlotPageRef = slotPage()
  selectPanel(selected)
  const viaSelect = usePluginView.getState()
  assert.equal(viaSelect.activePanelId, selected)

  usePluginView.setState({ activePanelId: null })
  const opened: SlotPageRef = slotPage()
  openSlotPage(opened)
  const viaOpen = usePluginView.getState()
  assert.equal(viaOpen.activePanelId, opened)
  assert.deepEqual(viaOpen, viaSelect)
  assert.notEqual(viaOpen.activePanelId, viaSelect.activePanelId)

  openSlotPage(slotPage())
  assert.equal(usePluginView.getState(), viaOpen)
})

test('returnToChat：从静态面板或槽位页回到会话 null，已在会话时不通知', () => {
  const { notifications, stop } = observe()
  const initial = usePluginView.getState()
  returnToChat()
  assert.equal(usePluginView.getState(), initial)
  assert.equal(usePluginView.getState().activePanelId, null)

  selectPanel('plugins')
  returnToChat()
  assert.equal(usePluginView.getState().activePanelId, null)

  openSlotPage(page)
  returnToChat()
  assert.equal(usePluginView.getState().activePanelId, null)

  assert.deepEqual(notifications, ['plugins', null, page, null])
  stop()
})

test('revokedSlotPage：会话与静态面板停留时一律不报告撤销', () => {
  const pages = [page, otherPage]
  assert.equal(revokedSlotPage(null, pages), null)
  assert.equal(revokedSlotPage('plugins', pages), null)
  assert.equal(revokedSlotPage('settings', pages), null)
  assert.equal(revokedSlotPage(null, []), null)
  assert.equal(revokedSlotPage('plugins', []), null)
  assert.equal(revokedSlotPage('settings', []), null)
})

test('revokedSlotPage：登记表含同值槽位页时视为存活，否则返回原停留页引用', () => {
  const active: SlotPageRef = slotPage()
  assert.equal(revokedSlotPage(active, [slotPage()]), null)
  assert.equal(revokedSlotPage(active, [otherPage, slotPage(), thirdPage]), null)

  assert.equal(revokedSlotPage(active, []), active)
  assert.equal(revokedSlotPage(active, [otherPage, thirdPage]), active)
  assert.equal(revokedSlotPage(active, [slotPage({ slot: 'nav.side' })]), active)
  assert.equal(revokedSlotPage(active, [slotPage({ pluginId: 'dsc-beta' })]), active)
  assert.equal(revokedSlotPage(active, [slotPage({ id: 'other' })]), active)
  assert.equal(revokedSlotPage(active, [otherPage, slotPage({ id: 'other' }), thirdPage]), active)
})

test('settleRevokedPage：停留页仍存活时不回退、不改变状态、不通知', () => {
  openSlotPage(page)
  const before = usePluginView.getState()
  const notified: SlotPageRef[] = []
  const result = settleRevokedPage([otherPage, slotPage(), thirdPage], (revoked) => {
    notified.push(revoked)
  })
  assert.equal(result, null)
  assert.deepEqual(notified, [])
  assert.equal(usePluginView.getState(), before)
  assert.equal(usePluginView.getState().activePanelId, page)
})

test('settleRevokedPage：停留页被撤销时退回会话并仅通知一次被撤销的页面', () => {
  openSlotPage(page)
  const { notifications, stop } = observe()
  const notified: SlotPageRef[] = []
  const result = settleRevokedPage([otherPage, thirdPage], (revoked) => {
    notified.push(revoked)
    assert.equal(usePluginView.getState().activePanelId, null)
  })
  assert.equal(result, page)
  assert.equal(notified.length, 1)
  assert.equal(notified[0], page)
  assert.equal(notified[0], result)
  assert.equal(usePluginView.getState().activePanelId, null)
  assert.deepEqual(notifications, [null])
  stop()

  const again: SlotPageRef[] = []
  assert.equal(
    settleRevokedPage([otherPage, thirdPage], (revoked) => again.push(revoked)),
    null
  )
  assert.deepEqual(again, [])
  assert.equal(usePluginView.getState().activePanelId, null)
})

test('settleRevokedPage：停留在会话或静态面板时不回退、不改变状态、不通知', () => {
  const notified: SlotPageRef[] = []
  const notify = (revoked: SlotPageRef): void => {
    notified.push(revoked)
  }

  const initial = usePluginView.getState()
  assert.equal(settleRevokedPage([page, otherPage], notify), null)
  assert.equal(usePluginView.getState(), initial)
  assert.equal(usePluginView.getState().activePanelId, null)

  selectPanel('plugins')
  const atPlugins = usePluginView.getState()
  assert.equal(settleRevokedPage([page, otherPage], notify), null)
  assert.equal(usePluginView.getState(), atPlugins)
  assert.equal(usePluginView.getState().activePanelId, 'plugins')

  selectPanel('settings')
  const atSettings = usePluginView.getState()
  assert.equal(settleRevokedPage([], notify), null)
  assert.equal(usePluginView.getState(), atSettings)
  assert.equal(usePluginView.getState().activePanelId, 'settings')
  assert.deepEqual(notified, [])
})

test('settleUnavailableSlotPage：仍登记但当前不可见时静默关闭页面', () => {
  openSlotPage(page)
  const notified: SlotPageRef[] = []
  assert.equal(settleUnavailableSlotPage([page], [], (item) => notified.push(item)), 'hidden')
  assert.equal(usePluginView.getState().activePanelId, null)
  assert.deepEqual(notified, [])
})

test('settleUnavailableSlotPage：登记消失按撤销关闭并提示一次，仍可见时保持原页', () => {
  openSlotPage(page)
  const notified: SlotPageRef[] = []
  assert.equal(settleUnavailableSlotPage([page], [page], (item) => notified.push(item)), null)
  assert.equal(usePluginView.getState().activePanelId, page)

  assert.equal(settleUnavailableSlotPage([otherPage], [], (item) => notified.push(item)), 'revoked')
  assert.equal(usePluginView.getState().activePanelId, null)
  assert.equal(notified.length, 1)
  assert.equal(notified[0], page)
})
