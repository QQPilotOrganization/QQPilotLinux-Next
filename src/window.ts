/**
 * 窗口层分派：X11 / KDE(KWin) / GNOME(Window Calls) / 纯 XWayland 降级。
 *
 * 统一输出“可直接用于截图和点击的坐标”：
 *   · X11：root 物理像素；
 *   · KDE Wayland：优先 Xlib 物理几何（QQ 是 XWayland），原生窗口用逻辑×scale；
 *   · GNOME Wayland：同上；
 * 返回的 `unit` 明确告诉调用方坐标是物理还是逻辑，避免再次踩缩放坑。
 */

import { canUseXlib, sessionInfo } from './session.js'
import { focusWindowKwin, kwinAvailable, kwinScale, listWindowsKwin, moveWindowKwin } from './kwin.js'
import {
  activateWindowGnome,
  detailsGnome,
  gnomeAvailable,
  gnomeScale,
  listWindowsGnome,
  moveResizeWindowGnome
} from './gnome.js'
import {
  focusWindowX11,
  getRootSize,
  listWindowsX11,
  moveWindowX11,
  type X11Window
} from './x11.js'

export type WindowBackend = 'x11' | 'kwin' | 'gnome' | 'xwayland' | null
export type CoordinateUnit = 'physical' | 'logical'

export interface WindowInfo {
  id: number
  title: string
  pid: number | null
  x: number
  y: number
  width: number
  height: number
  minimized: boolean
  foreground: boolean
  unit: CoordinateUnit
  backend: Exclude<WindowBackend, null>
}

let backendCache: WindowBackend | undefined

export async function detectWindowBackend(): Promise<WindowBackend> {
  if (backendCache !== undefined) return backendCache
  const session = sessionInfo()
  if (session.desktop === 'x11') {
    backendCache = 'x11'
  } else if (session.desktop === 'wayland-xwayland') {
    if (await kwinAvailable()) backendCache = 'kwin'
    else if (await gnomeAvailable()) backendCache = 'gnome'
    else backendCache = 'xwayland'
  } else if (await kwinAvailable()) {
    backendCache = 'kwin'
  } else if (await gnomeAvailable()) {
    backendCache = 'gnome'
  } else {
    backendCache = null
  }
  return backendCache
}

async function kwinWindowsPhysical(): Promise<WindowInfo[]> {
  const [scale, logical] = await Promise.all([kwinScale(), listWindowsKwin()])
  let xlib: X11Window[] = []
  if (canUseXlib()) {
    try {
      xlib = await listWindowsX11()
    } catch {
      xlib = []
    }
  }
  const byTitle = new Map(xlib.map((item) => [item.title.toLowerCase(), item]))
  return logical
    .map((item) => {
      const xw = byTitle.get(item.title.toLowerCase())
      const x = xw ? xw.x : Math.round(item.x * scale)
      const y = xw ? xw.y : Math.round(item.y * scale)
      const width = xw ? xw.width : Math.round(item.width * scale)
      const height = xw ? xw.height : Math.round(item.height * scale)
      return {
        id: xw ? xw.id : 0,
        title: item.title,
        pid: item.pid,
        x,
        y,
        width,
        height,
        minimized: item.minimized,
        foreground: item.active,
        unit: 'physical' as const,
        backend: 'kwin' as const
      }
    })
    .filter((item) => item.title !== '' && item.width > 1 && item.height > 1)
}

async function gnomeWindowsPhysical(): Promise<WindowInfo[]> {
  const [scale, logical] = await Promise.all([gnomeScale(), listWindowsGnome()])
  let xlib: X11Window[] = []
  if (canUseXlib()) {
    try {
      xlib = await listWindowsX11()
    } catch {
      xlib = []
    }
  }
  const byTitle = new Map(xlib.map((item) => [item.title.toLowerCase(), item]))
  const result: WindowInfo[] = []
  for (const item of logical) {
    // List 没有几何：逐个 Details 取（GNOME 下窗口数不多）。
    let details: Record<string, unknown> = {}
    try {
      details = await detailsGnome(item.id)
    } catch {
      details = {}
    }
    const xw = byTitle.get(item.title.toLowerCase())
    const logicalX = Number(details.x ?? item.x ?? 0)
    const logicalY = Number(details.y ?? item.y ?? 0)
    const logicalWidth = Number(details.width ?? item.width ?? 0)
    const logicalHeight = Number(details.height ?? item.height ?? 0)
    result.push({
      id: item.id,
      title: item.title,
      pid: item.pid,
      x: xw ? xw.x : Math.round(logicalX * scale),
      y: xw ? xw.y : Math.round(logicalY * scale),
      width: xw ? xw.width : Math.round(logicalWidth * scale),
      height: xw ? xw.height : Math.round(logicalHeight * scale),
      minimized: item.minimized,
      foreground: item.focus,
      unit: 'physical',
      backend: 'gnome'
    })
  }
  return result.filter((item) => item.title !== '' && item.width > 1 && item.height > 1)
}

