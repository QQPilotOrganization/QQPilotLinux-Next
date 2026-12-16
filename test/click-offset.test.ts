import assert from 'node:assert/strict'
import test from 'node:test'
import { applyClickOffset } from '../src/click-offset.js'

const point = { x: 100, y: 200 }

test('关闭随机偏移或精确点击时坐标不变', () => {
  assert.deepEqual(applyClickOffset(point, { enabled: false, max: 10, redDot: 20 }), point)
  assert.deepEqual(applyClickOffset(point, { enabled: true, max: 10, redDot: 20 }, 'precise'), point)
})

test('普通点击在上下左右 max 像素内偏移', () => {
  const settings = { enabled: true, max: 10, redDot: 20 }
  assert.deepEqual(applyClickOffset(point, settings, 'normal', () => 0), { x: 90, y: 190 })
  assert.deepEqual(applyClickOffset(point, settings, 'normal', () => 0.5), { x: 100, y: 200 })
  assert.deepEqual(applyClickOffset(point, settings, 'normal', () => 0.9999), { x: 110, y: 210 })
})

test('红点点击只往左上偏移', () => {
  const settings = { enabled: true, max: 10, redDot: 20 }
  assert.deepEqual(applyClickOffset(point, settings, 'redDot', () => 0), { x: 80, y: 180 })
  assert.deepEqual(applyClickOffset(point, settings, 'redDot', () => 0.5), { x: 90, y: 190 })
  assert.deepEqual(applyClickOffset(point, settings, 'redDot', () => 0.9999), { x: 100, y: 200 })
})

test('偏移不会得到负数坐标，0 表示不偏移', () => {
  assert.deepEqual(
    applyClickOffset({ x: 5, y: 2 }, { enabled: true, max: 10, redDot: 20 }, 'normal', () => 0),
    { x: 0, y: 0 }
  )
  assert.deepEqual(
    applyClickOffset(point, { enabled: true, max: 0, redDot: 0 }, 'redDot', () => 0),
    point
  )
})
