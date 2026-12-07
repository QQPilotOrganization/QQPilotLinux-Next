/**
 * QQ 未读红点检测：基线差分 + 红色过滤 + 8 邻域连通域。
 *
 * 直接移植 dsh-qq-automate 的 lib/red-dot.js：
 *   · 只保留相对基线新增/变化的像素；
 *   · 颜色接近 QQ 红点 RGB(247,76,48)；
 *   · 面积小于 minArea 的噪点丢弃；
 *   · 静态红图标/红包不会触发。
 */

import { PNG } from 'pngjs'

const TARGET = [247, 76, 48] as const

export interface PngImage {
  width: number
  height: number
  data: Buffer
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface RedComponent extends Rect {
  area: number
}

function colorDistanceSq(r: number, g: number, b: number): number {
  const dr = r - TARGET[0]
  const dg = g - TARGET[1]
  const db = b - TARGET[2]
  return dr * dr + dg * dg + db * db
}

export function decodePng(buffer: Buffer): PngImage {
  const png = PNG.sync.read(buffer)
  return { width: png.width, height: png.height, data: png.data }
}

export function encodePng(image: PngImage): Buffer {
  return PNG.sync.write(image as unknown as PNG)
}

export function cropImage(image: PngImage, rect: Rect): PngImage {
  const x = Math.max(0, Math.min(image.width - 1, Math.round(rect.x)))
  const y = Math.max(0, Math.min(image.height - 1, Math.round(rect.y)))
  const width = Math.max(1, Math.min(image.width - x, Math.round(rect.width)))
  const height = Math.max(1, Math.min(image.height - y, Math.round(rect.height)))
  const output = Buffer.alloc(width * height * 4)
  for (let row = 0; row < height; row += 1) {
    const from = ((y + row) * image.width + x) * 4
    const to = row * width * 4
    image.data.copy(output, to, from, from + width * 4)
  }
  return { width, height, data: output }
}

/** 相对基线新增的红色连通域。 */
export function findNewRedComponents(
  baseline: PngImage,
  current: PngImage,
  options: { minArea?: number; colorTolerance?: number; changeThreshold?: number } = {}
): RedComponent[] {
  if (baseline.width !== current.width || baseline.height !== current.height) {
    throw new Error(`帧尺寸不一致：${baseline.width}×${baseline.height} vs ${current.width}×${current.height}`)
  }
  const width = current.width
  const height = current.height
  const minArea = Math.max(1, Math.round(options.minArea ?? 20))
  const tolerance = Math.max(1, options.colorTolerance ?? 70)
  const changeThreshold = Math.max(1, options.changeThreshold ?? 24)
  const toleranceSq = tolerance * tolerance
  const mask = new Uint8Array(width * height)
  for (let y = 0; y < height; y += 1) {
    const row = y * width
    for (let x = 0; x < width; x += 1) {
      const index = (row + x) * 4
      const r = current.data[index]!
      const g = current.data[index + 1]!
      const b = current.data[index + 2]!
      if (colorDistanceSq(r, g, b) > toleranceSq) continue
      const br = baseline.data[index]!
      const bg = baseline.data[index + 1]!
      const bb = baseline.data[index + 2]!
      if (Math.abs(r - br) + Math.abs(g - bg) + Math.abs(b - bb) < changeThreshold) continue
      mask[row + x] = 1
    }
  }
  return componentsFromMask(mask, width, height, minArea)
}

/**
 * 只按颜色找红色连通域（启动时扫描已存在红点）。
 *
 * 优先逐像素精确匹配 Windows `containsRedDot` 的目标色 RGB(247,76,48)；
 * 精确匹配不到时，才退回带容差的 dsh 颜色扫描，兼容抗锯齿/色彩管理偏差。
 */
export function findRedComponents(image: PngImage, options: { minArea?: number; colorTolerance?: number } = {}): RedComponent[] {
  const minArea = Math.max(1, Math.round(options.minArea ?? 20))
  const exact = new Uint8Array(image.width * image.height)
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const index = (y * image.width + x) * 4
      if (image.data[index] === TARGET[0] && image.data[index + 1] === TARGET[1] && image.data[index + 2] === TARGET[2]) {
        exact[y * image.width + x] = 1
      }
    }
  }
  const exactComponents = componentsFromMask(exact, image.width, image.height, minArea)
  if (exactComponents.length > 0) return exactComponents

  const blank: PngImage = { width: image.width, height: image.height, data: Buffer.alloc(image.width * image.height * 4) }
  return findNewRedComponents(blank, image, { ...options, changeThreshold: 1 })
}

function componentsFromMask(mask: Uint8Array, width: number, height: number, minArea: number): RedComponent[] {
  const seen = new Uint8Array(width * height)
  const stack = new Int32Array(width * height)
  const components: RedComponent[] = []
  for (let start = 0; start < mask.length; start += 1) {
    if (mask[start] !== 1 || seen[start] === 1) continue
    let top = 0
    stack[top] = start
    top += 1
    seen[start] = 1
    let area = 0
    let minX = width
    let minY = height
    let maxX = -1
    let maxY = -1
    while (top > 0) {
      top -= 1
      const index = stack[top]!
      const x = index % width
      const y = (index - x) / width
      area += 1
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy
        if (ny < 0 || ny >= height) continue
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue
          const nx = x + dx
          if (nx < 0 || nx >= width) continue
          const next = ny * width + nx
          if (mask[next] === 1 && seen[next] === 0) {
            seen[next] = 1
            stack[top] = next
            top += 1
          }
        }
      }
    }
    if (area >= minArea) components.push({ x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1, area })
  }
  components.sort((a, b) => b.area - a.area)
  return components
}

/** 两帧变化比例，用来等待列表重排动画结束。 */
export function frameChangedRatio(baseline: PngImage | null, current: PngImage | null, threshold = 12): number {
  if (baseline === null || current === null) return 1
  if (baseline.width !== current.width || baseline.height !== current.height) return 1
  const length = current.data.length
  if (length === 0) return 0
  let changed = 0
  for (let index = 0; index < length; index += 4) {
    if (Math.abs(current.data[index]! - baseline.data[index]!) > threshold
      || Math.abs(current.data[index + 1]! - baseline.data[index + 1]!) > threshold
      || Math.abs(current.data[index + 2]! - baseline.data[index + 2]!) > threshold) changed += 1
  }
  return changed / (length / 4)
}
