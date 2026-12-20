/**
 * 离线用例：旧版插件安装记录的判定条件。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PluginSource, PluginStateView } from '../dsc-plugin-engine/types.js'
import { isLegacyInstall } from './legacyInstall.js'

const urlSource: PluginSource = { kind: 'url', url: 'https://example.invalid/dsc-alpha' }
const localSource: PluginSource = { kind: 'local' }
const builtinSource: PluginSource = { kind: 'builtin' }

const plugin = (overrides: Partial<PluginStateView> = {}): PluginStateView => ({
  id: 'dsc-alpha',
  name: 'Alpha',
  version: '1.2.3',
  state: 'registered',
  source: urlSource,
  sourceType: 'outer',
  sourceVerdict: 'unknown',
  sourceVerdictReason: null,
  enabled: false,
  dependencies: [],
  capabilities: [],
  mounts: [],
  slots: [],
  ...overrides,
})

test('外部来源且 verificationMissing 恰为 true 时判定为旧安装', () => {
  for (const source of [urlSource, localSource]) {
    assert.equal(isLegacyInstall(plugin({ verificationMissing: true, source })), true, source.kind)
  }
})

test('verificationMissing 为 false、缺失或显式 undefined 时都不判定为旧安装', () => {
  for (const source of [urlSource, localSource]) {
    assert.equal(
      isLegacyInstall(plugin({ verificationMissing: false, source })),
      false,
      source.kind
    )
  }

  const omitted = plugin()
  assert.equal(Object.hasOwn(omitted, 'verificationMissing'), false)
  assert.equal(isLegacyInstall(omitted), false)

  const explicitUndefined = {
    ...plugin(),
    verificationMissing: undefined,
  } as unknown as PluginStateView
  assert.equal(Object.hasOwn(explicitUndefined, 'verificationMissing'), true)
  assert.equal(isLegacyInstall(explicitUndefined), false)
})

test('verificationMissing 只有布尔 true 才算命中，truthy 非布尔值不算', () => {
  for (const value of [1, 'true']) {
    const runtimeValue = { ...plugin(), verificationMissing: value } as unknown as PluginStateView
    assert.equal(isLegacyInstall(runtimeValue), false, String(value))
  }
})

test('source 为 null 时即使 verificationMissing 为 true 也不判定为旧安装', () => {
  assert.equal(isLegacyInstall(plugin({ verificationMissing: true, source: null })), false)
  assert.equal(isLegacyInstall(plugin({ verificationMissing: false, source: null })), false)
  assert.equal(isLegacyInstall(plugin({ source: null })), false)
})

test('builtin 来源即使 verificationMissing 为 true 也不判定为旧安装', () => {
  assert.equal(isLegacyInstall(plugin({ verificationMissing: true, source: builtinSource })), false)
  assert.equal(
    isLegacyInstall(plugin({ verificationMissing: false, source: builtinSource })),
    false
  )
})
