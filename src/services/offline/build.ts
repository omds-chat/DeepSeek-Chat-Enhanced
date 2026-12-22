/** 离线壳的构建期生成逻辑：仅由构建配置与离线测试引用，不进浏览器主包。 */
import { createHash } from 'node:crypto'

export const OFFLINE_SW_FILENAME = 'sw.js'
export const OFFLINE_MANIFEST_FILENAME = 'manifest.webmanifest'
export const OFFLINE_CACHE_PREFIX = 'dsc-offline-shell-'
/** 修改 Service Worker 策略时递增，旧缓存随新构建一起淘汰 */
export const OFFLINE_SHELL_REVISION = 1

/** 只预缓存构建产生的静态资源；许可证、映射、JSON 与其它文件一律不进缓存 */
const PRECACHE_EXTENSIONS = new Set([
  '.html',
  '.js',
  '.css',
  '.ico',
  '.png',
  '.svg',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.avif',
  '.woff',
  '.woff2',
  '.ttf',
])

const compareNames = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

const hasAllowedExtension = (name: string): boolean => {
  const base = name.slice(name.lastIndexOf('/') + 1)
  if (base === OFFLINE_MANIFEST_FILENAME) {
    return true
  }
  const dot = base.lastIndexOf('.')
  if (dot <= 0) {
    return false
  }
  return PRECACHE_EXTENSIONS.has(base.slice(dot).toLowerCase())
}

/** 从构建产物名中选出可预缓存的静态资源，去重、排除 SW 自身并稳定排序 */
export const selectPrecacheAssets = (assetNames: readonly string[]): string[] =>
  [...new Set(assetNames)]
    .filter((name) => name !== OFFLINE_SW_FILENAME)
    .filter((name) => name.split('/').every((part) => part !== '' && part !== '.' && part !== '..'))
    .filter(hasAllowedExtension)
    .sort(compareNames)

export type WebAppManifest = {
  id: string
  name: string
  short_name: string
  start_url: string
  scope: string
  display: 'standalone'
  background_color: string
  theme_color: string
  icons: readonly { src: string; sizes: string; type: string; purpose: 'any' }[]
}

/** 可安装的 Web App Manifest；图标全部来自本地构建产物，不引用外部资源 */
export const buildWebAppManifest = (): WebAppManifest => ({
  id: './',
  name: 'DeepSeek-Chat-Enhanced',
  short_name: 'DS Chat Enhanced',
  start_url: './',
  scope: './',
  display: 'standalone',
  background_color: '#ffffff',
  theme_color: '#ffffff',
  icons: [
    { src: './icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: './icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: './favicon.ico', sizes: '64x64', type: 'image/x-icon', purpose: 'any' },
  ],
})

export const serializeWebAppManifest = (): string =>
  JSON.stringify(buildWebAppManifest(), null, 2) + '\n'

export type OfflineShellBuildAsset = { name: string; content: string | Uint8Array }

/** 缓存名由版本、SW 策略修订号与每个预缓存资源的内容共同决定，任一变化都会生成新缓存 */
export const computeOfflineCacheName = (
  displayVersion: string,
  precache: readonly OfflineShellBuildAsset[]
): string => {
  const hash = createHash('sha256')
  hash.update('offline-shell-v' + OFFLINE_SHELL_REVISION)
  for (const asset of [...precache].sort((a, b) => compareNames(a.name, b.name))) {
    hash.update('\n' + asset.name + '\0')
    hash.update(asset.content)
  }
  const version = displayVersion.trim().replace(/[^a-zA-Z0-9._-]+/g, '-') || 'dev'
  return OFFLINE_CACHE_PREFIX + version + '-' + hash.digest('hex').slice(0, 12)
}

export type ServiceWorkerRenderOptions = {
  cacheName: string
  precacheUrls: readonly string[]
  cachePrefix?: string
}

