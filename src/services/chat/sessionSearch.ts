import type { SessionSummary } from './types.js'

/** 与侧栏 SessionItem 相同：空标题回落到界面上的 untitled 展示文案 */
const displayTitle = (session: SessionSummary, untitledTitle: string) =>
  session.title || untitledTitle

/**
 * 按会话展示标题过滤列表。查询先去掉首尾空白；空查询返回原列表。
 * 空标题使用 untitledTitle（与界面 untitledChat 相同）再匹配。
 * 匹配忽略大小写，只看展示标题，不读消息正文。
 */
export const filterSessionsByTitle = (
  sessions: SessionSummary[],
  query: string,
  untitledTitle: string
): SessionSummary[] => {
  const needle = query.trim().toLowerCase()
  if (needle === '') {
    return sessions
  }
  return sessions.filter((session) =>
    displayTitle(session, untitledTitle).toLowerCase().includes(needle)
  )
}
