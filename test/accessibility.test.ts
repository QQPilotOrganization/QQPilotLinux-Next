import assert from 'node:assert/strict'
import test from 'node:test'
import {
  FifoMap,
  USERNAME_TABLE_CAPACITY,
  buildFastChatContents,
  formatPromptWithChatName,
  learnUsernamesFromCopy,
  lookupUsername,
  parseUnreadDisplayValue,
  pickMessageDragStart,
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

test('FifoMap 达到上限后淘汰最早插入的键，更新不改变顺序', () => {
  const map = new FifoMap<string, number>(2)
  map.set('a', 1)
  map.set('b', 2)
  // 更新已有键不应把它移到队尾。
  map.set('a', 10)
  map.set('c', 3)
  assert.equal(map.get('a'), undefined)
  assert.equal(map.get('b'), 2)
  assert.equal(map.get('c'), 3)
  assert.equal(map.size, 2)
  map.clear()
  assert.equal(map.size, 0)

  const empty = new FifoMap<string, number>(0)
  empty.set('a', 1)
  assert.equal(empty.size, 0)
  assert.equal(empty.get('a'), undefined)
})

test('用户名对应表容量为 3000 并淘汰最早的消息', () => {
  resetUsernameTable()
  assert.equal(USERNAME_TABLE_CAPACITY, 3000)
  const parsed: ChatContent[] = []
  const snapshot: TreeMessage[] = []
  for (let i = 0; i < USERNAME_TABLE_CAPACITY + 1; i += 1) {
    const text = `message-${i}`
    parsed.push({ username: `user-${i}`, imagePaths: [], text, time: '12:00', ownByMyself: false })
    snapshot.push(treeMessage(`user-${i}`, text))
  }
  assert.equal(learnUsernamesFromCopy(parsed, snapshot, snapshot), USERNAME_TABLE_CAPACITY + 1)
  assert.equal(lookupUsername('message-0'), null)
  assert.equal(lookupUsername('message-1'), 'user-1')
  assert.equal(lookupUsername(`message-${USERNAME_TABLE_CAPACITY}`), `user-${USERNAME_TABLE_CAPACITY}`)
  resetUsernameTable()
})

test('框选起点选最后一条可见消息行，并裁剪到消息区域可见范围', () => {
  const viewport = { x: 247, y: 92, width: 854, height: 417 }
  const candidates = [
    { offscreen: false, bounds: { x: 247, y: 29, width: 854, height: 80 } },
    { offscreen: false, bounds: { x: 247, y: 109, width: 854, height: 80 } },
    { offscreen: false, bounds: { x: 247, y: 189, width: 854, height: 80 } },
    { offscreen: true, bounds: { x: 247, y: 269, width: 854, height: 80 } }
  ]
  // 最后一条 offscreen 的消息会被跳过，取上一条可见消息的中心。
  assert.deepEqual(pickMessageDragStart(candidates, viewport), { x: 297, y: 229 })
  assert.equal(pickMessageDragStart([], viewport), null)
})
