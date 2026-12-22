import {
  SETTING_KEY_PATTERN,
  checkSettingDescriptor,
  checkLabel,
  type SettingFieldDescriptor,
  type SettingValue,
} from './pluginSettings.js'
import { isTranslationKey } from '../../i18n/index.js'
import type { SlotDocumentHandler } from './pluginDocuments.js'

/**
 * 插件 UI 槽位(ui:slot)的引擎侧实现。
 * 槽位是宿主界面上的一类登记位置, 位置数量与能力数量解耦: 能力只给一个 ui:slot,
 * 具体位置由封闭的 slot 枚举界定, 清单再以 slots 白名单逐位置授权。
 * 插件在激活期用 context.ui.registerSlot(slot, descriptor) 登记一份声明式描述, 宿主据此渲染;
 * 与 settings:surface 同法, 插件只交描述、不交控件, 渲染、i18n 与样式全部归宿主。
 * 数据模型以登记描述作为缺省; 插件用 context.ui.onSlotData 登记处理器后,
 * 宿主在页面进入/动作刷新, 或位置型与派发型表面实际渲染且可见时索取当前模型, null 表示沿用登记描述。
 * 槽位动作经 context.ui.onSlotAction 同步回调, 文档通道经 context.ui.onSlotDocument 异步存取。
 */

/** 槽位枚举: nav.panel 是侧边栏导航行 + 主区整页 */
export const SLOT_NAV_PANEL = 'nav.panel'
/** 槽位枚举: conversation.tabs 是会话视图标签栏里的一个标签 + 主区整页 */
export const SLOT_CONVERSATION_TABS = 'conversation.tabs'
/** 槽位枚举: settings.page 是系统设置里插件自有的一个设置页 */
export const SLOT_SETTINGS_PAGE = 'settings.page'
/** 槽位枚举: session.panel.section 是会话右栏面板里带标题的一段 */
export const SLOT_SESSION_PANEL_SECTION = 'session.panel.section'
/** 槽位枚举: nav.side 是会话右栏的一个可切换标签页 */
export const SLOT_NAV_SIDE = 'nav.side'
/** 槽位枚举: composer.toolbar 是输入框下方工具条里的一个按钮 */
export const SLOT_COMPOSER_TOOLBAR = 'composer.toolbar'
/** 槽位枚举: composer.notice 是输入框上方的一条通知 */
export const SLOT_COMPOSER_NOTICE = 'composer.notice'
/** 槽位枚举: overlay.notice 是全局面板通知栈里的一条通知 */
export const SLOT_OVERLAY_NOTICE = 'overlay.notice'
/** 槽位枚举: message.actions 是消息底部操作行里的一组按钮, 按消息角色派发 */
export const SLOT_MESSAGE_ACTIONS = 'message.actions'
/** 槽位枚举: menu.item 是右键菜单里的一项 */
export const SLOT_MENU_ITEM = 'menu.item'
/** 槽位枚举: message.user-actions 是用户消息底部操作行里的一组按钮 */
export const SLOT_MESSAGE_USER_ACTIONS = 'message.user-actions'
/** 槽位枚举: conversation.header.actions 是会话页头里的动作按钮 */
export const SLOT_CONVERSATION_HEADER_ACTIONS = 'conversation.header.actions'
/** 槽位枚举: message.card 是挂在对应角色消息上的受限卡片 */
export const SLOT_MESSAGE_CARD = 'message.card'

/** 面板入口型槽位: 各自给插件页面一个全局入口(侧边栏导航行、会话标签栏、设置分组) */
export type PanelEntrySlotName =
  | typeof SLOT_NAV_PANEL
  | typeof SLOT_CONVERSATION_TABS
  | typeof SLOT_SETTINGS_PAGE

/**
 * 页面型槽位: 描述复用区块模型。
 * 面板入口型渲染整页, 另外两个落在会话右栏: 段落给一段带标题的内容, 标签给一个可切换页。
 */
export type PageSlotName =
  | PanelEntrySlotName
  | typeof SLOT_SESSION_PANEL_SECTION
  | typeof SLOT_NAV_SIDE

/** 槽位名; 封闭词表, 未知名在登记期按 unknown-slot 拒绝 */
export type SlotName =
  | PageSlotName
  | typeof SLOT_COMPOSER_TOOLBAR
  | typeof SLOT_COMPOSER_NOTICE
  | typeof SLOT_OVERLAY_NOTICE
  | typeof SLOT_MESSAGE_ACTIONS
  | typeof SLOT_MENU_ITEM
  | typeof SLOT_MESSAGE_USER_ACTIONS
  | typeof SLOT_CONVERSATION_HEADER_ACTIONS
  | typeof SLOT_MESSAGE_CARD

/** 全部槽位; 宿主渲染与清单校验共用同一份枚举 */
export const SLOT_NAMES: readonly SlotName[] = [
  SLOT_NAV_PANEL,
  SLOT_CONVERSATION_TABS,
  SLOT_SETTINGS_PAGE,
  SLOT_SESSION_PANEL_SECTION,
  SLOT_NAV_SIDE,
  SLOT_COMPOSER_TOOLBAR,
  SLOT_COMPOSER_NOTICE,
  SLOT_OVERLAY_NOTICE,
  SLOT_MESSAGE_ACTIONS,
  SLOT_MENU_ITEM,
  SLOT_MESSAGE_USER_ACTIONS,
  SLOT_CONVERSATION_HEADER_ACTIONS,
  SLOT_MESSAGE_CARD,
]

/** 槽位登记形态: add 列表追加, dispatch 按派发键取条目, takeover 本轮目录不开放 */
export type SlotKind = 'add' | 'dispatch' | 'takeover'

/** 槽位作用域: root 无会话时仍可出现, session 仅当前有活动会话时投影 */
export type SlotScope = 'root' | 'session'

/** 替换风险: 写入目录供校验与文档披露; 本轮不开放 replace */
export type SlotReplaceRisk = 'none' | 'shadows-shipped-ui'

/** 封闭 when 词表; 插件不交函数, 由宿主按当前会话、生成状态与消息角色求值 */
export type SlotWhen =
  | 'always'
  | 'has-session'
  | 'no-session'
  | 'idle'
  | 'generating'
  | 'assistant-message'
  | 'user-message'
  | 'last-message'

export const SLOT_WHEN_VALUES: readonly SlotWhen[] = [
  'always',
  'has-session',
  'no-session',
  'idle',
  'generating',
  'assistant-message',
  'user-message',
  'last-message',
]

/** 根作用域槽位只按有无活动会话过滤, 不依赖生成或消息状态 */
const ROOT_SLOT_WHEN: readonly SlotWhen[] = ['always', 'has-session', 'no-session']
/** 会话作用域非消息槽位按会话与生成状态过滤, 不接收消息角色条件 */
const SESSION_SLOT_WHEN: readonly SlotWhen[] = ['always', 'has-session', 'idle', 'generating']
/** 消息槽位在会话作用域基础上再允许按消息角色与末轮过滤 */
const MESSAGE_ROLE_WHEN: readonly SlotWhen[] = ['assistant-message', 'user-message', 'last-message']
const MESSAGE_SLOT_WHEN: readonly SlotWhen[] = [...SESSION_SLOT_WHEN, ...MESSAGE_ROLE_WHEN]

