/**
 * 离线用例：设置弹窗与导航分组状态、打开设置的跨状态联动及 API Key 首启弹窗判定。
 * 状态存于模块单例，用例前后复位弹窗、面板、移动端抽屉与原 API Key。
 */
import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import type { CoreSourceDescriptor } from '../../components/dsc-core/source-catalog.js'
import {
  setProviderEngineLoader,
  type MainChatProviderEngine,
} from '../../services/chat/providerRuntime.js'
import { useSettings } from '../../services/settings.js'
import { openMobileSider, useMobileSider } from '../sider/mobileSiderState.js'
import { usePluginView } from '../plugins/pluginViewState.js'
import {
  closeSettings,
  ensureApiKey,
  ensureChatCredentials,
  hasChatCredentials,
  openModelSetup,
  openSettings,
  selectSettingsSection,
  useSettingsDialog,
  validateChatProviderRouteAvailability,
  type SettingsSection,
} from './settingsDialogState.js'

const originalApiKey = useSettings.getState().apiKey
const originalChatProvider = useSettings.getState().chatProvider
const provider = {
  mode: 'provider' as const,
  experimental: true,
  sourceId: 'gateway',
  model: 'gpt-x',
}
const gatewaySource: CoreSourceDescriptor = {
  id: 'gateway',
  label: 'Gateway',
  format: 'openai-chat',
  baseUrl: 'https://gateway.example.com',
  capabilities: ['text.generate'],
}
const fakeEngine = (
  sources: CoreSourceDescriptor[] = [gatewaySource],
  ready: () => Promise<void> = () => Promise.resolve()
): MainChatProviderEngine => ({
  providersReady: ready,
  sourceRegistry: () =>
    ({ sources }) as unknown as ReturnType<MainChatProviderEngine['sourceRegistry']>,
  hostProviderText: async () => {
    throw new Error('unexpected hostProviderText in credential gate tests')
  },
})

const resetState = (): void => {
  useSettingsDialog.setState({ open: false, section: 'general' })
  usePluginView.setState({ activePanelId: null })
  useMobileSider.setState({ open: false })
  useSettings.setState({ apiKey: originalApiKey, chatProvider: originalChatProvider })
}

beforeEach(() => {
  resetState()
  setProviderEngineLoader(async () => fakeEngine())
})

afterEach(() => {
  resetState()
  setProviderEngineLoader(null)
})

test('selectSettingsSection 只切换分组，不改弹窗开关与当前面板', () => {
  useSettingsDialog.setState({ open: true, section: 'general' })
  usePluginView.setState({ activePanelId: 'plugins' })
  const sections: SettingsSection[] = ['model', 'data', 'plugins', 'general']

  for (const section of sections) {
    selectSettingsSection(section)
    assert.equal(useSettingsDialog.getState().section, section)
    assert.equal(useSettingsDialog.getState().open, true)
    assert.equal(usePluginView.getState().activePanelId, 'plugins')
  }

  useSettingsDialog.setState({ open: false })
  usePluginView.setState({ activePanelId: null })
  selectSettingsSection('data')
  assert.equal(useSettingsDialog.getState().open, false)
  assert.equal(usePluginView.getState().activePanelId, null)
})

test('openSettings 切换分组、激活 settings 面板并关闭移动端抽屉', () => {
  const sections: SettingsSection[] = ['model', 'general', 'data', 'plugins']

  for (const section of sections) {
    usePluginView.setState({ activePanelId: 'plugins' })
    openMobileSider()
    assert.equal(useMobileSider.getState().open, true)

    openSettings(section)

    assert.equal(useSettingsDialog.getState().section, section)
    assert.equal(useSettingsDialog.getState().open, false)
    assert.equal(usePluginView.getState().activePanelId, 'settings')
    assert.equal(useMobileSider.getState().open, false)
  }
})

test('openSettings 不清除已经打开的弹窗状态', () => {
  useSettingsDialog.setState({ open: true, section: 'general' })
  openSettings('data')
  assert.equal(useSettingsDialog.getState().open, true)
  assert.equal(useSettingsDialog.getState().section, 'data')
  assert.equal(usePluginView.getState().activePanelId, 'settings')
})

test('closeSettings 只将弹窗开关置为 false，保留分组与当前面板', () => {
  useSettingsDialog.setState({ open: true, section: 'plugins' })
  usePluginView.setState({ activePanelId: 'settings' })
  closeSettings()
  assert.deepEqual(useSettingsDialog.getState(), { open: false, section: 'plugins' })
  assert.equal(usePluginView.getState().activePanelId, 'settings')
})

test('无 Key 且无可用端点时 ensureChatCredentials 弹出首次模型配置', async () => {
  useSettings.setState({ apiKey: null, chatProvider: { ...originalChatProvider } })
  useSettingsDialog.setState({ open: false, section: 'general' })
  assert.equal(await ensureChatCredentials(), false)
  assert.deepEqual(useSettingsDialog.getState(), { open: true, section: 'general' })
})

test('关闭首次配置后可从设置重新进入同一模型配置', async () => {
  useSettings.setState({ apiKey: null, chatProvider: { ...originalChatProvider } })
  useSettingsDialog.setState({ open: false, section: 'general' })
  assert.equal(await ensureChatCredentials(), false)
  assert.equal(useSettingsDialog.getState().open, true)
  closeSettings()
  assert.equal(useSettingsDialog.getState().open, false)
  openModelSetup()
  assert.deepEqual(useSettingsDialog.getState(), { open: false, section: 'model' })
  assert.equal(usePluginView.getState().activePanelId, 'settings')
})

