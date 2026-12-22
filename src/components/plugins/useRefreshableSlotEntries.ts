import { getPluginEngine, type SlotEntry, type SlotName } from '../dsc-plugin-engine/index.js'
import { applyRefreshableSlotModels } from './slotRefresh.js'
import { useSlotRegistry } from './useSlotRegistry.js'

/**
 * 位置型与派发型表面专用: 只对当前表面要渲染的槽位索取 onSlotData 模型。
 * 不给消息列表或设置页的公共登记表读取使用。
 */
export const useRefreshableSlotEntries = (slots: readonly SlotName[]): readonly SlotEntry[] => {
  const { entries } = useSlotRegistry()
  const engine = getPluginEngine()
  if (!engine) {
    return entries
  }
  return applyRefreshableSlotModels(entries, slots, (pluginId, slot, id) =>
    engine.readSlot(pluginId, slot, id)
  )
}
