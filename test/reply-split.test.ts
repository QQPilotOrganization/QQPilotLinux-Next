import assert from 'node:assert/strict'
import test from 'node:test'
import { splitReplyMessages } from '../src/qq-ui.js'

test('按 max_output 切块并保留 [[NEXT]] 分段', () => {
  assert.deepEqual(splitReplyMessages('aaaa[[NEXT]]bbbb', 2), ['aa', 'aa', 'bb', 'bb'])
  assert.deepEqual(splitReplyMessages('中文测试', 2), ['中文', '测试'])
  assert.deepEqual(splitReplyMessages('abc', 0), ['a', 'b', 'c'])
  assert.ok(splitReplyMessages('a[[NEXT]]b', 10).every((message) => !message.includes('[[NEXT]]')))
})
