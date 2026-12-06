/**
 * KDE Plasma（Wayland）窗口层：KWin 脚本 + D-Bus。
 *
 * Wayland 没有全局窗口查询接口，KWin 的 `org.kde.KWin.Scripting` 是
 * KDE 下唯一能列出/操作原生 Wayland 窗口的公开路径。脚本没有 D-Bus
 * 返回值，所以在 KWin 进程里 `print()`，再用唯一 token 从
 * `journalctl --user -o json` 里捞回来。
 *
 * 窗口移动：KWin 6 的文档把 frameGeometry 标成只读，但运行时是可写的
 * （kdotool 0.2.3 正是用 `w.frameGeometry = q` 实现 windowmove；本机
 * KWin 6.3.6 实测有效）。注意 Wayland 下 frameGeometry 是**逻辑像素**，
 * 截图/XWayland 几何是物理像素，换算由调用方负责。
 */

import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const DEST = 'org.kde.KWin'
const SCRIPTING = '/Scripting'
let availableCache: boolean | null = null

function run(command: string, args: string[], timeoutMs = 10000): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { windowsHide: true })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      resolve({ code: -1, stdout, stderr: `${stderr}\n${command} 超时` })
    }, timeoutMs)
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk)
    })
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk)
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      resolve({ code: -1, stdout, stderr: String(error) })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code: code ?? -1, stdout, stderr })
    })
  })
}

async function gdbus(method: string, ...args: string[]): Promise<string> {
  const result = await run(
    'gdbus',
    ['call', '--session', '--dest', DEST, '--object-path', SCRIPTING, '--method', `org.kde.kwin.Scripting.${method}`, ...args],
    5000
  )
  if (result.code !== 0) throw new Error(`gdbus ${method} 失败：${result.stderr.trim() || result.code}`)
  return result.stdout.trim()
}

/** KWin Scripting 接口是否可用（KDE Wayland；KDE X11 也实现了同一接口）。 */
export async function kwinAvailable(): Promise<boolean> {
  if (process.platform !== 'linux') return false
  if (availableCache !== null) return availableCache
  try {
    await gdbus('isScriptLoaded', '__qqpilot_probe__')
    availableCache = true
  } catch {
    availableCache = false
  }
  return availableCache
}

