/**
 * X11 后端：窗口枚举 / 几何 / 移动 / 聚焦 / XTEST 指针。
 *
 * 使用纯 JS 的 `x11`（node-x11 4.x）而不是 Python helper，
 * 这是“把 Python 换成 TypeScript”的关键一步：
 *   · 窗口列表：_NET_CLIENT_LIST + GetGeometry + TranslateCoordinates；
 *   · 几何：TranslateCoordinates 到 root，得到可直接截图/点击的物理像素；
 *   · 移动：ConfigureWindow（KWin/Mutter 在 XWayland 下同样会处理）；
 *   · 指针：XTEST 扩展（不需要 /dev/uinput，也不需要 root）。
 *
 * 键盘刻意不在这里实现：Wayland 下 XTEST 键盘不会送到客户端，
 * 统一由 input.ts 走 Kimetra/uinput；X11 下也复用同一条路径。
 */

import x11 from 'x11'
import { generateWindMousePoints, replayWindMouse } from './windmouse.js'
import type { X11Client, X11Display } from 'x11'

const CLIENT_LIST = '_NET_CLIENT_LIST'
const ACTIVE_WINDOW = '_NET_ACTIVE_WINDOW'
const NET_WM_NAME = '_NET_WM_NAME'
const WM_NAME = 'WM_NAME'

export interface X11Window {
  id: number
  title: string
  x: number
  y: number
  width: number
  height: number
  visible: boolean
  foreground: boolean
}

export interface X11Connection {
  display: X11Display
  client: X11Client
  root: number
  screenWidth: number
  screenHeight: number
}

let connection: Promise<X11Connection> | null = null
const atomCache = new Map<string, number>()
let xtest: any = null

function timeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`X11 ${label} 超时（${ms}ms）`)), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })
}

export function connectX11(): Promise<X11Connection> {
  if (connection !== null) return connection
  connection = timeout(
    new Promise<X11Connection>((resolve, reject) => {
      x11.createClient((error, display) => {
        if (error) {
          reject(new Error(`无法连接 X11（DISPLAY=${process.env.DISPLAY ?? ''}）：${String(error)}`))
          return
        }
        const first = display.screen[0]
        if (first === undefined) {
          reject(new Error('X11 没有屏幕'))
          return
        }
        resolve({
          display,
          client: display.client,
          root: first.root,
          screenWidth: first.width_in_pixels,
          screenHeight: first.height_in_pixels
        })
      })
    }),
    5000,
    '连接'
  )
  return connection
}

export function disconnectX11(): void {
  if (connection === null) return
  connection.then((conn) => conn.client.close()).catch(() => {})
  connection = null
  atomCache.clear()
  xtest = null
}

async function atom(name: string): Promise<number> {
  const cached = atomCache.get(name)
  if (cached !== undefined) return cached
  const conn = await connectX11()
  const value = await timeout(
    new Promise<number>((resolve, reject) => {
      conn.client.InternAtom(false, name, (error, result) => {
        if (error) reject(new Error(`InternAtom(${name}) 失败：${String(error)}`))
        else resolve(result)
      })
    }),
    3000,
    `InternAtom(${name})`
  )
  atomCache.set(name, value)
  return value
}

async function getProperty(wid: number, propertyAtom: number): Promise<Buffer> {
  const conn = await connectX11()
  return timeout(
    new Promise<Buffer>((resolve, reject) => {
      conn.client.GetProperty(0, wid, propertyAtom, 0, 0, 1 << 20, (error, property) => {
        if (error) reject(new Error(`GetProperty 失败：${String(error)}`))
        else resolve(property?.data ?? Buffer.alloc(0))
      })
    }),
    3000,
    'GetProperty'
  )
}

async function getGeometry(wid: number): Promise<{ x: number; y: number; width: number; height: number }> {
  const conn = await connectX11()
  return timeout(
    new Promise((resolve, reject) => {
      conn.client.GetGeometry(wid, (error, geometry) => {
        if (error) reject(new Error(`GetGeometry 失败：${String(error)}`))
        else resolve({ x: geometry.x, y: geometry.y, width: geometry.width, height: geometry.height })
      })
    }),
    3000,
    'GetGeometry'
  )
}

async function translateToRoot(wid: number): Promise<{ x: number; y: number }> {
  const conn = await connectX11()
  return timeout(
    new Promise((resolve, reject) => {
      conn.client.TranslateCoordinates(wid, conn.root, 0, 0, (error, result) => {
        if (error) reject(new Error(`TranslateCoordinates 失败：${String(error)}`))
        else resolve({ x: result.destX, y: result.destY })
      })
    }),
    3000,
    'TranslateCoordinates'
  )
}

