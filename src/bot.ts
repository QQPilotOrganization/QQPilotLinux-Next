/**
 * QQPilotLinux 的主循环（TypeScript 版）。
 *
 * 流程：
 *   截图 QQ → 看会话列表红点 → 点开 → 框选复制聊天 → 解析
 *   → 调 LLM → 发文字/附件 → 更新基线 → 继续。
 *
 * 红点用“基线差分 + 红色 + 连通域”，静态红图标不会触发；
 * 窗口位置/缩放不需要写死 1285×720，QQLayout 会按当前截图矩形等比映射。
 */

import fs from 'node:fs'
import path from 'node:path'
import type { BotConfig } from './config.js'
import { AnswerClient, type AnswerResult } from './answer.js'
import { Logger } from './logger.js'
import type { Rect } from './layout.js'
import {
  captureQQ,
  clickRedComponent,
  disposeSnapshot,
  focusQQ,
  sendFiles,
  sendImageFile,
  sendReply,
  type QQSnapshot
} from './qq-ui.js'
import { findNewRedComponents, findRedComponents, type PngImage, type RedComponent } from './red-dot.js'
import { inRestSchedule } from './schedule.js'
import { moveQQToTopLeft } from './qq.js'
import { setClickOffset, setSmoothMouse } from './input.js'
import { sessionInfo } from './session.js'
import {
  accessibilitySelfName,
  currentChatNameForPrompt,
  findUnreadPoint,
  leaveConversation,
  openUnreadChat,
  readOpenChat,
  usesAccessibility,
  type ChatActionContext,
  type ReadResult
} from './chat-actions.js'
import { accessibilityTreeAvailable, formatPromptWithChatName } from './accessibility.js'
import { checkForUpdate } from './update.js'
import { sleep } from './util.js'

export type BotPhase = 'starting' | 'idle' | 'detected' | 'reading' | 'thinking' | 'sending' | 'resting' | 'stopped' | 'error'

export interface BotStatus {
  running: boolean
  phase: BotPhase
  cycles: number
  replies: number
  tokens: number
  lastError: string | null
  lastReply: string | null
  startedAt: string
  qqWindow: { x: number; y: number; width: number; height: number } | null
}

export interface BotOptions {
  dryRun?: boolean
  logger?: Logger
  onStatus?: (status: BotStatus) => void
  /** 单次运行（调试/定时任务）。 */
  once?: boolean
}


/** 红点应接近方形；过滤掉红色文字/长条图标。 */
function pickRedComponent(components: RedComponent[]): RedComponent | null {
  const dots = components.filter((item) => {
    const ratio = item.width / item.height
    return item.width >= 9 && item.height >= 9 && item.width <= 40 && item.height <= 40
      && item.area >= 40 && ratio >= 0.7 && ratio <= 1.4
  })
  const pool = dots.length > 0 ? dots : components
  return pool.sort((a, b) => a.y - b.y || b.area - a.area)[0] ?? null
}

export class QQBot {
  private readonly answer: AnswerClient
  private readonly logger: Logger
  private readonly config: BotConfig
  private readonly options: BotOptions
  private baseline: PngImage | null = null
  private baselineRect: Rect | null = null
  /** 无障碍树（AT-SPI）当前是否可用；不可用时退回截图/模板路径。 */
  private accessibilityUsable = false
  /** 自身昵称：优先取无障碍树，读不到时用 config.ini 的 name。 */
  private ownName: string
  private readonly recentReplies: string[] = []
  private stopped = false
  private status: BotStatus

  constructor(config: BotConfig, options: BotOptions = {}) {
    this.config = config
    this.ownName = config.name
    this.options = options
    this.answer = new AnswerClient(config)
    this.logger = options.logger ?? new Logger(path.join(config.configDir, 'log.txt'))
    this.status = {
      running: false,
      phase: 'stopped',
      cycles: 0,
      replies: 0,
      tokens: this.readTokens(),
      lastError: null,
      lastReply: null,
      startedAt: new Date().toISOString(),
      qqWindow: null
    }
  }