/** 一条槽位预设: 插件只能按该预设登记, 不能改 kind、scope、replaceRisk */
export type SlotCatalogEntry = {
  readonly kind: SlotKind
  readonly scope: SlotScope
  readonly replaceRisk: SlotReplaceRisk
  /** 该槽位在登记期允许声明的 when; menu.item 的 target=session 在此基础再收窄 */
  readonly allowedWhen: readonly SlotWhen[]
}

/**
 * 槽位预设目录. 本轮全部开放槽位的 kind 都不是 replace;
 * takeover 保留在类型里, 目录不收录任何 takeover 槽位.
 */
export const SLOT_CATALOG: { readonly [K in SlotName]: SlotCatalogEntry } = {
  'nav.panel': { kind: 'add', scope: 'root', replaceRisk: 'none', allowedWhen: ROOT_SLOT_WHEN },
  'conversation.tabs': { kind: 'add', scope: 'session', replaceRisk: 'none', allowedWhen: SESSION_SLOT_WHEN },
  'settings.page': { kind: 'add', scope: 'root', replaceRisk: 'none', allowedWhen: ROOT_SLOT_WHEN },
  'session.panel.section': { kind: 'add', scope: 'session', replaceRisk: 'none', allowedWhen: SESSION_SLOT_WHEN },
  'nav.side': { kind: 'add', scope: 'session', replaceRisk: 'none', allowedWhen: SESSION_SLOT_WHEN },
  'composer.toolbar': { kind: 'add', scope: 'session', replaceRisk: 'shadows-shipped-ui', allowedWhen: SESSION_SLOT_WHEN },
  'composer.notice': { kind: 'add', scope: 'session', replaceRisk: 'none', allowedWhen: SESSION_SLOT_WHEN },
  'overlay.notice': { kind: 'add', scope: 'root', replaceRisk: 'none', allowedWhen: ROOT_SLOT_WHEN },
  'message.actions': { kind: 'dispatch', scope: 'session', replaceRisk: 'shadows-shipped-ui', allowedWhen: MESSAGE_SLOT_WHEN },
  'menu.item': { kind: 'add', scope: 'session', replaceRisk: 'shadows-shipped-ui', allowedWhen: MESSAGE_SLOT_WHEN },
  'message.user-actions': { kind: 'add', scope: 'session', replaceRisk: 'shadows-shipped-ui', allowedWhen: MESSAGE_SLOT_WHEN },
  'conversation.header.actions': { kind: 'add', scope: 'session', replaceRisk: 'shadows-shipped-ui', allowedWhen: SESSION_SLOT_WHEN },
  'message.card': { kind: 'dispatch', scope: 'session', replaceRisk: 'none', allowedWhen: MESSAGE_SLOT_WHEN },
}

/** 读一个槽位的预设; 槽位名已在枚举内时必有条目 */
export const slotCatalogEntry = (slot: SlotName): SlotCatalogEntry => SLOT_CATALOG[slot]

/** 读一个槽位在登记期允许的 when; menu.item 的 target=session 排除消息角色条件 */
export const slotAllowedWhen = (slot: SlotName, target?: MenuTarget): readonly SlotWhen[] => {
  const allowed = SLOT_CATALOG[slot].allowedWhen
  if (slot !== SLOT_MENU_ITEM || target !== 'session') {
    return allowed
  }
  return allowed.filter((when) => !MESSAGE_ROLE_WHEN.includes(when))
}

/** 位置型与派发型槽位允许 onSlotData 回流同槽位描述; 页面型仍走页面模型 */
export const isRefreshableSlot = (slot: SlotName): boolean => !isPageSlot(slot)

/** 槽位名是否是面板入口型(侧边栏导航行、会话标签栏、设置分组各一个入口) */
export const isPanelEntrySlot = (slot: SlotName): slot is PanelEntrySlotName =>
  slot === SLOT_NAV_PANEL || slot === SLOT_CONVERSATION_TABS || slot === SLOT_SETTINGS_PAGE

/** 槽位名是否是页面型(区块模型); 投影与校验按此分流 */
export const isPageSlot = (slot: SlotName): slot is PageSlotName =>
  isPanelEntrySlot(slot) || slot === SLOT_SESSION_PANEL_SECTION || slot === SLOT_NAV_SIDE

/** 描述是否是页面型; 宿主按此收窄, 只有页面型描述带区块 */
export const isPageDescriptor = (descriptor: SlotDescriptor): descriptor is PageSlotDescriptor =>
  isPageSlot(descriptor.slot)

/** 通知的强度; composer.notice 叫 tone, overlay.notice 叫 level, 取值同一套 */
export type NoticeLevel = 'info' | 'warning' | 'error'

const NOTICE_LEVELS: readonly NoticeLevel[] = ['info', 'warning', 'error']

/** 页面区块的五种类型; 控件形态由宿主按类型渲染, 插件不交控件 */
export type PageBlockType = 'list' | 'form' | 'text' | 'actions' | 'document'

/** 动作按钮描述; actions 区块与 list 区块的逐条动作共用这一形态 */
export type PageActionDescriptor = {
  /** 动作键; 回调时作为 actionId 交给插件 */
  readonly key: string
  readonly labelKey?: string
  readonly label?: string
}

/** list 区块的单个条目 */
export type PageListItemDescriptor = {
  /** 条目键; 逐条动作回调时作为 itemKey 交给插件 */
  readonly key: string
  readonly titleKey?: string
  readonly title?: string
  readonly description?: string
  readonly badgeKey?: string
  readonly badge?: string
}

/** list 区块; 条目数组, 可带一个逐条动作 */
export type PageListBlock = {
  readonly id: string
  readonly type: 'list'
  readonly items: readonly PageListItemDescriptor[]
  readonly itemAction?: PageActionDescriptor
}

/** form 区块; 复用 settings:surface 的五种字段描述, 值的生命周期归宿主表单模型 */
export type PageFormBlock = {
  readonly id: string
  readonly type: 'form'
  readonly fields: readonly SettingFieldDescriptor[]
}

/** text 区块; 静态说明文字 */
export type PageTextBlock = {
  readonly id: string
  readonly type: 'text'
  readonly text: string
}

/** actions 区块; 按钮组 */
export type PageActionsBlock = {
  readonly id: string
  readonly type: 'actions'
  readonly items: readonly PageActionDescriptor[]
}

/**
 * document 区块; 页面描述里只放轻量入口, schema、值与修订号走独立的异步文档通道。
 * labelKey 只能命中宿主字典, label 是插件直给纯文本; 都不给时宿主用通用标题。
 */
export type PageDocumentBlock = {
  readonly id: string
  readonly type: 'document'
  readonly labelKey?: string
  readonly label?: string
}

export type PageBlock =
  | PageListBlock
  | PageFormBlock
  | PageTextBlock
  | PageActionsBlock
  | PageDocumentBlock

/** registerSlot 返回的句柄; 释放函数撤销该登记 */
export type SlotHandle = {
  readonly slot: SlotName
  readonly id: string
  dispose(): void
}

/** 一份槽位描述; slot 决定落点, id 在同一槽位内跨插件唯一 */
export type PageSlotDescriptor = {
  /** 槽位名; 必须在枚举内且已写入清单 slots 白名单 */
  readonly slot: PageSlotName
  /** 页面 id; 同一槽位内不得与其他插件重复, 与插件 id 共同构成入口的键 */
  readonly id: string
  readonly titleKey?: string
  readonly title?: string
  /** 图标键; 由宿主图标查表解析, 未命中时宿主用通用插件图标 */
  readonly iconKey?: string
  /** 排序; 升序, 同值按登记顺序, 未给按 0 */
  readonly order?: number
  /** 排序优先键; 升序, 数值越小越靠前, 未给按 0; 同值再按 order */
  readonly priority?: number
  /** 宿主求值的显示条件; 省略按 always, 不命中不渲染 */
  readonly when?: SlotWhen
  readonly blocks: readonly PageBlock[]
}

