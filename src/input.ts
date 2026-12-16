/**
 * 输入层：指针走 XTEST，键盘走 uinput（Kimetra）。
 *
 * 这是 dsh-qq-automate 在 Wayland 上踩出来的关键分工：
 *   · 指针：XTEST 在 XWayland 客户端上有效（点击/拖拽/滚轮），
 *     且不需要 /dev/uinput；uinput 在 Wayland 下没有绝对定位；
 *   · 键盘：Wayland 下 XTEST 键盘不会送到客户端，必须 uinput。
 * 因此即使 /dev/uinput 可写，指针也不交给 Kimetra。
 */

import fs from 'node:fs'
import { hasCommand } from './util.js'
import { sessionInfo } from './session.js'
import type { KimetraInstance } from 'kimetra'
import { applyClickOffset, type ClickMode, type ClickOffsetSettings } from './click-offset.js'
import {
  clickX11,
  dragSmoothX11,
  dragX11,
  movePointerSmoothX11,
  movePointerX11,
  pointerPositionX11,
  scrollX11
} from './x11.js'

export type { ClickMode } from './click-offset.js'

let smoothMouse = false
let clickOffset: ClickOffsetSettings = { enabled: false, max: 0, redDot: 0 }
let kimetraInstance: KimetraInstance | null = null
let kimetraInstanceLoading: Promise<KimetraInstance | null> | null = null

function hasUinputAccess(): boolean {
  if (process.platform !== 'linux') return true
  try {
    fs.accessSync('/dev/uinput', fs.constants.R_OK | fs.constants.W_OK)
    return true
  } catch {
    return false
  }
}

async function loadKimetra(): Promise<KimetraInstance | null> {
  if (kimetraInstance !== null) return kimetraInstance
  if (kimetraInstanceLoading !== null) return kimetraInstanceLoading
  kimetraInstanceLoading = import('kimetra')
    .then((module) => {
      kimetraInstance = module.Kimetra({ unit: 'millisecond' })
      return kimetraInstance
    })
    .catch(() => null)
  return kimetraInstanceLoading
}


/** xdotool 的键名与 Kimetra/PortableKey 不完全一致（例如 enter -> Return）。 */
function xdotoolKeyName(key: string): string {
  const map: Record<string, string> = {
    enter: 'Return',
    return: 'Return',
    escape: 'Escape',
    esc: 'Escape',
    tab: 'Tab',
    backspace: 'BackSpace',
    delete: 'Delete',
    space: 'space',
    left: 'Left',
    right: 'Right',
    up: 'Up',
    down: 'Down',
    home: 'Home',
    end: 'End',
    pageup: 'Page_Up',
    pagedown: 'Page_Down',
    ctrl: 'ctrl',
    control: 'ctrl',
    shift: 'shift',
    alt: 'alt',
    super: 'super',
    meta: 'super'
  }
  return map[key.toLowerCase()] ?? key
}

function xdotoolCombo(keys: string[]): string {
  return keys.map(xdotoolKeyName).join('+')
}

export interface InputDescription {
  pointer: 'x11-xtest' | 'none'
  keyboard: 'uinput' | 'x11-xtest' | 'none'
  uinput: boolean
  note: string
}

export function setSmoothMouse(enabled: boolean): void {
  smoothMouse = enabled
}

/** 设置点击随机偏移。由 bot 按 config.ini 在每轮启动前写入。 */
export function setClickOffset(settings: ClickOffsetSettings): void {
  clickOffset = { ...settings }
}

export function describeInput(): InputDescription {
  const session = sessionInfo()
  const uinput = hasUinputAccess()
  if (process.platform !== 'linux') {
    return { pointer: 'none', keyboard: 'uinput', uinput, note: '非 Linux 平台未实现' }
  }
  const pointer = session.xlib ? 'x11-xtest' : 'none'
  if (session.sessionType === 'wayland' && !uinput) {
    return {
      pointer,
      keyboard: 'none',
      uinput,
      note: 'Wayland 下键盘必须 uinput：/dev/uinput 不可写。加 udev 规则并把用户加入 input 组后重新登录。'
    }
  }
  return {
    pointer,
    keyboard: session.sessionType === 'wayland' ? 'uinput' : 'x11-xtest',
    uinput,
    note: session.sessionType === 'wayland'
      ? 'Wayland + XWayland：指针 XTEST 只到 XWayland 客户端，键盘 uinput。'
      : 'X11：指针与键盘都走 XTEST（xdotool），不需要 uinput。'
  }
}

