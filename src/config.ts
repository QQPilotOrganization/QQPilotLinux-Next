/**
 * config.ini 读写。
 *
 * 字段只保留当前 TypeScript 版真正使用的项；旧版的人设、自动登录、
 * OneBot、Python 扩展等字段会被忽略（不写入、不读取）。
 * `system` 是长提示词，不能按 `;`/`#` 截断。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_UPDATE_URL } from './update.js'

export interface BotConfig {
  version: string
  /** QQ 昵称；用于判断消息是不是自己发的。空字符串表示不判断。 */
  name: string
  width: number
  height: number
  maxImageCount: number
  modelName: string
  isVisionModel: boolean
  apiKey: string
  /** builtin | ollama | OpenAI 兼容 base URL（如 https://host/v1）。 */
  serverUrl: string
  /** 自定义接口强制使用 Ollama `/api/chat` 协议（Windows `forceollamaapi`）。 */
  forceOllamaApi: boolean
  withImage: boolean
  sendImagePossibility: number
  atDetect: boolean
  /** 框选消息时长（秒），Windows `scroll`。 */
  scroll: number
  /** 复制按钮检测失败后按 Tab 的次数，Windows `tab_times`。 */
  tabTimes: number
  /** 模拟输出速度：逐字粘贴而不是整段粘贴。 */
  simulateOutputSpeed: boolean
  /** 发送完消息后额外等待的秒数（Windows `sleep`）。 */
  sleep: number
  /** 是否每轮把 QQ 置前（Windows `autofocusing`）。 */
  autoFocusing: boolean
  /** 是否下载模型给出的远程图片/音频/文件链接。 */
  remoteImages: boolean
  remoteAudios: boolean
  remoteFiles: boolean
  /** 回答为空时是否仍按图片概率发图（Windows `upload_image_when_answer_is_none`）。 */
  uploadImageWhenAnswerIsNone: boolean
  /** 是否把本次运行日志附加到回复里（Windows `send_log`）。 */
  sendLog: boolean
  /** 解析 LLM 幻觉导致的结构化输出（Windows `deserialized_structured_output_caused_by_illusions`）。 */
  deserializedStructuredOutputCausedByIllusions: boolean
  /** 从 QQPILOT_LLM_API_KEY 读取 API Key（Windows `api_key_in_env`）。 */
  apiKeyInEnv: boolean
  /** GitHub Release API；留空禁用更新检查。 */
  updateCheckUrl: string
  remoteServerTimeout: number
  restSchedule: string
  system: string
  /** system.txt 的位置；与 Windows 版一样，提示词不写在 config.ini 里。 */
  systemPath: string
  maxOutput: number
  /** 启动时把 QQ 摆到左上角。 */
  autoPosition: boolean
  /** 启动时扫描已存在的红点（否则只处理新出现的）。 */
  scanExisting: boolean
  /** 两次循环之间的间隔（毫秒）。 */
  intervalMs: number
  /** 指针移动是否使用 WindMouse 轨迹。 */
  mouseSmoothMove: boolean
  /** 启用无障碍树（Linux 使用 AT-SPI）；红点、复制按钮和自身昵称改从树里读取。 */
  accessibilityTree: boolean
  /** 无障碍模式下直接用树里的 action 触发元素，减少鼠标操作。 */
  accessibilityDirectAction: boolean
  /** 无障碍模式下，框选复制时用树里的真实用户名维护“文字→用户名”对应表。 */
  accessibilityBestEffortUsernames: boolean
  /** 快速模式：不拖选复制，只从无障碍树读取文本消息。 */
  accessibilityFastMode: boolean
  /** 将当前聊天名称追加到提示词结尾。 */
  accessibilityAddChatName: boolean
  /** WebSocket 服务器端口（默认 8765）。 */
  websocketPort: number
  /** 点击时是否随机偏移（Windows `random_offset`）。 */
  randomOffset: boolean
  /** 普通点击的偏移像素上限（Windows `random_offset_max`）。 */
  randomOffsetMax: number
  /** 红点点击向左上的偏移像素上限（Windows `red_dot_offset`）。 */
  redDotOffset: number
  /** 内置模型数据集路径；相对 config 目录或项目 cwd。 */
  datasetPath: string
  imagesDir: string
  configDir: string
  configPath: string
  extra: Record<string, unknown>
}

const HERE = path.dirname(fileURLToPath(import.meta.url))

/** Windows 版 system.txt 的默认提示词；文件缺失时回退到中性提示。 */
export const DEFAULT_SYSTEM_PROMPT = (() => {
  const candidates = [
    path.resolve(HERE, '..', 'data', 'system.txt'),
    path.resolve(process.cwd(), 'data', 'system.txt')
  ]
  for (const file of candidates) {
    try { return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim() } catch { /* next */ }
  }
  return '你是一个简洁、友善的 QQ 聊天助手。回答自然，不要输出多余的前缀或元信息。'
})()

