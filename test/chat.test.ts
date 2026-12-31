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

test('单独 CR 也切分消息，空白行被跳过', () => {
  const sample = ' Alice : 11-25 08:10:36 \r第一行\r   \r第二行\r\rBob: 11-25 08:11:00\r好'
  const messages = parseChatLog(sample, 'Bob')
  assert.equal(messages.length, 2)
  assert.equal(messages[0]!.username, ' Alice ')
  assert.equal(messages[0]!.text, '第一行\n第二行')
  assert.equal(messages[1]!.ownByMyself, true)
})

test('非 file:// 图片 src 也保留路径', () => {
  const { imagePaths } = extractImagePaths('<img src="/tmp/a.png">')
  assert.deepEqual(imagePaths, ['/tmp/a.png'])
})

test('兼容 QQ Linux 复制出的完整日期时间', () => {
  const sample = [
    '龙涎香: 2026-12-27 13:21:19',
    '截图',
    '',
    'Screenshot: 2026-12-27 14:24:53',
    '[图片]'
  ].join('\n')
  const messages = parseChatLog(sample, '龙涎香')
  assert.equal(messages.length, 2)
  assert.equal(messages[0]!.username, '龙涎香')
  assert.equal(messages[0]!.time, '2026-12-27 13:21:19')
  assert.equal(messages[0]!.ownByMyself, true)
  assert.equal(messages[1]!.username, 'Screenshot')
  assert.equal(messages[1]!.ownByMyself, false)
})
