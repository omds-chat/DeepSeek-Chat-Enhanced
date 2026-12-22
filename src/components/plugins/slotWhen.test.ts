/**
 * 离线用例: 宿主求值 when 与 session 作用域.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SlotEntry } from '../dsc-plugin-engine/index.js'
import { slotWhenMatches, visibleSlotEntries } from './slotWhen.js'

const sessionContext = {
  hasSession: true,
  generating: false,
}

test('when 词表按会话、生成与消息角色求值', () => {
  assert.equal(slotWhenMatches('always', sessionContext), true)
  assert.equal(slotWhenMatches('has-session', sessionContext), true)
  assert.equal(slotWhenMatches('no-session', sessionContext), false)
  assert.equal(slotWhenMatches('idle', sessionContext), true)
  assert.equal(slotWhenMatches('generating', sessionContext), false)
  assert.equal(slotWhenMatches('generating', { hasSession: true, generating: true }), true)
  assert.equal(
    slotWhenMatches('assistant-message', { ...sessionContext, messageRole: 'assistant' }),
    true
  )
  assert.equal(slotWhenMatches('user-message', { ...sessionContext, messageRole: 'assistant' }), false)
  assert.equal(slotWhenMatches('last-message', { ...sessionContext, isLastMessage: true }), true)
})

test('scope=session 在无活动会话时不投影, when 不命中不渲染', () => {
  const entries: SlotEntry[] = [
    {
      pluginId: 'dsc-alpha',
      slot: 'composer.toolbar',
      id: 'run',
      descriptor: {
        slot: 'composer.toolbar',
        id: 'run',
        label: 'Run',
        actionKey: 'run',
        when: 'generating',
      },
    },
    {
      pluginId: 'dsc-alpha',
      slot: 'overlay.notice',
      id: 'root-note',
      descriptor: {
        slot: 'overlay.notice',
        id: 'root-note',
        level: 'info',
        text: 'Root',
        when: 'no-session',
      },
    },
    {
      pluginId: 'dsc-alpha',
      slot: 'nav.panel',
      id: 'page',
      title: 'Page',
      descriptor: {
        slot: 'nav.panel',
        id: 'page',
        title: 'Page',
        blocks: [{ id: 'body', type: 'text', text: 'Body' }],
      },
    },
  ]
  assert.deepEqual(
    visibleSlotEntries(entries, { hasSession: false, generating: false }).map((entry) => entry.id),
    ['root-note', 'page']
  )
  assert.deepEqual(
    visibleSlotEntries(entries, { hasSession: true, generating: true }).map((entry) => entry.id),
    ['run', 'page']
  )
})

test('页面型槽位同样受 when 与 scope 约束: 生成开始隐藏 idle 页, 无会话隐藏会话标签页', () => {
  const entries: SlotEntry[] = [
    {
      pluginId: 'dsc-alpha',
      slot: 'nav.panel',
      id: 'dashboard',
      title: 'Dashboard',
      descriptor: {
        slot: 'nav.panel',
        id: 'dashboard',
        title: 'Dashboard',
        when: 'idle',
        blocks: [{ id: 'body', type: 'text', text: 'Body' }],
      },
    },
    {
      pluginId: 'dsc-alpha',
      slot: 'conversation.tabs',
      id: 'notes',
      title: 'Notes',
      descriptor: {
        slot: 'conversation.tabs',
        id: 'notes',
        title: 'Notes',
        blocks: [{ id: 'body', type: 'text', text: 'Body' }],
      },
    },
  ]
  assert.deepEqual(
    visibleSlotEntries(entries, { hasSession: true, generating: false }).map((entry) => entry.id),
    ['dashboard', 'notes']
  )
  assert.deepEqual(
    visibleSlotEntries(entries, { hasSession: true, generating: true }).map((entry) => entry.id),
    ['notes']
  )
  assert.deepEqual(
    visibleSlotEntries(entries, { hasSession: false, generating: false }).map((entry) => entry.id),
    []
  )
})