export const DEFAULT_DATASET = 'data/datasetTiny.json'

export const DEFAULTS: Omit<BotConfig, 'configDir' | 'configPath' | 'extra' | 'imagesDir' | 'systemPath'> = {
  version: '1.5.21',
  name: '',
  width: 1285,
  height: 720,
  maxImageCount: 12,
  modelName: 'qwen3.5:0.8b',
  isVisionModel: true,
  apiKey: '',
  serverUrl: 'builtin',
  forceOllamaApi: false,
  withImage: false,
  sendImagePossibility: 86,
  atDetect: false,
  scroll: 1,
  tabTimes: 8,
  simulateOutputSpeed: false,
  sleep: 0,
  autoFocusing: true,
  remoteImages: true,
  remoteAudios: false,
  remoteFiles: false,
  uploadImageWhenAnswerIsNone: true,
  sendLog: false,
  deserializedStructuredOutputCausedByIllusions: true,
  apiKeyInEnv: false,
  updateCheckUrl: DEFAULT_UPDATE_URL,
  remoteServerTimeout: 300,
  restSchedule: 'None',
  system: DEFAULT_SYSTEM_PROMPT,
  maxOutput: 500,
  autoPosition: true,
  scanExisting: false,
  intervalMs: 2000,
  mouseSmoothMove: false,
  accessibilityTree: true,
  accessibilityDirectAction: true,
  accessibilityBestEffortUsernames: false,
  accessibilityFastMode: false,
  accessibilityAddChatName: true,
  websocketPort: 8765,
  randomOffset: true,
  randomOffsetMax: 10,
  redDotOffset: 20,
  datasetPath: DEFAULT_DATASET
}

function parseIni(text: string): Record<string, Record<string, string>> {
  const result: Record<string, Record<string, string>> = {}
  let section = ''
  let lastKey: string | null = null
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    // 缩进行 = 上一个键的续行（system 这类多行提示词）。
    if (/^\s/.test(raw) && section !== '' && lastKey !== null && line !== '') {
      result[section]![lastKey] += `\n${line}`
      continue
    }
    if (line === '' || line.startsWith(';') || line.startsWith('#')) continue
    const header = /^\[(.+)]$/.exec(line)
    if (header !== null) {
      section = header[1]!.trim().toLowerCase()
      result[section] ??= {}
      lastKey = null
      continue
    }
    const eq = line.indexOf('=')
    if (eq === -1 || section === '') continue
    lastKey = line.slice(0, eq).trim().toLowerCase()
    result[section]![lastKey] = line.slice(eq + 1).trim()
  }
  return result
}

function stripComment(value: string): string {
  return value.split(';', 1)[0]!.split('#', 1)[0]!.trim()
}

function textValue(section: Record<string, string> | undefined, key: string, fallback: string): string {
  const value = section?.[key]
  return value === undefined ? fallback : stripComment(value)
}

function rawValue(section: Record<string, string> | undefined, key: string, fallback: string): string {
  const value = section?.[key]
  return value === undefined ? fallback : value.trim()
}

function numberValue(section: Record<string, string> | undefined, key: string, fallback: number): number {
  const value = Number(stripComment(section?.[key] ?? ''))
  return Number.isFinite(value) ? value : fallback
}

function boolValue(section: Record<string, string> | undefined, key: string, fallback: boolean): boolean {
  const value = stripComment(section?.[key] ?? '').toLowerCase()
  if (value === 'true' || value === '1' || value === 'yes' || value === 'on') return true
  if (value === 'false' || value === '0' || value === 'no' || value === 'off') return false
  return fallback
}

