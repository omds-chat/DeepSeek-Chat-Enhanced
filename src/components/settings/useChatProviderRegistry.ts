import { useEffect, useState, useSyncExternalStore } from 'react'
import { getPluginEngine, type PluginEngine } from '../dsc-plugin-engine/index.js'

const NOOP_SUBSCRIBE = () => () => undefined
const ZERO_REVISION = () => 0

/** 订阅供应端点注册表的声明变化，并等待引擎恢复完成；设置页与首启配置据此刷新候选。 */
export const useChatProviderRegistry = () => {
  const [engine, setEngine] = useState<PluginEngine | null>(() => getPluginEngine())
  const [ready, setReady] = useState(false)

  useEffect(() => {
    if (engine !== null) {
      return
    }
    // 正常启动时引擎先于渲染安装；晚安装的场景下一拍再取一次
    const timer = window.setTimeout(() => setEngine(getPluginEngine()), 0)
    return () => window.clearTimeout(timer)
  }, [engine])

  useEffect(() => {
    if (engine === null) {
      setReady(false)
      return
    }
    let active = true
    setReady(false)
    void engine.providersReady().then(() => {
      if (active) {
        setReady(true)
      }
    })
    return () => {
      active = false
    }
  }, [engine])

  useSyncExternalStore(
    engine === null ? NOOP_SUBSCRIBE : engine.subscribeSourceRegistry,
    engine === null ? ZERO_REVISION : engine.sourceRegistryRevision
  )
  return { engine, registry: engine === null ? null : engine.sourceRegistry(), ready }
}
