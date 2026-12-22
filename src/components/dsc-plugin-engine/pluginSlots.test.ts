/**
 * 离线用例: 槽位预设目录、描述校验、when/priority 与登记排序.
 * 直接驱动 pluginSlots, 不启动整个引擎.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  SLOT_CATALOG,
  SLOT_NAMES,
  checkSlotDescriptor,
  declareSlot,
  forgetSlot,
  forgetSlots,
  slotEntries,
} from './pluginSlots.js'

const acceptKey = (): boolean => true

test('SLOT_CATALOG 覆盖全部槽位, 本轮不开放 replace, kind 只有 add 与 dispatch', () => {
  assert.equal(SLOT_NAMES.length, 13)
  for (const slot of SLOT_NAMES) {
    const preset = SLOT_CATALOG[slot]
    assert.ok(preset.kind === 'add' || preset.kind === 'dispatch')
    assert.ok(preset.scope === 'root' || preset.scope === 'session')
    assert.ok(preset.replaceRisk === 'none' || preset.replaceRisk === 'shadows-shipped-ui')
  }
  assert.equal(SLOT_CATALOG['message.actions'].kind, 'dispatch')
  assert.equal(SLOT_CATALOG['message.card'].kind, 'dispatch')
  assert.equal(SLOT_CATALOG['overlay.notice'].scope, 'root')
  assert.equal(SLOT_CATALOG['composer.toolbar'].scope, 'session')
})

test('旧描述继续可用: message.actions 不给 key, composer.toolbar 不给 side', () => {
  const actions = checkSlotDescriptor(
    {
      slot: 'message.actions',
      id: 'tools',
      items: [{ key: 'copy', label: 'Copy' }],
    },
    acceptKey
  )
  assert.equal(actions.ok, true)
  if (actions.ok) {
    assert.equal(actions.descriptor.slot, 'message.actions')
    assert.equal('key' in actions.descriptor ? actions.descriptor.key : undefined, undefined)
  }
  const toolbar = checkSlotDescriptor(
    {
      slot: 'composer.toolbar',
      id: 'run',
      label: 'Run',
      actionKey: 'run',
    },
    acceptKey
  )
  assert.equal(toolbar.ok, true)
  if (toolbar.ok && toolbar.descriptor.slot === 'composer.toolbar') {
    assert.equal(toolbar.descriptor.side, undefined)
  }
})

test('非法 when、priority、side、dispatch key 在登记期拒绝', () => {
  assert.deepEqual(
    checkSlotDescriptor(
      { slot: 'nav.panel', id: 'page', title: 'Page', blocks: [{ id: 't', type: 'text', text: 'x' }], when: 'later' },
      acceptKey
    ),
    { ok: false, problem: 'invalid-when' }
  )
  assert.deepEqual(
    checkSlotDescriptor(
      {
        slot: 'composer.toolbar',
        id: 'run',
        label: 'Run',
        actionKey: 'run',
        priority: Number.NaN,
      },
      acceptKey
    ),
    { ok: false, problem: 'invalid-priority' }
  )
  assert.deepEqual(
    checkSlotDescriptor(
      {
        slot: 'composer.toolbar',
        id: 'run',
        label: 'Run',
        actionKey: 'run',
        side: 'center',
      },
      acceptKey
    ),
    { ok: false, problem: 'invalid-side' }
  )
  assert.deepEqual(
    checkSlotDescriptor(
      {
        slot: 'message.actions',
        id: 'tools',
        key: 'system',
        items: [{ key: 'copy', label: 'Copy' }],
      },
      acceptKey
    ),
    { ok: false, problem: 'invalid-key' }
  )
  assert.deepEqual(
    checkSlotDescriptor(
      {
        slot: 'message.card',
        id: 'card',
        title: 'Card',
        text: 'Body',
      },
      acceptKey
    ),
    { ok: false, problem: 'invalid-key' }
  )
})

test('新槽位描述可登记: user-actions、header.actions、message.card', () => {
  const userActions = checkSlotDescriptor(
    {
      slot: 'message.user-actions',
      id: 'user-tools',
      items: [{ key: 'cite', label: 'Cite' }],
    },
    acceptKey
  )
  assert.equal(userActions.ok, true)
  const header = checkSlotDescriptor(
    {
      slot: 'conversation.header.actions',
      id: 'export',
      label: 'Export',
      actionKey: 'export',
    },
    acceptKey
  )
  assert.equal(header.ok, true)
  const card = checkSlotDescriptor(
    {
      slot: 'message.card',
      id: 'note',
      key: 'assistant',
      title: 'Note',
      text: 'Body',
      items: [{ key: 'open', label: 'Open' }],
    },
    acceptKey
  )
  assert.equal(card.ok, true)
})

test('slotEntries 按 priority 再 order 再登记序排列', () => {
  const pluginA = 'dsc-slot-sort-a'
  const pluginB = 'dsc-slot-sort-b'
  forgetSlots(pluginA)
  forgetSlots(pluginB)
  const first = checkSlotDescriptor(
    {
      slot: 'composer.toolbar',
      id: 'late',
      label: 'Late',
      actionKey: 'late',
      priority: 2,
      order: 0,
    },
    acceptKey
  )
  const second = checkSlotDescriptor(
    {
      slot: 'composer.toolbar',
      id: 'early-high-order',
      label: 'High',
      actionKey: 'high',
      priority: 1,
      order: 5,
    },
    acceptKey
  )
  const third = checkSlotDescriptor(
    {
      slot: 'composer.toolbar',
      id: 'early-low-order',
      label: 'Low',
      actionKey: 'low',
      priority: 1,
      order: 1,
    },
    acceptKey
  )
  assert.equal(first.ok && second.ok && third.ok, true)
  if (!first.ok || !second.ok || !third.ok) {
    return
  }
  declareSlot(pluginA, first.descriptor)
  declareSlot(pluginA, second.descriptor)
  declareSlot(pluginB, third.descriptor)
  const ids = slotEntries()
    .filter(
      (entry) =>
        entry.slot === 'composer.toolbar' &&
        (entry.pluginId === pluginA || entry.pluginId === pluginB)
    )
    .map((entry) => entry.id)
  assert.deepEqual(ids, ['early-low-order', 'early-high-order', 'late'])
  forgetSlots(pluginA)
  forgetSlots(pluginB)
})

test('同插件同槽位同 id 重登记换新代次, 旧句柄的释放不撤销新登记', () => {
  const pluginId = 'dsc-slot-generation'
  forgetSlots(pluginId)
  try {
    const oldCheck = checkSlotDescriptor(
      { slot: 'composer.toolbar', id: 'run', label: 'Old', actionKey: 'run' },
      acceptKey
    )
    const newCheck = checkSlotDescriptor(
      { slot: 'composer.toolbar', id: 'run', label: 'New', actionKey: 'run' },
      acceptKey
    )
    assert.equal(oldCheck.ok && newCheck.ok, true)
    if (!oldCheck.ok || !newCheck.ok) {
      return
    }

    const oldGeneration = declareSlot(pluginId, oldCheck.descriptor)
    const newGeneration = declareSlot(pluginId, newCheck.descriptor)
    assert.notEqual(newGeneration, oldGeneration)

    forgetSlot(pluginId, 'composer.toolbar', 'run', oldGeneration)
    const kept = slotEntries().find(
      (entry) => entry.pluginId === pluginId && entry.slot === 'composer.toolbar' && entry.id === 'run'
    )
    assert.equal(kept?.descriptor, newCheck.descriptor)

    forgetSlot(pluginId, 'composer.toolbar', 'run', newGeneration)
    assert.equal(
      slotEntries().some(
        (entry) => entry.pluginId === pluginId && entry.slot === 'composer.toolbar' && entry.id === 'run'
      ),
      false
    )
  } finally {
    forgetSlots(pluginId)
  }
})
