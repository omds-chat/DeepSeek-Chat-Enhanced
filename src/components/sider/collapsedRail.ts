import type { PanelId } from '../plugins/pluginViewState.js'

/**
 * 桌面折叠窄轨是否出现: 视口 >=768px 且保存的折叠状态为真。
 * 移动端 (<768px) 始终走 MobileHeader + 抽屉, 不出现窄轨。
 */
export const showCollapsedRail = (isMobile: boolean, siderCollapsed: boolean): boolean =>
  !isMobile && siderCollapsed

/** 设置整页打开时, 窄轨底部设置入口标为当前项(aria-current=page)。 */
export const railSettingsCurrent = (activePanelId: PanelId | null): boolean =>
  activePanelId === 'settings'
