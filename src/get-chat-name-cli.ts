/**
 * get_chat_name2 的 Linux 命令行入口：
 *   npx tsx src/get-chat-name-cli.ts \
 *     --config /path/to/config.ini \
 *     --ocr /path/to/getChatName2_Dbg.ini \
 *     --out /tmp/chatname-crop.png
 *
 * 运行前请把 QQ 窗口摆到 (0,0) 并设为 config.ini 对应的尺寸；
 * 否则裁剪区域不会落在聊天标题上。
 */
import { getChatName } from './get-chat-name.js'

function arg(name: string, fallback?: string): string | undefined {
  const index = process.argv.indexOf(name)
  return index === -1 ? fallback : process.argv[index + 1] ?? fallback
}

const result = await getChatName({
  configPath: arg('--config'),
  ocrConfigPath: arg('--ocr'),
  screenshotPath: arg('--screenshot'),
  cropOutputPath: arg('--out')
})
console.log(`截图: ${result.screenshotWidth}x${result.screenshotHeight}`)
console.log(`裁剪: ${JSON.stringify(result.cropRect)}`)
console.log(`模型: ${result.model}`)
console.log(`聊天名称: ${result.name}`)
// Node 的 fetch/undici 会保留 keep-alive socket，CLI 显式退出。
process.exit(0)