  private get actionContext(): ChatActionContext {
    return {
      config: this.config,
      logger: this.logger,
      wait: (ms) => this.pause(ms),
      accessibilityUsable: this.accessibilityUsable
    }
  }

  getStatus(): BotStatus {
    return { ...this.status }
  }

  stop(): void {
    this.stopped = true
    this.setPhase('stopped')
  }

  private setPhase(phase: BotPhase): void {
    this.status.phase = phase
    this.options.onStatus?.({ ...this.status })
  }

  private readTokens(): number {
    try {
      return Number(fs.readFileSync(path.join(this.config.configDir, 'tokencount.txt'), 'utf8')) || 0
    } catch {
      return 0
    }
  }

  private writeTokens(total: number): void {
    try {
      fs.writeFileSync(path.join(this.config.configDir, 'tokencount.txt'), String(total), 'utf8')
    } catch {
      // 不阻断
    }
  }

  private async pause(ms: number): Promise<void> {
    const end = Date.now() + ms
    while (!this.stopped && Date.now() < end) {
      await sleep(Math.min(200, end - Date.now()))
    }
  }

  /** 启动前：聚焦 QQ，必要时摆到左上角，建立红点基线。 */
  async prepare(): Promise<QQSnapshot> {
    this.setPhase('starting')
    const session = sessionInfo()
    if (session.sessionType === 'wayland' && !session.xwayland) {
      throw new Error('QQ 目前只支持 XWayland；当前 Wayland 会话没有 XWayland（DISPLAY 指向的 X socket 不存在）')
    }
    setSmoothMouse(this.config.mouseSmoothMove)
    setClickOffset({
      enabled: this.config.randomOffset,
      max: this.config.randomOffsetMax,
      redDot: this.config.redDotOffset
    })
    if (this.config.accessibilityTree) {
      this.accessibilityUsable = await accessibilityTreeAvailable()
      if (!this.accessibilityUsable) {
        this.logger.warn('无障碍树不可用（AT-SPI 读不到 QQ 会话列表），将退回截图/模板模式')
      }
    } else {
      this.accessibilityUsable = false
    }
    this.logger.setCollect(this.config.sendLog)
    await focusQQ()
    if (this.config.autoPosition) {
      try {
        const result = await moveQQToTopLeft(this.config.width, this.config.height)
        this.logger.info(`QQ 已摆到左上角（${result.method}）：${this.config.width}×${this.config.height}`)
      } catch (error) {
        this.logger.warn(`自动摆放窗口失败，继续用当前位置：${error instanceof Error ? error.message : String(error)}`)
      }
    }
    // 无障碍树模式下自身昵称从 QQ 顶栏资料卡读取；读不到时沿用 config.ini 的 name。
    this.ownName = this.config.name
    if (usesAccessibility(this.actionContext)) {
      const self = await accessibilitySelfName(this.actionContext)
      if (self !== null) this.ownName = self
    }
    const snapshot = await captureQQ()
    this.status.qqWindow = {
      x: snapshot.window.x,
      y: snapshot.window.y,
      width: snapshot.window.width,
      height: snapshot.window.height
    }
    this.updateBaseline(snapshot)
    this.logger.info(`QQ 窗口：${snapshot.window.width}×${snapshot.window.height} @ (${snapshot.window.x},${snapshot.window.y})，截图比例 ${snapshot.ratio}`)
    return snapshot
  }

  private redRegion(snapshot: QQSnapshot): Rect {
    return this.config.atDetect ? snapshot.layout.atPlace : snapshot.layout.chatList
  }

  private cropRegion(snapshot: QQSnapshot, rect: Rect): PngImage {
    const x = Math.max(0, Math.min(snapshot.fullImage.width - 1, Math.round(rect.x)))
    const y = Math.max(0, Math.min(snapshot.fullImage.height - 1, Math.round(rect.y)))
    const width = Math.max(1, Math.min(snapshot.fullImage.width - x, Math.round(rect.width)))
    const height = Math.max(1, Math.min(snapshot.fullImage.height - y, Math.round(rect.height)))
    const data = Buffer.alloc(width * height * 4)
    for (let row = 0; row < height; row += 1) {
      const from = ((y + row) * snapshot.fullImage.width + x) * 4
      snapshot.fullImage.data.copy(data, row * width * 4, from, from + width * 4)
    }
    return { width, height, data }
  }

