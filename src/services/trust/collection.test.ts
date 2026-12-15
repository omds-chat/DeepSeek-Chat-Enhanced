/**
 * 离线用例：合集 id 归一化、证书取件路径与信任清单登记的合集标识选择。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  collectionCertPath,
  collectionCertPaths,
  collectionIdOf,
  flatCertPath,
  normalizeCollectionId,
} from './collection.js'

test('站点名归一化为小写、连字符折叠并去掉首尾连字符', () => {
  assert.equal(normalizeCollectionId('  My Cool_Source!! '), 'my-cool-source')
  assert.equal(normalizeCollectionId('---DSC---Plugin---'), 'dsc-plugin')
  assert.equal(normalizeCollectionId('   '), '')
  assert.equal(normalizeCollectionId('合集名称'), '')
})

test('规范证书路径使用 certs/<id>/<id>-eec.crt，非法 id 返回空串', () => {
  assert.equal(collectionCertPath('dsc-humanize'), 'certs/dsc-humanize/dsc-humanize-eec.crt')
  assert.equal(collectionCertPath('A.b_c'), 'certs/A.b_c/A.b_c-eec.crt')
  for (const id of ['', '-bad', 'bad/id', 'bad id', 'bad%20']) {
    assert.equal(collectionCertPath(id), '', id)
  }
})

test('扁平兼容路径与三档取件顺序仅在 id 合法时包含规范路径', () => {
  assert.equal(flatCertPath('dsc-humanize'), 'certs/dsc-humanize-eec.crt')
  assert.equal(flatCertPath('bad/id'), '')
  assert.deepEqual(collectionCertPaths('dsc-humanize'), [
    'certs/dsc-humanize/dsc-humanize-eec.crt',
    'certs/dsc-humanize-eec.crt',
    'eec.pem',
  ])
  assert.deepEqual(collectionCertPaths('bad/id'), ['eec.pem'])
})

test('合集 id 优先用清单登记的 id，其次目录名，最后归一化站点名', () => {
  assert.equal(collectionIdOf({ id: ' acme ', dir: 'other-dir' }, 'Site Name'), 'acme')
  assert.equal(collectionIdOf({ id: 'bad/id', dir: ' dir-ok ' }, 'Site Name'), 'dir-ok')
  assert.equal(collectionIdOf({ id: '', dir: '' }, 'My Site!'), 'my-site')
  assert.equal(collectionIdOf(null, 'My Site!'), 'my-site')
  assert.equal(collectionIdOf({ id: 'bad/id', dir: 'bad dir' }, 'Other Site!'), 'other-site')
  assert.equal(collectionIdOf({ id: 'Acme.1', dir: '' }, 'fallback'), 'Acme.1')
})
