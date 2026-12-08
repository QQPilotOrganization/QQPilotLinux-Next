/**
 * 模板匹配：移植 Windows Vision.dll 的核心 SAD 算法。
 *
 * Windows 版在 Vision.dll 里用「逐像素平均绝对差（SAD）」找模板，阈值 30；
 * Rust 只是调用 DLL，并不是用 OpenCV。这里用纯 TS 实现同一思路：
 *   · 灰度化；
 *   · 模板多尺度（围绕当前窗口截图宽度 / 1280 估算）；
 *   · 只在 QQ 窗口底部的工具栏区域搜索；
 *   · 先用 step=2 粗搜，再在最佳点附近 step=1 精修；
 *   · 平均差 < threshold（默认 30）才算命中。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import type { PngImage } from './red-dot.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))

export interface TemplatePoint {
  x: number
  y: number
  width: number
  height: number
  score: number
  scale: number
}

interface GrayImage {
  width: number
  height: number
  data: Uint8Array
}

export interface TemplateMatchOptions {
  threshold?: number
  /** 搜索区域，默认窗口底部工具栏（相对窗口）。 */
  region?: { x: number; y: number; width: number; height: number }
  /** 额外尝试的缩放；不传时围绕 width/1280 估算。 */
  scales?: number[]
  /** 深色 QQ 截图先反色（Windows Vision.dll 的暗色适配）。 */
  invertDark?: boolean
}

function grayFromRgba(image: PngImage): GrayImage {
  const data = new Uint8Array(image.width * image.height)
  for (let index = 0; index < data.length; index += 1) {
    const offset = index * 4
    data[index] = Math.round(
      0.299 * image.data[offset]! + 0.587 * image.data[offset + 1]! + 0.114 * image.data[offset + 2]!
    )
  }
  return { width: image.width, height: image.height, data }
}

function resizeGray(image: GrayImage, width: number, height: number): GrayImage | null {
  if (width <= 0 || height <= 0) return null
  if (width === image.width && height === image.height) return image
  const data = new Uint8Array(width * height)
  for (let y = 0; y < height; y += 1) {
    const sourceY = (y / Math.max(1, height - 1)) * Math.max(0, image.height - 1)
    const y0 = Math.floor(sourceY)
    const y1 = Math.min(image.height - 1, y0 + 1)
    const fy = sourceY - y0
    for (let x = 0; x < width; x += 1) {
      const sourceX = (x / Math.max(1, width - 1)) * Math.max(0, image.width - 1)
      const x0 = Math.floor(sourceX)
      const x1 = Math.min(image.width - 1, x0 + 1)
      const fx = sourceX - x0
      const top = image.data[y0 * image.width + x0]! * (1 - fx) + image.data[y0 * image.width + x1]! * fx
      const bottom = image.data[y1 * image.width + x0]! * (1 - fx) + image.data[y1 * image.width + x1]! * fx
      data[y * width + x] = Math.round(top * (1 - fy) + bottom * fy)
    }
  }
  return { width, height, data }
}

/** 在给定位置算平均绝对差；超过阈值提前退出。 */
function scoreAt(image: GrayImage, template: GrayImage, x: number, y: number, threshold: number): number {
  const maxAllowed = threshold * template.width * template.height
  let total = 0
  for (let ty = 0; ty < template.height; ty += 1) {
    const imageRow = (y + ty) * image.width + x
    const templateRow = ty * template.width
    for (let tx = 0; tx < template.width; tx += 1) {
      total += Math.abs(image.data[imageRow + tx]! - template.data[templateRow + tx]!)
      if (total > maxAllowed) return Number.POSITIVE_INFINITY
    }
  }
  return total / (template.width * template.height)
}

function loadTemplate(name: string): GrayImage | null {
  const candidates = [
    path.resolve(HERE, '..', 'data', 'templates', name),
    path.resolve(process.cwd(), 'data', 'templates', name),
    path.resolve(process.cwd(), name)
  ]
  for (const file of candidates) {
    try {
      const png = PNG.sync.read(fs.readFileSync(file))
      return grayFromRgba({ width: png.width, height: png.height, data: png.data })
    } catch { /* next */ }
  }
  return null
}

const templateCache = new Map<string, GrayImage | null>()

function templateFor(name: string): GrayImage | null {
  if (!templateCache.has(name)) templateCache.set(name, loadTemplate(name))
  return templateCache.get(name) ?? null
}

