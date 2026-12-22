import {
  IMPLEMENTED_SOURCE_CAPABILITIES,
  type CoreSourceDescriptor,
  type SourceCapabilityId,
} from '../dsc-core/source-catalog.js'
import type {
  CoreModelsListPayload,
  CorePendingSourcePayload,
  CoreSourceModel,
  CoreSourceRunRequest,
  CoreSourceRunResult,
  CoreSourceStreamEvent,
  CoreTextGeneratePayload,
} from '../dsc-core/sources.js'
import type { ReadCredentialResult } from './credentials.js'

/**
 * 按当前选中的供应端点执行一次能力调用。
 * 链路固定四段: 从注册表选出端点 -> 按端点 id 与基址读凭证 -> 带描述与载荷调 core 的 source:run -> 回传结果。
 * 本模块只依赖纯数据模块与类型: 凭证读取、执行入口都由调用方注入,
 * 因此内存夹具可以不给 core 门面建凭证, 也不触碰 store 与网络层。
 * 插件拿到的是回流事件或模型清单, 拿不到端点描述里的凭证与请求对象。
 * 宿主经 PluginEngine.hostProviderText 走同一执行段, 但不做插件归属校验。
 */

/**
 * 执行失败的错误码。
 * 四类必需区分: 凭证(缺失、被拒)、能力(无人提供或本版未接通)、端点不可达、协议错误;
 * credential-stale 单列, 因为它要求用户重新填写而不是重试。
 */
export type ProviderRunErrorCode =
  /** 没有该「端点 id + 基址」的凭证记录 */
  | 'credential-missing'
  /** 同一端点 id 存在别的基址的记录: 端点换过主机, 旧 Key 不能复用 */
  | 'credential-stale'
  /** 端点拒绝了凭证: 401 或 403 */
  | 'credential-rejected'
  /** 没有端点提供这项能力, 选中的端点未声明这项能力, sourceId 不在注册表里, 或显式 sourceId 不属于调用方当前生效拥有的端点 */
  | 'capability-unavailable'
  /** 端点声明了这项能力, 本版尚未接通执行 */
  | 'capability-unimplemented'
  /** 请求没有拿到响应: 网络层失败, 或端点基址不可用 */
  | 'endpoint-unreachable'
  /** 拿到响应但不符合协议: 非 2xx、非流式响应、JSON 不合法、流提前结束 */
  | 'protocol-error'

/** 全部错误码; 文档与夹具按这张表核对, 新增码要同时补文档 */
export const PROVIDER_RUN_ERROR_CODES: readonly ProviderRunErrorCode[] = [
  'credential-missing',
  'credential-stale',
  'credential-rejected',
  'capability-unavailable',
  'capability-unimplemented',
  'endpoint-unreachable',
  'protocol-error',
]

/** 按端点执行失败; 原错误只进 detail, 不回传给插件 */
export class PluginProviderRunError extends Error {
  readonly code: ProviderRunErrorCode
  readonly capability: SourceCapabilityId
  /** 选中的端点 id; 还没有选出端点时为 null */
  readonly sourceId: string | null
  readonly detail: string
  /** 上游协议客户端给出的 HTTP 状态码; 没有时缺省 */
  readonly status?: number

  constructor(
    code: ProviderRunErrorCode,
    capability: SourceCapabilityId,
    detail: string,
    sourceId: string | null,
    status?: number
  ) {
    super('dsc-plugin-engine: provider run rejected (' + code + '): ' + detail)
    this.name = 'PluginProviderRunError'
    this.code = code
    this.capability = capability
    this.sourceId = sourceId
    this.detail = detail
    if (status !== undefined) {
      this.status = status
    }
  }
}

/**
 * 宿主侧文本生成的错误码。
 * source-unavailable 同时覆盖「不在当前生效注册表」与「生效端点未声明 text.generate」;
 * 宿主入口只做 text.generate, 不走插件的归属校验与限流。
 */
export type HostProviderErrorCode =
  | 'source-unavailable'
  | 'credential-missing'
  | 'credential-stale'
  | 'credential-rejected'
  | 'capability-unimplemented'
  | 'endpoint-unreachable'
  | 'protocol-error'

/** 宿主侧全部错误码; 文档与夹具按这张表核对, 新增码要同时补文档 */
export const HOST_PROVIDER_ERROR_CODES: readonly HostProviderErrorCode[] = [
  'source-unavailable',
  'credential-missing',
  'credential-stale',
  'credential-rejected',
  'capability-unimplemented',
  'endpoint-unreachable',
  'protocol-error',
]