/** Service Worker 模板：安装时原子预缓存，激活时只清理本应用旧缓存，运行时绝不写入缓存 */
const SERVICE_WORKER_TEMPLATE = `/** 构建生成的离线壳 Service Worker，请勿手工修改。 */
const CACHE_PREFIX = __CACHE_PREFIX__
const CACHE_NAME = __CACHE_NAME__
const PRECACHE_URLS = __PRECACHE_URLS__
const INDEX_URL = new URL('./index.html', self.location.href).href
const SCOPE_URL = new URL(self.registration.scope)
const PRECACHE_PATHS = new Set(
  PRECACHE_URLS.map((url) => new URL(url, self.location.href).pathname)
)

/** 安装时只预缓存构建清单中的同源静态资源，失败时丢弃半成品缓存 */
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      cache
        .addAll(PRECACHE_URLS.map((url) => new Request(url, { cache: 'reload' })))
        .catch((error) =>
          caches.delete(CACHE_NAME).then(() => {
            throw error
          })
        )
    )
  )
})

/** 激活时只清理本应用的旧版缓存，不触碰其它缓存 */
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  )
})

const isInScope = (url) =>
  url.origin === SCOPE_URL.origin && url.pathname.startsWith(SCOPE_URL.pathname)

const cacheFirst = (request) =>
  caches.open(CACHE_NAME).then((cache) =>
    cache.match(request, { ignoreSearch: true }).then((cached) => {
      if (cached) {
        return cached
      }
      return fetch(request)
    })
  )

const networkFirstNavigation = (request) =>
  fetch(request)
    .then((response) => {
      if (response && response.ok) {
        return response
      }
      return caches
        .open(CACHE_NAME)
        .then((cache) => cache.match(INDEX_URL).then((cached) => cached || response))
    })
    .catch(() =>
      caches
        .open(CACHE_NAME)
        .then((cache) => cache.match(INDEX_URL).then((cached) => cached || Response.error()))
    )

/** 只处理同源 GET 请求；强制回源、API、跨域、范围外与未预缓存请求全部放行 */
self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') {
    return
  }
  if (request.cache === 'no-store' || request.cache === 'reload') {
    return
  }
  const url = new URL(request.url)
  if (!isInScope(url)) {
    return
  }
  if (request.mode === 'navigate') {
    event.respondWith(networkFirstNavigation(request))
    return
  }
  if (!PRECACHE_PATHS.has(url.pathname)) {
    return
  }
  event.respondWith(cacheFirst(request))
})
`

export const renderServiceWorker = ({
  cacheName,
  precacheUrls,
  cachePrefix = OFFLINE_CACHE_PREFIX,
}: ServiceWorkerRenderOptions): string =>
  SERVICE_WORKER_TEMPLATE.replace('__CACHE_PREFIX__', () => JSON.stringify(cachePrefix))
    .replace('__CACHE_NAME__', () => JSON.stringify(cacheName))
    .replace('__PRECACHE_URLS__', () => JSON.stringify(precacheUrls, null, 2))

export type OfflineShellFiles = {
  cacheName: string
  precacheUrls: string[]
  manifest: string
  serviceWorker: string
}

/** 由最终产物清单生成 manifest 与 Service Worker，manifest 自身也进入预缓存 */
export const buildOfflineShellFiles = (
  displayVersion: string,
  assets: readonly OfflineShellBuildAsset[]
): OfflineShellFiles => {
  const manifest = serializeWebAppManifest()
  const contents = new Map(assets.map((asset) => [asset.name, asset.content]))
  const selected = selectPrecacheAssets(assets.map((asset) => asset.name))
  const names = selected.includes(OFFLINE_MANIFEST_FILENAME)
    ? selected
    : [...selected, OFFLINE_MANIFEST_FILENAME].sort(compareNames)
  const precache = names.map((name) => ({
    name,
    content: name === OFFLINE_MANIFEST_FILENAME ? manifest : (contents.get(name) ?? ''),
  }))
  const cacheName = computeOfflineCacheName(displayVersion, precache)
  const precacheUrls = names.map((name) => './' + name)
  return {
    cacheName,
    precacheUrls,
    manifest,
    serviceWorker: renderServiceWorker({ cacheName, precacheUrls }),
  }
}
