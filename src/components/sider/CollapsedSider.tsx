import { IconPanelLeftOutline16, IconSettingsOutline16, NewChatIcon } from '../base/icons.js'
import { useTranslate } from '../../i18n/index.js'
import { setSiderCollapsed } from '../../services/settings.js'
import { newChat } from '../../services/chat/store.js'
import { usePluginView } from '../plugins/pluginViewState.js'
import { openSettings } from '../settings/settingsDialogState.js'
import { IconButton } from '../base/IconButton.js'
import { railSettingsCurrent } from './collapsedRail.js'
import { SlotPanelList } from './SlotPanelList.js'
import styles from './Sider.module.css'

/**
 * 桌面折叠态的集成窄导航轨: 在 .frame 内作为真实 flex 子项占宽并撑满高度,
 * 主区自动从轨道右侧开始, 各页不再按折叠态手写让位。
 * 顺序: 顶部展开、新对话; 中段宿主插件面板与全部 nav.panel 图标(可独立纵向滚动);
 * 底部设置入口(打开设置整页的通用分组)。会话列表与搜索留在展开态。
 * 仅桌面 >=768px 且折叠时由 App 渲染, 移动端继续用 MobileHeader + 抽屉。
 */
export const CollapsedSider = () => {
  const t = useTranslate()
  const settingsCurrent = usePluginView((state) => railSettingsCurrent(state.activePanelId))
  return (
    <div className={styles.rail}>
      <div className={styles.railTop}>
        <IconButton
          className={styles.railItem}
          size="m"
          icon={<IconPanelLeftOutline16 />}
          tooltip={t('expandSiderbarButton')}
          onClick={() => setSiderCollapsed(false)}
        />
        {/* 新对话本身就会回到会话视图(见 services/chat/store.ts 的 newChat) */}
        <IconButton
          className={styles.railItem}
          size="m"
          icon={<NewChatIcon />}
          tooltip={t('newChat')}
          onClick={newChat}
        />
      </div>
      <SlotPanelList wide={false} />
      <div className={styles.railBottom}>
        <IconButton
          className={styles.railItem}
          size="m"
          icon={<IconSettingsOutline16 />}
          tooltip={t('settings')}
          aria-current={settingsCurrent ? 'page' : undefined}
          onClick={() => openSettings('general')}
        />
      </div>
    </div>
  )
}
