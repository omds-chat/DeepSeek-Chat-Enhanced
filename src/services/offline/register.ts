/** 生产环境的离线壳注册：开发态、旧浏览器、非安全上下文与 file:// 都安静跳过。 */

type ServiceWorkerRegistrar = {
  register(url: string, options?: RegistrationOptions): Promise<ServiceWorkerRegistration>
}

export type OfflineShellRegistrationEnv = {
  dev: boolean
  protocol: string
  secureContext: boolean
  baseUrl: string
  serviceWorker?: ServiceWorkerRegistrar | null
}

export const canRegisterOfflineShell = (env: OfflineShellRegistrationEnv): boolean => {
  if (env.dev || !env.secureContext) {
    return false
  }
  if (env.protocol !== 'https:' && env.protocol !== 'http:') {
    return false
  }
  return typeof env.serviceWorker?.register === 'function'
}

/** 注册失败只返回 null，不影响页面继续使用 */
export const registerOfflineShellWith = async (
  env: OfflineShellRegistrationEnv
): Promise<ServiceWorkerRegistration | null> => {
  if (!canRegisterOfflineShell(env) || !env.serviceWorker) {
    return null
  }
  try {
    const scriptUrl = new URL('./sw.js', env.baseUrl).href
    const scope = new URL('./', env.baseUrl).href
    return await env.serviceWorker.register(scriptUrl, { scope, updateViaCache: 'none' })
  } catch {
    return null
  }
}

export const registerOfflineShell = (): Promise<ServiceWorkerRegistration | null> => {
  if (
    typeof window === 'undefined' ||
    typeof navigator === 'undefined' ||
    typeof document === 'undefined'
  ) {
    return Promise.resolve(null)
  }
  const dev = typeof __DEV__ === 'boolean' && __DEV__
  const serviceWorker =
    typeof navigator.serviceWorker === 'undefined' ? null : navigator.serviceWorker
  return registerOfflineShellWith({
    dev,
    protocol: window.location.protocol,
    secureContext: window.isSecureContext === true,
    baseUrl: document.baseURI,
    serviceWorker,
  })
}
