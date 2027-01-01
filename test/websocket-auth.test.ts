import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { WebSocket } from 'ws'
import { loadConfig } from '../src/config.js'
import { Logger } from '../src/logger.js'
import { WebSocketRunner } from '../src/websocket.js'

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

class TestClient {
  private readonly messages: string[] = []
  private readonly waiters: Array<(text: string) => void> = []

  constructor(readonly ws: WebSocket) {
    ws.on('message', (data) => {
      const text = data.toString()
      const waiter = this.waiters.shift()
      if (waiter !== undefined) waiter(text)
      else this.messages.push(text)
    })
  }

  next(timeoutMs = 2000): Promise<string> {
    const queued = this.messages.shift()
    if (queued !== undefined) return Promise.resolve(queued)
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('等待 WebSocket 消息超时')), timeoutMs)
      this.waiters.push((text) => {
        clearTimeout(timer)
        resolve(text)
      })
    })
  }

  async ask(text: string): Promise<Record<string, unknown>> {
    const reply = this.next()
    this.ws.send(text)
    return JSON.parse(await reply) as Record<string, unknown>
  }

  pendingCount(): number {
    return this.messages.length
  }

  close(): void {
    this.ws.close()
  }
}

async function openClient(port: number): Promise<WebSocket> {
  let lastError: unknown = null
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`)
    try {
      await new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve())
        ws.once('error', reject)
      })
      return ws
    } catch (error) {
      lastError = error
      ws.terminate()
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  }
  throw lastError instanceof Error ? lastError : new Error('WebSocket 服务没有启动')
}

test('WebSocket 设置 api_key 后需要 authorization 才能调用和接收推送', async () => {
  const port = await freePort()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqpilot-ws-auth-'))
  const configFile = path.join(dir, 'config.ini')
  fs.writeFileSync(configFile, [
    '[general]',
    'server_url = websocket',
    'accessibility_tree = True',
    'api_key = test-secret',
    `websocket_port = ${port}`,
    'name = Tester',
    'auto_position = False'
  ].join('\n'))
  const runner = new WebSocketRunner(loadConfig(configFile), {
    logger: new Logger(path.join(dir, 'log.txt')),
    idleScan: false,
    prepareUi: false
  })
  const running = runner.run()
  let clientA: TestClient | null = null
  let clientB: TestClient | null = null
  try {
    const wsA = await openClient(port)
    clientA = new TestClient(wsA)
    assert.deepEqual(await clientA.ask('not json'), { ok: false, why: '未验证' })
    assert.deepEqual(await clientA.ask(JSON.stringify({
      operation: 'GetChatNames', authorization: 'wrong'
    })), { ok: false, why: '未验证' })

    const unknown = await clientA.ask(JSON.stringify({
      operation: 'NotAnOperation', authorization: 'test-secret'
    }))
    assert.equal(unknown.ok, false)
    assert.match(String(unknown.why), /未知操作/)

    // 已通过鉴权的连接再次发送非法 JSON 时，返回具体的 JSON 错误。
    const invalid = await clientA.ask('not json')
    assert.match(String(invalid.why), /无效的 JSON/)

    const wsB = await openClient(port)
    clientB = new TestClient(wsB)
    assert.deepEqual(await clientB.ask('not json'), { ok: false, why: '未验证' })

    // 只有已鉴权的连接才会收到主动推送。
    const broadcast = (runner as unknown as { broadcast: (text: string) => void }).broadcast.bind(runner)
    const payload = JSON.stringify({ operation: 'NewMessage', authorization: 'test-secret', chatName: 'demo' })
    const aPush = clientA.next()
    broadcast(payload)
    assert.equal(await aPush, payload)
    await new Promise((resolve) => setTimeout(resolve, 200))
    assert.equal(clientB.pendingCount(), 0)

    const bAuth = await clientB.ask(JSON.stringify({
      operation: 'NotAnOperation', authorization: 'test-secret'
    }))
    assert.match(String(bAuth.why), /未知操作/)
    const aPush2 = clientA.next()
    const bPush2 = clientB.next()
    broadcast(payload)
    assert.equal(await aPush2, payload)
    assert.equal(await bPush2, payload)

    // 每个请求仍必须带正确的 authorization。
    assert.deepEqual(await clientA.ask(JSON.stringify({ operation: 'GetChatNames' })), {
      ok: false, why: '未验证'
    })
  } finally {
    clientA?.close()
    clientB?.close()
    runner.stop()
    await Promise.race([
      running.catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, 3000))
    ])
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
