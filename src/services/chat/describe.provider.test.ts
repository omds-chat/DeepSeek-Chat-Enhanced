/**
 * 离线用例：供应端点错误提示只按归类输出固定文案，不复用内置 DeepSeek 的改 Key/充值动作，也不泄露原文。
 * 沿用 describe.test.ts 的全局 localStorage/navigator 安装方式和真实 i18n 切换。
 */
import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import type { AssistantMessage, ProviderReplyErrorCode, ProviderChatSnapshot } from './types.js'

const host = globalThis as unknown as Record<string, unknown>
host.__API_ORIGIN__ = 'https://api.example.com'

const createStorage = (): Storage => {
  const entries = new Map<string, string>()
  return {
    get length() {
      return entries.size
    },
    clear: () => entries.clear(),
    getItem: (key) => entries.get(key) ?? null,
    key: (index) => Array.from(entries.keys())[index] ?? null,
    removeItem: (key) => entries.delete(key),
    setItem: (key, value) => {
      entries.set(key, String(value))
    },
  }
}

const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')

const installGlobals = (): void => {
  Object.defineProperty(globalThis, 'localStorage', {
    value: createStorage(),
    configurable: true,
    writable: true,
  })
  Object.defineProperty(globalThis, 'navigator', {
    value: { language: 'zh-CN' },
    configurable: true,
    writable: true,
  })
}

const restoreGlobal = (name: string, original: PropertyDescriptor | undefined): void => {
  if (original) {
    Object.defineProperty(globalThis, name, original)
  } else {
    Reflect.deleteProperty(globalThis, name)
  }
}

installGlobals()
const { setLocale } = await import('../settings.js')
const { translate } = await import('../../i18n/index.js')
const { describeReply } = await import('./describe.js')

const snapshot: ProviderChatSnapshot = {
  sourceId: 'gateway',
  label: 'Gateway',
  format: 'openai-chat',
  model: 'gpt-x',
}

const createReply = (overrides: Partial<AssistantMessage> = {}): AssistantMessage => ({
  id: 'reply-provider',
  role: 'assistant',
  createdAt: 1000,
  model: 'gpt-x',
  prefix: false,
  status: 'done',
  blocks: [],
  provider: snapshot,
  ...overrides,
})

const providerError = (
  code: ProviderReplyErrorCode,
  extra: Record<string, unknown> = {}
): AssistantMessage =>
  createReply({
    status: 'error',
    error: {
      kind: 'provider',
      message: 'Bearer sk-secret raw upstream detail',
      code,
      sourceId: 'gateway',
      ...extra,
    },
  })

beforeEach(() => {
  installGlobals()
  setLocale('zh-CN')
})

afterEach(() => {
  setLocale('zh-CN')
  restoreGlobal('localStorage', originalLocalStorage)
  restoreGlobal('navigator', originalNavigator)
})

const CODE_KEYS: ReadonlyArray<[ProviderReplyErrorCode, Parameters<typeof translate>[0]]> = [
  ['source-unavailable', 'replyProviderUnavailable'],
  ['credential-missing', 'replyProviderCredentialMissing'],
  ['credential-stale', 'replyProviderCredentialStale'],
  ['credential-rejected', 'replyProviderCredentialRejected'],
  ['capability-unimplemented', 'replyProviderCapabilityUnimplemented'],
  ['endpoint-unreachable', 'replyProviderUnreachable'],
  ['protocol-error', 'replyProviderProtocolError'],
  ['insufficient-balance', 'replyProviderInsufficientBalance'],
  ['rate-limited', 'replyProviderRateLimited'],
  ['server-busy', 'replyProviderServerBusy'],
  ['aborted', 'replyProviderRequestFailed'],
  ['unknown', 'replyProviderRequestFailed'],
  ['attachment-unsupported', 'replyProviderAttachmentUnsupported'],
  ['search-unsupported', 'replyProviderSearchUnsupported'],
]

test('供应端点错误按归类输出固定文案，不返回改 Key、充值动作，也不展示原始 message', () => {
  for (const [code, key] of CODE_KEYS) {
    const notice = describeReply(providerError(code))
    assert.deepEqual(notice, { text: translate(key) }, code)
    assert.equal(notice?.action, undefined, code)
    assert.equal(notice?.text.includes('sk-secret'), false, code)
    assert.equal(notice?.text.includes('raw upstream detail'), false, code)
  }
})

test('供应端点的 401/403、402、429 与 5xx 都不会指到内置 DeepSeek Key 或充值', () => {
  const cases: ReadonlyArray<[ProviderReplyErrorCode, number, Parameters<typeof translate>[0]]> = [
    ['credential-rejected', 401, 'replyProviderCredentialRejected'],
    ['credential-rejected', 403, 'replyProviderCredentialRejected'],
    ['insufficient-balance', 402, 'replyProviderInsufficientBalance'],
    ['rate-limited', 429, 'replyProviderRateLimited'],
    ['server-busy', 503, 'replyProviderServerBusy'],
  ]
  for (const [code, status, key] of cases) {
    const reply = providerError(code, { status })
    const notice = describeReply(reply)
    assert.deepEqual(notice, { text: translate(key) }, `${code} ${status}`)
    assert.equal(notice?.action, undefined, `${code} ${status}`)
  }
})

test('缺少已知 code 时回退通用供应端点失败文案，不展示 error.message 原文', () => {
  const reply = createReply({
    status: 'error',
    error: { kind: 'provider', message: 'sk-secret raw detail' },
  })
  assert.deepEqual(describeReply(reply), { text: translate('replyProviderRequestFailed') })
  const unknown = providerError('protocol-error')
  if (unknown.error) {
    ;(unknown.error as { code?: string }).code = 'not-a-code'
  }
  assert.deepEqual(describeReply(unknown), { text: translate('replyProviderRequestFailed') })
})

test('供应端点 refusal 保留正文并给出单独的提示，内置 refusal 仍走原模板答复', () => {
  const providerReply = createReply({
    blocks: [{ type: 'text', text: '已到达正文' }],
    stopReason: 'refusal',
  })
  assert.deepEqual(describeReply(providerReply), { text: translate('replyProviderRefused') })
  assert.notEqual(translate('replyProviderRefused'), translate('replyRefused'))

  const legacyReply = createReply({
    provider: undefined,
    model: 'deepseek-flash',
    blocks: [{ type: 'text', text: '已到达正文' }],
    stopReason: 'refusal',
  })
  assert.deepEqual(describeReply(legacyReply), {
    text: translate('replyRefused'),
    presentation: 'response',
  })
})

test('英文界面使用英文供应端点提示与拒绝提示', () => {
  setLocale('en-US')
  assert.deepEqual(describeReply(providerError('credential-rejected', { status: 401 })), {
    text: translate('replyProviderCredentialRejected'),
  })
  assert.equal(translate('replyProviderCredentialRejected').includes('API Key'), true)
  assert.deepEqual(describeReply(createReply({ stopReason: 'refusal' })), {
    text: translate('replyProviderRefused'),
  })
})
