import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (address === null || typeof address === 'string') {
        server.close()
        reject(new Error('没有拿到端口'))
        return
      }
      const port = address.port
      server.close(() => resolve(port))
    })
  })
}

async function waitForServer(url: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const response = await fetch(url)
      if (response.ok) return
    } catch {
      // 服务还没起来
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error('设置界面没有在超时内启动')
}

test('连通性测试使用当前表单配置，而不是已保存的配置', async () => {
  const mock = http.createServer((req, res) => {
    req.resume()
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        choices: [{ message: { role: 'assistant', content: 'MOCK-REPLY' } }],
        usage: { total_tokens: 2 }
      }))
    })
  })
  await new Promise<void>((resolve) => mock.listen(0, '127.0.0.1', resolve))
  const address = mock.address()
  if (address === null || typeof address === 'string') throw new Error('模拟服务器没有端口')

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqpilot-web-test-'))
  const configFile = path.join(dir, 'config.ini')
  // 保存的是内置模型；接下来的测试请求带的是未保存的自定义接口
  fs.writeFileSync(configFile, [
    '[general]',
    'server_url = builtin',
    'modelname = saved-model',
    'name = Tester',
    'update_check_url = https://example.com/releases/latest'
  ].join('\n'))
  const port = await freePort()
  const child = spawn('npx', [
    'tsx', 'src/web/server.ts',
    '--config', configFile,
    '--port', String(port),
    '--host', '127.0.0.1'
  ], { cwd: ROOT, stdio: 'ignore' })
  try {
    await waitForServer(`http://127.0.0.1:${port}/api/config`)
    const configResponse = await fetch(`http://127.0.0.1:${port}/api/config`)
    const configPayload = await configResponse.json() as { config?: { updateCheckUrl?: string } }
    assert.equal(configPayload.config?.updateCheckUrl, 'https://example.com/releases/latest')
    const savedResponse = await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ updateCheckUrl: 'https://example.com/releases/new' })
    })
    assert.equal(savedResponse.status, 200)
    const savedPayload = await savedResponse.json() as { config?: { updateCheckUrl?: string } }
    assert.equal(savedPayload.config?.updateCheckUrl, 'https://example.com/releases/new')
    assert.match(fs.readFileSync(configFile, 'utf8'), /update_check_url = https:\/\/example\.com\/releases\/new/)
    const response = await fetch(`http://127.0.0.1:${port}/api/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        serverUrl: `http://127.0.0.1:${address.port}/v1`,
        modelName: 'mock-model',
        apiKey: 'mock-key',
        isVisionModel: false
      })
    })
    assert.equal(response.status, 200)
    const data = await response.json() as { ok?: boolean; reply?: string }
    assert.equal(data.ok, true)
    assert.equal(data.reply, 'MOCK-REPLY')

    const builtin = await fetch(`http://127.0.0.1:${port}/api/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ serverUrl: 'builtin' })
    })
    assert.equal(builtin.status, 400)
    const error = await builtin.json() as { error?: string }
    assert.match(error.error ?? '', /内置模型不联网/)
  } finally {
    if (child.exitCode === null) {
      const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
      child.kill('SIGTERM')
      await Promise.race([
        exited,
        new Promise<void>((resolve) => setTimeout(() => { child.kill('SIGKILL'); resolve() }, 2000))
      ])
    }
    mock.closeAllConnections?.()
    await new Promise<void>((resolve) => mock.close(() => resolve()))
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
