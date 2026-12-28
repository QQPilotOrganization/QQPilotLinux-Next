import assert from 'node:assert/strict'
import test from 'node:test'
import { simulatedInputs, splitReplyMessages, type SimulatedInput } from '../src/qq-ui.js'

test('按 max_output 切块并保留 [[NEXT]] 分段', () => {
  assert.deepEqual(splitReplyMessages('aaaa[[NEXT]]bbbb', 2), ['aa', 'aa', 'bb', 'bb'])
  assert.deepEqual(splitReplyMessages('中文测试', 2), ['中文', '测试'])
  assert.deepEqual(splitReplyMessages('abc', 0), ['a', 'b', 'c'])
  assert.ok(splitReplyMessages('a[[NEXT]]b', 10).every((message) => !message.includes('[[NEXT]]')))
})

test('模拟输出逐字输入时保留开头、结尾和连续空格', () => {
  const paste = (character: string): SimulatedInput => ({ kind: 'paste', character })
  const space: SimulatedInput = { kind: 'space' }
  assert.deepEqual(simulatedInputs('a b'), [paste('a'), space, paste('b')])
  assert.deepEqual(simulatedInputs('  a  b '), [
    space, space, paste('a'), space, space, paste('b'), space
  ])
  assert.deepEqual(simulatedInputs(''), [])
  assert.deepEqual(simulatedInputs(' '), [space])
  // 中文、标点、制表符等非空格字符保持原来的粘贴方式。
  assert.deepEqual(simulatedInputs('你好\t！'), [
    paste('你'), paste('好'), paste('\t'), paste('！')
  ])
})
