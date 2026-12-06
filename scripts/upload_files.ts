/**
 * UploadFiles 入口（Linux 版）。
 *
 * Windows 的 UploadFiles.exe 会找 QQ 的“文件”按钮、打开选择框、填路径、回车。
 * Linux/QQNT 已验证的等价路径是：
 *   文件 -> text/uri-list 剪贴板 -> 输入框 Ctrl+V -> “发送给…”确认框 Enter。
 *
 * 用法：
 *   npx tsx scripts/upload_files.ts /tmp/a.txt /tmp/b.pdf
 *   npx tsx scripts/upload_files.ts --dry-run /tmp/a.txt
 *   npx tsx scripts/upload_files.ts --json /tmp/a.txt
 *
 * 默认发送到 **当前打开的聊天**；不会切换聊天，也不会确认聊天对象。
 */

import fs from 'node:fs'
import path from 'node:path'
import { writeFiles } from '../src/clipboard.js'
import { sendFiles } from '../src/qq.js'

function flag(name: string): boolean {
  return process.argv.includes(name)
}

function help(): void {
  console.log(`UploadFiles（Linux）

用法:
  tsx scripts/upload_files.ts [选项] <file> [file...]

选项:
  --dry-run    只把文件写入剪贴板，不粘贴/不发送
  --json       输出 JSON
  --help       显示帮助

说明:
  发送到当前打开的 QQ 聊天；多文件会一次放入“发送给…”确认框。
`)
}

async function main(): Promise<void> {
  if (flag('--help')) {
    help()
    return
  }
  const files = process.argv.slice(2).filter((item) => !item.startsWith('--'))
  if (files.length === 0) {
    help()
    process.exitCode = 2
    return
  }
  const absolute = files.map((file) => path.resolve(file))
  for (const file of absolute) {
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`不是文件：${file}`)
  }
  if (flag('--dry-run')) {
    await writeFiles(absolute)
    const result = { dryRun: true, files: absolute, clipboard: 'text/uri-list' }
    console.log(flag('--json') ? JSON.stringify(result, null, 2) : `已写入剪贴板：${absolute.join(', ')}`)
    process.exit(0)
  }
  const result = await sendFiles(absolute)
  if (flag('--json')) console.log(JSON.stringify({ ...result, files: absolute }, null, 2))
  else console.log(`已发送 ${absolute.length} 个文件到「${result.target.title}」：${absolute.join(', ')}`)
  process.exit(0)
}

main().catch((error) => {
  console.error(`UploadFiles 失败：${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
})
