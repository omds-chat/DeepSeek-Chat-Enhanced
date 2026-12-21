import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Source } from '../../services/chat/view.js'
import {
  closeSearchPanel,
  isSearchPanelOpen,
  SEARCH_PANEL_ID,
  toggleSearchPanel,
  useSearchPanel,
} from './searchPanelState.js'

const source = (index: number): Source => ({
  url: `https://example.com/${index}`,
  title: `来源 ${index}`,
  siteName: 'example.com',
  publishedAt: null,
  snippet: null,
  siteIcon: null,
  index,
})

test('搜索结果面板同一入口再次切换会收起，换入口时替换来源', () => {
  closeSearchPanel()
  assert.equal(SEARCH_PANEL_ID, 'search-result-panel')
  assert.equal(isSearchPanelOpen(useSearchPanel.getState().entry, 'message-1-summary'), false)

  toggleSearchPanel('message-1-summary', [source(1)])
  assert.equal(useSearchPanel.getState().entry, 'message-1-summary')
  assert.equal(isSearchPanelOpen(useSearchPanel.getState().entry, 'message-1-summary'), true)
  assert.equal(useSearchPanel.getState().sources.length, 1)

  toggleSearchPanel('open-page-1', [source(2), source(3)])
  assert.equal(useSearchPanel.getState().entry, 'open-page-1')
  assert.equal(isSearchPanelOpen(useSearchPanel.getState().entry, 'message-1-summary'), false)
  assert.deepEqual(
    useSearchPanel.getState().sources.map((item) => item.index),
    [2, 3]
  )

  toggleSearchPanel('open-page-1', [source(2), source(3)])
  assert.equal(useSearchPanel.getState().entry, null)
  assert.equal(isSearchPanelOpen(useSearchPanel.getState().entry, 'open-page-1'), false)
  assert.deepEqual(useSearchPanel.getState().sources, [])
})

test('搜索结果面板可由关闭动作清空，不影响其他入口的候选 id', () => {
  toggleSearchPanel('entry-a', [source(1)])
  closeSearchPanel()
  assert.equal(useSearchPanel.getState().entry, null)
  assert.equal(isSearchPanelOpen(null, 'entry-a'), false)
  assert.equal(isSearchPanelOpen('entry-a', 'entry-a'), true)
})
