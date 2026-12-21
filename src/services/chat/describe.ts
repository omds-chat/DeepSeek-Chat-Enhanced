import { isTranslationKey, translate, type TranslationKey } from '../../i18n/index.js'
import { classifyStatus } from '../api/errors.js'
import type { AssistantMessage, ProviderReplyErrorCode } from './types.js'

export type Notice = {
  text: string
  /** 模板答复使用正文样式；其余统一为红色错误提示。 */
  presentation?: 'response'
  /** 需要用户处理的问题附带的操作 */
  action?: 'apiKey' | 'topUp'
}

const getTemplateText = (reply: AssistantMessage) =>
  reply.blocks
    .map((block) => (block.type === 'text' && block.isTemplate ? block.text : ''))
    .join('')

/** 供应端点错误只按归类选择固定文案；不把可能含上游原文或凭证的 message 展示出去。 */
const PROVIDER_NOTICE_KEYS: Record<ProviderReplyErrorCode, TranslationKey> = {
  'source-unavailable': 'replyProviderUnavailable',
  'credential-missing': 'replyProviderCredentialMissing',
  'credential-stale': 'replyProviderCredentialStale',
  'credential-rejected': 'replyProviderCredentialRejected',
  'capability-unimplemented': 'replyProviderCapabilityUnimplemented',
  'endpoint-unreachable': 'replyProviderUnreachable',
  'protocol-error': 'replyProviderProtocolError',
  'insufficient-balance': 'replyProviderInsufficientBalance',
  'rate-limited': 'replyProviderRateLimited',
  'server-busy': 'replyProviderServerBusy',
  aborted: 'replyProviderRequestFailed',
  unknown: 'replyProviderRequestFailed',
  'attachment-unsupported': 'replyProviderAttachmentUnsupported',
  'search-unsupported': 'replyProviderSearchUnsupported',
}

const providerNoticeText = (code: unknown): string | null => {
  if (typeof code !== 'string' || !Object.hasOwn(PROVIDER_NOTICE_KEYS, code)) {
    return null
  }
  return translate(PROVIDER_NOTICE_KEYS[code as ProviderReplyErrorCode])
}

/** 回复出错或未正常结束时展示的提示 */
export const describeReply = (reply: AssistantMessage): Notice | null => {
  if (reply.status === 'error' && reply.error) {
    const { kind, status, localMessage, code } = reply.error
    // 导入的历史可能来自不同版本；不识别的文案沿用保存时的原文。
    const message =
      localMessage && isTranslationKey(localMessage.key)
        ? translate(localMessage.key, localMessage.params)
        : reply.error.message
    // 历史补传错误刷新后仍需说明原因，恢复沿用附件卡片或重新生成。
    if (kind === 'upload') {
      return { text: message || translate('uploadFileStatusFailed') }
    }
    if (kind === 'provider') {
      const mapped = providerNoticeText(code)
      if (mapped !== null) {
        return { text: mapped }
      }
      if (localMessage && isTranslationKey(localMessage.key)) {
        return { text: translate(localMessage.key, localMessage.params) }
      }
      return { text: translate('replyProviderRequestFailed') }
    }
    if (kind === 'network') {
      return { text: translate('commonNetworkErrorToast') }
    }
    switch (classifyStatus(status)) {
      case 'unauthorized':
        return { text: translate('replyInvalidApiKey'), action: 'apiKey' }
      case 'insufficientBalance':
        return { text: translate('replyInsufficientBalance'), action: 'topUp' }
      case 'rateLimited':
        return { text: translate('replyRateLimited') }
      case 'serverBusy':
        return { text: translate('completionServerBusyToast') }
      default:
        return message ? { text: message } : null
    }
  }
  const template = getTemplateText(reply)
  // 归档不带结构化错误，错误文案保存在模板中，仍按错误提示展示。
  if (reply.status === 'error' && template) {
    return { text: template }
  }
  if (reply.stopReason === 'refusal') {
    // 供应端点没有模板答复，已到达的正文保留展示，只提示是端点按内容策略结束。
    if (reply.provider !== undefined) {
      return { text: translate('replyProviderRefused') }
    }
    // 导入的拒绝回复优先展示归档中的模板，普通正文仍不可展示。
    return { text: template || translate('replyRefused'), presentation: 'response' }
  }
  if (template) {
    return { text: template, presentation: 'response' }
  }
  return null
}