test('ensureApiKey 在已有 API Key 时返回 true，且不打开弹窗', () => {
  useSettings.setState({ apiKey: 'sk-existing' })
  assert.equal(ensureApiKey(), true)
  assert.equal(useSettingsDialog.getState().open, false)
})

test('ensureApiKey 在已有 API Key 且弹窗已打开时返回 true 并保持打开', () => {
  useSettings.setState({ apiKey: 'sk-existing' })
  useSettingsDialog.setState({ open: true, section: 'data' })
  assert.equal(ensureApiKey(), true)
  assert.equal(useSettingsDialog.getState().open, true)
})

test('ensureApiKey 在没有 API Key 时返回 false 并打开弹窗', () => {
  useSettings.setState({ apiKey: null })
  useSettingsDialog.setState({ open: false, section: 'data' })
  assert.equal(ensureApiKey(), false)
  assert.deepEqual(useSettingsDialog.getState(), { open: true, section: 'data' })
})

test('ensureApiKey 将空字符串 API Key 按 falsy 处理并打开弹窗', () => {
  useSettings.setState({ apiKey: '' })
  assert.equal(ensureApiKey(), false)
  assert.equal(useSettingsDialog.getState().open, true)
  assert.equal(useSettings.getState().apiKey, '')
})

test('ensureChatCredentials 在供应端点路由有效且无宿主 Key 时放行，不弹宿主 Key 框', async () => {
  useSettings.setState({ apiKey: null, chatProvider: provider })
  useSettingsDialog.setState({ open: false, section: 'general' })
  assert.equal(hasChatCredentials(), false)
  assert.equal(hasChatCredentials(true), true)
  assert.equal(await ensureChatCredentials(), true)
  assert.equal(useSettingsDialog.getState().open, false)
})

test('ensureChatCredentials 在宿主 Key 存在时放行且不改聊天路由', async () => {
  useSettings.setState({ apiKey: 'sk-existing', chatProvider: originalChatProvider })
  assert.equal(hasChatCredentials(), true)
  assert.equal(await ensureChatCredentials(), true)
  assert.equal(useSettingsDialog.getState().open, false)
})

test('ensureChatCredentials 在实验关闭、legacy 或配置不完整时仍要求宿主 Key', async () => {
  const incomplete = [
    { ...provider, experimental: false },
    { ...provider, mode: 'legacy' as const },
    { ...provider, sourceId: '   ' },
    { ...provider, model: '   ' },
  ]
  for (const chatProvider of incomplete) {
    useSettings.setState({ apiKey: null, chatProvider })
    useSettingsDialog.setState({ open: false, section: 'general' })
    assert.equal(hasChatCredentials(), false)
    assert.equal(hasChatCredentials(true), false)
    assert.equal(await ensureChatCredentials(), false)
    assert.equal(useSettingsDialog.getState().open, true)
  }
})

test('ensureApiKey 仍只认宿主 DeepSeek Key，不被供应端点路由放行', () => {
  useSettings.setState({ apiKey: null, chatProvider: provider })
  useSettingsDialog.setState({ open: false, section: 'general' })
  assert.equal(ensureApiKey(), false)
  assert.equal(useSettingsDialog.getState().open, true)
})

test('validateChatProviderRouteAvailability 等 providersReady 后按生效候选判断来源', async () => {
  let sources: CoreSourceDescriptor[] = []
  let releaseReady!: () => void
  const engine: MainChatProviderEngine = {
    providersReady: () =>
      new Promise<void>((resolve) => {
        releaseReady = resolve
      }),
    sourceRegistry: () =>
      ({ sources }) as unknown as ReturnType<MainChatProviderEngine['sourceRegistry']>,
    hostProviderText: async () => {
      throw new Error('unexpected hostProviderText in credential gate tests')
    },
  }
  const pending = validateChatProviderRouteAvailability(provider, async () => engine)
  let settled = false
  void pending.then(() => {
    settled = true
  })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(settled, false)
  sources = [gatewaySource]
  releaseReady()
  assert.equal(await pending, true)

  let loaderCalls = 0
  assert.equal(
    await validateChatProviderRouteAvailability({ ...provider, experimental: false }, async () => {
      loaderCalls += 1
      return engine
    }),
    false
  )
  assert.equal(loaderCalls, 0)
})

test('ensureChatCredentials 在来源停用、能力不兼容、引擎缺失或恢复失败时退回宿主 Key 弹窗', async () => {
  const unavailable: Array<() => Promise<MainChatProviderEngine | null>> = [
    async () => fakeEngine([]),
    async () => fakeEngine([{ ...gatewaySource, format: 'anthropic-messages' }]),
    async () => fakeEngine([{ ...gatewaySource, capabilities: ['models.list'] }]),
    async () => null,
    async () => {
      throw new Error('engine load failed')
    },
    async () => fakeEngine([gatewaySource], () => Promise.reject(new Error('restore failed'))),
  ]
  for (const load of unavailable) {
    setProviderEngineLoader(load)
    useSettings.setState({ apiKey: null, chatProvider: provider })
    useSettingsDialog.setState({ open: false, section: 'general' })
    assert.equal(await validateChatProviderRouteAvailability(provider), false)
    assert.equal(await ensureChatCredentials(), false)
    assert.equal(useSettingsDialog.getState().open, true)
    assert.deepEqual(useSettings.getState().chatProvider, provider)
    assert.equal(ensureApiKey(), false)
  }
})
