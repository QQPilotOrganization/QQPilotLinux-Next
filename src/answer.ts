/**
 * LLM 后端：OpenAI 兼容 Chat Completion + Ollama /api/chat。
 *
 * 对齐 QQPilotLinux `answer.py` 的请求构造：
 *   · system prompt 来自 config.ini 的 system；
 *   · 只有用户消息带图；从后往前取，最多 maximagecount 张；
 *   · OpenAI 用 content parts + data URL；Ollama 用平级 images 纯 base64；
 *   · extra.json 合并进请求体并覆盖同名键；
 *   · 读取 usage.total_tokens。
 *
 * 只支持 builtin / Ollama / OpenAI 兼容三种后端，不做“混合 API”或多后端回退；
 * 选哪个就只走哪个，配置错了直接报错。
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { BotConfig } from './config.js'
import { chatContentToText, type ChatContent } from './chat.js'
import { TinyLangJaccard, defaultDatasetPath } from './builtin.js'
import { extractContent } from './hallucination-guard.js'

export interface Attachments {
  images: string[]
  audios: string[]
  files: string[]
}

export interface AnswerResult {
  text: string
  tokens: number
  reasoning: string | null
  attachments: Attachments
  raw: unknown
}

export interface AnswerOptions {
  systemPrompt?: string
  /** 测试/调试用：返回原始响应而不抛错。 */
  signal?: AbortSignal
}

type JsonRecord = Record<string, unknown>

function isLocalUrl(url: string): boolean {
  return url.includes('localhost') || url.includes('127.0.0.1') || url.includes('::1')
}

function normalizeMessages(messages: ChatContent[], images: string[]): JsonRecord[] {
  const result: JsonRecord[] = []
  for (const chat of messages) {
    const selected = chat.imagePaths.filter((image) => images.includes(image))
    const imageDataUrls: string[] = []
    const imageB64: string[] = []
    for (const image of selected) {
      try {
        const data = fs.readFileSync(image)
        const mime = image.toLowerCase().endsWith('.png') ? 'image/png'
          : image.toLowerCase().endsWith('.webp') ? 'image/webp' : 'image/jpeg'
        imageB64.push(data.toString('base64'))
        imageDataUrls.push(`data:${mime};base64,${data.toString('base64')}`)
      } catch {
        // 图片不存在就跳过，不阻断整轮
      }
    }
    const hasText = chat.text.trim() !== ''
    const attachImages = !chat.ownByMyself && imageDataUrls.length > 0
    if (!hasText && !attachImages) continue
    const role = chat.ownByMyself ? 'assistant' : 'user'
    const text = hasText ? chatContentToText(chat) : ''
    result.push({ role, content: text, imageDataUrls, imageB64 })
  }
  return result
}

function collectImages(messages: ChatContent[], max: number): string[] {
  if (max <= 0) return []
  const images: string[] = []
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const chat = messages[index]!
    if (chat.ownByMyself) continue
    for (const image of chat.imagePaths) {
      if (fs.existsSync(image)) images.push(image)
      if (images.length >= max) return images
    }
  }
  return images
}

function contentToText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part
        if (part !== null && typeof part === 'object' && typeof (part as JsonRecord).text === 'string') {
          return (part as JsonRecord).text as string
        }
        return ''
      })
      .join('')
  }
  return ''
}

function attachmentUrl(value: unknown): string | null {
  if (typeof value === 'string') return value
  if (value !== null && typeof value === 'object') {
    const record = value as JsonRecord
    for (const key of ['url', 'path', 'image_url', 'audio_url', 'file_url']) {
      const nested = record[key]
      if (typeof nested === 'string') return nested
      if (nested !== null && typeof nested === 'object') {
        const url = (nested as JsonRecord).url
        if (typeof url === 'string') return url
      }
    }
  }
  return null
}

