import fs from 'node:fs'
import path from 'node:path'

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

const COLORS: Record<LogLevel, string> = {
  debug: '\x1b[90m',
  info: '\x1b[36m',
  warn: '\x1b[33m',
  error: '\x1b[31m'
}

export class Logger {
  private readonly filePath: string
  private collectForChat = false
  private readonly memory: string[] = []

  constructor(filePath = 'log.txt', private readonly verbose = false) {
    this.filePath = path.resolve(filePath)
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
    } catch {
      // 目录不可写就只打控制台
    }
  }

  /** send_log：开启后缓冲日志，popLogs() 随回复发出。 */
  setCollect(enabled: boolean): void {
    this.collectForChat = enabled
    if (!enabled) this.memory.length = 0
  }

  /** 取出并清空 send_log 缓冲。 */
  popLogs(): string[] {
    return this.memory.splice(0, this.memory.length)
  }

  private write(level: LogLevel, message: string): void {
    if (level === 'debug' && !this.verbose) return
    const now = new Date()
    const time = now.toTimeString().slice(0, 8)
    const line = `${now.toISOString()} [${level.toUpperCase()}] ${message}`
    const color = COLORS[level]
    if (this.collectForChat) {
      this.memory.push(`[${time}][${level.toUpperCase()}] ${message}`)
      if (this.memory.length > 2000) this.memory.splice(0, this.memory.length - 2000)
    }
    console.log(`${color}${line}\x1b[0m`)
    try {
      fs.appendFileSync(this.filePath, `${line}\n`, 'utf8')
    } catch {
      // 日志写不进去不阻断主循环
    }
  }

  debug(message: string): void { this.write('debug', message) }
  info(message: string): void { this.write('info', message) }
  warn(message: string): void { this.write('warn', message) }
  error(message: string): void { this.write('error', message) }
}
