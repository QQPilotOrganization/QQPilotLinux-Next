/**
 * Linux 桌面会话探测。
 *
 * 三种档位（与 dsh-qq-automate 的 lib/session.js 保持一致）：
 *   x11                —— Xlib / XTEST / 合成器截图全部可用；
 *   wayland-xwayland   —— 合成器负责截图；QQ 仍是 XWayland 客户端，
 *                         所以 Xlib 几何 + XTEST 指针仍然可用，键盘必须 uinput；
 *   wayland            —— 没有 XWayland，窗口/指针都没有标准 X 接口。
 *
 * 注意：XDG_CURRENT_DESKTOP / XDG_SESSION_TYPE 在“切换会话后”的进程里
 * 可能是旧值（实测 KDE→GNOME 后仍写着 KDE），所以桌面类型只能作为
 * 快速线索，真正的能力探测要落到 D-Bus / 工具是否存在。
 */

import fs from 'node:fs'

export type DesktopSession = 'x11' | 'wayland-xwayland' | 'wayland' | 'unknown'
export type DesktopFamily = 'kde' | 'gnome' | 'other' | 'unknown'

export interface SessionInfo {
  sessionType: 'x11' | 'wayland' | 'unknown'
  desktop: DesktopSession
  family: DesktopFamily
  display: string
  waylandDisplay: string
  xwayland: boolean
  xlib: boolean
  currentDesktopEnv: string
  node: string
  platform: string
}

function envType(): 'x11' | 'wayland' | 'unknown' {
  const value = (process.env.XDG_SESSION_TYPE ?? '').toLowerCase()
  if (value === 'wayland' || value === 'x11') return value
  if ((process.env.WAYLAND_DISPLAY ?? '') !== '') return 'wayland'
  if ((process.env.DISPLAY ?? '') !== '') return 'x11'
  return 'unknown'
}

/** DISPLAY 指向的 X socket 是否活着（Wayland 下就是 XWayland）。 */
export function xSocketAlive(): boolean {
  if (process.platform !== 'linux') return false
  const display = process.env.DISPLAY ?? ''
  const match = /^:(\d+)(?:\.\d+)?$/.exec(display)
  if (match === null) return false
  try {
    fs.accessSync(`/tmp/.X11-unix/X${match[1]}`)
    return true
  } catch {
    return false
  }
}

/** 桌面家族只做“线索”；KDE/GNOME 的可用性请用 kwinAvailable()/gnomeAvailable() 探。 */
function familyFromEnv(): DesktopFamily {
  const value = (process.env.XDG_CURRENT_DESKTOP ?? process.env.DESKTOP_SESSION ?? '').toUpperCase()
  if (value.includes('KDE') || value.includes('PLASMA')) return 'kde'
  if (value.includes('GNOME') || value.includes('UNITY')) return 'gnome'
  if (value === '') return 'unknown'
  return 'other'
}

export function sessionInfo(): SessionInfo {
  const type = process.platform === 'linux' ? envType() : 'unknown'
  const xwayland = type === 'wayland' && xSocketAlive()
  const desktop: DesktopSession =
    type === 'x11'
      ? 'x11'
      : type === 'wayland'
        ? xwayland
          ? 'wayland-xwayland'
          : 'wayland'
        : 'unknown'
  return {
    sessionType: type,
    desktop,
    family: familyFromEnv(),
    display: process.env.DISPLAY ?? '',
    waylandDisplay: process.env.WAYLAND_DISPLAY ?? '',
    xwayland,
    xlib: type === 'x11' || xwayland,
    currentDesktopEnv: process.env.XDG_CURRENT_DESKTOP ?? '',
    node: process.version,
    platform: `${process.platform}/${process.arch}`
  }
}

export function isWayland(): boolean {
  return sessionInfo().sessionType === 'wayland'
}

export function canUseXlib(): boolean {
  return sessionInfo().xlib
}
