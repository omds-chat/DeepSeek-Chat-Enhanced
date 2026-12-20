/**
 * 离线用例：信任清单路径拒绝反斜杠与 ASCII 控制字符，合法相对路径与修剪行为保持不变。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseTrustIndex } from './fetch.js'

const indexText = (fields: Record<string, unknown>): string =>
  JSON.stringify({ schemaVersion: 2, rootCa: 'root.crt', collections: [], ...fields })

test('rootCa 含反斜杠、ASCII 控制字符或 DEL 时整份清单无效', () => {
  const invalid = [
    'certs\\evil\\root.crt',
    'certs/root\u0000.crt',
    'certs/root\n.crt',
    'certs/root\u007f.crt',
    '\u0000certs/root.crt',
    'certs/root.crt\u007f',
    '\\certs/root.crt',
    'certs/root.crt\\',
  ]
  for (let code = 0x00; code <= 0x1f; code += 1) {
    invalid.push(`certs/root${String.fromCharCode(code)}.crt`)
  }
  for (const rootCa of invalid) {
    assert.equal(parseTrustIndex(indexText({ rootCa })), null, JSON.stringify(rootCa))
  }
})

test('crl 含反斜杠或控制字符时视为未登记，清单其余部分仍有效', () => {
  for (const crl of [
    'certs\\evil\\crl.pem',
    'certs/crl\u0000.pem',
    'certs/crl\n.pem',
    'certs/crl\u007f.pem',
    'certs/crl\u001f.pem',
  ]) {
    const parsed = parseTrustIndex(
      indexText({
        rootCa: 'certs/ds-chat/ds-chat-root-ca.crt',
        crl,
        collections: [{ id: 'dsc-a', eec: 'certs/dsc-a/dsc-a-eec.crt' }],
      })
    )
    assert.deepEqual(
      parsed,
      {
        rootCa: 'certs/ds-chat/ds-chat-root-ca.crt',
        crl: null,
        collections: [{ id: 'dsc-a', dir: 'dsc-a', eec: 'certs/dsc-a/dsc-a-eec.crt' }],
      },
      JSON.stringify(crl)
    )
  }
})

test('合集 eec 含反斜杠或控制字符时保留条目但清空路径与目录', () => {
  const invalid = [
    ['dsc-backslash', 'certs\\evil\\eec.crt'],
    ['dsc-nul', 'certs/dsc-nul/eec\u0000.crt'],
    ['dsc-newline', 'certs/dsc-newline/eec\n.crt'],
    ['dsc-del', 'certs/dsc-del/eec\u007f.crt'],
  ] as const
  const parsed = parseTrustIndex(
    indexText({
      collections: [
        ...invalid.map(([id, eec]) => ({ id, eec })),
        { id: 'dsc-ok', eec: 'certs/dsc-ok/dsc-ok-eec.crt' },
      ],
    })
  )
  assert.deepEqual(parsed, {
    rootCa: 'root.crt',
    crl: null,
    collections: [
      { id: 'dsc-backslash', dir: '', eec: '' },
      { id: 'dsc-nul', dir: '', eec: '' },
      { id: 'dsc-newline', dir: '', eec: '' },
      { id: 'dsc-del', dir: '', eec: '' },
      { id: 'dsc-ok', dir: 'dsc-ok', eec: 'certs/dsc-ok/dsc-ok-eec.crt' },
    ],
  })
})

test('合法相对路径及其前后空白的修剪保持既有行为', () => {
  const parsed = parseTrustIndex(
    indexText({
      rootCa: ' \tcerts/ds-chat/ds-chat-root-ca.crt\t ',
      crl: '  certs/ds-chat/crl.pem  ',
      collections: [
        { id: ' dsc-humanize ', eec: ' certs/dsc-humanize/dsc-humanize-eec.crt ' },
        { id: 'root', eec: 'root.crt' },
      ],
    })
  )
  assert.deepEqual(parsed, {
    rootCa: 'certs/ds-chat/ds-chat-root-ca.crt',
    crl: 'certs/ds-chat/crl.pem',
    collections: [
      { id: 'dsc-humanize', dir: 'dsc-humanize', eec: 'certs/dsc-humanize/dsc-humanize-eec.crt' },
      { id: 'root', dir: '', eec: 'root.crt' },
    ],
  })
})

test('既有拒绝样例与盘符式路径仍被拒绝', () => {
  for (const rootCa of [
    '',
    '   ',
    '/abs/root.crt',
    '../root.crt',
    'certs/../root.crt',
    'https://evil.example/root.crt',
    'C:certs/eec.crt',
  ]) {
    assert.equal(parseTrustIndex(indexText({ rootCa })), null, JSON.stringify(rootCa))
  }
})
