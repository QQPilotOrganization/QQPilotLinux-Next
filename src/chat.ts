/**
 * 聊天记录解析：与 QQPilotLinux 的 `conversationStyleExtract.py` 对齐。
 *
 * QQ 的“复制聊天内容”会给出：
 *   用户名: MM-dd HH:mm:ss
 *   正文
 *   <img src="file://..."> 
 * 这里按同样的头部分隔消息，并抽出图片本地路径。
 */

import path from 'node:path'

/**
 * 对齐 Rust `conversation.rs::parse_chat_log`。
 * 调试时设置 `--verbose`，bot 会打印原始剪贴板，便于核对 Win/Linux 的复制结构。
 */
export interface ChatContent {
  username: string
  imagePaths: string[]
  text: string
  time: string
  ownByMyself: boolean
}

// QQ Windows 的复制结果通常是 `MM-dd HH:mm:ss`；QQ Linux 3.2.36 会带完整年份
// `YYYY-MM-DD HH:mm:ss`，两种都要能解析。
const HEADER = /^(.+?):\s+((?:\d{4}-)?\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2})$/
const IMG_TAG = /<img\s+[^>]*?src\s*=\s*['"]([^'"]+)['"][^>]*>/gi

function normalizeFilePath(src: string): string {
  let filePath = src
  // 对齐 Rust process_path：file:// 只是可选前缀，不是 file:// 的路径也保留。
  if (/^file:\/\//i.test(filePath)) filePath = filePath.slice(7)
  // Windows 风格 file:///D:/... -> D:/...
  if (/^\/[A-Za-z]:/.test(filePath)) filePath = filePath.slice(1)
  try {
    filePath = decodeURIComponent(filePath)
  } catch {
    // 保留原样
  }
  // Rust 在 Linux 上把 / 和 \ 都统一成 MAIN_SEPARATOR。
  return filePath.replace(/[\\/]/g, path.sep)
}

/** 对齐 Rust conversation.rs 的 split_lines：单独 \r 也算换行。 */
function splitLines(text: string): string[] {
  const lines: string[] = []
  let start = 0
  let index = 0
  while (index < text.length) {
    const char = text[index]
    if (char === '\r') {
      lines.push(text.slice(start, index))
      index += text[index + 1] === '\n' ? 2 : 1
      start = index
    } else if (char === '\n') {
      lines.push(text.slice(start, index))
      index += 1
      start = index
    } else {
      index += 1
    }
  }
  lines.push(text.slice(start))
  return lines
}

export function extractImagePaths(text: string): { imagePaths: string[]; cleanText: string } {
  const imagePaths: string[] = []
  for (const match of text.matchAll(IMG_TAG)) {
    const normalized = normalizeFilePath(match[1] ?? '')
    if (normalized !== null) imagePaths.push(normalized)
  }
  const cleanText = text.replace(IMG_TAG, '').trim()
  return { imagePaths, cleanText }
}

export function parseChatLog(chat: string, selfName: string): ChatContent[] {
  const lines = splitLines(chat)
  const messages: ChatContent[] = []
  let index = 0
  while (index < lines.length) {
    const line = (lines[index] ?? '').trimEnd()
    if (line.trim() === '') {
      index += 1
      continue
    }
    const header = HEADER.exec(line)
    if (header === null) {
      index += 1
      continue
    }
    const username = header[1]!
    const time = header[2]!
    index += 1
    const contentLines: string[] = []
    while (index < lines.length) {
      const next = (lines[index] ?? '').trimEnd()
      if (next.trim() === '') {
        index += 1
        continue
      }
      if (HEADER.test(next)) break
      contentLines.push(lines[index] ?? '')
      index += 1
    }
    const { imagePaths, cleanText } = extractImagePaths(contentLines.join('\n'))
    messages.push({
      username,
      imagePaths,
      text: cleanText,
      time,
      ownByMyself: username.trim() === selfName.trim()
    })
  }
  return messages
}

/** 与 Python 版 ChatContent.__str__ 对齐：给模型看的消息正文。 */
export function chatContentToText(chat: ChatContent): string {
  return `[time]\n${chat.time} \n\n [username] \n ${chat.username} \n\n [content] \n ${chat.text}\n`
}

/** 只取最后一条非自己发的文本，给调试/内置回复用。 */
export function lastOtherMessage(messages: ChatContent[]): ChatContent | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!
    if (!message.ownByMyself && message.text.trim() !== '') return message
  }
  return null
}
