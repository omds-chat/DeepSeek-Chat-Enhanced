/**
 * 离线用例：来源结论与原因的文案键映射，以及信任清单未登记判定。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type {
  SourceTrustFailure,
  SourceTrustState,
  SourceVerdict,
  SourceVerdictReason,
} from '../components/dsc-plugin-engine/types.js'
import type { TranslationKey } from './index.js'
import { isUnlistedTrust, verdictText } from './pluginVerdicts.js'

const REASONS: readonly SourceVerdictReason[] = ['chain', 'revoked', 'other', null]
const TRUST_FAILURES: readonly (SourceTrustFailure | undefined)[] = [
  'missing',
  'chain',
  'revoked',
  undefined,
]
const TRUST_STATES: readonly SourceTrustState[] = ['trusted', 'endorsed', 'untrusted', 'unverified']

test('四种 verdict 的基础文案键固定，原因与 trustFailure 不改变基础键', () => {
  const baseKeys: readonly (readonly [SourceVerdict, TranslationKey])[] = [
    ['confirmed', 'pluginVerdictConfirmed'],
    ['failed', 'pluginVerdictFailed'],
    ['unknown', 'pluginVerdictUnknown'],
    ['local', 'pluginVerdictLocal'],
  ]
  for (const [verdict, key] of baseKeys) {
    for (const reason of REASONS) {
      for (const trustFailure of TRUST_FAILURES) {
        assert.equal(
          verdictText(verdict, reason, trustFailure).key,
          key,
          `${verdict}:${String(reason)}:${String(trustFailure)}`
        )
      }
    }
  }
})

test('confirmed 与 local 对任意原因和 trustFailure 都返回空原因键', () => {
  const cases: readonly (readonly [SourceVerdict, TranslationKey])[] = [
    ['confirmed', 'pluginVerdictConfirmed'],
    ['local', 'pluginVerdictLocal'],
  ]
  for (const [verdict, key] of cases) {
    for (const reason of REASONS) {
      for (const trustFailure of TRUST_FAILURES) {
        assert.deepEqual(
          verdictText(verdict, reason, trustFailure),
          { key, reasonKey: null },
          `${verdict}:${String(reason)}:${String(trustFailure)}`
        )
      }
    }
  }
})

test('failed 按 chain、revoked、other 映射到三支原因键，null 不给原因键', () => {
  const cases: readonly (readonly [SourceVerdictReason, TranslationKey | null])[] = [
    ['chain', 'pluginVerdictReasonChain'],
    ['revoked', 'pluginVerdictReasonRevoked'],
    ['other', 'pluginVerdictReasonSignature'],
    [null, null],
  ]
  for (const [reason, reasonKey] of cases) {
    for (const trustFailure of TRUST_FAILURES) {
      assert.deepEqual(
        verdictText('failed', reason, trustFailure),
        { key: 'pluginVerdictFailed', reasonKey },
        `${String(reason)}:${String(trustFailure)}`
      )
    }
  }
})

test('failed 对类型外的原因值或 undefined 同样返回空原因键', () => {
  const reasons = [undefined, '', 'bogus', 'CHAIN'] as unknown as SourceVerdictReason[]
  for (const reason of reasons) {
    for (const trustFailure of TRUST_FAILURES) {
      assert.deepEqual(
        verdictText('failed', reason, trustFailure),
        { key: 'pluginVerdictFailed', reasonKey: null },
        `${String(reason)}:${String(trustFailure)}`
      )
    }
  }
})

test('unknown 仅在 trustFailure 为 missing 时给出证书缺失原因，其余值与 undefined 给出缺少签名材料', () => {
  const cases: readonly (readonly [SourceTrustFailure | undefined, TranslationKey])[] = [
    ['missing', 'pluginVerdictReasonCertMissing'],
    ['chain', 'pluginVerdictReasonMissing'],
    ['revoked', 'pluginVerdictReasonMissing'],
    [undefined, 'pluginVerdictReasonMissing'],
  ]
  for (const reason of REASONS) {
    for (const [trustFailure, reasonKey] of cases) {
      assert.deepEqual(
        verdictText('unknown', reason, trustFailure),
        { key: 'pluginVerdictUnknown', reasonKey },
        `${String(reason)}:${String(trustFailure)}`
      )
    }
  }
})

test('unknown 对类型外的 trustFailure 值（含 unverified）一律给出缺少签名材料', () => {
  const failures = [
    'unverified',
    'verified',
    'bogus',
    'MISSING',
    '',
  ] as unknown as SourceTrustFailure[]
  for (const trustFailure of failures) {
    for (const reason of REASONS) {
      assert.deepEqual(
        verdictText('unknown', reason, trustFailure),
        { key: 'pluginVerdictUnknown', reasonKey: 'pluginVerdictReasonMissing' },
        `${String(reason)}:${trustFailure}`
      )
    }
  }
})

test('类型之外的 verdict 不做保底映射，实际返回 key undefined 与空原因键', () => {
  const verdicts = [
    'bogus',
    'unverified',
    '',
    'CONFIRMED',
    'confirmed ',
  ] as unknown as SourceVerdict[]
  for (const verdict of verdicts) {
    for (const reason of REASONS) {
      assert.deepEqual(
        verdictText(verdict, reason, 'missing'),
        { key: undefined, reasonKey: null },
        `${verdict}:${String(reason)}`
      )
    }
  }
})

test('isUnlistedTrust 仅对 undefined 与 unverified 返回 true，其余枚举值为 false', () => {
  const expected: Record<SourceTrustState, boolean> = {
    trusted: false,
    endorsed: false,
    untrusted: false,
    unverified: true,
  }
  assert.equal(isUnlistedTrust(undefined), true)
  for (const state of TRUST_STATES) {
    assert.equal(isUnlistedTrust(state), expected[state], state)
  }
})

test('isUnlistedTrust 对类型外的信任值一律返回 false', () => {
  const unexpected = ['verified', 'bogus', '', null, 0, false] as unknown as SourceTrustState[]
  for (const trust of unexpected) {
    assert.equal(isUnlistedTrust(trust), false, String(trust))
  }
})
