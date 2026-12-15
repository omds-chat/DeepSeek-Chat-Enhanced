/**
 * 离线用例：插件依赖关系、启用期依赖方阻塞与停用前置检查。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  activeDependents,
  checkDeactivatable,
  dependencyNodes,
  dependencyStatusMap,
  dependencyStatusOf,
  missingDependencies,
  type DependencyNode,
} from './dependencies.js'

const NODES: DependencyNode[] = [
  { id: 'dsc-a', state: 'active', dependencies: [] },
  { id: 'dsc-b', state: 'active', dependencies: ['dsc-a'] },
  { id: 'dsc-c', state: 'active', dependencies: ['dsc-a', 'dsc-a', 'dsc-missing'] },
  { id: 'dsc-d', state: 'inactive', dependencies: ['dsc-a'] },
  { id: 'dsc-e', state: 'registered', dependencies: ['dsc-a'] },
  { id: 'dsc-f', state: 'failed', dependencies: ['dsc-a'] },
  { id: 'dsc-g', state: 'active', dependencies: ['dsc-g'] },
]

test('未满足依赖按清单顺序去重，只有 active 记录算已满足', () => {
  const index = dependencyNodes(NODES)
  assert.deepEqual(missingDependencies({ id: 'dsc-b', state: 'active', dependencies: ['dsc-a'] }, index), [])
  assert.deepEqual(missingDependencies({ id: 'dsc-x', state: 'active', dependencies: ['dsc-a', 'dsc-d', 'dsc-e', 'dsc-f'] }, index), [
    'dsc-d',
    'dsc-e',
    'dsc-f',
  ])
  assert.deepEqual(missingDependencies({ id: 'dsc-y', state: 'active', dependencies: ['dsc-missing', 'dsc-other', 'dsc-missing'] }, index), [
    'dsc-missing',
    'dsc-other',
  ])
})

test('已启用依赖方按 id 排序，排除停用、未启用与自身依赖', () => {
  assert.deepEqual(activeDependents('dsc-a', NODES), ['dsc-b', 'dsc-c'])
  assert.deepEqual(activeDependents('dsc-g', NODES), [])
  assert.deepEqual(activeDependents('dsc-dsc', NODES), [])
})

test('单个插件状态同时给出缺失依赖与启用依赖方', () => {
  assert.deepEqual(dependencyStatusOf('dsc-a', NODES), {
    missing: [],
    dependents: ['dsc-b', 'dsc-c'],
    dependencyMissing: false,
    dependentBlocked: true,
  })
  assert.deepEqual(dependencyStatusOf('dsc-c', NODES), {
    missing: ['dsc-missing'],
    dependents: [],
    dependencyMissing: true,
    dependentBlocked: false,
  })
  assert.deepEqual(dependencyStatusOf('unknown', NODES), {
    missing: [],
    dependents: [],
    dependencyMissing: false,
    dependentBlocked: false,
  })
})

test('状态表为每个已登记插件生成依赖状态', () => {
  const map = dependencyStatusMap(NODES)
  assert.equal(map.size, NODES.length)
  assert.deepEqual(map.get('dsc-a'), dependencyStatusOf('dsc-a', NODES))
  assert.deepEqual(map.get('dsc-c'), dependencyStatusOf('dsc-c', NODES))
})

test('存在启用中的依赖方时拒绝停用，force 只回显不改变结论', () => {
  assert.deepEqual(checkDeactivatable('dsc-b', NODES), { ok: true })
  assert.deepEqual(checkDeactivatable('dsc-g', NODES), { ok: true })
  assert.deepEqual(checkDeactivatable('dsc-a', NODES), {
    ok: false,
    reason: 'depended-on',
    dependents: ['dsc-b', 'dsc-c'],
    forced: false,
  })
  assert.deepEqual(checkDeactivatable('dsc-a', NODES, { force: true }), {
    ok: false,
    reason: 'depended-on',
    dependents: ['dsc-b', 'dsc-c'],
    forced: true,
  })
})
