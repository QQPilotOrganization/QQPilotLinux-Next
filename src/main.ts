/**
 * QQPilotLinux-Next 入口。
 *
 *   npm start -- --config ../QQPilotLinux/config.ini
 *   npm start -- --once --dry-run
 *   npm start -- --left 1285 720      # 只摆窗口后退出
 *   npm start -- --check              # 环境自检后退出
 */

import fs from 'node:fs'
import { loadConfig, writeDefaultConfig } from './config.js'
import { QQBot } from './bot.js'
import { WebSocketRunner } from './websocket.js'
import { Logger } from './logger.js'
import { moveQQToTopLeft } from './qq.js'
import { describeInput } from './input.js'
import { sessionInfo } from './session.js'
import { detectWindowBackend, listWindows, screenScale } from './window.js'
import { findQQWindow } from './qq.js'
import { checkForUpdate } from './update.js'

function argValue(args: string[], name: string): string | undefined {
  const index = args.indexOf(name)
  const value = index === -1 ? undefined : args[index + 1]
  return value === undefined || value.startsWith('--') ? undefined : value
}

function has(args: string[], name: string): boolean {
  return args.includes(name)
}

function help(): void {
  console.log(`QQPilotLinux-Next

用法:
  npm start -- [选项]

选项:
  --config <path>      config.ini 路径（默认 ./config.ini）
  --once               只跑一轮
  --dry-run            检测/调用模型，但不真的发送
  --verbose            输出 debug 日志
  --interval <ms>      循环间隔（默认 config 的 interval_ms）
  --scan-existing      启动时扫描已存在的红点
  --no-scan-existing   只处理新出现的红点
  --no-position        不自动把 QQ 摆到左上角
  --left [w] [h]       只把 QQ 摆到左上角并退出
  --remote             WebSocket 模式绑定 0.0.0.0（必须设置 api_key；否则只监听 127.0.0.1）
  --check              打印会话/输入/窗口/QQ 状态后退出
  --init               写一份默认 config.ini 后退出
  --check-update       检查 GitHub Release 后退出
  --help               显示帮助

示例:
  npm start -- --config ../QQPilotLinux/config.ini --once --dry-run
  npm start -- --config ../QQPilotLinux/config.ini --scan-existing
`)
}

async function check(configPath: string): Promise<void> {
  const session = sessionInfo()
  const backend = await detectWindowBackend()
  const input = describeInput()
  const windows = await listWindows()
  const qq = await findQQWindow()
  console.log(JSON.stringify({
    session,
    backend,
    scale: await screenScale(),
    input,
    qq,
    windows: windows.map((window) => ({ title: window.title, x: window.x, y: window.y, width: window.width, height: window.height }))
  }, null, 2))
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  if (has(args, '--help')) {
    help()
    return
  }
  const configPath = argValue(args, '--config') ?? 'config.ini'
  if (has(args, '--init')) {
    if (fs.existsSync(configPath)) {
      console.error(`已存在：${configPath}`)
      process.exitCode = 1
      return
    }
    writeDefaultConfig(configPath)
    console.log(`已写入默认配置：${configPath}`)
    return
  }
  const config = loadConfig(configPath)
  if (has(args, '--check-update')) {
    const result = await checkForUpdate(config.updateCheckUrl)
    console.log(JSON.stringify(result, null, 2))
    process.exit(0)
  }
  if (has(args, '--check')) {
    await check(configPath)
    process.exit(0)
  }

  const leftIndex = args.indexOf('--left')
  if (leftIndex !== -1) {
    const width = Number(args[leftIndex + 1]) > 0 ? Number(args[leftIndex + 1]) : config.width
    const height = Number(args[leftIndex + 2]) > 0 ? Number(args[leftIndex + 2]) : config.height
    const result = await moveQQToTopLeft(width, height)
    console.log(JSON.stringify(result, null, 2))
    process.exit(0)
  }

  const interval = Number(argValue(args, '--interval'))
  if (Number.isFinite(interval) && interval > 0) config.intervalMs = Math.max(500, Math.round(interval))
  if (has(args, '--scan-existing')) config.scanExisting = true
  if (has(args, '--no-scan-existing')) config.scanExisting = false
  if (has(args, '--no-position')) config.autoPosition = false

  const logger = new Logger(config.configDir + '/log.txt', has(args, '--verbose'))
  if (config.serverUrl.trim().toLowerCase() === 'websocket') {
    if (!config.accessibilityTree) {
      logger.error('启用 WebSocket 模式需要同时启用无障碍树（accessibility_tree = True）')
      process.exit(1)
    }
    const runner = new WebSocketRunner(config, { remote: has(args, '--remote'), logger })
    const stop = (): void => {
      logger.info('收到退出信号，等待当前轮结束…')
      runner.stop()
    }
    process.on('SIGINT', stop)
    process.on('SIGTERM', stop)
    await runner.run()
    process.exit(0)
  }
  const bot = new QQBot(config, {
    dryRun: has(args, '--dry-run'),
    logger,
    once: has(args, '--once'),
    onStatus: (status) => {
      if (status.phase === 'error' && status.lastError !== null) logger.warn(`状态错误：${status.lastError}`)
    }
  })
  const stop = (): void => {
    logger.info('收到退出信号，等待当前轮结束…')
    bot.stop()
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  await bot.run()
  // X11 / D-Bus 连接会保持事件循环；CLI 模式显式退出。
  process.exit(0)
}

main().catch((error) => {
  console.error(`启动失败：${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  process.exit(1)
})
