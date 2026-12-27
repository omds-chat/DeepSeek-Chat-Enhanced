/** 构建生成的离线壳 Service Worker，请勿手工修改。 */
const CACHE_PREFIX = "dsc-offline-shell-"
const CACHE_NAME = "dsc-offline-shell-1.0.0-alpha.4-61eb58a15202"
const PRECACHE_URLS = [
  "./favicon.ico",
  "./icon-192.png",
  "./icon-512.png",
  "./index.html",
  "./manifest.webmanifest",
  "./static/css/async/4959.1382f613.css",
  "./static/css/main.cc598138.css",
  "./static/js/async/1031.c39969e1.js",
  "./static/js/async/1085.036f937c.js",
  "./static/js/async/1086.6004592f.js",
  "./static/js/async/1097.ebd4ff85.js",
  "./static/js/async/1299.6a9a3c77.js",
  "./static/js/async/1393.71cf61ff.js",
  "./static/js/async/1401.98fba7f3.js",
  "./static/js/async/1505.53573504.js",
  "./static/js/async/160.111283b1.js",
  "./static/js/async/1679.10ccbe6e.js",
  "./static/js/async/1690.cd423bc8.js",
  "./static/js/async/2110.31a1d850.js",
  "./static/js/async/2152.fca38306.js",
  "./static/js/async/2168.a3010ca2.js",
  "./static/js/async/2312.d47b5eb6.js",
  "./static/js/async/2348.30e9efd4.js",
  "./static/js/async/2356.a46770bf.js",
  "./static/js/async/2415.a34f6c31.js",
  "./static/js/async/2461.c28f0b05.js",
  "./static/js/async/2541.4bc0e50b.js",
  "./static/js/async/2607.3a73e941.js",
  "./static/js/async/265.a6aff157.js",
  "./static/js/async/2696.32242904.js",
  "./static/js/async/3014.dfabeabd.js",
  "./static/js/async/3111.f3d6ded4.js",
  "./static/js/async/3251.c06911d7.js",
  "./static/js/async/3339.1706dfa2.js",
  "./static/js/async/3376.7a10f7da.js",
  "./static/js/async/3465.8db3ab2f.js",
  "./static/js/async/3477.2a8f1432.js",
  "./static/js/async/3594.53c25bf2.js",
  "./static/js/async/3806.ccc697ed.js",
  "./static/js/async/3909.65f9ddaf.js",
  "./static/js/async/4138.6e77fa41.js",
  "./static/js/async/426.38be5a22.js",
  "./static/js/async/4387.d0798b5b.js",
  "./static/js/async/4468.3f6a66a2.js",
  "./static/js/async/4471.7913e7fb.js",
  "./static/js/async/4568.5969cfd3.js",
  "./static/js/async/4580.a1cb2dbd.js",
  "./static/js/async/4593.402d8160.js",
  "./static/js/async/4695.6a807a6d.js",
  "./static/js/async/4959.594012e5.js",
  "./static/js/async/509.2f653611.js",
  "./static/js/async/5172.225bf832.js",
  "./static/js/async/535.dcc71a8b.js",
  "./static/js/async/5546.4598a073.js",
  "./static/js/async/5562.dacbad09.js",
  "./static/js/async/5597.2022428a.js",
  "./static/js/async/5636.3e5b7cbd.js",
  "./static/js/async/5638.0e06d583.js",
  "./static/js/async/5706.ab5bae1d.js",
  "./static/js/async/6149.ff2e0aff.js",
  "./static/js/async/6152.c2e07bff.js",
  "./static/js/async/6297.a1ef11ec.js",
  "./static/js/async/6325.e6dc12ec.js",
  "./static/js/async/6332.d637859e.js",
  "./static/js/async/6349.dfebcff5.js",
  "./static/js/async/6389.18516862.js",
  "./static/js/async/6443.3c7e4191.js",
  "./static/js/async/6526.d5fa2b94.js",
  "./static/js/async/6600.cc68075f.js",
  "./static/js/async/6689.cc616432.js",
  "./static/js/async/6751.c2268367.js",
  "./static/js/async/680.83d690f3.js",
  "./static/js/async/6948.b179dd8f.js",
  "./static/js/async/7262.626fdcba.js",
  "./static/js/async/7515.3ec45536.js",
  "./static/js/async/7536.7b132da2.js",
  "./static/js/async/7630.29ac3bfc.js",
  "./static/js/async/7853.402cc74b.js",
  "./static/js/async/8180.ec9e0734.js",
  "./static/js/async/828.3a2b5be2.js",
  "./static/js/async/8379.89b7a99f.js",
  "./static/js/async/8389.4c354ef2.js",
  "./static/js/async/8538.84a86729.js",
  "./static/js/async/8560.8a6237f6.js",
  "./static/js/async/8714.a476271b.js",
  "./static/js/async/8794.b047b000.js",
  "./static/js/async/8821.84667725.js",
  "./static/js/async/9252.04f610ac.js",
  "./static/js/async/9261.f147e99a.js",
  "./static/js/async/9324.61fc896d.js",
  "./static/js/async/9354.4c8aa0b8.js",
  "./static/js/async/9501.b072df8b.js",
  "./static/js/async/9560.8827ffb1.js",
  "./static/js/async/9640.ab0fd140.js",
  "./static/js/async/9765.220696c5.js",
  "./static/js/async/9821.86b8a1a5.js",
  "./static/js/main.41794d41.js",
  "./static/media/KaTeX_AMS-Regular.1608a09b.woff",
  "./static/media/KaTeX_AMS-Regular.4aafdb68.ttf",
  "./static/media/KaTeX_AMS-Regular.a79f1c31.woff2",
  "./static/media/KaTeX_Caligraphic-Bold.b6770918.woff",
  "./static/media/KaTeX_Caligraphic-Bold.cce5b8ec.ttf",
  "./static/media/KaTeX_Caligraphic-Bold.ec17d132.woff2",
  "./static/media/KaTeX_Caligraphic-Regular.07ef19e7.ttf",
  "./static/media/KaTeX_Caligraphic-Regular.55fac258.woff2",
  "./static/media/KaTeX_Caligraphic-Regular.dad44a7f.woff",
  "./static/media/KaTeX_Fraktur-Bold.9f256b85.woff",
  "./static/media/KaTeX_Fraktur-Bold.b18f59e1.ttf",
  "./static/media/KaTeX_Fraktur-Bold.d42a5579.woff2",
  "./static/media/KaTeX_Fraktur-Regular.7c187121.woff",
  "./static/media/KaTeX_Fraktur-Regular.d3c882a6.woff2",
  "./static/media/KaTeX_Fraktur-Regular.ed38e79f.ttf",
  "./static/media/KaTeX_Main-Bold.b74a1a8b.ttf",
  "./static/media/KaTeX_Main-Bold.c3fb5ac2.woff2",
  "./static/media/KaTeX_Main-Bold.d181c465.woff",
  "./static/media/KaTeX_Main-BoldItalic.6f2bb1df.woff2",
  "./static/media/KaTeX_Main-BoldItalic.70d8b0a5.ttf",
  "./static/media/KaTeX_Main-BoldItalic.e3f82f9d.woff",
  "./static/media/KaTeX_Main-Italic.47373d1e.ttf",
  "./static/media/KaTeX_Main-Italic.8916142b.woff2",
  "./static/media/KaTeX_Main-Italic.9024d815.woff",
  "./static/media/KaTeX_Main-Regular.0462f03b.woff2",
  "./static/media/KaTeX_Main-Regular.7f51fe03.woff",
  "./static/media/KaTeX_Main-Regular.b7f8fe9b.ttf",
  "./static/media/KaTeX_Math-BoldItalic.572d331f.woff2",
  "./static/media/KaTeX_Math-BoldItalic.a879cf83.ttf",
  "./static/media/KaTeX_Math-BoldItalic.f1035d8d.woff",
  "./static/media/KaTeX_Math-Italic.5295ba48.woff",
  "./static/media/KaTeX_Math-Italic.939bc644.ttf",
  "./static/media/KaTeX_Math-Italic.f28c23ac.woff2",
  "./static/media/KaTeX_SansSerif-Bold.8c5b5494.woff2",
  "./static/media/KaTeX_SansSerif-Bold.94e1e8dc.ttf",
  "./static/media/KaTeX_SansSerif-Bold.bf59d231.woff",
  "./static/media/KaTeX_SansSerif-Italic.3b1e59b3.woff2",
  "./static/media/KaTeX_SansSerif-Italic.7c9bc82b.woff",
  "./static/media/KaTeX_SansSerif-Italic.b4c20c84.ttf",
  "./static/media/KaTeX_SansSerif-Regular.74048478.woff",
  "./static/media/KaTeX_SansSerif-Regular.ba21ed5f.woff2",
  "./static/media/KaTeX_SansSerif-Regular.d4d7ba48.ttf",
  "./static/media/KaTeX_Script-Regular.03e9641d.woff2",
  "./static/media/KaTeX_Script-Regular.07505710.woff",
  "./static/media/KaTeX_Script-Regular.fe9cbbe1.ttf",
  "./static/media/KaTeX_Size1-Regular.e1e279cb.woff",
  "./static/media/KaTeX_Size1-Regular.eae34984.woff2",
  "./static/media/KaTeX_Size1-Regular.fabc004a.ttf",
  "./static/media/KaTeX_Size2-Regular.57727022.woff",
  "./static/media/KaTeX_Size2-Regular.5916a24f.woff2",
  "./static/media/KaTeX_Size2-Regular.d6b476ec.ttf",
  "./static/media/KaTeX_Size3-Regular.9acaf01c.woff",
  "./static/media/KaTeX_Size3-Regular.a144ef58.ttf",
  "./static/media/KaTeX_Size3-Regular.b4230e7e.woff2",
  "./static/media/KaTeX_Size4-Regular.10d95fd3.woff2",
  "./static/media/KaTeX_Size4-Regular.7a996c9d.woff",
  "./static/media/KaTeX_Size4-Regular.fbccdabe.ttf",
  "./static/media/KaTeX_Typewriter-Regular.6258592b.woff",
  "./static/media/KaTeX_Typewriter-Regular.a8709e36.woff2",
  "./static/media/KaTeX_Typewriter-Regular.d97aaf4a.ttf"
]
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
