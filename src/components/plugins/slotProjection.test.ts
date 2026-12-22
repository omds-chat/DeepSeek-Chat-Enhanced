/**
 * 离线用例：非页面型槽位投影。
 * 夹具是直接交给投影函数的登记表与插件视图，不启动引擎、不加载界面。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PluginStateView, SlotEntry } from '../dsc-plugin-engine/index.js'
import type { Translate } from './pluginPageText.js'
import {
  composerNoticeRows,
  composerToolbarRows,
  conversationHeaderActionRows,
  menuRows,
  messageActionRows,
  messageCardRows,
  messageUserActionRows,
  noticeText,
  overlayNoticeGroups,
  settingsPages,
} from './slotProjection.js'

type TranslationCall = {
  readonly key: string
  readonly params: Parameters<Translate>[1]
}

const createTranslator =
  (calls: TranslationCall[]): Translate =>
  (key, params) => {
    calls.push({ key, params })
    return `t:${key}`
  }

const plugin = (id: string, name: string): PluginStateView => ({
  id,
  name,
  version: '1.0.0',
  state: 'active',
  source: null,
  sourceType: 'inner',
  sourceVerdict: 'unknown',
  sourceVerdictReason: null,
  enabled: true,
  dependencies: [],
  capabilities: [],
  mounts: [],
  slots: [],
})

test('空登记表下各投影返回空数组且不调用翻译', () => {
  const calls: TranslationCall[] = []
  const t = createTranslator(calls)
  assert.deepEqual(settingsPages([], [], t), [])
  assert.deepEqual(composerToolbarRows([], t), [])
  assert.deepEqual(composerNoticeRows([], t), [])
  assert.deepEqual(overlayNoticeGroups([], [], t), [])
  assert.deepEqual(messageActionRows([], t), [])
  assert.deepEqual(messageUserActionRows([], t), [])
  assert.deepEqual(conversationHeaderActionRows([], t), [])
  assert.deepEqual(messageCardRows([], t, 'assistant'), [])
  assert.deepEqual(menuRows([], 'message', t), [])
  assert.deepEqual(menuRows([], 'session', t), [])
  assert.deepEqual(calls, [])
})

test('noticeText：textKey 优先调用 t，空串仍按字符串分支翻译，直给 text 不参与', () => {
  const calls: TranslationCall[] = []
  const t = createTranslator(calls)
  assert.equal(
    noticeText({ textKey: 'fixture.notice.title', text: '不采用的直给文案' }, t),
    't:fixture.notice.title'
  )
  assert.equal(noticeText({ textKey: '', text: '不采用的直给文案' }, t), 't:')
  assert.deepEqual(calls, [
    { key: 'fixture.notice.title', params: undefined },
    { key: '', params: undefined },
  ])
})

test('noticeText：无字符串 textKey 时原样返回 text，皆无或 undefined 时返回空串且不调用 t', () => {
  const calls: TranslationCall[] = []
  const t = createTranslator(calls)
  assert.equal(
    noticeText({ text: '  保留 <b> 标签与两侧空白  ' }, t),
    '  保留 <b> 标签与两侧空白  '
  )
  assert.equal(
    noticeText({ textKey: undefined, text: '显式 undefined 的键' }, t),
    '显式 undefined 的键'
  )
  assert.equal(noticeText({ text: '' }, t), '')
  assert.equal(noticeText({ textKey: undefined, text: undefined }, t), '')
  assert.equal(noticeText({}, t), '')
  assert.equal(noticeText({ textKey: undefined }, t), '')
  assert.deepEqual(calls, [])
})

test('settingsPages：按 settings.page 顺序投影，跳过错配描述，解析标题与插件名', () => {
  const calls: TranslationCall[] = []
  const t = createTranslator(calls)
  const plugins: readonly PluginStateView[] = [
    plugin('dsc-alpha', '甲插件'),
    plugin('dsc-beta', '乙插件'),
  ]
  const entries: readonly SlotEntry[] = [
    {
      pluginId: 'dsc-alpha',
      slot: 'settings.page',
      id: 'preferences',
      descriptor: {
        slot: 'settings.page',
        id: 'preferences',
        titleKey: 'fixture.page.preferences',
        title: '被文案键覆盖的标题',
        blocks: [{ id: 'body', type: 'text', text: '正文' }],
      },
    },
    {
      pluginId: 'dsc-alpha',
      slot: 'composer.toolbar',
      id: 'not-a-page',
      descriptor: {
        slot: 'composer.toolbar',
        id: 'not-a-page',
        label: '不是设置页',
        actionKey: 'run',
      },
    },
    {
      pluginId: 'dsc-beta',
      slot: 'settings.page',
      id: 'display',
      descriptor: {
        slot: 'settings.page',
        id: 'display',
        title: '显示设置',
        blocks: [{ id: 'body', type: 'text', text: '正文' }],
      },
    },
    {
      pluginId: 'dsc-alpha',
      slot: 'settings.page',
      id: 'wrong-descriptor',
      descriptor: {
        slot: 'menu.item',
        id: 'wrong-descriptor',
        target: 'message',
        label: '错配描述',
        actionKey: 'wrong',
      },
    },
    {
      pluginId: 'dsc-missing',
      slot: 'settings.page',
      id: 'orphan',
      descriptor: {
        slot: 'settings.page',
        id: 'orphan',
        blocks: [{ id: 'body', type: 'text', text: '正文' }],
      },
    },
    {
      pluginId: 'dsc-alpha',
      slot: 'composer.toolbar',
      id: 'wrong-entry',
      descriptor: {
        slot: 'settings.page',
        id: 'wrong-entry',
        title: '入口槽位不是设置页',
        blocks: [{ id: 'body', type: 'text', text: '正文' }],
      },
    },
  ]
  assert.deepEqual(settingsPages(entries, plugins, t), [
    {
      key: 'dsc-alpha/preferences',
      pluginId: 'dsc-alpha',
      id: 'preferences',
      title: 't:fixture.page.preferences',
      pluginName: '甲插件',
    },
    {
      key: 'dsc-beta/display',
      pluginId: 'dsc-beta',
      id: 'display',
      title: '显示设置',
      pluginName: '乙插件',
    },
    {
      key: 'dsc-missing/orphan',
      pluginId: 'dsc-missing',
      id: 'orphan',
      title: 'orphan',
      pluginName: 'dsc-missing',
    },
  ])
  assert.deepEqual(calls, [{ key: 'fixture.page.preferences', params: undefined }])
})

test('composerToolbarRows：保持顺序，跳过错配描述，labelKey 优先再取 label 或条目 id', () => {
  const calls: TranslationCall[] = []
  const t = createTranslator(calls)
  const entries: readonly SlotEntry[] = [
    {
      pluginId: 'dsc-alpha',
      slot: 'composer.toolbar',
      id: 'translate-action',
      descriptor: {
        slot: 'composer.toolbar',
        id: 'translate-action',
        labelKey: 'fixture.toolbar.translate',
        label: '被文案键覆盖的按钮',
        actionKey: 'translate',
      },
    },
    {
      pluginId: 'dsc-beta',
      slot: 'settings.page',
      id: 'not-a-toolbar',
      descriptor: {
        slot: 'settings.page',
        id: 'not-a-toolbar',
        blocks: [{ id: 'body', type: 'text', text: '正文' }],
      },
    },
    {
      pluginId: 'dsc-beta',
      slot: 'composer.toolbar',
      id: 'plain-action',
      descriptor: {
        slot: 'composer.toolbar',
        id: 'plain-action',
        label: '纯文本按钮',
        actionKey: 'plain',
      },
    },
    {
      pluginId: 'dsc-alpha',
      slot: 'composer.toolbar',
      id: 'fallback-action',
      descriptor: { slot: 'composer.toolbar', id: 'fallback-action', actionKey: 'fallback' },
    },
    {
      pluginId: 'dsc-gamma',
      slot: 'composer.toolbar',
      id: 'wrong-descriptor',
      descriptor: {
        slot: 'composer.notice',
        id: 'wrong-descriptor',
        tone: 'info',
        text: '不应出现',
      },
    },
  ]
  assert.deepEqual(composerToolbarRows(entries, t), [
    {
      key: 'dsc-alpha/translate-action',
      pluginId: 'dsc-alpha',
      id: 'translate-action',
      actionKey: 'translate',
      label: 't:fixture.toolbar.translate',
      side: 'right',
    },
    {
      key: 'dsc-beta/plain-action',
      pluginId: 'dsc-beta',
      id: 'plain-action',
      actionKey: 'plain',
      label: '纯文本按钮',
      side: 'right',
    },
    {
      key: 'dsc-alpha/fallback-action',
      pluginId: 'dsc-alpha',
      id: 'fallback-action',
      actionKey: 'fallback',
      label: 'fallback-action',
      side: 'right',
    },
  ])
  assert.deepEqual(calls, [{ key: 'fixture.toolbar.translate', params: undefined }])
})

test('composerNoticeRows：保留顺序，tone 映射为 level，textKey 优先并跳过错配描述', () => {
  const calls: TranslationCall[] = []
  const t = createTranslator(calls)
  const entries: readonly SlotEntry[] = [
    {
      pluginId: 'dsc-alpha',
      slot: 'composer.notice',
      id: 'first',
      descriptor: {
        slot: 'composer.notice',
        id: 'first',
        tone: 'warning',
        textKey: 'fixture.notice.first',
        text: '不采用的直给文案',
      },
    },
    {
      pluginId: 'dsc-beta',
      slot: 'composer.toolbar',
      id: 'not-a-notice',
      descriptor: {
        slot: 'composer.toolbar',
        id: 'not-a-notice',
        label: '工具条按钮',
        actionKey: 'run',
      },
    },
    {
      pluginId: 'dsc-beta',
      slot: 'composer.notice',
      id: 'second',
      descriptor: { slot: 'composer.notice', id: 'second', tone: 'info', text: '直接显示文案' },
    },
    {
      pluginId: 'dsc-alpha',
      slot: 'composer.notice',
      id: 'wrong-descriptor',
      descriptor: {
        slot: 'overlay.notice',
        id: 'wrong-descriptor',
        level: 'error',
        textKey: 'fixture.notice.should-not-translate',
      },
    },
    {
      pluginId: 'dsc-gamma',
      slot: 'composer.notice',
      id: 'third',
      descriptor: { slot: 'composer.notice', id: 'third', tone: 'error' },
    },
    {
      pluginId: 'dsc-wrong-entry',
      slot: 'overlay.notice',
      id: 'wrong-entry',
      descriptor: { slot: 'composer.notice', id: 'wrong-entry', tone: 'info', text: '不应出现' },
    },
  ]
  assert.deepEqual(composerNoticeRows(entries, t), [
    {
      key: 'dsc-alpha/first',
      pluginId: 'dsc-alpha',
      id: 'first',
      level: 'warning',
      text: 't:fixture.notice.first',
    },
    {
      key: 'dsc-beta/second',
      pluginId: 'dsc-beta',
      id: 'second',
      level: 'info',
      text: '直接显示文案',
    },
    {
      key: 'dsc-gamma/third',
      pluginId: 'dsc-gamma',
      id: 'third',
      level: 'error',
      text: '',
    },
  ])
  assert.deepEqual(calls, [{ key: 'fixture.notice.first', params: undefined }])
})

test('overlayNoticeGroups：按插件首现顺序聚合，保留组内顺序，补全或回退插件名且不改输入', () => {
  const calls: TranslationCall[] = []
  const t = createTranslator(calls)
  const plugins: readonly PluginStateView[] = [
    plugin('dsc-middle', '中插件'),
    plugin('dsc-alpha', '甲插件'),
  ]
  const entries: readonly SlotEntry[] = [
    {
      pluginId: 'dsc-zeta',
      slot: 'overlay.notice',
      id: 'z-1',
      descriptor: {
        slot: 'overlay.notice',
        id: 'z-1',
        level: 'warning',
        textKey: 'fixture.overlay.z1',
        text: '不采用的直给文案',
      },
    },
    {
      pluginId: 'dsc-alpha',
      slot: 'overlay.notice',
      id: 'a-1',
      descriptor: { slot: 'overlay.notice', id: 'a-1', level: 'info', text: '甲的直给文案' },
    },
    {
      pluginId: 'dsc-unrelated',
      slot: 'composer.notice',
      id: 'not-an-overlay',
      descriptor: {
        slot: 'composer.notice',
        id: 'not-an-overlay',
        tone: 'info',
        textKey: 'fixture.overlay.should-not-translate',
      },
    },
    {
      pluginId: 'dsc-zeta',
      slot: 'overlay.notice',
      id: 'z-2',
      descriptor: { slot: 'overlay.notice', id: 'z-2', level: 'error', text: 'zeta 的直给文案' },
    },
    {
      pluginId: 'dsc-ghost',
      slot: 'overlay.notice',
      id: 'wrong-descriptor',
      descriptor: {
        slot: 'composer.notice',
        id: 'wrong-descriptor',
        tone: 'info',
        textKey: 'fixture.overlay.ghost',
      },
    },
    {
      pluginId: 'dsc-middle',
      slot: 'overlay.notice',
      id: 'm-1',
      descriptor: { slot: 'overlay.notice', id: 'm-1', level: 'info' },
    },
    {
      pluginId: 'dsc-alpha',
      slot: 'overlay.notice',
      id: 'a-2',
      descriptor: {
        slot: 'overlay.notice',
        id: 'a-2',
        level: 'warning',
        textKey: 'fixture.overlay.a2',
      },
    },
    {
      pluginId: 'dsc-wrong-entry',
      slot: 'composer.notice',
      id: 'wrong-entry',
      descriptor: {
        slot: 'overlay.notice',
        id: 'wrong-entry',
        level: 'error',
        textKey: 'fixture.overlay.wrong-entry',
      },
    },
  ]
  const snapshot = structuredClone(entries)
  assert.deepEqual(overlayNoticeGroups(entries, plugins, t), [
    {
      pluginId: 'dsc-zeta',
      pluginName: 'dsc-zeta',
      items: [
        {
          key: 'dsc-zeta/z-1',
          pluginId: 'dsc-zeta',
          id: 'z-1',
          level: 'warning',
          text: 't:fixture.overlay.z1',
        },
        {
          key: 'dsc-zeta/z-2',
          pluginId: 'dsc-zeta',
          id: 'z-2',
          level: 'error',
          text: 'zeta 的直给文案',
        },
      ],
    },
    {
      pluginId: 'dsc-alpha',
      pluginName: '甲插件',
      items: [
        {
          key: 'dsc-alpha/a-1',
          pluginId: 'dsc-alpha',
          id: 'a-1',
          level: 'info',
          text: '甲的直给文案',
        },
        {
          key: 'dsc-alpha/a-2',
          pluginId: 'dsc-alpha',
          id: 'a-2',
          level: 'warning',
          text: 't:fixture.overlay.a2',
        },
      ],
    },
    {
      pluginId: 'dsc-middle',
      pluginName: '中插件',
      items: [
        { key: 'dsc-middle/m-1', pluginId: 'dsc-middle', id: 'm-1', level: 'info', text: '' },
      ],
    },
  ])
  assert.deepEqual(calls, [
    { key: 'fixture.overlay.z1', params: undefined },
    { key: 'fixture.overlay.a2', params: undefined },
  ])
  assert.deepEqual(entries, snapshot)
})

test('messageActionRows：按登记顺序展开 items，生成含条目的键并解析动作标签', () => {
  const calls: TranslationCall[] = []
  const t = createTranslator(calls)
  const entries: readonly SlotEntry[] = [
    {
      pluginId: 'dsc-alpha',
      slot: 'message.actions',
      id: 'primary-tools',
      descriptor: {
        slot: 'message.actions',
        id: 'primary-tools',
        items: [
          { key: 'copy', labelKey: 'fixture.action.copy', label: '被文案键覆盖的标签' },
          { key: 'plain', label: '直接标签' },
          { key: 'bare' },
        ],
      },
    },
    {
      pluginId: 'dsc-beta',
      slot: 'composer.toolbar',
      id: 'not-message-actions',
      descriptor: {
        slot: 'composer.toolbar',
        id: 'not-message-actions',
        label: '工具条按钮',
        actionKey: 'run',
      },
    },
    {
      pluginId: 'dsc-beta',
      slot: 'message.actions',
      id: 'more',
      descriptor: {
        slot: 'message.actions',
        id: 'more',
        items: [
          { key: 'retry', label: '重试' },
          {
            key: 'fallbackKey',
            labelKey: 'fixture.action.fallbackKey',
            label: '被文案键覆盖的标签',
          },
        ],
      },
    },
    {
      pluginId: 'dsc-alpha',
      slot: 'message.actions',
      id: 'empty-items',
      descriptor: { slot: 'message.actions', id: 'empty-items', items: [] },
    },
    {
      pluginId: 'dsc-alpha',
      slot: 'message.actions',
      id: 'wrong-descriptor',
      descriptor: {
        slot: 'composer.toolbar',
        id: 'wrong-descriptor',
        labelKey: 'fixture.action.should-not-translate',
        label: '不应出现',
        actionKey: 'wrong',
      },
    },
    {
      pluginId: 'dsc-beta',
      slot: 'overlay.notice',
      id: 'wrong-entry',
      descriptor: {
        slot: 'message.actions',
        id: 'wrong-entry',
        items: [{ key: 'hidden', label: '不应出现' }],
      },
    },
  ]
  assert.deepEqual(messageActionRows(entries, t), [
    {
      key: 'dsc-alpha/primary-tools/copy',
      pluginId: 'dsc-alpha',
      id: 'primary-tools',
      actionId: 'copy',
      label: 't:fixture.action.copy',
    },
    {
      key: 'dsc-alpha/primary-tools/plain',
      pluginId: 'dsc-alpha',
      id: 'primary-tools',
      actionId: 'plain',
      label: '直接标签',
    },
    {
      key: 'dsc-alpha/primary-tools/bare',
      pluginId: 'dsc-alpha',
      id: 'primary-tools',
      actionId: 'bare',
      label: 'bare',
    },
    {
      key: 'dsc-beta/more/retry',
      pluginId: 'dsc-beta',
      id: 'more',
      actionId: 'retry',
      label: '重试',
    },
    {
      key: 'dsc-beta/more/fallbackKey',
      pluginId: 'dsc-beta',
      id: 'more',
      actionId: 'fallbackKey',
      label: 't:fixture.action.fallbackKey',
    },
  ])
  assert.deepEqual(calls, [
    { key: 'fixture.action.copy', params: undefined },
    { key: 'fixture.action.fallbackKey', params: undefined },
  ])
})

test('messageActionRows：items 为空的登记项不产生行也不触发翻译', () => {
  const calls: TranslationCall[] = []
  const t = createTranslator(calls)
  const entries: readonly SlotEntry[] = [
    {
      pluginId: 'dsc-alpha',
      slot: 'message.actions',
      id: 'empty',
      descriptor: { slot: 'message.actions', id: 'empty', items: [] },
    },
  ]
  assert.deepEqual(messageActionRows(entries, t), [])
  assert.deepEqual(calls, [])
})

test('menuRows：按目标面过滤并保留顺序，解析标签、动作键与跨插件键', () => {
  const entries: readonly SlotEntry[] = [
    {
      pluginId: 'dsc-alpha',
      slot: 'menu.item',
      id: 'msg-key',
      descriptor: {
        slot: 'menu.item',
        id: 'msg-key',
        target: 'message',
        labelKey: 'fixture.menu.messageKey',
        label: '被文案键覆盖的消息项',
        actionKey: 'messageKeyAction',
      },
    },
    {
      pluginId: 'dsc-beta',
      slot: 'menu.item',
      id: 'sess-plain',
      descriptor: {
        slot: 'menu.item',
        id: 'sess-plain',
        target: 'session',
        label: '会话直给标签',
        actionKey: 'sessionPlainAction',
      },
    },
    {
      pluginId: 'dsc-alpha',
      slot: 'menu.item',
      id: 'msg-plain',
      descriptor: {
        slot: 'menu.item',
        id: 'msg-plain',
        target: 'message',
        label: '消息直给标签',
        actionKey: 'messagePlainAction',
      },
    },
    {
      pluginId: 'dsc-gamma',
      slot: 'menu.item',
      id: 'sess-key',
      descriptor: {
        slot: 'menu.item',
        id: 'sess-key',
        target: 'session',
        labelKey: 'fixture.menu.sessionKey',
        label: '被文案键覆盖的会话项',
        actionKey: 'sessionKeyAction',
      },
    },
    {
      pluginId: 'dsc-alpha',
      slot: 'menu.item',
      id: 'msg-bare',
      descriptor: {
        slot: 'menu.item',
        id: 'msg-bare',
        target: 'message',
        actionKey: 'messageBareAction',
      },
    },
    {
      pluginId: 'dsc-delta',
      slot: 'menu.item',
      id: 'sess-bare',
      descriptor: {
        slot: 'menu.item',
        id: 'sess-bare',
        target: 'session',
        actionKey: 'sessionBareAction',
      },
    },
    {
      pluginId: 'dsc-mismatch',
      slot: 'menu.item',
      id: 'wrong-descriptor',
      descriptor: {
        slot: 'composer.toolbar',
        id: 'wrong-descriptor',
        labelKey: 'fixture.menu.should-not-translate',
        label: '不应出现',
        actionKey: 'wrong',
      },
    },
    {
      pluginId: 'dsc-wrong-entry',
      slot: 'composer.toolbar',
      id: 'wrong-entry',
      descriptor: {
        slot: 'menu.item',
        id: 'wrong-entry',
        target: 'message',
        label: '不应出现',
        actionKey: 'wrongEntry',
      },
    },
  ]
  const messageCalls: TranslationCall[] = []
  assert.deepEqual(menuRows(entries, 'message', createTranslator(messageCalls)), [
    {
      key: 'dsc-alpha/msg-key',
      pluginId: 'dsc-alpha',
      id: 'msg-key',
      actionKey: 'messageKeyAction',
      label: 't:fixture.menu.messageKey',
    },
    {
      key: 'dsc-alpha/msg-plain',
      pluginId: 'dsc-alpha',
      id: 'msg-plain',
      actionKey: 'messagePlainAction',
      label: '消息直给标签',
    },
    {
      key: 'dsc-alpha/msg-bare',
      pluginId: 'dsc-alpha',
      id: 'msg-bare',
      actionKey: 'messageBareAction',
      label: 'msg-bare',
    },
  ])
  assert.deepEqual(messageCalls, [{ key: 'fixture.menu.messageKey', params: undefined }])
  const sessionCalls: TranslationCall[] = []
  assert.deepEqual(menuRows(entries, 'session', createTranslator(sessionCalls)), [
    {
      key: 'dsc-beta/sess-plain',
      pluginId: 'dsc-beta',
      id: 'sess-plain',
      actionKey: 'sessionPlainAction',
      label: '会话直给标签',
    },
    {
      key: 'dsc-gamma/sess-key',
      pluginId: 'dsc-gamma',
      id: 'sess-key',
      actionKey: 'sessionKeyAction',
      label: 't:fixture.menu.sessionKey',
    },
    {
      key: 'dsc-delta/sess-bare',
      pluginId: 'dsc-delta',
      id: 'sess-bare',
      actionKey: 'sessionBareAction',
      label: 'sess-bare',
    },
  ])
  assert.deepEqual(sessionCalls, [{ key: 'fixture.menu.sessionKey', params: undefined }])
})

test('messageActionRows 按角色派发, 缺省 key 只出现在助手消息', () => {
  const t = createTranslator([])
  const entries: readonly SlotEntry[] = [
    {
      pluginId: 'dsc-alpha',
      slot: 'message.actions',
      id: 'legacy',
      descriptor: {
        slot: 'message.actions',
        id: 'legacy',
        items: [{ key: 'copy', label: 'Copy' }],
      },
    },
    {
      pluginId: 'dsc-beta',
      slot: 'message.actions',
      id: 'user-only',
      descriptor: {
        slot: 'message.actions',
        id: 'user-only',
        key: 'user',
        items: [{ key: 'edit', label: 'Edit' }],
      },
    },
  ]
  assert.deepEqual(
    messageActionRows(entries, t, 'assistant').map((row) => row.actionId),
    ['copy']
  )
  assert.deepEqual(
    messageActionRows(entries, t, 'user').map((row) => row.actionId),
    ['edit']
  )
})

test('composerToolbarRows 按 side 分流, 缺省 right', () => {
  const t = createTranslator([])
  const entries: readonly SlotEntry[] = [
    {
      pluginId: 'dsc-alpha',
      slot: 'composer.toolbar',
      id: 'left-tool',
      descriptor: {
        slot: 'composer.toolbar',
        id: 'left-tool',
        label: 'Left',
        actionKey: 'left',
        side: 'left',
      },
    },
    {
      pluginId: 'dsc-alpha',
      slot: 'composer.toolbar',
      id: 'default-tool',
      descriptor: {
        slot: 'composer.toolbar',
        id: 'default-tool',
        label: 'Default',
        actionKey: 'default',
      },
    },
  ]
  assert.deepEqual(
    composerToolbarRows(entries, t, undefined, 'left').map((row) => row.id),
    ['left-tool']
  )
  assert.deepEqual(
    composerToolbarRows(entries, t, undefined, 'right').map((row) => row.id),
    ['default-tool']
  )
})

test('新槽位投影与 when 过滤', () => {
  const t = createTranslator([])
  const entries: readonly SlotEntry[] = [
    {
      pluginId: 'dsc-alpha',
      slot: 'message.user-actions',
      id: 'user-tools',
      descriptor: {
        slot: 'message.user-actions',
        id: 'user-tools',
        items: [{ key: 'cite', label: 'Cite' }],
      },
    },
    {
      pluginId: 'dsc-alpha',
      slot: 'conversation.header.actions',
      id: 'export',
      descriptor: {
        slot: 'conversation.header.actions',
        id: 'export',
        label: 'Export',
        actionKey: 'export',
        when: 'idle',
      },
    },
    {
      pluginId: 'dsc-alpha',
      slot: 'message.card',
      id: 'note',
      descriptor: {
        slot: 'message.card',
        id: 'note',
        key: 'assistant',
        title: 'Note',
        text: 'Body',
        items: [{ key: 'open', label: 'Open' }],
      },
    },
  ]
  const idle = { hasSession: true, generating: false }
  const generating = { hasSession: true, generating: true }
  assert.equal(messageUserActionRows(entries, t, idle)[0]?.actionId, 'cite')
  assert.equal(conversationHeaderActionRows(entries, t, idle)[0]?.id, 'export')
  assert.deepEqual(conversationHeaderActionRows(entries, t, generating), [])
  assert.equal(messageCardRows(entries, t, 'assistant', idle)[0]?.title, 'Note')
  assert.deepEqual(messageCardRows(entries, t, 'user', idle), [])
})

