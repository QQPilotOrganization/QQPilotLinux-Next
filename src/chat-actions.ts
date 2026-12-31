/**
 * 会操作 QQ 界面的共用动作（HTTP/LLM 模式与 WebSocket 模式共用）。
 *
 * 对应 Windows 版 `qqpilot5/src/chat_actions.rs`：
 *   找未读 → 打开会话 → 读取消息 → 退出会话 → 在当前会话发送。
 *
 * 无障碍树（Linux AT-SPI）可用时优先走树里的动作；不可用时由调用方走原有的
 * 截图/模板匹配路径。所有界面动作都应在同一执行序列里依次调用。
 */

import type { BotConfig } from './config.js'
import type { Logger } from './logger.js'
import type { ChatContent } from './chat.js'
import { clickAt } from './input.js'
import { findTemplate } from './template-match.js'
import {
  buildFastChatContents,
  chatMessages,
  currentChat,
  invokeUnreadChat,
  learnUsernamesFromCopy,
  selfName,
  unreadChatPoint
} from './accessibility.js'
import {
  captureQQ,
  clickScreenshotPoint,
  disposeSnapshot,
  readConversation,
  sendFiles,
  sendImageFile,
  sendReply,
  type QQSnapshot
} from './qq-ui.js'
import type { Rect } from './layout.js'

export interface ChatActionContext {
  config: BotConfig
  logger: Logger
  /** 等待（bot 可传入带停止检查的 pause；WebSocket 模式用普通 sleep）。 */
  wait: (ms: number) => Promise<void>
  /** 无障碍树是否可用（由调用方探测）。 */
  accessibilityUsable: boolean
}

export interface ReadResult {
  text: string
  messages: ChatContent[]
}

/** 当前是否走 AT-SPI 无障碍树路径。 */
export function usesAccessibility(context: ChatActionContext): boolean {
  return context.accessibilityUsable && context.config.accessibilityTree
}

/** 用无障碍树找第一条未读会话的点击点（X 物理坐标）；没有未读返回 null。 */
export async function findUnreadPoint(context: ChatActionContext): Promise<{ x: number; y: number } | null> {
  return unreadChatPoint(context.config.atDetect)
}

/**
 * 打开一条未读会话：无障碍模式优先直接触发元素，失败再按红点随机偏移点击。
 * `point` 必须是 X 物理坐标（无障碍树坐标或由截图换算后的坐标）。
 */
export async function openUnreadChat(context: ChatActionContext, point: { x: number; y: number }): Promise<void> {
  if (usesAccessibility(context) && context.config.accessibilityDirectAction) {
    try {
      if (await invokeUnreadChat(context.config.atDetect)) return
    } catch (error) {
      context.logger.debug(`无障碍树直接触发未读会话失败，回退鼠标点击：${error instanceof Error ? error.message : String(error)}`)
    }
  }
  await clickAt(point.x, point.y, 1, 1, 'redDot')
}

/**
 * 读取当前已经打开的会话。
 *
 * 快速模式直接用无障碍树的文本消息；否则沿用拖选 + 复制，并在无障碍模式下
 * 使用树里的复制按钮（`forward-ops`）。开启“尽力提供聊天内的用户名”时，
 * 读取前后各取一次树的文本消息快照，按“文字完全相等”维护用户名对应表。
 */
export async function readOpenChat(
  context: ChatActionContext,
  ownName: string,
  attempts = 2
): Promise<ReadResult> {
  const treeMode = usesAccessibility(context)
  if (treeMode && context.config.accessibilityFastMode) {
    const treeMessages = await chatMessages()
    const messages = buildFastChatContents(treeMessages, ownName)
    if (messages.length === 0) throw new Error('无障碍树快速模式没有读取到文本消息')
    return { text: '', messages }
  }

  const learn = treeMode && context.config.accessibilityBestEffortUsernames
  let last: ReadResult = { text: '', messages: [] }
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const before = learn
      ? await chatMessages().catch((error: unknown) => {
          context.logger.debug(`无障碍树读取框选前的消息列表失败：${error instanceof Error ? error.message : String(error)}`)
          return null
        })
      : null
    const snapshot = await captureQQ()
    try {
      const read = await readConversation(snapshot, ownName, {
        scroll: context.config.scroll,
        tabTimes: context.config.tabTimes,
        accessibilityCopy: treeMode
          ? { directAction: context.config.accessibilityDirectAction }
          : undefined
      })
      last = read
      if (learn) {
        const after = await chatMessages().catch((error: unknown) => {
          context.logger.debug(`无障碍树读取框选后的消息列表失败：${error instanceof Error ? error.message : String(error)}`)
          return null
        })
        if (before !== null && after !== null) {
          const matched = learnUsernamesFromCopy(read.messages, before, after)
          context.logger.debug(`无障碍用户名对应表：本次匹配 ${matched} 条消息`)
        } else {
          context.logger.debug('无障碍用户名对应表：框选前或框选后的消息列表读取失败，跳过本次学习')
        }
      }
      if (read.messages.length > 0) return read
    } finally {
      await disposeSnapshot(snapshot)
    }
    if (attempt < attempts - 1) await context.wait(1200)
  }
  return last
}