/** 位置型与派发型描述共用的可选排序与显示条件 */
type SlotPresetFields = {
  readonly order?: number
  readonly priority?: number
  readonly when?: SlotWhen
}

/** composer.toolbar 描述; 输入框下方工具条的一个按钮, 点击经 ui:slot-action 回调插件 */
export type ComposerToolbarDescriptor = SlotPresetFields & {
  readonly slot: typeof SLOT_COMPOSER_TOOLBAR
  readonly id: string
  readonly labelKey?: string
  readonly label?: string
  /** 工具条左右; 缺省 right, 宿主左右分开渲染 */
  readonly side?: 'left' | 'right'
  /** 动作键; 回调时作为 actionId 交给插件 */
  readonly actionKey: string
}

/** composer.notice 描述; 输入框上方的一条通知, 宿主按 tone 着色 */
export type ComposerNoticeDescriptor = SlotPresetFields & {
  readonly slot: typeof SLOT_COMPOSER_NOTICE
  readonly id: string
  readonly tone: NoticeLevel
  readonly textKey?: string
  readonly text?: string
}

/** overlay.notice 描述; 全局面板通知栈的一条通知, 宿主按 level 着色并按插件分组 */
export type OverlayNoticeDescriptor = SlotPresetFields & {
  readonly slot: typeof SLOT_OVERLAY_NOTICE
  readonly id: string
  readonly level: NoticeLevel
  readonly textKey?: string
  readonly text?: string
}

/** 消息角色派发键; message.actions 缺省 assistant, message.card 必须给出 */
export type MessageDispatchKey = 'user' | 'assistant'

/** message.actions 描述; 按消息角色派发的一组按钮, 回调时条目键是消息 id */
export type MessageActionsDescriptor = SlotPresetFields & {
  readonly slot: typeof SLOT_MESSAGE_ACTIONS
  readonly id: string
  /** 派发键; 省略按 assistant, 允许 user 或 assistant */
  readonly key?: MessageDispatchKey
  readonly items: readonly PageActionDescriptor[]
}

/** message.user-actions 描述; 用户消息底部动作行, 形态同 message.actions 的 items */
export type MessageUserActionsDescriptor = SlotPresetFields & {
  readonly slot: typeof SLOT_MESSAGE_USER_ACTIONS
  readonly id: string
  readonly items: readonly PageActionDescriptor[]
}

/** conversation.header.actions 描述; 会话页头动作, 形态同 composer.toolbar 的文案与动作键 */
export type ConversationHeaderActionsDescriptor = SlotPresetFields & {
  readonly slot: typeof SLOT_CONVERSATION_HEADER_ACTIONS
  readonly id: string
  readonly labelKey?: string
  readonly label?: string
  readonly actionKey: string
}

/** message.card 描述; 按消息角色派发的受限卡片, 不做自由布局 */
export type MessageCardDescriptor = SlotPresetFields & {
  readonly slot: typeof SLOT_MESSAGE_CARD
  readonly id: string
  readonly key: MessageDispatchKey
  readonly titleKey?: string
  readonly title?: string
  readonly textKey?: string
  readonly text?: string
  readonly items?: readonly PageActionDescriptor[]
}

/** menu.item 的目标面: 消息右键与会话右键各一组 */
export type MenuTarget = 'message' | 'session'

/** menu.item 描述; 右键菜单的一项, 点击经 ui:slot-action 回调插件 */
export type MenuItemDescriptor = SlotPresetFields & {
  readonly slot: typeof SLOT_MENU_ITEM
  readonly id: string
  readonly target: MenuTarget
  readonly labelKey?: string
  readonly label?: string
  /** 动作键; 回调时作为 actionId 交给插件 */
  readonly actionKey: string
}

export type SlotDescriptor =
  | PageSlotDescriptor
  | ComposerToolbarDescriptor
  | ComposerNoticeDescriptor
  | OverlayNoticeDescriptor
  | MessageActionsDescriptor
  | MenuItemDescriptor
  | MessageUserActionsDescriptor
  | ConversationHeaderActionsDescriptor
  | MessageCardDescriptor

/**
 * 登记时交给 context.ui.registerSlot 的描述体: 不带 slot 字段。
 * 必须按成员分配后再去掉 slot, 否则联合被折叠成公共字段(只剩 id 与 order), 各槽位专属字段全部丢失。
 */
export type SlotDescriptorBody = SlotDescriptor extends infer T
  ? T extends SlotDescriptor
    ? Omit<T, 'slot'>
    : never
  : never

/** 区块层面的公共问题码; 页面模型与槽位描述共用同一套区块校验 */
type BlockProblem =
  | 'no-blocks'
  | 'too-many-blocks'
  | 'block-not-object'
  | 'invalid-block'
  | 'duplicate-block-id'
  | 'unknown-block-type'
  | 'invalid-item'
  | 'invalid-action'
  | 'invalid-text'
  | 'invalid-form-fields'
  | 'duplicate-field-key'
  | 'invalid-document'

/** 页面描述被拒绝的原因; ui:slot-data 的回流模型按同一口径校验 */
export type PageDescriptorProblem =
  | 'not-object'
  | 'invalid-id'
  | 'invalid-label'
  | BlockProblem
  | 'descriptor-too-large'

/** 页面描述非法; ui:slot-data 回流非法时按此口径记日志 */
export class PluginPageError extends Error {
  constructor(readonly code: PageDescriptorProblem) {
    super('dsc-plugin-engine: page descriptor rejected (' + code + ')')
    this.name = 'PluginPageError'
  }
}

/** 槽位描述被拒绝的原因; 在页面问题码之上加槽位与排序专属的几项 */
export type SlotDescriptorProblem =
  | 'not-object'
  | 'unknown-slot'
  | 'slot-not-granted'
  | 'invalid-kind'
  | 'invalid-scope'
  | 'invalid-replace-risk'
  | 'invalid-id'
  | 'invalid-label'
  | 'invalid-icon-key'
  | 'invalid-order'
  | 'invalid-priority'
  | 'invalid-when'
  | 'invalid-side'
  | 'invalid-key'
  | 'duplicate-id'
  | 'invalid-tone'
  | 'invalid-level'
  | 'invalid-target'
  | 'invalid-action-key'
  | BlockProblem
  | 'descriptor-too-large'

/** 描述非法; registerSlot 抛出, code 是机器可判定的问题码 */
export class PluginSlotError extends Error {
  constructor(readonly code: SlotDescriptorProblem) {
    super('dsc-plugin-engine: slot descriptor rejected (' + code + ')')
    this.name = 'PluginSlotError'
  }
}

/** 槽位 id 与区块 id、条目键、动作键共用 settings 字段键的词表 */
export const PAGE_KEY_PATTERN = SETTING_KEY_PATTERN

