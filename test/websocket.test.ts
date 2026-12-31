import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  decodeWsData,
  errorValue,
  extensionFor,
  messageToGetMessageValue,
  messageToNewMessageValue
} from '../src/websocket.js'
import type { ChatContent } from '../src/chat.js'

test('WebSocket 附件解析 data URL 和裸 base64', () => {
  const dataUrl = decodeWsData('data:text/plain;base64,SGVsbG8=')
  assert.equal(dataUrl.bytes.toString(), 'Hello')
  assert.equal(dataUrl.mime, 'text/plain')
  const raw = decodeWsData(Buffer.from('World').toString('base64'))
  assert.equal(raw.bytes.toString(), 'World')
  assert.equal(raw.mime, null)
  assert.throws(() => decodeWsData('data:text/plain,not-base64'))
  assert.throws(() => decodeWsData('!!!!'))
  assert.throws(() => decodeWsData('data:text/plain'))
})

test('WebSocket 附件扩展名按图片头和 MIME 判断', () => {
  assert.equal(extensionFor('image', null, Buffer.from([0x89, 0x50, 0x4e, 0x47])), 'png')
  assert.equal(extensionFor('image', null, Buffer.from([0xff, 0xd8, 0xff, 0x00])), 'jpg')
  assert.equal(extensionFor('audio', 'audio/mpeg', Buffer.alloc(0)), 'mp3')
  assert.equal(extensionFor('file', 'application/json', Buffer.alloc(0)), 'json')
  assert.equal(extensionFor('file', null, Buffer.alloc(0)), 'bin')
})

test('NewMessage / GetMessages 消息字段与图片 base64', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqpilot-ws-test-'))
  const image = path.join(dir, 'a.png')
  fs.writeFileSync(image, Buffer.from([1, 2, 3, 4]))
  const message: ChatContent = {
    username: 'Alice',
    imagePaths: [image, path.join(dir, 'missing.png')],
    text: '你好',
    time: '12-25 09:26:26',
    ownByMyself: false
  }
  const push = messageToNewMessageValue(message)
  assert.deepEqual(push, {
    time: '12-25 09:26:26',
    name: 'Alice',
    realName: 'Alice',
    content: '你好',
    ownByMySelf: false,
    image: [Buffer.from([1, 2, 3, 4]).toString('base64')]
  })
  const fetched = messageToGetMessageValue(message)
  assert.deepEqual(fetched.audios, [])
  assert.deepEqual(fetched.files, [])
  assert.deepEqual(fetched.image, push.image)
})

test('错误响应格式为 ok=false 和 why', () => {
  assert.equal(errorValue('不存在的群聊'), JSON.stringify({ ok: false, why: '不存在的群聊' }))
  assert.equal(errorValue(new Error('boom')), JSON.stringify({ ok: false, why: 'boom' }))
})
