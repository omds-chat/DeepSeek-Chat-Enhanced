/**
 * 离线用例：Web App Manifest 生成、预缓存资源清单与缓存版本、Service Worker 安装/激活/fetch 策略。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import {
  OFFLINE_CACHE_PREFIX,
  buildOfflineShellFiles,
  serializeWebAppManifest,
  selectPrecacheAssets,
  type OfflineShellBuildAsset,
  type WebAppManifest,
} from './build.js'

const FIXTURE_ASSETS: OfflineShellBuildAsset[] = [
  { name: 'index.html', content: '<!doctype html><div id="root"></div>' },
  { name: 'favicon.ico', content: 'ico' },
  { name: 'icon-192.png', content: 'png192' },
  { name: 'icon-512.png', content: 'png512' },
  { name: 'LICENSE', content: 'license' },
  { name: 'sw.js', content: 'old worker' },
  { name: 'static/js/main.abc123.js', content: 'main' },
  { name: 'static/js/async/123.def456.js', content: 'chunk' },
  { name: 'static/css/main.abc123.css', content: 'css' },
  { name: 'static/css/async/456.def456.css', content: 'css chunk' },
  { name: 'static/media/font.abc123.woff2', content: 'font' },
  { name: 'static/js/main.abc123.js.map', content: 'map' },
  { name: '.env', content: 'secret' },
  { name: 'api/keys.json', content: 'secret' },
  { name: '../escape.js', content: 'bad' },
]

const SCOPE_URL = 'https://chat.example/app/'

type RequestInitLike = { method?: string; cache?: string; mode?: string }

const createWorkerHarness = (workerSource: string, cacheName: string) => {
  const swUrl = SCOPE_URL + 'sw.js'
  const stores = new Map<string, Map<string, HarnessResponse>>()
  const fetchCalls: string[] = []
  let network: (request: HarnessRequest) => Promise<HarnessResponse> = async (request) =>
    new HarnessResponse('network:' + request.url)

  class HarnessRequest {
    readonly url: string
    readonly method: string
    readonly cache: string
    readonly mode: string

    constructor(input: string | HarnessRequest, init: RequestInitLike = {}) {
      this.url = typeof input === 'string' ? new URL(input, swUrl).href : input.url
      this.method = init.method ?? 'GET'
      this.cache = init.cache ?? 'default'
      this.mode = init.mode ?? 'cors'
    }
  }

  class HarnessResponse {
    readonly ok: boolean
    readonly status: number
    readonly body: string

    constructor(body: string, ok = true, status = 200) {
      this.body = body
      this.ok = ok
      this.status = status
    }

    static error(): HarnessResponse {
      return new HarnessResponse('', false, 0)
    }
  }

  const ensureStore = (name: string): Map<string, HarnessResponse> => {
    const existing = stores.get(name)
    if (existing) {
      return existing
    }
    const created = new Map<string, HarnessResponse>()
    stores.set(name, created)
    return created
  }

  const caches = {
    async open(name: string) {
      const entry = ensureStore(name)
      return {
        async addAll(requests: HarnessRequest[]) {
          for (const request of requests) {
            const response = await network(request)
            if (!response.ok) {
              throw new Error('network failed')
            }
            entry.set(request.url, response)
          }
        },
        async match(request: HarnessRequest | string, options?: { ignoreSearch?: boolean }) {
          const rawUrl = typeof request === 'string' ? new URL(request, swUrl).href : request.url
          if (options?.ignoreSearch) {
            const target = new URL(rawUrl)
            target.search = ''
            for (const [key, value] of entry) {
              const candidate = new URL(key)
              candidate.search = ''
              if (candidate.href === target.href) {
                return value
              }
            }
            return undefined
          }
          return entry.get(rawUrl)
        },
      }
    },
    async keys() {
      return [...stores.keys()]
    },
    async delete(name: string) {
      return stores.delete(name)
    },
  }

  const listeners = new Map<string, ((event: unknown) => void)[]>()
  const self = {
    location: { href: swUrl },
    registration: { scope: SCOPE_URL },
    addEventListener(type: string, listener: (event: unknown) => void) {
      const current = listeners.get(type) ?? []
      current.push(listener)
      listeners.set(type, current)
    },
  }

  const fetch = (input: HarnessRequest | string, init?: RequestInitLike) => {
    const request = typeof input === 'string' ? new HarnessRequest(input, init) : input
    fetchCalls.push(request.url)
    return network(request)
  }

  runInNewContext(workerSource, {
    self,
    caches,
    fetch,
    Request: HarnessRequest,
    Response: HarnessResponse,
    URL,
  })

  const emitWait = async (type: string): Promise<void> => {
    const state: { pending?: Promise<unknown> } = {}
    const event = {
      waitUntil(promise: Promise<unknown>) {
        state.pending = promise
      },
    }
    for (const listener of listeners.get(type) ?? []) {
      listener(event)
    }
    if (!state.pending) {
      throw new Error('no waitUntil for ' + type)
    }
    await state.pending
  }

  const emitFetch = async (
    request: HarnessRequest
  ): Promise<{ handled: boolean; response?: unknown }> => {
    const state: { pending?: Promise<unknown> } = {}
    const event = {
      request,
      respondWith(promise: Promise<unknown>) {
        state.pending = promise
      },
    }
    for (const listener of listeners.get('fetch') ?? []) {
      listener(event)
    }
    if (!state.pending) {
      return { handled: false }
    }
    return { handled: true, response: await state.pending }
  }

  return {
    stores,
    fetchCalls,
    emitWait,
    emitFetch,
    makeRequest: (url: string, init?: RequestInitLike) => new HarnessRequest(url, init),
    setNetworkResponse: (body: string) => {
      network = async () => new HarnessResponse(body)
    },
    setOffline: () => {
      network = async () => {
        throw new Error('offline')
      }
    },
    currentCache: () => stores.get(cacheName),
  }
}

const bodyOf = (response: unknown): string => (response as { body: string }).body

test('Web App Manifest 名称、启动范围与本地图标满足可安装要求', () => {
  const manifest = JSON.parse(serializeWebAppManifest()) as WebAppManifest
  assert.equal(manifest.name, 'DeepSeek-Chat-Enhanced')
  assert.ok(manifest.short_name.length > 0)
  assert.equal(manifest.start_url, './')
  assert.equal(manifest.scope, './')
  assert.equal(manifest.display, 'standalone')
  assert.equal(manifest.theme_color, '#ffffff')
  assert.ok(manifest.icons.some((icon) => icon.sizes === '192x192' && icon.type === 'image/png'))
  assert.ok(manifest.icons.some((icon) => icon.sizes === '512x512' && icon.type === 'image/png'))
  for (const icon of manifest.icons) {
    assert.ok(icon.src.startsWith('./'), icon.src)
    assert.ok(!/^[a-z]+:/i.test(icon.src), icon.src)
    assert.ok(!icon.src.includes('//'), icon.src)
  }
  assert.ok(serializeWebAppManifest().endsWith('\n'))
})

test('预缓存清单只含构建静态资源并排除 SW、许可证、映射、数据与越界路径', () => {
  const selected = selectPrecacheAssets(FIXTURE_ASSETS.map((asset) => asset.name))
  assert.deepEqual(selected, [...selected].sort())
  for (const name of [
    'index.html',
    'favicon.ico',
    'icon-192.png',
    'icon-512.png',
    'static/js/main.abc123.js',
    'static/js/async/123.def456.js',
    'static/css/main.abc123.css',
    'static/css/async/456.def456.css',
    'static/media/font.abc123.woff2',
  ]) {
    assert.ok(selected.includes(name), name)
  }
  for (const name of [
    'sw.js',
    'LICENSE',
    'static/js/main.abc123.js.map',
    '.env',
    'api/keys.json',
    '../escape.js',
  ]) {
    assert.ok(!selected.includes(name), name)
  }
  assert.equal(new Set(selected).size, selected.length)
})

test('离线壳产物含 SW 与 manifest，缓存版本随构建内容和版本号变化', () => {
  const first = buildOfflineShellFiles('1.0.0', FIXTURE_ASSETS)
  const second = buildOfflineShellFiles('1.0.0', FIXTURE_ASSETS)
  assert.equal(first.cacheName, second.cacheName)
  assert.ok(first.cacheName.startsWith(OFFLINE_CACHE_PREFIX + '1.0.0-'))
  assert.ok(first.precacheUrls.includes('./index.html'))
  assert.ok(first.precacheUrls.includes('./manifest.webmanifest'))
  assert.ok(first.precacheUrls.includes('./icon-192.png'))
  assert.ok(!first.precacheUrls.includes('./sw.js'))
  assert.ok(!first.precacheUrls.includes('./LICENSE'))
  assert.ok(first.serviceWorker.includes('const CACHE_NAME = ' + JSON.stringify(first.cacheName)))
  assert.ok(first.serviceWorker.includes('"./manifest.webmanifest"'))
  assert.ok(!first.serviceWorker.includes('cache.put'))
  assert.ok(!first.serviceWorker.includes('api.deepseek'))
  assert.equal((JSON.parse(first.manifest) as WebAppManifest).name, 'DeepSeek-Chat-Enhanced')
  const changedContent = FIXTURE_ASSETS.map((asset) =>
    asset.name === 'static/js/main.abc123.js' ? { ...asset, content: 'changed' } : asset
  )
  assert.notEqual(buildOfflineShellFiles('1.0.0', changedContent).cacheName, first.cacheName)
  assert.notEqual(buildOfflineShellFiles('1.0.1', FIXTURE_ASSETS).cacheName, first.cacheName)
})

test('安装时预缓存全部清单资源，激活时只清理本应用旧缓存', async () => {
  const files = buildOfflineShellFiles('1.0.0', FIXTURE_ASSETS)
  const harness = createWorkerHarness(files.serviceWorker, files.cacheName)
  harness.stores.set('dsc-offline-shell-old', new Map())
  harness.stores.set('unrelated-cache', new Map())
  await harness.emitWait('install')
  const cache = harness.currentCache()
  assert.ok(cache)
  assert.equal(cache.size, files.precacheUrls.length)
  for (const url of files.precacheUrls) {
    assert.ok(cache.has(new URL(url, SCOPE_URL).href), url)
  }
  await harness.emitWait('activate')
  assert.equal(harness.stores.has('dsc-offline-shell-old'), false)
  assert.equal(harness.stores.has('unrelated-cache'), true)
  assert.equal(harness.stores.has(files.cacheName), true)
})

test('预缓存失败时丢弃半成品缓存', async () => {
  const files = buildOfflineShellFiles('1.0.0', FIXTURE_ASSETS)
  const harness = createWorkerHarness(files.serviceWorker, files.cacheName)
  harness.setOffline()
  await assert.rejects(harness.emitWait('install'))
  assert.equal(harness.stores.has(files.cacheName), false)
})

test('只响应同源范围内已预缓存的 GET；跨域 API、未缓存路径、非 GET 与强制回源放行', async () => {
  const files = buildOfflineShellFiles('1.0.0', FIXTURE_ASSETS)
  const harness = createWorkerHarness(files.serviceWorker, files.cacheName)
  await harness.emitWait('install')
  const staticUrl = new URL('./static/js/main.abc123.js', SCOPE_URL).href
  const cached = await harness.emitFetch(harness.makeRequest(staticUrl))
  assert.equal(cached.handled, true)
  assert.equal(bodyOf(cached.response), 'network:' + staticUrl)
  assert.equal(harness.fetchCalls.length, 0)
  const ignored = [
    harness.makeRequest('https://api.deepseek.com/chat/completions', { mode: 'cors' }),
    harness.makeRequest(new URL('./api/keys', SCOPE_URL).href),
    harness.makeRequest('https://chat.example/other/static/js/main.abc123.js'),
    harness.makeRequest(staticUrl, { method: 'POST' }),
    harness.makeRequest(staticUrl, { cache: 'no-store' }),
    harness.makeRequest(staticUrl, { cache: 'reload' }),
  ]
  for (const request of ignored) {
    const result = await harness.emitFetch(request)
    assert.equal(result.handled, false, request.url)
  }
  assert.equal(harness.fetchCalls.length, 0)
})

test('静态资源命中缓存优先，缺失时回源且不写入缓存', async () => {
  const files = buildOfflineShellFiles('1.0.0', FIXTURE_ASSETS)
  const harness = createWorkerHarness(files.serviceWorker, files.cacheName)
  await harness.emitWait('install')
  const cache = harness.currentCache()
  assert.ok(cache)
  const staticUrl = new URL('./static/js/main.abc123.js', SCOPE_URL).href
  cache.delete(staticUrl)
  harness.setNetworkResponse('fresh-static')
  const result = await harness.emitFetch(harness.makeRequest(staticUrl))
  assert.equal(result.handled, true)
  assert.equal(bodyOf(result.response), 'fresh-static')
  assert.equal(cache.has(staticUrl), false)
  assert.equal(cache.size, files.precacheUrls.length - 1)
  assert.equal(harness.fetchCalls.length, 1)
})

test('导航在线时优先取网络且不改缓存，断网时回退到已缓存的应用壳', async () => {
  const files = buildOfflineShellFiles('1.0.0', FIXTURE_ASSETS)
  const harness = createWorkerHarness(files.serviceWorker, files.cacheName)
  await harness.emitWait('install')
  const cache = harness.currentCache()
  assert.ok(cache)
  const indexUrl = new URL('./index.html', SCOPE_URL).href
  const cachedIndex = cache.get(indexUrl)
  assert.ok(cachedIndex)
  const navigationUrl = new URL('./session/42', SCOPE_URL).href
  harness.setNetworkResponse('fresh-navigation')
  const online = await harness.emitFetch(harness.makeRequest(navigationUrl, { mode: 'navigate' }))
  assert.equal(online.handled, true)
  assert.equal(bodyOf(online.response), 'fresh-navigation')
  assert.equal(cache.get(indexUrl), cachedIndex)
  assert.equal(cache.size, files.precacheUrls.length)
  harness.setOffline()
  const offline = await harness.emitFetch(harness.makeRequest(navigationUrl, { mode: 'navigate' }))
  assert.equal(offline.handled, true)
  assert.equal(offline.response, cachedIndex)
})