/** 描述的规模上限, 口径与 pluginSettings 对齐 */
export const MAX_PAGE_BLOCKS = 64
export const MAX_PAGE_LIST_ITEMS = 200
export const MAX_PAGE_ACTIONS = 8
export const MAX_PAGE_TEXT_LENGTH = 2000
export const MAX_PAGE_DESCRIPTION_LENGTH = 200
/** 图标键的长度上限; 图标键由宿主图标查表解析, 不是文案 */
export const MAX_ICON_KEY_LENGTH = 64
/** 描述序列化后的体积上限 */
const MAX_PAGE_DESCRIPTOR_BYTES = 8 * 1024

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 动作键与文案校验; actions 区块与逐条动作共用 */
const checkPageAction = (
  raw: unknown,
  hasTranslationKey: (key: string) => boolean
): { ok: true; action: PageActionDescriptor } | { ok: false } => {
  if (!isRecord(raw) || typeof raw.key !== 'string' || !PAGE_KEY_PATTERN.test(raw.key)) {
    return { ok: false }
  }
  if (!checkLabel(raw, hasTranslationKey)) {
    return { ok: false }
  }
  return {
    ok: true,
    action:
      typeof raw.labelKey === 'string'
        ? { key: raw.key, labelKey: raw.labelKey }
        : { key: raw.key, label: (raw.label as string).trim() },
  }
}

/** 单个 list 条目校验; 键、标题、说明与徽标逐项收敛 */
const checkPageListItem = (
  raw: unknown,
  hasTranslationKey: (key: string) => boolean
): { ok: true; item: PageListItemDescriptor } | { ok: false } => {
  if (!isRecord(raw) || typeof raw.key !== 'string' || !PAGE_KEY_PATTERN.test(raw.key)) {
    return { ok: false }
  }
  if (!checkLabel(raw, hasTranslationKey, 'title')) {
    return { ok: false }
  }
  const item: {
    key: string
    titleKey?: string
    title?: string
    description?: string
    badgeKey?: string
    badge?: string
  } =
    typeof raw.titleKey === 'string'
      ? { key: raw.key, titleKey: raw.titleKey }
      : { key: raw.key, title: (raw.title as string).trim() }
  if (raw.description !== undefined) {
    if (typeof raw.description !== 'string') {
      return { ok: false }
    }
    const description = raw.description.trim()
    if (description === '' || description.length > MAX_PAGE_DESCRIPTION_LENGTH) {
      return { ok: false }
    }
    item.description = description
  }
  if (raw.badge !== undefined || raw.badgeKey !== undefined) {
    if (!checkLabel(raw, hasTranslationKey, 'badge')) {
      return { ok: false }
    }
    if (typeof raw.badgeKey === 'string') {
      item.badgeKey = raw.badgeKey
    } else {
      item.badge = (raw.badge as string).trim()
    }
  }
  return { ok: true, item }
}

/**
 * 通知正文的校验: textKey 与 text 二选一, 键必须是宿主字典里的键,
 * 直给文案不为空且不超过页面说明文字的上限; 合法返回收敛后的字段。
 */
const checkNoticeText = (
  raw: Record<string, unknown>,
  hasTranslationKey: (key: string) => boolean
): { ok: true; text: { textKey?: string; text?: string } } | { ok: false } => {
  if (typeof raw.textKey === 'string') {
    return hasTranslationKey(raw.textKey)
      ? { ok: true, text: { textKey: raw.textKey } }
      : { ok: false }
  }
  if (typeof raw.text === 'string') {
    const text = raw.text.trim()
    return text !== '' && text.length <= MAX_PAGE_TEXT_LENGTH
      ? { ok: true, text: { text } }
      : { ok: false }
  }
  return { ok: false }
}

/**
 * 校验区块数组; 页面模型与槽位描述共用, 合法返回收敛后的区块, 非法返回问题码。
 * 校验即拒绝: 重复 id、未知区块类型、非法文案都让整份注册失败, 不做部分收编。
 */
const checkPageBlocks = (
  rawBlocks: unknown,
  hasTranslationKey: (key: string) => boolean
): { ok: true; blocks: PageBlock[] } | { ok: false; problem: BlockProblem } => {
  if (!Array.isArray(rawBlocks) || rawBlocks.length === 0) {
    return { ok: false, problem: 'no-blocks' }
  }
  if (rawBlocks.length > MAX_PAGE_BLOCKS) {
    return { ok: false, problem: 'too-many-blocks' }
  }
  const seen = new Set<string>()
  const fieldKeys = new Set<string>()
  const blocks: PageBlock[] = []
  for (const rawBlock of rawBlocks) {
    if (!isRecord(rawBlock)) {
      return { ok: false, problem: 'block-not-object' }
    }
    const blockId = rawBlock.id
    if (typeof blockId !== 'string' || !PAGE_KEY_PATTERN.test(blockId)) {
      return { ok: false, problem: 'invalid-block' }
    }
    if (seen.has(blockId)) {
      return { ok: false, problem: 'duplicate-block-id' }
    }
    seen.add(blockId)
    const type = rawBlock.type
    if (
      type !== 'list' &&
      type !== 'form' &&
      type !== 'text' &&
      type !== 'actions' &&
      type !== 'document'
    ) {
      return { ok: false, problem: 'unknown-block-type' }
    }
    if (type === 'text') {
      if (typeof rawBlock.text !== 'string') {
        return { ok: false, problem: 'invalid-text' }
      }
      const text = rawBlock.text.trim()
      if (text === '' || text.length > MAX_PAGE_TEXT_LENGTH) {
        return { ok: false, problem: 'invalid-text' }
      }
      blocks.push({ id: blockId, type, text })
      continue
    }
    if (type === 'document') {
      // 文档块的 schema、值与修订号不走页面描述, 这里只接受可选标题并保持 8 KB 上限
      if (
        (rawBlock.labelKey !== undefined || rawBlock.label !== undefined) &&
        !checkLabel(rawBlock, hasTranslationKey, 'label')
      ) {
        return { ok: false, problem: 'invalid-document' }
      }
      blocks.push(
        typeof rawBlock.labelKey === 'string'
          ? { id: blockId, type, labelKey: rawBlock.labelKey }
          : typeof rawBlock.label === 'string'
            ? { id: blockId, type, label: rawBlock.label.trim() }
            : { id: blockId, type }
      )
      continue
    }
    if (type === 'form') {
      const check = checkSettingDescriptor({ fields: rawBlock.fields }, hasTranslationKey)
      if (!check.ok) {
        return { ok: false, problem: 'invalid-form-fields' }
      }
      for (const field of check.descriptor.fields) {
        if (fieldKeys.has(field.key)) {
          return { ok: false, problem: 'duplicate-field-key' }
        }
        fieldKeys.add(field.key)
      }
      blocks.push({ id: blockId, type, fields: check.descriptor.fields })
      continue
    }
    if (type === 'list') {
      if (!Array.isArray(rawBlock.items) || rawBlock.items.length > MAX_PAGE_LIST_ITEMS) {
        return { ok: false, problem: 'invalid-item' }
      }
      const itemKeys = new Set<string>()
      const items: PageListItemDescriptor[] = []
      for (const rawItem of rawBlock.items) {
        const check = checkPageListItem(rawItem, hasTranslationKey)
        if (!check.ok) {
          return { ok: false, problem: 'invalid-item' }
        }
        if (itemKeys.has(check.item.key)) {
          return { ok: false, problem: 'invalid-item' }
        }
        itemKeys.add(check.item.key)
        items.push(check.item)
      }
      let itemAction: PageActionDescriptor | undefined
      if (rawBlock.itemAction !== undefined) {
        const check = checkPageAction(rawBlock.itemAction, hasTranslationKey)
        if (!check.ok) {
          return { ok: false, problem: 'invalid-action' }
        }
        itemAction = check.action
      }
      blocks.push(
        itemAction === undefined
          ? { id: blockId, type, items }
          : { id: blockId, type, items, itemAction }
      )
      continue
    }
    if (!Array.isArray(rawBlock.items) || rawBlock.items.length > MAX_PAGE_ACTIONS) {
      return { ok: false, problem: 'invalid-action' }
    }
    const actions: PageActionDescriptor[] = []
    const actionKeys = new Set<string>()
    for (const rawAction of rawBlock.items) {
      const check = checkPageAction(rawAction, hasTranslationKey)
      if (!check.ok) {
        return { ok: false, problem: 'invalid-action' }
      }
      if (actionKeys.has(check.action.key)) {
        return { ok: false, problem: 'invalid-action' }
      }
      actionKeys.add(check.action.key)
      actions.push(check.action)
    }
    blocks.push({ id: blockId, type, items: actions })
  }
  return { ok: true, blocks }
}

