import type { CoreSourceDescriptor } from '../../components/dsc-core/source-catalog.js'
import type {
  CoreSourceMessage,
  CoreSourceStreamEvent,
  CoreSourceStopReason,
  CoreSourceTextBlock,
  CoreTextGeneratePayload,
} from '../../components/dsc-core/sources.js'
import type { HostProviderErrorCode } from '../../components/dsc-plugin-engine/providerRun.js'
import type { CreateMessageRequest, MessageParam } from '../api/types.js'
import type { AssistantMessage, ReplyBlock, ReplyStatus } from './types.js'

/**
 * 宿主侧主聊天供应端点适配：只做协议无关的装卸与归并，不访问 store、网络或引擎实例。
 * 本模块只支持 openai-chat 端点，不携带 DeepSeek 专属的 tools、safety_check、thinking、search 与 title 请求字段。
 */

/** 主聊天供应端点 MVP 的支持矩阵；false 的项必须显式拒绝或禁用，不能降级当作文本处理 */
export const MAIN_CHAT_PROVIDER_CAPABILITIES = {
  text: true,
  thinkingDelta: true,
  titleEvent: true,
  localTitle: true,
  attachments: false,
  search: false,
  tools: false,
  thinkingControl: false,
  thinkingSignature: false,
  citations: false,
  usage: false,
  /** 原生 assistant prefix 续写不支持；alternativeContinuation 是用户触发的上下文重发流程 */
  continuation: false,
  alternativeContinuation: true,
} as const

export type MainChatProviderCapability = keyof typeof MAIN_CHAT_PROVIDER_CAPABILITIES

export type UnsupportedMainChatProviderCapability = {
  [Capability in MainChatProviderCapability]: (typeof MAIN_CHAT_PROVIDER_CAPABILITIES)[Capability] extends true
    ? never
    : Capability
}[MainChatProviderCapability]

export const UNSUPPORTED_MAIN_CHAT_PROVIDER_CAPABILITIES = [
  'attachments',
  'search',
  'tools',
  'thinkingControl',
  'thinkingSignature',
  'citations',
  'usage',
  'continuation',
] as const satisfies readonly UnsupportedMainChatProviderCapability[]

export type MainChatProviderCapabilityCheck = {
  readonly supported: boolean
  readonly unsupported: readonly UnsupportedMainChatProviderCapability[]
}

/** 按需求清单查询 MVP 能力；unsupported 是明确不支持的需要项，调用方据此拒绝请求或禁用入口 */
export const checkMainChatProviderCapabilities = (
  requested: readonly MainChatProviderCapability[]
): MainChatProviderCapabilityCheck => {
  const unsupported = requested.filter(
    (capability): capability is UnsupportedMainChatProviderCapability =>
      !MAIN_CHAT_PROVIDER_CAPABILITIES[capability]
  )
  return { supported: unsupported.length === 0, unsupported }
}

/** 只需要端点描述里的格式与能力清单 */
export type ProviderChatSourceLike = Pick<CoreSourceDescriptor, 'format' | 'capabilities'>

export type MainChatProviderSourceProblem =
  | 'missing-source'
  | 'unsupported-format'
  | 'missing-capability'

export type MainChatProviderSourceCheck =
  | { readonly supported: true }
  | { readonly supported: false; readonly reason: MainChatProviderSourceProblem }

/** 主聊天只接受声明了 text.generate 的 openai-chat 端点，anthropic-messages 不进入首版 */
export const checkMainChatProviderSource = (
  source: ProviderChatSourceLike | null | undefined
): MainChatProviderSourceCheck => {
  if (!source) {
    return { supported: false, reason: 'missing-source' }
  }
  if (source.format !== 'openai-chat') {
    return { supported: false, reason: 'unsupported-format' }
  }
  if (!source.capabilities.includes('text.generate')) {
    return { supported: false, reason: 'missing-capability' }
  }
  return { supported: true }
}

export const isMainChatProvider = (source: ProviderChatSourceLike | null | undefined): boolean =>
  checkMainChatProviderSource(source).supported

export type ProviderChatAdapterErrorCode =
  | MainChatProviderSourceProblem
  | 'missing-model'
  | 'invalid-parameter'
  | 'unsupported-attachment'
  | 'invalid-stream-event'
  | 'unknown-stream-event'
  | 'stream-event-after-end'

