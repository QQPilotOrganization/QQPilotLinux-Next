import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { PNG } from 'pngjs'
import { findCopyTemplate, findTemplate } from '../src/template-match.js'
import type { PngImage } from '../src/red-dot.js'

function image(width: number, height: number): PngImage {
  const data = Buffer.alloc(width * height * 4, 255)
  return { width, height, data }
}

function paste(target: PngImage, template: PngImage, x0: number, y0: number): void {
  for (let y = 0; y < template.height; y += 1) {
    for (let x = 0; x < template.width; x += 1) {
      const from = (y * template.width + x) * 4
      const to = ((y0 + y) * target.width + (x0 + x)) * 4
      for (let channel = 0; channel < 4; channel += 1) target.data[to + channel] = template.data[from + channel]!
    }
  }
}

test('Windows copy.png 模板能定位复制按钮', () => {
  const png = PNG.sync.read(fs.readFileSync('data/templates/copy.png'))
  const template: PngImage = { width: png.width, height: png.height, data: png.data }
  const canvas = image(1280, 720)
  paste(canvas, template, 900, 560)
  const point = findCopyTemplate(canvas)
  assert.ok(point !== null)
  assert.ok(Math.abs(point.x - (900 + template.width / 2)) <= 2)
  assert.ok(Math.abs(point.y - (560 + template.height / 2)) <= 2)
  assert.ok(point.score < 30)
})

test('空白截图不会命中模板', () => {
  assert.equal(findCopyTemplate(image(1280, 720)), null)
})

test('深色截图自动反色后仍能命中 Windows 模板', () => {
  const png = PNG.sync.read(fs.readFileSync('data/templates/copy.png'))
  const template: PngImage = { width: png.width, height: png.height, data: Buffer.from(png.data) }
  for (let index = 0; index < template.data.length; index += 4) {
    template.data[index] = 255 - template.data[index]!
    template.data[index + 1] = 255 - template.data[index + 1]!
    template.data[index + 2] = 255 - template.data[index + 2]!
    template.data[index + 3] = 255
  }
  const canvas = image(1280, 720)
  canvas.data.fill(34)
  paste(canvas, template, 900, 560)
  const point = findCopyTemplate(canvas)
  assert.ok(point !== null)
  assert.ok(Math.abs(point.x - (900 + template.width / 2)) <= 2)
})

test('上传图片/录音模板能正常加载', () => {
  for (const name of ['uploadImage.png', 'recording.png']) {
    const png = PNG.sync.read(fs.readFileSync(`data/templates/${name}`))
    const template: PngImage = { width: png.width, height: png.height, data: png.data }
    const canvas = image(1280, 720)
    paste(canvas, template, 800, 560)
    const point = findTemplate(canvas, name)
    assert.ok(point !== null, name)
    assert.ok(Math.abs(point.x - (800 + template.width / 2)) <= 2)
  }
})
