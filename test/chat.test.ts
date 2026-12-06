import assert from 'node:assert/strict'
import test from 'node:test'
import { extractImagePaths, parseChatLog } from '../src/chat.js'

test('解析带图片和时间的聊天', () => {
  const sample = [
    'Alice: 11-25 08:10:36',
    '<img src="file:///tmp/a.png" />',
    '你好',
    '',
    'Bob: 11-25 08:11:00',
    '第二句'
  ].join('\n')
  const messages = parseChatLog(sample, 'Bob')
  assert.equal(messages.length, 2)
  assert.equal(messages[0]!.username, 'Alice')
  assert.equal(messages[0]!.time, '11-25 08:10:36')
  assert.deepEqual(messages[0]!.imagePaths, ['/tmp/a.png'])
  assert.equal(messages[0]!.text, '你好')
  assert.equal(messages[0]!.ownByMyself, false)
  assert.equal(messages[1]!.ownByMyself, true)
})

test('没有图片标签时保持文本', () => {
  const { imagePaths, cleanText } = extractImagePaths('纯文本\n第二行')
  assert.deepEqual(imagePaths, [])
  assert.equal(cleanText, '纯文本\n第二行')
})

test('Windows file:/// 路径归一化', () => {
  const { imagePaths } = extractImagePaths('<img src="file:///D:/Pictures/a%20b.jpg">')
  assert.equal(imagePaths.length, 1)
  assert.ok(imagePaths[0]!.includes('D:'))
  assert.ok(imagePaths[0]!.includes('a b.jpg'))
})
