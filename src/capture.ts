/**
 * 截图层：优先交给会话/合成器自己的工具，再本地裁剪。
 *
 *   X11                maim（失败可退 import/xwd，但本机 maim 已装）
 *   KDE Wayland        spectacle --fullscreen --background --nonotify --output
 *   GNOME Wayland      gnome-screenshot -f（走 portal，不弹授权框）
 *   wlroots            grim
 *
 * 不做“把截图放大到 X 空间”的重采样：Wayland 分数缩放下
 * 截图分辨率 ≠ XWayland 根尺寸，只把比例 `pixelScale` 交给调用方，
 * 裁剪时用 `rect / pixelScale`，坐标原点仍报 X 空间。
 */

import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PNG } from 'pngjs'
import { canUseXlib, sessionInfo } from './session.js'
import { listWindows, rootSize, type WindowInfo } from './window.js'

export interface Screenshot {
  data: Buffer
  width: number
  height: number
  tool: string
  path: string
  pixelScale: number
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function run(command: string, args: string[], timeoutMs = 15000): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    // 和剪贴板一样：截图工具可能 fork 子进程并继承 stdio，等 `close` 会挂住；
    // 只等 `exit`，随后再由调用方轮询文件是否落盘。
    const child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'] })
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error(`${command} 超时（${timeoutMs}ms）`))
    }, timeoutMs)
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(new Error(`${command} 启动失败：${error.message}`))
    })
    child.on('exit', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error(`${command} 退出码 ${code}`))
    })
  })
}

async function exists(file: string): Promise<boolean> {
  try {
    const stat = await fs.stat(file)
    return stat.size > 0
  } catch {
    return false
  }
}

function tempPng(label: string): string {
  return path.join(os.tmpdir(), `qqpilot-${label}-${Date.now()}-${Math.random().toString(16).slice(2)}.png`)
}

/** 全屏截图（含像素比例）。 */
export async function captureScreen(): Promise<Screenshot> {
  const session = sessionInfo()
  const file = tempPng('screen')
  const errors: string[] = []
  const tools =
    session.sessionType === 'wayland'
      ? session.family === 'gnome'
        ? ['gnome-screenshot', 'spectacle', 'grim']
        : ['spectacle', 'grim', 'gnome-screenshot']
      : ['maim']
  try {
    for (const tool of tools) {
      try {
        if (tool === 'maim') {
          await run('maim', ['-u', file])
        } else if (tool === 'spectacle') {
          await run('spectacle', ['--fullscreen', '--background', '--nonotify', '--output', file])
          // --background 会立刻返回，等文件落盘。
          for (let attempt = 0; attempt < 30 && !(await exists(file)); attempt += 1) await sleep(100)
        } else if (tool === 'gnome-screenshot') {
          await run('gnome-screenshot', ['-f', file])
        } else {
          await run('grim', [file])
        }
        for (let attempt = 0; attempt < 40 && !(await exists(file)); attempt += 1) await sleep(100)
        const data = await fs.readFile(file)
        if (data.length === 0) throw new Error('截图为空')
        const png = PNG.sync.read(data)
        let pixelScale = 1
        if (session.sessionType === 'wayland') {
          const root = await rootSize()
          if (root !== null && png.width > 0) pixelScale = root.width / png.width
        }
        return { data, width: png.width, height: png.height, tool, path: file, pixelScale }
      } catch (error) {
        errors.push(`${tool}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    throw new Error(`截图失败（逐个工具都试过）：${errors.join('；')}`)
  } finally {
    // 保留文件供调用方/证据使用；生产环境可按张数/体积清理。
  }
}

/** 把窗口几何（X 空间物理像素）换算成截图上的矩形并裁剪。 */
export function cropScreenshot(screenshot: Screenshot, rect: { x: number; y: number; width: number; height: number }): Screenshot {
  const ratio = screenshot.pixelScale > 0 ? screenshot.pixelScale : 1
  const source = PNG.sync.read(screenshot.data)
  const x = Math.max(0, Math.round(rect.x / ratio))
  const y = Math.max(0, Math.round(rect.y / ratio))
  const width = Math.max(1, Math.min(source.width - x, Math.round(rect.width / ratio)))
  const height = Math.max(1, Math.min(source.height - y, Math.round(rect.height / ratio)))
  const output = new PNG({ width, height })
  PNG.bitblt(source, output, x, y, width, height, 0, 0)
  const data = PNG.sync.write(output)
  return { ...screenshot, data, width, height, path: screenshot.path }
}

export async function captureWindow(
  title: string,
  options: { match?: 'exact' | 'contains' } = {}
): Promise<Screenshot & { target: WindowInfo }> {
  const windows = await listWindows()
  const needle = title.toLowerCase()
  const match = options.match ?? 'exact'
  const candidates = windows.filter((item) => {
    const value = item.title.toLowerCase()
    return match === 'contains' ? value.includes(needle) : value === needle
  })
  const target = candidates.sort((a, b) => b.width * b.height - a.width * a.height)[0]
  if (target === undefined) throw new Error(`没有找到标题为「${title}」的窗口`)
  const full = await captureScreen()
  return { ...cropScreenshot(full, target), target }
}

export async function captureRegion(rect: { x: number; y: number; width: number; height: number }): Promise<Screenshot> {
  const full = await captureScreen()
  return cropScreenshot(full, rect)
}

/** 仅用于诊断：当前是否具备 Xlib 坐标空间。 */
export function hasXCoordinateSpace(): boolean {
  return canUseXlib()
}
