/**
 * 剪贴板：文字 / 图片 / 文件 URI 列表。
 *
 * QQNT Linux 默认跑在 XWayland，所以图片和文件都优先走 xclip：
 *   · 图片：`xclip -selection clipboard -t image/png -i <file>`
 *   · 文件：`xclip -selection clipboard -t text/uri-list`（file:// 列表）
 * 粘贴进 QQ 后：
 *   · 图片直接出现在输入框，Ctrl+Enter 发送；
 *   · 文件弹出“发送给 …”确认框，Enter 确认发送。
 *
 * 纯 Wayland（没有 XWayland）时退回 wl-copy；但那种情况下 QQ 也不是
 * XWayland 客户端，需要另行验证剪贴板兼容性（社区有 qq-wayland-clipboard
 * wrapper 专门处理 Linux QQ 原生 Wayland 的剪贴板问题）。
 */

import { spawn, execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { hasCommand } from './util.js'
import { sessionInfo } from './session.js'

export type ClipboardBackend = 'x11' | 'wayland'

function run(command: string, args: string[], input?: Buffer | string): Promise<void> {
  return new Promise((resolve, reject) => {
    // xclip / wl-copy 会 fork 一个后台进程来持有 selection；这个子进程会继承
    // stdout/stderr 管道，导致 Node 的 `close` 永远不触发（实测卡 60s+）。
    // 因此只听 `exit`，并把后台进程的 stdio 丢弃。
    const child = spawn(command, args, { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] })
    child.on('error', reject)
    child.on('exit', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`${command} 退出码 ${code}`))
    })
    if (input !== undefined) child.stdin.end(input)
    else child.stdin.end()
  })
}

function runOutput(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: 5000, windowsHide: true }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${command} 失败：${(stderr || error.message).trim()}`))
      else resolve(stdout)
    })
  })
}

export function clipboardBackend(): ClipboardBackend {
  // QQ 是 XWayland 客户端时，xclip 和它共享 XWayland 的 selection；
  // KWin/Mutter 负责把 XWayland 剪贴板桥接到 Wayland。
  if (hasCommand('xclip')) return 'x11'
  if (sessionInfo().sessionType === 'wayland' && hasCommand('wl-copy')) return 'wayland'
  return 'x11'
}

export async function readText(): Promise<string> {
  try {
    const backend = clipboardBackend()
    if (backend === 'wayland') return await runOutput('wl-paste', ['--no-newline'])
    return await runOutput('xclip', ['-o', '-selection', 'clipboard'])
  } catch {
    // 剪贴板为空 / 没有 STRING target 时 xclip 会非 0；对自动化来说就是“没有内容”。
    return ''
  }
}

export async function writeText(text: string): Promise<void> {
  const backend = clipboardBackend()
  if (backend === 'wayland') await run('wl-copy', ['--type', 'text/plain;charset=utf-8'], text)
  else await run('xclip', ['-selection', 'clipboard'], text)
}

/** 把本地图片文件放到剪贴板（image/png）。 */
export async function writeImage(file: string): Promise<void> {
  const absolute = path.resolve(file)
  await fs.access(absolute)
  const backend = clipboardBackend()
  if (backend === 'wayland') {
    const data = await fs.readFile(absolute)
    await run('wl-copy', ['--type', 'image/png'], data)
    return
  }
  await run('xclip', ['-selection', 'clipboard', '-t', 'image/png', '-i', absolute])
}

/**
 * 把本地文件放到剪贴板（text/uri-list）。
 * QQ 粘贴后会弹“发送给 …”确认框，按 Enter 发送。
 */
export async function writeFiles(files: string[]): Promise<void> {
  if (files.length === 0) throw new Error('writeFiles 需要至少一个文件')
  const absolute = await Promise.all(
    files.map(async (file) => {
      const resolved = path.resolve(file)
      await fs.access(resolved)
      return resolved
    })
  )
  const uriList = absolute.map((file) => `file://${encodeURI(file)}`).join('\r\n') + '\r\n'
  const backend = clipboardBackend()
  if (backend === 'wayland') await run('wl-copy', ['--type', 'text/uri-list'], uriList)
  else await run('xclip', ['-selection', 'clipboard', '-t', 'text/uri-list'], uriList)
}

/** 读 TARGETS，用于确认图片/文件是否真的写进去了。 */
export async function targets(): Promise<string[]> {
  try {
    if (clipboardBackend() === 'wayland') {
      const output = await runOutput('wl-paste', ['--list-types'])
      return output.split('\n').map((item) => item.trim()).filter(Boolean)
    }
    const output = await runOutput('xclip', ['-selection', 'clipboard', '-t', 'TARGETS', '-o'])
    return output.split('\n').map((item) => item.trim()).filter(Boolean)
  } catch {
    return []
  }
}
