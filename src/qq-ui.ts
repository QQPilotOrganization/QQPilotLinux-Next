/**
 * QQ 窗口级操作：截图、点击、框选复制聊天、发送回复。
 *
 * 坐标口径：
 *   · WindowInfo / XTEST 点击 = X 空间物理像素；
 *   · 截图 = 合成器像素；
 *   · ratio = Xroot / 截图宽（capture.pixelScale）；
 *   · 相对 UI 用 QQLayout 在当前窗口截图矩形上等比映射。
 */

import fs from 'node:fs/promises'
import { PNG } from 'pngjs'
import { captureScreen, type Screenshot } from './capture.js'
import { readText, writeText } from './clipboard.js'
import { clickAt, dragMouse, pressHotkey, pressKey, type ClickMode } from './input.js'
import { copyButtonRect, invokeCopyButton, messageDragStart, triggerSendButton } from './accessibility.js'
import { QQLayout, type Point, type Rect } from './layout.js'
import { cropImage, decodePng, encodePng, type PngImage, type RedComponent } from './red-dot.js'
import { findQQWindow, sendFiles as sendFilesToQQ, sendImage as sendImageToQQ } from './qq.js'
import { focusWindow, type WindowInfo } from './window.js'
import { sleep } from './util.js'
import { parseChatLog, type ChatContent } from './chat.js'
import { findCopyTemplate } from './template-match.js'

export interface QQSnapshot {
  shot: Screenshot
  window: WindowInfo
  /** Xroot / 截图；截图坐标 = X 坐标 / ratio。 */
  ratio: number
  /** QQ 窗口在截图上的矩形。 */
  rect: Rect
  layout: QQLayout
  fullImage: PngImage
  windowImage: PngImage
}

export function cropSnapshot(snapshot: QQSnapshot, rect: Rect): PngImage {
  return cropImage(snapshot.fullImage, rect)
}

/** 抓一帧 QQ 窗口 + 窗口内截图。 */
export async function captureQQ(): Promise<QQSnapshot> {
  const shot = await captureScreen()
  const window = await findQQWindow()
  if (window === null) {
    await fs.rm(shot.path, { force: true }).catch(() => {})
    throw new Error('没有找到标题为「QQ」的窗口')
  }
  const ratio = Number.isFinite(shot.pixelScale) && shot.pixelScale > 0 ? shot.pixelScale : 1
  const rect: Rect = {
    x: Math.round(window.x / ratio),
    y: Math.round(window.y / ratio),
    width: Math.max(1, Math.round(window.width / ratio)),
    height: Math.max(1, Math.round(window.height / ratio))
  }
  const fullImage = decodePng(shot.data)
  const windowImage = cropImage(fullImage, rect)
  const snapshot: QQSnapshot = { shot, window, ratio, rect, layout: new QQLayout(rect), fullImage, windowImage }
  // 调试开关：QQPILOT_DEBUG_SCREENSHOT=1 时把窗口图写到 screenshot.png。
  if (process.env.QQPILOT_DEBUG_SCREENSHOT === '1') await saveWindowImage(snapshot, 'screenshot.png')
  return snapshot
}

export async function disposeSnapshot(snapshot: QQSnapshot): Promise<void> {
  await fs.rm(snapshot.shot.path, { force: true }).catch(() => {})
}

/** 截图坐标 -> X 物理坐标（XTEST/Kimetra 用）。 */
export function toPhysical(snapshot: QQSnapshot, point: Point): Point {
  return { x: Math.round(point.x * snapshot.ratio), y: Math.round(point.y * snapshot.ratio) }
}

export async function clickScreenshotPoint(
  snapshot: QQSnapshot,
  point: Point,
  count = 1,
  mode: ClickMode = 'normal'
): Promise<void> {
  const physical = toPhysical(snapshot, point)
  await clickAt(physical.x, physical.y, count, 1, mode)
}

export async function dragScreenshot(
  snapshot: QQSnapshot,
  from: Point,
  to: Point,
  durationMs = 600,
  holdMs = 120
): Promise<void> {
  const start = toPhysical(snapshot, from)
  const end = toPhysical(snapshot, to)
  await dragMouse(start, end, durationMs, holdMs)
}

