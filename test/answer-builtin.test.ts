import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { AnswerClient } from '../src/answer.js'
import { loadConfig } from '../src/config.js'

test('builtin 后端走本地 Jaccard，不发 HTTP', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqpilot-answer-'))
  const configFile = path.join(dir, 'config.ini')
  fs.writeFileSync(configFile, [
    '[general]',
    'server_url = builtin',
    'dataset_path = data/datasetTiny.json',
    'name = Tester'
  ].join('\n'))
  const config = loadConfig(configFile)
  const client = new AnswerClient(config)
  const result = await client.getAnswer([{
    username: 'Alice',
    text: '你好',
    time: '12-06 10:00:00',
    imagePaths: [],
    ownByMyself: false
  }])
  assert.ok(result.text.length > 0)
  assert.equal(result.tokens, 0)
  assert.equal((result.raw as Record<string, unknown>).backend, 'builtin')
})
