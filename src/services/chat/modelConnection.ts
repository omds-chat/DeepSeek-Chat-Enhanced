/**
 * 模型连接测试：DeepSeek 密钥用模型列表接口校验，已登记兼容端点经宿主现有文本生成能力发出极短请求。
 * 错误在这里统一收敛为可翻译的原因与修复提示；密钥只用于当次请求，不进入结果、日志或存储。
 */
import { ApiError, verifyApiKey } from '../api/client.js'
import { classifyApiError } from '../api/errors.js'
import {
  HostProviderError,
  type HostProviderErrorCode,
} from '../../components/dsc-plugin-engine/providerRun.js'
import type { TranslationKey } from '../../i18n/index.js'
import { selectChatProviderCandidates } from './providerSettings.js'
import type { MainChatProviderEngine } from './providerRuntime.js'

export type ModelConnectionFailure = {
  readonly ok: false
  readonly reason: TranslationKey
  readonly hint: TranslationKey
  readonly detail?: string
}

export type ModelConnectionResult = { readonly ok: true } | ModelConnectionFailure

const MAX_DETAIL_LENGTH = 240

/** 端点连通性测试的等待上限，避免网络挂起时按钮一直停在测试中。 */
export const MODEL_CONNECTION_TIMEOUT_MS = 20_000

