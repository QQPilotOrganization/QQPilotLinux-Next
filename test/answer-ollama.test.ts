import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { AnswerClient } from '../src/answer.js'
import { loadConfig } from '../src/config.js'

test('forceollamaapi 使用 /api/chat 并解析 Ollama 响应', async () => {
  let receivedPath = ''
  const receivedBodies: Array<Record<string, unknown>> = []
  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => { raw += chunk })
    req.on('end', () => {
      receivedPath = req.url ?? ''
      try { receivedBodies.push(JSON.parse(raw) as Record<string, unknown>) } catch { /* ignore */ }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        message: { role: 'assistant', content: 'MOCK-OLLAMA' },
        prompt_eval_count: 2,
        eval_count: 3
      }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('mock 没有端口')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqpilot-answer-ollama-'))
  const file = path.join(dir, 'config.ini')
  fs.writeFileSync(file, [
    '[general]',
    `server_url = http://127.0.0.1:${address.port}`,
    'modelname = test',
    'forceollamaapi = True',
    'isvisionmodel = False'
  ].join('\n'))
  try {
    const result = await new AnswerClient(loadConfig(file)).getAnswer([{
      username: 'Alice', text: 'hi', time: '12-06 10:00:00', imagePaths: [], ownByMyself: false
    }])
    assert.equal(result.text, 'MOCK-OLLAMA')
    assert.equal(result.tokens, 5)
    assert.equal(receivedPath, '/api/chat')
    assert.equal(receivedBodies[0]?.stream, false)
  } finally {
    server.close()
  }
})
