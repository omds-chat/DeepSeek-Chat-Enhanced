type RoleMessage = { readonly role: 'user' | 'assistant' }

/**
 * 消息是否属于最后一轮: 最后一条总是命中; 最后一条是助手回复时, 紧邻其前的用户提问同属这一轮。
 * 末尾异常连续出现两条用户消息时, 较早的那条不属于最后一轮。
 */
export const isLastTurnMessage = (messages: readonly RoleMessage[], index: number): boolean => {
  if (index < 0 || index >= messages.length) {
    return false
  }
  if (index === messages.length - 1) {
    return true
  }
  return (
    index === messages.length - 2 &&
    messages[index]?.role === 'user' &&
    messages[index + 1]?.role === 'assistant'
  )
}
