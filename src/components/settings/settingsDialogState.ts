import { create } from 'zustand'
import { selectChatProviderCandidates } from '../../services/chat/providerSettings.js'
import {
  loadProviderEngine,
  type MainChatProviderEngine,
} from '../../services/chat/providerRuntime.js'
import {
  isChatProviderRouteActive,
  resolveChatProviderRoute,
  useSettings,
  type ChatProviderSettings,
} from '../../services/settings.js'
import { selectPanel } from '../plugins/pluginViewState.js'
import { closeMobileSider } from '../sider/mobileSiderState.js'

/** 设置的导航分组：模型配置 / 通用设置 / 数据管理 / 插件（settings.page 登记项，没有登记时不出现） */
export type SettingsSection = 'model' | 'general' | 'data' | 'plugins'

/**
 * 设置的两套状态：
 * open 只服务首启的模型配置弹窗（设置里唯一的模态例外），
 * section 是设置整页当前选中的分组，打开设置时由调用方指定。
 */
export const useSettingsDialog = create(() => ({
  open: false,
  section: 'model' as SettingsSection,
}))

/** 切换分组但不改当前面板：插件分组整块消失时用它回落到通用设置 */
export const selectSettingsSection = (section: SettingsSection) =>
  useSettingsDialog.setState({ section })

/**
 * 打开设置：设置本体是主区整页，与会话、插件面板同一条命名空间，
 * 所以桌面侧边栏底部、移动端侧边栏、401 提示走同一条路径，调用方无需区分设备形态。
 */
export const openSettings = (section: SettingsSection) => {
  useSettingsDialog.setState({ section })
  selectPanel('settings')
  // 移动端从抽屉进入设置时抽屉让位: 设置是一整块主区, 抽屉留着会盖住它
  closeMobileSider()
}

/** 关闭首启的模型配置弹窗；设置页自身的关闭是 selectPanel(null) */
export const closeSettings = () => useSettingsDialog.setState({ open: false })

/** 从首启弹窗或其它入口回到设置里的同一模型配置，并收起首启弹窗。 */
export const openModelSetup = () => {
  useSettingsDialog.setState({ open: false })
  openSettings('model')
}

/** 没有 API Key 时弹出首启填写框，并返回是否已有 Key；已有 Key 时不弹出 */
export const ensureApiKey = () => {
  if (useSettings.getState().apiKey) {
    return true
  }
  useSettingsDialog.setState({ open: true })
  return false
}

/**
 * 等待供应端点恢复完成后，检查启用中的路由所选来源仍是生效的主聊天候选。
 * 仅配置字段齐全不代表来源可用；路由未启用或引擎缺失、恢复失败、来源失效均返回 false。
 */
export const validateChatProviderRouteAvailability = async (
  chatProvider: ChatProviderSettings,
  loadEngine: () => Promise<MainChatProviderEngine | null> = loadProviderEngine
): Promise<boolean> => {
  const route = resolveChatProviderRoute(chatProvider)
  if (route === null) {
    return false
  }
  let engine: MainChatProviderEngine | null
  try {
    engine = await loadEngine()
  } catch {
    return false
  }
  if (engine === null) {
    return false
  }
  try {
    await engine.providersReady()
    return selectChatProviderCandidates(engine.sourceRegistry().sources).some(
      (source) => source.id === route.sourceId
    )
  } catch {
    return false
  }
}

/** 聊天是否已有可用凭据：宿主 DeepSeek Key，或经调用方校验可用的供应端点路由。 */
export const hasChatCredentials = (providerAvailable = false) => {
  const { apiKey, chatProvider } = useSettings.getState()
  return Boolean(apiKey) || (providerAvailable && isChatProviderRouteActive(chatProvider))
}

/**
 * 发送 / 编辑提问前的门控：有宿主 Key，或启用中的供应端点路由所选来源仍可用时放行；
 * 否则弹出首次模型配置。只服务聊天入口，附件与语音仍由 ensureApiKey 把关。
 */
export const ensureChatCredentials = async (): Promise<boolean> => {
  const { apiKey, chatProvider } = useSettings.getState()
  if (apiKey) {
    return true
  }
  if (
    isChatProviderRouteActive(chatProvider) &&
    (await validateChatProviderRouteAvailability(chatProvider))
  ) {
    return true
  }
  useSettingsDialog.setState({ open: true })
  return false
}
