/**
 * get_chat_name2 的 Linux/GNOME 等价实现（远程 OCR 版）。
 *
 * 原版是 Windows PE（Rust + win-screenshot），截图层绑定 Windows；它的
 * OCR 协议本身是跨平台的：全屏截图 → 按 config.ini 的 width/height/scale
 * 裁出聊天标题区域 → 以 OpenAI 兼容的多模态请求发给 OCR 模型。
 *
 * 这里替换掉截图层：X11 用 maim，GNOME Wayland 用 gnome-screenshot（capture.ts
 * 已分派），其余逻辑（bbox、data URL、OCR: 提示词、响应解析）与原版一致。
 */

import fs from 'node:fs/promises'
import { PNG } from 'pngjs'
import { captureScreen } from './capture.js'

/** 原版 CHAT_NAME_BBOX_POSSIBLE_SIZE=(237,46,534,40)，相对 1280×720。 */
const BBOX = { x: 237, y: 46, width: 534, height: 40 }
const BBOX_BASE = { width: 1280, height: 720 }

export interface GetChatNameOptions {
  /** config.ini：width/height/scale，默认 1285×720 scale 1。 */
  configPath?: string
  /** getChatName2_Dbg.ini 或 getChatName.ini。 */
  ocrConfigPath?: string
  /** 可选：直接给一张已经截好的 PNG，跳过 captureScreen。 */
  screenshotPath?: string
  /** 把实际裁剪图写到这里，便于排查。 */
  cropOutputPath?: string
}

export interface GetChatNameResult {
  name: string
  model: string
  serverUrl: string
  api: 'cc' | 'umiocr'
  crop: Buffer
  cropRect: { x: number; y: number; width: number; height: number }
  screenshotWidth: number
  screenshotHeight: number
}

function parseIni(text: string): Record<string, Record<string, string>> {
  const result: Record<string, Record<string, string>> = {}
  let section = ''
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (line === '' || line.startsWith(';') || line.startsWith('#')) continue
    const header = /^\[(.+)]$/.exec(line)
    if (header !== null) {
      section = header[1]!.trim().toLowerCase()
      result[section] ??= {}
      continue
    }
    const eq = line.indexOf('=')
    if (eq === -1) continue
    const key = line.slice(0, eq).trim().toLowerCase()
    const value = line.slice(eq + 1).trim()
    if (section === '') continue
    result[section]![key] = value
  }
  return result
}

async function readIni(path: string): Promise<Record<string, Record<string, string>>> {
  return parseIni(await fs.readFile(path, 'utf8'))
}

function number(value: string | undefined, fallback: number): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

function cropPng(source: Buffer, rect: { x: number; y: number; width: number; height: number }): Buffer {
  const input = PNG.sync.read(source)
  const x = Math.max(0, Math.round(rect.x))
  const y = Math.max(0, Math.round(rect.y))
  const width = Math.max(1, Math.min(input.width - x, Math.round(rect.width)))
  const height = Math.max(1, Math.min(input.height - y, Math.round(rect.height)))
  const output = new PNG({ width, height })
  PNG.bitblt(input, output, x, y, width, height, 0, 0)
  return PNG.sync.write(output)
}

/**
 * 读取配置 + 截图 + 裁剪 + OCR，返回模型读出的聊天名称。
 * 失败时抛出带 HTTP 状态/响应片段的可读错误。
 */
