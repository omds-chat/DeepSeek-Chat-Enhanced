/**
 * 离线用例：消息分支的规范化、可见路径、版本索引缓存与分支切换。
 * 仅使用内存对象字面量，不访问 DOM、存储或网络。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  appendBranch,
  buildMessageVersions,
  getVisibleMessages,
  normalizeSession,
  selectVersion,
} from './branches.js'
import type { MessageVersions } from './branches.js'
import type { AssistantMessage, Message, Session, UserMessage } from './types.js'

const T0 = 1_000_000
const T1 = T0 + 1_000

const user = (id: string, overrides: Partial<UserMessage> = {}): UserMessage => ({
  id,
  role: 'user',
  content: `提问 ${id}`,
  files: [],
  createdAt: T0,
  ...overrides,
})

const assistant = (id: string, overrides: Partial<AssistantMessage> = {}): AssistantMessage => ({
  id,
  role: 'assistant',
  createdAt: T1,
  model: null,
  prefix: false,
  status: 'done',
  blocks: [{ type: 'text', text: `回答 ${id}` }],
  ...overrides,
})

const sessionOf = (messages: Message[], overrides: Partial<Session> = {}): Session => ({
  id: 'session-1',
  title: '分支测试会话',
  createdAt: T0,
  updatedAt: T1,
  messages,
  ...overrides,
})

const idsOf = (messages: Message[]): string[] => messages.map((message) => message.id)

const shapeOf = (
  versions: ReadonlyMap<string, MessageVersions>
): Record<string, { ids: string[]; index: number }> =>
  Object.fromEntries(
    Array.from(versions, ([id, version]) => [
      id,
      { ids: [...version.ids], index: version.index },
    ])
  )

test('normalizeSession 为未规范化的线性会话补齐根与相邻链接', () => {
  const rawMessages = [
    user('u1', { content: '第一问' }),
    assistant('a1'),
    user('u2', { content: '第二问' }),
  ]
  const original = sessionOf(rawMessages, {
    id: 'session-linear',
    title: '保留标题',
    createdAt: T0 - 10,
    updatedAt: T1 + 10,
  })
  const snapshot = structuredClone(original)
  const normalized = normalizeSession(original)

  assert.notStrictEqual(normalized, original)
  assert.equal(normalized.id, 'session-linear')
  assert.equal(normalized.title, '保留标题')
  assert.equal(normalized.createdAt, T0 - 10)
  assert.equal(normalized.updatedAt, T1 + 10)
  assert.equal(normalized.rootMessageId, 'u1')
  assert.deepEqual(normalized.messages, [
    { ...rawMessages[0], parentId: null, selectedChildId: 'a1' },
    { ...rawMessages[1], parentId: 'u1', selectedChildId: 'u2' },
    { ...rawMessages[2], parentId: 'a1', selectedChildId: undefined },
  ])
  normalized.messages.forEach((message, index) => {
    assert.notStrictEqual(message, rawMessages[index])
  })
  assert.deepEqual(original, snapshot)
  assert.equal(original.rootMessageId, undefined)
  assert.equal(rawMessages[0].parentId, undefined)
  assert.equal(rawMessages[0].selectedChildId, undefined)
})

test('normalizeSession 为空会话补空 messages 与 null 根', () => {
  const emptyMessages: Message[] = []
  const original = sessionOf(emptyMessages, { id: 'session-empty' })
  const normalized = normalizeSession(original)

  assert.notStrictEqual(normalized, original)
  assert.equal(normalized.id, 'session-empty')
  assert.equal(normalized.title, '分支测试会话')
  assert.equal(normalized.createdAt, T0)
  assert.equal(normalized.updatedAt, T1)
  assert.equal(normalized.rootMessageId, null)
  assert.deepEqual(normalized.messages, [])
  assert.notStrictEqual(normalized.messages, original.messages)
  assert.strictEqual(original.messages, emptyMessages)
  assert.equal(original.rootMessageId, undefined)
})

test('normalizeSession 对显式 rootMessageId（含 null 或已规范化）原样返回', () => {
  const nullRoot = sessionOf([user('u1'), assistant('a1')], {
    id: 'null-root',
    rootMessageId: null,
  })
  const nullRootSnapshot = structuredClone(nullRoot)
  assert.strictEqual(normalizeSession(nullRoot), nullRoot)
  assert.equal(nullRoot.rootMessageId, null)
  assert.equal(nullRoot.messages[0].parentId, undefined)
  assert.deepEqual(nullRoot, nullRootSnapshot)

  const explicitRoot = sessionOf([user('u1'), assistant('a1')], {
    id: 'explicit-root',
    rootMessageId: 'u1',
  })
  assert.strictEqual(normalizeSession(explicitRoot), explicitRoot)
  assert.equal(explicitRoot.messages[0].parentId, undefined)

  const normalized = normalizeSession(sessionOf([user('u1'), assistant('a1')]))
  assert.equal(normalized.rootMessageId, 'u1')
  assert.strictEqual(normalizeSession(normalized), normalized)
})

test('getVisibleMessages 对未规范化线性会话返回原 messages 引用', () => {
  const messages = [user('u1'), assistant('a1')]
  const original = sessionOf(messages)
  const visible = getVisibleMessages(original)

  assert.strictEqual(visible, messages)
  assert.strictEqual(visible, original.messages)
  assert.deepEqual(idsOf(visible), ['u1', 'a1'])
  assert.equal(original.rootMessageId, undefined)
})

test('getVisibleMessages 沿 selectedChildId 只返回当前选中路径', () => {
  const session = sessionOf(
    [
      user('u1', { parentId: null, selectedChildId: 'a2' }),
      assistant('a1', { parentId: 'u1', selectedChildId: 'u3-old' }),
      user('u3-old', { parentId: 'a1' }),
      assistant('a2', { parentId: 'u1', selectedChildId: 'u3-new' }),
      user('u3-new', { parentId: 'a2' }),
    ],
    { rootMessageId: 'u1' }
  )
  const visible = getVisibleMessages(session)

  assert.deepEqual(idsOf(visible), ['u1', 'a2', 'u3-new'])
  assert.strictEqual(visible[0], session.messages[0])
  assert.strictEqual(visible[1], session.messages[3])
  assert.strictEqual(visible[2], session.messages[4])
})

test('getVisibleMessages 在根缺失或 selectedChildId 断链时提前结束', () => {
  const missingRoot = sessionOf([user('a'), assistant('b')], { rootMessageId: 'missing' })
  assert.deepEqual(getVisibleMessages(missingRoot), [])

  const broken = sessionOf(
    [
      user('root', { parentId: null, selectedChildId: 'a' }),
      assistant('a', { parentId: 'root', selectedChildId: 'ghost' }),
      assistant('b', { parentId: 'root', selectedChildId: 'c' }),
      user('c', { parentId: 'b' }),
    ],
    { rootMessageId: 'root' }
  )
  assert.deepEqual(idsOf(getVisibleMessages(broken)), ['root', 'a'])

  const nullRoot = sessionOf([], { rootMessageId: null })
  assert.deepEqual(getVisibleMessages(nullRoot), [])
})

// 重复 message id 属待决策边界，不用例固定 Map 覆盖顺序或结果。
test('getVisibleMessages 遇到环时终止且每个 id 最多返回一次', () => {
  const cycle = sessionOf(
    [
      user('a', { parentId: null, selectedChildId: 'b' }),
      assistant('b', { parentId: 'a', selectedChildId: 'c' }),
      user('c', { parentId: 'b', selectedChildId: 'a' }),
    ],
    { rootMessageId: 'a' }
  )
  const visible = getVisibleMessages(cycle)
  assert.deepEqual(idsOf(visible), ['a', 'b', 'c'])
  assert.equal(new Set(idsOf(visible)).size, visible.length)

  const selfLoop = sessionOf(
    [assistant('solo', { parentId: null, selectedChildId: 'solo' })],
    { rootMessageId: 'solo' }
  )
  assert.deepEqual(idsOf(getVisibleMessages(selfLoop)), ['solo'])
})

test('buildMessageVersions 对线性会话按自身 id 建立唯一版本索引', () => {
  const linear = sessionOf([user('u1'), assistant('a1'), user('u2')])
  const versions = buildMessageVersions(linear, new Map())

  assert.deepEqual([...versions.keys()], ['u1', 'a1', 'u2'])
  assert.deepEqual(shapeOf(versions), {
    u1: { ids: ['u1'], index: 0 },
    a1: { ids: ['a1'], index: 0 },
    u2: { ids: ['u2'], index: 0 },
  })
  assert.equal(new Set([...versions.values()]).size, 3)
})

test('buildMessageVersions 在分支会话按根与父节点分组并标注索引', () => {
  const branched = sessionOf(
    [
      user('root-1', { parentId: null, selectedChildId: 'a1' }),
      assistant('a1', { parentId: 'root-1', selectedChildId: 'u2' }),
      user('u2', { parentId: 'a1' }),
      assistant('a2', { parentId: 'root-1' }),
      user('root-2', { parentId: null }),
    ],
    { rootMessageId: 'root-1' }
  )
  const versions = buildMessageVersions(branched, new Map())

  assert.equal(versions.size, 5)
  assert.deepEqual([...versions.keys()], ['root-1', 'root-2', 'a1', 'a2', 'u2'])
  assert.deepEqual(shapeOf(versions), {
    'root-1': { ids: ['root-1', 'root-2'], index: 0 },
    'root-2': { ids: ['root-1', 'root-2'], index: 1 },
    a1: { ids: ['a1', 'a2'], index: 0 },
    a2: { ids: ['a1', 'a2'], index: 1 },
    u2: { ids: ['u2'], index: 0 },
  })
  assert.strictEqual(versions.get('root-1')?.ids, versions.get('root-2')?.ids)
  assert.strictEqual(versions.get('a1')?.ids, versions.get('a2')?.ids)
})

test('buildMessageVersions 在同输入或仅正文变化时复用 previous Map', () => {
  const initial = sessionOf(
    [
      user('u1', { parentId: null, selectedChildId: 'a1' }),
      assistant('a1', { parentId: 'u1', selectedChildId: 'u2' }),
      user('u2', { parentId: 'a1' }),
    ],
    { rootMessageId: 'u1' }
  )
  const previous = buildMessageVersions(initial, new Map())
  assert.equal(previous.size, 3)
  assert.strictEqual(buildMessageVersions(initial, previous), previous)

  const streamed = sessionOf(
    [
      user('u1', { parentId: null, selectedChildId: 'a1', content: '修改后的提问' }),
      assistant('a1', {
        parentId: 'u1',
        selectedChildId: 'u2',
        blocks: [{ type: 'text', text: '更新后的回答' }],
        status: 'streaming',
      }),
      user('u2', { parentId: 'a1', content: '修改后的追问' }),
    ],
    { rootMessageId: 'u1' }
  )
  const reused = buildMessageVersions(streamed, previous)
  assert.strictEqual(reused, previous)
  assert.strictEqual(reused.get('a1'), previous.get('a1'))

  const emptyPrevious = new Map<string, MessageVersions>()
  assert.strictEqual(buildMessageVersions(sessionOf([]), emptyPrevious), emptyPrevious)
})

test('buildMessageVersions 新增兄弟时失效并产生新 Map', () => {
  const base = sessionOf(
    [
      user('root', { parentId: null, selectedChildId: 'a1' }),
      assistant('a1', { parentId: 'root' }),
      assistant('a2', { parentId: 'root' }),
    ],
    { rootMessageId: 'root' }
  )
  const previous = buildMessageVersions(base, new Map())
  const withSibling = sessionOf(
    [...base.messages, assistant('a3', { parentId: 'root' })],
    { rootMessageId: 'root' }
  )
  const next = buildMessageVersions(withSibling, previous)

  assert.notStrictEqual(next, previous)
  assert.deepEqual(shapeOf(next), {
    root: { ids: ['root'], index: 0 },
    a1: { ids: ['a1', 'a2', 'a3'], index: 0 },
    a2: { ids: ['a1', 'a2', 'a3'], index: 1 },
    a3: { ids: ['a1', 'a2', 'a3'], index: 2 },
  })
  assert.strictEqual(next.get('root'), previous.get('root'))
  assert.notStrictEqual(next.get('a1'), previous.get('a1'))
  assert.notStrictEqual(next.get('a2'), previous.get('a2'))
  assert.notStrictEqual(next.get('a3'), previous.get('a3'))
  assert.strictEqual(next.get('a1')?.ids, next.get('a3')?.ids)
})

test('buildMessageVersions 改变兄弟顺序时失效并更新索引', () => {
  const base = sessionOf(
    [
      user('root', { parentId: null, selectedChildId: 'a1' }),
      assistant('a1', { parentId: 'root' }),
      assistant('a2', { parentId: 'root' }),
    ],
    { rootMessageId: 'root' }
  )
  const previous = buildMessageVersions(base, new Map())
  const reordered = sessionOf(
    [base.messages[0], assistant('a2', { parentId: 'root' }), assistant('a1', { parentId: 'root' })],
    { rootMessageId: 'root' }
  )
  const next = buildMessageVersions(reordered, previous)

  assert.notStrictEqual(next, previous)
  assert.deepEqual(shapeOf(next), {
    root: { ids: ['root'], index: 0 },
    a2: { ids: ['a2', 'a1'], index: 0 },
    a1: { ids: ['a2', 'a1'], index: 1 },
  })
  assert.strictEqual(next.get('root'), previous.get('root'))
  assert.notStrictEqual(next.get('a2'), previous.get('a2'))
  assert.notStrictEqual(next.get('a1'), previous.get('a1'))
})

test('buildMessageVersions 消息数变化时失效并复用未变分组的版本对象', () => {
  const base = sessionOf([user('u1'), assistant('a1')])
  const original = buildMessageVersions(base, new Map())
  const extended = sessionOf([...base.messages, user('u2')])
  const added = buildMessageVersions(extended, original)

  assert.notStrictEqual(added, original)
  assert.deepEqual(shapeOf(added), {
    u1: { ids: ['u1'], index: 0 },
    a1: { ids: ['a1'], index: 0 },
    u2: { ids: ['u2'], index: 0 },
  })
  assert.strictEqual(added.get('u1'), original.get('u1'))
  assert.strictEqual(added.get('a1'), original.get('a1'))
  assert.notStrictEqual(added.get('u2'), original.get('u2'))

  const shortened = buildMessageVersions(base, added)
  assert.notStrictEqual(shortened, added)
  assert.equal(shortened.has('u2'), false)
  assert.strictEqual(shortened.get('u1'), original.get('u1'))
  assert.strictEqual(shortened.get('a1'), original.get('a1'))
})

test('appendBranch 空 messages 返回规范化后的会话', () => {
  const raw = sessionOf([user('u1'), assistant('a1')], { id: 'append-empty' })
  const result = appendBranch(raw, 'u1', [])

  assert.notStrictEqual(result, raw)
  assert.notStrictEqual(result.messages, raw.messages)
  assert.deepEqual(result, normalizeSession(raw))
  assert.equal(result.rootMessageId, 'u1')
  assert.equal(raw.rootMessageId, undefined)
  assert.equal(raw.messages[0].parentId, undefined)
  assert.strictEqual(appendBranch(result, 'u1', []), result)

  const emptyRaw = sessionOf([])
  const emptyResult = appendBranch(emptyRaw, null, [])
  assert.notStrictEqual(emptyResult, emptyRaw)
  assert.equal(emptyResult.rootMessageId, null)
  assert.deepEqual(emptyResult.messages, [])
})

test('appendBranch 在根节点下追加多轮链时保留旧分支并指向新链首', () => {
  const raw = sessionOf([user('u1'), assistant('a1')])
  const snapshot = structuredClone(raw)
  const appended = appendBranch(raw, 'u1', [assistant('a2'), user('u2'), assistant('a3')])

  assert.notStrictEqual(appended, raw)
  assert.equal(appended.rootMessageId, 'u1')
  assert.deepEqual(appended.messages, [
    { ...user('u1'), parentId: null, selectedChildId: 'a2' },
    { ...assistant('a1'), parentId: 'u1', selectedChildId: undefined },
    { ...assistant('a2'), parentId: 'u1', selectedChildId: 'u2' },
    { ...user('u2'), parentId: 'a2', selectedChildId: 'a3' },
    { ...assistant('a3'), parentId: 'u2', selectedChildId: undefined },
  ])
  assert.deepEqual(idsOf(getVisibleMessages(appended)), ['u1', 'a2', 'u2', 'a3'])
  assert.deepEqual(raw, snapshot)
})

test('appendBranch 在非根已有父节点下追加时保留其后继分支', () => {
  const raw = sessionOf([user('u1'), assistant('a1'), user('u2')])
  const snapshot = structuredClone(raw)
  const appended = appendBranch(raw, 'a1', [assistant('a2'), user('u3')])

  assert.equal(appended.rootMessageId, 'u1')
  assert.deepEqual(appended.messages, [
    { ...user('u1'), parentId: null, selectedChildId: 'a1' },
    { ...assistant('a1'), parentId: 'u1', selectedChildId: 'a2' },
    { ...user('u2'), parentId: 'a1', selectedChildId: undefined },
    { ...assistant('a2'), parentId: 'a1', selectedChildId: 'u3' },
    { ...user('u3'), parentId: 'a2', selectedChildId: undefined },
  ])
  assert.deepEqual(idsOf(appended.messages), ['u1', 'a1', 'u2', 'a2', 'u3'])
  assert.deepEqual(idsOf(getVisibleMessages(appended)), ['u1', 'a1', 'a2', 'u3'])
  assert.deepEqual(raw, snapshot)
})

test('appendBranch parentId 为 null 时新增并选中新根，原根链保持不变', () => {
  const original = normalizeSession(sessionOf([user('u1'), assistant('a1')], { id: 'root-replace' }))
  const snapshot = structuredClone(original)
  const appended = appendBranch(original, null, [user('u2'), assistant('a2')])

  assert.notStrictEqual(appended, original)
  assert.equal(appended.rootMessageId, 'u2')
  assert.deepEqual(appended.messages, [
    { ...user('u1'), parentId: null, selectedChildId: 'a1' },
    { ...assistant('a1'), parentId: 'u1', selectedChildId: undefined },
    { ...user('u2'), parentId: null, selectedChildId: 'a2' },
    { ...assistant('a2'), parentId: 'u2', selectedChildId: undefined },
  ])
  assert.deepEqual(idsOf(getVisibleMessages(appended)), ['u2', 'a2'])
  assert.deepEqual(original, snapshot)
})

test('selectVersion 对未知 id 原样返回 original', () => {
  const raw = sessionOf([user('u1'), assistant('a1')])
  assert.strictEqual(selectVersion(raw, 'missing'), raw)
  assert.equal(raw.rootMessageId, undefined)

  const normalized = normalizeSession(raw)
  assert.strictEqual(selectVersion(normalized, 'u1-missing'), normalized)
})

test('selectVersion 拒绝父节点不在当前可见路径上的隐藏分支候选', () => {
  const session = sessionOf(
    [
      user('u1', { parentId: null, selectedChildId: 'a1' }),
      assistant('a1', { parentId: 'u1' }),
      assistant('a2', { parentId: 'u1' }),
      user('u2', { parentId: 'a2' }),
    ],
    { rootMessageId: 'u1' }
  )
  const snapshot = structuredClone(session)
  assert.deepEqual(idsOf(getVisibleMessages(session)), ['u1', 'a1'])
  assert.strictEqual(selectVersion(session, 'u2'), session)
  assert.equal(session.rootMessageId, 'u1')
  assert.equal(session.messages[0].selectedChildId, 'a1')
  assert.deepEqual(session, snapshot)
})

test('selectVersion 切换当前父节点的兄弟版本并保留各分支既有选择', () => {
  const initial = sessionOf(
    [
      user('u1', { parentId: null, selectedChildId: 'a1' }),
      assistant('a1', { parentId: 'u1', selectedChildId: 'u2', blocks: [{ type: 'text', text: '旧回答' }] }),
      user('u2', { parentId: 'a1', content: '旧回答的追问' }),
      assistant('a2', { parentId: 'u1', selectedChildId: 'u3', blocks: [{ type: 'text', text: '新回答' }] }),
      user('u3', { parentId: 'a2', content: '新回答的追问' }),
    ],
    { rootMessageId: 'u1' }
  )
  const snapshot = structuredClone(initial)
  assert.deepEqual(idsOf(getVisibleMessages(initial)), ['u1', 'a1', 'u2'])

  const switched = selectVersion(initial, 'a2')
  assert.notStrictEqual(switched, initial)
  assert.equal(switched.rootMessageId, 'u1')
  assert.equal(switched.messages[0].selectedChildId, 'a2')
  assert.equal(switched.messages[1].selectedChildId, 'u2')
  assert.equal(switched.messages[3].selectedChildId, 'u3')
  assert.deepEqual(idsOf(getVisibleMessages(switched)), ['u1', 'a2', 'u3'])
  assert.deepEqual(initial, snapshot)

  const restored = selectVersion(switched, 'a1')
  assert.notStrictEqual(restored, switched)
  assert.equal(restored.rootMessageId, 'u1')
  assert.equal(restored.messages[0].selectedChildId, 'a1')
  assert.equal(restored.messages[1].selectedChildId, 'u2')
  assert.equal(restored.messages[3].selectedChildId, 'u3')
  assert.deepEqual(idsOf(getVisibleMessages(restored)), ['u1', 'a1', 'u2'])
  assert.deepEqual(idsOf(getVisibleMessages(switched)), ['u1', 'a2', 'u3'])
  assert.deepEqual(initial, snapshot)
})

test('selectVersion 切换根消息候选时更新 rootMessageId 并按新根链展示', () => {
  const initial = sessionOf(
    [
      user('r1', { parentId: null, selectedChildId: 'a1' }),
      assistant('a1', { parentId: 'r1' }),
      user('r2', { parentId: null, selectedChildId: 'a2' }),
      assistant('a2', { parentId: 'r2' }),
    ],
    { rootMessageId: 'r1' }
  )
  const snapshot = structuredClone(initial)
  assert.deepEqual(idsOf(getVisibleMessages(initial)), ['r1', 'a1'])

  const switched = selectVersion(initial, 'r2')
  assert.notStrictEqual(switched, initial)
  assert.equal(switched.rootMessageId, 'r2')
  assert.equal(switched.messages[0].selectedChildId, 'a1')
  assert.equal(switched.messages[2].selectedChildId, 'a2')
  assert.deepEqual(idsOf(getVisibleMessages(switched)), ['r2', 'a2'])
  assert.deepEqual(initial, snapshot)

  const restored = selectVersion(switched, 'r1')
  assert.equal(restored.rootMessageId, 'r1')
  assert.equal(restored.messages[0].selectedChildId, 'a1')
  assert.equal(restored.messages[2].selectedChildId, 'a2')
  assert.deepEqual(idsOf(getVisibleMessages(restored)), ['r1', 'a1'])
  assert.deepEqual(initial, snapshot)
})

test('normalizeSession 保留供应端点快照与任意模型字符串，旧记录没有快照仍按原样规范化', () => {
  const provider = {
    sourceId: 'gateway',
    label: 'Gateway',
    format: 'openai-chat' as const,
    model: 'gpt-x',
  }
  const raw = sessionOf([
    user('u1'),
    assistant('a1', { model: 'gpt-x', prefix: false, provider }),
    user('u2'),
    assistant('a2', { model: 'deepseek-v4-pro' }),
  ])
  const snapshot = structuredClone(raw)
  const normalized = normalizeSession(raw)
  const providerReply = normalized.messages[1]
  assert.ok(providerReply?.role === 'assistant')
  assert.equal(providerReply.model, 'gpt-x')
  assert.deepEqual(providerReply.provider, provider)
  const legacyReply = normalized.messages[3]
  assert.ok(legacyReply?.role === 'assistant')
  assert.equal(legacyReply.model, 'deepseek-v4-pro')
  assert.equal(Object.hasOwn(legacyReply, 'provider'), false)
  assert.equal(normalized.rootMessageId, 'u1')
  assert.deepEqual(raw, snapshot)

  const alreadyNormalized = normalizeSession(normalized)
  assert.strictEqual(alreadyNormalized, normalized)
  assert.deepEqual(alreadyNormalized.messages[1], normalized.messages[1])
})
