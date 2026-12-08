import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { PNG } from 'pngjs'
import { getChatName } from '../src/get-chat-name.js'

function screenshot(file: string): void {
  const png = new PNG({ width: 1285, height: 720 })
  png.data.fill(255)
  fs.writeFileSync(file, PNG.sync.write(png))
}

test('Umi-OCR 后端按 api=umiocr 调用 /api/ocr', async () => {
  let received: any = null
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => { body += chunk })
    req.on('end', () => {
      received = JSON.parse(body)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ code: 100, data: '测试群聊' }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqpilot-umi-'))
  const config = path.join(dir, 'config.ini')
  const ocr = path.join(dir, 'getChatName.ini')
  const image = path.join(dir, 'screen.png')
  fs.writeFileSync(config, '[general]\nwidth=1285\nheight=720\nscale=1\n')
  fs.writeFileSync(ocr, `[general]\nserverurl=http://127.0.0.1:${address.port}/\napi=umiocr\nocrlanguage=简体中文\n`)
  screenshot(image)
  try {
    const result = await getChatName({ configPath: config, ocrConfigPath: ocr, screenshotPath: image })
    assert.equal(result.name, '测试群聊')
    assert.equal(result.api, 'umiocr')
    assert.equal(received.options['data.format'], 'text')
    assert.equal(received.options['ocr.language'], '简体中文')
  } finally {
    server.close()
  }
})

test('Umi-OCR code=101 报没有文字', async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ code: 101, data: null }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqpilot-umi-empty-'))
  const config = path.join(dir, 'config.ini')
  const ocr = path.join(dir, 'getChatName.ini')
  const image = path.join(dir, 'screen.png')
  fs.writeFileSync(config, '[general]\nwidth=1285\nheight=720\nscale=1\n')
  fs.writeFileSync(ocr, `[general]\nserverurl=http://127.0.0.1:${address.port}\napi=umiocr\n`)
  screenshot(image)
  try {
    await assert.rejects(() => getChatName({ configPath: config, ocrConfigPath: ocr, screenshotPath: image }), /没有文字/)
  } finally {
    server.close()
  }
})
