/**
 * 供应端点注册表订阅的离线用例: 声明、替换、注销与清空的通知口径、版本递增、退订与订阅者异常隔离。
 * 只使用注册表本身, 不建 core 门面、不联网。
 */
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import type { CoreSourceDescriptor } from '../dsc-core/source-catalog.js'
import {
  declareSource,
  findSource,
  forgetSource,
  forgetSources,
  resetSources,
  sourceRegistryRevision,
  sourceView,
  subscribeSourceRegistry,
} from './sources.js'

const sourceId = 'custom-openai'

const atA: CoreSourceDescriptor = {
  id: sourceId,
  label: 'Gateway A',
  format: 'openai-chat',
  baseUrl: 'https://a.example.com',
  capabilities: ['text.generate', 'models.list'],
}

const atB: CoreSourceDescriptor = {
  ...atA,
  baseUrl: 'https://b.example.com',
}

beforeEach(() => {
  resetSources()
})

test('subscribeSourceRegistry: 声明、替换、注销与清空各通知一次, 无实际变化不通知', () => {
  const calls: string[] = []
  const dispose = subscribeSourceRegistry(() => {
    calls.push(findSource(sourceId)?.baseUrl ?? 'none')
  })
  try {
    assert.equal(sourceRegistryRevision(), 0)
    declareSource('plugin-a', atA)
    assert.deepEqual(calls, [atA.baseUrl])
    assert.equal(sourceRegistryRevision(), 1)
    declareSource('plugin-a', atA)
    assert.deepEqual(calls, [atA.baseUrl], '完全相同的重复声明不通知')
    assert.equal(sourceRegistryRevision(), 1)
    declareSource('plugin-a', atB)
    assert.deepEqual(calls, [atA.baseUrl, atB.baseUrl])
    assert.equal(sourceRegistryRevision(), 2)
    declareSource('plugin-b', atB)
    assert.deepEqual(calls, [atA.baseUrl, atB.baseUrl, atB.baseUrl], '第二个 owner 合入也通知')
    assert.equal(sourceRegistryRevision(), 3)
    declareSource('plugin-b', atB)
    assert.equal(calls.length, 3, '后声明方重复提交相同定义不通知')
    forgetSource('plugin-a', 'missing-id')
    assert.equal(calls.length, 3, '注销不存在的条目不动注册表也不通知')
    forgetSource('plugin-a', sourceId)
    assert.equal(calls.length, 4)
    assert.equal(calls[3], atB.baseUrl, '通知时新视图已可见')
    forgetSource('plugin-a', sourceId)
    assert.equal(calls.length, 4, '重复注销不通知')
    forgetSource('plugin-b', 'missing-id')
    assert.equal(calls.length, 4)
    forgetSources('plugin-b')
    assert.equal(calls.length, 5)
    assert.equal(calls[4], 'none')
    forgetSources('plugin-b')
    assert.equal(calls.length, 5, '没有声明的 owner 注销不通知')
    declareSource('plugin-a', atA)
    assert.equal(calls.length, 6)
    resetSources()
    assert.equal(calls.length, 7)
    resetSources()
    assert.equal(calls.length, 7, '清空空表不通知')
  } finally {
    dispose()
    resetSources()
  }
})

test('subscribeSourceRegistry: dispose 后不再通知; 同一 listener 只占一份', () => {
  let calls = 0
  const listener = () => {
    calls += 1
  }
  const dispose = subscribeSourceRegistry(listener)
  subscribeSourceRegistry(listener)
  declareSource('plugin-a', atA)
  assert.equal(calls, 1)
  dispose()
  declareSource('plugin-a', atB)
  assert.equal(calls, 1, '退订后同一 listener 不再被调用')
  dispose()
  resetSources()
})

test('subscribeSourceRegistry: 订阅者抛错不影响其他订阅者, 也不回滚已生效的声明', () => {
  const calls: string[] = []
  const disposeBad = subscribeSourceRegistry(() => {
    calls.push('bad')
    throw new Error('listener failed')
  })
  const disposeGood = subscribeSourceRegistry(() => {
    calls.push('good')
  })
  try {
    const before = sourceRegistryRevision()
    assert.doesNotThrow(() => declareSource('plugin-a', atA))
    assert.deepEqual(calls, ['bad', 'good'])
    assert.equal(findSource(sourceId)?.baseUrl, atA.baseUrl)
    assert.equal(sourceRegistryRevision(), before + 1)
    assert.deepEqual(sourceView().owners[sourceId], ['plugin-a'])
  } finally {
    disposeBad()
    disposeGood()
  }
})

test('subscribeSourceRegistry: 冲突声明的变化也通知, 冲突落败方不改变生效定义', () => {
  declareSource('plugin-a', atA)
  const seen: string[] = []
  const dispose = subscribeSourceRegistry(() => {
    const view = sourceView()
    seen.push(view.conflicts.map((conflict) => conflict.rejectedOwner).join(','))
  })
  try {
    declareSource('plugin-b', atB)
    assert.deepEqual(seen, ['plugin-b'])
    assert.equal(findSource(sourceId)?.baseUrl, atA.baseUrl)
    forgetSource('plugin-b', sourceId)
    assert.deepEqual(seen, ['plugin-b', ''])
    assert.equal(findSource(sourceId)?.baseUrl, atA.baseUrl)
  } finally {
    dispose()
  }
})
