/**
 * GNOME（Wayland）窗口层：Window Calls 扩展 + D-Bus。
 *
 * GNOME Shell 没有 KWin 那样可编程的脚本接口；能稳定拿到窗口几何/置前/
 * 移动的是社区扩展 **Window Calls**（window-calls@domandoman.xyz）。
 * 它把方法挂在 gnome-shell 自己的连接上（没有 own_name），因此必须发给
 * 目的地 `org.gnome.Shell`，路径 `/org/gnome/Shell/Extensions/Windows`。
 *
 * 返回的窗口几何是**逻辑像素**；截图和 XWayland 根是物理像素。
 * QQ 是 XWayland 客户端，优先用 Xlib 物理几何；原生 Wayland 窗口用
 * 逻辑 × scale 换算。
 */

import dbus from 'dbus-next'

const DEST = 'org.gnome.Shell'
const WINDOWS_PATH = '/org/gnome/Shell/Extensions/Windows'
const WINDOWS_IFACE = 'org.gnome.Shell.Extensions.Windows'
const DISPLAY_CONFIG_PATH = '/org/gnome/Mutter/DisplayConfig'
const DISPLAY_CONFIG_IFACE = 'org.gnome.Mutter.DisplayConfig'

let bus: any = null
let availableCache: boolean | null = null

function sessionBus(): any {
  if (bus === null) bus = dbus.sessionBus()
  return bus
}

async function windowsInterface(): Promise<any> {
  const object = await sessionBus().getProxyObject(DEST, WINDOWS_PATH)
  return object.getInterface(WINDOWS_IFACE)
}

export interface GnomeWindow {
  id: number
  title: string
  pid: number | null
  x: number
  y: number
  width: number
  height: number
  minimized: boolean
  focus: boolean
  maximized: boolean
  wmClass: string
}

function parseJson<T>(value: unknown): T {
  const raw = Array.isArray(value) ? value[0] : value
  if (typeof raw !== 'string') throw new Error(`Window Calls 返回值不是字符串：${String(raw)}`)
  return JSON.parse(raw) as T
}

/** Window Calls 扩展是否可用（GNOME Wayland 且扩展已启用）。 */
export async function gnomeAvailable(): Promise<boolean> {
  if (process.platform !== 'linux') return false
  if (availableCache !== null) return availableCache
  try {
    const iface = await windowsInterface()
    await iface.List()
    availableCache = true
  } catch {
    availableCache = false
  }
  return availableCache
}

/** 所有窗口（逻辑像素坐标）。 */
export async function listWindowsGnome(): Promise<GnomeWindow[]> {
  const iface = await windowsInterface()
  const result = await iface.List()
  const raw = parseJson<Array<Record<string, unknown>>>(result)
  return raw.map((item) => ({
    id: Number(item.id ?? 0),
    title: String(item.title ?? ''),
    pid: Number.isFinite(Number(item.pid)) ? Number(item.pid) : null,
    x: Number(item.x ?? 0),
    y: Number(item.y ?? 0),
    width: Number(item.width ?? 0),
    height: Number(item.height ?? 0),
    minimized: item.minimized === true,
    focus: item.focus === true,
    maximized: Number(item.maximized ?? 0) !== 0,
    wmClass: String(item.wm_class ?? '')
  }))
}

/** Details 比 List 多几何/可移动等字段。 */
export async function detailsGnome(id: number): Promise<Record<string, unknown>> {
  const iface = await windowsInterface()
  const result = await iface.Details(id)
  return parseJson<Record<string, unknown>>(result)
}

export async function activateWindowGnome(id: number): Promise<void> {
  const iface = await windowsInterface()
  await iface.Activate(id)
}

export async function moveResizeWindowGnome(
  id: number,
  rect: { x: number; y: number; width: number; height: number }
): Promise<void> {
  const iface = await windowsInterface()
  await iface.MoveResize(id, Math.round(rect.x), Math.round(rect.y), Math.round(rect.width), Math.round(rect.height))
}

/**
 * GNOME 的分数缩放（Mutter 逻辑显示器 scale）。
 * 优先读 DisplayConfig.GetCurrentState；失败时退回 1。
 */
export async function gnomeScale(): Promise<number> {
  try {
    const object = await sessionBus().getProxyObject('org.gnome.Mutter.DisplayConfig', DISPLAY_CONFIG_PATH)
    const iface = object.getInterface(DISPLAY_CONFIG_IFACE)
    const state = await iface.GetCurrentState()
    // 返回：[serial, monitors, logicalMonitors, properties]
    const logical = Array.isArray(state) ? state[2] : null
    if (Array.isArray(logical)) {
      for (const monitor of logical) {
        // 逻辑显示器：[x, y, scale, transform, primary, monitors, props]
        const scale = Number(monitor?.[2])
        if (Number.isFinite(scale) && scale > 0) return scale
      }
    }
    return 1
  } catch {
    return 1
  }
}

/** 关闭 session bus，避免 CLI 进程被 D-Bus socket 挂住。 */
export function disconnectGnome(): void {
  if (bus === null) return
  try {
    bus.disconnect()
  } catch {
    // 忽略
  }
  bus = null
  availableCache = null
}