/** 宿主按端点执行失败; status 保留上游 ApiError.status 供宿主分类提示 */
export class HostProviderError extends Error {
  readonly code: HostProviderErrorCode
  /** 宿主显式请求的端点 id */
  readonly sourceId: string
  readonly detail: string
  readonly status?: number

  constructor(code: HostProviderErrorCode, sourceId: string, detail: string, status?: number) {
    super('dsc-plugin-engine: host provider rejected (' + code + '): ' + detail)
    this.name = 'HostProviderError'
    this.code = code
    this.sourceId = sourceId
    this.detail = detail
    if (status !== undefined) {
      this.status = status
    }
  }
}

/** 流式结果; 事件惰性产出, 网络与解析失败在迭代时抛出 */
export type ProviderStreamResult = {
  readonly kind: 'stream'
  readonly events: AsyncIterable<CoreSourceStreamEvent>
}

/** 一次执行的选项: 取消信号与可选的执行端点选择 */
export type ProviderRunOptions = {
  readonly signal?: AbortSignal
  /** 调用方当前生效拥有的端点 id; 缺省时取该能力在注册表里的第一个端点 */
  readonly sourceId?: string
}

/** 一次性结果; 只含模型 id */
export type ProviderModelsResult = {
  readonly kind: 'models'
  readonly models: readonly CoreSourceModel[]
}

/** 一次按端点执行的结果; 本版只有这两种形态 */
export type ProviderRunResult = ProviderStreamResult | ProviderModelsResult

/** 宿主侧文本生成的结果: 当前生效的端点描述与惰性事件流 */
export type HostProviderTextResult = {
  readonly source: CoreSourceDescriptor
  readonly events: AsyncIterable<CoreSourceStreamEvent>
}

/** 宿主侧执行选项; 宿主调用不经过插件限流, 可取消 */
export type HostProviderTextOptions = {
  readonly signal?: AbortSignal
}

/** 宿主侧模型列表结果: 当前生效的端点描述与只读模型清单 */
export type HostProviderModelsResult = {
  readonly source: CoreSourceDescriptor
  readonly models: readonly CoreSourceModel[]
}

/** 宿主侧模型列表选项; 与文本生成共用取消信号 */
export type HostProviderModelsOptions = HostProviderTextOptions

/** 插件交给执行的载荷; 形态由能力标识决定 */
export type ProviderRunPayload =
  | CoreTextGeneratePayload
  | CoreModelsListPayload
  | CorePendingSourcePayload

/** 按端点执行的共用依赖: 选端点只看注册表, 凭证读取与执行由引擎注入 */
export type ProviderExecutionDeps = {
  /**
   * 按本次能力选出执行端点: 给出 sourceId 时按 id 取已注册端点, 归属与是否声明能力留给执行层判定;
   * 未给出时取该能力在注册表里的第一个端点; 找不到返回 undefined。
   */
  selectedSource(capability: SourceCapabilityId, sourceId?: string): CoreSourceDescriptor | undefined
  /** 读取「端点 id + 基址」对应的凭证; 由引擎的执行路径提供 */
  readCredential(sourceId: string, baseUrl: string): Promise<ReadCredentialResult>
  /** core 的执行入口, 通常包一层 source:run 票据 */
  execute(request: CoreSourceRunRequest): Promise<CoreSourceRunResult>
}

/** 宿主侧文本生成的依赖; 不含 callerId 与 sourceOwner, 宿主不是插件 */
export type HostProviderTextDeps = ProviderExecutionDeps

/**
 * 插件执行链路的依赖。
 * 在共用依赖之外再加 callerId 与 sourceOwner, 用于核对显式 sourceId 的当前归属;
 * 凭证与执行分开注入, 使夹具能逐段替换。
 */
export type ProviderRunDeps = ProviderExecutionDeps & {
  /** 调用方插件 id; 显式 sourceId 必须由它当前生效拥有 */
  callerId: string
  /** 端点 id 当前生效的声明方; 未注册时返回 undefined */
  sourceOwner(id: string): string | undefined
}

/** 本版接通的能力; 类型收窄与 core 的已落地清单同源, 避免两处各写一份 */
const isImplemented = (
  capability: SourceCapabilityId
): capability is 'text.generate' | 'models.list' =>
  IMPLEMENTED_SOURCE_CAPABILITIES.includes(capability)

