import { useState } from 'react'
import { IconEditOutline16 } from '../base/icons.js'
import { useSettings } from '../../services/settings.js'
import { useIsMobile } from '../../app/viewport.js'
import { IconButton } from '../base/IconButton.js'
import { Button } from '../base/Button.js'
import { ConnectionResultNotice } from './ConnectionNotice.js'
import { useApiKeyForm } from './useApiKeyForm.js'
import { useTranslate } from '../../i18n/index.js'
import styles from './Settings.module.css'

/** DeepSeek 开放平台的 API Key 创建入口 */
const API_KEY_PAGE_URL = 'https://platform.deepseek.com/api_keys'

/**
 * API Key 的编辑状态：输入框与移动端底部的「测试并保存」按钮共用。
 * onSaved 交给宿主收尾：设置页不传，首启弹窗也不关闭，留在同一流程里显示测试结果。
 */
export const useApiKeyEditor = (onSaved?: () => void) => {
  const apiKey = useSettings((state) => state.apiKey)
  const [editing, setEditing] = useState(false)
  const form = useApiKeyForm(() => {
    setEditing(false)
    onSaved?.()
  })
  return { apiKey, editing, setEditing, form, showInput: !apiKey || editing }
}

type ApiKeyEditor = ReturnType<typeof useApiKeyEditor>

/** API Key：保存后只显示掩码，可重测连通性；点编辑按钮才能重新输入 */
export const ApiKeyField = ({ editor }: { editor: ApiKeyEditor }) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const { apiKey, editing, setEditing, form } = editor

  return (
    <div className={styles.cell}>
      <div className={styles.apiKey}>
        <div className={styles.label}>{t('apiKeyStart')}</div>
        <div className={styles.description}>
          {t('apiKeyDeepSeekHint')}{' '}
          <a href={API_KEY_PAGE_URL} target="_blank" rel="noreferrer">
            {t('apiKeyGetLink')}
          </a>
        </div>
        <div className={styles.description}>{t('apiKeyCostHint')}</div>
        {apiKey && !editing ? (
          <>
            <div className={styles.apiKeySaved}>
              <span className={styles.apiKeyMask}>{'*'.repeat(apiKey.length)}</span>
              <IconButton
                tone="primary"
                icon={<IconEditOutline16 />}
                tooltip={t('apiKeyEdit')}
                onClick={() => {
                  form.resetOutcome()
                  setEditing(true)
                }}
              />
            </div>
            <div className={styles.connectionActions}>
              <Button
                variant="outlined"
                size="m"
                className={styles.cellButton}
                disabled={form.verifying}
                onClick={() => void form.testSaved()}
              >
                {form.verifying ? t('modelConnectionTesting') : t('modelConnectionRetestDeepSeek')}
              </Button>
            </div>
          </>
        ) : (
          <div className={styles.apiKeyInput}>
            <input
              type="password"
              placeholder={t('apiKeyPlaceholder')}
              autoComplete="off"
              spellCheck={false}
              // 移动端打开设置时不弹键盘，点编辑后才聚焦
              autoFocus={!isMobile || editing}
              value={form.value}
              onChange={(event) => form.setValue(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  void form.submit()
                }
              }}
              onBlur={() => {
                // 修改时没输入就离开，回到已保存的状态
                if (apiKey && !form.value.trim()) {
                  form.resetOutcome()
                  setEditing(false)
                }
              }}
            />
            {!isMobile && form.value.trim() ? (
              <>
                <span className={styles.divider} />
                <button
                  type="button"
                  className={styles.confirm}
                  disabled={form.verifying}
                  // 保持输入框焦点
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => void form.submit()}
                >
                  {form.verifying ? t('apiKeyVerifying') : t('modelConnectionTestAndSave')}
                </button>
              </>
            ) : null}
          </div>
        )}
        {form.outcome ? (
          <ConnectionResultNotice
            result={form.outcome}
            successText={t('modelConnectionSuccessDeepSeek')}
          />
        ) : null}
      </div>
    </div>
  )
}

/** 移动端：输入 API Key 时在选项下方显示整行「测试并保存」 */
export const ApiKeyConfirm = ({ editor: { showInput, form } }: { editor: ApiKeyEditor }) => {
  const t = useTranslate()
  return showInput && form.value.trim() ? (
    <button
      type="button"
      className={styles.mobileConfirm}
      disabled={form.verifying}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => void form.submit()}
    >
      {form.verifying ? t('apiKeyVerifying') : t('modelConnectionTestAndSave')}
    </button>
  ) : null
}
