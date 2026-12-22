/** 浏览器网络状态：只有明确离线才显示离线说明，缺少能力信息时按在线处理。 */

export type NetworkEventTarget = {
  addEventListener(type: 'online' | 'offline', listener: () => void): void
  removeEventListener(type: 'online' | 'offline', listener: () => void): void
}

export const isNetworkOffline = (onLine: boolean | undefined): boolean => onLine === false

export const getBrowserOnline = (): boolean =>
  typeof navigator === 'undefined' ? true : !isNetworkOffline(navigator.onLine)

/** 订阅 online/offline 事件，返回解绑函数；无 window 的环境直接返回空解绑 */
export const subscribeBrowserOnline = (
  listener: () => void,
  target?: NetworkEventTarget
): (() => void) => {
  const source =
    target ??
    (typeof window === 'undefined' ? undefined : (window as unknown as NetworkEventTarget))
  if (!source) {
    return () => {}
  }
  source.addEventListener('online', listener)
  source.addEventListener('offline', listener)
  return () => {
    source.removeEventListener('online', listener)
    source.removeEventListener('offline', listener)
  }
}
