/**
 * 设置界面 + 运行控制（本地 Web）。
 *
 * 只监听 127.0.0.1，不引入前端构建：static HTML/CSS/JS 由 Node 直接托管。
 * 页面可以读写 config.ini、查看状态/日志、启动/停止自动回复。
 */

import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadConfig, saveConfig, type BotConfig } from '../config.js'
import { QQBot, type BotStatus } from '../bot.js'
import { WebSocketRunner } from '../websocket.js'
import { TinyLangJaccard, defaultDatasetPath } from '../builtin.js'
import { Logger } from '../logger.js'
import { describeInput } from '../input.js'
import { sessionInfo } from '../session.js'
import { detectWindowBackend, listWindows, screenScale } from '../window.js'
import { findQQWindow } from '../qq.js'
import { AnswerClient } from '../answer.js'
import { checkForUpdate } from '../update.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PUBLIC = [path.join(HERE, 'public'), path.resolve(process.cwd(), 'src/web/public')]
  .find((candidate) => fs.existsSync(candidate)) ?? path.join(HERE, 'public')

function arg(name: string, fallback?: string): string | undefined {
  const index = process.argv.indexOf(name)
  const next = index === -1 ? undefined : process.argv[index + 1]
  return next === undefined || next.startsWith('--') ? fallback : next
}

function json(res: http.ServerResponse, status: number, value: unknown): void {
  const body = JSON.stringify(value)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) })
  res.end(body)
}

async function readBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(Buffer.from(chunk))
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (raw === '') return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
  } catch {
    throw new Error('请求体不是 JSON')
  }
}

function int(value: unknown, fallback: number, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  const number = Number(value)
  return Number.isFinite(number) ? Math.max(min, Math.min(max, Math.round(number))) : fallback
}

function bool(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase())
  return fallback
}

class BotManager {
  config: BotConfig
  private bot: QQBot | null = null
  private wsRunner: WebSocketRunner | null = null
  private runPromise: Promise<void> | null = null
  dryRun = false
  private readonly logger: Logger

  constructor(public readonly configPath: string) {
    this.config = loadConfig(configPath)
    this.logger = new Logger(path.join(this.config.configDir, 'log.txt'))
  }

  reload(): BotConfig {
    this.config = loadConfig(this.configPath)
    return this.config
  }

  status(): BotStatus | { running: false; phase: 'stopped' } {
    return this.bot?.getStatus() ?? this.wsRunner?.getStatus() ?? { running: false, phase: 'stopped' }
  }

  isRunning(): boolean {
    return this.bot?.getStatus().running === true || this.wsRunner?.getStatus().running === true
  }

  start(dryRun: boolean): void {
    if (this.runPromise !== null) throw new Error('机器人已经在运行')
    this.dryRun = dryRun
    if (this.config.serverUrl.trim().toLowerCase() === 'websocket') {
      if (!this.config.accessibilityTree) throw new Error('启用 WebSocket 模式需要同时启用无障碍树')
      const runner = new WebSocketRunner(this.config, { logger: this.logger })
      this.wsRunner = runner
      this.runPromise = runner.run().catch((error) => {
        this.logger.error(`WebSocket 模式退出：${error instanceof Error ? error.message : String(error)}`)
      }).finally(() => {
        this.wsRunner = null
        this.runPromise = null
      })
      return
    }
    this.bot = new QQBot(this.config, { dryRun, logger: this.logger })
    this.runPromise = this.bot.run().catch((error) => {
      this.logger.error(`机器人退出：${error instanceof Error ? error.message : String(error)}`)
    }).finally(() => {
      this.bot = null
      this.runPromise = null
    })
  }

  async stop(): Promise<void> {
    if (this.bot === null && this.wsRunner === null) return
    this.bot?.stop()
    this.wsRunner?.stop()
    await Promise.race([this.runPromise ?? Promise.resolve(), new Promise((resolve) => setTimeout(resolve, 3000))])
  }

