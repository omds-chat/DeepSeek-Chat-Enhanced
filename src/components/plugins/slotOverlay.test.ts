/**
 * 离线用例: 全局通知栈的指针与无障碍契约.
 * 通知卡只展示文本, 没有动作、链接或关闭控件; 栈与卡片都必须放行指针事件,
 * 否则右上角悬浮层会在移动端抽屉或弹层之上截获底层控件点击.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const ROOT = new URL('../../../../../', import.meta.url)
const readSource = (path: string): string => readFileSync(new URL(path, ROOT), 'utf8')
const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '')

/** 取顶层类选择器的规则体; 只认行首顶格的类名, 不误命中 @media 内的嵌套规则 */
const ruleBody = (css: string, selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp('(?:^|\\n)' + escaped + '\\s*\\{([^}]*)\\}').exec(stripComments(css))
  assert.ok(match !== null, '缺少 ' + selector + ' 规则')
  const body = match[1]
  assert.ok(body !== undefined, selector + ' 规则体为空')
  return body
}

/** 规则体内 pointer-events 的取值; 未声明时为 null */
const pointerEvents = (body: string): string | null => {
  const match = /(?:^|;)\s*pointer-events\s*:\s*([^;]+)/.exec(body)
  return match === null ? null : (match[1] ?? '').trim()
}

test('全局通知栈与通知卡都不接收指针事件', () => {
  const css = readSource('src/components/plugins/PluginSlots.module.css')
  assert.equal(pointerEvents(ruleBody(css, '.overlayStack')), 'none')
  assert.equal(pointerEvents(ruleBody(css, '.overlayCard')), 'none')
})

test('全局通知栈保持只读状态区, 通知文本不依赖指针交互', () => {
  const source = readSource('src/components/plugins/SlotSurfaces.tsx')
  const start = source.indexOf('export const PluginNoticeStack')
  assert.ok(start >= 0, '缺少 PluginNoticeStack')
  const end = source.indexOf('\n}\n', start)
  assert.ok(end > start, '未找到 PluginNoticeStack 结束位置')
  const block = source.slice(start, end)

  assert.match(block, /role="status"/)
  assert.match(block, /aria-live="polite"/)
  assert.match(block, /\{row\.text\}/)
  assert.doesNotMatch(block, /\bon[A-Z][A-Za-z]*\s*=/)
  assert.doesNotMatch(block, /<(?:button|a|input|select|textarea)\b/)
  assert.doesNotMatch(block, /\b(?:tabIndex|href)\b/)
})