/** 描述序列化后的字节数; 不可序列化返回 null */
const serializedBytes = (value: unknown): number | null => {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).byteLength
  } catch {
    return null
  }
}

/** 页面描述的不带槽位头形态; ui:slot-data 回流与登记描述共用区块模型 */
export type PageDescriptor = {
  readonly id: string
  readonly titleKey?: string
  readonly title?: string
  readonly blocks: readonly PageBlock[]
}

/**
 * 校验一份页面描述(不带槽位头的三字段形态); ui:slot-data 的回流模型按此收敛,
 * 合法返回收敛后的描述, 非法返回问题码。
 */
export const checkPageDescriptor = (
  descriptor: unknown,
  hasTranslationKey: (key: string) => boolean
): { ok: true; descriptor: PageDescriptor } | { ok: false; problem: PageDescriptorProblem } => {
  if (!isRecord(descriptor)) {
    return { ok: false, problem: 'not-object' }
  }
  const pageId = descriptor.id
  if (typeof pageId !== 'string' || !PAGE_KEY_PATTERN.test(pageId)) {
    return { ok: false, problem: 'invalid-id' }
  }
  if (!checkLabel(descriptor, hasTranslationKey, 'title')) {
    return { ok: false, problem: 'invalid-label' }
  }
  const blocks = checkPageBlocks(descriptor.blocks, hasTranslationKey)
  if (!blocks.ok) {
    return { ok: false, problem: blocks.problem }
  }
  const settled: PageDescriptor =
    typeof descriptor.titleKey === 'string'
      ? { id: pageId, titleKey: descriptor.titleKey, blocks: blocks.blocks }
      : { id: pageId, title: (descriptor.title as string).trim(), blocks: blocks.blocks }
  const bytes = serializedBytes(settled)
  if (bytes === null || bytes > MAX_PAGE_DESCRIPTOR_BYTES) {
    return { ok: false, problem: bytes === null ? 'not-object' : 'descriptor-too-large' }
  }
  return { ok: true, descriptor: settled }
}

/** 宿主保留的目录字段: 描述里出现即拒绝, 插件只能沿用目录预设 */
const RESERVED_CATALOG_FIELDS = [
  ['kind', 'invalid-kind'],
  ['scope', 'invalid-scope'],
  ['replaceRisk', 'invalid-replace-risk'],
] as const

const checkReservedCatalogFields = (descriptor: Record<string, unknown>): SlotDescriptorProblem | null => {
  for (const [field, problem] of RESERVED_CATALOG_FIELDS) {
    if (Object.hasOwn(descriptor, field)) {
      return problem
    }
  }
  return null
}

const OPEN_SLOT_KINDS: readonly SlotKind[] = ['add', 'dispatch']
const SLOT_SCOPES: readonly SlotScope[] = ['root', 'session']
const SLOT_REPLACE_RISKS: readonly SlotReplaceRisk[] = ['none', 'shadows-shipped-ui']

/** 目录本身必须仍满足运行时开放口径; 任何 replace/takeover 或未知组合在登记期拒绝 */
const checkSlotCatalogEntry = (preset: SlotCatalogEntry): SlotDescriptorProblem | null => {
  if (!OPEN_SLOT_KINDS.includes(preset.kind)) {
    return 'invalid-kind'
  }
  if (!SLOT_SCOPES.includes(preset.scope)) {
    return 'invalid-scope'
  }
  if (!SLOT_REPLACE_RISKS.includes(preset.replaceRisk)) {
    return 'invalid-replace-risk'
  }
  return null
}

/** 可选 priority 与 when; 非法值或该槽位不允许的 when 在登记期拒绝, 省略不写入收敛描述 */
const checkPresetFields = (
  descriptor: Record<string, unknown>,
  slot: SlotName
):
  | { ok: true; fields: { order?: number; priority?: number; when?: SlotWhen } }
  | { ok: false; problem: SlotDescriptorProblem } => {
  const fields: { order?: number; priority?: number; when?: SlotWhen } = {}
  if (descriptor.order !== undefined) {
    if (typeof descriptor.order !== 'number' || !Number.isFinite(descriptor.order)) {
      return { ok: false, problem: 'invalid-order' }
    }
    fields.order = descriptor.order
  }
  if (descriptor.priority !== undefined) {
    if (typeof descriptor.priority !== 'number' || !Number.isFinite(descriptor.priority)) {
      return { ok: false, problem: 'invalid-priority' }
    }
    fields.priority = descriptor.priority
  }
  if (descriptor.when !== undefined) {
    if (typeof descriptor.when !== 'string' || !SLOT_WHEN_VALUES.includes(descriptor.when as SlotWhen)) {
      return { ok: false, problem: 'invalid-when' }
    }
    const when = descriptor.when as SlotWhen
    const menuTarget = slot === SLOT_MENU_ITEM && descriptor.target === 'session' ? 'session' : undefined
    if (!slotAllowedWhen(slot, menuTarget).includes(when)) {
      return { ok: false, problem: 'invalid-when' }
    }
    fields.when = when
  }
  return { ok: true, fields }
}

/** 动作条目数组; message.actions、message.user-actions 与 message.card 的可选动作共用 */
const checkActionItems = (
  rawItems: unknown,
  hasTranslationKey: (key: string) => boolean,
  allowEmpty: boolean
): { ok: true; items: PageActionDescriptor[] } | { ok: false } => {
  if (!Array.isArray(rawItems) || rawItems.length > MAX_PAGE_ACTIONS) {
    return { ok: false }
  }
  if (!allowEmpty && rawItems.length === 0) {
    return { ok: false }
  }
  const items: PageActionDescriptor[] = []
  const keys = new Set<string>()
  for (const raw of rawItems) {
    const check = checkPageAction(raw, hasTranslationKey)
    if (!check.ok) {
      return { ok: false }
    }
    if (keys.has(check.action.key)) {
      return { ok: false }
    }
    keys.add(check.action.key)
    items.push(check.action)
  }
  return { ok: true, items }
}

const settleDescriptor = (
  settled: SlotDescriptor
): { ok: true; descriptor: SlotDescriptor } | { ok: false; problem: SlotDescriptorProblem } => {
  const bytes = serializedBytes(settled)
  if (bytes === null || bytes > MAX_PAGE_DESCRIPTOR_BYTES) {
    return { ok: false, problem: bytes === null ? 'not-object' : 'descriptor-too-large' }
  }
  return { ok: true, descriptor: settled }
}

