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

  constructor(filePath = 'log.txt', private readonly verbose = false) {
    this.filePath = path.resolve(filePath)
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
    } catch {
      // 目录不可写就只打控制台
    }
  }

  private write(level: LogLevel, message: string): void {
    if (level === 'debug' && !this.verbose) return
    const line = `${new Date().toISOString()} [${level.toUpperCase()}] ${message}`
    const color = COLORS[level]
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