  /** 用当前配置 + 表单补丁生成候选配置，不写盘（保存与连通性测试共用）。 */
  candidate(patch: Record<string, unknown>): BotConfig {
    return {
      ...this.config,
      name: typeof patch.name === 'string' ? patch.name.trim() : this.config.name,
      width: int(patch.width, this.config.width, 200, 10000),
      height: int(patch.height, this.config.height, 200, 10000),
      maxImageCount: int(patch.maxImageCount, this.config.maxImageCount, 0, 50),
      modelName: typeof patch.modelName === 'string' ? patch.modelName.trim() : this.config.modelName,
      isVisionModel: bool(patch.isVisionModel, this.config.isVisionModel),
      apiKey: bool(patch.apiKeyInEnv, this.config.apiKeyInEnv)
        ? (process.env.QQPILOT_LLM_API_KEY ?? '')
        : typeof patch.apiKey === 'string' ? patch.apiKey.trim() : this.config.apiKey,
      serverUrl: typeof patch.serverUrl === 'string' ? patch.serverUrl.trim() : this.config.serverUrl,
      forceOllamaApi: bool(patch.forceOllamaApi, this.config.forceOllamaApi),
      withImage: bool(patch.withImage, this.config.withImage),
      sendImagePossibility: int(patch.sendImagePossibility, this.config.sendImagePossibility, 0, 100),
      atDetect: bool(patch.atDetect, this.config.atDetect),
      scroll: int(patch.scroll, this.config.scroll, 0, 60),
      tabTimes: int(patch.tabTimes, this.config.tabTimes, 0, 64),
      simulateOutputSpeed: bool(patch.simulateOutputSpeed, this.config.simulateOutputSpeed),
      sleep: int(patch.sleep, this.config.sleep, 0, 3600),
      autoFocusing: bool(patch.autoFocusing, this.config.autoFocusing),
      remoteImages: bool(patch.remoteImages, this.config.remoteImages),
      remoteAudios: bool(patch.remoteAudios, this.config.remoteAudios),
      remoteFiles: bool(patch.remoteFiles, this.config.remoteFiles),
      uploadImageWhenAnswerIsNone: bool(patch.uploadImageWhenAnswerIsNone, this.config.uploadImageWhenAnswerIsNone),
      sendLog: bool(patch.sendLog, this.config.sendLog),
      deserializedStructuredOutputCausedByIllusions: bool(
        patch.deserializedStructuredOutputCausedByIllusions,
        this.config.deserializedStructuredOutputCausedByIllusions
      ),
      apiKeyInEnv: bool(patch.apiKeyInEnv, this.config.apiKeyInEnv),
      updateCheckUrl: typeof patch.updateCheckUrl === 'string' ? patch.updateCheckUrl.trim() : this.config.updateCheckUrl,
      remoteServerTimeout: int(patch.remoteServerTimeout, this.config.remoteServerTimeout, 1, 3600),
      restSchedule: typeof patch.restSchedule === 'string' ? patch.restSchedule.trim() : this.config.restSchedule,
      system: typeof patch.system === 'string' ? patch.system : this.config.system,
      maxOutput: int(patch.maxOutput, this.config.maxOutput, 1, 10000),
      mouseSmoothMove: bool(patch.mouseSmoothMove, this.config.mouseSmoothMove),
      accessibilityTree: bool(patch.accessibilityTree, this.config.accessibilityTree),
      accessibilityDirectAction: bool(patch.accessibilityDirectAction, this.config.accessibilityDirectAction),
      accessibilityBestEffortUsernames: bool(
        patch.accessibilityBestEffortUsernames,
        this.config.accessibilityBestEffortUsernames
      ),
      accessibilityFastMode: bool(patch.accessibilityFastMode, this.config.accessibilityFastMode),
      accessibilityAddChatName: bool(patch.accessibilityAddChatName, this.config.accessibilityAddChatName),
      websocketPort: int(patch.websocketPort, this.config.websocketPort, 1, 65535),
      randomOffset: bool(patch.randomOffset, this.config.randomOffset),
      randomOffsetMax: int(patch.randomOffsetMax, this.config.randomOffsetMax, 0, 255),
      redDotOffset: int(patch.redDotOffset, this.config.redDotOffset, 0, 255),
      autoPosition: bool(patch.autoPosition, this.config.autoPosition),
      scanExisting: bool(patch.scanExisting, this.config.scanExisting),
      intervalMs: int(patch.intervalMs, this.config.intervalMs, 500, 600000),
      datasetPath: typeof patch.datasetPath === 'string' ? patch.datasetPath.trim() : this.config.datasetPath
    }
  }

  save(patch: Record<string, unknown>): BotConfig {
    if (this.isRunning()) throw new Error('运行中不能改配置，请先停止')
    const next = this.candidate(patch)
    if (next.serverUrl === '') throw new Error('server_url 不能为空（builtin / ollama / OpenAI base URL / websocket）')
    saveConfig(next, this.configPath)
    this.config = loadConfig(this.configPath)
    this.logger.info('设置已保存')
    return this.config
  }
}

