import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { TinyLangJaccard, defaultDatasetPath, jaccardSimilarity } from '../src/builtin.js'

test('Jaccard 相似度与 Windows 版一致', () => {
  assert.equal(jaccardSimilarity('abc', 'cba'), 1)
  assert.equal(jaccardSimilarity('', ''), 1)
  assert.equal(jaccardSimilarity('abc', ''), 0)
  assert.equal(jaccardSimilarity('abc', 'xyz'), 0)
  assert.ok(Math.abs(jaccardSimilarity('你好', '你好啊') - 2 / 3) < 1e-12)
})

test('回答最相似问题，打平保留文件顺序', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqpilot-builtin-'))
  const file = path.join(dir, 'dataset.json')
  fs.writeFileSync(file, JSON.stringify({ 你好: '你好呀', 再见: '拜拜', ab: 'first', ba: 'second' }))
  const model = TinyLangJaccard.load(file)
  assert.equal(model.answer('你好啊'), '你好呀')
  assert.equal(model.answer('再见'), '拜拜')
  assert.equal(model.answer('ab'), 'first')
})

test('Windows 数据集能加载', () => {
  const file = defaultDatasetPath()
  const model = TinyLangJaccard.load(file)
  assert.ok(model.size > 1000, `dataset size ${model.size}`)
  assert.ok((model.answer('neko的功能是什么？') ?? '').length > 0)
})
