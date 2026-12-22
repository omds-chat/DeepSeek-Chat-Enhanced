/**
 * 离线用例: 会话摘要的只读 generating 字段.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isSessionGenerating, toCoreSessionSummary } from './sessionSummary.js'

test('generating 只看 streaming 表是否含该会话 id', () => {
  assert.equal(isSessionGenerating('s1', { s1: {} }), true)
  assert.equal(isSessionGenerating('s1', { s2: {} }), false)
  assert.equal(isSessionGenerating('s1', {}), false)
})

test('toCoreSessionSummary 写入只读 generating, 不带消息', () => {
  assert.deepEqual(
    toCoreSessionSummary(
      { id: 's1', title: 'Hello', createdAt: 1, updatedAt: 2 },
      true
    ),
    { id: 's1', title: 'Hello', createdAt: 1, updatedAt: 2, generating: true }
  )
})