/**
 * 校验一份槽位描述; 合法返回收敛后的描述, 非法返回问题码。
 * 校验即拒绝: 槽位不在枚举、非法 id、非法文案、非法排序都让整份注册失败;
 * 页面型槽位再查图标键与区块, 其余槽位各查自己的专属字段。
 */
export const checkSlotDescriptor = (
  descriptor: unknown,
  hasTranslationKey: (key: string) => boolean
): { ok: true; descriptor: SlotDescriptor } | { ok: false; problem: SlotDescriptorProblem } => {
  if (!isRecord(descriptor)) {
    return { ok: false, problem: 'not-object' }
  }
  const rawSlot = descriptor.slot
  if (typeof rawSlot !== 'string' || !SLOT_NAMES.includes(rawSlot as SlotName)) {
    return { ok: false, problem: 'unknown-slot' }
  }
  const slot = rawSlot as SlotName
  const catalogProblem = checkSlotCatalogEntry(slotCatalogEntry(slot))
  if (catalogProblem !== null) {
    return { ok: false, problem: catalogProblem }
  }
  const reservedProblem = checkReservedCatalogFields(descriptor)
  if (reservedProblem !== null) {
    return { ok: false, problem: reservedProblem }
  }
  const id = descriptor.id
  if (typeof id !== 'string' || !PAGE_KEY_PATTERN.test(id)) {
    return { ok: false, problem: 'invalid-id' }
  }
  const preset = checkPresetFields(descriptor, slot)
  if (!preset.ok) {
    return preset
  }
  const withOrder = preset.fields

  // 页面型槽位: 标题、图标键与区块。会话右栏的段落与标签页共用这一份形态,
  // 校验口径因此完全一致: 标题二选一、id 形态、order、五种区块、64 区块与 8 KB 上限
  if (isPageSlot(slot)) {
    if (!checkLabel(descriptor, hasTranslationKey, 'title')) {
      return { ok: false, problem: 'invalid-label' }
    }
    let iconKey: string | undefined
    if (descriptor.iconKey !== undefined) {
      if (typeof descriptor.iconKey !== 'string') {
        return { ok: false, problem: 'invalid-icon-key' }
      }
      const key = descriptor.iconKey.trim()
      if (key === '' || key.length > MAX_ICON_KEY_LENGTH) {
        return { ok: false, problem: 'invalid-icon-key' }
      }
      iconKey = key
    }
    const blocks = checkPageBlocks(descriptor.blocks, hasTranslationKey)
    if (!blocks.ok) {
      return { ok: false, problem: blocks.problem }
    }
    const base: {
      slot: PageSlotName
      id: string
      iconKey?: string
      order?: number
      priority?: number
      when?: SlotWhen
    } = {
      slot,
      id,
      ...(iconKey !== undefined ? { iconKey } : {}),
      ...withOrder,
    }
    const settled: SlotDescriptor =
      typeof descriptor.titleKey === 'string'
        ? { ...base, titleKey: descriptor.titleKey, blocks: blocks.blocks }
        : { ...base, title: (descriptor.title as string).trim(), blocks: blocks.blocks }
    return settleDescriptor(settled)
  }

  // 动作键的校验: composer.toolbar 与 menu.item 各带一个, 回调时作为 actionId
  const checkActionKey = (): string | null => {
    const key = descriptor.actionKey
    return typeof key === 'string' && PAGE_KEY_PATTERN.test(key) ? key : null
  }

  if (slot === SLOT_COMPOSER_TOOLBAR) {
    if (!checkLabel(descriptor, hasTranslationKey, 'label')) {
      return { ok: false, problem: 'invalid-label' }
    }
    const actionKey = checkActionKey()
    if (actionKey === null) {
      return { ok: false, problem: 'invalid-action-key' }
    }
    let side: 'left' | 'right' | undefined
    if (descriptor.side !== undefined) {
      if (descriptor.side !== 'left' && descriptor.side !== 'right') {
        return { ok: false, problem: 'invalid-side' }
      }
      side = descriptor.side
    }
    const withSide = side === undefined ? {} : { side }
    const settled: SlotDescriptor =
      typeof descriptor.labelKey === 'string'
        ? { slot, id, labelKey: descriptor.labelKey, actionKey, ...withSide, ...withOrder }
        : { slot, id, label: (descriptor.label as string).trim(), actionKey, ...withSide, ...withOrder }
    return settleDescriptor(settled)
  }

  // 通知类槽位: 强度取封闭词表, 正文与文案键二选一
  if (slot === SLOT_COMPOSER_NOTICE || slot === SLOT_OVERLAY_NOTICE) {
    const strength = slot === SLOT_COMPOSER_NOTICE ? descriptor.tone : descriptor.level
    if (
      typeof strength !== 'string' ||
      !NOTICE_LEVELS.includes(strength as NoticeLevel)
    ) {
      return { ok: false, problem: slot === SLOT_COMPOSER_NOTICE ? 'invalid-tone' : 'invalid-level' }
    }
    const text = checkNoticeText(descriptor, hasTranslationKey)
    if (!text.ok) {
      return { ok: false, problem: 'invalid-text' }
    }
    const strengthField = slot === SLOT_COMPOSER_NOTICE ? { tone: strength } : { level: strength }
    const settled: SlotDescriptor = {
      slot,
      id,
      ...strengthField,
      ...text.text,
      ...withOrder,
    } as SlotDescriptor
    return settleDescriptor(settled)
  }

  if (slot === SLOT_MESSAGE_ACTIONS) {
    const items = checkActionItems(descriptor.items, hasTranslationKey, false)
    if (!items.ok) {
      return { ok: false, problem: 'invalid-action' }
    }
    let key: MessageDispatchKey | undefined
    if (descriptor.key !== undefined) {
      if (descriptor.key !== 'user' && descriptor.key !== 'assistant') {
        return { ok: false, problem: 'invalid-key' }
      }
      key = descriptor.key
    }
    const settled: SlotDescriptor = {
      slot,
      id,
      items: items.items,
      ...(key === undefined ? {} : { key }),
      ...withOrder,
    }
    return settleDescriptor(settled)
  }

  if (slot === SLOT_MESSAGE_USER_ACTIONS) {
    const items = checkActionItems(descriptor.items, hasTranslationKey, false)
    if (!items.ok) {
      return { ok: false, problem: 'invalid-action' }
    }
    return settleDescriptor({ slot, id, items: items.items, ...withOrder })
  }

  if (slot === SLOT_CONVERSATION_HEADER_ACTIONS) {
    if (!checkLabel(descriptor, hasTranslationKey, 'label')) {
      return { ok: false, problem: 'invalid-label' }
    }
    const actionKey = checkActionKey()
    if (actionKey === null) {
      return { ok: false, problem: 'invalid-action-key' }
    }
    const settled: SlotDescriptor =
      typeof descriptor.labelKey === 'string'
        ? { slot, id, labelKey: descriptor.labelKey, actionKey, ...withOrder }
        : { slot, id, label: (descriptor.label as string).trim(), actionKey, ...withOrder }
    return settleDescriptor(settled)
  }

  if (slot === SLOT_MESSAGE_CARD) {
    if (descriptor.key !== 'user' && descriptor.key !== 'assistant') {
      return { ok: false, problem: 'invalid-key' }
    }
    if (!checkLabel(descriptor, hasTranslationKey, 'title')) {
      return { ok: false, problem: 'invalid-label' }
    }
    const text = checkNoticeText(descriptor, hasTranslationKey)
    if (!text.ok) {
      return { ok: false, problem: 'invalid-text' }
    }
    let items: PageActionDescriptor[] | undefined
    if (descriptor.items !== undefined) {
      const checked = checkActionItems(descriptor.items, hasTranslationKey, true)
      if (!checked.ok) {
        return { ok: false, problem: 'invalid-action' }
      }
      items = checked.items
    }
    const titleField =
      typeof descriptor.titleKey === 'string'
        ? { titleKey: descriptor.titleKey }
        : { title: (descriptor.title as string).trim() }
    const settled: SlotDescriptor = {
      slot,
      id,
      key: descriptor.key,
      ...titleField,
      ...text.text,
      ...(items === undefined ? {} : { items }),
      ...withOrder,
    }
    return settleDescriptor(settled)
  }

  if (slot !== SLOT_MENU_ITEM) {
    return { ok: false, problem: 'unknown-slot' }
  }

  // menu.item: 目标面、文案与动作键; target=message 同时覆盖用户消息与助手消息
  const target = descriptor.target
  if (target !== 'message' && target !== 'session') {
    return { ok: false, problem: 'invalid-target' }
  }
  if (!checkLabel(descriptor, hasTranslationKey, 'label')) {
    return { ok: false, problem: 'invalid-label' }
  }
  const menuActionKey = checkActionKey()
  if (menuActionKey === null) {
    return { ok: false, problem: 'invalid-action-key' }
  }
  const settledMenu: SlotDescriptor =
    typeof descriptor.labelKey === 'string'
      ? { slot, id, target, labelKey: descriptor.labelKey, actionKey: menuActionKey, ...withOrder }
      : { slot, id, target, label: (descriptor.label as string).trim(), actionKey: menuActionKey, ...withOrder }
  return settleDescriptor(settledMenu)
}