async function windowAttributes(wid: number): Promise<{ mapState: number }> {
  const conn = await connectX11()
  return timeout(
    new Promise((resolve, reject) => {
      conn.client.GetWindowAttributes(wid, (error, attrs) => {
        if (error) reject(new Error(`GetWindowAttributes 失败：${String(error)}`))
        else resolve({ mapState: attrs.mapState })
      })
    }),
    3000,
    'GetWindowAttributes'
  )
}

async function windowTitle(wid: number): Promise<string> {
  const netName = await atom(NET_WM_NAME)
  const netData = await getProperty(wid, netName)
  if (netData.length > 0) return netData.toString('utf8').replace(/\0+$/g, '')
  const wmName = await atom(WM_NAME)
  const wmData = await getProperty(wid, wmName)
  if (wmData.length > 0) return wmData.toString('latin1').replace(/\0+$/g, '')
  return ''
}

async function activeWindowId(): Promise<number> {
  const conn = await connectX11()
  const activeAtom = await atom(ACTIVE_WINDOW)
  const data = await getProperty(conn.root, activeAtom)
  return data.length >= 4 ? data.readUInt32LE(0) : 0
}

/** 顶层窗口列表；只返回 mapState=IsViewable 的窗口，坐标是 root 物理像素。 */
export async function listWindowsX11(): Promise<X11Window[]> {
  const conn = await connectX11()
  const listAtom = await atom(CLIENT_LIST)
  const data = await getProperty(conn.root, listAtom)
  const ids: number[] = []
  for (let offset = 0; offset + 4 <= data.length; offset += 4) ids.push(data.readUInt32LE(offset))
  const active = await activeWindowId()
  const result: X11Window[] = []
  for (const id of ids) {
    try {
      const attrs = await windowAttributes(id)
      if (attrs.mapState !== 2) continue
      const title = await windowTitle(id)
      if (title === '') continue
      const [geometry, position] = await Promise.all([getGeometry(id), translateToRoot(id)])
      if (geometry.width <= 1 || geometry.height <= 1) continue
      result.push({
        id,
        title,
        x: position.x,
        y: position.y,
        width: geometry.width,
        height: geometry.height,
        visible: true,
        foreground: id === active
      })
    } catch {
      // 单个窗口查不到（正在销毁 / InputOnly）不应让整个列表失败。
    }
  }
  return result
}

export async function getRootSize(): Promise<{ width: number; height: number }> {
  const conn = await connectX11()
  const geometry = await getGeometry(conn.root)
  return { width: geometry.width, height: geometry.height }
}

/** 移动/改大小。KWin/Mutter 会拦截 ConfigureRequest 并重排 frame，坐标已实测可用。 */
export async function moveWindowX11(
  wid: number,
  rect: { x: number; y: number; width?: number; height?: number }
): Promise<void> {
  const conn = await connectX11()
  const current = await getGeometry(wid)
  conn.client.ConfigureWindow(wid, {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.round(rect.width ?? current.width),
    height: Math.round(rect.height ?? current.height)
  })
}

/** 用 EWMH `_NET_ACTIVE_WINDOW` 置前；返回后调用方应回读一次 foreground。 */
export async function focusWindowX11(wid: number): Promise<void> {
  const conn = await connectX11()
  const messageType = await atom(ACTIVE_WINDOW)
  const mask = (x11.eventMask.SubstructureRedirect ?? 0) | (x11.eventMask.SubstructureNotify ?? 0) | 0
  await new Promise<void>((resolve) => {
    conn.client.SendClientMessage(conn.root, wid, messageType, 32, [1, 0, 0, 0, 0], mask, () => resolve())
    // SendClientMessage 没有返回值；给 WM 一点时间再让调用方回读。
    setTimeout(resolve, 250)
  })
}

async function ensureXtest(): Promise<any> {
  if (xtest !== null) return xtest
  const conn = await connectX11()
  xtest = await timeout(
    new Promise((resolve, reject) => {
      conn.client.require('xtest', (error, extension) => {
        if (error) reject(new Error(`XTEST 不可用：${String(error)}`))
        else resolve(extension)
      })
    }),
    3000,
    'require(xtest)'
  )
  return xtest
}

const XTEST_MOTION = 6
const XTEST_BUTTON_PRESS = 4
const XTEST_BUTTON_RELEASE = 5

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function movePointerSmoothX11(x: number, y: number): Promise<void> {
  const ext = await ensureXtest()
  const start = (await pointerPositionX11()) ?? { x: 0, y: 0 }
  const points = generateWindMousePoints({ startX: start.x, startY: start.y, endX: x, endY: y })
  await replayWindMouse(points, (point) => {
    ext.FakeInput(XTEST_MOTION, 0, 0, 0, point.x, point.y)
  })
  ext.FakeInput(XTEST_MOTION, 0, 0, 0, Math.round(x), Math.round(y))
  await sleep(15)
}