  private updateBaseline(snapshot: QQSnapshot): void {
    const rect = this.redRegion(snapshot)
    this.baseline = this.cropRegion(snapshot, rect)
    this.baselineRect = rect
  }
  private findRed(snapshot: QQSnapshot, initialScan: boolean): RedComponent | null {
    const rect = this.redRegion(snapshot)
    const current = this.cropRegion(snapshot, rect)
    const sizeChanged = this.baseline === null || this.baselineRect === null
      || this.baselineRect.width !== rect.width || this.baselineRect.height !== rect.height
    if (sizeChanged) {
      // 窗口移动/缩放/换显示器后，旧基线尺寸对不上；重置基线，避免把位移当红点。
      this.baseline = current
      this.baselineRect = rect
      return null
    }
    const components = initialScan
      ? findRedComponents(current, { minArea: 20 })
      : findNewRedComponents(this.baseline!, current, { minArea: 20 })
    return pickRedComponent(components)
  }

  private async maybeRandomImage(force = false): Promise<void> {
    if (!this.config.withImage) return
    if (force) {
      if (!this.config.uploadImageWhenAnswerIsNone || this.config.sendImagePossibility <= 0) return
    } else {
      if (this.config.sendImagePossibility <= 0) return
      if (Math.random() * 100 >= this.config.sendImagePossibility) return
    }
    let files: string[] = []
    try {
      files = fs.readdirSync(this.config.imagesDir).filter((file) => /\.(png|jpe?g|gif|webp)$/i.test(file))
    } catch {
      this.logger.warn(`Images 目录不存在：${this.config.imagesDir}`)
      return
    }
    if (files.length === 0) return
    const file = path.join(this.config.imagesDir, files[Math.floor(Math.random() * files.length)]!)
    this.logger.info(force ? `没有生成答案，必定发送图片：${file}` : `按概率发送图片：${file}`)
    await sendImageFile(file)
  }

  private async sendAnswer(result: AnswerResult): Promise<void> {
    let text = result.text.trim()
    // 先记下模型有没有给出文字；send_log 之后 text 可能变成日志，不能再用它判断。
    const answerIsEmpty = text === ''
    if (this.config.sendLog) {
      const logs = this.logger.popLogs()
      if (logs.length > 0) {
        if (text !== '') text += '\n\n'
        text += logs.join('\n')
      }
    }
    if (text !== '') {
      if (this.options.dryRun) {
        this.logger.info(`[dry-run] 将发送：${text}`)
      } else {
        const snapshot = await captureQQ()
        try {
          await sendReply(snapshot, text, {
            simulateOutputSpeed: this.config.simulateOutputSpeed,
            maxOutput: this.config.maxOutput,
            accessibilitySend: usesAccessibility(this.actionContext)
              ? { directAction: this.config.accessibilityDirectAction }
              : undefined
          })
        } finally {
          await disposeSnapshot(snapshot)
        }
        this.status.replies += 1
        this.status.lastReply = text
        this.recentReplies.push(text.trim())
        if (this.recentReplies.length > 20) this.recentReplies.shift()
        this.logger.info(`已发送：${text.slice(0, 120)}`)
        if (this.config.sleep > 0) await this.pause(this.config.sleep * 1000)
      }
    }
    if (result.attachments.images.length > 0) {
      for (const image of result.attachments.images) {
        this.logger.info(`发送图片附件：${image}`)
        if (!this.options.dryRun) await sendImageFile(image)
      }
    }
    const files = [...result.attachments.audios, ...result.attachments.files]
    if (files.length > 0) {
      this.logger.info(`发送文件附件：${files.join(', ')}`)
      if (!this.options.dryRun) await sendFiles(files)
    }
    const hasAttachments = result.attachments.images.length + result.attachments.audios.length + result.attachments.files.length > 0
    // 空答案且没有附件时由 upload_image_when_answer_is_none 控制；有答案时按概率发。
    await this.maybeRandomImage(answerIsEmpty && !hasAttachments)
  }

