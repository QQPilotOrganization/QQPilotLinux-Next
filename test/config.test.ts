import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { loadConfig, saveConfig, DEFAULT_DATASET, DEFAULTS, writeDefaultConfig } from '../src/config.js'
import { DEFAULT_UPDATE_URL } from '../src/update.js'

test('读取旧 config.ini 并忽略已移除字段', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqpilot-config-'))
  const file = path.join(dir, 'config.ini')
  fs.writeFileSync(file, [
    '[general]',
    'name = TestBot',
    'width = 1285',
    'height = 720',
    'isvisionmodel = true',
    'api_key = abc ; comment',
    'system = 你好；这里有分号 # 井号',
    'max_output = 42',
    'scroll = 7',
    'tab_times = 3',
    'simulate_output_speed = True',
    'upload_image_when_answer_is_none = False',
    'send_log = True',
    'update_check_url = https://example.com/releases/latest',
    'autologin = True',
    'forceollamaapi = True'
  ].join('\n'))
  const config = loadConfig(file)
  assert.equal(config.name, 'TestBot')
  assert.equal(config.width, 1285)
  assert.equal(config.height, 720)
  assert.equal(config.isVisionModel, true)
  assert.equal(config.apiKey, 'abc')
  assert.match(config.system, /分号/)
  assert.match(config.system, /井号/)
  assert.equal(config.maxOutput, 42)
  assert.equal(config.scroll, 7)
  assert.equal(config.tabTimes, 3)
  assert.equal(config.simulateOutputSpeed, true)
  assert.equal(config.uploadImageWhenAnswerIsNone, false)
  assert.equal(config.sendLog, true)
  assert.equal(config.updateCheckUrl, 'https://example.com/releases/latest')
  assert.equal(config.serverUrl, 'builtin')
  assert.equal(config.forceOllamaApi, true)
  assert.equal(config.datasetPath, DEFAULT_DATASET)
  assert.equal(config.configDir, dir)
  assert.equal((config as unknown as Record<string, unknown>).autoLogin, undefined)
})

test('默认值对齐 Windows 版 Config::default', () => {
  assert.equal(DEFAULTS.modelName, 'qwen3.5:0.8b')
  assert.equal(DEFAULTS.serverUrl, 'builtin')
  assert.equal(DEFAULTS.isVisionModel, true)
  assert.equal(DEFAULTS.maxImageCount, 12)
  assert.equal(DEFAULTS.sendImagePossibility, 86)
  assert.equal(DEFAULTS.restSchedule, 'None')
  assert.equal(DEFAULTS.autoFocusing, true)
  assert.equal(DEFAULTS.remoteImages, true)
  assert.equal(DEFAULTS.remoteAudios, false)
  assert.equal(DEFAULTS.remoteFiles, false)
  assert.equal(DEFAULTS.scroll, 1)
  assert.equal(DEFAULTS.tabTimes, 8)
  assert.equal(DEFAULTS.simulateOutputSpeed, false)
  assert.equal(DEFAULTS.uploadImageWhenAnswerIsNone, true)
  assert.equal(DEFAULTS.sendLog, false)
  assert.equal(DEFAULTS.deserializedStructuredOutputCausedByIllusions, true)
  assert.equal(DEFAULTS.updateCheckUrl, DEFAULT_UPDATE_URL)
  assert.equal(DEFAULTS.randomOffset, true)
  assert.equal(DEFAULTS.randomOffsetMax, 10)
  assert.equal(DEFAULTS.redDotOffset, 20)
  assert.equal(DEFAULTS.accessibilityTree, true)
  assert.equal(DEFAULTS.forceOllamaApi, false)
  assert.equal(DEFAULTS.accessibilityDirectAction, true)
  assert.equal(DEFAULTS.accessibilityBestEffortUsernames, false)
  assert.equal(DEFAULTS.accessibilityFastMode, false)
  assert.equal(DEFAULTS.accessibilityAddChatName, true)
  assert.equal(DEFAULTS.websocketPort, 8765)
  assert.ok(DEFAULTS.system.includes('猫娘 neko'))
})

