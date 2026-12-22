import clsx from 'clsx'
import { useEffect, useId, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  resolveChatProviderRoute,
  setChatProvider,
  setSearch,
  useSettings,
} from '../../services/settings.js'
import {
  canEnableChatProvider,
  chatProviderCandidateLabel,
  chatProviderSupportsModelList,
  normalizeChatProviderModelIds,
  selectChatProviderCandidates,
} from '../../services/chat/providerSettings.js'
import {
  probeChatProviderConnection,
  type ModelConnectionResult,
} from '../../services/chat/modelConnection.js'
import { Button } from '../base/Button.js'
import { Select } from '../base/Select.js'
import { ConnectionResultNotice } from './ConnectionNotice.js'
import { useChatProviderRegistry } from './useChatProviderRegistry.js'
import styles from './Settings.module.css'

/**
 * 主聊天供应端点（实验）：默认关闭，只有显式开启、端点仍在当前候选中且模型非空才改道。
 * 候选与测试共用当前生效注册表；测试只读当前选择，不切换实验开关或主聊天路由。
 */
export const ChatProviderSetting = ({ embedded = false }: { embedded?: boolean }) => {
  const t = useTranslate()
  const modelInputId = useId()
  const provider = useSettings((state) => state.chatProvider)
  const { engine, registry, ready } = useChatProviderRegistry()
  const candidates = selectChatProviderCandidates(registry?.sources ?? [])
  const [modelDraft, setModelDraft] = useState(provider.model)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<ModelConnectionResult | null>(null)
  const [modelList, setModelList] = useState<{
    sourceId: string
    sourceBaseUrl: string
    models: string[]
  } | null>(null)
  const [modelListStatus, setModelListStatus] = useState<
    'idle' | 'loading' | 'ready' | 'failed' | 'unavailable'
  >('idle')
  const [modelListRefresh, setModelListRefresh] = useState(0)
  useEffect(() => {
    setModelDraft(provider.model)
  }, [provider.model])
  useEffect(() => {
    setTestResult(null)
  }, [provider.sourceId, provider.model])
  const route = resolveChatProviderRoute(provider)
  const selectedSource = candidates.find((source) => source.id === provider.sourceId)
  const supportsModelList = chatProviderSupportsModelList(selectedSource)
  const selectedSourceId = selectedSource?.id ?? ''
  const selectedSourceBaseUrl = selectedSource?.baseUrl ?? ''
  const sourceUnavailable = ready && provider.sourceId !== '' && selectedSource === undefined
  const routeActive = route !== null
  const canEnable = canEnableChatProvider(provider.sourceId, modelDraft, candidates)
  const toggleDisabled = !provider.experimental && !canEnable
  const testDisabled = !ready || engine === null || !canEnable || testing
  const options = candidates.map((source) => ({
    value: source.id,
    label: chatProviderCandidateLabel(source, registry?.owners),
  }))

  useEffect(() => {
    if (!ready || engine === null || selectedSourceId === '') {
      setModelList(null)
      setModelListStatus('idle')
      return
    }
    if (!supportsModelList) {
      setModelList(null)
      setModelListStatus('unavailable')
      return
    }
    const hostProviderModels = engine.hostProviderModels
    if (typeof hostProviderModels !== 'function') {
      setModelList(null)
      setModelListStatus('unavailable')
      return
    }
    const controller = new AbortController()
    let active = true
    setModelList(null)
    setModelListStatus('loading')
    void hostProviderModels
      .call(engine, selectedSourceId, { signal: controller.signal })
      .then((result) => {
        if (!active) {
          return
        }
        setModelList({
          sourceId: selectedSourceId,
          sourceBaseUrl: selectedSourceBaseUrl,
          models: normalizeChatProviderModelIds(result.models),
        })
        setModelListStatus('ready')
      })
      .catch(() => {
        if (!active || controller.signal.aborted) {
          return
        }
        setModelList(null)
        setModelListStatus('failed')
      })
    return () => {
      active = false
      controller.abort()
    }
  }, [ready, engine, selectedSourceId, selectedSourceBaseUrl, supportsModelList, modelListRefresh])
  const modelListMatchesSource =
    modelListStatus === 'ready' &&
    modelList !== null &&
    modelList.sourceId === selectedSourceId &&
    modelList.sourceBaseUrl === selectedSourceBaseUrl
  const modelListLoading =
    modelListStatus === 'loading' ||
    modelListStatus === 'idle' ||
    (modelListStatus === 'ready' && !modelListMatchesSource)

  const commitModel = () => {
    const next = modelDraft.trim()
    const current = useSettings.getState().chatProvider
    if (current.model !== next) {
      setChatProvider({ ...current, model: next })
    }
    if (next !== modelDraft) {
      setModelDraft(next)
    }
  }

  const toggleExperimental = () => {
    commitModel()
    const current = useSettings.getState().chatProvider
    if (current.experimental) {
      setChatProvider({ ...current, experimental: false })
      return
    }
    if (!canEnableChatProvider(current.sourceId, current.model, candidates)) {
      return
    }
    setChatProvider({ ...current, experimental: true, mode: 'provider' })
    // 智能搜索在供应端点下不可用：关闭遗留的开关，避免发送被 search-unsupported 拒绝
    if (useSettings.getState().search) {
      setSearch(false)
    }
  }

  const runConnectionTest = async () => {
    if (testing) {
      return
    }
    commitModel()
    const target = useSettings.getState().chatProvider
    setTesting(true)
    setTestResult(null)
    try {
      const result = await probeChatProviderConnection(engine, target.sourceId, target.model)
      const latest = useSettings.getState().chatProvider
      if (latest.sourceId === target.sourceId && latest.model === target.model) {
        setTestResult(result)
      }
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className={clsx(styles.chatProvider, embedded && styles.chatProviderEmbedded)}>
      <div className={styles.chatProviderHead}>
        <div className={styles.label}>{t('settingsChatProviderTitle')}</div>
        <div className={styles.description}>{t('settingsChatProviderDescription')}</div>
      </div>
      <div className={styles.chatProviderSwitchRow}>
        <div className={styles.chatProviderSwitchText}>
          <div className={styles.chatProviderFieldLabel}>
            {t('settingsChatProviderExperimental')}
          </div>
          <div className={styles.description}>{t('settingsChatProviderExperimentalHint')}</div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={provider.experimental}
          aria-label={t('settingsChatProviderExperimental')}
          className={clsx(styles.switch, provider.experimental && styles.switchOn)}
          disabled={toggleDisabled}
          onClick={toggleExperimental}
        >
          <span className={styles.switchThumb} />
        </button>
      </div>
      {!ready ? (
        <div className={styles.chatProviderNote} role="status">
          {t('settingsChatProviderLoading')}
        </div>
      ) : candidates.length === 0 ? (
        <div className={styles.chatProviderNote}>{t('settingsChatProviderNoCandidates')}</div>
      ) : null}
      <div className={styles.chatProviderField}>
        <div className={styles.chatProviderFieldLabel}>{t('settingsChatProviderSource')}</div>
        <Select
          ariaLabel={t('settingsChatProviderSource')}
          value={provider.sourceId}
          options={options}
          placeholder={t('settingsChatProviderSourcePlaceholder')}
          disabled={!ready || candidates.length === 0}
          onChange={(value) => {
            commitModel()
            const current = useSettings.getState().chatProvider
            setChatProvider({ ...current, mode: 'provider', sourceId: value })
          }}
        />
        {sourceUnavailable ? (
          <div className={styles.chatProviderWarning} role="status">
            {t('settingsChatProviderSourceUnavailable', { sourceId: provider.sourceId })}
          </div>
        ) : null}
      </div>
      <div className={styles.chatProviderField}>
        {ready && selectedSource !== undefined ? (
          <>
            <div className={styles.chatProviderFieldLabel}>
              {t('settingsChatProviderModelList')}
            </div>
            {modelListLoading ? (
              <div className={styles.description} role="status">
                {t('settingsChatProviderModelListLoading')}
              </div>
            ) : modelListMatchesSource && modelList !== null && modelList.models.length > 0 ? (
              <Select
                ariaLabel={t('settingsChatProviderModelList')}
                value={modelList.models.includes(provider.model) ? provider.model : ''}
                options={modelList.models.map((id) => ({ value: id, label: id }))}
                placeholder={t('settingsChatProviderModelListPlaceholder')}
                onChange={(value) => {
                  const next = value.trim()
                  const current = useSettings.getState().chatProvider
                  if (current.model !== next) {
                    setChatProvider({ ...current, model: next })
                  }
                  setModelDraft(next)
                }}
              />
            ) : (
              <div className={styles.description} role="status">
                {modelListMatchesSource
                  ? t('settingsChatProviderModelListEmpty')
                  : modelListStatus === 'failed'
                    ? t('settingsChatProviderModelListFailed')
                    : t('settingsChatProviderModelListUnavailable')}
              </div>
            )}
            {supportsModelList && modelListStatus !== 'unavailable' ? (
              <div className={styles.chatProviderTest}>
                <Button
                  variant="outlined"
                  size="m"
                  className={styles.cellButton}
                  disabled={modelListLoading}
                  onClick={() => setModelListRefresh((value) => value + 1)}
                >
                  {t('settingsChatProviderModelListRefresh')}
                </Button>
              </div>
            ) : null}
          </>
        ) : null}
        <label className={styles.chatProviderFieldLabel} htmlFor={modelInputId}>
          {t('settingsChatProviderModel')}
        </label>
        <input
          id={modelInputId}
          className={styles.chatProviderInput}
          type="text"
          value={modelDraft}
          placeholder={t('settingsChatProviderModelPlaceholder')}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => {
            const value = event.target.value
            setModelDraft(value)
            // 输入中间态（含行尾空格）先留在草稿；已是 trim 后的合法值就立即持久化
            if (value === value.trim()) {
              const current = useSettings.getState().chatProvider
              if (current.model !== value) {
                setChatProvider({ ...current, model: value })
              }
            }
          }}
          onBlur={commitModel}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              commitModel()
            }
          }}
        />
      </div>
      <div className={styles.chatProviderTest}>
        <Button
          variant="outlined"
          size="m"
          className={styles.cellButton}
          disabled={testDisabled}
          onClick={() => void runConnectionTest()}
        >
          {testing ? t('modelConnectionTesting') : t('modelConnectionTestEndpoint')}
        </Button>
        <div className={styles.description}>{t('modelConnectionEndpointTestHint')}</div>
        {testResult ? (
          <ConnectionResultNotice
            result={testResult}
            successText={t('modelConnectionSuccessEndpoint')}
          />
        ) : null}
      </div>
      {provider.experimental && !routeActive && ready ? (
        <div className={styles.chatProviderWarning} role="status">
          {t('settingsChatProviderIncomplete')}
        </div>
      ) : null}
      {routeActive && provider.experimental && selectedSource !== undefined ? (
        <div className={styles.chatProviderNote} role="status">
          {t('settingsChatProviderActive')}
        </div>
      ) : null}
      <div className={styles.chatProviderFootnotes}>
        <div className={styles.description}>{t('settingsChatProviderCredentialsHint')}</div>
        <div className={styles.description}>{t('settingsChatProviderNoDeepSeekHint')}</div>
      </div>
    </div>
  )
}
