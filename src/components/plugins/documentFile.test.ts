/**
 * 本地文本文件导入/导出的宿主 helper 用例:
 * 类型/大小/二进制拒绝、读取异常、文件名清洗与下载前 MIME 校验。
 * 不触发真实浏览器下载。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  downloadDocumentExport,
  isTextualFileMime,
  readSelectedTextFile,
  sanitizeDocumentFileName,
  type SelectedTextFile,
} from './documentFile.js'

const fakeFile = (
  overrides: Partial<SelectedTextFile> & { text?: () => Promise<string> } = {}
): SelectedTextFile => ({
  name: 'asset.json',
  size: 5,
  type: 'text/plain',
  text: async () => 'hello',
  ...overrides,
})

test('文本 MIME 白名单: text/*、常见 application 文本格式与空 MIME 放行, 二进制拒绝', () => {
  assert.equal(isTextualFileMime('text/plain'), true)
  assert.equal(isTextualFileMime('text/markdown; charset=utf-8'), true)
  assert.equal(isTextualFileMime('application/json'), true)
  assert.equal(isTextualFileMime('application/vnd.api+json'), true)
  assert.equal(isTextualFileMime('application/xml'), true)
  assert.equal(isTextualFileMime('application/yaml'), true)
  assert.equal(isTextualFileMime(''), true)
  assert.equal(isTextualFileMime('image/png'), false)
  assert.equal(isTextualFileMime('application/octet-stream'), false)
  assert.equal(isTextualFileMime('application/zip'), false)
})

test('readSelectedTextFile: 成功读为字符串; 超限/非文本/读失败/NUL 内容都有明确原因', async () => {
  let readCalls = 0
  const ok = await readSelectedTextFile(
    fakeFile({
      text: async () => {
        readCalls += 1
        return 'line1\nline2'
      },
    })
  )
  assert.deepEqual(ok, { ok: true, text: 'line1\nline2' })
  assert.equal(readCalls, 1)

  const tooLarge = await readSelectedTextFile(fakeFile({ size: 11 }), 10)
  assert.deepEqual(tooLarge, { ok: false, code: 'too-large' })

  const binaryMime = await readSelectedTextFile(fakeFile({ type: 'image/png' }))
  assert.deepEqual(binaryMime, { ok: false, code: 'not-text' })

  const readFailed = await readSelectedTextFile(
    fakeFile({
      text: async () => {
        throw new Error('disk read failed')
      },
    })
  )
  assert.equal(readFailed.ok, false)
  if (!readFailed.ok) {
    assert.equal(readFailed.code, 'read-failed')
    assert.equal(readFailed.message, 'disk read failed')
  }

  const nul = await readSelectedTextFile(fakeFile({ text: async () => 'a\u0000b' }))
  assert.deepEqual(nul, { ok: false, code: 'not-text' })

  // 声明大小未超但实际读出的 UTF-8 字节数超限, 仍要拒绝
  const lyingSize = await readSelectedTextFile(
    fakeFile({ size: 5, text: async () => '123456' }),
    5
  )
  assert.deepEqual(lyingSize, { ok: false, code: 'too-large' })
})

test('sanitizeDocumentFileName 只留最后一段并去掉控制/保留字符、尾部点空格与路径穿越', () => {
  assert.equal(sanitizeDocumentFileName('../../etc/passwd'), 'passwd')
  assert.equal(sanitizeDocumentFileName('C:\\Windows\\evil.json'), 'evil.json')
  assert.equal(sanitizeDocumentFileName('a<b>c:d"e|f?g*h.txt'), 'a_b_c_d_e_f_g_h.txt')
  assert.equal(sanitizeDocumentFileName('a\u0000b\n.txt'), 'a_b_.txt')
  assert.equal(sanitizeDocumentFileName('name.txt...  '), 'name.txt')
  assert.equal(sanitizeDocumentFileName('...hidden'), 'hidden')
  assert.equal(sanitizeDocumentFileName('..'), 'document.txt')
  assert.equal(sanitizeDocumentFileName(''), 'document.txt')
  assert.equal(sanitizeDocumentFileName('dir/'), 'document.txt')
  assert.equal(sanitizeDocumentFileName('CON.txt'), '_CON.txt')
  assert.equal(sanitizeDocumentFileName('lpt1'), '_lpt1')
  assert.equal(sanitizeDocumentFileName('资产说明.json'), '资产说明.json')
  assert.equal(sanitizeDocumentFileName('a b.txt'), 'a b.txt')
})

test('sanitizeDocumentFileName 限制长度并保留常见扩展名', () => {
  const long = sanitizeDocumentFileName('a'.repeat(300) + '.json')
  assert.equal(long.length, 120)
  assert.equal(long.endsWith('.json'), true)
  assert.equal(long.slice(0, 115), 'a'.repeat(115))
  const noExt = sanitizeDocumentFileName('b'.repeat(200))
  assert.equal(noExt.length, 120)
})

test('下载前先校验 MIME, 非法 MIME 不触碰浏览器对象就返回 false', () => {
  const result = {
    ok: true as const,
    fileName: 'x.txt',
    mime: 'not a mime',
    text: 'hello',
  }
  assert.equal(downloadDocumentExport(result), false)
})