test('无障碍与 WebSocket 配置能读回并写回', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqpilot-config-a11y-'))
  const file = path.join(dir, 'config.ini')
  fs.writeFileSync(file, [
    '[general]',
    'accessibility_tree = False',
    'accessibility_direct_action = False',
    'accessibility_best_effort_usernames = True',
    'accessibility_fast_mode = True',
    'accessibility_add_chat_name = False',
    'websocket_port = 9000'
  ].join('\n'))
  const loaded = loadConfig(file)
  assert.equal(loaded.accessibilityTree, false)
  assert.equal(loaded.accessibilityDirectAction, false)
  assert.equal(loaded.accessibilityBestEffortUsernames, true)
  assert.equal(loaded.accessibilityFastMode, true)
  assert.equal(loaded.accessibilityAddChatName, false)
  assert.equal(loaded.websocketPort, 9000)

  loaded.accessibilityTree = true
  saveConfig(loaded, file)
  const text = fs.readFileSync(file, 'utf8')
  assert.ok(text.includes('accessibility_tree = True'))
  assert.ok(text.includes('accessibility_fast_mode = True'))
  assert.ok(text.includes('websocket_port = 9000'))

  fs.writeFileSync(file, '[general]\nwebsocket_port = 0\n')
  assert.equal(loadConfig(file).websocketPort, 1)
  fs.writeFileSync(file, '[general]\nwebsocket_port = 99999\n')
  assert.equal(loadConfig(file).websocketPort, 65535)
})

test('随机点击偏移配置能读回并写回', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqpilot-config-offset-'))
  const file = path.join(dir, 'config.ini')
  fs.writeFileSync(file, [
    '[general]',
    'random_offset = False',
    'random_offset_max = 7',
    'red_dot_offset = 13'
  ].join('\n'))
  const loaded = loadConfig(file)
  assert.equal(loaded.randomOffset, false)
  assert.equal(loaded.randomOffsetMax, 7)
  assert.equal(loaded.redDotOffset, 13)

  loaded.randomOffset = true
  loaded.randomOffsetMax = 255
  loaded.redDotOffset = 42
  saveConfig(loaded, file)
  const text = fs.readFileSync(file, 'utf8')
  assert.ok(text.includes('random_offset = True'))
  assert.ok(text.includes('random_offset_max = 255'))
  assert.ok(text.includes('red_dot_offset = 42'))
  const reloaded = loadConfig(file)
  assert.equal(reloaded.randomOffset, true)
  assert.equal(reloaded.randomOffsetMax, 255)
  assert.equal(reloaded.redDotOffset, 42)

  // 超出 u8 范围的值读回时截断，与 Windows offset_max 一致。
  fs.writeFileSync(file, '[general]\nrandom_offset_max = -3\nred_dot_offset = 999\n')
  const clamped = loadConfig(file)
  assert.equal(clamped.randomOffsetMax, 0)
  assert.equal(clamped.redDotOffset, 255)
})

test('LLM 幻觉结构化输出解析开关能读回并写回', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqpilot-config-hallucination-'))
  const file = path.join(dir, 'config.ini')
  fs.writeFileSync(file, [
    '[general]',
    'deserialized_structured_output_caused_by_illusions = False'
  ].join('\n'))
  const loaded = loadConfig(file)
  assert.equal(loaded.deserializedStructuredOutputCausedByIllusions, false)

  loaded.deserializedStructuredOutputCausedByIllusions = true
  saveConfig(loaded, file)
  assert.ok(fs.readFileSync(file, 'utf8').includes('deserialized_structured_output_caused_by_illusions = True'))
  assert.equal(loadConfig(file).deserializedStructuredOutputCausedByIllusions, true)
})

test('writeDefaultConfig 把提示词写到 system.txt', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqpilot-config-init-'))
  const file = path.join(dir, 'config.ini')
  writeDefaultConfig(file)
  assert.ok(fs.existsSync(path.join(dir, 'system.txt')))
  assert.ok(!fs.readFileSync(file, 'utf8').includes('system ='))
})

test('saveConfig 只写当前字段并能读回', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqpilot-config-save-'))
  const file = path.join(dir, 'config.ini')
  const config = loadConfig(file)
  config.name = 'QQPilot'
  config.serverUrl = 'ollama'
  config.forceOllamaApi = true
  config.system = 'line1\nline2; # keep'
  saveConfig(config, file)
  const loaded = loadConfig(file)
  assert.equal(loaded.name, 'QQPilot')
  assert.equal(loaded.serverUrl, 'ollama')
  assert.equal(loaded.forceOllamaApi, true)
  assert.equal(loaded.system.trimEnd(), 'line1\nline2; # keep')
  assert.ok(fs.existsSync(path.join(dir, 'system.txt')))
  assert.ok(!fs.readFileSync(file, 'utf8').includes('system ='))
})
