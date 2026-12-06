/**
 * 可行性自检 CLI。
 *
 * 默认只做非破坏性检查：会话、窗口层、输入后端、QQ 窗口、截图、剪贴板文字往返。
 * 需要真实发送/移动时必须显式给参数（发送还要 --yes）。
 *
 * 用法：
 *   npm run verify
 *   npm run verify -- --json
 *   npm run verify -- --screenshot /tmp/qq.png
 *   npm run verify -- --image /tmp/a.png          # 只写剪贴板，不粘贴
 *   npm run verify -- --move 50 30                # 移动 QQ 再复位
 *   npm run verify -- --send-image /tmp/a.png --yes
 *   npm run verify -- --send-file /tmp/a.txt --yes
 *   npm run verify -- --send-text "hello" --yes
 */

import fs from 'node:fs/promises'
import path from 'node:path'
import { captureScreen } from './capture.js'
import { readText, targets, writeImage, writeText } from './clipboard.js'
import { describeInput } from './input.js'
import { findQQWindow, moveQQToTopLeft, sendFiles, sendImage, sendText } from './qq.js'
import { sessionInfo } from './session.js'
import { disconnectX11 } from './x11.js'
import { disconnectGnome } from './gnome.js'
import { detectWindowBackend, listWindows, moveWindow, rootSize, screenScale } from './window.js'

interface Report {
  session: ReturnType<typeof sessionInfo>
  backend: string
  input: ReturnType<typeof describeInput>
  scale: number
  rootSize: { width: number; height: number } | null
  qq: Awaited<ReturnType<typeof findQQWindow>>
  windows: Awaited<ReturnType<typeof listWindows>>
  screenshot?: { path: string; width: number; height: number; tool: string; pixelScale: number }
  clipboard?: { before: string; after: string; targets: string[] }
  move?: { before: number | null; after: number | null; restored: number | null; unit: string }
  left?: unknown
  send?: unknown
  warnings: string[]
}

function argValue(args: string[], name: string): string | undefined {
  const index = args.indexOf(name)
  if (index === -1) return undefined
  const value = args[index + 1]
  return value === undefined || value.startsWith('--') ? undefined : value
}

function hasFlag(args: string[], name: string): boolean {
  return args.includes(name)
}