function publicConfig(config: BotConfig): Record<string, unknown> {
  return {
    version: config.version,
    name: config.name,
    width: config.width,
    height: config.height,
    maxImageCount: config.maxImageCount,
    modelName: config.modelName,
    isVisionModel: config.isVisionModel,
    apiKey: config.apiKey,
    serverUrl: config.serverUrl,
    forceOllamaApi: config.forceOllamaApi,
    withImage: config.withImage,
    sendImagePossibility: config.sendImagePossibility,
    atDetect: config.atDetect,
    scroll: config.scroll,
    tabTimes: config.tabTimes,
    simulateOutputSpeed: config.simulateOutputSpeed,
    sleep: config.sleep,
    autoFocusing: config.autoFocusing,
    remoteImages: config.remoteImages,
    remoteAudios: config.remoteAudios,
    remoteFiles: config.remoteFiles,
    uploadImageWhenAnswerIsNone: config.uploadImageWhenAnswerIsNone,
    sendLog: config.sendLog,
    deserializedStructuredOutputCausedByIllusions: config.deserializedStructuredOutputCausedByIllusions,
    apiKeyInEnv: config.apiKeyInEnv,
    updateCheckUrl: config.updateCheckUrl,
    remoteServerTimeout: config.remoteServerTimeout,
    restSchedule: config.restSchedule,
    system: config.system,
    maxOutput: config.maxOutput,
    mouseSmoothMove: config.mouseSmoothMove,
    accessibilityTree: config.accessibilityTree,
    accessibilityDirectAction: config.accessibilityDirectAction,
    accessibilityBestEffortUsernames: config.accessibilityBestEffortUsernames,
    accessibilityFastMode: config.accessibilityFastMode,
    accessibilityAddChatName: config.accessibilityAddChatName,
    websocketPort: config.websocketPort,
    randomOffset: config.randomOffset,
    randomOffsetMax: config.randomOffsetMax,
    redDotOffset: config.redDotOffset,
    autoPosition: config.autoPosition,
    scanExisting: config.scanExisting,
    intervalMs: config.intervalMs,
    datasetPath: config.datasetPath,
    extra: config.extra,
    systemPath: config.systemPath,
    configPath: config.configPath,
    imagesDir: config.imagesDir
  }
}

let datasetCache: { file: string; mtimeMs: number; size: number } | null = null

function datasetInfo(config: BotConfig): Record<string, unknown> {
  const configured = config.datasetPath.trim()
  const candidates = configured === ''
    ? [defaultDatasetPath()]
    : path.isAbsolute(configured)
      ? [configured]
      : [path.resolve(config.configDir, configured), path.resolve(process.cwd(), configured), defaultDatasetPath()]
  const file = candidates.find((candidate) => fs.existsSync(candidate)) ?? candidates[0]!
  try {
    const stat = fs.statSync(file)
    if (datasetCache === null || datasetCache.file !== file || datasetCache.mtimeMs !== stat.mtimeMs) {
      const model = TinyLangJaccard.load(file)
      datasetCache = { file, mtimeMs: stat.mtimeMs, size: model.size }
    }
    return { path: file, size: datasetCache.size, exists: true }
  } catch (error) {
    return { path: file, size: 0, exists: false, error: error instanceof Error ? error.message : String(error) }
  }
}

async function apiStatus(manager: BotManager): Promise<Record<string, unknown>> {
  const config = manager.config
  const tokensFile = path.join(config.configDir, 'tokencount.txt')
  let tokens = 0
  try { tokens = Number(fs.readFileSync(tokensFile, 'utf8')) || 0 } catch { /* ignore */ }
  let qq = null
  try { qq = await findQQWindow() } catch { /* ignore */ }
  return {
    bot: manager.status(),
    tokens,
    dryRun: manager.dryRun,
    session: sessionInfo(),
    backend: await detectWindowBackend(),
    scale: await screenScale(),
    input: describeInput(),
    qq,
    dataset: datasetInfo(config)
  }
}

function tailLog(file: string, lines: number): string {
  try {
    const content = fs.readFileSync(file, 'utf8').split('\n')
    return content.slice(Math.max(0, content.length - lines)).join('\n')
  } catch {
    return ''
  }
}

function serveIndex(res: http.ServerResponse, manager: BotManager): void {
  try {
    const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8')
    const boot = JSON.stringify({ config: publicConfig(manager.config), dataset: datasetInfo(manager.config), configPath: manager.configPath }).replace(/</g, '\\u003c')
    const withBoot = html.replace('window.__BOOT__ = null;', `window.__BOOT__ = ${boot};`)
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(withBoot)
  } catch {
    res.writeHead(500); res.end('failed to load index.html')
  }
}

