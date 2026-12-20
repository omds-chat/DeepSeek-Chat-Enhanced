/**
 * 离线用例：API 错误分类与附件、上传错误识别只消费传入值，不访问网络。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
const host = globalThis as unknown as Record<string, unknown>
host.__API_ORIGIN__ = 'https://api.example.com'
/**
 * client 与 errors 的依赖链在模块顶层读取构建期注入的 API 地址，
 * 因此先落到 globalThis，再动态导入被测模块。
 */
const { ApiError } = await import('./client.js')
const {
  classifyApiError,
  classifyStatus,
  extractFileIds,
  getFileErrorCode,
  getUploadErrorInfo,
  isRetryableApiError,
} = await import('./errors.js')

const http = (status: number, message = 'request failed') => new ApiError('http', message, status)

test('classifyStatus 按状态码归类，402 与 413 保持独立且未知状态归入 other', () => {
  const cases: [number | undefined, string][] = [
    [400, 'other'],
    [401, 'unauthorized'],
    [402, 'insufficientBalance'],
    [403, 'other'],
    [404, 'other'],
    [408, 'other'],
    [413, 'tooLarge'],
    [429, 'rateLimited'],
    [500, 'serverBusy'],
    [502, 'serverBusy'],
    [503, 'serverBusy'],
    [599, 'serverBusy'],
    [200, 'other'],
    [499, 'other'],
    [undefined, 'other'],
  ]
  for (const [status, expected] of cases) {
    assert.equal(classifyStatus(status), expected, String(status))
  }
})

test('classifyApiError 只识别 ApiError，按 status 与 kind 分类', () => {
  assert.equal(classifyApiError(http(401)), 'unauthorized')
  assert.equal(classifyApiError(http(402)), 'insufficientBalance')
  assert.equal(classifyApiError(http(413)), 'tooLarge')
  assert.equal(classifyApiError(http(429)), 'rateLimited')
  assert.equal(classifyApiError(http(400)), 'other')
  assert.equal(classifyApiError(http(403)), 'other')
  assert.equal(classifyApiError(http(404)), 'other')
  assert.equal(classifyApiError(http(408)), 'other')
  assert.equal(classifyApiError(http(503)), 'serverBusy')
  assert.equal(classifyApiError(new ApiError('network', 'offline')), 'network')
  assert.equal(classifyApiError(new ApiError('stream', 'stream error')), 'other')
  assert.equal(classifyApiError(new ApiError('http', 'no status')), 'other')
  assert.equal(classifyApiError(new ApiError('protocol', 'bad response')), 'other')

  for (const value of [new Error('plain'), 'rate limit exceeded', { status: 401 }, { status: 500 }, null, undefined]) {
    assert.equal(classifyApiError(value), 'other', JSON.stringify(value))
  }
})

test('isRetryableApiError 对 ApiError 只重试网络、限流与服务端繁忙，非 ApiError 一律可重试', () => {
  const cases: [unknown, boolean][] = [
    [http(400), false],
    [http(401), false],
    [http(402), false],
    [http(403), false],
    [http(404), false],
    [http(408), false],
    [http(413), false],
    [http(429), true],
    [http(500), true],
    [http(502), true],
    [http(599), true],
    [new ApiError('network', 'offline'), true],
    [new ApiError('http', 'no status'), false],
    [new ApiError('stream', 'stream failed'), false],
  ]
  for (const [error, expected] of cases) {
    assert.equal(isRetryableApiError(error), expected, String(error))
  }
  for (const value of [new Error('plain'), 'rate limit exceeded', { status: 401 }, null, undefined, 0]) {
    assert.equal(isRetryableApiError(value), true, JSON.stringify(value))
  }
})

test('getFileErrorCode 仅识别 400 且匹配已知附件失效文案', () => {
  assert.equal(getFileErrorCode(http(400, 'File_ids do not exist or are not created under your account')), 'fileIdMissing')
  assert.equal(getFileErrorCode(http(400, 'File data not found for file_id file-api-123')), 'fileDataMissing')
  assert.equal(getFileErrorCode(http(400, 'extra .source.file_id: invalid file_id suffix')), 'invalidFileId')
  for (const message of [
    'file_ids do not exist or are not created under your account',
    'file data not found for file_id',
    '.source.file_id: invalid file_id',
  ]) {
    assert.equal(getFileErrorCode(new ApiError('stream', message)), null, message)
    assert.equal(getFileErrorCode(http(401, message)), null, message)
  }
  for (const value of [
    http(400, 'rate limit exceeded'),
    http(429, 'File data not found for file_id'),
    new Error('file data not found for file_id'),
    'file data not found for file_id',
    { status: 400, message: 'file data not found for file_id' },
    null,
  ]) {
    assert.equal(getFileErrorCode(value), null, JSON.stringify(value))
  }
})

test('extractFileIds 提取 file-api 格式的 id，保留顺序并去重', () => {
  assert.deepEqual(extractFileIds('file-api-abc_123 and file-api-xyz-9'), ['file-api-abc_123', 'file-api-xyz-9'])
  assert.deepEqual(extractFileIds('file-api-a, file-api-a, FILE-API-B'), ['file-api-a'])
  assert.deepEqual(extractFileIds('file-api-a, file-api-A'), ['file-api-a', 'file-api-A'])
  assert.deepEqual(extractFileIds('prefixfile-api-embedded'), ['file-api-embedded'])
  assert.deepEqual(extractFileIds('no file ids here'), [])
  assert.deepEqual(extractFileIds(''), [])
})

test('getUploadErrorInfo 识别 400 中的数量、存储上限与解析失败文案', () => {
  assert.deepEqual(
    getUploadErrorInfo(
      http(400, 'User file count limit exceeded: limit 20 files are allowed')
    ),
    { code: 'fileCountLimit', limit: '20' }
  )
  assert.deepEqual(
    getUploadErrorInfo(http(400, 'User storage quota exceeded across all sub keys, limit 1024.5 GB')),
    { code: 'storageLimit', limit: '1024.5' }
  )
  for (const message of [
    'You have uploaded an unsupported file',
    'You have uploaded an invalid image',
    'The image is too large to process',
    'This file is password-protected',
    'Failed to recognize the file',
  ]) {
    assert.deepEqual(getUploadErrorInfo(http(400, message)), { code: 'parseFailed' }, message)
  }
})

test('getUploadErrorInfo 对其它状态、未知文案与非 ApiError 返回 null', () => {
  for (const error of [
    http(400, 'invalid purpose'),
    http(401, 'User file count limit exceeded limit 20'),
    http(429, 'The image is too large to process'),
    new ApiError('network', 'User storage quota exceeded limit 1 GB'),
    new Error('User file count limit exceeded limit 20'),
    'You have uploaded an unsupported file',
    { status: 400, message: 'password-protected' },
    null,
  ]) {
    assert.equal(getUploadErrorInfo(error), null, JSON.stringify(error))
  }
})