export class ProviderChatAdapterError extends Error {
  constructor(
    readonly code: ProviderChatAdapterErrorCode,
    detail: string
  ) {
    super('provider chat adapter: ' + code + ': ' + detail)
    this.name = 'ProviderChatAdapterError'
  }
}

/**
 * 把旧主聊天请求里的消息投影成 Core 消息：
 * latest_reminder 原样保留；user 的图片与文档块没有通用形态，抛出 unsupported-attachment 而不是丢弃；
 * assistant 只保留 text 块，思考、服务端工具及其结果不回放到非 DeepSeek 端点。
 */
const toCoreSourceMessage = (message: MessageParam): CoreSourceMessage | null => {
  if (message.role === 'latest_reminder') {
    return { role: 'latest_reminder', content: message.content }
  }
  if (message.role === 'assistant') {
    let text = ''
    for (const block of message.content) {
      if (block.type === 'text') {
        text += block.text
      }
    }
    if (text === '') {
      return null
    }
    return { role: 'assistant', content: [{ type: 'text', text }] }
  }
  if (typeof message.content === 'string') {
    return { role: 'user', content: message.content }
  }
  const content: CoreSourceTextBlock[] = []
  for (const block of message.content) {
    if (block.type !== 'text') {
      throw new ProviderChatAdapterError(
        'unsupported-attachment',
        'main chat provider does not support ' + block.type + ' attachments'
      )
    }
    content.push({ type: 'text', text: block.text })
  }
  return { role: 'user', content }
}

export const toCoreSourceMessages = (messages: readonly MessageParam[]): CoreSourceMessage[] => {
  const mapped: CoreSourceMessage[] = []
  for (const message of messages) {
    const projected = toCoreSourceMessage(message)
    if (projected !== null) {
      mapped.push(projected)
    }
  }
  return mapped
}

export type ProviderChatPayloadInput = {
  readonly source: ProviderChatSourceLike
  /** 宿主侧创建并经过 patchRequestForSend 的请求；只读取与供应端点共享的字段 */
  readonly request: CreateMessageRequest
  /** 调用方为用户选择的模型 id，不能用旧 CreateMessageRequest 的枚举兜底 */
  readonly model: string
}

const requireFiniteParameter = (name: string, value: number | undefined): void => {
  if (value !== undefined && !Number.isFinite(value)) {
    throw new ProviderChatAdapterError('invalid-parameter', name + ' must be a finite number')
  }
}

/**
 * 组装 text.generate 载荷：system、temperature、top_p、max_tokens、messages 与 stop_sequences 映射为 Core 字段。
 * 参数缺省时不写入；thinking、search、title、tools 与 safety_check 不进入载荷，模型必须由调用方给出非空值。
 */
export const toProviderChatPayload = (input: ProviderChatPayloadInput): CoreTextGeneratePayload => {
  const source: ProviderChatSourceLike | null | undefined = input.source
  const support = checkMainChatProviderSource(source)
  if (!support.supported) {
    const detail =
      support.reason === 'missing-source'
        ? 'a source descriptor is required'
        : support.reason === 'unsupported-format'
          ? 'main chat only supports openai-chat sources, received ' + String(source?.format)
          : 'the source does not declare text.generate'
    throw new ProviderChatAdapterError(support.reason, detail)
  }
  const model = typeof input.model === 'string' ? input.model.trim() : ''
  if (model === '') {
    throw new ProviderChatAdapterError('missing-model', 'a non-empty model id is required')
  }
  const { request } = input
  requireFiniteParameter('temperature', request.temperature)
  requireFiniteParameter('top_p', request.top_p)
  requireFiniteParameter('max_tokens', request.max_tokens)
  return {
    model,
    system: request.system,
    messages: toCoreSourceMessages(request.messages),
    ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
    ...(request.top_p === undefined ? {} : { topP: request.top_p }),
    ...(request.max_tokens === undefined ? {} : { maxTokens: request.max_tokens }),
    ...(request.stop_sequences === undefined ? {} : { stop: [...request.stop_sequences] }),
  }
}

