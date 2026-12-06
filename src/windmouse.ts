/**
 * WindMouse 轨迹（从 Windows 版 VisionQQ_C/InputEvent/windmouse.cpp 移植）。
 *
 * 生成一串带累计等待时间的鼠标点；调用方按 wait 差值 sleep 后发 XTEST motion，
 * 就能得到“先快后慢、带随机抖动”的人类轨迹。npm 上的 windmouse 包已废弃，
 * 这里不依赖第三方实现。
 */

import { sleep } from './util.js'

export interface WindMouseSettings {
  startX: number
  startY: number
  endX: number
  endY: number
  gravity?: number
  wind?: number
  maxStep?: number
  targetArea?: number
  minWait?: number
  maxWait?: number
}

export interface WindMousePoint {
  x: number
  y: number
  /** 从轨迹开始累计的等待毫秒数（与 C++ 一致）。 */
  wait: number
}

const SQRT2 = Math.sqrt(2)
const SQRT3 = Math.sqrt(3)
const SQRT5 = Math.sqrt(5)

function rand(): number {
  return Math.random() * 10
}

/** 对应 C++ WindMouse::GeneratePoints。 */
export function generateWindMousePoints(settings: WindMouseSettings): WindMousePoint[] {
  let gravity = settings.gravity ?? 5
  let wind = settings.wind ?? 2
  let maxStep = settings.maxStep ?? 10
  const targetArea = settings.targetArea ?? 20
  const minWait = settings.minWait ?? 1
  const maxWait = settings.maxWait ?? 5
  if (gravity < 1) gravity = 1
  if (maxStep === 0) maxStep = 0.01

  let startX = settings.startX
  let startY = settings.startY
  const endX = settings.endX
  const endY = settings.endY
  let windX = Math.floor(rand())
  let windY = Math.floor(rand())
  let velocityX = 0
  let velocityY = 0
  let newX = Math.round(startX)
  let newY = Math.round(startY)
  const waitDiff = maxWait - minWait
  const points: WindMousePoint[] = []
  let currentWait = 0
  let dist = Math.hypot(endX - startX, endY - startY)
  let guard = 0

  while (dist > 1 && guard < 100000) {
    guard += 1
    wind = Math.min(wind, dist)
    if (dist >= targetArea) {
      const w = Math.floor(Math.random() * (Math.round(wind) * 2 + 1))
      windX = windX / SQRT3 + (w - wind) / SQRT5
      windY = windY / SQRT3 + (w - wind) / SQRT5
    } else {
      windX /= SQRT2
      windY /= SQRT2
      if (maxStep < 3) maxStep = Math.floor(Math.random() * 3) + 3
      else maxStep /= SQRT5
    }
    velocityX += windX
    velocityY += windY
    velocityX += (gravity * (endX - startX)) / dist
    velocityY += (gravity * (endY - startY)) / dist
    if (Math.hypot(velocityX, velocityY) > maxStep) {
      const randomDist = maxStep / 2 + Math.floor((Math.random() * Math.round(maxStep)) / 2)
      const veloMag = Math.hypot(velocityX, velocityY)
      velocityX = (velocityX / veloMag) * randomDist
      velocityY = (velocityY / veloMag) * randomDist
    }
    const oldX = Math.round(startX)
    const oldY = Math.round(startY)
    startX += velocityX
    startY += velocityY
    dist = Math.hypot(endX - startX, endY - startY)
    newX = Math.round(startX)
    newY = Math.round(startY)
    const step = Math.hypot(startX - oldX, startY - oldY)
    const wait = Math.round(waitDiff * (step / maxStep) + minWait)
    currentWait += wait
    if (Math.trunc(oldX) !== Math.trunc(newX) || Math.trunc(oldY) !== Math.trunc(newY)) {
      points.push({ x: Math.trunc(newX), y: Math.trunc(newY), wait: currentWait })
    }
  }
  const finalX = Math.round(endX)
  const finalY = Math.round(endY)
  if (finalX !== Math.trunc(newX) || finalY !== Math.trunc(newY)) {
    points.push({ x: Math.trunc(newX), y: Math.trunc(newY), wait: currentWait })
  }
  return points
}

/** 按累计 wait 回放轨迹；onPoint 负责真正发 motion 事件。 */
export async function replayWindMouse(
  points: WindMousePoint[],
  onPoint: (point: WindMousePoint) => void | Promise<void>
): Promise<void> {
  let elapsed = 0
  for (const point of points) {
    const delay = Math.max(0, point.wait - elapsed)
    if (delay > 0) await sleep(delay)
    elapsed = point.wait
    await onPoint(point)
  }
}
