/** 离线用例: 消息动作只读上下文取点击时的会话生成状态, 不暴露 store. */
import assert from 'node:assert/strict'
import { test } from 'node:test'

const host = globalThis as unknown as { __API_ORIGIN__?: string }
host.__API_ORIGIN__ = 'https://api.example.com'
const { currentMessageActionContext } = await import('./slotActions.js')
const { useChatStore } = await import('../../services/chat/store.js')

test('消息动作只读上下文带角色、末轮与点击时的生成状态', () => {
  const before = useChatStore.getState()
  const controller = new AbortController()
  try {
    useChatStore.setState({ activeId: 's1', streaming: { s1: controller } })
    assert.deepEqual(currentMessageActionContext({ role: 'assistant', isLastMessage: true }), {
      role: 'assistant',
      isLastMessage: true,
      generating: true,
    })
    assert.deepEqual(currentMessageActionContext({ role: 'user', isLastMessage: false }), {
      role: 'user',
      isLastMessage: false,
      generating: true,
    })
    useChatStore.setState({ activeId: 's1', streaming: {} })
    assert.equal(currentMessageActionContext({ role: 'user', isLastMessage: true }).generating, false)
    useChatStore.setState({ activeId: 's2', streaming: { s1: controller } })
    assert.equal(currentMessageActionContext({ role: 'assistant', isLastMessage: false }).generating, false)
    useChatStore.setState({ activeId: null, streaming: { s1: controller } })
    assert.equal(currentMessageActionContext({ role: 'assistant', isLastMessage: true }).generating, false)
  } finally {
    useChatStore.setState({ activeId: before.activeId, streaming: before.streaming })
  }
})
