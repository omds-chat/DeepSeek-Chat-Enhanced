import { useChatStore } from '../../services/chat/store.js'
import type { SlotWhenContext } from './slotWhen.js'

/** 读当前活动会话与生成状态, 供槽位 when 与 session 作用域求值 */
export const useSlotHostContext = (
  extra?: Pick<SlotWhenContext, 'messageRole' | 'isLastMessage'>
): SlotWhenContext => {
  const activeId = useChatStore((state) => state.activeId)
  const generating = useChatStore(
    (state) => state.activeId !== null && Object.hasOwn(state.streaming, state.activeId)
  )
  return {
    hasSession: activeId !== null,
    generating,
    ...(extra?.messageRole === undefined ? {} : { messageRole: extra.messageRole }),
    ...(extra?.isLastMessage === undefined ? {} : { isLastMessage: extra.isLastMessage }),
  }
}
