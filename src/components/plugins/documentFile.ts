import {
  MAX_DOCUMENT_IMPORT_TEXT_BYTES,
  isSafeDocumentMime,
  type SlotDocumentExportOutcome,
} from '../dsc-plugin-engine/pluginDocuments.js'

/**
 * 本地文件导入/导出的宿主内部安全 helper。
 * 只读用户主动选中的文本文件内容, 插件永远拿不到 File、路径或文件系统;
 * 导出逐字使用插件生成的文本, 宿主只清洗文件名并触发下载, 不重新序列化。
 */

/** 只依赖 File 的这三个成员, 便于 Node 测试用夹具对象驱动 */
export type SelectedTextFile = {
  readonly name: string
  readonly size: number
  readonly type: string
  text(): Promise<string>
}

export type TextFileReadFailure = 'too-large' | 'not-text' | 'read-failed'

export type TextFileReadResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly code: TextFileReadFailure; readonly message?: string }

const MAX_DOCUMENT_DOWNLOAD_NAME_LENGTH = 120
const DEFAULT_DOWNLOAD_NAME = 'document.txt'
const RESERVED_NAME_CHAR_PATTERN = /[<>:"|?*]/g

const replaceUnsafeNameChars = (name: string): string => {
  let out = ''
  for (const char of name) {
    const code = char.codePointAt(0) ?? 0
    out += code <= 0x1f || code === 0x7f ? '_' : char
  }
  return out.replace(RESERVED_NAME_CHAR_PATTERN, '_')
}

/** 文本 MIME: text/* 与常见的 application 文本格式; 空 MIME 交给内容检查兜底 */
export const isTextualFileMime = (mime: string): boolean => {
  const normalized = mime.split(';', 1)[0].trim().toLowerCase()
  if (normalized === '') {
    return true
  }
  if (normalized.startsWith('text/')) {
    return true
  }
  if (
    normalized.endsWith('+json') ||
    normalized.endsWith('+xml') ||
    normalized === 'application/json' ||
    normalized === 'application/xml' ||
    normalized === 'application/yaml' ||
    normalized === 'application/x-yaml' ||
    normalized === 'application/toml' ||
    normalized === 'application/javascript' ||
    normalized === 'application/x-ndjson'
  ) {
    return true
  }
  return false
}

/** 读取用户主动选择的文本文件; 超限、明显二进制(含 NUL)或读失败都给出可判定的原因 */
export const readSelectedTextFile = async (
  file: SelectedTextFile,
  maxBytes = MAX_DOCUMENT_IMPORT_TEXT_BYTES
): Promise<TextFileReadResult> => {
  if (!Number.isFinite(file.size) || file.size < 0 || file.size > maxBytes) {
    return { ok: false, code: 'too-large' }
  }
  if (!isTextualFileMime(file.type)) {
    return { ok: false, code: 'not-text' }
  }
  let text: string
  try {
    text = await file.text()
  } catch (error) {
    return {
      ok: false,
      code: 'read-failed',
      ...(error instanceof Error ? { message: error.message } : {}),
    }
  }
  if (new TextEncoder().encode(text).byteLength > maxBytes) {
    return { ok: false, code: 'too-large' }
  }
  if (text.includes('\u0000')) {
    return { ok: false, code: 'not-text' }
  }
  return { ok: true, text }
}

/**
 * 清洗插件给出的完整文件名: 只保留最后一段、去掉控制与保留字符、规避 Windows 设备名与尾部点空格,
 * 限制长度; 任何输入都返回非空的普通文件名(兜底 document.txt), 不含目录分隔。
 */
export const sanitizeDocumentFileName = (raw: string): string => {
  const parts = raw.split(/[\\/]+/)
  let name = parts.length > 0 ? parts[parts.length - 1] : ''
  name = replaceUnsafeNameChars(name)
  name = name.replace(/[ .]+$/g, '').replace(/^[ ]+/g, '').replace(/^\.+/, '')
  if (name === '') {
    return DEFAULT_DOWNLOAD_NAME
  }
  const deviceName = name.split('.', 1)[0].toUpperCase()
  if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/.test(deviceName)) {
    name = '_' + name
  }
  if (name.length > MAX_DOCUMENT_DOWNLOAD_NAME_LENGTH) {
    const dot = name.lastIndexOf('.')
    const suffix = dot > 0 && name.length - dot <= 16 ? name.slice(dot) : ''
    name = name.slice(0, MAX_DOCUMENT_DOWNLOAD_NAME_LENGTH - suffix.length) + suffix
  }
  name = name.replace(/[ .]+$/g, '')
  return name === '' ? DEFAULT_DOWNLOAD_NAME : name
}

/** 在浏览器里触发一次 Blob 下载; 文本原样写入 Blob, 不重新 JSON.stringify */
export const downloadDocumentExport = (
  result: Extract<SlotDocumentExportOutcome, { readonly ok: true }>
): boolean => {
  if (!isSafeDocumentMime(result.mime)) {
    return false
  }
  const blob = new Blob([result.text], { type: result.mime })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = sanitizeDocumentFileName(result.fileName)
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  return true
}
