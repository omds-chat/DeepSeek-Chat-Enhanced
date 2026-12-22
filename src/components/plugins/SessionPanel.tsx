import clsx from 'clsx'
import { useTranslate } from '../../i18n/index.js'
import { useIsMobile } from '../../app/viewport.js'
import { IconCloseOutline16, IconPanelLeftOutline16 } from '../base/icons.js'
import { IconButton } from '../base/IconButton.js'
import { PluginPageBlocks, useSlotPageModel } from './PluginPageBlocks.js'
import { titledText } from './pluginPageText.js'
import {
  hasSessionPanelContent,
  sessionPanelSectionItems,
  sessionSideTabItems,
  type SlotPanelItem,
} from './pluginViews.js'
import { SlotIcon } from './slotIcons.js'
import { useSlotRegistry } from './useSlotRegistry.js'
import { useSlotHostContext } from './useSlotHostContext.js'
import { visibleSlotEntries } from './slotWhen.js'
import {
  SESSION_PANEL_SECTIONS_TAB,
  selectSessionPanelTab,
  setSessionPanelCollapsed,
  slotTabKey,
  useSessionPanel,
} from './sessionPanelState.js'
import styles from './SessionPanel.module.css'

/**
 * 会话右栏面板: session.panel.section 的段落与 nav.side 的标签页共用这一块。
 * 两者都是页面型槽位(带区块模型), 所以共用 PluginPageBlocks 的渲染与表单生命周期:
 * 段落页把全部登记项按 order 逐段排下来(一项一段, 宿主画标题), 标签页一项一个可切换标签。
 * 右栏没有登记时不渲染, 会话视图与既有版面完全一致; 开合与当前标签只活在本组件的状态里,
 * 与主区面板(activePanelId)和会话选中是两套独立状态。
 * 移动端没有并排右栏的位置: 同一个入口按钮打开宿主整页, 复用同一份标签、段落与 PluginPageBlocks。
 */

type SessionPanelTab = {
  readonly key: string
  readonly title: string
  readonly iconKey?: string
  /** null 是段落页; 其余是 nav.side 的一项 */
  readonly item: SlotPanelItem | null
}

/** 段落或标签页的内容: 每个登记项各持一份页面模型与表单草稿 */
const SlotPanelContent = ({
  item,
  withTitle,
}: {
  item: SlotPanelItem
  withTitle: boolean
}) => {
  const t = useTranslate()
  const pageRef = { slot: item.slot, pluginId: item.pluginId, id: item.id }
  const { state, model, snapshot, formModel, runAction } = useSlotPageModel({
    ...pageRef,
  })
  if (state.kind === 'loading') {
    return <div className={styles.note}>{t('pluginPagesLoading')}</div>
  }
  if (!model) {
    return <div className={styles.note}>{t('pluginPagesLoadFailed')}</div>
  }
  return (
    <section className={withTitle ? styles.section : undefined}>
      {withTitle ? (
        <h2 className={styles.sectionTitle}>{titledText(model, item.title, t)}</h2>
      ) : null}
      <PluginPageBlocks
        page={pageRef}
        model={model}
        snapshot={snapshot}
        formModel={formModel}
        runAction={runAction}
      />
    </section>
  )
}

/** 右栏是否有当前可见内容; 桌面开关、移动端入口与整页视图共用同一判断 */
export const useHasSessionPanelContent = (): boolean => {
  const { entries } = useSlotRegistry()
  const context = useSlotHostContext()
  return hasSessionPanelContent(visibleSlotEntries(entries, context))
}

/** 由当前可见登记项派生右栏标签; 桌面右栏与移动端整页共用 */
const useSessionPanelTabs = () => {
  const t = useTranslate()
  const { entries, plugins } = useSlotRegistry()
  const context = useSlotHostContext()
  const visible = visibleSlotEntries(entries, context)
  const sections = sessionPanelSectionItems(visible, plugins, t)
  const sideTabs = sessionSideTabItems(visible, plugins, t)
  const tabs: SessionPanelTab[] = [
    ...(sections.length === 0
      ? []
      : [{ key: SESSION_PANEL_SECTIONS_TAB, title: t('sessionPanelAsideLabel'), item: null }]),
    ...sideTabs.map((item) => ({
      key: slotTabKey(item.pluginId, item.id),
      title: item.title,
      ...(item.iconKey === undefined ? {} : { iconKey: item.iconKey }),
      item,
    })),
  ]
  return { t, tabs, sections }
}