/** 红点组件的截图坐标中心 -> 点击。 */
export async function clickRedComponent(snapshot: QQSnapshot, component: RedComponent, offset: Rect): Promise<void> {
  const point = {
    x: offset.x + component.x + Math.round(component.width / 2),
    y: offset.y + component.y + Math.round(component.height / 2)
  }
  await clickScreenshotPoint(snapshot, point, 1, 'redDot')
}

/** 把 QQ 置前。 */
export async function focusQQ(): Promise<void> {
  await focusWindow('QQ', { match: 'exact' })
  await sleep(350)
}

/** 在聊天区从右下拖到左上框选消息，再 Ctrl+C；返回剪贴板文本。 */

/**
 * 在窗口截图中找多选工具栏的“复制”按钮。
 *
 * QQ 框选消息后会出现一排 6 个按钮（逐条转发/合并转发/保存/收藏/删除/复制）。
 * 优先用 Windows 版 `copy.png` 做多尺度 SAD 模板匹配（对齐 Vision.dll），
 * 匹配失败再用暗色连通域兜底。
 */
function findCopyButton(image: PngImage): Point | null {
  const template = findCopyTemplate(image)
  if (template !== null) {
    if (process.env.QQPILOT_DEBUG_TEMPLATE === '1') {
      console.error(`[template] copy.png score=${template.score.toFixed(2)} scale=${template.scale.toFixed(3)} at (${template.x},${template.y})`)
    }
    return { x: template.x, y: template.y }
  }
  if (process.env.QQPILOT_DEBUG_TEMPLATE === '1') console.error('[template] copy.png 未命中，使用连通域兜底')
  const threshold = 120
  const x0 = Math.floor(image.width * 0.55)
  const y0 = Math.floor(image.height * 0.70)
  const width = image.width - x0
  const height = image.height - y0
  const mask = new Uint8Array(width * height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = ((y0 + y) * image.width + (x0 + x)) * 4
      const gray = 0.299 * image.data[index]! + 0.587 * image.data[index + 1]! + 0.114 * image.data[index + 2]!
      if (gray < threshold) mask[y * width + x] = 1
    }
  }
  const seen = new Uint8Array(width * height)
  const stack = new Int32Array(width * height)
  const components: Array<{ x: number; y: number; width: number; height: number; area: number }> = []
  for (let start = 0; start < mask.length; start += 1) {
    if (mask[start] !== 1 || seen[start] === 1) continue
    let top = 0
    stack[top++] = start
    seen[start] = 1
    let area = 0
    let minX = width
    let minY = height
    let maxX = -1
    let maxY = -1
    while (top > 0) {
      const index = stack[--top]!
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
            stack[top++] = next
          }
        }
      }
    }
    const componentWidth = maxX - minX + 1
    const componentHeight = maxY - minY + 1
    if (area < 100 || area > 3000 || componentWidth < 15 || componentWidth > 70 || componentHeight < 15 || componentHeight > 70) continue
    components.push({ x: minX + x0, y: minY + y0, width: componentWidth, height: componentHeight, area })
  }
  // 复制是多选工具栏最右侧的图标；排除右侧滚动条/边缘。
  components.sort((a, b) => (b.x + b.width / 2) - (a.x + a.width / 2))
  const candidate = components.find((item) => item.x + item.width / 2 < image.width * 0.85)
  if (candidate === undefined) return null
  return { x: candidate.x + Math.round(candidate.width / 2), y: candidate.y + Math.round(candidate.height / 2) }
}

export interface CopyOptions {
  /** Windows `scroll`：框选后按住鼠标的秒数。 */
  scroll?: number
  /** Windows `tab_times`：复制按钮检测失败后 Tab 的次数。 */
  tabTimes?: number
  /** 无障碍树模式：复制按钮从 AT-SPI 读取/触发，不再做模板匹配。 */
  accessibilityCopy?: { directAction: boolean }
}

