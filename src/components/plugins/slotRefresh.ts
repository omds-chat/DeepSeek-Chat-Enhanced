import {
  isRefreshableSlot,
  type SlotDescriptor,
  type SlotEntry,
  type SlotModelResult,
  type SlotName,
} from '../dsc-plugin-engine/pluginSlots.js'

/** 公共登记表读取: 原样返回登记项, 不索取 onSlotData */
export const publicSlotRegistryEntries = (
  entries: readonly SlotEntry[]
): readonly SlotEntry[] => entries

export type SlotModelReader = (
  pluginId: string,
  slot: SlotName,
  id: string
) => SlotModelResult

/** 当前表面是否会渲染这一条登记; 在索取模型之前判定, 隐藏项不触发 onSlotData */
export type SlotEntryPredicate = (entry: SlotEntry) => boolean

/**
 * 只给位置型与派发型表面用: 仅对 slots 里列出且允许刷新的登记项调用 readSlot。
 * 页面型槽位即使出现在 slots 里也不索取, 页面模型仍由进入页面时读取。
 */
export const applyRefreshableSlotModels = (
  entries: readonly SlotEntry[],
  slots: readonly SlotName[],
  readSlot: SlotModelReader,
  accept?: SlotEntryPredicate
): SlotEntry[] => {
  const wanted = new Set(slots.filter((slot) => isRefreshableSlot(slot)))
  return entries.map((entry) => {
    if (!wanted.has(entry.slot) || (accept !== undefined && !accept(entry))) {
      return entry
    }
    const result = readSlot(entry.pluginId, entry.slot, entry.id)
    if (!result.ok) {
      return entry
    }
    const descriptor: SlotDescriptor = result.model
    if (descriptor.slot !== entry.slot || descriptor.id !== entry.id) {
      return entry
    }
    return {
      pluginId: entry.pluginId,
      slot: entry.slot,
      id: entry.id,
      descriptor,
    }
  })
}
