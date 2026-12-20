/**
 * 离线用例：附件扩展名、MIME 与展示类型映射、上传 purpose、扩展名展示和体积格式化。
 * 同时覆盖 Object.prototype 属性名不能被当作映射项，不访问网络或 IndexedDB。
 */
import assert from 'node:assert/strict'
import { after, test } from 'node:test'

const API_ORIGIN = 'https://api.example.invalid'
const originalApiOrigin = Object.getOwnPropertyDescriptor(globalThis, '__API_ORIGIN__')
const host = globalThis as unknown as Record<string, unknown>
host.__API_ORIGIN__ = API_ORIGIN

const {
  formatSize,
  getExtension,
  getFileExt,
  getFileViewType,
  getUploadPurpose,
  isAcceptedExt,
  isImage,
  resolveMimeType,
} = await import('./attachments.js')

after(() => {
  if (originalApiOrigin) {
    Object.defineProperty(globalThis, '__API_ORIGIN__', originalApiOrigin)
  } else {
    Reflect.deleteProperty(globalThis, '__API_ORIGIN__')
  }
})

const fileOf = (name: string, type = ''): File => new File(['x'], name, { type })

const PROTOTYPE_NAMES = ['x.constructor', 'x.__proto__', 'x.CONSTRUCTOR', 'x.__PROTO__']

test('getFileExt 取最后一个点后的扩展名并转成小写', () => {
  const cases: Array<[string, string]> = [
    ['photo.PNG', 'png'],
    ['report.Final.Pdf', 'pdf'],
    ['archive.tar.gz', 'gz'],
    ['.env', ''],
    ['.env.local', 'local'],
    ['README', ''],
    ['file.', ''],
    ['', ''],
  ]
  for (const [name, expected] of cases) {
    assert.equal(getFileExt(name), expected, name)
  }
})

test('isAcceptedExt 按小写扩展名白名单接受或拒绝文件', () => {
  for (const name of ['photo.PNG', 'manual.Pdf', 'diagram.svg', 'notes.txt', 'slides.pptx']) {
    assert.equal(isAcceptedExt(name), true, name)
  }
  for (const name of [
    'program.exe',
    'archive.7z',
    'x.constructor',
    'x.__proto__',
    'README',
    '.env',
  ]) {
    assert.equal(isAcceptedExt(name), false, name)
  }
})

test('getUploadPurpose 对版面解析文档返回 rich_layout_recognition', () => {
  for (const name of ['manual.pdf', 'MANUAL.PDF', 'manual.doc', 'manual.docx', 'slides.ppt']) {
    assert.equal(getUploadPurpose(name, false), 'rich_layout_recognition', name)
  }
  assert.equal(getUploadPurpose('slides.pptx', false), 'rich_layout_recognition')
})

test('getUploadPurpose 对其他非图片文件返回 user_data，包括原型名和文件名 constructor', () => {
  for (const name of [
    'notes.txt',
    'sheet.xlsx',
    'photo.png',
    'README',
    'constructor',
    'x.constructor',
    'x.__proto__',
  ]) {
    assert.equal(getUploadPurpose(name, false), 'user_data', name)
  }
})

test('getUploadPurpose 对图片一律返回 null，不传 purpose', () => {
  for (const name of ['photo.png', 'manual.pdf', 'x.constructor', 'README']) {
    assert.equal(getUploadPurpose(name, true), null, name)
  }
})

test('resolveMimeType 优先使用 File.type，即使扩展名可推断或属于原型名', () => {
  assert.equal(resolveMimeType(fileOf('photo.png', 'application/x-custom')), 'application/x-custom')
  assert.equal(resolveMimeType(fileOf('unknown.text', 'text/plain')), 'text/plain')
  assert.equal(
    resolveMimeType(fileOf('x.constructor', 'application/x-custom')),
    'application/x-custom'
  )
})

test('resolveMimeType 在 type 为空时按图片扩展名补齐', () => {
  const cases: Array<[string, string]> = [
    ['photo.png', 'image/png'],
    ['photo.jpg', 'image/jpeg'],
    ['photo.jpeg', 'image/jpeg'],
    ['animation.gif', 'image/gif'],
    ['photo.webp', 'image/webp'],
    ['photo.PNG', 'image/png'],
    ['archive.final.JpEg', 'image/jpeg'],
  ]
  for (const [name, expected] of cases) {
    assert.equal(resolveMimeType(fileOf(name)), expected, name)
  }
})

