/** 离线用例: last-message 所依据的最后一轮判定. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isLastTurnMessage } from './lastTurn.js'

const roles = (...items: ('user' | 'assistant')[]) => items.map((role) => ({ role }))

const hitIndexes = (messages: ReturnType<typeof roles>): number[] =>
  messages.flatMap((_, index) => (isLastTurnMessage(messages, index) ? [index] : []))

test('last-message: 最后一轮的用户提问与助手回复都命中', () => {
  assert.deepEqual(hitIndexes(roles('user', 'assistant', 'user', 'assistant')), [2, 3])
  assert.deepEqual(hitIndexes(roles('user', 'assistant')), [0, 1])
})

test('last-message: 以用户消息收尾时只命中最后一条, 较早的连续用户消息不冒充最后一轮', () => {
  assert.deepEqual(hitIndexes(roles('user', 'assistant', 'user')), [2])
  assert.deepEqual(hitIndexes(roles('user', 'assistant', 'user', 'user')), [3])
  assert.deepEqual(hitIndexes(roles('user')), [0])
})

test('last-message: 空会话与越界下标都不命中', () => {
  const empty = roles()
  assert.equal(isLastTurnMessage(empty, 0), false)
  assert.equal(isLastTurnMessage(roles('user'), -1), false)
  assert.equal(isLastTurnMessage(roles('user'), 1), false)
})
