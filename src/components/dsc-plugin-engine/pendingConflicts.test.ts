/**
 * 离线用例：待决定冲突记录的收敛、合并、清理与比较，全部只处理纯数据。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ActivationConflict, PendingConflict } from './types.js'
import {
  PAIR_DETAIL_LIMIT,
  isPendingConflictPlugin,
  mergePendingConflicts,
  pairDetailsCollapsed,
  pendingConflictId,
  prunePendingConflicts,
  readPendingConflict,
  samePendingConflicts,
} from './pendingConflicts.js'

const pair = (declarer: string, target: string, kind: ActivationConflict['kind'] = 'single'): ActivationConflict => ({
  kind,
  declarer,
  target,
})

test('冲突对详情在超过门槛时收起，门槛边界不收起', () => {
  assert.equal(pairDetailsCollapsed(PAIR_DETAIL_LIMIT - 1), false)
  assert.equal(pairDetailsCollapsed(PAIR_DETAIL_LIMIT), false)
  assert.equal(pairDetailsCollapsed(PAIR_DETAIL_LIMIT + 1), true)
})

test('组 id 对插件 id 去空、去重并按字典序拼接', () => {
  assert.equal(pendingConflictId(['dsc-b', 'dsc-a', 'dsc-b', '']), 'dsc-a+dsc-b')
  assert.equal(pendingConflictId(['', '']), '')
})

test('读回记录时按合法冲突对重建 id 与插件列表，丢弃非法项与重复项', () => {
  const record = readPendingConflict({
    id: 'stale-id',
    plugins: ['stale-plugin'],
    at: 12,
    pairs: [
      pair('dsc-b', 'dsc-a'),
      pair('dsc-b', 'dsc-a'),
      pair('dsc-a', 'dsc-a'),
      pair('dsc-a', 'dsc-b', 'weird' as ActivationConflict['kind']),
      { kind: 'single', declarer: '', target: 'dsc-a' },
      { kind: 'single', declarer: 'dsc-a', target: 'dsc-a' },
      'not-a-pair',
    ],
  })
  assert.deepEqual(record, {
    id: 'dsc-a+dsc-b',
    plugins: ['dsc-a', 'dsc-b'],
    pairs: [pair('dsc-b', 'dsc-a')],
    at: 12,
  })
})

test('读回记录拒绝非法时间、非数组与非冲突对，全部冲突对非法时返回 null', () => {
  assert.equal(readPendingConflict(null), null)
  assert.equal(readPendingConflict({ at: 1, pairs: 'x' }), null)
  assert.equal(readPendingConflict({ at: -1, pairs: [pair('dsc-a', 'dsc-b')] }), null)
  assert.equal(readPendingConflict({ at: Number.NaN, pairs: [pair('dsc-a', 'dsc-b')] }), null)
  assert.equal(readPendingConflict({ at: 1, pairs: [pair('dsc-a', 'dsc-a'), { kind: 'x' }] }), null)
})

test('合并时与已有记录有交集的冲突并入同组，并按时间升序排列', () => {
  const existing: PendingConflict[] = [
    {
      id: 'dsc-a+dsc-b',
      plugins: ['dsc-a', 'dsc-b'],
      pairs: [pair('dsc-a', 'dsc-b')],
      at: 5,
    },
    {
      id: 'dsc-c+dsc-d',
      plugins: ['dsc-c', 'dsc-d'],
      pairs: [pair('dsc-c', 'dsc-d')],
      at: 8,
    },
  ]
  const merged = mergePendingConflicts(
    existing,
    [pair('dsc-b', 'dsc-a'), pair('dsc-a', 'dsc-b')],
    10
  )
  assert.deepEqual(merged, [
    existing[1],
    {
      id: 'dsc-a+dsc-b',
      plugins: ['dsc-a', 'dsc-b'],
      pairs: [pair('dsc-b', 'dsc-a'), pair('dsc-a', 'dsc-b')],
      at: 10,
    },
  ])
})

test('合并没有交集时新增一组，空输入或全非法输入只复制已有记录', () => {
  const existing: PendingConflict[] = [
    {
      id: 'dsc-a+dsc-b',
      plugins: ['dsc-a', 'dsc-b'],
      pairs: [pair('dsc-a', 'dsc-b')],
      at: 5,
    },
  ]
  assert.deepEqual(mergePendingConflicts(existing, [], 10), existing)
  assert.deepEqual(mergePendingConflicts(existing, [pair('dsc-a', 'dsc-a')], 10), existing)
  const merged = mergePendingConflicts(existing, [pair('dsc-c', 'dsc-d')], 3)
  assert.deepEqual(
    merged.map((group) => [group.id, group.at]),
    [['dsc-c+dsc-d', 3], ['dsc-a+dsc-b', 5]]
  )
})

test('清理时一侧已不在已安装集合的冲突对整对丢弃，空组删除并计数', () => {
  const groups: PendingConflict[] = [
    {
      id: 'dsc-a+dsc-b',
      plugins: ['dsc-a', 'dsc-b'],
      pairs: [pair('dsc-a', 'dsc-b')],
      at: 1,
    },
    {
      id: 'dsc-c+dsc-d',
      plugins: ['dsc-c', 'dsc-d'],
      pairs: [pair('dsc-c', 'dsc-d')],
      at: 2,
    },
    {
      id: 'dsc-e+dsc-f+dsc-g',
      plugins: ['dsc-e', 'dsc-f', 'dsc-g'],
      pairs: [pair('dsc-e', 'dsc-f'), pair('dsc-f', 'dsc-g')],
      at: 3,
    },
  ]
  const result = prunePendingConflicts(groups, new Set(['dsc-a', 'dsc-b', 'dsc-e', 'dsc-f']))
  assert.equal(result.droppedPairs, 2)
  assert.equal(result.droppedGroups, 1)
  assert.deepEqual(result.groups, [
    groups[0],
    {
      id: 'dsc-e+dsc-f',
      plugins: ['dsc-e', 'dsc-f'],
      pairs: [pair('dsc-e', 'dsc-f')],
      at: 3,
    },
  ])
})

test('判断插件是否在待决定记录中，并比较两份记录是否等价', () => {
  const group: PendingConflict = {
    id: 'dsc-a+dsc-b',
    plugins: ['dsc-a', 'dsc-b'],
    pairs: [pair('dsc-a', 'dsc-b', 'mutual')],
    at: 5,
  }
  assert.equal(isPendingConflictPlugin([group], 'dsc-a'), true)
  assert.equal(isPendingConflictPlugin([group], 'dsc-c'), false)
  assert.equal(samePendingConflicts([group], [group]), true)
  assert.equal(samePendingConflicts([group], []), false)
  assert.equal(samePendingConflicts([group], [{ ...group, at: 6 }]), false)
  assert.equal(samePendingConflicts([group], [{ ...group, pairs: [pair('dsc-a', 'dsc-b')] }]), false)
})