function printHelp(): void {
  console.log(
    [
      '用法: npm run verify -- [选项]',
      '',
      '  --json                输出 JSON',
      '  --screenshot <path>   截全屏并保存',
      '  --image <path>        把图片写入剪贴板（只写，不粘贴）',
      '  --move <dx> <dy>      移动 QQ 后复位',
      '  --left [w] [h]        把 QQ 移到左上角并设为 w×h（默认 1285×720）',
      '  --send-image <path>   真实发送图片（需要 --yes）',
      '  --send-file <path>    真实发送文件（需要 --yes）',
      '  --send-text <text>    真实发送文字（需要 --yes）',
      '  --help                显示帮助',
      '',
      '不传发送参数时不会向 QQ 发送任何内容。'
    ].join('\n')
  )
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  if (hasFlag(args, '--help')) {
    printHelp()
    return
  }
  const report: Report = {
    session: sessionInfo(),
    backend: String(await detectWindowBackend()),
    input: describeInput(),
    scale: await screenScale(),
    rootSize: await rootSize(),
    qq: await findQQWindow(),
    windows: await listWindows(),
    warnings: []
  }

  if (report.session.desktop === 'wayland' && report.backend === 'null') {
    report.warnings.push('Wayland 下没有 KWin / Window Calls / XWayland：只能明确报错，不能假装支持。')
  }
  if (report.input.keyboard === 'none') report.warnings.push(report.input.note)
  if (report.qq === null) report.warnings.push('没有找到标题为「QQ」的窗口；后续截图/发送都会失败。')

  const screenshotPath = argValue(args, '--screenshot')
  if (screenshotPath !== undefined) {
    const shot = await captureScreen()
    const absolute = path.resolve(screenshotPath)
    await fs.copyFile(shot.path, absolute)
    report.screenshot = { path: absolute, width: shot.width, height: shot.height, tool: shot.tool, pixelScale: shot.pixelScale }
  } else if (report.qq !== null) {
    // 默认抓一张 QQ 窗口附近的全屏图，方便人工确认；不写文件。
    report.screenshot = undefined
  }

  // 剪贴板文字往返（保留用户原剪贴板）
  let before = ''
  try {
    before = await readText()
    const probe = `qqpilot-clipboard-probe-${Date.now()}`
    await writeText(probe)
    const after = (await readText()).trim()
    await writeText(before)
    report.clipboard = { before: before.slice(0, 120), after, targets: await targets() }
    if (after !== probe) report.warnings.push('剪贴板文字往返不一致')
  } catch (error) {
    report.warnings.push(`剪贴板文字往返失败：${error instanceof Error ? error.message : String(error)}`)
  }

  const imagePath = argValue(args, '--image')
  if (imagePath !== undefined) {
    await writeImage(imagePath)
    report.clipboard = {
      before: report.clipboard?.before ?? '',
      after: report.clipboard?.after ?? '',
      targets: await targets()
    }
  }

  const moveIndex = args.indexOf('--move')
  if (moveIndex !== -1) {
    const dx = Number(args[moveIndex + 1])
    const dy = Number(args[moveIndex + 2])
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) throw new Error('--move 需要两个数字：dx dy')
    const target = report.qq
    if (target === null) throw new Error('没有 QQ 窗口，无法测试移动')
    const unit = report.backend === 'kwin' || report.backend === 'gnome' ? 'logical' : 'physical'
    const factor = unit === 'logical' ? report.scale : 1
    await moveWindow('QQ', { x: (target.x + dx) / factor, y: (target.y + dy) / factor })
    await new Promise((resolve) => setTimeout(resolve, 700))
    const moved = await findQQWindow()
    await moveWindow('QQ', { x: target.x / factor, y: target.y / factor })
    await new Promise((resolve) => setTimeout(resolve, 700))
    const restored = await findQQWindow()
    report.move = {
      before: target.y,
      after: moved?.y ?? null,
      restored: restored?.y ?? null,
      unit
    }
  }

  const leftIndex = args.indexOf('--left')
  if (leftIndex !== -1) {
    const maybeWidth = Number(args[leftIndex + 1])
    const maybeHeight = Number(args[leftIndex + 2])
    const width = Number.isFinite(maybeWidth) && maybeWidth > 0 ? maybeWidth : 1285
    const height = Number.isFinite(maybeHeight) && maybeHeight > 0 ? maybeHeight : 720
    report.left = await moveQQToTopLeft(width, height)
  }

  const send = async (kind: 'image' | 'file' | 'text', value: string): Promise<void> => {
    if (!hasFlag(args, '--yes')) throw new Error(`${kind} 发送会真的发消息，请加 --yes 明确确认`)
    if (report.qq === null) throw new Error('没有 QQ 窗口')
    report.send =
      kind === 'image'
        ? await sendImage(value)
        : kind === 'file'
          ? await sendFiles([value])
          : await sendText(value)
  }
  const sendImagePath = argValue(args, '--send-image')
  if (sendImagePath !== undefined) await send('image', sendImagePath)
  const sendFilePath = argValue(args, '--send-file')
  if (sendFilePath !== undefined) await send('file', sendFilePath)
  const sendTextValue = argValue(args, '--send-text')
  if (sendTextValue !== undefined) await send('text', sendTextValue)

  if (hasFlag(args, '--json')) {
    console.log(JSON.stringify(report, null, 2))
    return
  }

  console.log('=== QQPilotLinux-Next 可行性自检 ===')
  console.log(`会话: ${report.session.desktop} (${report.session.sessionType})  DISPLAY=${report.session.display || '-'}  WAYLAND=${report.session.waylandDisplay || '-'}`)
  console.log(`桌面线索: ${report.session.family}  XWayland=${report.session.xwayland}  Xlib=${report.session.xlib}`)
  console.log(`窗口后端: ${report.backend}  缩放: ${report.scale}  根尺寸: ${report.rootSize ? `${report.rootSize.width}x${report.rootSize.height}` : '-'}`)
  console.log(`输入: 指针=${report.input.pointer} 键盘=${report.input.keyboard}（uinput=${report.input.uinput}）`)
  console.log(`QQ: ${report.qq ? `${report.qq.width}x${report.qq.height} @ (${report.qq.x},${report.qq.y}) 前台=${report.qq.foreground}` : '未找到'}`)
  if (report.screenshot !== undefined) {
    console.log(`截图: ${report.screenshot.width}x${report.screenshot.height} ${report.screenshot.tool} pixelScale=${report.screenshot.pixelScale} -> ${report.screenshot.path}`)
  }
  if (report.clipboard !== undefined) console.log(`剪贴板: 往返=${report.clipboard.after !== '' ? 'ok' : '空'}  targets=${report.clipboard.targets.join(',') || '-'}`)
  if (report.move !== undefined) console.log(`移动: y ${report.move.before} -> ${report.move.after}（复位 ${report.move.restored}，单位 ${report.move.unit}）`)
  if (report.left !== undefined) console.log(`左上角: ${JSON.stringify(report.left)}`)
  if (report.send !== undefined) console.log(`发送: ${JSON.stringify(report.send)}`)
  console.log(`窗口数: ${report.windows.length}`)
  for (const warning of report.warnings) console.log(`警告: ${warning}`)
}

main()
  .catch((error) => {
    console.error(`失败：${error instanceof Error ? error.stack ?? error.message : String(error)}`)
    process.exitCode = 1
  })
  .finally(() => {
    disconnectX11()
    disconnectGnome()
  })
