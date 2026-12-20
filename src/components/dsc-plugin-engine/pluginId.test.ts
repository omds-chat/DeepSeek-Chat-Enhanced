/**
 * 离线用例：插件名剥作用域、插件 id 收敛与问题说明，全部只处理字符串。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pluginIdProblem, pluginIdProblemText, stripScope, toPluginId } from './pluginId.js'

test('剥作用域只对以 @ 开头且含斜杠的登记名生效', () => {
  assert.equal(stripScope('@scope/dsc-plugin'), 'dsc-plugin')
  assert.equal(stripScope('@scope/nested/dsc-plugin'), 'nested/dsc-plugin')
  assert.equal(stripScope('dsc-plugin'), 'dsc-plugin')
  assert.equal(stripScope(''), '')
  assert.equal(stripScope('@scope'), '@scope')
  assert.equal(stripScope('@/dsc-plugin'), 'dsc-plugin')
  assert.equal(stripScope('scope/dsc-plugin'), 'scope/dsc-plugin')
})

test('插件 id 的合法长度与字符边界按清单规则判定', () => {
  assert.equal(pluginIdProblem('abc'), null)
  assert.equal(pluginIdProblem('a'.repeat(64)), null)
  assert.equal(pluginIdProblem('ab'), 'length')
  assert.equal(pluginIdProblem('a'.repeat(65)), 'length')
  assert.equal(pluginIdProblem(''), 'charset')
  assert.equal(pluginIdProblem('1abc'), 'charset')
  assert.equal(pluginIdProblem('Abc'), 'charset')
  assert.equal(pluginIdProblem('abc_def'), 'charset')
  assert.equal(pluginIdProblem('ab.'), 'charset')
  assert.equal(pluginIdProblem('a'.repeat(65) + '_'), 'charset')
})

test('插件名收敛时去作用域、转小写、折叠非法字符并去首尾连字符', () => {
  assert.equal(toPluginId('@Scope/Hello World'), 'hello-world')
  assert.equal(toPluginId('  DSC_X++  '), 'dsc-x')
  assert.equal(toPluginId('dsc-plugin-2'), 'dsc-plugin-2')
  assert.equal(toPluginId('___abcd___'), 'abcd')
  assert.equal(toPluginId('1dsc-plugin'), null)
  assert.equal(toPluginId('ab'), null)
  assert.equal(toPluginId('@scope/!!!'), null)
  assert.equal(toPluginId(''), null)
  assert.equal(toPluginId('a'.repeat(64)), 'a'.repeat(64))
  assert.equal(toPluginId('a'.repeat(65)), null)
})

test('问题说明区分长度与字符形态，并指向收敛后的 id', () => {
  assert.equal(pluginIdProblemText('@scope/Hello World'), null)
  assert.equal(
    pluginIdProblemText('AB'),
    'plugin name "AB" converges to id "ab", which must be 3 to 64 characters; rename the plugin'
  )
  const long = 'a'.repeat(65)
  const longText =
    'plugin name "' +
    long +
    '" converges to id "' +
    long +
    '", which must be 3 to 64 characters; rename the plugin'
  assert.equal(pluginIdProblemText(long), longText)
  assert.equal(
    pluginIdProblemText('@scope/!!!'),
    'plugin name "@scope/!!!" converges to an empty id, which must start with a lowercase letter and use only lowercase letters, digits and hyphens; rename the plugin'
  )
  assert.equal(
    pluginIdProblemText('1Bad_Name'),
    'plugin name "1Bad_Name" converges to id "1bad-name", which must start with a lowercase letter and use only lowercase letters, digits and hyphens; rename the plugin'
  )
})