export async function listWindows(): Promise<WindowInfo[]> {
  const backend = await detectWindowBackend()
  if (backend === 'x11' || backend === 'xwayland') {
    const windows = await listWindowsX11()
    return windows.map((item) => ({
      ...item,
      pid: null,
      minimized: false,
      unit: 'physical' as const,
      backend
    }))
  }
  if (backend === 'kwin') return kwinWindowsPhysical()
  if (backend === 'gnome') return gnomeWindowsPhysical()
  throw new Error('当前会话没有可用的窗口层（Wayland 下需要 KWin、Window Calls 或 XWayland）')
}

function bestMatch(windows: WindowInfo[], title: string, match: 'exact' | 'contains'): WindowInfo | null {
  const needle = title.toLowerCase()
  const candidates = windows.filter((item) => {
    const value = item.title.toLowerCase()
    return match === 'contains' ? value.includes(needle) : value === needle
  })
  if (candidates.length === 0) return null
  const score = (item: WindowInfo): number =>
    (item.minimized ? 0 : 10) + (item.foreground ? 5 : 0) + (item.width * item.height) / 1e7
  return candidates.sort((a, b) => score(b) - score(a))[0] ?? null
}

export async function focusWindow(
  title: string,
  options: { match?: 'exact' | 'contains' } = {}
): Promise<{ ok: boolean; title: string }> {
  const backend = await detectWindowBackend()
  const match = options.match ?? 'exact'
  if (backend === 'x11' || backend === 'xwayland') {
    const target = bestMatch(await listWindows(), title, match)
    if (target === null) throw new Error(`没有找到标题为「${title}」的窗口`)
    await focusWindowX11(target.id)
    return { ok: true, title: target.title }
  }
  if (backend === 'kwin') {
    const result = await focusWindowKwin(title, match)
    if (!result.ok) throw new Error(`没有找到标题为「${title}」的窗口`)
    return { ok: true, title: result.title ?? title }
  }
  if (backend === 'gnome') {
    const target = bestMatch(await listWindows(), title, match)
    if (target === null) throw new Error(`没有找到标题为「${title}」的窗口`)
    await activateWindowGnome(target.id)
    return { ok: true, title: target.title }
  }
  throw new Error('当前会话没有可用的窗口层')
}

/**
 * 移动/改大小。坐标单位跟 WindowInfo.unit 一致：
 *   · X11 / xwayland：root 物理像素；
 *   · KDE Wayland：KWin 的 frameGeometry 是逻辑像素，调用方需传逻辑坐标；
 *   · GNOME：Window Calls 用逻辑像素。
 */
export async function moveWindow(
  title: string,
  rect: { x: number; y: number; width?: number; height?: number },
  options: { match?: 'exact' | 'contains' } = {}
): Promise<{ ok: boolean; title: string; unit: CoordinateUnit }> {
  const backend = await detectWindowBackend()
  const match = options.match ?? 'exact'
  if (backend === 'x11' || backend === 'xwayland') {
    const target = bestMatch(await listWindows(), title, match)
    if (target === null) throw new Error(`没有找到标题为「${title}」的窗口`)
    await moveWindowX11(target.id, rect)
    return { ok: true, title: target.title, unit: 'physical' }
  }
  if (backend === 'kwin') {
    const result = await moveWindowKwin(title, rect, match)
    if (!result.ok) throw new Error(`没有找到标题为「${title}」的窗口`)
    return { ok: true, title: result.title ?? title, unit: 'logical' }
  }
  if (backend === 'gnome') {
    const target = bestMatch(await listWindows(), title, match)
    if (target === null) throw new Error(`没有找到标题为「${title}」的窗口`)
    await moveResizeWindowGnome(target.id, {
      x: rect.x,
      y: rect.y,
      width: rect.width ?? target.width,
      height: rect.height ?? target.height
    })
    return { ok: true, title: target.title, unit: 'logical' }
  }
  throw new Error('当前会话没有可用的窗口层')
}

export async function screenScale(): Promise<number> {
  // X11 的 Xroot 坐标和截图都是像素，没有合成器逻辑缩放；这里返回 1。
  // Wayland 才需要从 KWin/GNOME 查询逻辑→物理比例。
  const backend = await detectWindowBackend()
  if (backend === 'kwin') return kwinScale()
  if (backend === 'gnome') return gnomeScale()
  return 1
}

/** X11/Wayland 的根窗口物理尺寸；纯 Wayland 没有 XWayland 时返回 null。 */
export async function rootSize(): Promise<{ width: number; height: number } | null> {
  if (!canUseXlib()) return null
  try {
    return await getRootSize()
  } catch {
    return null
  }
}
