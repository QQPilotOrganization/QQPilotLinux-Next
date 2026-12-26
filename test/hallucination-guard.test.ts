import assert from 'node:assert/strict'
import test from 'node:test'
import { extractContent } from '../src/hallucination-guard.js'

test('提取结构化回复里的 content 段', () => {
  const src = '[time]\n12-25 09:26:26\n\n[username]\nBob\n\n[content]\n你好'
  assert.equal(extractContent(src), '你好')
})

test('普通回复原样返回并去掉首尾空白', () => {
  const src = '  你好11111--&&6^2317  '
  assert.equal(extractContent(src), '你好11111--&&6^2317')
})

test('重复的 content 段拼接返回', () => {
  const src = '[content]\n第一段\n[content]\n第二段'
  assert.equal(extractContent(src), '第一段\n第二段')
})

test('有标记但没有 content 时保留整段输出', () => {
  const src = '[time]\n12-25 09:26:26\n\n[username]\nBob'
  assert.equal(extractContent(src), src)
})

test('支持标记与内容同一行', () => {
  assert.equal(extractContent('[content] 你好\n'), '你好')
})

test('未知标记保留在 content 里', () => {
  const src = '[time] 12:00\n[username] neko\n[content]\n第一行\n[图片]\n第二行'
  assert.equal(extractContent(src), '第一行\n[图片]\n第二行')
})

test('标记大小写不敏感且忽略空白', () => {
  const src = '[ TIME ]\n12:00\n[ USERNAME ]\nneko\n[ Content ]\n你好'
  assert.equal(extractContent(src), '你好')
})

test('普通文本中间的标记不会触发截取', () => {
  const src = '示例代码里的标记：\n[content]\n这只是示例。'
  assert.equal(extractContent(src), src)
})

test('开头的空行不影响结构化解析', () => {
  assert.equal(extractContent('\n\n[content]\n你好\n'), '你好')
})
