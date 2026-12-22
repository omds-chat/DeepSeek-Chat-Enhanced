/** 离线用例：完整备份格式、流式校验、密钥默认排除、整份校验失败不写入、应用失败回滚。 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PluginSettingsStore } from '../components/dsc-core/index.js'
import type { PluginDataStore } from '../components/dsc-core/plugin-data.js'
import type { StoredPluginRecord } from '../components/dsc-plugin-engine/db.js'
import { EXPORT_FORMAT_VERSION } from './chat/history/format.js'
import { INDEX_PATH, MANIFEST_PATH } from './chat/history/paths.js'
import { readArchive, readEntry } from './chat/history/zipReader.js'
import { writeArchive } from './chat/history/zipWriter.js'
import type {
  FullBackupData,
  FullBackupDeps,
  FullBackupErrorCode,
} from './fullBackup.js'
import type { PreferencesSnapshot } from './preferences.js'
import type { ChatProviderSettings } from './settings.js'

// 完整备份会间接引入 API 客户端；先在全局补上构建期注入的公开 API 地址，再做动态导入。
const host = globalThis as unknown as Record<string, unknown>
host.__API_ORIGIN__ = 'https://api.example.com'
const {
  FULL_BACKUP_PATHS,
  FullBackupApplyError,
  FullBackupError,
  applyFullBackup,
  buildFullBackupArchive,
  importFullBackup,
  inspectFullBackup,
} = await import('./fullBackup.js')

const encoder = new TextEncoder()
const asFile = (blob: Blob, name = 'backup.zip'): File =>
  new File([blob], name, { type: 'application/zip' })
const jsonBlob = (value: unknown): Blob => new Blob([JSON.stringify(value)])

const preferences = (): PreferencesSnapshot => ({
  locale: 'zh-CN',
  themePreference: 'dark',
  location: { region: 'CN' },
  ttsVoice: 'stella',
  thinking: true,
  search: false,
  allowLanHttp: true,
})

const chatProvider = (): ChatProviderSettings => ({
  mode: 'provider',
  experimental: true,
  sourceId: 'demo-source',
  model: 'demo-model',
})

const plugin = (): StoredPluginRecord => ({
  id: 'dsc-humanize',
  manifest: { id: 'dsc-humanize', name: 'Humanize demo', version: '1.2.3', capabilities: [] },
  source_type: 'local',
  enabled: true,
  installed_at: 1700000000000,
  code: 'export default {}',
})

const sampleData = (): FullBackupData => ({
  preferences: preferences(),
  chatProvider: chatProvider(),
  plugins: [plugin()],
  pluginData: { 'dsc-humanize': { greeting: 'hi', count: 3 } },
  pluginSettings: { 'dsc-humanize': { theme: 'sand', depth: 2, enabled: true } },
  humanizeAssets: { snapshotVersion: 1, contents: { words: 'sample' } },
})

const makeChatsZip = async (): Promise<Blob> =>
  writeArchive([
    {
      name: MANIFEST_PATH,
      blob: jsonBlob({ export_format_version: EXPORT_FORMAT_VERSION }),
    },
    { name: INDEX_PATH, blob: new Blob(['[]']) },
  ])

const makeArchive = async (data: FullBackupData = sampleData()): Promise<Blob> =>
  buildFullBackupArchive({ data, chatsZip: await makeChatsZip(), now: new Date('2026-01-02T03:04:05.000Z') })

const entriesOf = async (blob: Blob): Promise<Map<string, Blob>> => {
  const entries = new Map<string, Blob>()
  for await (const entry of readArchive(asFile(blob))) {
    entries.set(entry.path, await readEntry(entry))
  }
  return entries
}

const replaceEntry = async (blob: Blob, path: string, text: string): Promise<Blob> => {
  const entries: { name: string; blob: Blob }[] = []
  for await (const entry of readArchive(asFile(blob))) {
    entries.push({
      name: entry.path,
      blob: entry.path === path ? new Blob([text]) : await readEntry(entry),
    })
  }
  return writeArchive(entries)
}

const mutateJsonEntry = async (
  blob: Blob,
  path: string,
  mutate: (value: Record<string, unknown>) => unknown
): Promise<Blob> => {
  const entries: { name: string; blob: Blob }[] = []
  for await (const entry of readArchive(asFile(blob))) {
    if (entry.path === path) {
      const value = JSON.parse(await (await readEntry(entry)).text()) as Record<string, unknown>
      entries.push({ name: entry.path, blob: jsonBlob(mutate(value)) })
    } else {
      entries.push({ name: entry.path, blob: await readEntry(entry) })
    }
  }
  return writeArchive(entries)
}

const appendEntry = async (blob: Blob, name: string, text: string): Promise<Blob> => {
  const entries: { name: string; blob: Blob }[] = []
  for await (const entry of readArchive(asFile(blob))) {
    entries.push({ name: entry.path, blob: await readEntry(entry) })
  }
  entries.push({ name, blob: new Blob([text]) })
  return writeArchive(entries)
}

const rejectCode = async (action: Promise<unknown>, code: FullBackupErrorCode): Promise<void> => {
  await assert.rejects(action, (error: unknown) => {
    assert.ok(error instanceof FullBackupError)
    assert.equal(error.code, code)
    return true
  })
}

const textOf = async (files: Map<string, Blob>, path: string): Promise<string> => {
  const blob = files.get(path)
  assert.ok(blob, path)
  return blob.text()
}

const manifestOnly = (manifest: unknown): Promise<Blob> =>
  writeArchive([{ name: FULL_BACKUP_PATHS.manifest, blob: jsonBlob(manifest) }])

const validManifest = () => ({
  format: 'dsc-full-backup',
  version: 1,
  createdAt: '2026-01-02T03:04:05.000Z',
  includesSecrets: false,
  summary: { pluginCount: 0, pluginDataCount: 0, pluginSettingsCount: 0, humanizeAssets: false },
})

type FakeState = {
  chats: string
  preferences: PreferencesSnapshot
  chatProvider: ChatProviderSettings
  plugins: StoredPluginRecord[]
  pluginData: Record<string, PluginDataStore>
  pluginSettings: Record<string, PluginSettingsStore>
  humanizeAssets: unknown
}

const initialState = (): FakeState => ({
  chats: 'initial-chat-archive',
  preferences: {
    locale: 'en-US',
    themePreference: 'light',
    location: null,
    ttsVoice: 'tide',
    thinking: false,
    search: true,
    allowLanHttp: false,
  },
  chatProvider: { mode: 'legacy', experimental: false, sourceId: '', model: '' },
  plugins: [],
  pluginData: { 'dsc-humanize': { old: 'data' } },
  pluginSettings: { 'dsc-humanize': { old: true } },
  humanizeAssets: { snapshotVersion: 1, contents: { old: true } },
})

type FakeStep =
  | 'importChats'
  | 'writePreferences'
  | 'writeChatProvider'
  | 'writePlugins'
  | 'replacePluginData'
  | 'replacePluginSettings'
  | 'writeHumanizeAssets'

const createFakeDeps = (initial: FakeState, failure?: { apply?: FakeStep; rollback?: FakeStep }) => {
  let state = structuredClone(initial)
  const calls: string[] = []
  let applyFailed = false
  const beforeWrite = (step: FakeStep): void => {
    calls.push(step)
    if (!applyFailed) {
      if (failure?.apply === step) {
        applyFailed = true
        throw new Error('apply failed: ' + step)
      }
      return
    }
    if (failure?.rollback === step) {
      throw new Error('rollback failed: ' + step)
    }
  }
  const deps: FullBackupDeps = {
    exportChats: async () => {
      calls.push('exportChats')
      return new Blob([state.chats])
    },
    importChats: async (file) => {
      beforeWrite('importChats')
      state.chats = await file.text()
    },
    readPreferences: () => structuredClone(state.preferences),
    writePreferences: (value) => {
      beforeWrite('writePreferences')
      state.preferences = structuredClone(value)
      return true
    },
    readChatProvider: () => structuredClone(state.chatProvider),
    writeChatProvider: (value) => {
      beforeWrite('writeChatProvider')
      state.chatProvider = structuredClone(value)
      return true
    },
    readPlugins: async () => structuredClone(state.plugins),
    writePlugins: async (records) => {
      beforeWrite('writePlugins')
      state.plugins = structuredClone(records)
      return { ok: true }
    },
    readPluginData: () => structuredClone(state.pluginData),
    replacePluginData: (value) => {
      beforeWrite('replacePluginData')
      state.pluginData = structuredClone(value)
    },
    readPluginSettings: () => structuredClone(state.pluginSettings),
    replacePluginSettings: (value) => {
      beforeWrite('replacePluginSettings')
      state.pluginSettings = structuredClone(value)
    },
    readHumanizeAssets: async () => structuredClone(state.humanizeAssets),
    writeHumanizeAssets: async (value) => {
      beforeWrite('writeHumanizeAssets')
      state.humanizeAssets = structuredClone(value)
    },
  }
  return { deps, calls, snapshot: () => structuredClone(state) }
}

test('完整备份往返：路径固定、摘要正确、内容原样还原', async () => {
  const data = sampleData()
  const archive = await makeArchive(data)
  const files = await entriesOf(archive)
  assert.deepEqual([...files.keys()].sort(), Object.values(FULL_BACKUP_PATHS).sort())
  const manifest = JSON.parse(
    await textOf(files, FULL_BACKUP_PATHS.manifest)
  ) as {
    includesSecrets: boolean
    createdAt: string
    summary: Record<string, unknown>
  }
  assert.equal(manifest.includesSecrets, false)
  assert.equal(manifest.createdAt, '2026-01-02T03:04:05.000Z')
  assert.deepEqual(manifest.summary, {
    pluginCount: 1,
    pluginDataCount: 1,
    pluginSettingsCount: 1,
    humanizeAssets: true,
  })
  const progress: [number, number][] = []
  const parsed = await inspectFullBackup(asFile(archive), {
    onProgress: (processed, total) => progress.push([processed, total]),
  })
  assert.deepEqual(parsed.data, data)
  assert.equal(parsed.manifest.createdAt, '2026-01-02T03:04:05.000Z')
  assert.equal(await parsed.chats.text(), await (await makeChatsZip()).text())
  assert.deepEqual(progress.at(-1), [Object.keys(FULL_BACKUP_PATHS).length, Object.keys(FULL_BACKUP_PATHS).length])
})

test('默认排除密钥：额外夹带的 API Key 与凭据字段不会写入任何条目', async () => {
  const sentinel = 'sk-offline-sentinel-not-a-real-key-123456'
  const poisoned = {
    ...sampleData(),
    apiKey: sentinel,
    endpointCredentials: { demo: { apiKey: sentinel } },
    preferences: { ...preferences(), apiKey: sentinel },
    chatProvider: { ...chatProvider(), apiKey: sentinel, endpointCredential: sentinel },
    plugins: [{ ...plugin(), apiKey: sentinel }],
  } as unknown as FullBackupData
  const archive = await buildFullBackupArchive({
    data: poisoned,
    chatsZip: await makeChatsZip(),
    now: new Date('2026-01-02T03:04:05.000Z'),
  })
  const files = await entriesOf(archive)
  for (const [path, blob] of files) {
    const text = await blob.text()
    assert.equal(text.includes(sentinel), false, path)
  }
  const manifest = JSON.parse(await textOf(files, FULL_BACKUP_PATHS.manifest)) as {
    includesSecrets: boolean
  }
  assert.equal(manifest.includesSecrets, false)
  const config = JSON.parse(await textOf(files, FULL_BACKUP_PATHS.config)) as {
    chatProvider: Record<string, unknown>
  } & Record<string, unknown>
  assert.deepEqual(Object.keys(config).sort(), ['chatProvider', 'format', 'version'])
  assert.deepEqual(Object.keys(config.chatProvider).sort(), [
    'experimental',
    'mode',
    'model',
    'sourceId',
  ])
})

test('格式与版本：非 ZIP、异种 manifest、过新版本与缺条目都被拒绝', async () => {
  await rejectCode(
    inspectFullBackup(asFile(new Blob([encoder.encode('not a zip')]))),
    'invalid-format'
  )
  await rejectCode(
    inspectFullBackup(asFile(await manifestOnly({ ...validManifest(), format: 'other' }))),
    'invalid-format'
  )
  await rejectCode(
    inspectFullBackup(asFile(await manifestOnly({ ...validManifest(), version: 2 }))),
    'version-too-new'
  )
  await rejectCode(
    inspectFullBackup(asFile(await manifestOnly(validManifest()))),
    'invalid-content'
  )
})

test('损坏的 ZIP、额外条目、错误偏好与摘要不符都不通过校验', async () => {
  const archive = await makeArchive()
  const bytes = new Uint8Array(await archive.arrayBuffer())
  await rejectCode(
    inspectFullBackup(asFile(new Blob([bytes.slice(0, bytes.length - 30)]))),
    'invalid-archive'
  )
  await rejectCode(
    inspectFullBackup(asFile(await appendEntry(archive, 'unexpected.txt', 'x'))),
    'invalid-content'
  )
  await rejectCode(
    inspectFullBackup(asFile(await replaceEntry(archive, FULL_BACKUP_PATHS.preferences, '{}'))),
    'invalid-content'
  )
  const badSummary = await mutateJsonEntry(archive, FULL_BACKUP_PATHS.manifest, (value) => ({
    ...value,
    summary: { ...(value.summary as Record<string, unknown>), pluginCount: 99 },
  }))
  await rejectCode(inspectFullBackup(asFile(badSummary)), 'invalid-content')
})

test('分块大小限制：单条目超过配置上限时以 too-large 拒绝', async () => {
  const archive = await makeArchive()
  await rejectCode(
    inspectFullBackup(asFile(archive), { limits: { preferences: 10 } }),
    'too-large'
  )
})

test('导入流程先校验：损坏文件在任何读写依赖被调用前失败', async () => {
  const fake = createFakeDeps(initialState())
  const badFile = asFile(new Blob([encoder.encode('bad')]))
  await assert.rejects(importFullBackup(badFile, fake.deps), FullBackupError)
  assert.deepEqual(fake.calls, [])
  assert.deepEqual(fake.snapshot(), initialState())
  // 内容校验失败同样不进入应用阶段
  const badContent = await replaceEntry(
    await makeArchive(),
    FULL_BACKUP_PATHS.pluginData,
    JSON.stringify({ format: 'dsc-plugin-data', version: 1, data: { '../bad': {} } })
  )
  await assert.rejects(importFullBackup(asFile(badContent), fake.deps), FullBackupError)
  assert.deepEqual(fake.calls, [])
  assert.deepEqual(fake.snapshot(), initialState())
})

test('确认后应用：聊天、偏好、宿主配置、插件、数据、设置与资产全部替换', async () => {
  const parsed = await inspectFullBackup(asFile(await makeArchive()))
  const fake = createFakeDeps(initialState())
  await applyFullBackup(parsed, fake.deps)
  const state = fake.snapshot()
  assert.equal(state.chats, await parsed.chats.text())
  assert.deepEqual(state.preferences, parsed.data.preferences)
  assert.deepEqual(state.chatProvider, parsed.data.chatProvider)
  assert.deepEqual(state.plugins, parsed.data.plugins)
  assert.deepEqual(state.pluginData, parsed.data.pluginData)
  assert.deepEqual(state.pluginSettings, parsed.data.pluginSettings)
  assert.deepEqual(state.humanizeAssets, parsed.data.humanizeAssets)
})

test('应用中途失败：按相反顺序回滚全部已写入数据，且不报告回滚失败', async () => {
  const parsed = await inspectFullBackup(asFile(await makeArchive()))
  const initial = initialState()
  const fake = createFakeDeps(initial, { apply: 'replacePluginSettings' })
  await assert.rejects(applyFullBackup(parsed, fake.deps), (error: unknown) => {
    assert.ok(error instanceof FullBackupApplyError)
    assert.equal(error.rollbackFailed, false)
    return true
  })
  assert.deepEqual(fake.snapshot(), initial)
  assert.ok(fake.calls.includes('writePreferences'))
  assert.ok(fake.calls.includes('writeHumanizeAssets') === false)
})

test('回滚自身失败：错误标记 rollbackFailed，其余数据仍尽力恢复', async () => {
  const parsed = await inspectFullBackup(asFile(await makeArchive()))
  const initial = initialState()
  const fake = createFakeDeps(initial, {
    apply: 'replacePluginSettings',
    rollback: 'importChats',
  })
  await assert.rejects(applyFullBackup(parsed, fake.deps), (error: unknown) => {
    assert.ok(error instanceof FullBackupApplyError)
    assert.equal(error.rollbackFailed, true)
    return true
  })
  const state = fake.snapshot()
  assert.notEqual(state.chats, initial.chats)
  assert.deepEqual(state.preferences, initial.preferences)
  assert.deepEqual(state.pluginData, initial.pluginData)
  assert.deepEqual(state.plugins, initial.plugins)
})

test('没有资产快照的备份可以导入并清空当前快照', async () => {
  const data = { ...sampleData(), humanizeAssets: null }
  const archive = await makeArchive(data)
  const parsed = await inspectFullBackup(asFile(archive))
  assert.equal(parsed.manifest.summary.humanizeAssets, false)
  assert.equal(parsed.data.humanizeAssets, null)
  const fake = createFakeDeps(initialState())
  await applyFullBackup(parsed, fake.deps)
  assert.equal(fake.snapshot().humanizeAssets, null)
})

test('无效条目被全文校验后拒绝：未知偏好字段不会进入应用阶段', async () => {
  const archive = await makeArchive()
  const bad = await replaceEntry(
    archive,
    FULL_BACKUP_PATHS.preferences,
    JSON.stringify({
      format: 'dsc-user-preferences',
      version: 1,
      preferences: {
        ...preferences(),
        apiKey: 'should-not-import',
      },
    })
  )
  await rejectCode(inspectFullBackup(asFile(bad)), 'invalid-content')
})
