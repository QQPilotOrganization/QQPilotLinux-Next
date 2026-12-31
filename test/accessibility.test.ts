import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildFastChatContents,
  formatPromptWithChatName,
  learnUsernamesFromCopy,
  lookupUsername,
  parseUnreadDisplayValue,
  resetUsernameTable,
  type TreeMessage
} from '../src/accessibility.js'
import type { ChatContent } from '../src/chat.js'

function treeMessage(sender: string, text: string, own = false, offscreen = false): TreeMessage {
  return { id: '', sender, text, time: '12:00', ownByMyself: own, offscreen }
}

test('未读角标文本解析为数字', () => {
  assert.equal(parseUnreadDisplayValue('7'), 7)
  assert.equal(parseUnreadDisplayValue('99+'), 99)
  assert.equal(parseUnreadDisplayValue('  3条未读'), 3)
  assert.equal(parseUnreadDisplayValue('无'), null)
})

test('快速模式只保留可见的非空文本消息', () => {
  resetUsernameTable()
  const contents = buildFastChatContents([
    treeMessage('Alice', '快速模式可见消息XYZ'),
    treeMessage('Bob', '旧消息', false, true),
    treeMessage('', '我自己发的', true),
    treeMessage('Carol', '   ')
  ], '我')
  assert.equal(contents.length, 2)
  assert.deepEqual(contents[0], {
    username: 'Alice', imagePaths: [], text: '快速模式可见消息XYZ', time: '12:00', ownByMyself: false
  })
  assert.deepEqual(contents[1], {
    username: '我', imagePaths: [], text: '我自己发的', time: '12:00', ownByMyself: true
  })
})

test('从框选复制学习文字到真实用户名的对应表并标记歧义', () => {
  resetUsernameTable()
  const parsed: ChatContent[] = [
    { username: 'Alice', imagePaths: [], text: '你好', time: '12:00', ownByMyself: false },
    { username: 'Bob', imagePaths: [], text: '在吗', time: '12:01', ownByMyself: false },
    { username: 'Nobody', imagePaths: [], text: '树里没有这句话', time: '12:02', ownByMyself: false }
  ]
  const before = [treeMessage('Alice', '你好'), treeMessage('Bob', '在吗')]
  const after = [treeMessage('Alice', '你好'), treeMessage('Bob', '在吗')]
  assert.equal(learnUsernamesFromCopy(parsed, before, after), 2)
  assert.equal(lookupUsername('你好'), 'Alice')
  assert.equal(lookupUsername('在吗'), 'Bob')
  assert.equal(lookupUsername('树里没有这句话'), null)

  // 同一段文字被另一个成员发过：标记为歧义，之后查表不返回名字。
  assert.equal(learnUsernamesFromCopy([
    { username: 'Carol', imagePaths: [], text: '你好', time: '12:03', ownByMyself: false }
  ], before, after), 1)
  assert.equal(lookupUsername('你好'), null)
})

test('快速模式优先使用学到的真实用户名', () => {
  resetUsernameTable()
  learnUsernamesFromCopy(
    [{ username: '真实昵称', imagePaths: [], text: '同一句话', time: '12:00', ownByMyself: false }],
    [treeMessage('显示名', '同一句话')],
    [treeMessage('显示名', '同一句话')]
  )
  const contents = buildFastChatContents([treeMessage('显示名', '同一句话')], '我')
  assert.equal(contents[0]!.username, '真实昵称')
})

test('聊天名称追加到提示词结尾', () => {
  assert.equal(formatPromptWithChatName('你是一个助手', '测试群'), '你是一个助手\n当前聊天名称：测试群')
  assert.equal(formatPromptWithChatName('你是一个助手\n\n', '测试群'), '你是一个助手\n当前聊天名称：测试群')
  assert.equal(formatPromptWithChatName('', '测试群'), '当前聊天名称：测试群')
})