const describe = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/**
 * core 的拒绝原因。
 * 不 import core 的执行模块: 那会把 API 客户端与 store 的依赖带进引擎的模块图,
 * 也让夹具必须先把构建期全局装好; 错误对象自带 name 与 reason, 按字段判定足够。
 */
const coreRejectReason = (error: unknown): string | null => {
  if (!(error instanceof Error) || error.name !== 'CoreSourceError') {
    return null
  }
  const reason = (error as { reason?: unknown }).reason
  return typeof reason === 'string' ? reason : null
}

/** 协议客户端的失败类别与状态码; 判定口径同上 */
const apiFailure = (error: unknown): { kind: string; status: number | null } | null => {
  if (!(error instanceof Error) || error.name !== 'ApiError') {
    return null
  }
  const kind = (error as { kind?: unknown }).kind
  if (typeof kind !== 'string') {
    return null
  }
  const status = (error as { status?: unknown }).status
  return { kind, status: typeof status === 'number' ? status : null }
}

/** 归类后的失败: 错误码、可读原文与可选的上游 HTTP 状态码 */
type ProviderFailure = {
  readonly code: ProviderRunErrorCode
  readonly detail: string
  readonly status?: number
}

/**
 * 把执行期的任意错误收敛成错误码与原文。
 * 归类口径对插件与宿主一致; status 只在协议客户端给出数字状态码时保留。
 */
const providerFailureOf = (error: unknown): ProviderFailure => {
  const reason = coreRejectReason(error)
  if (reason === 'capability') {
    return {
      code: 'capability-unavailable',
      detail: 'the selected endpoint does not declare this capability',
    }
  }
  if (reason === 'credential') {
    return { code: 'credential-missing', detail: 'the api key is empty' }
  }
  if (reason === 'endpoint') {
    return { code: 'endpoint-unreachable', detail: 'the endpoint base url is unusable' }
  }
  if (reason === 'unsupported') {
    return {
      code: 'capability-unimplemented',
      detail: 'the core does not implement this capability yet',
    }
  }
  const failure = apiFailure(error)
  if (failure !== null) {
    if (failure.kind === 'network') {
      return {
        code: 'endpoint-unreachable',
        detail: 'the request did not reach the endpoint: ' + describe(error),
      }
    }
    if (failure.kind === 'http' && (failure.status === 401 || failure.status === 403)) {
      return {
        code: 'credential-rejected',
        detail: 'the endpoint rejected the api key with status ' + String(failure.status),
        status: failure.status,
      }
    }
    if (failure.status === null) {
      return { code: 'protocol-error', detail: failure.kind + ': ' + describe(error) }
    }
    return {
      code: 'protocol-error',
      detail: failure.kind + ': ' + describe(error),
      status: failure.status,
    }
  }
  return { code: 'protocol-error', detail: describe(error) }
}

/**
 * 把执行期的任意错误收敛成插件可判定的错误码。
 * 已经归类过的原样返回; 无法判定的失败不吞, 统一按协议错误抛出并保留原文。
 */
export const classifyProviderRunFailure = (
  error: unknown,
  capability: SourceCapabilityId,
  sourceId: string | null
): PluginProviderRunError => {
  if (error instanceof PluginProviderRunError) {
    return error
  }
  const failure = providerFailureOf(error)
  return new PluginProviderRunError(
    failure.code,
    capability,
    failure.detail,
    sourceId,
    failure.status
  )
}

/** 宿主侧的插件错误码映射: 插件专属的 capability-unavailable 归入 source-unavailable */
const hostCodeOf = (code: ProviderRunErrorCode): HostProviderErrorCode =>
  code === 'capability-unavailable' ? 'source-unavailable' : code

/** 把执行期的任意错误收敛成宿主可判定的错误码, 并保留上游 status */
export const classifyHostProviderFailure = (
  error: unknown,
  sourceId: string
): HostProviderError => {
  if (error instanceof HostProviderError) {
    return error
  }
  if (error instanceof PluginProviderRunError) {
    return new HostProviderError(hostCodeOf(error.code), sourceId, error.detail, error.status)
  }
  const failure = providerFailureOf(error)
  return new HostProviderError(hostCodeOf(failure.code), sourceId, failure.detail, failure.status)
}

/**
 * 回流事件透传, 只把迭代期的失败换成调用方给的错误。
 * 惰性是既有的: 鉴权与网络失败要到第一次迭代才发生, 因此这里不能提前结束生成器;
 * 调用方提前停止迭代时, for-await 会关闭内层生成器, 请求随之中止。
 */