export async function copyConversationText(snapshot: QQSnapshot, options: CopyOptions = {}): Promise<string> {
  // 先清空，避免框选/复制失败时读到上一轮的旧剪贴板。
  await writeText('')
  await sleep(120)
  const holdMs = options.scroll === undefined ? 120 : Math.max(0, Math.round(options.scroll * 1000))
  // 无障碍树可用时从最后一条可见消息行开始拖；起点固定坐标在消息较少的会话里
  // 会落在消息下方空白处，框选不会开始。终点仍在窗口顶部，用于触发自动上滚。
  const treeStart = options.accessibilityCopy !== undefined
    ? await messageDragStart().catch(() => null)
    : null
  if (treeStart !== null) {
    await dragMouse(treeStart, toPhysical(snapshot, snapshot.layout.dragEnd), 700, holdMs)
  } else {
    await dragScreenshot(snapshot, snapshot.layout.dragStart, snapshot.layout.dragEnd, 700, holdMs)
  }
  await sleep(550)

  // 框选后 QQ 弹出多选工具栏；点“复制”才是真正把聊天写进剪贴板。
  // 工具栏有 0.5–1s 渲染延迟，抓帧找最右的复制图标；失败再用经验坐标/ Ctrl+C。
  let text = ''
  if (options.accessibilityCopy !== undefined) {
    // Linux 无障碍树模式：复制按钮在 forward-ops 操作栏里，直接读树/触发，
    // 与 Windows 版的无障碍路径一致。
    let triggered = false
    if (options.accessibilityCopy.directAction) {
      const deadline = Date.now() + 3000
      while (Date.now() < deadline && !triggered) {
        try {
          triggered = await invokeCopyButton()
        } catch {
          triggered = false
        }
        if (!triggered) await sleep(200)
      }
    }
    if (!triggered) {
      const deadline = Date.now() + (options.accessibilityCopy.directAction ? 1000 : 3000)
      while (Date.now() < deadline && !triggered) {
        try {
          const rect = await copyButtonRect()
          if (rect !== null) {
            await clickAt(
              rect.x + Math.trunc(rect.width / 2),
              rect.y + Math.trunc(rect.height / 2),
              1,
              1,
              'precise'
            )
            triggered = true
            break
          }
        } catch {
          triggered = false
        }
        if (!triggered) await sleep(200)
      }
    }
    if (triggered) {
      await sleep(800)
      for (let attempt = 0; attempt < 3 && text.trim() === ''; attempt += 1) {
        text = await readText()
        if (text.trim() === '') await sleep(350)
      }
    }
  } else {
    for (let attempt = 0; attempt < 3 && text.trim() === ''; attempt += 1) {
      const afterDrag = await captureQQ()
      try {
        const button = findCopyButton(afterDrag.windowImage)
        const point = button !== null
          ? { x: afterDrag.rect.x + button.x, y: afterDrag.rect.y + button.y }
          : {
              x: afterDrag.rect.x + Math.round(afterDrag.rect.width * 0.777),
              y: afterDrag.rect.y + Math.round(afterDrag.rect.height * 0.84)
            }
        // 模板匹配得到的按钮坐标不偏移；经验坐标兜底仍按普通点击偏移。
        await clickScreenshotPoint(afterDrag, point, 1, button !== null ? 'precise' : 'normal')
        await sleep(700)
        text = await readText()
      } finally {
        await disposeSnapshot(afterDrag)
      }
      if (text.trim() === '') await sleep(450)
    }
  }
  if (text.trim() !== '') return text

  // Windows 的兜底路径：点击消息区，按 tab_times 次 Tab，再 Enter。
  if ((options.tabTimes ?? 0) > 0) {
    await clickScreenshotPoint(snapshot, snapshot.layout.conversationCenter)
    await sleep(250)
    for (let attempt = 0; attempt < options.tabTimes!; attempt += 1) {
      await pressKey('tab')
      await sleep(400)
    }
    await pressKey('enter')
    await sleep(800)
    text = await readText()
    if (text.trim() !== '') return text
  }

  // 兜底：部分版本支持直接 Ctrl+C
  await pressHotkey(['ctrl', 'c'])
  await sleep(600)
  text = await readText()
  return text
}

/** 打开当前对话并复制，解析成 ChatContent。 */
export async function readConversation(
  snapshot: QQSnapshot,
  selfName: string,
  options: CopyOptions = {}
): Promise<{ text: string; messages: ChatContent[] }> {
  const text = await copyConversationText(snapshot, options)
  return { text, messages: parseChatLog(text, selfName) }
}

/** 点击输入框并清空（Ctrl+A / Backspace）。 */
export async function focusInput(snapshot: QQSnapshot): Promise<void> {
  await clickScreenshotPoint(snapshot, snapshot.layout.inputPoint)
  await sleep(200)
  await pressHotkey(['ctrl', 'a'])
  await sleep(100)
  await pressKey('backspace')
  await sleep(150)
}

