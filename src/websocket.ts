/**
 * WebSocket 服务器模式（对齐 Windows `qqpilot5/src/websocket.rs`）。
 *
 * `server_url = websocket` 时启用：启动一个只监听本机的 WebSocket 服务器；设置了
 * `api_key` 且传入 `--remote` 时才绑定 0.0.0.0。设置 `api_key` 后每个请求都要带
 * `authorization` 字段，未鉴权的连接不会收到 NewMessage 推送。协议见 README/docs。
 *
 * 架构与上游一致：
 *   · 监听/连接事件只负责握手、解析 JSON、校验 operation，把需要操作 QQ 的
 *     请求放进队列；
 *   · 主循环串行处理请求；没有请求时每 2 秒扫描一次未读，打开会话、读取消息、
 *     退出会话，然后广播 NewMessage；
 *   · 一轮推送期间到达的请求会留在队列里，等退出会话后才处理。
 *
 * 与上游的差别：上游的 WebSocket 模式要求其无障碍树；Linux 上用 AT-SPI 实现
 * 无障碍树（accessibility.ts），因此 GetChatNames / GetMessages / SendMessage
 * 和 NewMessage 推送都能走无障碍树读取/触发；AT-SPI 不可用时请求会返回
 * `{ ok: false, why: ... }`。
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { WebSocketServer, WebSocket } from 'ws'
import type { BotConfig } from './config.js'
import { Logger } from './logger.js'
import type { BotPhase, BotStatus } from './bot.js'
import type { ChatContent } from './chat.js'
import { sleep } from './util.js'
import { setClickOffset, setSmoothMouse } from './input.js'
import { focusQQ } from './qq-ui.js'
import { moveQQToTopLeft } from './qq.js'
import { accessibilityTreeAvailable, chats, openChatByTitle } from './accessibility.js'
import {
  accessibilitySelfName,
  currentChatName,
  findUnreadPoint,
  leaveConversation,
  openUnreadChat,
  readOpenChat,
  sendCurrentChat,
  type ChatActionContext
} from './chat-actions.js'

export interface WebSocketRunnerOptions {
  /** `--remote`：绑定 0.0.0.0（必须设置 api_key；否则只监听本机）。 */
  remote?: boolean
  logger?: Logger
  /** 测试用：关闭空闲未读扫描（默认开启）。 */
  idleScan?: boolean
  /** 测试用：跳过聚焦/摆放 QQ 等界面准备（默认执行）。 */
  prepareUi?: boolean
}

interface WsRequest {
  payload: Record<string, unknown>
  reply: (text: string) => void
}

interface WsClientState {
  authorized: boolean
}

export function errorValue(why: unknown): string {
  const message = why instanceof Error ? why.message : String(why)
  return JSON.stringify({ ok: false, why: message })
}

/** 校验请求的 authorization 字段；未设置 api_key 时不鉴权。 */
export function isAuthorized(payload: unknown, apiKey: string): boolean {
  if (apiKey === '') return true
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return false
  return (payload as Record<string, unknown>).authorization === apiKey
}

/** 解析 data URL（`data:mime;base64,...`）或裸 base64。 */
export function decodeWsData(data: string): { bytes: Buffer; mime: string | null } {
  let body = data
  let mime: string | null = null
  if (data.startsWith('data:')) {
    const rest = data.slice('data:'.length)
    const comma = rest.indexOf(',')
    if (comma === -1) throw new Error('无效的 data URL')
    const meta = rest.slice(0, comma)
    body = rest.slice(comma + 1)
    const declared = meta.split(';')[0]?.trim() ?? ''
    mime = declared === '' ? null : declared
  }
  const cleaned = body.replace(/\s+/g, '')
  if (cleaned.length % 4 === 1 || !/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned)) {
    throw new Error('base64 解码失败')
  }
  return { bytes: Buffer.from(cleaned, 'base64'), mime }
}