function loadExtra(configDir: string): Record<string, unknown> {
  const file = path.join(configDir, 'extra.json')
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

export function loadConfig(configPath = 'config.ini'): BotConfig {
  const absolute = path.resolve(configPath)
  const configDir = path.dirname(absolute)
  let ini: Record<string, Record<string, string>> = {}
  try {
    ini = parseIni(fs.readFileSync(absolute, 'utf8'))
  } catch {
    // 不存在就使用默认值
  }
  const g = ini.general ?? {}
  const systemPath = path.join(configDir, 'system.txt')
  let system = ''
  try {
    system = fs.readFileSync(systemPath, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  } catch {
    // 兼容旧配置：system 曾内联在 config.ini 里。
    system = rawValue(g, 'system', '')
  }
  if (system.trim() === '') system = DEFAULTS.system
  return {
    version: textValue(g, 'version', DEFAULTS.version),
    name: textValue(g, 'name', DEFAULTS.name),
    width: Math.max(1, Math.round(numberValue(g, 'width', DEFAULTS.width))),
    height: Math.max(1, Math.round(numberValue(g, 'height', DEFAULTS.height))),
    maxImageCount: Math.max(0, Math.round(numberValue(g, 'maximagecount', DEFAULTS.maxImageCount))),
    modelName: textValue(g, 'modelname', DEFAULTS.modelName),
    isVisionModel: boolValue(g, 'isvisionmodel', DEFAULTS.isVisionModel),
    apiKey: boolValue(g, 'api_key_in_env', DEFAULTS.apiKeyInEnv)
      ? (process.env.QQPILOT_LLM_API_KEY ?? '')
      : textValue(g, 'api_key', DEFAULTS.apiKey),
    serverUrl: textValue(g, 'server_url', DEFAULTS.serverUrl),
    forceOllamaApi: boolValue(g, 'forceollamaapi', DEFAULTS.forceOllamaApi),
    withImage: boolValue(g, 'withimage', DEFAULTS.withImage),
    sendImagePossibility: Math.max(0, Math.round(numberValue(g, 'sendimagepossibility', DEFAULTS.sendImagePossibility))),
    atDetect: boolValue(g, 'atdetect', DEFAULTS.atDetect),
    scroll: Math.max(0, Math.round(numberValue(g, 'scroll', DEFAULTS.scroll))),
    tabTimes: Math.max(0, Math.round(numberValue(g, 'tab_times', DEFAULTS.tabTimes))),
    simulateOutputSpeed: boolValue(g, 'simulate_output_speed', DEFAULTS.simulateOutputSpeed),
    sleep: Math.max(0, Math.round(numberValue(g, 'sleep', DEFAULTS.sleep))),
    autoFocusing: boolValue(g, 'autofocusing', DEFAULTS.autoFocusing),
    remoteImages: boolValue(g, 'remote_images', DEFAULTS.remoteImages),
    remoteAudios: boolValue(g, 'remote_audios', DEFAULTS.remoteAudios),
    remoteFiles: boolValue(g, 'remote_files', DEFAULTS.remoteFiles),
    uploadImageWhenAnswerIsNone: boolValue(g, 'upload_image_when_answer_is_none', DEFAULTS.uploadImageWhenAnswerIsNone),
    sendLog: boolValue(g, 'send_log', DEFAULTS.sendLog),
    deserializedStructuredOutputCausedByIllusions: boolValue(
      g,
      'deserialized_structured_output_caused_by_illusions',
      DEFAULTS.deserializedStructuredOutputCausedByIllusions
    ),
    apiKeyInEnv: boolValue(g, 'api_key_in_env', DEFAULTS.apiKeyInEnv),
    updateCheckUrl: textValue(g, 'update_check_url', DEFAULTS.updateCheckUrl),
    remoteServerTimeout: Math.max(1, Math.round(numberValue(g, 'remote_server_timeout', DEFAULTS.remoteServerTimeout))),
    restSchedule: textValue(g, 'rest_schedule', DEFAULTS.restSchedule),
    system,
    systemPath,
    maxOutput: Math.max(1, Math.round(numberValue(g, 'max_output', DEFAULTS.maxOutput))),
    autoPosition: boolValue(g, 'auto_position', DEFAULTS.autoPosition),
    scanExisting: boolValue(g, 'scan_existing', DEFAULTS.scanExisting),
    intervalMs: Math.max(500, Math.round(numberValue(g, 'interval_ms', DEFAULTS.intervalMs))),
    mouseSmoothMove: boolValue(g, 'mouse_smooth_move', DEFAULTS.mouseSmoothMove),
    accessibilityTree: boolValue(g, 'accessibility_tree', DEFAULTS.accessibilityTree),
    accessibilityDirectAction: boolValue(g, 'accessibility_direct_action', DEFAULTS.accessibilityDirectAction),
    accessibilityBestEffortUsernames: boolValue(
      g,
      'accessibility_best_effort_usernames',
      DEFAULTS.accessibilityBestEffortUsernames
    ),
    accessibilityFastMode: boolValue(g, 'accessibility_fast_mode', DEFAULTS.accessibilityFastMode),
    accessibilityAddChatName: boolValue(g, 'accessibility_add_chat_name', DEFAULTS.accessibilityAddChatName),
    websocketPort: Math.max(1, Math.min(65535, Math.round(numberValue(g, 'websocket_port', DEFAULTS.websocketPort)))),
    randomOffset: boolValue(g, 'random_offset', DEFAULTS.randomOffset),
    randomOffsetMax: Math.max(0, Math.min(255, Math.round(numberValue(g, 'random_offset_max', DEFAULTS.randomOffsetMax)))),
    redDotOffset: Math.max(0, Math.min(255, Math.round(numberValue(g, 'red_dot_offset', DEFAULTS.redDotOffset)))),
    datasetPath: textValue(g, 'dataset_path', DEFAULTS.datasetPath),
    imagesDir: path.join(configDir, 'Images'),
    configDir,
    configPath: absolute,
    extra: loadExtra(configDir)
  }
}

function formatValue(value: string | number | boolean): string {
  if (typeof value === 'boolean') return value ? 'True' : 'False'
  return String(value)
}

/** 写回 config.ini（设置页使用）；只写当前版本认识的字段。 */
export function saveConfig(config: BotConfig, file = config.configPath): void {
  const lines = [
    '[general]',
    `version = ${formatValue(config.version)}`,
    `name = ${formatValue(config.name)}`,
    `width = ${formatValue(config.width)}`,
    `height = ${formatValue(config.height)}`,
    `maximagecount = ${formatValue(config.maxImageCount)}`,
    `modelname = ${formatValue(config.modelName)}`,
    `isvisionmodel = ${formatValue(config.isVisionModel)}`,
    `api_key = ${config.apiKeyInEnv ? '' : formatValue(config.apiKey)}`,
    `server_url = ${formatValue(config.serverUrl)}`,
    `forceollamaapi = ${formatValue(config.forceOllamaApi)}`,
    `withimage = ${formatValue(config.withImage)}`,
    `sendimagepossibility = ${formatValue(config.sendImagePossibility)}`,
    `atdetect = ${formatValue(config.atDetect)}`,
    `scroll = ${formatValue(config.scroll)}`,
    `tab_times = ${formatValue(config.tabTimes)}`,
    `simulate_output_speed = ${formatValue(config.simulateOutputSpeed)}`,
    `sleep = ${formatValue(config.sleep)}`,
    `autofocusing = ${formatValue(config.autoFocusing)}`,
    `remote_images = ${formatValue(config.remoteImages)}`,
    `remote_audios = ${formatValue(config.remoteAudios)}`,
    `remote_files = ${formatValue(config.remoteFiles)}`,
    `upload_image_when_answer_is_none = ${formatValue(config.uploadImageWhenAnswerIsNone)}`,
    `send_log = ${formatValue(config.sendLog)}`,
    `deserialized_structured_output_caused_by_illusions = ${formatValue(config.deserializedStructuredOutputCausedByIllusions)}`,
    `api_key_in_env = ${formatValue(config.apiKeyInEnv)}`,
    `update_check_url = ${formatValue(config.updateCheckUrl)}`,
    `remote_server_timeout = ${formatValue(config.remoteServerTimeout)}`,
    `rest_schedule = ${formatValue(config.restSchedule)}`,
    `max_output = ${formatValue(config.maxOutput)}`,
    `auto_position = ${formatValue(config.autoPosition)}`,
    `scan_existing = ${formatValue(config.scanExisting)}`,
    `interval_ms = ${formatValue(config.intervalMs)}`,
    `mouse_smooth_move = ${formatValue(config.mouseSmoothMove)}`,
    `accessibility_tree = ${formatValue(config.accessibilityTree)}`,
    `accessibility_direct_action = ${formatValue(config.accessibilityDirectAction)}`,
    `accessibility_best_effort_usernames = ${formatValue(config.accessibilityBestEffortUsernames)}`,
    `accessibility_fast_mode = ${formatValue(config.accessibilityFastMode)}`,
    `accessibility_add_chat_name = ${formatValue(config.accessibilityAddChatName)}`,
    `websocket_port = ${formatValue(config.websocketPort)}`,
    `random_offset = ${formatValue(config.randomOffset)}`,
    `random_offset_max = ${formatValue(config.randomOffsetMax)}`,
    `red_dot_offset = ${formatValue(config.redDotOffset)}`,
    `dataset_path = ${formatValue(config.datasetPath)}`,
    ''
  ]
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true })
  fs.writeFileSync(file, lines.join('\n'), 'utf8')
  // Windows 版把提示词单独放在 system.txt，配置文件里不写。
  const systemPath = path.join(path.dirname(path.resolve(file)), 'system.txt')
  const normalized = config.system.replace(/\r\n/g, '\n')
  fs.writeFileSync(systemPath, normalized.endsWith('\n') ? normalized : `${normalized}\n`, 'utf8')
}

/** 写一份默认配置（首次运行/设置页初始化用）。 */
export function writeDefaultConfig(file: string): void {
  const absolute = path.resolve(file)
  const config: BotConfig = {
    ...DEFAULTS,
    imagesDir: path.join(path.dirname(absolute), 'Images'),
    configDir: path.dirname(absolute),
    configPath: absolute,
    systemPath: path.join(path.dirname(absolute), 'system.txt'),
    extra: {}
  }
  saveConfig(config, absolute)
}
