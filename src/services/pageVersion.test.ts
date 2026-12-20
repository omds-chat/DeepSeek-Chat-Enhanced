/**
 * 离线用例：版本 tag 归一化与预发行判定、站点根与快照链接推导，以及版本继承在预发行当前页、
 * 正式发行比较、已有 ack/刷新标记和储存不可用时的行为。
 * 用内存 Storage 替换浏览器储存，用可还原的 document 替换当前页面元数据。
 */
import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { APP_NAME } from '../brand.js'
import {
  isPrereleaseTag,
  latestPageHref,
  runPageVersionInherit,
  siteRootHref,
  usePageVersion,
  versionPageHref,
  versionTag,
} from './pageVersion.js'

const APP_ROOT = 'https://host.example/DeepSeek-Chat-Enhanced/'
const LAST_KEY = `${APP_NAME}:page-version`
const ACK_KEY = `${APP_NAME}:page-version-ack`
const REFRESH_KEY = `${APP_NAME}:page-version-refreshing`
const META_SELECTOR = 'meta[name="application-version"]'

type FakeStorageOptions = {
  throwOnGet?: boolean
  throwOnSet?: boolean
  throwOnRemove?: boolean
}

const createFakeStorage = (
  initial: Record<string, string> = {},
  options: FakeStorageOptions = {}
): { entries: Map<string, string>; storage: Storage } => {
  const entries = new Map<string, string>(Object.entries(initial))
  const storage: Storage = {
    get length() {
      return entries.size
    },
    clear: () => {
      entries.clear()
    },
    getItem: (key: string) => {
      if (options.throwOnGet) {
        throw new Error('storage get failed')
      }
      return entries.get(key) ?? null
    },
    key: (index: number) => Array.from(entries.keys())[index] ?? null,
    removeItem: (key: string) => {
      if (options.throwOnRemove) {
        throw new Error('storage remove failed')
      }
      entries.delete(key)
    },
    setItem: (key: string, value: string) => {
      if (options.throwOnSet) {
        throw new Error('storage set failed')
      }
      entries.set(key, String(value))
    },
  }
  return { entries, storage }
}

const installStorage = (
  name: 'localStorage' | 'sessionStorage',
  initial: Record<string, string> = {},
  options: FakeStorageOptions = {}
): Map<string, string> => {
  const { entries, storage } = createFakeStorage(initial, options)
  Object.defineProperty(globalThis, name, {
    value: storage,
    configurable: true,
    writable: true,
  })
  return entries
}

const installPage = (baseURI: string, version: string | null): void => {
  const meta = version === null ? null : { content: version }
  Object.defineProperty(globalThis, 'document', {
    value: {
      baseURI,
      querySelector: (selector: string) => (selector === META_SELECTOR ? meta : null),
    },
    configurable: true,
    writable: true,
  })
}

const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
const originalSessionStorage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')

const restoreGlobal = (
  name: 'document' | 'localStorage' | 'sessionStorage',
  original: PropertyDescriptor | undefined
): void => {
  if (original) {
    Object.defineProperty(globalThis, name, original)
  } else {
    Reflect.deleteProperty(globalThis, name)
  }
}

let localEntries: Map<string, string>
let sessionEntries: Map<string, string>

beforeEach(() => {
  usePageVersion.setState({ pending: null, inherited: false })
  localEntries = installStorage('localStorage')
  sessionEntries = installStorage('sessionStorage')
  installPage(APP_ROOT, 'dsc-1.0.0')
})

afterEach(() => {
  restoreGlobal('document', originalDocument)
  restoreGlobal('localStorage', originalLocalStorage)
  restoreGlobal('sessionStorage', originalSessionStorage)
})

test('versionTag 补全 dsc- 前缀并拒绝空值或非法内容', () => {
  assert.equal(versionTag('1.0.0'), 'dsc-1.0.0')
  assert.equal(versionTag('dsc-1.0.0'), 'dsc-1.0.0')
  assert.equal(versionTag('1.0.0-alpha.2'), 'dsc-1.0.0-alpha.2')
  assert.equal(versionTag('  dsc-1.0.0-alpha.2  '), 'dsc-1.0.0-alpha.2')
  assert.equal(versionTag(''), null)
  assert.equal(versionTag('   '), null)
  assert.equal(versionTag(null), null)
  assert.equal(versionTag(undefined), null)
  assert.equal(versionTag('1.0.0 alpha'), null)
})

