import assert from 'node:assert/strict'
import test from 'node:test'
import { generateWindMousePoints, replayWindMouse } from '../src/windmouse.js'

test('WindMouse 生成有界、累计等待的轨迹', () => {
  const points = generateWindMousePoints({ startX: 0, startY: 0, endX: 400, endY: 300 })
  assert.ok(points.length > 5)
  let last = 0
  for (const point of points) {
    assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y))
    assert.ok(point.wait >= last)
    last = point.wait
    assert.ok(point.x >= -20 && point.x <= 420)
    assert.ok(point.y >= -20 && point.y <= 320)
  }
})

test('起终点相同不产生轨迹', () => {
  assert.equal(generateWindMousePoints({ startX: 10, startY: 10, endX: 10, endY: 10 }).length, 0)
})

test('replay 按顺序回放', async () => {
  const seen: number[] = []
  await replayWindMouse([{ x: 1, y: 2, wait: 0 }, { x: 3, y: 4, wait: 1 }], (point) => { seen.push(point.x) })
  assert.deepEqual(seen, [1, 3])
})
