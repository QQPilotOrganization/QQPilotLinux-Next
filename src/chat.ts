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

export interface ChatContent {
  username: string
  imagePaths: string[]
  text: string
  time: string
  ownByMyself: boolean
}

const HEADER = /^(.+?):\s+(\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2})$/
const IMG_TAG = /<img\s+[^>]*?src\s*=\s*['"]([^'"]+)['"][^>]*>/gi

function normalizeFilePath(src: string): string | null {
  if (!src.startsWith('file://')) return null
  let filePath = src.slice('file://'.length)
  // Windows 风格 file:///D:/... -> D:/...
  if (/^\/[A-Za-z]:/.test(filePath)) filePath = filePath.slice(1)
  try {
    filePath = decodeURIComponent(filePath)
  } catch {
    // 保留原样
  }
  return path.normalize(filePath)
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
  const lines = chat.split(/\r?\n/)
  const messages: ChatContent[] = []
  let index = 0
  while (index < lines.length) {
    const line = (lines[index] ?? '').trimEnd()
    if (line === '') {
      index += 1
      continue
    }
    const header = HEADER.exec(line)
    if (header === null) {
      index += 1
      continue
    }
    const username = header[1]!.trim()
    const time = header[2]!
    index += 1
    const contentLines: string[] = []
    while (index < lines.length) {
      const next = (lines[index] ?? '').trimEnd()
      if (next === '') {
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