/** 按文件头/ MIME 推测附件扩展名（对齐上游 extension_for）。 */
export function extensionFor(kind: string, mime: string | null, bytes: Buffer): string {
  if (kind === 'image') {
    if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png'
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg'
    if (bytes.length >= 4 && bytes.subarray(0, 4).toString('ascii') === 'GIF8') return 'gif'
    if (bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF'
      && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp'
  }
  const fromMime: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/mpeg': 'mp3',
    'audio/ogg': 'ogg',
    'audio/webm': 'webm',
    'text/plain': 'txt',
    'application/json': 'json',
    'application/pdf': 'pdf',
    'application/zip': 'zip',
    'text/csv': 'csv'
  }
  if (mime !== null && fromMime[mime] !== undefined && (kind !== 'image' || mime.startsWith('image/'))) {
    return fromMime[mime]!
  }
  if (kind === 'image') return 'png'
  if (kind === 'audio') return 'wav'
  return 'bin'
}

function imagesAsBase64(paths: string[]): string[] {
  const result: string[] = []
  for (const file of paths) {
    try {
      result.push(fs.readFileSync(file).toString('base64'))
    } catch {
      // 文件不存在就跳过
    }
  }
  return result
}

/** 主动推送的 NewMessage 里的一条消息。 */
export function messageToNewMessageValue(message: ChatContent): Record<string, unknown> {
  return {
    time: message.time,
    name: message.username,
    realName: message.username,
    content: message.text,
    ownByMySelf: message.ownByMyself,
    image: imagesAsBase64(message.imagePaths)
  }
}

/** GetMessages 返回里的一条消息（多出空的 audios/files 字段）。 */
export function messageToGetMessageValue(message: ChatContent): Record<string, unknown> {
  return { ...messageToNewMessageValue(message), audios: [], files: [] }
}

/** 主动推送的 NewMessage 整包（带 authorization，供已鉴权客户端校验来源）。 */
export function newMessagePushValue(
  chatName: string,
  messages: ChatContent[],
  apiKey: string
): Record<string, unknown> {
  return {
    operation: 'NewMessage',
    authorization: apiKey,
    chatName,
    messages: messages.map(messageToNewMessageValue)
  }
}

function stringArray(object: Record<string, unknown>, key: string): string[] {
  const value = object[key]
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string')
}

/** 保存 WebSocket 传来的 base64/data URL 到临时文件。 */
function saveWsFile(data: string, kind: string, index: number): string {
  const { bytes, mime } = decodeWsData(data)
  const extension = extensionFor(kind, mime, bytes)
  const dir = path.resolve(os.tmpdir(), 'qqpilot-ws')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(
    dir,
    `ws_${kind}_${process.pid}_${Date.now()}_${Math.random().toString(16).slice(2)}_${index}.${extension}`
  )
  fs.writeFileSync(file, bytes)
  return file
}

export class WebSocketRunner {
  private readonly config: BotConfig
  private readonly logger: Logger
  private readonly remote: boolean
  private readonly idleScan: boolean
  private readonly prepareUi: boolean
  private stopped = false
  private wss: WebSocketServer | null = null
  private readonly clients = new Map<WebSocket, WsClientState>()
  private readonly requests: WsRequest[] = []
  private ownName: string
  private readonly context: ChatActionContext
  private readonly status: BotStatus
  private startedAt = new Date().toISOString()

  constructor(config: BotConfig, options: WebSocketRunnerOptions = {}) {
    this.config = config
    this.logger = options.logger ?? new Logger(path.join(config.configDir, 'log.txt'))
    this.remote = options.remote === true
    this.idleScan = options.idleScan !== false
    this.prepareUi = options.prepareUi !== false
    this.ownName = config.name
    this.context = {
      config,
      logger: this.logger,
      wait: (ms) => sleep(ms),
      accessibilityUsable: true
    }
    this.status = {
      running: false,
      phase: 'stopped',
      cycles: 0,
      replies: 0,
      tokens: 0,
      lastError: null,
      lastReply: null,
      startedAt: this.startedAt,
      qqWindow: null
    }
  }