const SessionPanelTabList = ({
  tabs,
  selected,
}: {
  tabs: readonly SessionPanelTab[]
  selected: SessionPanelTab
}) => {
  const t = useTranslate()
  return (
    <div className={styles.tabs} role="tablist" aria-label={t('sessionPanelAsideLabel')}>
      {tabs.map((tab) => {
        const active = tab.key === selected.key
        return (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={active}
            className={clsx(styles.tab, active && styles.tabActive)}
            onClick={() => selectSessionPanelTab(tab.key)}
          >
            {tab.iconKey === undefined ? null : (
              <span className={styles.tabIcon}>
                <SlotIcon iconKey={tab.iconKey} />
              </span>
            )}
            <span className={styles.tabLabel}>{tab.title}</span>
          </button>
        )
      })}
    </div>
  )
}

const SessionPanelBody = ({
  sections,
  selected,
}: {
  sections: readonly SlotPanelItem[]
  selected: SessionPanelTab
}) => (
  <>
    {selected.item === null ? (
      sections.map((item) => (
        <SlotPanelContent key={slotTabKey(item.pluginId, item.id)} item={item} withTitle />
      ))
    ) : (
      <SlotPanelContent key={selected.key} item={selected.item} withTitle={false} />
    )}
  </>
)

/**
 * 右栏本体; 桌面无可见内容、收起或移动端未打开整页时返回 null, 不占版面。
 * 移动端由会话页头入口打开整页, 关闭与桌面收起状态互不影响。
 */
export const SessionPanel = ({
  mobileOpen = false,
  onMobileClose,
}: {
  mobileOpen?: boolean
  onMobileClose?: () => void
} = {}) => {
  const isMobile = useIsMobile()
  const { t, tabs, sections } = useSessionPanelTabs()
  const collapsed = useSessionPanel((state) => state.collapsed)
  const activeTab = useSessionPanel((state) => state.activeTab)
  if (tabs.length === 0 || (isMobile ? !mobileOpen || !onMobileClose : collapsed)) {
    return null
  }
  // 选中的标签被撤销(插件停用或卸载)时落到第一个可用标签, 不留空白右栏
  const selected = tabs.find((tab) => tab.key === activeTab) ?? tabs[0]
  if (selected === undefined) {
    return null
  }
  if (isMobile) {
    return (
      <section className={styles.mobilePage} aria-label={t('sessionPanelAsideLabel')}>
        <div className={styles.mobileHead}>
          <IconButton
            size="xl"
            tone="primary"
            className={styles.mobileClose}
            icon={<IconCloseOutline16 />}
            tooltip={t('sessionPanelHide')}
            onClick={onMobileClose}
          />
          {tabs.length > 1 ? (
            <SessionPanelTabList tabs={tabs} selected={selected} />
          ) : (
            <span className={clsx(styles.headTitle, styles.mobileTitle)}>{selected.title}</span>
          )}
        </div>
        <div className={clsx(styles.body, styles.mobileBody)}>
          <SessionPanelBody sections={sections} selected={selected} />
        </div>
      </section>
    )
  }
  return (
    <aside className={styles.aside} aria-label={t('sessionPanelAsideLabel')}>
      <div className={styles.head}>
        {tabs.length > 1 ? (
          <SessionPanelTabList tabs={tabs} selected={selected} />
        ) : (
          <span className={styles.headTitle}>{selected.title}</span>
        )}
      </div>
      <div className={styles.body}>
        <SessionPanelBody sections={sections} selected={selected} />
      </div>
    </aside>
  )
}

/**
 * 会话页头的右栏开关: 右栏没有任何可见内容时不渲染, 页头与现在完全一致。
 * 桌面端切换右栏开合; 移动端由会话页传入 onOpenMobile, 打开宿主整页, 不改桌面收起状态。
 * 图标是左栏面板图标水平镜像(填充条在右), 表达「右栏」而不新增图标资源。
 */
export const SessionPanelToggle = ({
  onOpenMobile,
}: {
  onOpenMobile?: () => void
} = {}) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const hasContent = useHasSessionPanelContent()
  const collapsed = useSessionPanel((state) => state.collapsed)
  if (!hasContent) {
    return null
  }
  if (isMobile) {
    if (!onOpenMobile) {
      return null
    }
    return (
      <IconButton
        size="xl"
        tone="primary"
        className={clsx(styles.toggle, styles.mobileToggle)}
        icon={<IconPanelLeftOutline16 />}
        tooltip={t('sessionPanelShow')}
        onClick={onOpenMobile}
      />
    )
  }
  return (
    <IconButton
      size="xs"
      className={styles.toggle}
      icon={<IconPanelLeftOutline16 />}
      tooltip={collapsed ? t('sessionPanelShow') : t('sessionPanelHide')}
      aria-expanded={!collapsed}
      onClick={() => setSessionPanelCollapsed(!collapsed)}
    />
  )
}
