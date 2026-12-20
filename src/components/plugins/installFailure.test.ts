/**
 * 离线用例：从地址安装失败时的提示判定。
 * 夹具为安装结果、已移除插件清单结论与语言，不联网、不加载界面。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RemovedEntry, RemovedVerdict } from '../dsc-market/index.js'
import type { InstallRejection, InstallResult } from '../dsc-plugin-engine/types.js'
import { judgeInstallFailure, type InstallFailureTip } from './installFailure.js'

const unreachable: InstallResult = { ok: false, reason: 'artifact-unreachable' }
const absentVerdict: RemovedVerdict = { state: 'absent' }
const undeterminedVerdict: RemovedVerdict = { state: 'undetermined' }

const removedVerdict = (note: RemovedEntry['note']): RemovedVerdict => ({
  state: 'removed',
  entry: {
    name: 'dsc-sample',
    baseUrls: ['https://plugins.example/'],
    removedIn: '1.2.3',
    note,
  },
  baseUrl: 'https://plugins.example/',
})

const undeterminedTip: InstallFailureTip = { kind: 'undetermined' }
const withoutNoteTip: InstallFailureTip = {
  kind: 'removed',
  message: { key: 'pluginInstallRemovedNotice', params: { name: 'dsc-sample' } },
}
const withNoteTip = (note: string): InstallFailureTip => ({
  kind: 'removed',
  message: { key: 'pluginInstallRemovedNoticeWithNote', params: { name: 'dsc-sample', note } },
})
const notFoundTip: InstallFailureTip = {
  kind: 'not-found',
  message: { key: 'pluginInstallNotFound' },
}

test('安装成功一律返回未判定，即使清单给出 removed、absent 或未判定', () => {
  const verdicts: readonly (RemovedVerdict | null)[] = [
    removedVerdict({ 'zh-CN': '已移除', 'en-US': 'Removed' }),
    absentVerdict,
    undeterminedVerdict,
    null,
  ]
  for (const locale of ['zh-CN', 'en-US'] as const) {
    for (const verdict of verdicts) {
      assert.deepEqual(
        judgeInstallFailure({ result: { ok: true }, verdict, locale }),
        undeterminedTip
      )
    }
  }
})

test('非 artifact-unreachable 的失败原因不看清单，一律返回未判定', () => {
  const reasons: readonly Exclude<InstallRejection, 'artifact-unreachable'>[] = [
    'invalid-manifest',
    'unknown-capability',
    'unknown-mount',
    'unknown-slot',
    'incompatible-version',
    'duplicate',
    'missing-dependency',
    'conflict',
    'load-failed',
    'invalid-plugin',
    'signature-invalid',
    'unsupported-package',
    'corrupt-package',
    'missing-meta',
    'missing-plugin',
    'invalid-meta',
    'package-too-large',
  ]
  const verdicts: readonly (RemovedVerdict | null)[] = [
    removedVerdict({ 'zh-CN': '已移除', 'en-US': 'Removed' }),
    absentVerdict,
    undeterminedVerdict,
    null,
  ]
  for (const reason of reasons) {
    for (const verdict of verdicts) {
      assert.deepEqual(
        judgeInstallFailure({ result: { ok: false, reason }, verdict, locale: 'zh-CN' }),
        undeterminedTip,
        reason
      )
    }
  }
})

test('artifact-unreachable 但清单结论缺失或未判定时返回未判定', () => {
  for (const locale of ['zh-CN', 'en-US'] as const) {
    assert.deepEqual(
      judgeInstallFailure({ result: unreachable, verdict: null, locale }),
      undeterminedTip
    )
    assert.deepEqual(
      judgeInstallFailure({ result: unreachable, verdict: undeterminedVerdict, locale }),
      undeterminedTip
    )
    assert.deepEqual(
      judgeInstallFailure({
        result: { ok: false, reason: 'artifact-unreachable', detail: 'HTTP 404' },
        verdict: null,
        locale,
      }),
      undeterminedTip
    )
  }
})

test('命中已移除且无说明：返回 removed 与无说明提示键，参数只有插件名', () => {
  for (const locale of ['zh-CN', 'en-US'] as const) {
    assert.deepEqual(
      judgeInstallFailure({ result: unreachable, verdict: removedVerdict(null), locale }),
      withoutNoteTip
    )
  }
})

test('命中已移除但当前语言说明为空串：退回无说明提示', () => {
  const bothEmpty = removedVerdict({ 'zh-CN': '', 'en-US': '' })
  for (const locale of ['zh-CN', 'en-US'] as const) {
    assert.deepEqual(
      judgeInstallFailure({ result: unreachable, verdict: bothEmpty, locale }),
      withoutNoteTip
    )
  }

  const zhEmpty = removedVerdict({ 'zh-CN': '', 'en-US': 'English note' })
  assert.deepEqual(
    judgeInstallFailure({ result: unreachable, verdict: zhEmpty, locale: 'zh-CN' }),
    withoutNoteTip
  )
  assert.deepEqual(
    judgeInstallFailure({ result: unreachable, verdict: zhEmpty, locale: 'en-US' }),
    withNoteTip('English note')
  )

  const enEmpty = removedVerdict({ 'zh-CN': '中文说明', 'en-US': '' })
  assert.deepEqual(
    judgeInstallFailure({ result: unreachable, verdict: enEmpty, locale: 'en-US' }),
    withoutNoteTip
  )
  assert.deepEqual(
    judgeInstallFailure({ result: unreachable, verdict: enEmpty, locale: 'zh-CN' }),
    withNoteTip('中文说明')
  )
})

test('命中已移除且有说明：按语言取说明并返回带说明提示键与两个参数', () => {
  const note = { 'zh-CN': '该来源已停止分发', 'en-US': 'No longer distributed by this source' }
  const verdict = removedVerdict(note)
  assert.deepEqual(
    judgeInstallFailure({ result: unreachable, verdict, locale: 'zh-CN' }),
    withNoteTip(note['zh-CN'])
  )
  assert.deepEqual(
    judgeInstallFailure({ result: unreachable, verdict, locale: 'en-US' }),
    withNoteTip(note['en-US'])
  )
})

test('清单可达但未命中：返回 not-found 与固定提示键，不带参数且与语言无关', () => {
  for (const locale of ['zh-CN', 'en-US'] as const) {
    assert.deepEqual(
      judgeInstallFailure({ result: unreachable, verdict: absentVerdict, locale }),
      notFoundTip
    )
  }
})