function keyboardBlocked(): boolean {
  const session = sessionInfo()
  return process.platform === 'linux' && session.sessionType === 'wayland' && !hasUinputAccess()
}

function assertKeyboard(): void {
  if (!keyboardBlocked()) return
  throw new Error(
    [
      'Wayland 下 XTEST 键盘不会送到应用，文字/组合键需要 uinput 权限：',
      '  echo \'KERNEL=="uinput", GROUP="input", MODE="0660"\' | sudo tee /etc/udev/rules.d/99-qqpilot.rules',
      '  sudo usermod -aG input $USER',
      '  # 重新登录后重启应用',
      '临时验证也可以：sudo chmod 0666 /dev/uinput'
    ].join('\n')
  )
}

export async function moveMouse(x: number, y: number): Promise<void> {
  if (!sessionInfo().xlib) throw new Error('当前会话没有 X 坐标空间，无法绝对移动指针')
  if (smoothMouse) await movePointerSmoothX11(x, y)
  else await movePointerX11(x, y)
}

export async function clickAt(
  x: number,
  y: number,
  count = 1,
  button: 1 | 2 | 3 = 1,
  mode: ClickMode = 'normal'
): Promise<void> {
  if (!sessionInfo().xlib) throw new Error('当前会话没有 X 坐标空间，无法点击')
  const target = applyClickOffset({ x, y }, clickOffset, mode)
  if (smoothMouse) {
    await movePointerSmoothX11(target.x, target.y)
    await clickX11(target.x, target.y, button, count, false)
  } else {
    await clickX11(target.x, target.y, button, count)
  }
}

export async function dragMouse(
  from: { x: number; y: number },
  to: { x: number; y: number },
  durationMs = 500,
  holdMs = 120
): Promise<void> {
  if (!sessionInfo().xlib) throw new Error('当前会话没有 X 坐标空间，无法拖拽')
  if (smoothMouse) await dragSmoothX11(from, to, holdMs)
  else await dragX11(from, to, durationMs, holdMs)
}

export async function scroll(direction: 'up' | 'down', clicks = 3): Promise<void> {
  if (!sessionInfo().xlib) throw new Error('当前会话没有 X 坐标空间，无法滚轮')
  await scrollX11(direction, clicks)
}

export async function mousePosition(): Promise<{ x: number; y: number } | null> {
  if (!sessionInfo().xlib) return null
  return pointerPositionX11()
}

export async function pressKey(key: string): Promise<void> {
  assertKeyboard()
  const session = sessionInfo()
  const kim = session.sessionType === 'wayland' ? await loadKimetra() : null
  if (kim !== null && hasUinputAccess()) {
    const ok = await kim.pressKey(key as never)
    if (!ok) throw new Error(`按下 ${key} 失败`)
    return
  }
  if (process.platform === 'linux' && session.sessionType === 'x11' && hasCommand('xdotool')) {
    await new Promise<void>((resolve, reject) => {
      import('node:child_process').then(({ execFile }) => {
        execFile('xdotool', ['key', xdotoolKeyName(key)], { timeout: 5000 }, (error, _stdout, stderr) => {
          if (error) reject(new Error(`xdotool key 失败：${(stderr || error.message).trim()}`))
          else resolve()
        })
      }).catch(reject)
    })
    return
  }
  throw new Error('没有可用的键盘后端（需要 /dev/uinput 或 X11 + xdotool）')
}

export async function pressHotkey(keys: string[]): Promise<void> {
  assertKeyboard()
  const session = sessionInfo()
  const kim = session.sessionType === 'wayland' ? await loadKimetra() : null
  if (kim !== null && hasUinputAccess()) {
    const ok = await kim.pressHotkey(keys as never)
    if (!ok) throw new Error(`按下 ${keys.join('+')} 失败`)
    return
  }
  if (process.platform === 'linux' && session.sessionType === 'x11' && hasCommand('xdotool')) {
    await new Promise<void>((resolve, reject) => {
      import('node:child_process').then(({ execFile }) => {
        execFile('xdotool', ['key', xdotoolCombo(keys)], { timeout: 5000 }, (error, _stdout, stderr) => {
          if (error) reject(new Error(`xdotool key 失败：${(stderr || error.message).trim()}`))
          else resolve()
        })
      }).catch(reject)
    })
    return
  }
  throw new Error('没有可用的键盘后端（需要 /dev/uinput 或 X11 + xdotool）')
}

export function disposeInput(): void {
  if (kimetraInstance !== null) {
    try {
      kimetraInstance.cleanup()
    } catch {
      // 忽略清理失败
    }
    kimetraInstance = null
    kimetraInstanceLoading = null
  }
}
