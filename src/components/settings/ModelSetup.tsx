import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import { Button } from '../base/Button.js'
import { ApiKeyConfirm, ApiKeyField, useApiKeyEditor } from './ApiKeyField.js'
import { ChatProviderSetting } from './ChatProviderSetting.js'
import { closeSettings, openModelSetup } from './settingsDialogState.js'
import { selectPanel } from '../plugins/pluginViewState.js'
import { closeMobileSider } from '../sider/mobileSiderState.js'
import styles from './Settings.module.css'

/**
 * 首次模型配置与设置页共用的一套内容：DeepSeek Key、已登记兼容端点与连通性测试、
 * 推荐插件指引都读写现有设置与插件注册表，不另建配置状态，也不自动改道或安装插件。
 */
export const ModelSetup = ({ variant }: { variant: 'dialog' | 'settings' }) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const apiKeyEditor = useApiKeyEditor()

  const openPluginPanel = () => {
    closeSettings()
    selectPanel('plugins')
    closeMobileSider()
  }

  return (
    <div className={styles.modelSetup}>
      {variant === 'dialog' ? (
        <div className={styles.modelSetupIntro}>{t('modelSetupIntro')}</div>
      ) : null}
      <section className={styles.modelSetupSection}>
        <h2 className={styles.modelSetupTitle}>{t('modelSetupDeepSeekTitle')}</h2>
        <ApiKeyField editor={apiKeyEditor} />
        {isMobile ? <ApiKeyConfirm editor={apiKeyEditor} /> : null}
      </section>
      <section className={styles.modelSetupSection}>
        <ChatProviderSetting embedded />
      </section>
      <section className={styles.modelSetupSection}>
        <h2 className={styles.modelSetupTitle}>{t('modelSetupRecommendationTitle')}</h2>
        <div className={styles.description}>{t('modelSetupRecommendationDescription')}</div>
        <ol className={styles.modelSetupSteps}>
          <li>{t('modelSetupRecommendationStepInstall')}</li>
          <li>{t('modelSetupRecommendationStepConfigure')}</li>
          <li>{t('modelSetupRecommendationStepTest')}</li>
        </ol>
        <div className={styles.modelSetupActions}>
          <Button
            variant="outlined"
            size="m"
            className={styles.cellButton}
            onClick={openPluginPanel}
          >
            {t('modelSetupOpenPlugins')}
          </Button>
        </div>
      </section>
      {variant === 'dialog' ? (
        <div className={styles.modelSetupFooter}>
          <div className={styles.description}>{t('modelSetupLaterHint')}</div>
          <Button
            variant="outlined"
            size="m"
            className={styles.cellButton}
            onClick={openModelSetup}
          >
            {t('modelSetupOpenSettings')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