/**
 * 已登记的槽位描述; 键是「槽位 -> 槽位 id -> 插件 id」三级。
 * 槽位 id 在同一槽位内跨插件唯一(先登记者占位), 同插件重复登记同 id 时替换前一份;
 * 停用随引擎清理: 登记返回的句柄带释放函数, 进入插件的 disposer 集合。
 */
type DeclaredSlot = { descriptor: SlotDescriptor; seq: number; generation: number }
const declared = new Map<SlotName, Map<string, Map<string, DeclaredSlot>>>()
let nextSeq = 0
let nextGeneration = 0

/**
 * 该插件能否占用槽位内的这个 id。
 * 同槽位同 id 已被其他插件占用时不能登记(跨插件撞名按登记顺序判先后),
 * 未占用或已由本插件占用(替换语义)时放行; 撞名在登记期拒绝, 不做静默覆盖。
 */
export const canClaimSlotId = (slot: SlotName, id: string, pluginId: string): boolean => {
  const owners = declared.get(slot)?.get(id)
  return owners === undefined || owners.has(pluginId)
}

/**
 * 登记一份槽位描述; 调用方先用 canClaimSlotId 判定跨插件撞名。
 * 同插件重登记同槽位同 id 时保留排序 seq、覆盖描述, 并换新 generation。
 * 返回本次登记的 generation, 供句柄 dispose 核对, 避免旧句柄删掉新登记。
 */
export const declareSlot = (pluginId: string, descriptor: SlotDescriptor): number => {
  let byId = declared.get(descriptor.slot)
  if (!byId) {
    byId = new Map<string, Map<string, DeclaredSlot>>()
    declared.set(descriptor.slot, byId)
  }
  let owners = byId.get(descriptor.id)
  if (!owners) {
    owners = new Map<string, DeclaredSlot>()
    byId.set(descriptor.id, owners)
  }
  const existing = owners.get(pluginId)
  const seq = existing ? existing.seq : nextSeq++
  const generation = ++nextGeneration
  owners.set(pluginId, { descriptor, seq, generation })
  announceSlotChange()
  return generation
}

/**
 * 撤销单个登记。给出 generation 时只撤销同代登记; 旧句柄的 dispose 对不上当前代次时是空操作。
 * 省略 generation 时按插件/槽位/id 直接撤销, 供卸载兜底以外的内部清理使用。
 */
export const forgetSlot = (
  pluginId: string,
  slot: SlotName,
  id: string,
  generation?: number
): void => {
  const owners = declared.get(slot)?.get(id)
  const current = owners?.get(pluginId)
  if (!owners || !current) {
    return
  }
  if (generation !== undefined && current.generation !== generation) {
    return
  }
  owners.delete(pluginId)
  if (owners.size === 0) {
    declared.get(slot)?.delete(id)
  }
  announceSlotChange()
}

/** 撤销单个插件的全部登记, 并一并清掉动作与数据挂载点; 与卸载清理同法 */
export const forgetSlots = (pluginId: string): void => {
  let changed = false
  for (const [slot, byId] of declared) {
    for (const [id, owners] of byId) {
      if (owners.delete(pluginId)) {
        changed = true
      }
      if (owners.size === 0) {
        byId.delete(id)
      }
    }
    if (byId.size === 0) {
      declared.delete(slot)
    }
  }
  slotActionHandlers.delete(pluginId)
  slotDataHandlers.delete(pluginId)
  slotDocumentHandlers.delete(pluginId)
  if (changed) {
    announceSlotChange()
  }
}

/** 全部已登记槽位; 每个槽位内按 priority 升序、同值再按 order 升序、再按登记顺序排列 */
export type SlotEntry = {
  readonly pluginId: string
  readonly slot: SlotName
  readonly id: string
  readonly titleKey?: string
  readonly title?: string
  readonly iconKey?: string
  /** 收敛后的完整描述; 非页面型槽位(工具条、通知、消息动作、菜单项)的字段只从这里读 */
  readonly descriptor: SlotDescriptor
}

export const slotEntries = (): SlotEntry[] => {
  const entries: SlotEntry[] = []
  for (const [slot, byId] of declared) {
    const rows: {
      pluginId: string
      id: string
      priority: number
      order: number
      seq: number
      d: SlotDescriptor
    }[] = []
    for (const [id, owners] of byId) {
      for (const [pluginId, entry] of owners) {
        rows.push({
          pluginId,
          id,
          priority: entry.descriptor.priority ?? 0,
          order: entry.descriptor.order ?? 0,
          seq: entry.seq,
          d: entry.descriptor,
        })
      }
    }
    rows.sort((a, b) => a.priority - b.priority || a.order - b.order || a.seq - b.seq)
    for (const row of rows) {
      const head = { pluginId: row.pluginId, slot, id: row.id, descriptor: row.d }
      const d = row.d
      if (isPageDescriptor(d)) {
        const icon = d.iconKey === undefined ? {} : { iconKey: d.iconKey }
        entries.push(
          typeof d.titleKey === 'string'
            ? { ...head, titleKey: d.titleKey, ...icon }
            : { ...head, title: d.title, ...icon }
        )
        continue
      }
      entries.push(head)
    }
  }
  return entries
}