/**
 * 发送回复。对齐 Python 版 SendText：
 *   · `[[NEXT]]` 分成多条；
 *   · 每条内按 `\n` 拆行，逐行 Enter，最后一行 Ctrl+Enter。
 */
export interface SendReplyOptions {
  simulateOutputSpeed?: boolean
  /** 每条消息的最大字符数；与 Windows 的 max_output 一致。 */
  maxOutput?: number
  /** 无障碍树模式：优先用 `.send-msg` 发送按钮，失败再退回 Ctrl+Enter。 */
  accessibilitySend?: { directAction: boolean }
}

/** 对齐 Rust split_into_messages：先按 [[NEXT]] 分段，再按 max_output 切块。 */
export function splitReplyMessages(text: string, maxOutput: number): string[] {
  const limit = Math.max(1, Math.floor(maxOutput))
  const messages: string[] = []
  for (const segment of text.split('[[NEXT]]')) {
    let current = ''
    let count = 0
    for (const character of segment) {
      if (count === limit) {
        messages.push(current)
        current = ''
        count = 0
      }
      current += character
      count += 1
    }
    if (current !== '') messages.push(current)
  }
  return messages
}

/** 逐字模拟输出时的单个动作；空格用真实空格键，QQ 会忽略单空格剪贴板粘贴。 */
export type SimulatedInput =
  | { kind: 'paste'; character: string }
  | { kind: 'space' }

/** 把一行文本拆成逐字输入动作，保留开头、结尾和连续空格。 */
export function simulatedInputs(text: string): SimulatedInput[] {
  return [...text].map((character) =>
    character === ' ' ? { kind: 'space' } : { kind: 'paste', character }
  )
}

export async function sendReply(
  snapshot: QQSnapshot,
  reply: string,
  options: SendReplyOptions = {}
): Promise<void> {
  await focusQQ()
  const messages = splitReplyMessages(reply, options.maxOutput ?? Number.MAX_SAFE_INTEGER)
  for (const message of messages) {
    const lines = message.split('\n')
    if (lines.length === 0) continue
    await focusInput(snapshot)
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index]!
      if (line.trim() === '' && lines.length === 1) continue
      if (options.simulateOutputSpeed === true) {
        // 对齐 Windows 的逐字粘贴；每字之间留出输入框重绘时间。
        for (const input of simulatedInputs(line)) {
          if (input.kind === 'space') {
            // 剪贴板里只有空格时 QQ 会忽略这次粘贴，所以用真实空格键。
            await pressKey('space')
            await sleep(300)
          } else {
            await writeText(input.character)
            await sleep(100)
            await pressHotkey(['ctrl', 'v'])
            await sleep(120)
          }
        }
        await sleep(300)
      } else {
        await writeText(line)
        await sleep(150)
        await pressHotkey(['ctrl', 'v'])
        // QQ 输入框重绘有延迟；0.6–0.9s 才出现是实测值，这里留足余量。
        await sleep(1000)
      }
      if (index < lines.length - 1) {
        await pressKey('enter')
        await sleep(250)
      }
    }
    if (options.accessibilitySend !== undefined) {
      let sent = false
      try {
        sent = await triggerSendButton(options.accessibilitySend.directAction)
      } catch {
        sent = false
      }
      if (!sent) await pressHotkey(['ctrl', 'enter'])
    } else {
      await pressHotkey(['ctrl', 'enter'])
    }
    await sleep(1400)
  }
}

/** 发送图片（复用 qq.ts 的高层函数）。 */
export async function sendImageFile(file: string): Promise<void> {
  await sendImageToQQ(file)
}

/** 发送一个或多个文件（UploadFiles 的 Linux 路径）。 */
export async function sendFiles(files: string[]): Promise<void> {
  await sendFilesToQQ(files)
}

/** 保存窗口截图，调试用。 */
export async function saveWindowImage(snapshot: QQSnapshot, file: string): Promise<void> {
  await fs.writeFile(file, encodePng(snapshot.windowImage))
}

/** 从整屏截图里取一块 PNG（测试/调试）。 */
export function cropBuffer(png: Buffer, rect: Rect): Buffer {
  const image = PNG.sync.read(png)
  const cropped = cropImage({ width: image.width, height: image.height, data: image.data }, rect)
  return encodePng(cropped)
}
