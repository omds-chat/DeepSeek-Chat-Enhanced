import {
  SLOT_CATALOG,
  type SlotDescriptor,
  type SlotEntry,
  type SlotWhen,
} from '../dsc-plugin-engine/pluginSlots.js'

/**
 * 宿主求值 when 与 scope 的上下文.
 * 插件不交函数; 不命中的登记项不投影. 消息角色与是否末条只在消息落点给出.
 */
export type SlotWhenContext = {
  readonly hasSession: boolean
  readonly generating: boolean
  readonly messageRole?: 'user' | 'assistant'
  /** last-message: 属于最后一轮; 最后一条, 或最后一条为助手时紧邻其前的用户消息 */
  readonly isLastMessage?: boolean
}

/** 省略 when 按 always */
export const slotWhenOf = (descriptor: SlotDescriptor): SlotWhen => descriptor.when ?? 'always'

/** 按当前会话、生成状态与消息角色判定一条 when 是否命中 */
export const slotWhenMatches = (when: SlotWhen, context: SlotWhenContext): boolean => {
  switch (when) {
    case 'always':
      return true
    case 'has-session':
      return context.hasSession
    case 'no-session':
      return !context.hasSession
    case 'idle':
      return context.hasSession && !context.generating
    case 'generating':
      return context.generating
    case 'assistant-message':
      return context.messageRole === 'assistant'
    case 'user-message':
      return context.messageRole === 'user'
    case 'last-message':
      return context.isLastMessage === true
  }
}

/**
 * 登记项是否应投影: scope=session 在无活动会话时不出现;
 * when 不命中不渲染. 未给 context 时不过滤, 供只校验文案投影的夹具使用.
 */
export const slotEntryVisible = (entry: SlotEntry, context?: SlotWhenContext): boolean => {
  if (context === undefined) {
    return true
  }
  const preset = SLOT_CATALOG[entry.slot]
  if (preset.scope === 'session' && !context.hasSession) {
    return false
  }
  return slotWhenMatches(slotWhenOf(entry.descriptor), context)
}

/** 过滤当前上下文可见的登记项, 保持登记表给出的顺序 */
export const visibleSlotEntries = (
  entries: readonly SlotEntry[],
  context?: SlotWhenContext
): SlotEntry[] => entries.filter((entry) => slotEntryVisible(entry, context))
