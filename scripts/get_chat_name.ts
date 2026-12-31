/**
 * get_chat_name 入口（远程 OCR 版）。
 *
 * 原版 get_chat_name2 是 Windows PE；这里用 src/get-chat-name.ts 的 Linux 复刻：
 * 全屏截图（X11 maim / GNOME gnome-screenshot）→ 固定 bbox 裁剪 → OCR。
 *
 * 用法：
 *   npx tsx scripts/get_chat_name.ts \
 *     --config ../QQPilot/get_chat_name2/config.ini \
 *     --ocr ../getChatName2_Dbg.ini \
 *     --left 1285 720
 *
 * 注意：QQ 默认应位于 (0,0)，且窗口尺寸与 config.ini 的 width/height/scale 匹配；
 * 传 --left 会先尝试用当前后端把 QQ 摆到左上角。
 */

import fs from 'node:fs'
import { loadConfig } from '../src/config.js'
import { getChatName } from '../src/get-chat-name.js'
import { moveQQToTopLeft } from '../src/qq.js'

function value(name: string, fallback?: string): string | undefined {
  const index = process.argv.indexOf(name)
  const next = index === -1 ? undefined : process.argv[index + 1]
  return next === undefined || next.startsWith('--') ? fallback : next
}

function flag(name: string): boolean {
  return process.argv.includes(name)
}

function firstExisting(candidates: string[]): string {
  return candidates.find((file) => fs.existsSync(file)) ?? candidates[0]!
}

function help(): void {
  console.log(`get_chat_name（远程 OCR）

用法:
  tsx scripts/get_chat_name.ts [选项]

选项:
  --config <path>      config.ini（width/height/scale），默认 ./config.ini
  --ocr <path>         getChatName2_Dbg.ini / getChatName.ini，默认 ./getChatName2_Dbg.ini
                       支持 api=cc（Chat Completion）或 api=umiocr（本机 Umi-OCR）
  --screenshot <path>  用已有截图，不现场抓屏
  --out <path>         保存实际裁剪图
  --output <path>      把识别出的聊天名称写入文件（对齐原版 -o/--output）
  --left [w] [h]       先把 QQ 摆到左上角（默认用 config 的 width/height）
  --json               输出 JSON
  --help               显示帮助
`)
}

async function main(): Promise<void> {
  if (flag('--help')) {
    help()
    return
  }
  const configPath = value('--config') ?? firstExisting(['config.ini', '../QQPilot/get_chat_name2/config.ini'])
  const ocrPath = value('--ocr') ?? firstExisting([
    'getChatName2_Dbg.ini',
    '../getChatName2_Dbg.ini',
    'getChatName.ini',
    '../QQPilot/get_chat_name2/getChatName.ini'
  ])
  const screenshotPath = value('--screenshot')
  const out = value('--out')
  const output = value('--output') ?? value('-o')
  if (flag('--left')) {
    const config = loadConfig(configPath)
    const leftIndex = process.argv.indexOf('--left')
    const width = Number(process.argv[leftIndex + 1]) > 0 ? Number(process.argv[leftIndex + 1]) : config.width
    const height = Number(process.argv[leftIndex + 2]) > 0 ? Number(process.argv[leftIndex + 2]) : config.height
    const moved = await moveQQToTopLeft(width, height)
    console.error(`QQ 已摆到左上角：${JSON.stringify(moved)}`)
  }
  const result = await getChatName({ configPath, ocrConfigPath: ocrPath, screenshotPath, cropOutputPath: out })
  if (output !== undefined) fs.writeFileSync(output, result.name, 'utf8')
  if (flag('--json')) {
    console.log(JSON.stringify({
      name: result.name,
      model: result.model,
      serverUrl: result.serverUrl,
      api: result.api,
      cropRect: result.cropRect,
      screenshot: { width: result.screenshotWidth, height: result.screenshotHeight }
    }, null, 2))
  } else {
    console.log(result.name)
  }
  // Node fetch/undici 的 keep-alive socket 会保持事件循环。
  process.exit(0)
}

main().catch((error) => {
  console.error(`get_chat_name 失败：${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
})
