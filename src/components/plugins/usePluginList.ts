import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { TranslationKey } from '../../i18n/index.js'
import {
  market,
  type CatalogPlugin,
  type MarketClient,
  type SourceRuntime,
} from '../dsc-market/index.js'
import { getPluginEngine } from '../dsc-plugin-engine/index.js'
import type { PluginStateView } from '../dsc-plugin-engine/types.js'

export type PluginListState = {
  /** 引擎当前的插件视图；引擎未就绪时为空数组 */
  plugins: PluginStateView[]
  /** 引擎是否已就绪 */
  ready: boolean
  /** 首读未完成：列表此刻取不到内容，界面显示骨架行而不是空态 */
  loading: boolean
  /** 刚装上、列表还没高亮过的插件 id；消费方展示完调用 clearHighlight */
  highlightId: string | null
  /** 重新读取 engine.list()；每次插件操作后调用 */
  refresh: () => void
  /** 撤掉新装插件的高亮标记 */
  clearHighlight: () => void
}

/** 读取 engine.list()；引擎未就绪或读取失败时给出空列表，不向界面抛错 */
export const usePluginList = (): PluginListState => {
  const [plugins, setPlugins] = useState<PluginStateView[]>([])
  /** 引擎在首屏渲染前已由 main.tsx 安装，初值按实际可读性取，避免先渲染一帧「引擎尚未就绪」 */
  const [ready, setReady] = useState(() => getPluginEngine() !== null)
  /** 首读标记：初值为真，首次 refresh 落定后置假，后续刷新不再让列表退回骨架 */
  const [loading, setLoading] = useState(true)
  const [highlightId, setHighlightId] = useState<string | null>(null)
  /** 上一轮读到的插件 id；null 表示还没有基线，首次读到不产生高亮 */
  const known = useRef<Set<string> | null>(null)

  const refresh = useCallback(() => {
    const engine = getPluginEngine()
    if (!engine) {
      setPlugins([])
      setReady(false)
      setLoading(false)
      return
    }
    let list: PluginStateView[] = []
    try {
      list = engine.list()
    } catch {
      list = []
    }
    setPlugins(list)
    setReady(true)
    setLoading(false)
    // 只有 id 首次出现才算新装：重装与更新沿用同一 id，不触发高亮
    const previous = known.current
    known.current = new Set(list.map((plugin) => plugin.id))
    const added = previous === null ? undefined : list.find((plugin) => !previous.has(plugin.id))
    if (added) {
      setHighlightId(added.id)
    }
  }, [])

  const clearHighlight = useCallback(() => setHighlightId(null), [])

  useEffect(refresh, [refresh])

  return { plugins, ready, loading, highlightId, refresh, clearHighlight }
}

/** 内部插件来源的目录；界面据 loading 与 failed 分档渲染 */
export type InternalCatalog = {
  /** 内部来源 id；市场未就绪或来源表里没有 inner 来源时为 null */
  sourceId: string | null
  /** 目录条目；未拉到、加载中与拉取失败都为空数组 */
  plugins: CatalogPlugin[]
  /** 加载中：该来源还没有运行态，或运行态正在拉取 */
  loading: boolean
  /** 拉取失败：分组内给一行可重试的提示，而不是空态 */
  failed: boolean
  /** 失败原因文案键；没有失败时为 null */
  error: TranslationKey | null
  /** 重新拉取内部来源；失败提示行的重试入口 */
  retry: () => void
}

/** 市场客户端缺失时的占位订阅源，保证 Hook 顺序稳定 */
const EMPTY_STORE = { subscribe: () => () => undefined, version: () => 0 }

/** 没有目录数据时沿用同一个空数组，避免下游的记忆化每次失效 */
const NO_PLUGINS: CatalogPlugin[] = []

/**
 * 内部来源 id；市场未就绪或来源表里没有 inner 来源时为 null。
 * 按 kind 取而不是按顺序取：内置来源有内部插件与社区两条，
 * 「第一条内置来源」在顺序变化时会错拿成社区来源。
 */
const innerSourceIdOf = (client: MarketClient | null): string | null => {
  if (client === null) {
    return null
  }
  const source = client.sources().find((item) => item.kind === 'inner')
  return source === undefined ? null : source.id
}

/** 内置内部插件来源的运行态；没有 inner 来源或该来源还没拉取过时为 null */
const internalRuntimeOf = (client: MarketClient | null): SourceRuntime | null => {
  if (client === null) {
    return null
  }
  const id = innerSourceIdOf(client)
  return id === null ? null : client.runtime(id)
}

/**
 * 内置内部插件来源的目录。
 * 「已安装」页自己负责这份数据：挂载时该来源还没有运行态就拉一次，不依赖市场页是否被打开过。
 * 快照取自来源运行态本身，客户端按版本缓存它，引用稳定，拉取完成后这一组自己出现。
 * 客户端按来源合并并发请求，市场页同时刷新同一来源时两个入口共用一份请求。
 */
export const useInternalCatalog = (): InternalCatalog => {
  const client = market()
  const store = client ?? EMPTY_STORE
  const snapshot = () => internalRuntimeOf(client)
  const runtime = useSyncExternalStore(store.subscribe, snapshot, snapshot)
  const sourceId = innerSourceIdOf(client)

  // 运行态缺失或还停在 idle 时才触发：拉取中的运行态已存在，不会重复发起
  useEffect(() => {
    if (client === null || sourceId === null) {
      return
    }
    if (runtime !== null && runtime.state !== 'idle') {
      return
    }
    void client.refresh(sourceId)
  }, [client, sourceId, runtime])

  // 重试：失败态没有可用缓存，强制重拉一次
  const retry = useCallback(() => {
    if (client === null || sourceId === null) {
      return
    }
    void client.refresh(sourceId, true)
  }, [client, sourceId])

  const plugins = runtime === null ? NO_PLUGINS : runtime.plugins
  return useMemo(
    () => ({
      sourceId,
      plugins,
      loading:
        sourceId !== null &&
        (runtime === null || runtime.state === 'idle' || runtime.state === 'loading'),
      failed: runtime !== null && runtime.state === 'failed',
      error: runtime === null ? null : runtime.error,
      retry,
    }),
    [sourceId, plugins, runtime, retry]
  )
}