/** 规范化后的供应端点流事件；只表达 MVP 能无损承载的增量、标题与结束 */
export type ProviderChatStreamEvent =
  | { readonly type: 'text_delta'; readonly text: string }
  | { readonly type: 'thinking_delta'; readonly thinking: string }
  | { readonly type: 'title'; readonly title: string }
  | { readonly type: 'end'; readonly stopReason: CoreSourceStopReason | null }

const isCoreSourceStopReason = (value: unknown): value is CoreSourceStopReason =>
  value === 'end_turn' || value === 'max_tokens' || value === 'tool_use' || value === 'refusal'

/**
 * 把 Core 的扁平事件流收敛为验证过的归并输入：空增量跳过，标题去空白且空标题跳过，end 之后不再接受任何事件。
 * 自然迭代结束而没有 end 时不伪造结束事件，也不补造 message_start、usage 或 content_block 之外的协议事件。
 */
export async function* normalizeProviderChatStream(
  events: AsyncIterable<CoreSourceStreamEvent>
): AsyncGenerator<ProviderChatStreamEvent> {
  let ended = false
  for await (const raw of events) {
    if (typeof raw !== 'object' || raw === null) {
      throw new ProviderChatAdapterError(
        'invalid-stream-event',
        'provider stream yielded a non-object event'
      )
    }
    const type = (raw as { readonly type?: unknown }).type
    if (type !== 'text' && type !== 'thinking' && type !== 'title' && type !== 'end') {
      throw new ProviderChatAdapterError(
        'unknown-stream-event',
        'unknown provider stream event: ' + String(type)
      )
    }
    if (ended) {
      throw new ProviderChatAdapterError(
        'stream-event-after-end',
        'received ' + type + ' after end'
      )
    }
    if (type === 'text' || type === 'thinking') {
      const text = (raw as { readonly text?: unknown }).text
      if (typeof text !== 'string') {
        throw new ProviderChatAdapterError(
          'invalid-stream-event',
          type + ' event needs a string text'
        )
      }
      if (text === '') {
        continue
      }
      if (type === 'text') {
        yield { type: 'text_delta', text }
      } else {
        yield { type: 'thinking_delta', thinking: text }
      }
      continue
    }
    if (type === 'title') {
      const title = (raw as { readonly title?: unknown }).title
      if (typeof title !== 'string') {
        throw new ProviderChatAdapterError(
          'invalid-stream-event',
          'title event needs a string title'
        )
      }
      const trimmed = title.trim()
      if (trimmed !== '') {
        yield { type: 'title', title: trimmed }
      }
      continue
    }
    const stopReason = (raw as { readonly stopReason?: unknown }).stopReason
    if (stopReason !== null && !isCoreSourceStopReason(stopReason)) {
      throw new ProviderChatAdapterError(
        'invalid-stream-event',
        'end event has an invalid stopReason'
      )
    }
    ended = true
    yield { type: 'end', stopReason }
  }
}

/** 每条供应端点流各建一份；记录当前打开的块、结束状态与第一条标题 */
export type ProviderChatStreamState = {
  openBlockType: 'text' | 'thinking' | null
  openBlockIndex: number | null
  ended: boolean
  stopReason?: CoreSourceStopReason | null
  title: string | null
}

export const createProviderChatStreamState = (): ProviderChatStreamState => ({
  openBlockType: null,
  openBlockIndex: null,
  ended: false,
  title: null,
})

const streamingReply = (reply: AssistantMessage): AssistantMessage =>
  reply.status === 'streaming' ? reply : { ...reply, status: 'streaming' }

const closeOpenProviderBlock = (
  reply: AssistantMessage,
  now: number,
  state: ProviderChatStreamState
): AssistantMessage => {
  const index = state.openBlockIndex
  const type = state.openBlockType
  state.openBlockIndex = null
  state.openBlockType = null
  if (index === null || type !== 'thinking') {
    return reply
  }
  const block = reply.blocks[index]
  if (block?.type !== 'thinking' || block.endedAt !== undefined) {
    return reply
  }
  const blocks = [...reply.blocks]
  blocks[index] = { ...block, endedAt: now }
  return { ...reply, blocks }
}

/**
 * 把规范化事件并入回复：连续的 text 或 thinking 增量追加到当前块，切换类型时先关旧块再开新块。
 * 与 reply.ts 的 applyEvent 不同，这里不为思考块写 signature，不为文本块写 citations，不写 usage 或 stopDetails；
 * end 只在 stopReason 非 null 时写入，stopReason 为 null 时保持未设置，不推断为 end_turn。
 */