  /** 跑一轮；返回本轮是否真的处理了消息。 */
  /**
   * 找未读并打开会话。无障碍树可用时优先走 AT-SPI（发现→防抖复检→打开），
   * 否则沿用原来的截图基线差分 + 点击红点。
   */
  private async detectAndOpenUnread(initialScan: boolean): Promise<boolean> {
    if (usesAccessibility(this.actionContext)) {
      let point: { x: number; y: number } | null = null
      try {
        point = await findUnreadPoint(this.actionContext)
      } catch (error) {
        this.logger.warn(`无障碍树读取未读失败，退回截图模式：${error instanceof Error ? error.message : String(error)}`)
        this.accessibilityUsable = false
      }
      if (usesAccessibility(this.actionContext)) {
        if (point === null) return false
        this.setPhase('detected')
        this.logger.info(`发现未读会话：(${point.x},${point.y})`)
        await this.pause(500)
        let again: { x: number; y: number } | null = null
        try {
          again = await findUnreadPoint(this.actionContext)
        } catch (error) {
          this.logger.warn(`无障碍树复检失败，退回截图模式：${error instanceof Error ? error.message : String(error)}`)
          this.accessibilityUsable = false
        }
        if (usesAccessibility(this.actionContext)) {
          if (again === null) {
            this.logger.info('未读防抖：复检时未读已消失，跳过')
            return false
          }
          await openUnreadChat(this.actionContext, again)
          await this.pause(1200)
          return true
        }
      }
    }

    const snapshot = await captureQQ()
    try {
      this.status.qqWindow = {
        x: snapshot.window.x,
        y: snapshot.window.y,
        width: snapshot.window.width,
        height: snapshot.window.height
      }
      const component = this.findRed(snapshot, initialScan)
      if (component === null) {
        this.updateBaseline(snapshot)
        return false
      }
      this.setPhase('detected')
      this.logger.info(`发现红点：${component.width}×${component.height} area=${component.area}`)
      // Windows 版在点击前会再检查一次红点（防抖），避免列表动画/瞬时红点误触。
      await this.pause(500)
      try {
        const verify = await captureQQ()
        try {
          const verifyRegion = this.redRegion(verify)
          const verifyComponents = findRedComponents(this.cropRegion(verify, verifyRegion), { minArea: 20 })
          const centerX = component.x + component.width / 2
          const centerY = component.y + component.height / 2
          const stillThere = verifyComponents.some((item) =>
            Math.abs(item.x + item.width / 2 - centerX) < 12
            && Math.abs(item.y + item.height / 2 - centerY) < 12
          )
          if (!stillThere) {
            this.logger.info('红点防抖：复检时红点已消失，跳过')
            this.updateBaseline(verify)
            return false
          }
        } finally {
          await disposeSnapshot(verify)
        }
      } catch (error) {
        this.logger.warn(`红点防抖截图失败，继续：${error instanceof Error ? error.message : String(error)}`)
      }
      await clickRedComponent(snapshot, component, this.redRegion(snapshot))
      await this.pause(1200)
      return true
    } finally {
      await disposeSnapshot(snapshot)
    }
  }

