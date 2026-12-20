/**
 * 离线用例：日期格式化、字节格式化与月份键的本地时区输出、边界和非法输入。
 * 日期由本地构造器生成；时区偏移取自被测日期自身的 getTimezoneOffset()，不依赖运行环境时区。
 * 类型签名外的 null 不作断言：运行时 new Date(null) 会按纪元 0 解析，属于 JavaScript 隐式转换，不在公开契约内。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatBytes, formatDate, formatDateTime, monthKey } from './format.js'

const pad2 = (value: number): string => String(value).padStart(2, '0')

const localDate = (date: Date): string =>
  `${String(date.getFullYear()).padStart(4, '0')}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`

const localZone = (date: Date): string => {
  const offset = -date.getTimezoneOffset()
  const sign = offset >= 0 ? '+' : '-'
  const minutes = Math.abs(offset)
  return `${sign}${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}`
}

const localDateTime = (date: Date): string =>
  `${localDate(date)} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}${localZone(date)}`

test('formatDate 默认以连字符拼接本地年月日，并支持斜杠分隔符', () => {
  const date = new Date(2024, 5, 15, 9, 7, 3)
  assert.equal(formatDate(date), '2024-06-15')
  assert.equal(formatDate(date, '-'), '2024-06-15')
  assert.equal(formatDate(date, '/'), '2024/06/15')
})

test('formatDate 对个位月日补零，并覆盖闰年与月末跨月', () => {
  assert.equal(formatDate(new Date(2024, 0, 2, 3, 4, 5)), '2024-01-02')
  assert.equal(formatDate(new Date(2024, 8, 9, 0, 0, 0)), '2024-09-09')
  assert.equal(formatDate(new Date(2024, 11, 31, 23, 59, 59)), '2024-12-31')
  assert.equal(formatDate(new Date(2024, 1, 29)), '2024-02-29')
  assert.equal(formatDate(new Date(2023, 1, 29)), '2023-03-01')
})

test('formatDate 接受 Date、时间戳数字与本地日期时间字符串输入', () => {
  const date = new Date(2024, 5, 15, 12, 0, 0)
  assert.equal(formatDate(date), '2024-06-15')
  assert.equal(formatDate(date.getTime()), '2024-06-15')
  assert.equal(formatDate('2024-06-15T12:00:00'), '2024-06-15')
  assert.equal(formatDate('2024-06-15T12:00:00', '/'), '2024/06/15')
  const epoch = new Date(0)
  assert.equal(formatDate(0), localDate(epoch))
})

test('formatDate 将年份至少补足四位，五位年份不截断', () => {
  const year42 = new Date(0)
  year42.setFullYear(42, 0, 3)
  year42.setHours(0, 0, 0, 0)
  assert.equal(formatDate(year42), '0042-01-03')
  const year999 = new Date(0)
  year999.setFullYear(999, 11, 31)
  year999.setHours(0, 0, 0, 0)
  assert.equal(formatDate(year999), '0999-12-31')
  assert.equal(formatDate(new Date(10000, 0, 1)), '10000-01-01')
})

test('formatDate 对空串、无效字符串、NaN 与 Invalid Date 返回 null', () => {
  const values: (string | number | Date)[] = ['', 'not-a-date', '2024-13-45', NaN, new Date(NaN)]
  for (const value of values) {
    assert.equal(formatDate(value), null, String(value))
    assert.equal(formatDate(value, '/'), null, String(value))
  }
  assert.equal(formatDate(undefined as unknown as Date), null)
})

test('formatBytes 对非正数、NaN 与正负无穷大返回 0 B', () => {
  for (const value of [-Infinity, -1024, -1, -0.4, -0, 0, NaN, Infinity]) {
    assert.equal(formatBytes(value), '0 B', String(value))
  }
})

test('formatBytes 对小于 1024 的正值四舍五入为整数 B', () => {
  const cases: [number, string][] = [
    [Number.EPSILON, '0 B'],
    [0.4, '0 B'],
    [0.5, '1 B'],
    [1.4, '1 B'],
    [1.5, '2 B'],
    [2.5, '3 B'],
    [1023, '1023 B'],
    [1023.4, '1023 B'],
    [1023.5, '1024 B'],
    [1023.9, '1024 B'],
  ]
  for (const [value, expected] of cases) {
    assert.equal(formatBytes(value), expected, String(value))
  }
})

test('formatBytes 达到 1024 后按 KB toFixed(1) 输出', () => {
  const cases: [number, string][] = [
    [1024, '1.0 KB'],
    [1024.4, '1.0 KB'],
    [1075.2, '1.1 KB'],
    [1280, '1.3 KB'],
    [1536, '1.5 KB'],
    [2304, '2.3 KB'],
    [1048575, '1024.0 KB'],
  ]
  for (const [value, expected] of cases) {
    assert.equal(formatBytes(value), expected, String(value))
  }
})

test('formatBytes 达到 1048576 后按 MB toFixed(1) 输出，大数不切换单位', () => {
  const cases: [number, string][] = [
    [1048576, '1.0 MB'],
    [1310720, '1.3 MB'],
    [1572864, '1.5 MB'],
    [10485760, '10.0 MB'],
    [1024 ** 3, '1024.0 MB'],
    [1024 ** 4, '1048576.0 MB'],
    [1024 ** 5, '1073741824.0 MB'],
  ]
  for (const [value, expected] of cases) {
    assert.equal(formatBytes(value), expected, String(value))
  }
})

test('monthKey 以本地年月输出 YYYY-MM，并对个位月份补零', () => {
  assert.equal(monthKey(new Date(2024, 0, 15)), '2024-01')
  assert.equal(monthKey(new Date(2024, 5, 15, 9, 7, 3)), '2024-06')
  assert.equal(monthKey(new Date(2024, 8, 9, 23, 59, 59)), '2024-09')
  assert.equal(monthKey(new Date(2024, 10, 30)), '2024-11')
  assert.equal(monthKey(new Date(2024, 11, 31, 23, 59, 59)), '2024-12')
})

test('monthKey 接受 Date、时间戳数字与本地日期时间字符串输入', () => {
  const date = new Date(2024, 5, 15, 12, 0, 0)
  assert.equal(monthKey(date), '2024-06')
  assert.equal(monthKey(date.getTime()), '2024-06')
  assert.equal(monthKey('2024-06-15T12:00:00'), '2024-06')
  const december = new Date(2024, 11, 31, 23, 59, 59)
  assert.equal(monthKey(december.getTime()), '2024-12')
})

test('monthKey 对空串、无效字符串、NaN 与 Invalid Date 返回 null', () => {
  const values: (string | number | Date)[] = ['', 'not-a-date', '2024-13-01', NaN, new Date(NaN)]
  for (const value of values) {
    assert.equal(monthKey(value), null, String(value))
  }
  assert.equal(monthKey(undefined as unknown as Date), null)
})

test('monthKey 只对月份补零：早年不补足四位，五位年份不截断', () => {
  const year42 = new Date(0)
  year42.setFullYear(42, 0, 15)
  year42.setHours(12, 0, 0, 0)
  assert.equal(monthKey(year42), '42-01')
  const year999 = new Date(0)
  year999.setFullYear(999, 11, 15)
  year999.setHours(12, 0, 0, 0)
  assert.equal(monthKey(year999), '999-12')
  assert.equal(monthKey(new Date(10000, 0, 1)), '10000-01')
})

test('formatDateTime 输出本地年月日时分秒与 date.getTimezoneOffset() 对应偏移', () => {
  const summer = new Date(2024, 5, 15, 9, 7, 3)
  const winter = new Date(2024, 0, 15, 9, 7, 3)
  assert.equal(formatDateTime(summer), `2024-06-15 09:07:03${localZone(summer)}`)
  assert.equal(formatDateTime(winter), `2024-01-15 09:07:03${localZone(winter)}`)
  assert.equal(formatDateTime(summer)?.replace(localZone(summer), ''), '2024-06-15 09:07:03')
})

test('formatDateTime 对个位月日与个位时分秒补零', () => {
  const early = new Date(2024, 0, 2, 3, 4, 5)
  assert.equal(formatDateTime(early), `2024-01-02 03:04:05${localZone(early)}`)
  const midnight = new Date(2024, 8, 9, 0, 0, 0)
  assert.equal(formatDateTime(midnight), `2024-09-09 00:00:00${localZone(midnight)}`)
})

test('formatDateTime 覆盖闰年、年末与 1970 年纪元', () => {
  const leap = new Date(2024, 1, 29, 23, 59, 59)
  assert.equal(formatDateTime(leap), `2024-02-29 23:59:59${localZone(leap)}`)
  const normalized = new Date(2023, 1, 29, 0, 0, 0)
  assert.equal(formatDateTime(normalized), `2023-03-01 00:00:00${localZone(normalized)}`)
  const yearEnd = new Date(2024, 11, 31, 23, 59, 59)
  assert.equal(formatDateTime(yearEnd), `2024-12-31 23:59:59${localZone(yearEnd)}`)
  const localEpoch = new Date(1970, 0, 1, 0, 0, 0)
  assert.equal(formatDateTime(localEpoch), `1970-01-01 00:00:00${localZone(localEpoch)}`)
  assert.equal(formatDateTime(0), localDateTime(new Date(0)))
})

test('formatDateTime 接受 Date、时间戳数字与本地日期时间字符串输入', () => {
  const date = new Date(2024, 5, 15, 9, 7, 3)
  const expected = `2024-06-15 09:07:03${localZone(date)}`
  assert.equal(formatDateTime(date), expected)
  assert.equal(formatDateTime(date.getTime()), expected)
  assert.equal(formatDateTime('2024-06-15T09:07:03'), expected)
})

test('formatDateTime 对空串、无效字符串、NaN 与 Invalid Date 返回 null', () => {
  const values: (string | number | Date)[] = [
    '',
    'not-a-date',
    '2024-13-45T00:00:00',
    NaN,
    new Date(NaN),
  ]
  for (const value of values) {
    assert.equal(formatDateTime(value), null, String(value))
  }
  assert.equal(formatDateTime(undefined as unknown as Date), null)
})
