/**
 * 离线用例：信任清单 index.json 的解析只做结构收敛，不请求网络、不涉及证书。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseTrustIndex } from './fetch.js'

const text = (value: unknown): string => JSON.stringify(value)

test('解析合法清单并按路径取合集目录名，rootCa 与 crl 修剪空白', () => {
  const parsed = parseTrustIndex(
    text({
      schemaVersion: 2,
      rootCa: '  certs/ds-chat/ds-chat-root-ca.crt  ',
      crl: '  certs/crl.pem  ',
      collections: [
        { id: ' dsc-humanize ', eec: ' certs/dsc-humanize/dsc-humanize-eec.crt ' },
        { id: 'multi', eec: 'certs/tenant/name/file.crt' },
        { id: 'single', eec: 'eec.pem' },
      ],
    })
  )
  assert.deepEqual(parsed, {
    rootCa: 'certs/ds-chat/ds-chat-root-ca.crt',
    crl: 'certs/crl.pem',
    collections: [
      { id: 'dsc-humanize', dir: 'dsc-humanize', eec: 'certs/dsc-humanize/dsc-humanize-eec.crt' },
      { id: 'multi', dir: 'name', eec: 'certs/tenant/name/file.crt' },
      { id: 'single', dir: '', eec: 'eec.pem' },
    ],
  })
})

test('缺少 crl 或 crl 非法时按无吊销列表处理，不影响清单有效性', () => {
  const withoutCrl = parseTrustIndex(text({ schemaVersion: 2, rootCa: 'root.crt', collections: [] }))
  assert.deepEqual(withoutCrl, { rootCa: 'root.crt', crl: null, collections: [] })
  for (const crl of ['', '   ', '/abs/crl.pem', '../crl.pem', 'https://evil.example/crl.pem', 123]) {
    const parsed = parseTrustIndex(text({ schemaVersion: 2, rootCa: 'root.crt', crl, collections: [] }))
    assert.equal(parsed?.crl, null, String(crl))
    assert.notEqual(parsed, null, String(crl))
  }
})

test('非法 JSON、非对象、错误版本或非法 rootCa 返回 null', () => {
  assert.equal(parseTrustIndex('not-json'), null)
  for (const value of [
    null,
    [],
    {},
    { schemaVersion: 1, rootCa: 'root.crt', collections: [] },
    { schemaVersion: '2', rootCa: 'root.crt', collections: [] },
    { schemaVersion: 2, rootCa: '', collections: [] },
    { schemaVersion: 2, rootCa: '   ', collections: [] },
    { schemaVersion: 2, rootCa: '/etc/root.crt', collections: [] },
    { schemaVersion: 2, rootCa: '../root.crt', collections: [] },
    { schemaVersion: 2, rootCa: 'https://evil.example/root.crt', collections: [] },
    { schemaVersion: 2, rootCa: 123, collections: [] },
    { schemaVersion: 2, rootCa: 'root.crt', collections: 'not-an-array' },
  ]) {
    assert.equal(parseTrustIndex(text(value)), null, JSON.stringify(value))
  }
})

test('合集条目跳过非对象、非法 id 与重复 id，非法 eec 路径保留为缺证书条目', () => {
  const parsed = parseTrustIndex(
    text({
      schemaVersion: 2,
      rootCa: 'root.crt',
      collections: [
        null,
        'not-an-object',
        { id: '', eec: 'certs/a/a-eec.crt' },
        { id: 'bad/id', eec: 'certs/a/a-eec.crt' },
        { id: '-bad', eec: 'certs/a/a-eec.crt' },
        { id: ' dsc-a ', eec: 'certs/a/a-eec.crt' },
        { id: 'dsc-a', eec: 'certs/other/other-eec.crt' },
        { id: 'dsc-b', eec: '/absolute/eec.crt' },
        { id: 'dsc-c', eec: 'https://evil.example/eec.crt' },
        { id: 'dsc-d', eec: 'certs/d/d-eec.crt' },
      ],
    })
  )
  assert.deepEqual(parsed?.collections, [
    { id: 'dsc-a', dir: 'a', eec: 'certs/a/a-eec.crt' },
    { id: 'dsc-b', dir: '', eec: '' },
    { id: 'dsc-c', dir: '', eec: '' },
    { id: 'dsc-d', dir: 'd', eec: 'certs/d/d-eec.crt' },
  ])
})
