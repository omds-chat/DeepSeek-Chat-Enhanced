import {
  getPluginEngine,
  isPageSlot,
  subscribeSlotRegistry,
  type SlotEntry,
} from '../dsc-plugin-engine/index.js'
import { useChatStore } from '../../services/chat/store.js'
import { showToast } from '../base/toastState.js'
import { visibleSlotEntries, type SlotWhenContext } from './slotWhen.js'
import {
  settleUnavailableSlotPage,
  type SlotPageRef,
} from './pluginViewState.js'

const pageRefsOf = (entries: readonly SlotEntry[]): SlotPageRef[] =>
  entries
    .filter((entry) => isPageSlot(entry.slot))
    .map((entry) => ({ slot: entry.slot, pluginId: entry.pluginId, id: entry.id }))

/**
 * 槽位页面守卫: 订阅槽位登记表、聊天作用域与当前面板。
 * 插件停用或卸载会撤销槽位登记, 停在它页面上的视图随即自动退回会话视图,
 * 并用一次气泡说明; 插件名在登记还在时就记下来, 卸载后仍能给出可读的提示。
 * 登记仍在但 when 或 scope 当前不投影时静默退回会话, 不误报成插件撤销。
 * 只订阅状态变化, 不轮询、不排队, 也不弹模态。
 */
export const bindPluginViewLifecycle = (): (() => void) => {
  /** 见过的插件名; 卸载会把记录抹掉, 提示里的名字只能来自这里 */
  const names = new Map<string, string>()
  const rememberNames = (): void => {
    const engine = getPluginEngine()
    if (!engine) {
      return
    }
    for (const plugin of engine.list()) {
      names.set(plugin.id, plugin.name)
    }
  }
  rememberNames()

  const sync = (): void => {
    rememberNames()
    const engine = getPluginEngine()
    if (!engine) {
      return
    }
    const chat = useChatStore.getState()
    const context: SlotWhenContext = {
      hasSession: chat.activeId !== null,
      generating: chat.activeId !== null && Object.hasOwn(chat.streaming, chat.activeId),
    }
    const entries = engine.slots()
    const registeredPages = pageRefsOf(entries)
    const visiblePages = pageRefsOf(visibleSlotEntries(entries, context))
    settleUnavailableSlotPage(registeredPages, visiblePages, (page) => {
      showToast({
        key: 'pluginViewRevoked',
        params: { plugin: names.get(page.pluginId) ?? page.pluginId },
      })
    })
  }

  sync()
  const stopRegistry = subscribeSlotRegistry(sync)
  // 只在活动会话或当前会话的生成态改变时重算, 不随流式 token 的会话内容更新空转
  const stopChat = useChatStore.subscribe((state, previous) => {
    const generating = state.activeId !== null && Object.hasOwn(state.streaming, state.activeId)
    const wasGenerating =
      previous.activeId !== null && Object.hasOwn(previous.streaming, previous.activeId)
    if (state.activeId !== previous.activeId || generating !== wasGenerating) {
      sync()
    }
  })
  return () => {
    stopRegistry()
    stopChat()
  }
}
