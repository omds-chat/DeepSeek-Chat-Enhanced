import type { TranslationKey } from './index.js'
import type {
  SourceTrustFailure,
  SourceTrustState,
  SourceVerdict,
  SourceVerdictReason,
} from '../components/dsc-plugin-engine/types.js'

/** 来源结论的基础文案键；四档结论各一句 */
const VERDICT_KEYS: Record<SourceVerdict, TranslationKey> = {
  confirmed: 'pluginVerdictConfirmed',
  failed: 'pluginVerdictFailed',
  unknown: 'pluginVerdictUnknown',
  local: 'pluginVerdictLocal',
}

/** 结论与原因的文案键；原因缺失时界面只显示结论 */
export type VerdictText = {
  key: TranslationKey
  reasonKey: TranslationKey | null
}

/**
 * 来源结论文案。
 * 结论固定按四档给出（已确认、校验未通过、未确认、本地安装），原因另给一句短说明：
 * 未通过分证书链、证书吊销与签名不匹配三支；
 * 未确认分「清单登记了证书但文件缺失」与「没有可校验的材料」两支。
 */
export const verdictText = (
  verdict: SourceVerdict,
  reason: SourceVerdictReason,
  trustFailure?: SourceTrustFailure
): VerdictText => {
  if (verdict === 'failed') {
    const reasonKey: TranslationKey | null =
      reason === 'chain'
        ? 'pluginVerdictReasonChain'
        : reason === 'revoked'
          ? 'pluginVerdictReasonRevoked'
          : reason === 'other'
            ? 'pluginVerdictReasonSignature'
            : null
    return { key: VERDICT_KEYS.failed, reasonKey }
  }
  if (verdict === 'unknown') {
    return {
      key: VERDICT_KEYS.unknown,
      reasonKey:
        trustFailure === 'missing'
          ? 'pluginVerdictReasonCertMissing'
          : 'pluginVerdictReasonMissing',
    }
  }
  return { key: VERDICT_KEYS[verdict], reasonKey: null }
}

/**
 * 来源是否未在 trusted-manifest 信任清单登记。
 * 信任清单只是策略层：未登记不等于不可信，界面只补一个中性标注。
 */
export const isUnlistedTrust = (trust: SourceTrustState | undefined): boolean =>
  trust === undefined || trust === 'unverified'