async function materialize(url: string, prefix: string, allowRemote: boolean): Promise<string | null> {
  if (url.startsWith('file://')) return url.slice('file://'.length)
  if (url.startsWith('/')) return url
  const dataMatch = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(url)
  if (dataMatch !== null) {
    const mime = dataMatch[1] ?? 'application/octet-stream'
    const ext = mime.includes('png') ? '.png' : mime.includes('jpeg') ? '.jpg' : mime.includes('wav') ? '.wav'
      : mime.includes('mpeg') ? '.mp3' : mime.includes('ogg') ? '.ogg' : '.bin'
    const file = path.join(os.tmpdir(), `qqpilot-${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}${ext}`)
    try {
      fs.writeFileSync(file, dataMatch[2] === ';base64' ? Buffer.from(dataMatch[3]!, 'base64') : Buffer.from(dataMatch[3]!, 'utf8'))
      return file
    } catch {
      return null
    }
  }
  if (url.startsWith('http://') || url.startsWith('https://')) {
    if (!allowRemote) return null
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) })
      if (!response.ok) return null
      const mime = response.headers.get('content-type') ?? ''
      const ext = mime.includes('png') ? '.png' : mime.includes('jpeg') ? '.jpg' : mime.includes('wav') ? '.wav'
        : mime.includes('mpeg') ? '.mp3' : mime.includes('ogg') ? '.ogg'
          : mime.includes('pdf') ? '.pdf' : mime.includes('text/plain') ? '.txt' : '.bin'
      const file = path.join(os.tmpdir(), `qqpilot-${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}${ext}`)
      fs.writeFileSync(file, Buffer.from(await response.arrayBuffer()))
      return file
    } catch {
      return null
    }
  }
  return fs.existsSync(url) ? url : null
}


async function collectAttachments(message: JsonRecord, config: BotConfig): Promise<Attachments> {
  const result: Attachments = { images: [], audios: [], files: [] }
  const allow: Record<'images' | 'audios' | 'files', boolean> = {
    images: config.remoteImages,
    audios: config.remoteAudios,
    files: config.remoteFiles
  }
  for (const [key, kind] of [['images', 'images'], ['audios', 'audios'], ['files', 'files']] as const) {
    const list = message[key]
    if (!Array.isArray(list)) continue
    for (const item of list) {
      const url = attachmentUrl(item)
      if (url === null) continue
      const local = await materialize(url, kind.slice(0, -1), allow[kind])
      if (local !== null) result[kind].push(local)
    }
  }
  return result
}

export class AnswerClient {
  private builtin: TinyLangJaccard | null = null

  constructor(private readonly config: BotConfig) {}

  private endpoint(): { url: string; ollama: boolean } {
    const server = this.config.serverUrl.trim().replace(/\/+$/, '')
    if (this.config.forceOllamaApi) {
      if (server === '') throw new Error('server_url 为空，无法强制使用 Ollama API')
      if (server.toLowerCase() === 'ollama') return { url: 'http://localhost:11434/api/chat', ollama: true }
      if (server.endsWith('/api/chat')) return { url: server, ollama: true }
      return { url: `${server}/api/chat`, ollama: true }
    }
    if (server.toLowerCase() === 'builtin') throw new Error('builtin 由本地 Jaccard 模型处理，不走 HTTP')
    if (server.toLowerCase() === 'ollama') return { url: 'http://localhost:11434/api/chat', ollama: true }
    if (server.endsWith('/chat/completions')) return { url: server, ollama: false }
    if (server.endsWith('/v1')) return { url: `${server}/chat/completions`, ollama: false }
    return { url: `${server}/chat/completions`, ollama: false }
  }

  /** builtin：从 Windows 数据集加载的 Jaccard 模型。 */
  private getBuiltin(): TinyLangJaccard {
    if (this.builtin !== null) return this.builtin
    const configured = this.config.datasetPath.trim()
    const candidates = configured === ''
      ? [defaultDatasetPath()]
      : path.isAbsolute(configured)
        ? [configured]
        : [path.resolve(this.config.configDir, configured), path.resolve(process.cwd(), configured), defaultDatasetPath()]
    const file = candidates.find((candidate) => fs.existsSync(candidate)) ?? candidates[0]!
    this.builtin = TinyLangJaccard.load(file)
    return this.builtin
  }

