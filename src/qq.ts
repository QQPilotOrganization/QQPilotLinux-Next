/**
 * QQ 专用高层动作：发送文字 / 图片 / 文件，音频按文件发送。
 *
 * 已经在本机（X11 100%/125%/150%、Xvfb、GNOME Wayland nested）验证过的链路：
 *   图片：剪贴板 image/png → 点输入框 → Ctrl+V → 预览 → Ctrl+Enter
 *   文件：剪贴板 text/uri-list → 点输入框 → Ctrl+V → “发送给…”确认框 → Enter
 *   音频：QQ Linux 3.2.33 没有“按住说话/语音消息”入口，只能作为文件发送
 *  其实最有可能是因为没有安装麦克风，并且没有虚拟麦克风程序。
 *
 * 不在这里做“当前聊天是否正确”的判断：那需要截图/OCR/人工确认，
 * 属于上层策略。本模块只负责把内容送进当前打开的聊天窗口。
 */

import { execFile } from 'node:child_process'
import { writeFiles, writeImage, writeText } from './clipboard.js'
import { clickAt, pressHotkey } from './input.js'
import { focusWindow, listWindows, moveWindow, type WindowInfo } from './window.js'
import { hasCommand, sleep } from './util.js'

export interface SendResult {
  kind: 'text' | 'image' | 'file' | 'audio'
  target: WindowInfo
  at: string
  note?: string
}

/** 找到 QQ 主窗口（标题精确为 QQ，取面积最大的一个）。 */
export async function findQQWindow(): Promise<WindowInfo | null> {
  const windows = await listWindows()
  const candidates = windows.filter((item) => item.title === 'QQ')
  if (candidates.length === 0) return null
  return candidates.sort((a, b) => b.width * b.height - a.width * a.height)[0] ?? null
}

/** 输入框大致中心：窗口内 55% 宽、85% 高。适用于 1234×874 与 820×600。 */
export function inputPoint(target: WindowInfo): { x: number; y: number } {
  return {
    x: target.x + Math.round(target.width * 0.55),
    y: target.y + Math.round(target.height * 0.85)
  }
}


function wmctrl(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile('wmctrl', args, { timeout: 5000, windowsHide: true }, (error, _stdout, stderr) => {
      if (error) reject(new Error(`wmctrl ${args.join(' ')} 失败：${(stderr || error.message).trim()}`))
      else resolve()
    })
  })
}

/**
 * 复刻 QQPilotLinux 的 `left.sh`：把 QQ 移到左上角并设为指定尺寸。
 *
 * Plasma Wayland 实测：QQ 是 XWayland 客户端，`wmctrl -e` 对它是物理像素，
 * 所以 `wmctrl -i -r <wid> -e 0,0,0,W,H` 和在 X11 上完全一样可用；
 * 原生 Wayland 窗口才需要 fallback 到 KWin frameGeometry / GNOME MoveResize。
 */
export async function moveQQToTopLeft(
  width = 1285,
  height = 720
): Promise<{ target: WindowInfo; method: 'wmctrl' | 'backend'; width: number; height: number }> {
  const target = await findQQWindow()
  if (target === null) throw new Error('没有找到标题为「QQ」的窗口')
  if (
    target.id > 0 &&
    hasCommand('wmctrl') &&
    (target.backend === 'x11' || target.backend === 'xwayland' || target.backend === 'kwin')
  ) {
    const id = `0x${target.id.toString(16).padStart(8, '0')}`
    await wmctrl(['-i', '-r', id, '-e', `0,0,0,${Math.round(width)},${Math.round(height)}`])
    await wmctrl(['-i', '-a', id])
    return { target, method: 'wmctrl', width, height }
  }
  await moveWindow('QQ', { x: 0, y: 0, width, height }, { match: 'exact' })
  return { target, method: 'backend', width, height }
}

async function focusAndClickInput(): Promise<WindowInfo> {
  const target = await findQQWindow()
  if (target === null) throw new Error('没有找到标题为「QQ」的窗口')
  await focusWindow('QQ', { match: 'exact' })
  await sleep(500)
  const point = inputPoint(target)
  await clickAt(point.x, point.y)
  await sleep(250)
  return target
}

/** 发送文字；submit=false 时只粘贴不发送。 */
export async function sendText(text: string, options: { submit?: boolean } = {}): Promise<SendResult> {
  const target = await focusAndClickInput()
  await writeText(text)
  await sleep(200)
  await pressHotkey(['ctrl', 'v'])
  await sleep(500)
  if (options.submit !== false) {
    await pressHotkey(['ctrl', 'enter'])
    await sleep(1200)
  }
  return { kind: 'text', target, at: new Date().toISOString() }
}

/** 发送单张图片：剪贴板 image/png + Ctrl+V + Ctrl+Enter。 */
export async function sendImage(file: string): Promise<SendResult> {
  const target = await focusAndClickInput()
  await writeImage(file)
  await sleep(250)
  await pressHotkey(['ctrl', 'v'])
  await sleep(1200)
  await pressHotkey(['ctrl', 'enter'])
  await sleep(1800)
  return { kind: 'image', target, at: new Date().toISOString() }
}

/** 发送一个或多个文件：剪贴板 text/uri-list + Ctrl+V + Enter 确认。 */
export async function sendFiles(files: string[]): Promise<SendResult> {
  if (files.length === 0) throw new Error('sendFiles 需要至少一个文件')
  const target = await focusAndClickInput()
  await writeFiles(files)
  await sleep(250)
  await pressHotkey(['ctrl', 'v'])
  // 文件确认框比图片预览慢（实测 1.0s 时偶发 Enter 早于弹窗）。
  await sleep(1800)
  await pressHotkey(['enter'])
  await sleep(1800)
  return { kind: 'file', target, at: new Date().toISOString() }
}

/**
 * 音频：QQ Linux 没有语音消息录制入口；作为普通文件发送是已验证的可行替代。
 * 接收方看到的是文件卡片，不是语音气泡。
 */
export async function sendAudio(file: string): Promise<SendResult> {
  const result = await sendFiles([file])
  return {
    ...result,
    kind: 'audio',
    note: 'QQ Linux 3.2.33 无语音消息录制入口，按文件发送（不是语音气泡）'
  }
}
