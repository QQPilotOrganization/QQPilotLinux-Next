import assert from 'node:assert/strict'
import test from 'node:test'
import { findNewRedComponents, findRedComponents, frameChangedRatio, type PngImage } from '../src/red-dot.js'

function blank(width: number, height: number): PngImage {
  return { width, height, data: Buffer.alloc(width * height * 4) }
}

function fillRed(image: PngImage, x: number, y: number, size: number): void {
  for (let row = y; row < y + size; row += 1) {
    for (let col = x; col < x + size; col += 1) {
      const index = (row * image.width + col) * 4
      image.data[index] = 247
      image.data[index + 1] = 76
      image.data[index + 2] = 48
      image.data[index + 3] = 255
    }
  }
}

test('基线差分能找到新增红点', () => {
  const baseline = blank(100, 100)
  const current = blank(100, 100)
  fillRed(current, 20, 30, 10)
  const components = findNewRedComponents(baseline, current, { minArea: 20 })
  assert.equal(components.length, 1)
  assert.equal(components[0]!.x, 20)
  assert.equal(components[0]!.y, 30)
  assert.equal(components[0]!.area, 100)
})

test('纯颜色扫描能找到已有红点', () => {
  const image = blank(100, 100)
  fillRed(image, 5, 6, 8)
  const components = findRedComponents(image, { minArea: 10 })
  assert.equal(components.length, 1)
  assert.equal(components[0]!.x, 5)
  assert.equal(components[0]!.y, 6)
})

test('蓝色变化不算红点', () => {
  const baseline = blank(20, 20)
  const current = blank(20, 20)
  for (let index = 0; index < current.data.length; index += 4) {
    current.data[index] = 0
    current.data[index + 1] = 0
    current.data[index + 2] = 255
    current.data[index + 3] = 255
  }
  assert.equal(findNewRedComponents(baseline, current, { minArea: 1 }).length, 0)
})

test('frameChangedRatio 对相同帧为 0', () => {
  const image = blank(10, 10)
  assert.equal(frameChangedRatio(image, image), 0)
})

test('精确色没有命中时回落容差扫描', () => {
  const image = blank(40, 40)
  for (let row = 10; row < 18; row += 1) {
    for (let col = 10; col < 18; col += 1) {
      const index = (row * image.width + col) * 4
      image.data[index] = 240
      image.data[index + 1] = 70
      image.data[index + 2] = 45
      image.data[index + 3] = 255
    }
  }
  const components = findRedComponents(image, { minArea: 10 })
  assert.equal(components.length, 1)
  assert.equal(components[0]!.x, 10)
})