function serveStatic(res: http.ServerResponse, pathname: string): void {
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '')
  const file = path.resolve(PUBLIC, relative)
  if (!file.startsWith(PUBLIC + path.sep) && file !== path.join(PUBLIC, 'index.html')) {
    res.writeHead(403); res.end('forbidden'); return
  }
  fs.readFile(file, (error, data) => {
    if (error) { res.writeHead(404); res.end('not found'); return }
    const ext = path.extname(file)
    const type = ext === '.html' ? 'text/html; charset=utf-8'
      : ext === '.css' ? 'text/css; charset=utf-8'
        : ext === '.js' ? 'text/javascript; charset=utf-8'
          : ext === '.svg' ? 'image/svg+xml'
            : ext === '.png' ? 'image/png'
              : ext === '.ico' ? 'image/x-icon' : 'application/octet-stream'
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' })
    res.end(data)
  })
}

async function main(): Promise<void> {
  const configPath = path.resolve(arg('--config', 'config.ini')!)
  const host = arg('--host', '127.0.0.1')!
  const port = int(arg('--port'), 3210, 1, 65535)
  const manager = new BotManager(configPath)
  const logger = new Logger(path.join(manager.config.configDir, 'log.txt'))
  logger.info(`设置界面启动：http://${host}:${port}  config=${configPath}`)

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${host}:${port}`)
    try {
      if (url.pathname === '/api/config' && req.method === 'GET') {
        json(res, 200, { config: publicConfig(manager.config), dataset: datasetInfo(manager.config), configPath })
        return
      }
      if (url.pathname === '/api/config' && req.method === 'POST') {
        const body = await readBody(req)
        const saved = manager.save(body)
        json(res, 200, { ok: true, config: publicConfig(saved), dataset: datasetInfo(saved) })
        return
      }
      if (url.pathname === '/api/status' && req.method === 'GET') {
        json(res, 200, await apiStatus(manager))
        return
      }
      if (url.pathname === '/api/start' && req.method === 'POST') {
        const body = await readBody(req)
        manager.start(body.dryRun === true)
        json(res, 200, { ok: true })
        return
      }
      if (url.pathname === '/api/stop' && req.method === 'POST') {
        await manager.stop()
        json(res, 200, { ok: true })
        return
      }
      if (url.pathname === '/api/tokens/reset' && req.method === 'POST') {
        fs.writeFileSync(path.join(manager.config.configDir, 'tokencount.txt'), '0', 'utf8')
        json(res, 200, { ok: true })
        return
      }
      if (url.pathname === '/api/update' && req.method === 'GET') {
        json(res, 200, await checkForUpdate(manager.config.updateCheckUrl))
        return
      }
      if (url.pathname === '/api/test' && req.method === 'POST') {
        const body = await readBody(req)
        const candidate = manager.candidate(body)
        const target = candidate.serverUrl.trim().toLowerCase()
        if (target === 'builtin') throw new Error('内置模型不联网，不需要测试连接')
        if (target === 'websocket') throw new Error('WebSocket 模式不调用 LLM，不需要测试连接')
        if (target === '') throw new Error('server_url 不能为空（ollama / OpenAI base URL）')
        const client = new AnswerClient(candidate)
        const result = await client.getAnswer([{
          username: 'connectivity-test',
          text: '你好',
          time: new Date().toISOString(),
          imagePaths: [],
          ownByMyself: false
        }])
        json(res, 200, { ok: true, reply: result.text.slice(0, 500), tokens: result.tokens })
        return
      }
      if (url.pathname === '/api/log' && req.method === 'GET') {
        const lines = int(url.searchParams.get('lines'), 200, 1, 2000)
        json(res, 200, { log: tailLog(path.join(manager.config.configDir, 'log.txt'), lines) })
        return
      }
      if (url.pathname === '/api/check' && req.method === 'GET') {
        const windows = await listWindows()
        json(res, 200, { session: sessionInfo(), backend: await detectWindowBackend(), windows })
        return
      }
      if (url.pathname.startsWith('/api/')) { json(res, 404, { error: 'not found' }); return }
      if (url.pathname === '/') { serveIndex(res, manager); return }
      serveStatic(res, url.pathname)
    } catch (error) {
      json(res, 400, { error: error instanceof Error ? error.message : String(error) })
    }
  })

  server.listen(port, host, () => {
    console.log(`QQPilotLinux-Next 设置界面：http://${host}:${port}`)
    console.log(`配置文件：${configPath}`)
  })
  const shutdown = (): void => {
    void manager.stop().finally(() => server.close(() => process.exit(0)))
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

main().catch((error) => {
  console.error(`设置界面启动失败：${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  process.exit(1)
})