  async getAnswer(messages: ChatContent[], options: AnswerOptions = {}): Promise<AnswerResult> {
    if (messages.length === 0) return { text: '', tokens: 0, reasoning: null, attachments: { images: [], audios: [], files: [] }, raw: null }
    if (!this.config.forceOllamaApi && this.config.serverUrl.trim().toLowerCase() === 'builtin') {
      const model = this.getBuiltin()
      const last = [...messages].reverse().find((message) => !message.ownByMyself && message.text.trim() !== '')
      const answer = last === undefined ? null : model.answer(last.text)
      if (answer === null) throw new Error('内置模型没有可用答案（数据集为空或没有用户文本）')
      return { text: answer, tokens: 0, reasoning: null, attachments: { images: [], audios: [], files: [] }, raw: { backend: 'builtin', datasetSize: model.size } }
    }
    const { url, ollama } = this.endpoint()
    const images = this.config.isVisionModel ? collectImages(messages, this.config.maxImageCount) : []
    const normalized = normalizeMessages(messages, images)
    const systemPrompt = options.systemPrompt ?? this.config.system
    const payloadMessages: JsonRecord[] = []
    if (systemPrompt.trim() !== '') payloadMessages.push({ role: 'system', content: systemPrompt })
    for (const message of normalized) {
      if (ollama) {
        const item: JsonRecord = { role: message.role, content: message.content }
        if ((message.imageB64 as string[]).length > 0) item.images = message.imageB64
        payloadMessages.push(item)
      } else if ((message.imageDataUrls as string[]).length > 0) {
        const parts: JsonRecord[] = [{ type: 'text', text: message.content }]
        for (const image of message.imageDataUrls as string[]) parts.push({ type: 'image_url', image_url: { url: image } })
        payloadMessages.push({ role: message.role, content: parts })
      } else {
        payloadMessages.push({ role: message.role, content: message.content })
      }
    }
    const body: JsonRecord = { model: this.config.modelName, messages: payloadMessages, stream: false, ...this.config.extra }
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (this.config.apiKey !== '' && !isLocalUrl(url)) headers.Authorization = `Bearer ${this.config.apiKey}`

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new Error('LLM 请求超时')), this.config.remoteServerTimeout * 1000)
    const onAbort = (): void => controller.abort(options.signal?.reason)
    options.signal?.addEventListener('abort', onAbort, { once: true })
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal
      })
      const rawText = await response.text()
      if (!response.ok) throw new Error(`LLM HTTP ${response.status}：${rawText.slice(0, 1000)}`)
      let raw: JsonRecord
      try {
        raw = JSON.parse(rawText) as JsonRecord
      } catch {
        throw new Error(`LLM 响应不是 JSON：${rawText.slice(0, 500)}`)
      }
      let message: JsonRecord | null
      if (ollama) {
        // Ollama /api/chat 的响应是平铺的 message，而不是 OpenAI 的 choices[0].message。
        message = raw.message !== null && typeof raw.message === 'object' ? raw.message as JsonRecord : null
      } else {
        const choices = Array.isArray(raw.choices) ? raw.choices : []
        const first = choices[0] !== null && typeof choices[0] === 'object' ? choices[0] as JsonRecord : null
        message = first?.message !== null && typeof first?.message === 'object' ? first.message as JsonRecord : null
      }
      const answer = contentToText(message?.content).trim()
      const text = this.config.deserializedStructuredOutputCausedByIllusions
        ? extractContent(answer).trim()
        : answer
      const reasoning = typeof message?.reasoning_content === 'string' ? message.reasoning_content
        : typeof message?.thinking === 'string' ? message.thinking : null
      const usage = raw.usage !== null && typeof raw.usage === 'object' ? raw.usage as JsonRecord : null
      let tokens = Number(usage?.total_tokens ?? 0) || 0
      if (tokens === 0 && ollama) {
        tokens = (Number(raw.prompt_eval_count ?? 0) || 0) + (Number(raw.eval_count ?? 0) || 0)
      }
      const attachments = ollama || message === null
        ? { images: [], audios: [], files: [] }
        : await collectAttachments(message, this.config)
      return { text, tokens, reasoning, attachments, raw }
    } finally {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
    }
  }
}
