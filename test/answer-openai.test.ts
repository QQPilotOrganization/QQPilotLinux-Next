import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { AnswerClient } from '../src/answer.js'
import { loadConfig } from '../src/config.js'

test('OpenAI 兼容响应里的 audio 附件落成本地文件', async () => {
  const wav = Buffer.from('RIFF....WAVEfmt ')
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      choices: [{ message: {
        role: 'assistant',
        content: 'hi',
        audios: [{ audio_url: { url: `data:audio/wav;base64,${wav.toString('base64')}` } }]
      } }],
      usage: { total_tokens: 3 }
    }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqpilot-answer-openai-'))
  const configFile = path.join(dir, 'config.ini')
  fs.writeFileSync(configFile, [
    '[general]',
    `server_url = http://127.0.0.1:${address.port}/v1`,
    'modelname = test',
    'api_key = test-key'
  ].join('\n'))
  try {
    const result = await new AnswerClient(loadConfig(configFile)).getAnswer([{
      username: 'Alice', text: 'hi', time: '12-06 10:00:00', imagePaths: [], ownByMyself: false
    }])
    assert.equal(result.text, 'hi')
    assert.equal(result.tokens, 3)
    assert.equal(result.attachments.audios.length, 1)
    assert.ok(fs.existsSync(result.attachments.audios[0]!))
  } finally {
    server.close()
  }
})

async function answerFromMockServer(
  content: string,
  extraConfig: string[] = []
): Promise<string> {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      choices: [{ message: { role: 'assistant', content } }],
      usage: { total_tokens: 1 }
    }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqpilot-answer-guard-'))
  const configFile = path.join(dir, 'config.ini')
  fs.writeFileSync(configFile, [
    '[general]',
    `server_url = http://127.0.0.1:${address.port}/v1`,
    'modelname = test',
    'api_key = test-key',
    ...extraConfig
  ].join('\n'))
  try {
    const result = await new AnswerClient(loadConfig(configFile)).getAnswer([{
      username: 'Alice', text: 'hi', time: '12-06 10:00:00', imagePaths: [], ownByMyself: false
    }])
    return result.text
  } finally {
    server.close()
  }
}

test('默认解析 LLM 幻觉导致的结构化输出', async () => {
  const answer = await answerFromMockServer(
    '[time]\n12-25 09:26:26\n\n[username]\nAlice\n\n[content]\n真正的回复'
  )
  assert.equal(answer, '真正的回复')
})

test('关闭后原样发送结构化输出', async () => {
  const raw = '[time]\n12-25 09:26:26\n\n[content]\n真正的回复'
  const answer = await answerFromMockServer(raw, [
    'deserialized_structured_output_caused_by_illusions = False'
  ])
  assert.equal(answer, raw)
})
