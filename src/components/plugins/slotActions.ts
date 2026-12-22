import {
  getPluginEngine,
  type MessageDispatchKey,
  type SlotActionMessageContext,
} from '../dsc-plugin-engine/index.js'
import { useChatStore } from '../../services/chat/store.js'

/**
 * 非页面型槽位的动作分发。
 * 宿主界面只交「哪个插件、哪个槽位、哪个登记项、哪个动作键」, 载荷统一走 ui:slot-action,
 * 并且一定带 slot 字段(插件按它区分工具条、消息动作与菜单项的同一份回调)。
 * 这些槽位没有页面模型, 因此不看返回的 refresh 指示; 异步工作由插件自行发起并通知。
 */

/** 消息动作所属消息的只读定位; generating 在点击时读取宿主当前生成状态 */
export type MessageActionTarget = {
  readonly role: MessageDispatchKey
  readonly isLastMessage: boolean
}

/** 汇编消息动作只读上下文; 只读 activeId 与 streaming, 插件拿不到 store 句柄 */
export const currentMessageActionContext = (
  target: MessageActionTarget
): SlotActionMessageContext => {
  const state = useChatStore.getState()
  return {
    role: target.role,
    isLastMessage: target.isLastMessage,
    generating: state.activeId !== null && Object.hasOwn(state.streaming, state.activeId),
  }
}

/**
 * 工具条按钮、页头动作与右键菜单项: actionId 取登记描述里的 actionKey。
 * itemKey 只在右键菜单项上出现, 值是该项所针对的消息 id 或会话 id, 插件据此知道操作对象。
 * target=message 的菜单项另带该条消息的只读上下文。
 */
export const dispatchActionRow = (
  row: { readonly pluginId: string; readonly id: string; readonly actionKey: string },
  slot: 'composer.toolbar' | 'menu.item' | 'conversation.header.actions',
  itemKey?: string,
  messageTarget?: MessageActionTarget
): void => {
  getPluginEngine()?.dispatchSlotAction(row.pluginId, {
    slot,
    id: row.id,
    actionId: row.actionKey,
    ...(itemKey === undefined ? {} : { itemKey }),
    ...(messageTarget === undefined
      ? {}
      : { message: currentMessageActionContext(messageTarget) }),
  })
}

/** 消息操作行: actionId 取条目键, itemKey 带消息 id, message 带只读消息上下文 */
export const dispatchMessageAction = (
  row: { readonly pluginId: string; readonly id: string; readonly actionId: string },
  messageId: string,
  target: MessageActionTarget,
  slot: 'message.actions' | 'message.user-actions' | 'message.card' = 'message.actions'
): void => {
  getPluginEngine()?.dispatchSlotAction(row.pluginId, {
    slot,
    id: row.id,
    actionId: row.actionId,
    itemKey: messageId,
    message: currentMessageActionContext(target),
  })
}