  getStatus(): BotStatus {
    return { ...this.status }
  }

  private setPhase(phase: BotPhase): void {
    this.status.phase = phase
  }

  /** 与普通模式一致：应用输入配置、聚焦 QQ，并按配置摆放窗口。 */
  private async prepare(): Promise<void> {
    setSmoothMouse(this.config.mouseSmoothMove)
    setClickOffset({
      enabled: this.config.randomOffset,
      max: this.config.randomOffsetMax,
      redDot: this.config.redDotOffset
    })
    try {
      await focusQQ()
    } catch (error) {
      this.logger.warn(`聚焦 QQ 失败，继续：${error instanceof Error ? error.message : String(error)}`)
    }
    if (this.config.autoPosition) {
      try {
        const result = await moveQQToTopLeft(this.config.width, this.config.height)
        this.logger.info(`QQ 已摆到左上角（${result.method}）：${this.config.width}×${this.config.height}`)
      } catch (error) {
        this.logger.warn(`自动摆放窗口失败，继续用当前位置：${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  stop(): void {
    this.stopped = true
    for (const client of this.clients.keys()) {
      try { client.close() } catch { /* ignore */ }
    }
    try { this.wss?.close() } catch { /* ignore */ }
  }

  private acceptClient(ws: WebSocket): void {
    const requiresAuth = this.config.apiKey !== ''
    const state: WsClientState = { authorized: !requiresAuth }
    this.clients.set(ws, state)
    this.logger.info('WebSocket 客户端已连接')
    ws.on('message', (data) => {
      const wasAuthorized = state.authorized
      let payload: unknown
      try {
        payload = JSON.parse(data.toString())
      } catch (error) {
        const why = requiresAuth && !wasAuthorized
          ? '未验证'
          : `无效的 JSON: ${error instanceof Error ? error.message : String(error)}`
        ws.send(errorValue(why))
        return
      }
      if (!isAuthorized(payload, this.config.apiKey)) {
        ws.send(errorValue('未验证'))
        return
      }
      state.authorized = true
      if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
        ws.send(errorValue('请求体不是 JSON 对象'))
        return
      }
      const record = payload as Record<string, unknown>
      const operation = typeof record.operation === 'string' ? record.operation : ''
      if (operation !== 'GetChatNames' && operation !== 'SendMessage' && operation !== 'GetMessages') {
        ws.send(errorValue(`未知操作: ${operation}`))
        return
      }
      this.requests.push({
        payload: record,
        reply: (text) => {
          if (ws.readyState === WebSocket.OPEN) ws.send(text)
        }
      })
    })
    ws.on('close', () => {
      this.clients.delete(ws)
      this.logger.info('WebSocket 客户端已断开')
    })
    ws.on('error', (error) => {
      this.logger.debug(`WebSocket 连接错误：${error.message}`)
    })
  }

  private broadcast(text: string): void {
    for (const [client, state] of this.clients) {
      if (state.authorized && client.readyState === WebSocket.OPEN) client.send(text)
    }
  }

  /** 空闲扫描：发现未读 → 打开 → 读取 → 退出 → 广播 NewMessage。 */
  private async scanUnread(): Promise<void> {
    let point: { x: number; y: number } | null = null
    try {
      point = await findUnreadPoint(this.context)
    } catch (error) {
      this.logger.debug(`无障碍树读取未读消息失败：${error instanceof Error ? error.message : String(error)}`)
      return
    }
    if (point === null) return
    await sleep(500)
    // 防抖等待期间有请求到达：先让主循环处理请求，不开启这一轮（与上游一致）。
    if (this.requests.length > 0) return
    try {
      point = await findUnreadPoint(this.context)
    } catch {
      return
    }
    if (point === null) return

    this.status.cycles += 1
    this.setPhase('detected')
    const self = await accessibilitySelfName(this.context)
    if (self !== null) this.ownName = self
    this.logger.info(`发现未读会话：(${point.x},${point.y})`)
    await openUnreadChat(this.context, point)
    await sleep(1000)

    const chatName = await currentChatName(this.context)
    this.setPhase('reading')
    let messages: ChatContent[] | null = null
    let errorMessage: string | null = null
    try {
      const read = await readOpenChat(this.context, this.ownName, 1)
      messages = read.messages
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error)
    }
    // 这一轮到此结束：无论读取成功与否都退出会话，之后才处理新请求。
    await leaveConversation(this.context)

    if (errorMessage !== null) {
      this.logger.warn(errorMessage)
      this.setPhase('idle')
      return
    }
    if (messages !== null && messages.length > 0) {
      this.broadcast(JSON.stringify(newMessagePushValue(chatName, messages, this.config.apiKey)))
      this.logger.info(`WebSocket 推送 ${chatName}: ${messages.length}`)
    } else {
      this.logger.warn('没有提取到消息')
    }
    this.setPhase('idle')
  }

  private async handleGetMessages(payload: Record<string, unknown>): Promise<string> {
    const identifier = payload.identifier
    if (typeof identifier !== 'string') return errorValue('缺少 identifier')
    let opened = false
    try {
      opened = await openChatByTitle(identifier, this.config.accessibilityDirectAction)
    } catch (error) {
      return errorValue(error)
    }
    if (!opened) return errorValue('不存在的群聊')
    const self = await accessibilitySelfName(this.context)
    if (self !== null) this.ownName = self

    let messages: ChatContent[] = []
    let errorMessage: string | null = null
    try {
      const read = await readOpenChat(this.context, this.ownName, 1)
      messages = read.messages
      if (messages.length === 0) errorMessage = '未提取到消息'
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error)
    }
    await leaveConversation(this.context)
    if (errorMessage !== null) return errorValue(errorMessage)
    return JSON.stringify({ ok: true, messages: messages.map(messageToGetMessageValue) })
  }

  private async handleSendMessage(payload: Record<string, unknown>): Promise<string> {
    const identifier = payload.identifier
    if (typeof identifier !== 'string') return errorValue('缺少 identifier')
    const rawMessages = payload.messages
    if (!Array.isArray(rawMessages)) return errorValue('缺少 messages')
    if (rawMessages.length === 0) return errorValue('messages 为空')
    let opened = false
    try {
      opened = await openChatByTitle(identifier, this.config.accessibilityDirectAction)
    } catch (error) {
      return errorValue(error)
    }
    if (!opened) return errorValue('不存在的群聊')
    const self = await accessibilitySelfName(this.context)
    if (self !== null) this.ownName = self

    let errorMessage: string | null = null
    for (let index = 0; index < rawMessages.length; index += 1) {
      const raw = rawMessages[index]
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
        errorMessage = '消息格式错误'
        break
      }
      const message = raw as Record<string, unknown>
      const content = typeof message.content === 'string' ? message.content : ''
      const imageList = stringArray(message, 'image')
      const images = imageList.length > 0 ? imageList : stringArray(message, 'images')
      const audios = stringArray(message, 'audios')
      const files = stringArray(message, 'files')
      const imagePaths: string[] = []
      const audioPaths: string[] = []
      const filePaths: string[] = []
      const cleanup: string[] = []
      try {
        for (let i = 0; i < images.length; i += 1) {
          const file = saveWsFile(images[i]!, 'image', index * 1000 + i)
          cleanup.push(file)
          imagePaths.push(file)
        }
        for (let i = 0; i < audios.length; i += 1) {
          const file = saveWsFile(audios[i]!, 'audio', index * 1000 + i)
          cleanup.push(file)
          audioPaths.push(file)
        }
        for (let i = 0; i < files.length; i += 1) {
          const file = saveWsFile(files[i]!, 'file', index * 1000 + i)
          cleanup.push(file)
          filePaths.push(file)
        }
        this.status.replies += 1
        this.setPhase('sending')
        await sendCurrentChat(this.context, content, imagePaths, audioPaths, filePaths)
      } catch (error) {
        errorMessage = error instanceof Error ? error.message : String(error)
      } finally {
        for (const file of cleanup) {
          try { fs.rmSync(file, { force: true }) } catch { /* ignore */ }
        }
      }
      if (errorMessage !== null) break
      await sleep(300)
    }
    await leaveConversation(this.context)
    this.setPhase('idle')
    if (errorMessage !== null) return errorValue(errorMessage)
    return JSON.stringify({ ok: true })
  }

  private async handleRequest(payload: Record<string, unknown>): Promise<string> {
    const operation = typeof payload.operation === 'string' ? payload.operation : ''
    if (operation === 'GetChatNames') {
      try {
        const list = await chats()
        return JSON.stringify({ chatNames: list.map((chat) => chat.name) })
      } catch (error) {
        return errorValue(error)
      }
    }
    if (operation === 'GetMessages') return this.handleGetMessages(payload)
    if (operation === 'SendMessage') return this.handleSendMessage(payload)
    return errorValue(`未知操作: ${operation}`)
  }

  async run(): Promise<void> {
    if (this.config.serverUrl.trim().toLowerCase() !== 'websocket') {
      throw new Error('WebSocketRunner 只能在 server_url = websocket 时运行')
    }
    if (!this.config.accessibilityTree) {
      throw new Error('启用 WebSocket 模式需要同时启用无障碍树')
    }
    // 与上游一致：只有设置了 api_key 时 --remote 才会真正绑定 0.0.0.0。
    const useRemote = this.remote && this.config.apiKey !== ''
    if (this.remote && this.config.apiKey === '') {
      this.logger.warn('未设置 api_key，--remote 已忽略；WebSocket 服务器只监听 127.0.0.1')
    }
    const host = useRemote ? '0.0.0.0' : '127.0.0.1'
    const port = this.config.websocketPort
    if (useRemote) {
      this.logger.warn('你正在将 WebSocket 服务器绑定到 0.0.0.0，这是非常危险的。请确保 api_key 足够强，避免被他人猜中或泄露。')
    }
    const wss = new WebSocketServer({ host, port })
    this.wss = wss
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => {
        wss.off('listening', onListening)
        reject(new Error(`绑定 ${host}:${port} 失败：${error.message}`))
      }
      const onListening = (): void => {
        wss.off('error', onError)
        resolve()
      }
      wss.once('error', onError)
      wss.once('listening', onListening)
    })
    wss.on('error', (error) => this.logger.error(`WebSocket 错误：${error.message}`))
    wss.on('connection', (ws) => this.acceptClient(ws))
    this.logger.info(`WebSocket 服务器已启动：ws://${host}:${port}`)
    if (this.prepareUi) await this.prepare()

    this.stopped = false
    this.startedAt = new Date().toISOString()
    this.status.running = true
    this.status.startedAt = this.startedAt
    this.setPhase('starting')
    if (this.prepareUi && !(await accessibilityTreeAvailable())) {
      this.logger.warn('AT-SPI 无障碍树当前不可用；WebSocket 请求会返回 ok:false，直到 QQ 暴露无障碍树')
    }
    let lastIdleScan = Date.now() - 10_000
    try {
      while (!this.stopped) {
        if (this.requests.length > 0) {
          const request = this.requests.shift()!
          let reply: string
          try {
            reply = await this.handleRequest(request.payload)
          } catch (error) {
            reply = errorValue(error)
          }
          request.reply(reply)
          continue
        }
        if (this.idleScan && Date.now() - lastIdleScan >= 2000) {
          lastIdleScan = Date.now()
          await this.scanUnread()
          continue
        }
        await sleep(20)
      }
    } finally {
      this.status.running = false
      this.setPhase('stopped')
      for (const client of this.clients.keys()) {
        try { client.close() } catch { /* ignore */ }
      }
      try { wss.close() } catch { /* ignore */ }
      this.wss = null
    }
  }
}