  async runOnce(initialScan = this.config.scanExisting): Promise<boolean> {
    this.status.cycles += 1
    if (this.stopped) return false
    if (inRestSchedule(this.config.restSchedule)) {
      this.setPhase('resting')
      this.logger.info(`休息时间表命中（${this.config.restSchedule}），暂停 60s`)
      await this.pause(60_000)
      return false
    }
    try {
      const opened = await this.detectAndOpenUnread(initialScan)
      if (!opened) {
        this.setPhase('idle')
        return false
      }
      const treeMode = usesAccessibility(this.actionContext)

      // 无障碍模式：按上游在每轮读取前更新自身昵称。
      if (treeMode) {
        const self = await accessibilitySelfName(this.actionContext)
        if (self !== null) this.ownName = self
      }

      this.setPhase('reading')
      let read: ReadResult
      try {
        read = await readOpenChat(this.actionContext, this.ownName, 2)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        this.logger.warn(`读取聊天失败：${message}`)
        if (treeMode) await leaveConversation(this.actionContext)
        this.setPhase('idle')
        return false
      }
      // 对齐 Rust conversation.rs::parse_chat_log；原始剪贴板在 --verbose 下会打印。
      if (read.text !== '') {
        this.logger.debug(`剪贴板原文（${read.text.length} 字）：${JSON.stringify(read.text)}`)
      }
      const messages = read.messages
      // 私聊复制出来的两边都显示联系人名；用最近发过的文本把自己那侧标记回来，
      // 避免模型把自己的回复当成用户输入。
      for (const message of messages) {
        if (this.recentReplies.some((reply) => reply !== '' && message.text.includes(reply.slice(0, 80)))) {
          message.ownByMyself = true
        }
      }
      if (messages.length === 0) {
        this.logger.warn('复制到的聊天内容为空或无法解析，跳过')
        if (treeMode) {
          await leaveConversation(this.actionContext)
        } else {
          // 不要拿点开前的帧做基线（里面还有红点，会导致永远不再重试）；
          // 用点开后的状态重置，至少避免重复点同一个红点。
          const afterFail = await captureQQ()
          try {
            this.updateBaseline(afterFail)
          } finally {
            await disposeSnapshot(afterFail)
          }
        }
        this.setPhase('idle')
        return false
      }
      this.logger.info(`读取 ${messages.length} 条消息`)
      this.setPhase('thinking')
      // 无障碍模式且开启“将聊天名称加入提示词”时，在系统提示词结尾追加聊天名称。
      const chatName = await currentChatNameForPrompt(this.actionContext)
      const answerOptions = chatName === null
        ? undefined
        : { systemPrompt: formatPromptWithChatName(this.config.system, chatName) }
      const result = await this.answer.getAnswer(messages, answerOptions)
      if (result.tokens > 0) {
        this.status.tokens += result.tokens
        this.writeTokens(this.status.tokens)
      }
      if (result.reasoning !== null) this.logger.debug(`思考：${result.reasoning.slice(0, 200)}`)
      this.setPhase('sending')
      await this.sendAnswer(result)

      // 发送完成后回到聊天列表，避免下一轮把当前会话当成新会话。
      await leaveConversation(this.actionContext)

      if (!usesAccessibility(this.actionContext)) {
        // 发送后重新抓一帧做基线，避免把本轮红点/列表变化当新消息。
        const after = await captureQQ()
        try {
          this.updateBaseline(after)
        } finally {
          await disposeSnapshot(after)
        }
      }
      this.setPhase('idle')
      return true
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.status.lastError = message
      this.logger.error(`本轮失败：${message}`)
      this.setPhase('error')
      return false
    }
  }

  private async checkUpdate(): Promise<void> {
    try {
      const result = await checkForUpdate(this.config.updateCheckUrl)
      if (result === null) return
      if (result.newer) {
        this.logger.info(`发现新版本：${result.latest.version}（当前 ${result.current}）${result.latest.htmlUrl}`)
      } else {
        this.logger.debug(`已是最新版本：${result.current}`)
      }
    } catch (error) {
      this.logger.debug(`检查更新失败：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  async run(): Promise<void> {
    this.stopped = false
    this.status.running = true
    this.status.startedAt = new Date().toISOString()
    this.logger.info(`启动：模型 ${this.config.modelName}，服务 ${this.config.serverUrl}，名字 ${this.config.name}`)
    try {
      const initial = await this.prepare()
      await disposeSnapshot(initial)
      void this.checkUpdate()
      let first = true
      while (!this.stopped) {
        if (this.config.autoFocusing) {
          try { await focusQQ() } catch { /* 窗口暂时不可用，下一轮再试 */ }
        }
        const handled = await this.runOnce(first && this.config.scanExisting)
        first = false
        if (this.options.once) break
        if (!handled) await this.pause(this.config.intervalMs)
      }
    } finally {
      this.status.running = false
      this.setPhase('stopped')
      this.logger.info(`停止。轮次 ${this.status.cycles}，回复 ${this.status.replies}，tokens ${this.status.tokens}`)
    }
  }
}
