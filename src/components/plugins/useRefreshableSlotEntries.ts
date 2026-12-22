import { getPluginEngine, type SlotEntry, type SlotName } from '../dsc-plugin-engine/index.js'
import { applyRefreshableSlotModels } from './slotRefresh.js'
import { useSlotRegistry } from './useSlotRegistry.js'
import { slotEntryVisible, type SlotWhenContext } from './slotWhen.js'

const EMPTY_ENTRIES: readonly SlotEntry[] = []

export type RefreshableSlotOptions = {
  /** 当前表面所在作用域与 when 求值上下文; 不命中时不索取 onSlotData */
  readonly when?: SlotWhenContext
  /** 当前表面本身的附加过滤, 例如角色、左右 side、菜单 target; 不命中时不索取模型 */
  readonly accept?: (entry: SlotEntry) => boolean
  /** 表面当前确实挂载且未隐藏在条件分支外时为真; 为假时完全跳过读取 */
  readonly enabled?: boolean
}

/**
 * 位置型与派发型表面专用: 只对当前表面确实会渲染的登记索取 onSlotData 模型。
 * 先按作用域、when 与表面自身过滤, 再调用 readSlot; 不给消息列表或设置页的公共登记表读取使用。
 */
export const useRefreshableSlotEntries = (
  slots: readonly SlotName[],
  options: RefreshableSlotOptions = {}
): readonly SlotEntry[] => {
  const { entries } = useSlotRegistry()
  const engine = getPluginEngine()
  if (!engine || options.enabled === false) {
    return EMPTY_ENTRIES
  }
  return applyRefreshableSlotModels(
    entries,
    slots,
    (pluginId, slot, id) => engine.readSlot(pluginId, slot, id),
    (entry) =>
      slotEntryVisible(entry, options.when) && (options.accept === undefined || options.accept(entry))
  )
}