test('isPrereleaseTag 只认带 -XXX.序号 后缀的预发行 tag', () => {
  assert.equal(isPrereleaseTag('dsc-1.0.0-alpha.2'), true)
  assert.equal(isPrereleaseTag('1.0.0-beta.12'), true)
  assert.equal(isPrereleaseTag('dsc-2.0.0-rc.1'), true)
  assert.equal(isPrereleaseTag('dsc-1.0.0'), false)
  assert.equal(isPrereleaseTag('dsc-1.0.0-alpha'), false)
  assert.equal(isPrereleaseTag('dsc-1.0.0-alpha.2.1'), false)
  assert.equal(isPrereleaseTag('dsc-1.0.0-ALPHA.2'), false)
  assert.equal(isPrereleaseTag(null), false)
})

test('siteRootHref 从站点根、当前 tag 目录、latest 与文件地址正确推导', () => {
  const cases: Array<{ href: string; tag: string | null; expected: string }> = [
    { href: APP_ROOT, tag: 'dsc-1.0.0', expected: APP_ROOT },
    { href: `${APP_ROOT}dsc-1.0.0/`, tag: 'dsc-1.0.0', expected: APP_ROOT },
    {
      href: `${APP_ROOT}dsc-1.0.0/index.html?from=old#top`,
      tag: 'dsc-1.0.0',
      expected: APP_ROOT,
    },
    { href: `${APP_ROOT}latest/`, tag: 'dsc-1.0.0', expected: APP_ROOT },
    { href: `${APP_ROOT}latest/index.html`, tag: null, expected: APP_ROOT },
    { href: `${APP_ROOT}dsc-1.0.0/`, tag: null, expected: `${APP_ROOT}dsc-1.0.0/` },
    { href: `${APP_ROOT}guide/plugin/`, tag: 'dsc-1.0.0', expected: `${APP_ROOT}guide/plugin/` },
    { href: `${APP_ROOT}dsc-0.9.0/`, tag: 'dsc-1.0.0', expected: `${APP_ROOT}dsc-0.9.0/` },
    { href: 'file:///D:/app/index.html', tag: 'dsc-1.0.0', expected: 'file:///D:/app/' },
    {
      href: 'file:///D:/app/dsc-1.0.0/index.html',
      tag: 'dsc-1.0.0',
      expected: 'file:///D:/app/',
    },
    { href: 'file:///D:/app/latest/', tag: 'dsc-1.0.0', expected: 'file:///D:/app/' },
    { href: 'https://host/dsc-1.0.0/', tag: 'dsc-1.0.0', expected: 'https://host/' },
  ]
  for (const { href, tag, expected } of cases) {
    assert.equal(siteRootHref(href, tag), expected, href)
  }
})

test('versionPageHref 与 latestPageHref 从当前 tag 目录和 latest 回到站点根', () => {
  assert.equal(versionPageHref('dsc-0.9.0', APP_ROOT), `${APP_ROOT}dsc-0.9.0/`)
  assert.equal(versionPageHref('dsc-0.9.0', `${APP_ROOT}dsc-1.0.0/`), `${APP_ROOT}dsc-0.9.0/`)
  assert.equal(versionPageHref('dsc-0.9.0', `${APP_ROOT}latest/`), `${APP_ROOT}dsc-0.9.0/`)
  assert.equal(latestPageHref(APP_ROOT, 11), `${APP_ROOT}?v=11`)
  assert.equal(latestPageHref(`${APP_ROOT}dsc-1.0.0/`, 22), `${APP_ROOT}?v=22`)
  assert.equal(latestPageHref(`${APP_ROOT}latest/`, 33), `${APP_ROOT}?v=33`)
})

test('预发行当前页不提示并记录当前版本为 last-used', () => {
  installPage(`${APP_ROOT}dsc-1.0.0-alpha.2/`, 'dsc-1.0.0-alpha.2')
  localEntries.set(LAST_KEY, 'dsc-1.0.0')

  assert.equal(runPageVersionInherit(), false)
  assert.equal(usePageVersion.getState().pending, null)
  assert.equal(localEntries.get(LAST_KEY), 'dsc-1.0.0-alpha.2')
  assert.equal(localEntries.has(ACK_KEY), false)
})

test('预发行之间切换同样只更新 last-used，不提示', () => {
  installPage(`${APP_ROOT}dsc-1.0.0-beta.1/`, 'dsc-1.0.0-beta.1')
  localEntries.set(LAST_KEY, 'dsc-1.0.0-alpha.2')

  assert.equal(runPageVersionInherit(), false)
  assert.equal(usePageVersion.getState().pending, null)
  assert.equal(localEntries.get(LAST_KEY), 'dsc-1.0.0-beta.1')
})

