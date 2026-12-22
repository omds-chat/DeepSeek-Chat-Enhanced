/**
 * 主聊天供应端点运行时的晚绑定入口。
 * store 不静态 import 插件引擎：引擎经 dsc-core 回到 store 会形成模块循环；
 * 这里只在真正需要走供应端点时动态读取已安装的引擎实例。
 */
import type { PluginEngine } from '../../components/dsc-plugin-engine/index.js'

/** 主聊天只需引擎的宿主方法，便于测试注入假引擎；模型列表入口可选以兼容旧夹具 */
export type MainChatProviderEngine = Pick<
  PluginEngine,
  'hostProviderText' | 'providersReady' | 'sourceRegistry'
> &
  Partial<Pick<PluginEngine, 'hostProviderModels'>>

export type ProviderEngineLoader = () => Promise<MainChatProviderEngine | null>

const loadInstalledEngine: ProviderEngineLoader = async () => {
  const { getPluginEngine } = await import('../../components/dsc-plugin-engine/index.js')
  return getPluginEngine()
}

let loader: ProviderEngineLoader = loadInstalledEngine

/** 替换引擎读取器；传 null 恢复默认的延迟动态读取 */
export const setProviderEngineLoader = (next: ProviderEngineLoader | null): void => {
  loader = next ?? loadInstalledEngine
}

/** 取当前插件引擎；尚未安装时返回 null，由调用方给出可读的端点不可用提示 */
export const loadProviderEngine = (): Promise<MainChatProviderEngine | null> => loader()
