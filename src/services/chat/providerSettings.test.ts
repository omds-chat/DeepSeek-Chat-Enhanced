/**
 * 离线用例：主聊天供应端点设置页的纯逻辑——候选过滤、选项展示、开关启用条件。
 * 不创建浏览器或引擎实例，只用端点描述对象验证。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CoreSourceDescriptor } from '../../components/dsc-core/source-catalog.js'
import {
  canEnableChatProvider,
  chatProviderCandidateLabel,
  chatProviderSupportsModelList,
  normalizeChatProviderModelIds,
  selectChatProviderCandidates,
} from './providerSettings.js'

const source = (
  id: string,
  overrides: Partial<CoreSourceDescriptor> = {}
): CoreSourceDescriptor => ({
  id,
  label: `Endpoint ${id}`,
  format: 'openai-chat',
  baseUrl: `https://${id}.example.test`,
  capabilities: ['text.generate'],
  ...overrides,
})

test('selectChatProviderCandidates 只保留声明 text.generate 的生效 openai-chat 端点并保持顺序', () => {
  const sources = [
    source('gateway'),
    source('anthropic', { format: 'anthropic-messages' }),
    source('models-only', { capabilities: ['models.list'] }),
    source('openai-no-text', { capabilities: [] }),
    source('second', { capabilities: ['models.list', 'text.generate'] }),
  ]
  assert.deepEqual(
    selectChatProviderCandidates(sources).map((item) => item.id),
    ['gateway', 'second']
  )
  assert.deepEqual(selectChatProviderCandidates([]), [])
})

test('selectChatProviderCandidates 对已有注册表视图只读，不修改原数组', () => {
  const sources = [source('gateway')]
  const selected = selectChatProviderCandidates(sources)
  assert.notEqual(selected, sources)
  assert.equal(sources.length, 1)
  assert.equal(selected[0], sources[0])
})

test('chatProviderCandidateLabel 显示 label 与所有者插件；无所有者记录时只显示 label', () => {
  const gateway = source('gateway', { label: 'Gateway' })
  assert.equal(
    chatProviderCandidateLabel(gateway, { gateway: ['dsc-provider-switch'] }),
    'Gateway (dsc-provider-switch)'
  )
  assert.equal(
    chatProviderCandidateLabel(gateway, { gateway: ['first-owner', 'second-owner'] }),
    'Gateway (first-owner, second-owner)'
  )
  assert.equal(chatProviderCandidateLabel(gateway, { gateway: [''] }), 'Gateway')
  assert.equal(chatProviderCandidateLabel(gateway, {}), 'Gateway')
  assert.equal(chatProviderCandidateLabel(gateway, undefined), 'Gateway')
})

test('canEnableChatProvider 要求已选端点仍在候选中且模型 trim 后非空', () => {
  const candidates = [{ id: 'gateway' }]
  assert.equal(canEnableChatProvider('gateway', 'gpt-x', candidates), true)
  assert.equal(canEnableChatProvider(' gateway ', ' gpt-x ', candidates), true)
  assert.equal(canEnableChatProvider('', 'gpt-x', candidates), false)
  assert.equal(canEnableChatProvider('   ', 'gpt-x', candidates), false)
  assert.equal(canEnableChatProvider('gateway', '', candidates), false)
  assert.equal(canEnableChatProvider('gateway', '   ', candidates), false)
  assert.equal(canEnableChatProvider('missing', 'gpt-x', candidates), false)
  assert.equal(canEnableChatProvider('gateway', 'gpt-x', []), false)
})

test('chatProviderSupportsModelList 只在端点声明 models.list 时可读取模型列表', () => {
  assert.equal(chatProviderSupportsModelList({ capabilities: ['text.generate', 'models.list'] }), true)
  assert.equal(chatProviderSupportsModelList({ capabilities: ['text.generate'] }), false)
  assert.equal(chatProviderSupportsModelList({ capabilities: [] }), false)
  assert.equal(chatProviderSupportsModelList(null), false)
  assert.equal(chatProviderSupportsModelList(undefined), false)
})

test('normalizeChatProviderModelIds 去空白、去空项并按首次出现去重且保持顺序', () => {
  assert.deepEqual(
    normalizeChatProviderModelIds([
      { id: ' model-b ' },
      { id: '' },
      { id: 'model-a' },
      { id: 'model-b' },
      { id: '   ' },
      { id: 'model-c' },
    ]),
    ['model-b', 'model-a', 'model-c']
  )
  assert.deepEqual(normalizeChatProviderModelIds([]), [])
})