const wrapStreamFailures = async function* (
  events: AsyncIterable<CoreSourceStreamEvent>,
  signal: AbortSignal | undefined,
  classify: (error: unknown) => Error
): AsyncGenerator<CoreSourceStreamEvent> {
  try {
    for await (const event of events) {
      yield event
    }
  } catch (error) {
    // 取消不是失败, 原样抛给调用方, 与其他能力的取消口径一致
    if (signal?.aborted === true) {
      throw error
    }
    throw classify(error)
  }
}

/**
 * 已选定端点后的执行段: 读凭证 -> 调 core 的 source:run -> 核对结果形态并按需包装回流事件。
 * 失败按既有分类抛 PluginProviderRunError(带回 status), 宿主入口再收敛成 HostProviderError。
 * 端点选择、归属校验与能力声明校验由各个入口在调用前完成。
 */
const executeProviderSource = async (
  deps: ProviderExecutionDeps,
  capability: SourceCapabilityId,
  source: CoreSourceDescriptor,
  payload: ProviderRunPayload,
  signal: AbortSignal | undefined,
  wrapEvents: (events: AsyncIterable<CoreSourceStreamEvent>) => AsyncIterable<CoreSourceStreamEvent>
): Promise<ProviderRunResult> => {
  let read: ReadCredentialResult
  try {
    read = await deps.readCredential(source.id, source.baseUrl)
  } catch (error) {
    // 凭证存储本身读不出来时同样按缺凭证处理: 调用方要做的事都是让用户重新填写
    throw new PluginProviderRunError(
      'credential-missing',
      capability,
      'credential read failed: ' + describe(error),
      source.id
    )
  }
  if (read.status === 'stale') {
    throw new PluginProviderRunError(
      'credential-stale',
      capability,
      'the stored credential belongs to another base url of ' + source.id + ', ask the user to fill it in again',
      source.id
    )
  }
  const apiKey = read.credential === null ? '' : read.credential.apiKey.trim()
  if (read.status !== 'ok' || apiKey === '') {
    throw new PluginProviderRunError(
      'credential-missing',
      capability,
      read.problem === null
        ? 'no credential is stored for ' + source.id + ' at ' + source.baseUrl
        : read.problem,
      source.id
    )
  }
  const secret = { apiKey }
  // 载荷形态由能力标识决定, 插件侧的联合类型在这里收敛成 core 的成对入参
  const request: CoreSourceRunRequest =
    capability === 'text.generate'
      ? {
          source,
          capability,
          payload: payload as CoreTextGeneratePayload,
          secret,
          signal,
        }
      : {
          source,
          capability,
          payload: payload as CoreModelsListPayload,
          secret,
          signal,
        }
  let result: CoreSourceRunResult
  try {
    result = await deps.execute(request)
  } catch (error) {
    if (signal?.aborted === true) {
      throw error
    }
    throw classifyProviderRunFailure(error, capability, source.id)
  }
  if (capability === 'text.generate') {
    if (result.kind !== 'stream') {
      throw new PluginProviderRunError(
        'protocol-error',
        capability,
        'the core returned ' + result.kind + ' for a streaming capability',
        source.id
      )
    }
    return { kind: 'stream', events: wrapEvents(result.events) }
  }
  if (result.kind !== 'models') {
    throw new PluginProviderRunError(
      'protocol-error',
      capability,
      'the core returned ' + result.kind + ' for a one-shot capability',
      source.id
    )
  }
  return { kind: 'models', models: result.models }
}

/**
 * 按当前选中的端点执行一次能力调用。
 * options.sourceId 给出时选该 id 的已注册端点, 并要求调用方是它当前生效的声明方;
 * 未给出时保持旧口径, 取该能力在注册表里的第一个端点。
 * 顺序是先判能力再读凭证: 本版未接通的能力不该碰到用户的 Key。
 * 失败一律抛 PluginProviderRunError, 不返回空结果, 调用方据 code 区分原因。
 */
