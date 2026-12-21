import assert from 'node:assert/strict'
import { test } from 'node:test'
import { citationTarget } from './citationTarget.js'

test('citationTarget 只为可用的 HTTP(S) 引用生成新标签安全外链', () => {
  assert.deepEqual(citationTarget('https://example.com/article?a=1#part'), {
    href: 'https://example.com/article?a=1#part',
    target: '_blank',
    rel: 'noopener noreferrer',
  })
  assert.deepEqual(citationTarget('http://localhost:5173/source'), {
    href: 'http://localhost:5173/source',
    target: '_blank',
    rel: 'noopener noreferrer',
  })
})

test('citationTarget 对缺失、相对或非网页协议不伪造 href', () => {
  for (const value of [
    '',
    '   ',
    'not-a-url',
    '/relative',
    'javascript:alert(1)',
    'data:text/plain,hi',
    'ftp://example.com/file',
  ]) {
    assert.equal(citationTarget(value), null, JSON.stringify(value))
  }
})