test('resolveMimeType 对未知、无扩展名或未配置的后缀返回空串', () => {
  for (const name of ['unknown.text', 'manual.pdf', 'README', '.env', 'archive.final.unknown']) {
    assert.equal(resolveMimeType(fileOf(name)), '', name)
  }
})

test('resolveMimeType 不读取 Object.prototype 属性且始终返回字符串', () => {
  for (const name of PROTOTYPE_NAMES) {
    const mime = resolveMimeType(fileOf(name))
    assert.equal(typeof mime, 'string', name)
    assert.equal(mime, '', name)
  }
})

test('getFileViewType 识别展示用 MIME，兼容大小写和多个点', () => {
  const cases: Array<[string, string]> = [
    ['image.png', 'image/png'],
    ['image.jpg', 'image/jpeg'],
    ['image.jpeg', 'image/jpeg'],
    ['image.gif', 'image/gif'],
    ['image.webp', 'image/webp'],
    ['image.apng', 'image/apng'],
    ['image.jpe', 'image/jpeg'],
    ['image.jfif', 'image/jpeg'],
    ['image.pjp', 'image/pjpeg'],
    ['image.pjpeg', 'image/pjpeg'],
    ['image.bmp', 'image/bmp'],
    ['image.dib', 'image/bmp'],
    ['image.ico', 'image/x-icon'],
    ['image.cur', 'image/x-icon'],
    ['image.avif', 'image/avif'],
    ['image.avifs', 'image/avif'],
    ['image.tif', 'image/tiff'],
    ['image.tiff', 'image/tiff'],
    ['image.heic', 'image/heic'],
    ['image.heif', 'image/heif'],
    ['image.svg', 'image/svg+xml'],
    ['document.pdf', 'application/pdf'],
    ['IMAGE.PNG', 'image/png'],
    ['REPORT.PDF', 'application/pdf'],
    ['archive.final.SVG', 'image/svg+xml'],
  ]
  for (const [name, expected] of cases) {
    assert.equal(getFileViewType(name), expected, name)
  }
})

test('getFileViewType 对未知或无扩展名的文件返回空串', () => {
  for (const name of ['unknown.text', 'README', '.env', '.env.local', 'manual.docx']) {
    assert.equal(getFileViewType(name), '', name)
  }
})

test('getFileViewType 不读取 Object.prototype 属性且始终返回字符串', () => {
  for (const name of PROTOTYPE_NAMES) {
    const viewType = getFileViewType(name)
    assert.equal(typeof viewType, 'string', name)
    assert.equal(viewType, '', name)
    assert.equal(viewType.startsWith('image/'), false, name)
  }
})

test('getExtension 返回最后一个后缀的大写形式', () => {
  const cases: Array<[string, string]> = [
    ['report.pdf', 'PDF'],
    ['photo.JPG', 'JPG'],
    ['archive.tar.Gz', 'GZ'],
    ['.env', ''],
    ['.env.local', 'LOCAL'],
    ['README', ''],
    ['file.', ''],
    ['', ''],
  ]
  for (const [name, expected] of cases) {
    assert.equal(getExtension(name), expected, name)
  }
})

test('isImage 仅对 image/ 前缀的 MIME 返回 true', () => {
  for (const mimeType of ['image/png', 'image/svg+xml', 'image/webp']) {
    assert.equal(isImage(mimeType), true, mimeType)
  }
  for (const mimeType of ['application/pdf', 'text/plain', '', 'IMAGE/PNG', 'not/image/png']) {
    assert.equal(isImage(mimeType), false, mimeType)
  }
})

test('formatSize 小于 1024 字节时保留字节单位', () => {
  const cases: Array<[number, string]> = [
    [0, '0 B'],
    [1, '1 B'],
    [1023, '1023 B'],
  ]
  for (const [bytes, expected] of cases) {
    assert.equal(formatSize(bytes), expected, String(bytes))
  }
})

test('formatSize 在 1024 字节起的 KB、MB、GB 边界换算', () => {
  const KB = 1024
  const MB = 1024 ** 2
  const GB = 1024 ** 3
  const cases: Array<[number, string]> = [
    [KB, '1.0 KB'],
    [10 * KB, '10 KB'],
    [1.5 * MB, '1.5 MB'],
    [MB, '1.0 MB'],
    [GB, '1.0 GB'],
  ]
  for (const [bytes, expected] of cases) {
    assert.equal(formatSize(bytes), expected, String(bytes))
  }
})