/** 读取当前聊天名称（读不到返回空字符串）。 */
export async function currentChatName(context: ChatActionContext): Promise<string> {
  if (!usesAccessibility(context)) return ''
  try {
    const chat = await currentChat()
    return chat?.name.trim() ?? ''
  } catch (error) {
    context.logger.debug(`无障碍树读取当前聊天名称失败：${error instanceof Error ? error.message : String(error)}`)
    return ''
  }
}

/** 读取当前聊天名称（开启“将聊天名称加入提示词”时才返回）。 */
export async function currentChatNameForPrompt(context: ChatActionContext): Promise<string | null> {
  if (!usesAccessibility(context)) return null
  if (!context.config.accessibilityAddChatName) return null
  const name = await currentChatName(context)
  if (name === '') {
    context.logger.debug('无障碍树没有读到当前聊天名称，跳过加入提示词')
    return null
  }
  return name
}

/** 无障碍树里的自身昵称；读不到时返回 null。 */
export async function accessibilitySelfName(context: ChatActionContext): Promise<string | null> {
  if (!usesAccessibility(context)) return null
  try {
    const name = (await selfName()).trim()
    return name === '' ? null : name
  } catch (error) {
    context.logger.warn(`无障碍树读取自身昵称失败，暂时使用 config.ini 的 name：${error instanceof Error ? error.message : String(error)}`)
    return null
  }
}

/** 会话是否仍打开：上传图片 / 复制按钮 / 录音模板任一可见。 */
export function isConversationOpen(snapshot: QQSnapshot, config: BotConfig): boolean {
  const areas: Array<{ name: string; rect: Rect }> = [
    { name: 'uploadImage.png', rect: snapshot.layout.uploadImagePossible },
    { name: 'copy.png', rect: snapshot.layout.copyButtonPossible }
  ]
  if (config.remoteAudios) areas.push({ name: 'recording.png', rect: snapshot.layout.recordingAudioPossible })
  for (const area of areas) {
    const region = {
      x: area.rect.x - snapshot.rect.x,
      y: area.rect.y - snapshot.rect.y,
      width: area.rect.width,
      height: area.rect.height
    }
    if (findTemplate(snapshot.windowImage, area.name, { region }) !== null) return true
  }
  return false
}

/** 对应原 `Program.GoBack`：反复点击第一个聊天项，直到会话关闭。 */
export async function leaveConversation(context: ChatActionContext): Promise<void> {
  try {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await context.wait(200)
      const snapshot = await captureQQ()
      try {
        await clickScreenshotPoint(snapshot, snapshot.layout.firstChat)
      } finally {
        await disposeSnapshot(snapshot)
      }
      // Windows go_back 每次点击后等待 3 秒再检测。
      await context.wait(3000)
      if (attempt >= 3) break
      const check = await captureQQ()
      try {
        const stillOpen = isConversationOpen(check, context.config)
        context.logger.debug(`go_back 第 ${attempt + 1} 次：会话${stillOpen ? '仍打开' : '已关闭'}`)
        if (!stillOpen) return
      } finally {
        await disposeSnapshot(check)
      }
    }
    if (context.config.sleep > 0) await context.wait(context.config.sleep * 1000)
  } catch (error) {
    context.logger.warn(`退出当前会话失败：${error instanceof Error ? error.message : String(error)}`)
  }
}

/** 在当前已经打开的会话里发送一条消息（文本 + 附件本地路径）。 */
export async function sendCurrentChat(
  context: ChatActionContext,
  content: string,
  images: string[],
  audios: string[],
  files: string[]
): Promise<void> {
  const hasContent = content.trim() !== ''
  if (!hasContent && images.length === 0 && audios.length === 0 && files.length === 0) {
    throw new Error('消息内容为空')
  }
  if (hasContent) {
    const snapshot = await captureQQ()
    try {
      await sendReply(snapshot, content, {
        simulateOutputSpeed: context.config.simulateOutputSpeed,
        maxOutput: context.config.maxOutput,
        accessibilitySend: usesAccessibility(context)
          ? { directAction: context.config.accessibilityDirectAction }
          : undefined
      })
    } finally {
      await disposeSnapshot(snapshot)
    }
  }
  for (const image of images) await sendImageFile(image)
  const rest = [...audios, ...files]
  if (rest.length > 0) await sendFiles(rest)
  await context.wait(1000)
}