/** 替换当次密钥、Bearer 头与常见 sk- 形态，避免服务端回显进入界面。 */
export const sanitizeConnectionDetail = (text: string, secret = ''): string => {
  let safe = text
  if (secret !== '') {
    safe = safe.split(secret).join('[redacted]')
  }
  safe = safe
    .replace(/Bearer\s+[^\s"']+/gi, 'Bearer [redacted]')
    .replace(/\bsk-[A-Za-z0-9_-]{4,}\b/g, '[redacted]')
    .trim()
  return safe.length <= MAX_DETAIL_LENGTH ? safe : safe.slice(0, MAX_DETAIL_LENGTH) + '...'
}

const detailOf = (error: unknown, secret = ''): string | undefined => {
  const message = error instanceof Error ? error.message : String(error)
  const safe = sanitizeConnectionDetail(message, secret)
  return safe === '' ? undefined : safe
}

const failure = (
  reason: TranslationKey,
  hint: TranslationKey,
  detail?: string
): ModelConnectionFailure => ({
  ok: false,
  reason,
  hint,
  ...(detail === undefined || detail === '' ? {} : { detail }),
})

/** DeepSeek 校验失败的可读分类：鉴权、余额、限流、服务端、网络与请求本身分别给出修复方向。 */
export const describeDeepSeekConnectionFailure = (
  error: unknown,
  secret = ''
): ModelConnectionFailure => {
  const condition = classifyApiError(error)
  const status = error instanceof ApiError ? error.status : undefined
  const detail = detailOf(error, secret)
  if (condition === 'unauthorized' || status === 403) {
    return failure('modelConnectionReasonInvalidKey', 'modelConnectionHintInvalidKey', detail)
  }
  if (condition === 'insufficientBalance') {
    return failure(
      'modelConnectionReasonInsufficientBalance',
      'modelConnectionHintInsufficientBalance',
      detail
    )
  }
  if (condition === 'rateLimited') {
    return failure('modelConnectionReasonRateLimited', 'modelConnectionHintRateLimited', detail)
  }
  if (condition === 'serverBusy') {
    return failure('modelConnectionReasonServer', 'modelConnectionHintServer', detail)
  }
  if (condition === 'network') {
    return failure('modelConnectionReasonNetwork', 'modelConnectionHintNetwork', detail)
  }
  if (status === 404) {
    return failure('modelConnectionReasonNotFound', 'modelConnectionHintNotFound', detail)
  }
  if (status === 400 || status === 413 || status === 422) {
    return failure('modelConnectionReasonBadRequest', 'modelConnectionHintBadRequest', detail)
  }
  if (error instanceof ApiError && error.kind === 'protocol') {
    return failure('modelConnectionReasonProtocol', 'modelConnectionHintProtocol', detail)
  }
  return failure('modelConnectionReasonUnknown', 'modelConnectionHintUnknown', detail)
}

const HOST_PROVIDER_FAILURES: Readonly<
  Record<HostProviderErrorCode, { reason: TranslationKey; hint: TranslationKey }>
> = {
  'source-unavailable': {
    reason: 'modelConnectionReasonSourceUnavailable',
    hint: 'modelConnectionHintSourceUnavailable',
  },
  'credential-missing': {
    reason: 'modelConnectionReasonCredentialMissing',
    hint: 'modelConnectionHintCredentialMissing',
  },
  'credential-stale': {
    reason: 'modelConnectionReasonCredentialStale',
    hint: 'modelConnectionHintCredentialStale',
  },
  'credential-rejected': {
    reason: 'modelConnectionReasonCredentialRejected',
    hint: 'modelConnectionHintCredentialRejected',
  },
  'capability-unimplemented': {
    reason: 'modelConnectionReasonCapabilityUnimplemented',
    hint: 'modelConnectionHintCapabilityUnimplemented',
  },
  'endpoint-unreachable': {
    reason: 'modelConnectionReasonNetwork',
    hint: 'modelConnectionHintEndpointUnreachable',
  },
  'protocol-error': {
    reason: 'modelConnectionReasonProtocol',
    hint: 'modelConnectionHintEndpointProtocol',
  },
}

/** 已登记端点执行失败：按宿主错误码映射，HTTP 状态与已脱敏的 detail 仅作辅助信息。 */
export const describeProviderConnectionFailure = (error: unknown): ModelConnectionFailure => {
  if (error instanceof HostProviderError) {
    const mapped = HOST_PROVIDER_FAILURES[error.code]
    const status = error.status === undefined ? '' : 'HTTP ' + error.status
    const detail = sanitizeConnectionDetail([status, error.detail].filter(Boolean).join(' · '))
    return failure(mapped.reason, mapped.hint, detail)
  }
  return failure(
    'modelConnectionReasonUnknown',
    'modelConnectionHintUnknown',
    detailOf(error)
  )
}

const timeoutFailure = (): ModelConnectionFailure =>
  failure('modelConnectionReasonTimeout', 'modelConnectionHintTimeout')

/** 校验并测试 DeepSeek API Key；可注入校验函数供离线用例使用。 */
export const testDeepSeekApiKey = async (
  apiKey: string,
  verify: (apiKey: string, signal?: AbortSignal) => Promise<void> = verifyApiKey,
  signal?: AbortSignal
): Promise<ModelConnectionResult> => {
  const key = apiKey.trim()
  if (key === '') {
    return failure('modelConnectionReasonApiKeyMissing', 'modelConnectionHintApiKeyMissing')
  }
  const effectiveSignal =
    signal ??
    (typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(MODEL_CONNECTION_TIMEOUT_MS)
      : undefined)
  try {
    await verify(key, effectiveSignal)
    return { ok: true }
  } catch (error) {
    if (effectiveSignal?.aborted) {
      return timeoutFailure()
    }
    return describeDeepSeekConnectionFailure(error, key)
  }
}

const CONNECTION_TEST_SYSTEM = 'You are a connectivity check. Reply with OK.'
const CONNECTION_TEST_USER = 'Reply with OK.'

/**
 * 用宿主现有 hostProviderText 向显式选中的候选端点发送极短文本生成请求，
 * 并消费到 end 才判定成功；不经过插件自己的限流，也不改宿主的主聊天路由。
 */
export const probeChatProviderConnection = async (
  engine: MainChatProviderEngine | null,
  sourceId: string,
  model: string,
  signal?: AbortSignal
): Promise<ModelConnectionResult> => {
  const id = sourceId.trim()
  const modelId = model.trim()
  if (id === '') {
    return failure('modelConnectionReasonEndpointMissing', 'modelConnectionHintEndpointMissing')
  }
  if (modelId === '') {
    return failure('modelConnectionReasonModelMissing', 'modelConnectionHintModelMissing')
  }
  if (engine === null) {
    return failure('modelConnectionReasonSourceUnavailable', 'modelConnectionHintSourceUnavailable')
  }
  const effectiveSignal =
    signal ??
    (typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(MODEL_CONNECTION_TIMEOUT_MS)
      : undefined)
  try {
    await engine.providersReady()
    const candidates = selectChatProviderCandidates(engine.sourceRegistry().sources)
    if (!candidates.some((source) => source.id === id)) {
      return failure('modelConnectionReasonSourceUnavailable', 'modelConnectionHintSourceUnavailable')
    }
    const result = await engine.hostProviderText(
      id,
      {
        model: modelId,
        system: CONNECTION_TEST_SYSTEM,
        messages: [{ role: 'user', content: CONNECTION_TEST_USER }],
        maxTokens: 16,
      },
      effectiveSignal === undefined ? undefined : { signal: effectiveSignal }
    )
    for await (const event of result.events) {
      if (event.type === 'end') {
        break
      }
    }
    if (effectiveSignal?.aborted) {
      return timeoutFailure()
    }
    return { ok: true }
  } catch (error) {
    if (effectiveSignal?.aborted) {
      return timeoutFailure()
    }
    return describeProviderConnectionFailure(error)
  }
}
