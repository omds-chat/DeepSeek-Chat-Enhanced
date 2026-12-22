/** 离线用例: 会话右栏可见内容判定, 供桌面开关与移动端入口共用. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SlotEntry } from '../dsc-plugin-engine/index.js'
import { visibleSlotEntries } from './slotWhen.js'

const host = globalThis as unknown as { __API_ORIGIN__?: string }
host.__API_ORIGIN__ = 'https://api.example.com'
const { hasSessionPanelContent } = await import('./pluginViews.js')

const sectionEntry: SlotEntry = {
  pluginId: 'dsc-alpha',
  slot: 'session.panel.section',
  id: 'summary',
  title: 'Summary',
  descriptor: {
    slot: 'session.panel.section',
    id: 'summary',
    title: 'Summary',
    when: 'idle',
    blocks: [{ id: 'body', type: 'text', text: 'Body' }],
  },
}

const sideEntry: SlotEntry = {
  pluginId: 'dsc-alpha',
  slot: 'nav.side',
  id: 'notes',
  title: 'Notes',
  descriptor: {
    slot: 'nav.side',
    id: 'notes',
    title: 'Notes',
    blocks: [{ id: 'body', type: 'text', text: 'Body' }],
  },
}

const otherEntry: SlotEntry = {
  pluginId: 'dsc-alpha',
  slot: 'composer.toolbar',
  id: 'run',
  descriptor: { slot: 'composer.toolbar', id: 'run', label: 'Run', actionKey: 'run' },
}

test('右栏内容判定只认 session.panel.section 与 nav.side', () => {
  assert.equal(hasSessionPanelContent([]), false)
  assert.equal(hasSessionPanelContent([otherEntry]), false)
  assert.equal(hasSessionPanelContent([otherEntry, sectionEntry]), true)
  assert.equal(hasSessionPanelContent([sideEntry]), true)
})

test('右栏内容判定先经可见性过滤: when 不命中时移动端入口不应出现', () => {
  const entries = [sectionEntry, sideEntry]
  assert.equal(
    hasSessionPanelContent(visibleSlotEntries(entries, { hasSession: true, generating: false })),
    true
  )
  assert.equal(
    hasSessionPanelContent(visibleSlotEntries(entries, { hasSession: true, generating: true })),
    true
  )
  const idleOnly = [sectionEntry]
  assert.equal(
    hasSessionPanelContent(visibleSlotEntries(idleOnly, { hasSession: true, generating: false })),
    true
  )
  assert.equal(
    hasSessionPanelContent(visibleSlotEntries(idleOnly, { hasSession: true, generating: true })),
    false
  )
})
