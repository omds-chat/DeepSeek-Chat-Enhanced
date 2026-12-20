/**
 * 离线用例：回复错误、服务端模板与拒绝回复到提示对象的转换。
 * 只构造内存回复对象；i18n 依赖设置状态，因此按 settings.test.ts 的方式
 * 安装可还原的 localStorage 与 navigator 桩，并通过真实 setLocale 切换语言。
 */
import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import type { TranslationMessage } from '../../i18n/index.js'
import type { Notice } from './describe.js'
import type { AssistantMessage, ReplyBlock, TextPart } from './types.js'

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

const restoreGlobal = (
  name: 'localStorage' | 'navigator',
  original: PropertyDescriptor | undefined
): void => {
  if (original) {
    Object.defineProperty(globalThis, name, original)
  } else {
    Reflect.deleteProperty(globalThis, name)
  }
}

installGlobals()
const { setLocale, useSettings } = await import('../settings.js')
const { isTranslationKey, translate } = await import('../../i18n/index.js')
const { describeReply } = await import('./describe.js')
const originalLocale = useSettings.getState().locale

beforeEach(() => {
  installGlobals()
  setLocale('zh-CN')
})

afterEach(() => {
  setLocale(originalLocale)
  restoreGlobal('localStorage', originalLocalStorage)
  restoreGlobal('navigator', originalNavigator)
})

type ReplyError = NonNullable<AssistantMessage['error']>

const createReply = (overrides: Partial<AssistantMessage> = {}): AssistantMessage => ({
  id: 'reply-1',
  role: 'assistant',
  createdAt: 1000,
  model: 'deepseek-flash',
  prefix: true,
  status: 'done',
  blocks: [],
  ...overrides,
})

const replyWithError = (error: ReplyError, blocks: ReplyBlock[] = []): AssistantMessage =>
  createReply({ status: 'error', error, blocks })

const text = (value: string, isTemplate?: boolean): TextPart => ({
  type: 'text',
  text: value,
  ...(isTemplate === undefined ? {} : { isTemplate }),
})

test('upload 错误有 message 时展示原文，无 message 时回退上传失败提示', () => {
  assert.deepEqual(
    describeReply(replyWithError({ kind: 'upload', message: '附件重新上传被拒绝' })),
    { text: '附件重新上传被拒绝' }
  )
  assert.deepEqual(describeReply(replyWithError({ kind: 'upload', message: '' })), {
    text: '上传失败',
  })
})

test('network 错误统一展示网络异常提示，不展示错误原文', () => {
  assert.deepEqual(
    describeReply(replyWithError({ kind: 'network', message: 'fetch failed' })),
    { text: '网络异常，请检查你的网络状况' }
  )
})

test('鉴权、余额、限流与繁忙状态使用各自文案和操作', () => {
  const cases: ReadonlyArray<{ status: number; expected: Notice }> = [
    {
      status: 401,
      expected: { text: 'API Key 无效或已被删除，请更换后重试', action: 'apiKey' },
    },
    {
      status: 402,
      expected: { text: '账户余额不足，请充值后重试', action: 'topUp' },
    },
    { status: 429, expected: { text: '请求过于频繁，请稍后再试' } },
    { status: 500, expected: { text: '服务器繁忙，请稍后再试' } },
  ]
  for (const { status, expected } of cases) {
    const reply = replyWithError({ kind: 'http', status, message: '服务端原始错误' })
    assert.deepEqual(describeReply(reply), expected, `HTTP ${status}`)
  }
})

test('其它状态有 message 时回退原文，无 message 时返回 null', () => {
  assert.deepEqual(
    describeReply(replyWithError({ kind: 'http', status: 400, message: '请求参数错误' })),
    { text: '请求参数错误' }
  )
  assert.equal(describeReply(replyWithError({ kind: 'http', status: 400, message: '' })), null)
})

test('localMessage 的可识别 key 按当前语言翻译并传入参数', () => {
  const params = { count: 3 }
  const localMessage: TranslationMessage = { key: 'uploadMaxFiles', params }
  const reply = replyWithError({
    kind: 'http',
    status: 400,
    message: '服务端保存的原始错误',
    localMessage,
  })
  assert.equal(isTranslationKey(localMessage.key), true)

  const zhText = translate(localMessage.key, params)
  assert.equal(zhText, '上传文件最多支持 3 个')
  assert.deepEqual(describeReply(reply), { text: zhText })

  setLocale('en-US')
  const enText = translate(localMessage.key, params)
  assert.equal(enText, 'You can upload up to 3 files')
  assert.deepEqual(describeReply(reply), { text: enText })
})

test('localMessage 的 key 不可识别时回退 error.message 原文', () => {
  const localMessage = {
    key: 'previousVersionRemovedKey',
    params: { count: 9 },
  } as unknown as TranslationMessage
  assert.equal(isTranslationKey(localMessage.key), false)

  const reply = replyWithError({
    kind: 'http',
    status: 400,
    message: '旧版本保存的原始错误',
    localMessage,
  })
  assert.deepEqual(describeReply(reply), { text: '旧版本保存的原始错误' })
})

test('error 状态无结构化 error 时拼接模板文案，普通正文不当作模板', () => {
  const archivedError = createReply({
    status: 'error',
    blocks: [
      text('归档错误：', true),
      text('普通正文不展示'),
      text('请重新生成', true),
      text('显式非模板正文也不展示', false),
    ],
  })
  assert.deepEqual(describeReply(archivedError), { text: '归档错误：请重新生成' })

  const plainTextOnly = createReply({
    status: 'error',
    blocks: [text('仅有普通正文'), text('显式非模板正文', false)],
  })
  assert.equal(describeReply(plainTextOnly), null)
})

test('refusal 有模板时优先展示模板并标记为回答样式', () => {
  const reply = createReply({
    stopReason: 'refusal',
    blocks: [text('模板拒绝说明', true), text('普通正文')],
  })
  assert.deepEqual(describeReply(reply), {
    text: '模板拒绝说明',
    presentation: 'response',
  })
})

test('refusal 无模板时使用拒绝文案并标记为回答样式', () => {
  const reply = createReply({
    stopReason: 'refusal',
    blocks: [text('普通正文不作为拒绝模板')],
  })
  assert.deepEqual(describeReply(reply), {
    text: '你好，这个问题我暂时无法回答，让我们换个话题再聊聊吧。',
    presentation: 'response',
  })
})

test('普通完成回复含模板时按回答样式展示模板文案', () => {
  const reply = createReply({
    stopReason: 'end_turn',
    blocks: [text('服务端提示模板', true), text('普通正文')],
  })
  assert.deepEqual(describeReply(reply), {
    text: '服务端提示模板',
    presentation: 'response',
  })
})

test('普通正文、思考与工具块不产生提示', () => {
  const reply = createReply({
    stopReason: 'end_turn',
    blocks: [
      text('普通回答正文'),
      text('显式非模板正文', false),
      { type: 'thinking', thinking: '推理过程', signature: 'sig' },
      {
        type: 'server_tool_use',
        id: 'tool-1',
        name: 'deepseek_read_url',
        input: { action: 'read_link', url: 'https://example.com' },
        caller: { type: 'direct' },
        kind: 'read_link',
      },
    ],
  })
  assert.equal(describeReply(reply), null)
})
