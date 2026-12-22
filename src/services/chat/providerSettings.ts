/**
 * 主聊天供应端点设置页的纯逻辑：候选取自当前生效注册表，
 * 只保留声明了 text.generate 的 openai-chat 端点；路由门控仍由 settings 的 resolveChatProviderRoute 负责。
 */
import type { CoreSourceDescriptor } from '../../components/dsc-core/source-catalog.js'
import type { CoreSourceModel } from '../../components/dsc-core/sources.js'
import { isMainChatProvider } from './providerChat.js'

/** 从当前生效端点中筛选主聊天候选，保持注册表顺序。 */
export const selectChatProviderCandidates = (
  sources: readonly CoreSourceDescriptor[]
): CoreSourceDescriptor[] => sources.filter((source) => isMainChatProvider(source))

/** 选项展示文本：label 后附声明方插件 id；没有声明方记录时只显示 label。 */
export const chatProviderCandidateLabel = (
  source: Pick<CoreSourceDescriptor, 'id' | 'label'>,
  owners: Readonly<Record<string, readonly string[]>> | null | undefined
): string => {
  const declaredBy = (owners?.[source.id] ?? []).filter((owner) => owner !== '')
  return declaredBy.length === 0 ? source.label : `${source.label} (${declaredBy.join(', ')})`
}

/** 端点是否声明了 models.list；没有声明时设置页只保留手动模型 id 输入。 */
export const chatProviderSupportsModelList = (
  source: Pick<CoreSourceDescriptor, 'capabilities'> | null | undefined
): boolean => source !== null && source !== undefined && source.capabilities.includes('models.list')

/** 模型清单去空白、去空项并按首次出现去重，保持端点返回的顺序。 */
export const normalizeChatProviderModelIds = (
  models: readonly Pick<CoreSourceModel, 'id'>[]
): string[] => {
  const seen = new Set<string>()
  const ids: string[] = []
  for (const model of models) {
    const id = model.id.trim()
    if (id === '' || seen.has(id)) {
      continue
    }
    seen.add(id)
    ids.push(id)
  }
  return ids
}

/** 实验开关能否从关闭切到开启：已选端点仍在候选中，且模型 trim 后非空。 */
export const canEnableChatProvider = (
  sourceId: string,
  model: string,
  candidates: readonly Pick<CoreSourceDescriptor, 'id'>[]
): boolean => {
  const id = sourceId.trim()
  return id !== '' && model.trim() !== '' && candidates.some((source) => source.id === id)
}