export async function movePointerX11(x: number, y: number): Promise<void> {
  const ext = await ensureXtest()
  ext.FakeInput(XTEST_MOTION, 0, 0, 0, Math.round(x), Math.round(y))
  await sleep(15)
}

export async function clickX11(
  x: number,
  y: number,
  button: 1 | 2 | 3 = 1,
  count = 1,
  moveFirst = true
): Promise<void> {
  const ext = await ensureXtest()
  if (moveFirst) await movePointerX11(x, y)
  for (let index = 0; index < Math.max(1, count); index += 1) {
    ext.FakeInput(XTEST_BUTTON_PRESS, button, 0, 0, 0, 0)
    ext.FakeInput(XTEST_BUTTON_RELEASE, button, 0, 0, 0, 0)
    if (index + 1 < count) await sleep(80)
  }
  await sleep(30)
}

export async function scrollX11(direction: 'up' | 'down', clicks: number): Promise<void> {
  const ext = await ensureXtest()
  const button = direction === 'down' ? 5 : 4
  for (let index = 0; index < Math.max(1, clicks); index += 1) {
    ext.FakeInput(XTEST_BUTTON_PRESS, button, 0, 0, 0, 0)
    ext.FakeInput(XTEST_BUTTON_RELEASE, button, 0, 0, 0, 0)
    await sleep(30)
  }
}

/** 拖拽：起点按下后插值移动到终点，再松开。用于拖标题栏移动窗口。 */
export async function dragX11(
  from: { x: number; y: number },
  to: { x: number; y: number },
  durationMs = 500,
  holdMs = 120
): Promise<void> {
  const ext = await ensureXtest()
  await movePointerX11(from.x, from.y)
  ext.FakeInput(XTEST_BUTTON_PRESS, 1, 0, 0, 0, 0)
  const steps = Math.max(4, Math.round(durationMs / 16))
  for (let step = 1; step <= steps; step += 1) {
    const ratio = step / steps
    const x = from.x + (to.x - from.x) * ratio
    const y = from.y + (to.y - from.y) * ratio
    ext.FakeInput(XTEST_MOTION, 0, 0, 0, Math.round(x), Math.round(y))
    await sleep(Math.max(1, Math.round(durationMs / steps)))
  }
  await sleep(holdMs)
  ext.FakeInput(XTEST_BUTTON_RELEASE, 1, 0, 0, 0, 0)
  await sleep(60)
}

export async function buttonDownX11(button: 1 | 2 | 3 = 1): Promise<void> {
  const ext = await ensureXtest()
  ext.FakeInput(XTEST_BUTTON_PRESS, button, 0, 0, 0, 0)
  await sleep(20)
}

export async function buttonUpX11(button: 1 | 2 | 3 = 1): Promise<void> {
  const ext = await ensureXtest()
  ext.FakeInput(XTEST_BUTTON_RELEASE, button, 0, 0, 0, 0)
  await sleep(20)
}

/** 按住拖动，路径用 WindMouse 生成。 */
export async function dragSmoothX11(
  from: { x: number; y: number },
  to: { x: number; y: number },
  holdMs = 120
): Promise<void> {
  const ext = await ensureXtest()
  await movePointerX11(from.x, from.y)
  ext.FakeInput(XTEST_BUTTON_PRESS, 1, 0, 0, 0, 0)
  const points = generateWindMousePoints({ startX: from.x, startY: from.y, endX: to.x, endY: to.y })
  await replayWindMouse(points, (point) => {
    ext.FakeInput(XTEST_MOTION, 0, 0, 0, point.x, point.y)
  })
  ext.FakeInput(XTEST_MOTION, 0, 0, 0, Math.round(to.x), Math.round(to.y))
  await sleep(holdMs)
  ext.FakeInput(XTEST_BUTTON_RELEASE, 1, 0, 0, 0, 0)
  await sleep(60)
}

export async function pointerPositionX11(): Promise<{ x: number; y: number } | null> {
  const conn = await connectX11()
  try {
    const result = await timeout(
      new Promise<{ x: number; y: number }>((resolve, reject) => {
        conn.client.QueryPointer(conn.root, (error, pointer) => {
          if (error) reject(error)
          else resolve({ x: pointer.rootX, y: pointer.rootY })
        })
      }),
      2000,
      'QueryPointer'
    )
    return result
  } catch {
    return null
  }
}