/** 从 journal 里找带 token 的那一行。 */
async function readJournalToken(token: string, deadline: number): Promise<string | null> {
  while (Date.now() < deadline) {
    const result = await run('journalctl', ['--user', '-o', 'json', '--since', '-20s', '--no-pager'], 4000)
    if (result.code === 0) {
      for (const line of result.stdout.split('\n')) {
        if (line === '' || !line.includes(token)) continue
        try {
          const entry = JSON.parse(line) as { MESSAGE?: unknown }
          const message = typeof entry.MESSAGE === 'string' ? entry.MESSAGE : ''
          const at = message.indexOf(`${token}:`)
          if (at !== -1) return message.slice(at + token.length + 1)
        } catch {
          // 不是 JSON 行
        }
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  return null
}

/**
 * 在 KWin 里执行一段函数体，返回值 JSON 序列化后带回。
 * @param body 需要 return 一个可 JSON 序列化的值
 */
export async function kwinEval(body: string, options: { timeoutMs?: number } = {}): Promise<unknown> {
  const timeoutMs = Number.isFinite(options.timeoutMs) ? (options.timeoutMs as number) : 6000
  const token = `QQP${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  const scriptId = `qqpilot-${token}`
  const file = path.join(os.tmpdir(), `${scriptId}.js`)
  const started = Date.now()
  const source = [
    `const __token = ${JSON.stringify(token)};`,
    'try {',
    `  const __value = (function () { ${body} })();`,
    "  print(__token + ':' + JSON.stringify(__value === undefined ? null : __value));",
    '} catch (__error) {',
    "  print(__token + ':' + JSON.stringify({ __error: String(__error && __error.message ? __error.message : __error) }));",
    '}'
  ].join('\n')
  await fs.writeFile(file, source, 'utf8')
  try {
    await gdbus('loadScript', file, scriptId)
    await gdbus('start')
    const payload = await readJournalToken(token, started + timeoutMs)
    if (payload === null) throw new Error('KWin 脚本没有在超时内返回结果（journal 里没找到输出）')
    const parsed = JSON.parse(payload) as unknown
    if (parsed !== null && typeof parsed === 'object' && typeof (parsed as { __error?: unknown }).__error === 'string') {
      throw new Error(`KWin 脚本执行失败：${(parsed as { __error: string }).__error}`)
    }
    return parsed
  } finally {
    await gdbus('unloadScript', scriptId).catch(() => {})
    await fs.rm(file, { force: true }).catch(() => {})
  }
}

export interface KwinWindow {
  id: string
  title: string
  pid: number | null
  x: number
  y: number
  width: number
  height: number
  minimized: boolean
  active: boolean
  maximized: boolean
  fullscreen: boolean
}

const LIST_BODY = `
  const list = workspace.windowList ? workspace.windowList() : workspace.clientList();
  const out = [];
  for (const w of list) {
    const g = w.frameGeometry;
    if (!w.caption || g.width <= 1 || g.height <= 1) continue;
    out.push({
      title: w.caption,
      pid: Number.isFinite(w.pid) ? w.pid : null,
      x: g.x, y: g.y, width: g.width, height: g.height,
      minimized: w.minimized === true,
      active: w.active === true,
      maximized: (w.maximizeMode || 0) !== 0,
      fullscreen: w.fullScreen === true,
      id: String(w.internalId || '')
    });
  }
  return out;
`

export async function listWindowsKwin(): Promise<KwinWindow[]> {
  const result = await kwinEval(LIST_BODY)
  return Array.isArray(result) ? (result as KwinWindow[]) : []
}

/** 当前缩放：KDE 用 kscreen-doctor -o 的 Scale:。 */
export async function kwinScale(): Promise<number> {
  const result = await run('kscreen-doctor', ['-o'], 5000)
  if (result.code !== 0) return 1
  // kscreen-doctor 默认带 ANSI 颜色码（Scale: \x1b[0;0m1.5），必须先剥掉。
  const plain = result.stdout.replace(/\x1b\[[0-9;]*m/g, '')
  const match = /Scale:\s*([0-9.]+)/.exec(plain)
  if (match === null) return 1
  const scale = Number(match[1])
  return Number.isFinite(scale) && scale > 0 ? scale : 1
}

function findWindowBody(title: string, match: 'exact' | 'contains'): string {
  return `
    const needle = ${JSON.stringify(title.toLowerCase())};
    const contains = ${match === 'contains'};
    const list = workspace.windowList ? workspace.windowList() : workspace.clientList();
    let found = null, best = -1;
    for (const w of list) {
      const value = String(w.caption || '').toLowerCase();
      const hit = contains ? value.indexOf(needle) !== -1 : value === needle;
      if (!hit) continue;
      const g = w.frameGeometry;
      const score = (w.minimized ? 0 : 10) + (w.active ? 5 : 0) + (g.width * g.height) / 1e7;
      if (score > best) { best = score; found = w; }
    }
    if (!found) return { ok: false };
  `
}

/** 取消最小化并置前。 */
export async function focusWindowKwin(title: string, match: 'exact' | 'contains' = 'exact'): Promise<{ ok: boolean; title?: string }> {
  const body = `${findWindowBody(title, match)}
    if (found.minimized) found.minimized = false;
    workspace.activeWindow = found;
    const g = found.frameGeometry;
    return { ok: true, title: found.caption, x: g.x, y: g.y, width: g.width, height: g.height };
  `
  const result = (await kwinEval(body)) as { ok?: boolean; title?: string }
  return { ok: result?.ok === true, title: result?.title }
}

/**
 * 移动/改大小。Wayland 下这里传的是**逻辑像素**；
 * QQ 是 XWayland 客户端时，调用方应先用 kwinScale() 把 X 物理坐标换算成逻辑坐标。
 */
export async function moveWindowKwin(
  title: string,
  rect: { x: number; y: number; width?: number; height?: number },
  match: 'exact' | 'contains' = 'exact'
): Promise<{ ok: boolean; title?: string }> {
  const body = `${findWindowBody(title, match)}
    const q = Object.assign({}, found.frameGeometry);
    q.x = ${Math.round(rect.x)}; q.y = ${Math.round(rect.y)};
    ${rect.width === undefined ? '' : `q.width = ${Math.round(rect.width)};`}
    ${rect.height === undefined ? '' : `q.height = ${Math.round(rect.height)};`}
    found.frameGeometry = q;
    return { ok: true, title: found.caption, x: q.x, y: q.y, width: q.width, height: q.height };
  `
  const result = (await kwinEval(body)) as { ok?: boolean; title?: string }
  return { ok: result?.ok === true, title: result?.title }
}
