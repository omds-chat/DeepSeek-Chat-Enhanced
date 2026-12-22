import type { CoreSessionSummary } from './types.js'

/** 会话列表元数据到核心摘要的输入; 不含消息 */
export type SessionSummaryInput = {
  readonly id: string
  readonly title: string
  readonly createdAt: number
  readonly updatedAt: number
}

/** 当前 streaming 表里是否有该会话; 只读判定, 不暴露 store */
export const isSessionGenerating = (
  sessionId: string,
  streaming: Readonly<Record<string, unknown>>
): boolean => Object.hasOwn(streaming, sessionId)

/** 把宿主会话摘要收敛为核心只读摘要, 并写入 generating */
export const toCoreSessionSummary = (
  session: SessionSummaryInput,
  generating: boolean
): CoreSessionSummary => ({
  id: session.id,
  title: session.title,
  createdAt: session.createdAt,
  updatedAt: session.updatedAt,
  generating,
})
