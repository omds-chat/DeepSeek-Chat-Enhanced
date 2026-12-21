/**
 * 离线用例：按会话标题过滤。只构造纯对象 SessionSummary，不读取设置或浏览器状态。
 * 空标题按界面展示文案匹配，中文「新对话」、英文「New chat」。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { filterSessionsByTitle } from './sessionSearch.js'
import type { SessionSummary } from './types.js'

const UNTITLED_ZH = '新对话'
const UNTITLED_EN = 'New chat'

const session = (id: string, title: string): SessionSummary => ({
  id,
  title,
  createdAt: 1,
  updatedAt: 2,
})

const alpha = session('a', 'Alpha 对话')
const beta = session('b', 'Beta notes')
const untitled = session('c', '')
const mixed = session('d', 'DeepSeek Chat')
const list = [alpha, beta, untitled, mixed]

test('空查询与只含空白的查询返回原列表且不复制', () => {
  assert.strictEqual(filterSessionsByTitle(list, '', UNTITLED_ZH), list)
  assert.strictEqual(filterSessionsByTitle(list, '   ', UNTITLED_ZH), list)
  assert.strictEqual(filterSessionsByTitle(list, '\t\n', UNTITLED_ZH), list)
})

test('查询去掉首尾空白后再按标题子串匹配', () => {
  assert.deepEqual(
    filterSessionsByTitle(list, '  Alpha  ', UNTITLED_ZH).map((item) => item.id),
    ['a']
  )
  assert.deepEqual(
    filterSessionsByTitle(list, 'notes', UNTITLED_ZH).map((item) => item.id),
    ['b']
  )
})

test('匹配忽略大小写', () => {
  assert.deepEqual(
    filterSessionsByTitle(list, 'deepseek', UNTITLED_ZH).map((item) => item.id),
    ['d']
  )
  assert.deepEqual(
    filterSessionsByTitle(list, 'BETA', UNTITLED_ZH).map((item) => item.id),
    ['b']
  )
})

test('无匹配时返回空数组', () => {
  assert.deepEqual(filterSessionsByTitle(list, '不存在', UNTITLED_ZH), [])
})

test('空标题会话能被界面展示文案「新对话」或「New chat」命中', () => {
  assert.deepEqual(
    filterSessionsByTitle([untitled], '新对话', UNTITLED_ZH).map((item) => item.id),
    ['c']
  )
  assert.deepEqual(
    filterSessionsByTitle([untitled], '对话', UNTITLED_ZH).map((item) => item.id),
    ['c']
  )
  assert.deepEqual(
    filterSessionsByTitle([untitled], 'New chat', UNTITLED_EN).map((item) => item.id),
    ['c']
  )
  assert.deepEqual(
    filterSessionsByTitle([untitled], 'new', UNTITLED_EN).map((item) => item.id),
    ['c']
  )
  assert.deepEqual(
    filterSessionsByTitle(list, '新对话', UNTITLED_ZH).map((item) => item.id),
    ['c']
  )
})

test('过滤不改写入参顺序与对象引用', () => {
  const snapshot = list.slice()
  const filtered = filterSessionsByTitle(list, 'a', UNTITLED_ZH)
  assert.deepEqual(list, snapshot)
  assert.strictEqual(list[0], alpha)
  assert.ok(filtered.every((item) => list.includes(item)))
  assert.deepEqual(
    filtered.map((item) => item.id),
    ['a', 'b', 'd']
  )
})
