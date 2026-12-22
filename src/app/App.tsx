import { useEffect } from 'react'
import { useTranslate } from '../i18n/index.js'
import { useSettings } from '../services/settings.js'
import { useIsMobile, useMobileViewport, usePreventPageScroll } from './viewport.js'
import {
  bindChatPersistence,
  initChat,
  retrySaveSessions,
  selectSession,
  useChatStore,
} from '../services/chat/store.js'
import { SearchPanel } from '../components/search/SearchPanel.js'
import { closeSearchPanel } from '../components/search/searchPanelState.js'
import { SessionView } from '../components/session/SessionView.js'
import { MobileHeader } from '../components/session/MobileHeader.js'
import { Welcome } from '../components/session/Welcome.js'
import { ensureChatCredentials } from '../components/settings/settingsDialogState.js'
import { SettingsDialog } from '../components/settings/SettingsDialog.js'
import { SettingsPage } from '../components/settings/SettingsPage.js'
import { PluginPanel } from '../components/plugins/PluginPanel.js'
import { PluginPageView } from '../components/plugins/PluginPageView.js'
import { bindPluginViewLifecycle } from '../components/plugins/pluginViewLifecycle.js'
import { asSlotPage, usePluginView } from '../components/plugins/pluginViewState.js'
import { useSlotRegistry } from '../components/plugins/useSlotRegistry.js'
import { useSlotHostContext } from '../components/plugins/useSlotHostContext.js'
import { visibleSlotEntries } from '../components/plugins/slotWhen.js'
import { Toast } from '../components/base/Toast.js'
import { PluginNoticeStack } from '../components/plugins/SlotSurfaces.js'
import { DownloadCards } from '../components/plugins/DownloadCards.js'
import { VersionNotice } from '../components/base/VersionNotice.js'
import { OfflineNotice } from '../components/base/OfflineNotice.js'
import { showToast } from '../components/base/toastState.js'
import { onUploadNotice } from '../services/attachments.js'
import { Button } from '../components/base/Button.js'
import { stopReadAloud } from '../services/speech/readAloud.js'
import { CollapsedSider } from '../components/sider/CollapsedSider.js'
import { showCollapsedRail } from '../components/sider/collapsedRail.js'
import { closeMobileSider } from '../components/sider/mobileSiderState.js'
import { MobileSider, Sider } from '../components/sider/Sider.js'
import styles from './App.module.css'

export const App = () => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const locale = useSettings((state) => state.locale)
  // 移动端侧边栏以独立抽屉管理开合状态
  const siderCollapsed = useSettings((state) => state.siderCollapsed) && !isMobile
  // 折叠窄轨只在桌面出现, 作为 .frame 的 flex 子项与主区并排
  const railVisible = showCollapsedRail(isMobile, siderCollapsed)
  const ready = useChatStore((state) => state.ready)
  const initError = useChatStore((state) => state.initError)
  const saveError = useChatStore((state) => Object.values(state.sessionSaveErrors).some(Boolean))
  const importingHistory = useChatStore((state) => state.importingHistory)
  const session = useChatStore((state) =>
    state.activeId !== null && Object.hasOwn(state.sessionCache, state.activeId)
      ? state.sessionCache[state.activeId]
      : undefined
  )
  const sessionLoadError = useChatStore((state) =>
    state.activeId === null ? false : state.sessionLoadErrors[state.activeId] === true
  )
  const frameRef = useMobileViewport(isMobile)
  const streaming = useChatStore((state) =>
    state.activeId === null ? false : Object.hasOwn(state.streaming, state.activeId)
  )
  const activeId = useChatStore((state) => state.activeId)
  // 主区面板的单一命名空间: null 是会话, 'plugins' 是插件面板, 'settings' 是设置整页,
  // 其余是插件槽位页
  const activePanelId = usePluginView((state) => state.activePanelId)
  const { entries: slotEntries } = useSlotRegistry()
  const slotContext = useSlotHostContext()
  const activeSlotPage = asSlotPage(activePanelId)
  // when 或会话作用域失效时先不渲染旧页, 状态清理由 pluginViewLifecycle 同步收口
  const activeSlotPageVisible =
    activeSlotPage === null ||
    visibleSlotEntries(slotEntries, slotContext).some(
      (entry) =>
        entry.slot === activeSlotPage.slot &&
        entry.pluginId === activeSlotPage.pluginId &&
        entry.id === activeSlotPage.id
    )
  const renderedPanelId = activeSlotPageVisible ? activePanelId : null

  usePreventPageScroll(isMobile)

  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])

  // 文件数、存储空间达到上限时，附件上只显示「上传失败」，原因用 toast 说明
  useEffect(() => onUploadNotice(showToast), [])
  useEffect(bindChatPersistence, [])
  // 停在的插件页面随停用或卸载撤销时退回会话视图, 用气泡说明一次
  useEffect(bindPluginViewLifecycle, [])

  // 搜索结果面板只属于当前会话
  useEffect(closeSearchPanel, [activeId])
  // 切换会话时停止朗读
  useEffect(stopReadAloud, [activeId])
  // 移动端选中会话、切换布局后收起抽屉
  useEffect(closeMobileSider, [activeId, isMobile])

  useEffect(() => {
    void initChat()
    // 首次打开进入模型配置；显式启用且来源可用的供应端点路由不要求宿主 Key
    void ensureChatCredentials()
  }, [])

  return (
    <>
      <div ref={frameRef} className={styles.frame}>
        {isMobile ? <MobileSider /> : railVisible ? <CollapsedSider /> : <Sider />}
        <main className={styles.main}>
          {saveError ? (
            <div className={styles.saveError} role="alert">
              <span>{t('sessionSaveFailed')}</span>
              <Button
                variant="outlined"
                size="s"
                disabled={importingHistory}
                onClick={retrySaveSessions}
              >
                {t('retry')}
              </Button>
            </div>
          ) : null}
          <div className={styles.content}>
            {renderedPanelId === 'settings' ? (
              <SettingsPage siderCollapsed={siderCollapsed} />
            ) : renderedPanelId !== null && typeof renderedPanelId === 'object' ? (
              <PluginPageView page={renderedPanelId} siderCollapsed={siderCollapsed} />
            ) : renderedPanelId === 'plugins' ? (
              <PluginPanel />
            ) : !ready || (activeId !== null && !session) ? (
              <div className={styles.loadingView}>
                {isMobile ? <MobileHeader /> : null}
                <div className={styles.loadingState} role="status" aria-live="polite">
                  <span>
                    {(!ready ? initError : sessionLoadError)
                      ? t(!ready ? 'sessionListLoadFailed' : 'sessionLoadFailed')
                      : t('sessionLoading')}
                  </span>
                  {(!ready ? initError : sessionLoadError) ? (
                    <Button
                      variant="outlined"
                      size="m"
                      onClick={() => {
                        if (!ready) {
                          void initChat()
                        } else if (activeId !== null) {
                          selectSession(activeId)
                        }
                      }}
                    >
                      {t('retry')}
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : session ? (
              <SessionView
                session={session}
                streaming={streaming}
                siderCollapsed={siderCollapsed}
              />
            ) : (
              <Welcome />
            )}
          </div>
        </main>
        <SearchPanel />
      </div>
      <SettingsDialog />
      <OfflineNotice />
      <VersionNotice />
      <Toast />
      {/* 插件经 overlay.notice 登记的全局面板通知; 按插件分组合并成悬浮卡片 */}
      <PluginNoticeStack />
      {/* assets:download 的下载进度卡片; 每个发起下载的插件一张, 完成后由引擎收起 */}
      <DownloadCards />
    </>
  )
}
