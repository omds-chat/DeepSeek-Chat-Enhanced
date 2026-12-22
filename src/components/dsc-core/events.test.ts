/** 离线用例: events:session 的只读生成开始/结束事件沿用 session:changed 广播. */
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import type { CoreEvent } from './types.js'

const host = globalThis as unknown as { __API_ORIGIN__?: string }
host.__API_ORIGIN__ = 'https://api.example.com'
const { createCredential, issueTicket, openCore } = await import('./index.js')
const { useChatStore } = await import('../../services/chat/store.js')

const core = openCore(createCredential('events-test'))
const initial = {
  activeId: useChatStore.getState().activeId,
  sessions: useChatStore.getState().sessions,
  streaming: useChatStore.getState().streaming,
}

const listen = (): { events: CoreEvent[]; stop: () => void } => {
  const events: CoreEvent[] = []
  const credential = createCredential('events-test')
  const stop = core.subscribe(
    { credential, ticket: issueTicket('events:session') },
    (event) => events.push(event)
  )
  return { events, stop }
}

afterEach(() => {
  useChatStore.setState(initial)
})

test('events:session 在生成开始时广播会话级变化与 generation 变化', () => {
  const { events, stop } = listen()
  useChatStore.setState({ activeId: 's1', streaming: {} })
  events.length = 0
  const controller = new AbortController()
  useChatStore.setState((state) => ({ streaming: { ...state.streaming, s1: controller } }))
  assert.deepEqual(events, [
    {
      type: 'session:changed',
      activeId: 's1',
      generating: true,
      generation: { sessionId: 's1', generating: true },
    },
  ])
  events.length = 0
  useChatStore.setState({ streaming: {} })
  assert.deepEqual(events, [
    {
      type: 'session:changed',
      activeId: 's1',
      generating: false,
      generation: { sessionId: 's1', generating: false },
    },
  ])
  stop()
})

test('后台会话生成起止可辨认, 活动会话切换与无状态变化不伪造生成事件', () => {
  const controller = new AbortController()
  useChatStore.setState({ activeId: 's1', sessions: [], streaming: {} })
  const { events, stop } = listen()
  useChatStore.setState({ streaming: { s2: controller } })
  assert.deepEqual(events, [
    {
      type: 'session:changed',
      activeId: 's1',
      generating: false,
      generation: { sessionId: 's2', generating: true },
    },
  ])
  events.length = 0
  useChatStore.setState({ activeId: 's2' })
  assert.deepEqual(events, [{ type: 'session:changed', activeId: 's2', generating: true }])
  assert.equal('generation' in events[0], false)
  events.length = 0
  useChatStore.setState({ ready: true })
  assert.deepEqual(events, [])
  useChatStore.setState({ streaming: {} })
  assert.deepEqual(events, [
    {
      type: 'session:changed',
      activeId: 's2',
      generating: false,
      generation: { sessionId: 's2', generating: false },
    },
  ])
  events.length = 0
  stop()
  useChatStore.setState({ streaming: { s2: controller } })
  assert.deepEqual(events, [])
})
