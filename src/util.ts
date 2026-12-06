import { accessSync, constants } from 'node:fs'
import path from 'node:path'

/** PATH 里是否有可执行文件（不启动它）。 */
export function hasCommand(command: string): boolean {
  const entries = (process.env.PATH ?? '').split(path.delimiter)
  for (const entry of entries) {
    if (entry === '') continue
    try {
      accessSync(path.join(entry, command), constants.X_OK)
      return true
    } catch {
      // 继续找
    }
  }
  return false
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function round(value: number): number {
  return Math.round(Number.isFinite(value) ? value : 0)
}
