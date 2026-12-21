import { create } from 'zustand'
import type { Source } from '../../services/chat/view.js'

/** 搜索面板的固定 DOM id，触发项只在面板实际挂载时用 aria-controls 指向它。 */
export const SEARCH_PANEL_ID = 'search-result-panel'

/** 某个入口是否正对应着已打开的搜索结果面板。 */
export const isSearchPanelOpen = (entry: string | null, candidate: string) => entry === candidate

/** 右侧「搜索结果」面板：同一入口再次点击收起，换入口时替换内容 */
type SearchPanelState = {
  /** 打开面板的入口，用于判断再次点击是否收起 */
  entry: string | null
  sources: Source[]
}

export const useSearchPanel = create<SearchPanelState>(() => ({ entry: null, sources: [] }))

export const toggleSearchPanel = (entry: string, sources: Source[]) =>
  useSearchPanel.setState((state) =>
    isSearchPanelOpen(state.entry, entry) ? { entry: null, sources: [] } : { entry, sources }
  )

export const closeSearchPanel = () => useSearchPanel.setState({ entry: null, sources: [] })
