/**
 * 离线用例：会话历史的今天 / 昨天 / 7 天内 / 30 天内 / 按月分组。
 * 只构造纯对象 SessionSummary，并以本地时间构造函数生成固定 now 与 updatedAt；
 * 翻译由注入的 t 记录，不读取设置或浏览器状态。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { groupSessions } from './sessionGroups.js'
import type { SessionSummary } from './types.js'

const TODAY = 'sessionHistoryTimelineLabelToday'
const YESTERDAY = 'sessionHistoryTimelineLabelYesterday'
const DAYS_7 = 'sessionHistoryTimelineLabel7days'
const DAYS_30 = 'sessionHistoryTimelineLabel30days'

const local = (monthIndex: number, day: number, hour = 12, minute = 0): number =>
  new Date(2024, monthIndex, day, hour, minute).getTime()

/** 以本地 2024-06-15 12:00 为 now；参数为相对该日往前推的天数，负数表示未来。 */
const daysBefore = (days: number, hour = 12, minute = 0): number =>
  local(5, 15 - days, hour, minute)

const NOW = local(5, 15, 12)

const session = (id: string, updatedAt: number): SessionSummary => ({
  id,
  title: `会话 ${id}`,
  createdAt: updatedAt - 1000,
  updatedAt,
})

const createTranslator = () => {
  const calls: string[] = []
  const t = (key: string): string => {
    calls.push(key)
    return `t:${key}`
  }
  return { calls, t }
}

const shape = (groups: ReturnType<typeof groupSessions>) =>
  groups.map((group) => ({
    key: group.key,
    label: group.label,
    ids: group.sessions.map((item) => item.id),
  }))

test('空数组返回空分组且不调用 t', () => {
  const { calls, t } = createTranslator()
  assert.deepEqual(groupSessions([], NOW, t), [])
  assert.deepEqual(calls, [])
})

test('今天包含同一天早于和晚于 now 以及未来 diff<=0 的会话，昨天单独成组', () => {
  const { calls, t } = createTranslator()
  const todayStart = session('today-start', daysBefore(0, 0, 0))
  const todayBeforeNow = session('today-before-now', daysBefore(0, 8, 30))
  const todayAfterNow = session('today-after-now', daysBefore(0, 23, 59))
  const tomorrowEarly = session('tomorrow-early', daysBefore(-1, 1))
  const dayAfterEarly = session('day-after-early', daysBefore(-2, 1))
  const yesterdayStart = session('yesterday-start', daysBefore(1, 0, 0))
  const yesterdayEnd = session('yesterday-end', daysBefore(1, 23, 59))
  const groups = groupSessions(
    [
      todayStart,
      todayBeforeNow,
      todayAfterNow,
      tomorrowEarly,
      dayAfterEarly,
      yesterdayStart,
      yesterdayEnd,
    ],
    NOW,
    t
  )
  assert.deepEqual(shape(groups), [
    {
      key: TODAY,
      label: `t:${TODAY}`,
      ids: [
        'today-start',
        'today-before-now',
        'today-after-now',
        'tomorrow-early',
        'day-after-early',
      ],
    },
    { key: YESTERDAY, label: `t:${YESTERDAY}`, ids: ['yesterday-start', 'yesterday-end'] },
  ])
  assert.deepEqual(calls, [TODAY, YESTERDAY])
  assert.strictEqual(groups[0].sessions[0], todayStart)
  assert.strictEqual(groups[1].sessions[1], yesterdayEnd)
})

