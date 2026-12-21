import type { PluginStateView } from '../dsc-plugin-engine/types.js'

/**
 * 是否为升级前的旧安装记录：界面视图带 verificationMissing，且有非内置来源。
 * 引擎只对 `inner` 与 `awesome` 的目录安装记录在缺少全部目录校验与信任清单字段时置该标记；
 * `outer` 从地址直接安装、`local` 由用户上传，本来就没有目录校验字段，不据此判为旧版。
 * 这类旧目录记录拿不到合集证书与签名材料，来源结论只能是「来源未确认」，
 * 界面据此补一条提示并给出重新安装入口；重新安装后按现有流程写入完整字段。
 */
export const isLegacyInstall = (plugin: PluginStateView): boolean =>
  plugin.verificationMissing === true && plugin.source !== null && plugin.source.kind !== 'builtin'
