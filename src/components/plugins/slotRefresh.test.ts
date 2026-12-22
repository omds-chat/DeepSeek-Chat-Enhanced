/**
 * 离线用例: 公共登记表读取不触发 onSlotData; 位置型表面只刷新指定槽位.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SlotEntry, SlotModelResult, SlotName } from '../dsc-plugin-engine/pluginSlots.js'
import { applyRefreshableSlotModels, publicSlotRegistryEntries } from './slotRefresh.js'

const pageEntry: SlotEntry = {
  pluginId: 'dsc-humanize',
  slot: 'conversation.tabs',
  id: 'humanize',
  title: 'Humanize',
  descriptor: {
    slot: 'conversation.tabs',
    id: 'humanize',
    title: 'Humanize',
    blocks: [{ id: 'body', type: 'text', text: 'page' }],
  },
}

const noticeEntry: SlotEntry = {
  pluginId: 'dsc-humanize',
  slot: 'composer.notice',
  id: 'hint',
  descriptor: {
    slot: 'composer.notice',
    id: 'hint',
    tone: 'info',
    text: 'registered',
  },
}

const toolbarEntry: SlotEntry = {
  pluginId: 'dsc-humanize',
  slot: 'composer.toolbar',
  id: 'run',
  descriptor: {
    slot: 'composer.toolbar',
    id: 'run',
    label: 'Run',
    actionKey: 'run',
  },
}

test('公共登记表读取原样返回登记项, 不调用 readSlot', () => {
  const entries = [pageEntry, noticeEntry, toolbarEntry]
  const snapshot = publicSlotRegistryEntries(entries)
  assert.equal(snapshot, entries)
  assert.equal(snapshot[0]?.descriptor, pageEntry.descriptor)
  assert.equal(snapshot[1]?.descriptor, noticeEntry.descriptor)
})

test('位置型表面只对指定可刷新槽位索取模型, 页面型与其它槽位不触发', () => {
  const calls: { slot: SlotName; id: string }[] = []
  const readSlot = (_pluginId: string, slot: SlotName, id: string): SlotModelResult => {
    calls.push({ slot, id })
    if (slot === 'composer.notice' && id === 'hint') {
      return {
        ok: true,
        model: {
          slot: 'composer.notice',
          id: 'hint',
          tone: 'warning',
          text: 'refreshed',
        },
      }
    }
    return { ok: false, code: 'no-slot' }
  }
  const refreshed = applyRefreshableSlotModels(
    [pageEntry, noticeEntry, toolbarEntry],
    ['composer.notice', 'conversation.tabs'],
    readSlot
  )
  assert.deepEqual(calls, [{ slot: 'composer.notice', id: 'hint' }])
  const notice = refreshed.find((entry) => entry.slot === 'composer.notice')
  assert.equal(notice?.descriptor.slot, 'composer.notice')
  if (notice?.descriptor.slot === 'composer.notice') {
    assert.equal(notice.descriptor.text, 'refreshed')
    assert.equal(notice.descriptor.tone, 'warning')
  }
  assert.equal(refreshed.find((entry) => entry.slot === 'conversation.tabs')?.descriptor, pageEntry.descriptor)
  assert.equal(refreshed.find((entry) => entry.slot === 'composer.toolbar')?.descriptor, toolbarEntry.descriptor)
})

test('表面过滤先于读取: 不命中当前表面的位置型登记不调用 readSlot', () => {
  const calls: { slot: SlotName; id: string }[] = []
  const readSlot = (_pluginId: string, slot: SlotName, id: string): SlotModelResult => {
    calls.push({ slot, id })
    return { ok: false, code: 'no-slot' }
  }
  applyRefreshableSlotModels(
    [noticeEntry, toolbarEntry, pageEntry],
    ['composer.notice', 'composer.toolbar', 'conversation.tabs'],
    readSlot,
    (entry) => entry.slot === 'composer.toolbar'
  )
  assert.deepEqual(calls, [{ slot: 'composer.toolbar', id: 'run' }])
})
