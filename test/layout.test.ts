import assert from 'node:assert/strict'
import test from 'node:test'
import { QQLayout } from '../src/layout.js'

test('1285×720 窗口的相对映射', () => {
  const layout = new QQLayout({ x: 0, y: 0, width: 1285, height: 720 })
  const chatList = layout.chatList
  assert.ok(chatList.x >= 50 && chatList.x <= 70)
  assert.ok(chatList.width > 150 && chatList.width < 200)
  const input = layout.inputPoint
  assert.equal(input.x, Math.round(1285 * 0.55))
  assert.equal(input.y, Math.round(720 * 0.87))
})

test('放大到 GNOME 截图尺寸后仍按比例', () => {
  const layout = new QQLayout({ x: 0, y: 40, width: 1869, height: 1047 })
  const input = layout.inputPoint
  assert.equal(input.x, Math.round(1869 * 0.55))
  assert.equal(input.y, 40 + Math.round(1047 * 0.87))
})

test('框选终点抬到窗口顶部，触发自动向上滚动', () => {
  const layout = new QQLayout({ x: 0, y: 0, width: 1285, height: 720 })
  assert.equal(layout.dragEnd.y, 0)
  assert.ok(layout.dragEnd.y < layout.conversation.y)
  assert.equal(layout.dragEnd.x, Math.round((435 / 2240) * 1285))

  // 窗口不在 (0,0) 时，终点仍然相对于窗口顶部。
  const moved = new QQLayout({ x: 100, y: 50, width: 1285, height: 720 })
  assert.equal(moved.dragEnd.y, 50)
  assert.equal(moved.dragEnd.x, 100 + Math.round((435 / 2240) * 1285))
})