export const runProviderCapability = async (
  deps: ProviderRunDeps,
  capability: SourceCapabilityId,
  payload: ProviderRunPayload,
  options: ProviderRunOptions = {}
): Promise<ProviderRunResult> => {
  const { signal, sourceId } = options
  if (!isImplemented(capability)) {
    throw new PluginProviderRunError(
      'capability-unimplemented',
      capability,
      'capability ' + capability + ' is not implemented yet',
      null
    )
  }
  const source = deps.selectedSource(capability, sourceId)
  if (source === undefined) {
    throw new PluginProviderRunError(
      'capability-unavailable',
      capability,
      sourceId === undefined
        ? 'no registered endpoint provides ' + capability
        : 'no registered endpoint has id ' + sourceId,
      null
    )
  }
  if (sourceId !== undefined) {
    const owner = deps.sourceOwner(source.id)
    if (owner !== deps.callerId) {
      throw new PluginProviderRunError(
        'capability-unavailable',
        capability,
        owner === undefined
          ? 'source ' + source.id + ' is not currently owned by the calling plugin ' + deps.callerId
          : 'source ' + source.id + ' is currently owned by ' + owner + ', not by the calling plugin ' + deps.callerId,
        source.id
      )
    }
  }
  if (!source.capabilities.includes(capability)) {
    throw new PluginProviderRunError(
      'capability-unavailable',
      capability,
      'endpoint ' + source.id + ' does not declare ' + capability,
      source.id
    )
  }
  return await executeProviderSource(deps, capability, source, payload, signal, (events) =>
    wrapStreamFailures(events, signal, (error) =>
      classifyProviderRunFailure(error, capability, source.id)
    )
  )
}

/**
 * 仅宿主可调的文本生成入口: 必须显式给出 sourceId, 只从当前生效注册表取端点, 不默认选端点也不做插件归属校验。
 * 端点不存在或未声明 text.generate 按 source-unavailable 拒绝; 其余失败沿用插件执行的分类口径,
 * 抛 HostProviderError 并保留上游 ApiError.status; 已取消的执行原样抛出取消原因。
 */
export const runHostProviderText = async (
  deps: HostProviderTextDeps,
  sourceId: string,
  payload: CoreTextGeneratePayload,
  options: HostProviderTextOptions = {}
): Promise<HostProviderTextResult> => {
  const { signal } = options
  const source = deps.selectedSource('text.generate', sourceId)
  try {
    if (source === undefined) {
      throw new HostProviderError(
        'source-unavailable',
        sourceId,
        'no registered endpoint has id ' + sourceId
      )
    }
    if (!source.capabilities.includes('text.generate')) {
      throw new HostProviderError(
        'source-unavailable',
        source.id,
        'endpoint ' + source.id + ' does not declare text.generate'
      )
    }
    const result = await executeProviderSource(
      deps,
      'text.generate',
      source,
      payload,
      signal,
      (events) =>
        wrapStreamFailures(events, signal, (error) => classifyHostProviderFailure(error, source.id))
    )
    if (result.kind !== 'stream') {
      throw new HostProviderError(
        'protocol-error',
        source.id,
        'the core returned ' + result.kind + ' for a streaming capability'
      )
    }
    return { source, events: result.events }
  } catch (error) {
    if (error instanceof HostProviderError) {
      throw error
    }
    if (error instanceof PluginProviderRunError) {
      throw new HostProviderError(hostCodeOf(error.code), sourceId, error.detail, error.status)
    }
    throw error
  }
}

/**
 * 仅宿主可调的通读模型列表入口: 必须显式给出 sourceId, 端点需声明 models.list。
 * 与 hostProviderText 共用凭证读取与 core 执行段, 不经过插件归属校验与限流, 不改变主聊天路由。
 */
export const runHostProviderModels = async (
  deps: HostProviderTextDeps,
  sourceId: string,
  options: HostProviderModelsOptions = {}
): Promise<HostProviderModelsResult> => {
  const { signal } = options
  const source = deps.selectedSource('models.list', sourceId)
  try {
    if (source === undefined) {
      throw new HostProviderError(
        'source-unavailable',
        sourceId,
        'no registered endpoint has id ' + sourceId
      )
    }
    if (!source.capabilities.includes('models.list')) {
      throw new HostProviderError(
        'source-unavailable',
        source.id,
        'endpoint ' + source.id + ' does not declare models.list'
      )
    }
    const result = await executeProviderSource(
      deps,
      'models.list',
      source,
      {},
      signal,
      (events) => events
    )
    if (result.kind !== 'models') {
      throw new HostProviderError(
        'protocol-error',
        source.id,
        'the core returned ' + result.kind + ' for a one-shot capability'
      )
    }
    return { source, models: result.models }
  } catch (error) {
    if (error instanceof HostProviderError) {
      throw error
    }
    if (error instanceof PluginProviderRunError) {
      throw new HostProviderError(hostCodeOf(error.code), sourceId, error.detail, error.status)
    }
    throw error
  }
}