/**
 * 找「复制」模板。坐标是传入 image 的像素坐标（即截图坐标），中心点。
 * 找不到返回 null，由调用方回退到连通域/坐标兜底。
 */
export function findTemplate(
  image: PngImage,
  templateName: string,
  options: TemplateMatchOptions = {}
): TemplatePoint | null {
  const template = templateFor(templateName)
  if (template === null) return null
  const threshold = options.threshold ?? 30
  const region = options.region ?? {
    x: Math.floor(image.width * 0.55),
    y: Math.floor(image.height * 0.72),
    width: Math.ceil(image.width * 0.37),
    height: Math.ceil(image.height * 0.20)
  }
  const x0 = Math.max(0, Math.min(image.width - 1, Math.round(region.x)))
  const y0 = Math.max(0, Math.min(image.height - 1, Math.round(region.y)))
  const x1 = Math.min(image.width, x0 + Math.max(1, Math.round(region.width)))
  const y1 = Math.min(image.height, y0 + Math.max(1, Math.round(region.height)))
  if (x1 <= x0 || y1 <= y0) return null

  let imageGray = grayFromRgba(image)
  // 深色模式下模板是浅色截的，先反色（对应 Windows 的 adapt_dark_mode）。
  if (options.invertDark !== false) {
    let sum = 0
    let count = 0
    for (let y = y0; y < y1; y += 4) {
      for (let x = x0; x < x1; x += 4) {
        sum += imageGray.data[y * image.width + x]!
        count += 1
      }
    }
    if (count > 0 && sum / count < 100) {
      const inverted = new Uint8Array(imageGray.data.length)
      for (let index = 0; index < inverted.length; index += 1) inverted[index] = 255 - imageGray.data[index]!
      imageGray = { ...imageGray, data: inverted }
    }
  }
  // 模板可能来自 1280/1920/2240 三种基准；都在附近试一下。
  const scales = options.scales ?? [
    image.width / 1280 - 0.1, image.width / 1280, image.width / 1280 + 0.1,
    image.width / 1920 - 0.1, image.width / 1920, image.width / 1920 + 0.1,
    image.width / 2240 - 0.1, image.width / 2240, image.width / 2240 + 0.1,
    1
  ]
  let best: { x: number; y: number; score: number; scale: number; width: number; height: number } | null = null
  const seen = new Set<number>()

  for (const rawScale of scales) {
    const scale = Math.max(0.4, Math.min(2.5, rawScale))
    const key = Math.round(scale * 1000)
    if (seen.has(key)) continue
    seen.add(key)
    const width = Math.max(4, Math.round(template.width * scale))
    const height = Math.max(4, Math.round(template.height * scale))
    if (width > x1 - x0 || height > y1 - y0) continue
    const scaled = resizeGray(template, width, height)
    if (scaled === null) continue

    // 粗搜 step=2：截图的图标区域较大，逐像素太慢。
    // 粗搜阈值放宽到 120，避免图标落在奇数像素时被 step=2 漏掉；
    // 真正是否命中由后面的逐像素精修用 threshold 决定。
    const coarseThreshold = Math.max(threshold, 120)
    for (let y = y0; y <= y1 - height; y += 2) {
      for (let x = x0; x <= x1 - width; x += 2) {
        const score = scoreAt(imageGray, scaled, x, y, coarseThreshold)
        if (score < coarseThreshold && (best === null || score < best.score)) {
          best = { x, y, score, scale, width, height }
        }
      }
    }
  }
  if (best === null) return null

  // 在粗搜最优点附近逐像素精修。
  const scaled = resizeGray(template, best.width, best.height)!
  let refined = best
  for (let y = Math.max(y0, best.y - 2); y <= Math.min(y1 - best.height, best.y + 2); y += 1) {
    for (let x = Math.max(x0, best.x - 2); x <= Math.min(x1 - best.width, best.x + 2); x += 1) {
      const score = scoreAt(imageGray, scaled, x, y, threshold)
      if (score < refined.score) refined = { ...refined, x, y, score }
    }
  }
  if (refined.score >= threshold) return null
  return {
    x: refined.x + Math.round(refined.width / 2),
    y: refined.y + Math.round(refined.height / 2),
    width: refined.width,
    height: refined.height,
    score: refined.score,
    scale: refined.scale
  }
}


/** Windows copy.png：复制按钮。 */
export function findCopyTemplate(image: PngImage, options: TemplateMatchOptions = {}): TemplatePoint | null {
  return findTemplate(image, 'copy.png', options)
}