export async function getChatName(options: GetChatNameOptions = {}): Promise<GetChatNameResult> {
  const config = await readIni(options.configPath ?? 'config.ini')
  const width = number(config.general?.width, 1285)
  const height = number(config.general?.height, 720)
  const scale = number(config.general?.scale, 1)
  const pixelWidth = width * scale
  const pixelHeight = height * scale
  //getChatName2_Dbg.ini:调试用ini
  const ocr = await readIni(options.ocrConfigPath ?? 'getChatName2_Dbg.ini')
  const model = ocr.general?.modelname ?? ocr.general?.model ?? ''
  const serverUrl = ocr.general?.serverurl ?? ''
  const apiValue = (ocr.general?.api ?? 'cc').replace(/[-_ ]/g, '').toLowerCase()
  const api: 'cc' | 'umiocr' = apiValue === 'umiocr' || apiValue === 'umi' ? 'umiocr' : 'cc'
  let apiKey = ocr.general?.apikey ?? ''
  if (apiKey === '!INENV!') apiKey = process.env.GET_CHAT_NAME_API_KEY ?? apiKey
  if (serverUrl === '') throw new Error('OCR 配置缺少 serverUrl')
  if (api === 'cc' && (model === '' || apiKey === '')) throw new Error('OCR 配置缺少 modelName/apiKey')
  const ocrLanguage = (ocr.general?.ocrlanguage ?? '').trim()

  let source: Buffer
  let tempScreenshot: string | null = null
  if (options.screenshotPath !== undefined) {
    source = await fs.readFile(options.screenshotPath)
  } else {
    const shot = await captureScreen()
    source = shot.data
    tempScreenshot = shot.path
  }
  const png = PNG.sync.read(source)
  const cropRect = {
    x: Math.round((BBOX.x / BBOX_BASE.width) * pixelWidth),
    y: Math.round((BBOX.y / BBOX_BASE.height) * pixelHeight),
    width: Math.round((BBOX.width / BBOX_BASE.width) * pixelWidth),
    height: Math.round((BBOX.height / BBOX_BASE.height) * pixelHeight)
  }
  const crop = cropPng(source, cropRect)
  if (options.cropOutputPath !== undefined) await fs.writeFile(options.cropOutputPath, crop)

  let name = ''
  if (api === 'umiocr') {
    const base = serverUrl.trim().replace(/\/+$/, '')
    const endpoint = base.toLowerCase().endsWith('/api/ocr') ? base : `${base}/api/ocr`
    const optionsBody: Record<string, string> = { 'data.format': 'text' }
    if (ocrLanguage !== '') optionsBody['ocr.language'] = ocrLanguage
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64: crop.toString('base64'), options: optionsBody }),
      signal: AbortSignal.timeout(90_000)
    })
    const text = await response.text()
    if (!response.ok) throw new Error(`Umi-OCR HTTP ${response.status}: ${text.slice(0, 800)}`)
    let parsed: any
    try {
      parsed = JSON.parse(text)
    } catch {
      throw new Error(`Umi-OCR 响应不是 JSON：${text.slice(0, 500)}`)
    }
    if (parsed?.code === 101) throw new Error('Umi-OCR: 图片里没有文字')
    if (parsed?.code !== 100) throw new Error(`Umi-OCR 识别失败（code=${parsed?.code}）：${String(parsed?.data).slice(0, 500)}`)
    const data = parsed?.data
    if (typeof data === 'string') name = data.trim()
    else if (Array.isArray(data)) {
      name = data.map((block: any) => `${block?.text ?? ''}${block?.end ?? ''}`).join('').trim()
    }
    if (name === '') throw new Error(`Umi-OCR 没有返回内容：${text.slice(0, 500)}`)
  } else {
    const body = {
      model,
      messages: [{
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: `data:image/png;base64,${crop.toString('base64')}` } },
          { type: 'text', text: 'OCR:' }
        ]
      }]
    }
    const response = await fetch(serverUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90_000)
    })
    const text = await response.text()
    if (!response.ok) throw new Error(`OCR HTTP ${response.status}: ${text.slice(0, 800)}`)
    let parsed: any
    try {
      parsed = JSON.parse(text)
    } catch {
      throw new Error(`OCR 响应不是 JSON：${text.slice(0, 500)}`)
    }
    name = String(parsed?.choices?.[0]?.message?.content ?? '').trim()
    if (name === '') throw new Error(`OCR 没有返回内容：${text.slice(0, 500)}`)
  }
  if (tempScreenshot !== null) await fs.rm(tempScreenshot, { force: true }).catch(() => {})
  return {
    name,
    model,
    serverUrl,
    api,
    crop,
    cropRect,
    screenshotWidth: png.width,
    screenshotHeight: png.height
  }
}