test('正式发行当前页仍提示，previous 指向存在过的预发行快照', () => {
  installPage(APP_ROOT, 'dsc-1.0.0')
  localEntries.set(LAST_KEY, 'dsc-1.0.0-alpha.2')

  assert.equal(runPageVersionInherit(), true)
  assert.deepEqual(usePageVersion.getState().pending, {
    current: 'dsc-1.0.0',
    previous: 'dsc-1.0.0-alpha.2',
    previousUrl: `${APP_ROOT}dsc-1.0.0-alpha.2/`,
  })
})

test('正式发行页面之间仍比较，latest 页面下的旧版本链接回到站点根', () => {
  installPage(`${APP_ROOT}latest/`, 'dsc-1.1.0')
  localEntries.set(LAST_KEY, 'dsc-1.0.0')

  assert.equal(runPageVersionInherit(), true)
  assert.deepEqual(usePageVersion.getState().pending, {
    current: 'dsc-1.1.0',
    previous: 'dsc-1.0.0',
    previousUrl: `${APP_ROOT}dsc-1.0.0/`,
  })
})

test('正式发行页命中已有 ack 组合时不再提示', () => {
  installPage(APP_ROOT, 'dsc-1.0.0')
  localEntries.set(LAST_KEY, '0.9.0')
  localEntries.set(ACK_KEY, 'dsc-1.0.0|dsc-0.9.0')

  assert.equal(runPageVersionInherit(), false)
  assert.equal(usePageVersion.getState().pending, null)
  assert.equal(localEntries.get(LAST_KEY), '0.9.0')
})

test('已有刷新标记时清除标记并采纳当前版本，预发行与正式发行都适用', () => {
  installPage(`${APP_ROOT}dsc-1.0.0-alpha.2/`, 'dsc-1.0.0-alpha.2')
  localEntries.set(LAST_KEY, 'dsc-1.0.0')
  sessionEntries.set(REFRESH_KEY, '1')

  assert.equal(runPageVersionInherit(), false)
  assert.equal(usePageVersion.getState().pending, null)
  assert.equal(localEntries.get(LAST_KEY), 'dsc-1.0.0-alpha.2')
  assert.equal(sessionEntries.has(REFRESH_KEY), false)

  usePageVersion.setState({ pending: null, inherited: false })
  installPage(APP_ROOT, 'dsc-1.0.0')
  localEntries.set(LAST_KEY, 'dsc-0.9.0')
  sessionEntries.set(REFRESH_KEY, '1')

  assert.equal(runPageVersionInherit(), false)
  assert.equal(usePageVersion.getState().pending, null)
  assert.equal(localEntries.get(LAST_KEY), 'dsc-1.0.0')
  assert.equal(sessionEntries.has(REFRESH_KEY), false)
})

test('储存不可用时不抛出异常，预发行跳过提示、正式发行按首次访问处理', () => {
  const unavailable: FakeStorageOptions = {
    throwOnGet: true,
    throwOnSet: true,
    throwOnRemove: true,
  }
  localEntries = installStorage('localStorage', {}, unavailable)
  sessionEntries = installStorage('sessionStorage', {}, unavailable)
  installPage(`${APP_ROOT}dsc-1.0.0-alpha.2/`, 'dsc-1.0.0-alpha.2')
  let shown = true

  assert.doesNotThrow(() => {
    shown = runPageVersionInherit()
  })
  assert.equal(shown, false)
  assert.equal(usePageVersion.getState().pending, null)

  usePageVersion.setState({ pending: null, inherited: false })
  installPage(APP_ROOT, 'dsc-1.0.0')
  shown = true
  assert.doesNotThrow(() => {
    shown = runPageVersionInherit()
  })
  assert.equal(shown, false)
  assert.equal(usePageVersion.getState().pending, null)
})

test('meta 缺失或不是合法版本时不提示也不写入记录', () => {
  installPage(APP_ROOT, null)
  assert.equal(runPageVersionInherit(), false)
  assert.equal(usePageVersion.getState().pending, null)
  assert.equal(localEntries.size, 0)

  usePageVersion.setState({ pending: null, inherited: false })
  installPage(APP_ROOT, 'not a tag')
  assert.equal(runPageVersionInherit(), false)
  assert.equal(usePageVersion.getState().pending, null)
  assert.equal(localEntries.size, 0)
})

test('同一页面重复调用继承只执行一次', () => {
  installPage(APP_ROOT, 'dsc-1.0.0')
  localEntries.set(LAST_KEY, 'dsc-0.9.0')

  assert.equal(runPageVersionInherit(), true)
  localEntries.set(LAST_KEY, 'changed-after-inherit')
  assert.equal(runPageVersionInherit(), true)
  assert.equal(localEntries.get(LAST_KEY), 'changed-after-inherit')
})
