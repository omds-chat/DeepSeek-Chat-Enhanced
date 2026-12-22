/**
 * 离线用例: 槽位预设目录、描述校验、when/priority 与登记排序.
 * 直接驱动 pluginSlots, 不启动整个引擎.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  SLOT_CATALOG,
  SLOT_NAMES,
  SLOT_WHEN_VALUES,
  checkSlotDescriptor,
  declareSlot,
  forgetSlot,
  forgetSlots,
  slotAllowedWhen,
  slotEntries,
  type SlotName,
  type SlotWhen,
} from './pluginSlots.js'

const acceptKey = (): boolean => true

/** 每个槽位一份最小合法描述, 供 when 与目录保留字段的矩阵用例加覆盖字段 */
const validDescriptor = (slot: SlotName): Record<string, unknown> => {
  switch (slot) {
    case 'nav.panel':
    case 'conversation.tabs':
    case 'settings.page':
    case 'session.panel.section':
    case 'nav.side':
      return {
        slot,
        id: 'entry',
        title: 'Entry',
        blocks: [{ id: 'body', type: 'text', text: 'Body' }],
      }
    case 'composer.toolbar':
    case 'conversation.header.actions':
      return { slot, id: 'entry', label: 'Run', actionKey: 'run' }
    case 'composer.notice':
      return { slot, id: 'entry', tone: 'info', text: 'Notice' }
    case 'overlay.notice':
      return { slot, id: 'entry', level: 'info', text: 'Notice' }
    case 'message.actions':
      return { slot, id: 'entry', items: [{ key: 'run', label: 'Run' }] }
    case 'menu.item':
      return { slot, id: 'entry', target: 'message', label: 'Run', actionKey: 'run' }
    case 'message.user-actions':
      return { slot, id: 'entry', items: [{ key: 'run', label: 'Run' }] }
    case 'message.card':
      return { slot, id: 'entry', key: 'assistant', title: 'Card', text: 'Body' }
  }
}

test('SLOT_CATALOG 覆盖全部槽位, 本轮不开放 replace, kind 只有 add 与 dispatch', () => {
  assert.equal(SLOT_NAMES.length, 13)
  for (const slot of SLOT_NAMES) {
    const preset = SLOT_CATALOG[slot]
    assert.ok(preset.kind === 'add' || preset.kind === 'dispatch')
    assert.ok(preset.scope === 'root' || preset.scope === 'session')
    assert.ok(preset.replaceRisk === 'none' || preset.replaceRisk === 'shadows-shipped-ui')
    assert.ok(preset.allowedWhen.length > 0)
    for (const when of preset.allowedWhen) {
      assert.ok(SLOT_WHEN_VALUES.includes(when), slot + ' 的允许 when 必须在词表内')
    }
  }
  assert.equal(SLOT_CATALOG['message.actions'].kind, 'dispatch')
  assert.equal(SLOT_CATALOG['message.card'].kind, 'dispatch')
  assert.equal(SLOT_CATALOG['overlay.notice'].scope, 'root')
  assert.equal(SLOT_CATALOG['composer.toolbar'].scope, 'session')
  assert.deepEqual(SLOT_CATALOG['nav.panel'].allowedWhen, ['always', 'has-session', 'no-session'])
  assert.deepEqual(SLOT_CATALOG['settings.page'].allowedWhen, ['always', 'has-session', 'no-session'])
  assert.deepEqual(SLOT_CATALOG['overlay.notice'].allowedWhen, ['always', 'has-session', 'no-session'])
  assert.deepEqual(SLOT_CATALOG['composer.toolbar'].allowedWhen, [
    'always',
    'has-session',
    'idle',
    'generating',
  ])
  assert.deepEqual(SLOT_CATALOG['message.card'].allowedWhen, [
    'always',
    'has-session',
    'idle',
    'generating',
    'assistant-message',
    'user-message',
    'last-message',
  ])
  assert.deepEqual(slotAllowedWhen('menu.item', 'session'), [
    'always',
    'has-session',
    'idle',
    'generating',
  ])
})

test('when 按槽位预设逐一校验: 根、会话非消息与消息槽位分别只接受各自集合', () => {
  for (const slot of SLOT_NAMES) {
    if (slot === 'menu.item') {
      continue
    }
    const allowed = slotAllowedWhen(slot)
    for (const when of SLOT_WHEN_VALUES) {
      const result = checkSlotDescriptor({ ...validDescriptor(slot), when }, acceptKey)
      if (allowed.includes(when)) {
        assert.equal(result.ok, true, slot + ' 应允许 ' + when)
        if (result.ok) {
          assert.equal(result.descriptor.when, when)
        }
      } else {
        assert.deepEqual(result, { ok: false, problem: 'invalid-when' }, slot + ' 应拒绝 ' + when)
      }
    }
    const omitted = checkSlotDescriptor(validDescriptor(slot), acceptKey)
    assert.equal(omitted.ok, true, slot + ' 省略 when 仍合法')
    if (omitted.ok) {
      assert.equal('when' in omitted.descriptor, false)
    }
  }
})

test('menu.item 按 target 收窄 when: target=session 拒绝消息角色与末轮条件', () => {
  const messageWhens: readonly SlotWhen[] = ['assistant-message', 'user-message', 'last-message']
  for (const target of ['message', 'session'] as const) {
    const allowed = slotAllowedWhen('menu.item', target)
    for (const when of SLOT_WHEN_VALUES) {
      const result = checkSlotDescriptor(
        { ...validDescriptor('menu.item'), target, when },
        acceptKey
      )
      if (allowed.includes(when)) {
        assert.equal(result.ok, true, 'menu.item/' + target + ' 应允许 ' + when)
      } else {
        assert.deepEqual(
          result,
          { ok: false, problem: 'invalid-when' },
          'menu.item/' + target + ' 应拒绝 ' + when
        )
      }
    }
    assert.equal(allowed.includes('no-session'), false)
    for (const when of messageWhens) {
      assert.equal(allowed.includes(when), target === 'message', target + ' 的 ' + when)
    }
  }
})

test('插件不得声明 kind、scope 或 replaceRisk: 任意声明在登记期拒绝', () => {
  const cases: readonly [Record<string, unknown>, 'invalid-kind' | 'invalid-scope' | 'invalid-replace-risk'][] = [
    [{ kind: 'add' }, 'invalid-kind'],
    [{ kind: 'dispatch' }, 'invalid-kind'],
    [{ kind: 'replace' }, 'invalid-kind'],
    [{ kind: 'takeover' }, 'invalid-kind'],
    [{ scope: 'root' }, 'invalid-scope'],
    [{ scope: 'session' }, 'invalid-scope'],
    [{ replaceRisk: 'none' }, 'invalid-replace-risk'],
    [{ replaceRisk: 'shadows-shipped-ui' }, 'invalid-replace-risk'],
  ]
  for (const slot of SLOT_NAMES) {
    for (const [overrides, problem] of cases) {
      assert.deepEqual(
        checkSlotDescriptor({ ...validDescriptor(slot), ...overrides }, acceptKey),
        { ok: false, problem },
        slot + ' ' + JSON.stringify(overrides)
      )
    }
  }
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
