/**
 * 离线用例：安装期冲突判定只看清单 id 与 conflicts，双向声明合并为 mutual，
 * 同 id 留给重名判定，不在这里重复报冲突。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { detectInstallConflicts } from './installConflicts.js'

test('单向声明分别按新插件声明与已安装插件反向声明给出方向', () => {
  assert.deepEqual(detectInstallConflicts({ id: 'dsc-a', conflicts: ['dsc-b'] }, [{ id: 'dsc-b' }]), [
    { kind: 'single', declarer: 'dsc-a', target: 'dsc-b' },
  ])
  assert.deepEqual(detectInstallConflicts({ id: 'dsc-a' }, [{ id: 'dsc-b', conflicts: ['dsc-a'] }]), [
    { kind: 'single', declarer: 'dsc-b', target: 'dsc-a' },
  ])
})

test('双方都声明时合并为一条 mutual，只声明一方时保持 single', () => {
  assert.deepEqual(
    detectInstallConflicts({ id: 'dsc-a', conflicts: ['dsc-b'] }, [{ id: 'dsc-b', conflicts: ['dsc-a'] }]),
    [{ kind: 'mutual', declarer: 'dsc-a', target: 'dsc-b' }]
  )
})

test('同 id 与未声明的已安装插件不产生冲突记录', () => {
  assert.deepEqual(
    detectInstallConflicts(
      { id: 'dsc-a', conflicts: ['dsc-a', 'dsc-b'] },
      [{ id: 'dsc-a', conflicts: ['dsc-a'] }, { id: 'dsc-c' }]
    ),
    []
  )
})

test('多个冲突对象按已安装顺序返回，反向声明只由对方发起', () => {
  assert.deepEqual(
    detectInstallConflicts(
      { id: 'dsc-a', conflicts: ['dsc-c'] },
      [
        { id: 'dsc-b', conflicts: ['dsc-a'] },
        { id: 'dsc-c', conflicts: ['dsc-a'] },
        { id: 'dsc-d' },
      ]
    ),
    [
      { kind: 'single', declarer: 'dsc-b', target: 'dsc-a' },
      { kind: 'mutual', declarer: 'dsc-a', target: 'dsc-c' },
    ]
  )
})
