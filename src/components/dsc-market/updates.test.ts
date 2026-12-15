/**
 * 离线用例：市场更新检查与重装路径的纯逻辑，不涉及网络请求与浏览器环境。
 * 覆盖产物地址推导、已安装目录反推、版本号比较、更新状态判定与重装材料地址。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  compareVersions,
  dataBaseOf,
  deriveDataBase,
  locateInstalled,
  readRecordDataBase,
  reinstallPathsOf,
  updateStatusOf,
  versionDirOf,
  versionsUrlOf,
} from './updates.js'

const LOCATION = {
  pluginDir: 'https://cdn.example/site/plugins/acme/dsc-x/',
  root: 'https://cdn.example/site/',
  author: 'acme',
}

test('由 plugin.js 地址推导版本目录基址，并丢弃查询与哈希', () => {
  assert.equal(
    deriveDataBase('https://cdn.example/site/plugins/acme/dsc-x/1.2.3/plugin.js?download=1#frag'),
    'https://cdn.example/site/plugins/acme/dsc-x/1.2.3/'
  )
})

test('地址不是 plugin.js 或不是合法 URL 时无法推导基址', () => {
  assert.equal(deriveDataBase('https://cdn.example/site/plugins/acme/dsc-x/1.2.3/meta.json'), null)
  assert.equal(deriveDataBase('https://cdn.example/site/plugins/acme/dsc-x/1.2.3/plugin.js/'), null)
  assert.equal(deriveDataBase('https://cdn.example/site/plugins/acme/dsc-x/1.2.3/myplugin.js'), null)
  assert.equal(deriveDataBase('not-a-url'), null)
})

test('从版本目录基址反推插件目录、来源根目录与作者', () => {
  assert.deepEqual(locateInstalled('https://cdn.example/site/plugins/acme/dsc-x/1.2.3/'), LOCATION)
  assert.deepEqual(locateInstalled('https://cdn.example/site/plugins/acme/dsc-x/1.2.3'), LOCATION)
})

test('来源根固定在域名根时根目录为 origin 加斜杠', () => {
  assert.deepEqual(locateInstalled('https://cdn.example/plugins/acme/dsc-x/1.2.3/'), {
    pluginDir: 'https://cdn.example/plugins/acme/dsc-x/',
    root: 'https://cdn.example/',
    author: 'acme',
  })
})

test('目录结构不符或版本号非法时返回 null', () => {
  assert.equal(locateInstalled('https://cdn.example/plugins/acme/dsc-x/'), null)
  assert.equal(locateInstalled('https://cdn.example/other/acme/dsc-x/1.2.3/'), null)
  assert.equal(locateInstalled('https://cdn.example/site/plugins/acme/dsc-x/1.2/'), null)
  assert.equal(locateInstalled('https://cdn.example/site/plugins/acme/dsc-x/01.2.3/'), null)
  assert.equal(locateInstalled('not-a-url'), null)
})

test('版本目录与 versions.json 地址按插件目录拼接，非法版本返回 null', () => {
  assert.equal(versionDirOf(LOCATION, '1.2.3'), 'https://cdn.example/site/plugins/acme/dsc-x/1.2.3/')
  assert.equal(versionDirOf(LOCATION, '1.2'), null)
  assert.equal(versionDirOf(LOCATION, '01.2.3'), null)
  assert.equal(versionsUrlOf(LOCATION), 'https://cdn.example/site/plugins/acme/dsc-x/versions.json')
})

test('版本比较按数字逐段比较，不按字符串字典序', () => {
  assert.ok(compareVersions('1.10.0', '1.9.0') !== null)
  assert.ok((compareVersions('1.10.0', '1.9.0') ?? 0) > 0)
  assert.ok((compareVersions('1.0.0', '1.0.1') ?? 0) < 0)
  assert.ok((compareVersions('2.0.0', '1.99.99') ?? 0) > 0)
  assert.equal(compareVersions('1.2.3', '1.2.3'), 0)
})

test('版本号带前导零、不足三段或带预发行后缀时比较返回 null', () => {
  assert.equal(compareVersions('01.0.0', '1.0.0'), null)
  assert.equal(compareVersions('1.0', '1.0.0'), null)
  assert.equal(compareVersions('1.0.0-alpha.1', '1.0.0'), null)
})

test('更新状态区分落后、相同与本地更高', () => {
  assert.equal(updateStatusOf('1.0.0', '1.1.0'), 'outdated')
  assert.equal(updateStatusOf('1.1.0', '1.1.0'), 'latest')
  assert.equal(updateStatusOf('2.0.0', '1.9.9'), 'latest')
  assert.equal(updateStatusOf('1.0.0', 'latest'), null)
})

test('读取记录数据基址时修剪空白并忽略空值与非字符串', () => {
  assert.equal(readRecordDataBase({ id: 'dsc-x', dataBase: ' https://cdn.example/site/ ' }), 'https://cdn.example/site/')
  assert.equal(readRecordDataBase({ id: 'dsc-x' }), null)
  assert.equal(readRecordDataBase({ id: 'dsc-x', dataBase: '   ' }), null)
  assert.equal(readRecordDataBase({ id: 'dsc-x', dataBase: 123 }), null)
})

test('更新目标优先用登记的数据基址，缺失时由来源地址推导', () => {
  assert.equal(
    dataBaseOf({ id: 'dsc-x', version: '1.0.0', dataBase: 'https://mirror.example/base/', sourceUrl: 'https://cdn.example/plugins/acme/dsc-x/1.0.0/plugin.js' }),
    'https://mirror.example/base/'
  )
  assert.equal(
    dataBaseOf({ id: 'dsc-x', version: '1.0.0', sourceUrl: 'https://cdn.example/site/plugins/acme/dsc-x/1.0.0/plugin.js' }),
    'https://cdn.example/site/plugins/acme/dsc-x/1.0.0/'
  )
  assert.equal(dataBaseOf({ id: 'dsc-x', version: '1.0.0' }), null)
})

test('重装材料地址由插件目录、根目录与目标版本推导，非法版本返回 null', () => {
  assert.deepEqual(reinstallPathsOf(LOCATION, '1.2.3'), {
    url: 'https://cdn.example/site/plugins/acme/dsc-x/1.2.3/plugin.js',
    sigUrl: 'https://cdn.example/site/plugins/acme/dsc-x/1.2.3/plugin.js.sig',
    authorSigUrl: 'https://cdn.example/site/plugins/acme/dsc-x/1.2.3/plugin.js.author.sig',
    authorPubUrl: 'https://cdn.example/site/plugins/acme/author_pub.pem',
  })
  assert.equal(reinstallPathsOf(LOCATION, '1.2'), null)
})
