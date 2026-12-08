/**
 * GitHub Release 检查（只检查，不自动下载）。
 *
 * Linux 版使用 QQPilotLinux-Next 的 release 接口；URL 来自配置，留空则禁用。
 * 解析逻辑对齐 Windows `update.rs`：name > tag_name，数字段比较，忽略 v/后缀。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const DEFAULT_UPDATE_URL = 'https://api.github.com/repos/QQPilotOrganization/QQPilotLinux-Next/releases/latest'
const HERE = path.dirname(fileURLToPath(import.meta.url))

export interface UpdateInfo {
  version: string
  htmlUrl: string
  body: string
  assetUrl: string | null
}

export interface UpdateCheckResult {
  current: string
  latest: UpdateInfo
  newer: boolean
}

/** 当前版本：优先 package.json，构建后回退到 0.0.0。 */
export function currentVersion(): string {
  for (const file of [path.resolve(HERE, '..', 'package.json'), path.resolve(process.cwd(), 'package.json')]) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { version?: unknown }
      if (typeof parsed.version === 'string' && parsed.version.trim() !== '') return parsed.version
    } catch { /* next */ }
  }
  return '0.0.0'
}

function versionParts(version: string): number[] {
  return version
    .trim()
    .replace(/^[vV]/, '')
    .split(/[._\-+]/)
    .map((part) => /^\d+/.exec(part)?.[0])
    .filter((part): part is string => part !== undefined)
    .map((part) => Number(part))
    .filter((part) => Number.isFinite(part))
}

/** remote 是否比 local 新；任一侧解析不出数字时视为没有更新。 */
export function isNewer(remote: string, local: string): boolean {
  const a = versionParts(remote)
  const b = versionParts(local)
  if (a.length === 0 || b.length === 0) return false
  const length = Math.max(a.length, b.length)
  for (let index = 0; index < length; index += 1) {
    const left = a[index] ?? 0
    const right = b[index] ?? 0
    if (left !== right) return left > right
  }
  return false
}

function pickAsset(assets: unknown): string | null {
  if (!Array.isArray(assets)) return null
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
  for (const asset of assets) {
    if (asset === null || typeof asset !== 'object') continue
    const record = asset as Record<string, unknown>
    const name = typeof record.name === 'string' ? record.name : ''
    const url = typeof record.browser_download_url === 'string' ? record.browser_download_url : ''
    if (name.toLowerCase().includes(arch) && url !== '') return url
  }
  return null
}

export function parseRelease(body: string): UpdateInfo | null {
  let document: Record<string, unknown>
  try {
    document = JSON.parse(body) as Record<string, unknown>
  } catch {
    return null
  }
  const version = String(document.name ?? document.tag_name ?? '').trim()
  if (version === '') return null
  return {
    version,
    htmlUrl: String(document.html_url ?? ''),
    body: String(document.body ?? ''),
    assetUrl: pickAsset(document.assets)
  }
}

/** 请求 release；URL 为空返回 null。网络错误会抛出，由调用方决定是否只记 debug。 */
export async function checkForUpdate(url = DEFAULT_UPDATE_URL, timeoutMs = 15_000): Promise<UpdateCheckResult | null> {
  const target = url.trim()
  if (target === '') return null
  const response = await fetch(target, {
    headers: { 'User-Agent': 'QQPilotLinux-Next', Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(timeoutMs)
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`更新检查 HTTP ${response.status}: ${text.slice(0, 300)}`)
  const latest = parseRelease(text)
  if (latest === null) throw new Error('无法解析版本信息')
  const current = currentVersion()
  return { current, latest, newer: isNewer(latest.version, current) }
}