export const applyProviderChatEvent = (
  reply: AssistantMessage,
  event: ProviderChatStreamEvent,
  now: number,
  state: ProviderChatStreamState
): AssistantMessage => {
  if (state.ended) {
    throw new ProviderChatAdapterError(
      'stream-event-after-end',
      'received ' + event.type + ' after end'
    )
  }
  if (event.type === 'end') {
    const closed = closeOpenProviderBlock(reply, now, state)
    state.ended = true
    state.stopReason = event.stopReason
    const next = streamingReply(closed)
    return event.stopReason === null ? next : { ...next, stopReason: event.stopReason }
  }
  if (event.type === 'title') {
    const title = event.title.trim()
    if (title !== '' && state.title === null) {
      state.title = title
    }
    return streamingReply(reply)
  }
  const kind = event.type === 'text_delta' ? 'text' : 'thinking'
  const delta = event.type === 'text_delta' ? event.text : event.thinking
  if (state.openBlockType === kind && state.openBlockIndex !== null) {
    const index = state.openBlockIndex
    const block = reply.blocks[index]
    if (block?.type === 'text' && kind === 'text') {
      const blocks = [...reply.blocks]
      blocks[index] = { ...block, text: block.text + delta }
      return streamingReply({ ...reply, blocks })
    }
    if (block?.type === 'thinking' && kind === 'thinking') {
      const blocks = [...reply.blocks]
      blocks[index] = { ...block, thinking: block.thinking + delta }
      return streamingReply({ ...reply, blocks })
    }
  }
  const closed = closeOpenProviderBlock(reply, now, state)
  const blocks = [...closed.blocks]
  const index = blocks.length
  if (kind === 'text') {
    blocks.push({ type: 'text', text: delta })
  } else {
    blocks.push({ type: 'thinking', thinking: delta, startedAt: now })
  }
  state.openBlockType = kind
  state.openBlockIndex = index
  return streamingReply({ ...closed, blocks })
}

/**
 * 供应端点回复收尾：关闭未完成的思考块，固定 prefix 为 false 以禁用续写。
 * 不套用 settleReply 的 refusal 清空正文规则，openai-chat 的 content_filter 已到达的文本仍然保留。
 */
export const settleProviderChatReply = (
  reply: AssistantMessage,
  status: Extract<ReplyStatus, 'done' | 'stopped' | 'error'>,
  now: number,
  error?: AssistantMessage['error']
): AssistantMessage => {
  const blocks = reply.blocks.map(
    (block): ReplyBlock =>
      block.type === 'thinking' && block.startedAt !== undefined && block.endedAt === undefined
        ? { ...block, endedAt: now }
        : block
  )
  const next: AssistantMessage = { ...reply, prefix: false, status, blocks }
  if (error === undefined) {
    delete next.error
  } else {
    next.error = error
  }
  return next
}

export const PROVIDER_CHAT_LOCAL_TITLE_MAX_LENGTH = 60

/** 供应端点没有原生 prefix：继续生成只把已到达的正文作为上下文重问，不伪造签名或 prefix */
export const PROVIDER_CHAT_CONTINUATION_PROMPT =
  'Continue the previous assistant response from where it stopped. Do not repeat text that was already written.'

/** 供应端点回复的已到达正文，按块顺序拼接；思考不回传给非 DeepSeek 端点 */
export const providerChatReplyText = (reply: AssistantMessage): string =>
  reply.blocks.map((block) => (block.type === 'text' ? block.text : '')).join('')

/**
 * 用户可触发的供应端点继续生成：只对停止、出错或达到输出上限且已有正文的回复提供。
 * 内容策略拒绝与工具调用不续写，空回复或只有思考时请重新生成；prefix 始终为 false。
 */
export const canContinueProviderReply = (reply: AssistantMessage): boolean => {
  if (reply.provider === undefined) {
    return false
  }
  if (reply.stopReason === 'refusal' || reply.stopReason === 'tool_use') {
    return false
  }
  const interrupted =
    reply.status === 'stopped' ||
    reply.status === 'error' ||
    (reply.status === 'done' && reply.stopReason === 'max_tokens')
  return interrupted && providerChatReplyText(reply).trim() !== ''
}

