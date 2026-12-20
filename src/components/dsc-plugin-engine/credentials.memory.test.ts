/**
 * 没有 IndexedDB 时凭证只写内存镜像的回归测试; 与假 IDB 测试分文件, 由 node --test 隔离进程。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  clearPluginSecret,
  clearSourceCredential,
  isCredentialStorageDegraded,
  readPluginSecretConfigured,
  readSourceCredential,
  writePluginSecret,
  writeSourceCredential,
} from './credentials.js'

test('无 IndexedDB: 写入只落内存并返回成功, clear 成功后读不到原凭证', async () => {
  assert.equal(typeof indexedDB, 'undefined')
  const sourceId = 'memory-only-source'
  const baseUrl = 'https://memory-only.example.com/v1'
  assert.deepEqual(await writeSourceCredential(sourceId, baseUrl, ' sk-memory '), { ok: true })
  assert.equal(isCredentialStorageDegraded(), true)
  const read = await readSourceCredential(sourceId, baseUrl)
  assert.equal(read.status, 'ok')
  assert.equal(read.credential?.apiKey, 'sk-memory')
  assert.deepEqual(await clearSourceCredential(sourceId, baseUrl), { ok: true })
  assert.equal((await readSourceCredential(sourceId, baseUrl)).status, 'missing')
  assert.deepEqual(await clearSourceCredential(sourceId, baseUrl), { ok: true })
})

test('无 IndexedDB: plugin secret 写入与清理走内存镜像', async () => {
  const pluginId = 'memory-only-secret-plugin'
  assert.deepEqual(await writePluginSecret(pluginId, 'token', ' secret-memory '), { ok: true })
  assert.equal(await readPluginSecretConfigured(pluginId, 'token'), true)
  assert.deepEqual(await clearPluginSecret(pluginId, 'token'), { ok: true })
  assert.equal(await readPluginSecretConfigured(pluginId, 'token'), false)
  assert.deepEqual(await clearPluginSecret(pluginId, 'token'), { ok: true })
})