test('2..6 天归 7 天内，7..29 天归 30 天内，30 天及以上按 monthKey 分月', () => {
  const { calls, t } = createTranslator()
  const twoDays = session('two-days', daysBefore(2, 8))
  const sixDays = session('six-days', daysBefore(6, 20))
  const sevenDays = session('seven-days', daysBefore(7, 0))
  const twentyNineDays = session('twenty-nine-days', daysBefore(29, 23))
  const thirtyDays = session('thirty-days', daysBefore(30, 0))
  const thirtyOneDays = session('thirty-one-days', daysBefore(31, 23))
  const april = session('april', local(3, 30, 12))
  const groups = groupSessions(
    [twoDays, sixDays, sevenDays, twentyNineDays, thirtyDays, thirtyOneDays, april],
    NOW,
    t
  )
  assert.deepEqual(shape(groups), [
    { key: DAYS_7, label: `t:${DAYS_7}`, ids: ['two-days', 'six-days'] },
    { key: DAYS_30, label: `t:${DAYS_30}`, ids: ['seven-days', 'twenty-nine-days'] },
    { key: '2024-05', label: '2024-05', ids: ['thirty-days', 'thirty-one-days'] },
    { key: '2024-04', label: '2024-04', ids: ['april'] },
  ])
  assert.deepEqual(calls, [DAYS_7, DAYS_30])
})

test('仅相邻且同 key 的会话合并；组顺序跟随输入，非相邻同 key 与相邻跨月均不合并', () => {
  const { calls, t } = createTranslator()
  const todayA = session('today-a', daysBefore(0, 8))
  const todayB = session('today-b', daysBefore(-1, 1))
  const mayA = session('may-a', local(4, 16, 10))
  const mayB = session('may-b', local(4, 1, 9))
  const aprilA = session('april-a', local(3, 20, 9))
  const mayC = session('may-c', local(4, 10, 9))
  const todayC = session('today-c', daysBefore(0, 23))
  const aprilB = session('april-b', local(3, 30, 9))
  const input = [todayA, todayB, mayA, mayB, aprilA, mayC, todayC, aprilB]
  const snapshot = input.slice()
  const groups = groupSessions(input, NOW, t)
  assert.deepEqual(shape(groups), [
    { key: TODAY, label: `t:${TODAY}`, ids: ['today-a', 'today-b'] },
    { key: '2024-05', label: '2024-05', ids: ['may-a', 'may-b'] },
    { key: '2024-04', label: '2024-04', ids: ['april-a'] },
    { key: '2024-05', label: '2024-05', ids: ['may-c'] },
    { key: TODAY, label: `t:${TODAY}`, ids: ['today-c'] },
    { key: '2024-04', label: '2024-04', ids: ['april-b'] },
  ])
  assert.deepEqual(calls, [TODAY, TODAY])
  assert.deepEqual(input, snapshot)
  assert.strictEqual(input[0], todayA)
})

test('天差按本地零点 startOfDay 计算，而非距 now 的经过时长', () => {
  const earlyNow = local(5, 15, 1, 0)
  const lateYesterday = session('late-yesterday', local(5, 14, 23, 59))
  const startToday = session('start-today', local(5, 15, 0, 0))
  const laterToday = session('later-today', local(5, 15, 23, 0))
  const lateTwoDaysAgo = session('late-two-days-ago', local(5, 13, 23, 30))
  const { calls, t } = createTranslator()
  const groups = groupSessions([lateYesterday, startToday, laterToday, lateTwoDaysAgo], earlyNow, t)
  assert.deepEqual(shape(groups), [
    { key: YESTERDAY, label: `t:${YESTERDAY}`, ids: ['late-yesterday'] },
    { key: TODAY, label: `t:${TODAY}`, ids: ['start-today', 'later-today'] },
    { key: DAYS_7, label: `t:${DAYS_7}`, ids: ['late-two-days-ago'] },
  ])
  assert.deepEqual(calls, [YESTERDAY, TODAY, DAYS_7])
})

test('无效 updatedAt 的会话落入空 key 的月份回退分组且不调用 t', () => {
  const { calls, t } = createTranslator()
  const first = session('invalid-a', Number.NaN)
  const second = session('invalid-b', Number.NaN)
  const groups = groupSessions([first, second], NOW, t)
  assert.deepEqual(shape(groups), [{ key: '', label: '', ids: ['invalid-a', 'invalid-b'] }])
  assert.deepEqual(calls, [])
})