/**
 * 登记表的变更版本与订阅者。
 * 侧边栏导航行与会话视图标签栏都按登记表渲染: 插件激活时登记、停用或卸载时撤销,
 * 界面据此重渲染, 并且停在已撤销页面上的视图据此退回会话视图。
 */
let slotRevision = 0
const slotListeners = new Set<() => void>()

/** 登记表当前版本; 供 useSyncExternalStore 作快照 */
export const slotRegistryRevision = (): number => slotRevision

/** 订阅登记表变更; 返回退订函数 */
export const subscribeSlotRegistry = (listener: () => void): (() => void) => {
  slotListeners.add(listener)
  return () => {
    slotListeners.delete(listener)
  }
}

/** 一处登记实际发生变化后递增版本并通知订阅者; 无变化时不通知, 免得界面空转 */
const announceSlotChange = (): void => {
  slotRevision += 1
  for (const listener of [...slotListeners]) {
    try {
      listener()
    } catch {
      // 订阅者自身出错不阻断其他订阅者, 也不回滚已经生效的登记
    }
  }
}

/** 位置型槽位动作返回 refresh 后通知宿主重新索取模型; 登记表本身未变 */
export const announceSlotModelRefresh = (): void => {
  announceSlotChange()
}

/**
 * 消息动作回调的只读上下文; 只在消息相关动作上出现.
 * role 是所在消息的角色, isLastMessage 与 when=last-message 同一口径, generating 是点击时当前会话是否正在生成. 不暴露 store 句柄.
 */
export type SlotActionMessageContext = {
  readonly role: MessageDispatchKey
  readonly isLastMessage: boolean
  readonly generating: boolean
}

/** 槽位动作回调的载荷; form 是宿主收集的页面表单草稿值, 页面没有表单区块时不出现; message 只在消息相关动作上出现 */
export type SlotActionPayload = {
  readonly slot: SlotName
  readonly id: string
  readonly actionId: string
  readonly itemKey?: string
  readonly form?: Record<string, SettingValue>
  readonly message?: SlotActionMessageContext
}

/** 槽位动作回调的返回; refresh 为 true 时宿主重新向插件索取页面模型 */
export type SlotActionResponse = { readonly refresh?: boolean }

export type SlotActionHandler = (payload: SlotActionPayload) => SlotActionResponse | undefined

/** 槽位数据处理器; 同步返回当前页面模型, 返回 null 表示沿用登记时的描述 */
export type SlotDataHandler = (slot: SlotName, id: string) => SlotDescriptor | null | undefined

/** 动作与数据挂载点各留一个处理器; 同插件再次登记时替换前一份 */
const slotActionHandlers = new Map<string, SlotActionHandler>()
const slotDataHandlers = new Map<string, SlotDataHandler>()
const slotDocumentHandlers = new Map<string, SlotDocumentHandler>()

export const declareSlotActionHandler = (pluginId: string, handler: SlotActionHandler): void => {
  slotActionHandlers.set(pluginId, handler)
}

export const forgetSlotActionHandler = (pluginId: string): void => {
  slotActionHandlers.delete(pluginId)
}

export const declareSlotDataHandler = (pluginId: string, handler: SlotDataHandler): void => {
  slotDataHandlers.set(pluginId, handler)
}

export const forgetSlotDataHandler = (pluginId: string): void => {
  slotDataHandlers.delete(pluginId)
}

/** 登记异步文档通道回调; 同插件再次登记时替换前一份, 停用随 disposer 清理 */
export const declareSlotDocumentHandler = (
  pluginId: string,
  handler: SlotDocumentHandler
): void => {
  slotDocumentHandlers.set(pluginId, handler)
}

/** 撤销一个插件的异步文档通道回调 */
export const forgetSlotDocumentHandler = (pluginId: string): void => {
  slotDocumentHandlers.delete(pluginId)
}

/** 读当前文档通道回调; 未登记时为 undefined */
export const slotDocumentHandler = (pluginId: string): SlotDocumentHandler | undefined =>
  slotDocumentHandlers.get(pluginId)

/**
 * 查一个已登记页面的 document 区块。
 * 文档通道只对登记存在且确有该文档块的页面开放; 未登记、已停用或区块不存在都返回 null。
 */
export const registeredDocumentBlock = (
  pluginId: string,
  slot: SlotName,
  pageId: string,
  documentId: string
): PageDocumentBlock | null => {
  const descriptor = declared.get(slot)?.get(pageId)?.get(pluginId)?.descriptor
  if (!descriptor || !isPageDescriptor(descriptor)) {
    return null
  }
  const block = descriptor.blocks.find(
    (item) => item.type === 'document' && item.id === documentId
  )
  return block && block.type === 'document' ? block : null
}

/** 读槽位页面模型的结论; no-slot 表示页面不存在(未登记或插件已停用) */
export type SlotModelResult =
  | { readonly ok: true; readonly model: SlotDescriptor }
  | { readonly ok: false; readonly code: 'no-slot' }

/**
 * 读当前槽位模型; 页面型得到页面模型, 位置型与派发型可回流同槽位描述以刷新文案。
 * 插件用 onSlotData 登记了处理器时以同步返回为准:
 * 返回值按登记期同一份校验收敛, 非法、抛错或 slot/id 与所请求页面不一致时回落到登记时的缺省模型;
 * 返回 null 表示沿用登记描述; 未实现挂载点时直接用缺省模型, 页面静态显示。
 */
export const readSlotModel = (
  pluginId: string,
  slot: SlotName,
  id: string,
  log?: (message: string) => void
): SlotModelResult => {
  const fallback = declared.get(slot)?.get(id)?.get(pluginId)?.descriptor
  const handler = slotDataHandlers.get(pluginId)
  if (!fallback && !handler) {
    return { ok: false, code: 'no-slot' }
  }
  if (handler) {
    let raw: unknown
    try {
      raw = handler(slot, id)
    } catch (error) {
      log?.('ui:slot-data: ' + (error instanceof Error ? error.message : String(error)))
      raw = undefined
    }
    if (raw !== null && raw !== undefined) {
      const check = checkSlotDescriptor(raw, isTranslationKey)
      if (check.ok && check.descriptor.slot === slot && check.descriptor.id === id) {
        return { ok: true, model: check.descriptor }
      }
      log?.(
        check.ok
          ? 'ui:slot-data: model key mismatch, expected ' + slot + '/' + id
          : 'ui:slot-data: model rejected (' + check.problem + ')'
      )
    }
  }
  if (fallback) {
    return { ok: true, model: fallback }
  }
  return { ok: false, code: 'no-slot' }
}

/** 动作分发的结论; refresh 为 true 表示插件要求宿主重新索取页面模型 */
export type SlotActionResult = { readonly ok: boolean; readonly refresh: boolean }

/**
 * 分发一次槽位动作。回调同步执行, 不占插件的限流名额;
 * 抛错只写插件日志并按未确认处理, 由插件自行决定重试或提示。
 */
export const dispatchSlotAction = (
  pluginId: string,
  payload: SlotActionPayload,
  log?: (message: string) => void
): SlotActionResult => {
  const handler = slotActionHandlers.get(pluginId)
  if (!handler) {
    return { ok: false, refresh: false }
  }
  let raw: unknown
  try {
    raw = handler(payload)
  } catch (error) {
    log?.('ui:slot-action: ' + (error instanceof Error ? error.message : String(error)))
    return { ok: false, refresh: false }
  }
  const refresh = isRecord(raw) && raw.refresh === true
  return { ok: true, refresh }
}