/** 继续生成时在历史末尾追加已到达正文与继续指令；只在本轮请求内使用，不写回会话历史 */
export const appendProviderContinuationMessages = (
  messages: readonly MessageParam[],
  previous: AssistantMessage
): MessageParam[] => {
  const text = providerChatReplyText(previous)
  if (text.trim() === '') {
    return [...messages]
  }
  return [
    ...messages,
    { role: 'assistant', content: [{ type: 'text', text }] },
    { role: 'user', content: PROVIDER_CHAT_CONTINUATION_PROMPT },
  ]
}

/** 端点没有给出标题时的本地兜底：取提问第一条非空行，合并空白并截断 */
export const toProviderChatLocalTitle = (question: string): string | null => {
  const line = question
    .split(/\r?\n/)
    .map((part) => part.trim())
    .find((part) => part !== '')
  if (line === undefined) {
    return null
  }
  const compact = line.replace(/\s+/g, ' ')
  return compact.length <= PROVIDER_CHAT_LOCAL_TITLE_MAX_LENGTH
    ? compact
    : compact.slice(0, PROVIDER_CHAT_LOCAL_TITLE_MAX_LENGTH).trimEnd()
}

const HOST_PROVIDER_FAILURE_CODES = [
  'source-unavailable',
  'credential-missing',
  'credential-stale',
  'credential-rejected',
  'capability-unimplemented',
  'endpoint-unreachable',
  'protocol-error',
] as const satisfies readonly HostProviderErrorCode[]

type HostProviderFailureCode = (typeof HOST_PROVIDER_FAILURE_CODES)[number]

export type ProviderChatErrorKind =
  | HostProviderFailureCode
  | 'insufficient-balance'
  | 'rate-limited'
  | 'server-busy'
  | 'aborted'
  | 'unknown'

/** 供应端点错误归类；只给提示种类、是否可重试与是否需要校正端点凭证，不携带可能含原文的 detail */
export type ProviderChatErrorClassification = {
  readonly kind: ProviderChatErrorKind
  readonly status?: number
  readonly retryable: boolean
  readonly needsCredential: boolean
}

const classification = (
  kind: ProviderChatErrorKind,
  status: number | undefined,
  retryable: boolean,
  needsCredential: boolean
): ProviderChatErrorClassification => ({
  kind,
  ...(status === undefined ? {} : { status }),
  retryable,
  needsCredential,
})

const isAbortError = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  (error as { readonly name?: unknown }).name === 'AbortError'

/**
 * 把 HostProviderError 的 code/status 收敛为主聊天提示种类。
 * 402 指向供应端点余额而不是宿主 DeepSeek 充值，凭证问题指向该端点的插件设置而不是宿主 API Key。
 */
export const classifyProviderChatError = (error: unknown): ProviderChatErrorClassification => {
  if (typeof error !== 'object' || error === null) {
    return classification('unknown', undefined, false, false)
  }
  const code = (error as { readonly code?: unknown }).code
  if (
    typeof code !== 'string' ||
    !(HOST_PROVIDER_FAILURE_CODES as readonly string[]).includes(code)
  ) {
    if (isAbortError(error)) {
      return classification('aborted', undefined, false, false)
    }
    return classification('unknown', undefined, false, false)
  }
  const rawStatus = (error as { readonly status?: unknown }).status
  const status = typeof rawStatus === 'number' && Number.isFinite(rawStatus) ? rawStatus : undefined
  switch (code as HostProviderFailureCode) {
    case 'credential-missing':
    case 'credential-stale':
    case 'credential-rejected':
      return classification(code as HostProviderFailureCode, status, false, true)
    case 'endpoint-unreachable':
      return classification('endpoint-unreachable', status, true, false)
    case 'protocol-error':
      if (status === 402) {
        return classification('insufficient-balance', status, false, false)
      }
      if (status === 429) {
        return classification('rate-limited', status, true, false)
      }
      if (status !== undefined && status >= 500) {
        return classification('server-busy', status, true, false)
      }
      return classification('protocol-error', status, false, false)
    default:
      return classification(code as HostProviderFailureCode, status, false, false)
  }
}
