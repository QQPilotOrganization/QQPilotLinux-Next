const $ = (id) => document.getElementById(id)
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)]
const state = { config: null, running: false, status: null }

async function api(path, options = {}) {
  const response = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...options })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`)
  return data
}

let toastTimer = 0
function toast(message, bad = false) {
  let el = document.getElementById('toast')
  if (el === null) {
    el = document.createElement('div')
    el.id = 'toast'
    el.className = 'toast'
    document.body.appendChild(el)
  }
  el.textContent = message
  el.className = bad ? 'toast bad' : 'toast'
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { el.remove() }, 4800)
}

function backendFromUrl(url) {
  const value = String(url || '').trim().toLowerCase()
  if (value === 'builtin') return 'builtin'
  if (value === 'ollama') return 'ollama'
  if (value === 'websocket') return 'websocket'
  return 'custom'
}

function toggleBackend() {
  const backend = $('backend').value
  const builtin = backend === 'builtin'
  const ollama = backend === 'ollama'
  const websocket = backend === 'websocket'
  $('dataset-row').classList.toggle('hidden', !builtin)
  $('model-row').classList.toggle('hidden', builtin || websocket)
  $('server-row').classList.toggle('hidden', backend !== 'custom')
  $('force-ollama-row').classList.toggle('hidden', backend !== 'custom')
  // WebSocket 模式虽然不调用 LLM，但 api_key 会作为 WebSocket 请求的 authorization 鉴权。
  const needsKey = backend === 'custom' || websocket
  $('key-row').classList.toggle('hidden', !needsKey)
  $('env-row').classList.toggle('hidden', !needsKey)
  $('remote-model-row').classList.toggle('hidden', builtin || websocket)
  $('vision-row').classList.toggle('hidden', builtin || websocket)
  $('max-images-row').classList.toggle('hidden', builtin || websocket)
  $('timeout-row').classList.toggle('hidden', builtin || websocket)
  $('websocket-port-row').classList.toggle('hidden', !websocket)
  $('btn-test').disabled = builtin || websocket
  $('test-hint').textContent = builtin
    ? '内置模型不联网，不需要测试连接。'
    : websocket
      ? 'WebSocket 模式不调用 LLM，不需要测试连接。API Key 用作 WebSocket 的 authorization 鉴权。'
      : ollama
        ? '会连接 http://localhost:11434/api/chat，可能消耗 token。'
        : '会向填写的服务器发送一次请求，可能消耗 token。'
  $('api-key').disabled = $('api-key-env').checked
}

function applyConfig(payload) {
  const config = payload.config
  state.config = config
  $('config-path').textContent = config.configPath || '-'
  $('system-path').textContent = config.systemPath || '-'
  $('extra-json').textContent = JSON.stringify(config.extra ?? {})
  $('images-dir').textContent = config.imagesDir || '-'
  $('about-version').textContent = config.version || '-'
  $('nav-version').textContent = config.version || '-'
  $('name').value = config.name || ''
  $('width').value = config.width
  $('height').value = config.height
  $('max-output').value = config.maxOutput
  $('interval').value = config.intervalMs
  $('scroll').value = config.scroll
  $('tab-times').value = config.tabTimes
  $('simulate-output').checked = !!config.simulateOutputSpeed
  $('rest').value = config.restSchedule || 'None'
  $('system').value = config.system || ''
  $('dataset').value = config.datasetPath || 'data/datasetTiny.json'
  $('model').value = config.modelName || ''
  $('api-key').value = config.apiKey || ''
  $('api-key-env').checked = !!config.apiKeyInEnv
  $('vision').checked = !!config.isVisionModel
  $('max-images').value = config.maxImageCount
  $('timeout').value = config.remoteServerTimeout
  $('with-image').checked = !!config.withImage
  $('image-chance').value = config.sendImagePossibility
  $('at-detect').checked = !!config.atDetect
  $('image-on-empty').checked = !!config.uploadImageWhenAnswerIsNone
  $('send-log').checked = !!config.sendLog
  $('hallucination-guard').checked = !!config.deserializedStructuredOutputCausedByIllusions
  $('sleep').value = config.sleep
  $('auto-focusing').checked = !!config.autoFocusing
  $('remote-images').checked = !!config.remoteImages
  $('remote-audios').checked = !!config.remoteAudios
  $('remote-files').checked = !!config.remoteFiles
  $('auto-position').checked = !!config.autoPosition
  $('scan-existing').checked = !!config.scanExisting
  $('mouse-smooth').checked = !!config.mouseSmoothMove
  $('accessibility-tree').checked = !!config.accessibilityTree
  $('accessibility-direct-action').checked = !!config.accessibilityDirectAction
  $('accessibility-best-effort-usernames').checked = !!config.accessibilityBestEffortUsernames
  $('accessibility-fast-mode').checked = !!config.accessibilityFastMode
  $('accessibility-add-chat-name').checked = !!config.accessibilityAddChatName
  $('websocket-port').value = config.websocketPort
  $('random-offset').checked = !!config.randomOffset
  $('random-offset-max').value = config.randomOffsetMax
  $('red-dot-offset').value = config.redDotOffset
  $('update-url').value = config.updateCheckUrl || ''
  $('backend').value = backendFromUrl(config.serverUrl)
  $('force-ollama-api').checked = !!config.forceOllamaApi
  if ($('backend').value === 'custom') $('server').value = config.serverUrl || ''
  else if ($('backend').value === 'ollama') $('server').value = 'http://localhost:11434/api/chat'
  else $('server').value = ''
  updateDataset(payload.dataset)
  toggleBackend()
}

function updateDataset(dataset) {
  if (!dataset) { $('dataset-hint').textContent = '-'; $('stat-dataset').textContent = '-'; return }
  const text = dataset.exists
    ? `${dataset.size} 条 · ${dataset.path}`
    : `不可用 · ${dataset.path}${dataset.error ? ' · ' + dataset.error : ''}`
  $('dataset-hint').textContent = dataset.exists ? `已加载 ${dataset.size} 条 · ${dataset.path}` : text
  $('stat-dataset').textContent = text
}

function collect() {
  const backend = $('backend').value
  const serverUrl = backend === 'builtin' ? 'builtin'
    : backend === 'ollama' ? 'ollama'
      : backend === 'websocket' ? 'websocket'
      : ($('server').value || '').trim()
  return {
    name: $('name').value,
    width: Number($('width').value),
    height: Number($('height').value),
    maxImageCount: Number($('max-images').value),
    modelName: $('model').value,
    isVisionModel: $('vision').checked,
    apiKey: $('api-key').value,
    apiKeyInEnv: $('api-key-env').checked,
    serverUrl,
    forceOllamaApi: backend === 'custom' ? $('force-ollama-api').checked : false,
    withImage: $('with-image').checked,
    sendImagePossibility: Number($('image-chance').value),
    atDetect: $('at-detect').checked,
    uploadImageWhenAnswerIsNone: $('image-on-empty').checked,
    sendLog: $('send-log').checked,
    deserializedStructuredOutputCausedByIllusions: $('hallucination-guard').checked,
    sleep: Number($('sleep').value),
    autoFocusing: $('auto-focusing').checked,
    remoteImages: $('remote-images').checked,
    remoteAudios: $('remote-audios').checked,
    remoteFiles: $('remote-files').checked,
    remoteServerTimeout: Number($('timeout').value),
    restSchedule: $('rest').value,
    system: $('system').value,
    maxOutput: Number($('max-output').value),
    autoPosition: $('auto-position').checked,
    scanExisting: $('scan-existing').checked,
    intervalMs: Number($('interval').value),
    scroll: Number($('scroll').value),
    tabTimes: Number($('tab-times').value),
    simulateOutputSpeed: $('simulate-output').checked,
    mouseSmoothMove: $('mouse-smooth').checked,
    accessibilityTree: $('accessibility-tree').checked,
    accessibilityDirectAction: $('accessibility-direct-action').checked,
    accessibilityBestEffortUsernames: $('accessibility-best-effort-usernames').checked,
    accessibilityFastMode: $('accessibility-fast-mode').checked,
    accessibilityAddChatName: $('accessibility-add-chat-name').checked,
    websocketPort: Number($('websocket-port').value),
    randomOffset: $('random-offset').checked,
    randomOffsetMax: Number($('random-offset-max').value),
    redDotOffset: Number($('red-dot-offset').value),
    updateCheckUrl: $('update-url').value,
    datasetPath: $('dataset').value
  }
}

function applyStatus(payload) {
  state.status = payload
  const bot = payload.bot || {}
  const running = bot.running === true
  state.running = running
  const phase = bot.phase || 'stopped'
  $('status-dot').className = 'status-dot'
  $('status-pill').className = 'status-pill'
  const badge = $('status-badge')
  if (phase === 'error') {
    $('status-pill').classList.add('error')
    badge.className = 'badge bad'
    badge.textContent = '错误'
  } else if (running) {
    $('status-pill').classList.add('running')
    badge.className = 'badge good'
    badge.textContent = '运行中'
  } else {
    badge.className = 'badge neutral'
    badge.textContent = '未运行'
  }
  $('status-text').textContent = running ? `运行中 · ${phase}` : '未运行'
  $('stat-phase').textContent = phase
  $('stat-cycles').textContent = bot.cycles ?? 0
  $('stat-replies').textContent = bot.replies ?? 0
  $('stat-tokens').textContent = payload.tokens ?? bot.tokens ?? 0
  $('token-count').textContent = payload.tokens ?? 0
  $('stat-session').textContent = payload.session
    ? `${payload.session.desktop} (${payload.session.sessionType}) · ${payload.session.family}`
    : '-'
  $('stat-backend').textContent = `${payload.backend || '-'} · scale ${payload.scale ?? '-'}`
  $('stat-qq').textContent = payload.qq
    ? `${payload.qq.width}×${payload.qq.height} @ (${payload.qq.x},${payload.qq.y})`
    : '未找到'
  $('stat-last-reply').textContent = bot.lastReply || '-'
  $('stat-last-error').textContent = bot.lastError || '-'
  updateDataset(payload.dataset)
  for (const id of ['btn-start', 'btn-start-2']) $(id).disabled = running
  for (const id of ['btn-stop', 'btn-stop-2']) $(id).disabled = !running
  $('btn-save').disabled = running
  $('btn-save-2').disabled = running
  $('save-state').textContent = running ? '运行中不能改配置，请先停止。' : '修改后记得保存。'
}

async function loadConfig() {
  const payload = await api('/api/config')
  applyConfig(payload)
}

async function saveConfig() {
  try {
    const payload = await api('/api/config', { method: 'POST', body: JSON.stringify(collect()) })
    applyConfig(payload)
    toast('设置已保存（config.ini + system.txt）')
  } catch (error) {
    toast(error.message, true)
  }
}

async function refreshStatus() {
  try { applyStatus(await api('/api/status')) } catch { /* 页面刚加载时忽略 */ }
}

async function refreshLog() {
  try {
    const payload = await api('/api/log?lines=240')
    const log = $('log')
    const stick = log.scrollTop + log.clientHeight >= log.scrollHeight - 20
    log.textContent = payload.log || '(空)'
    if (stick) log.scrollTop = log.scrollHeight
  } catch (error) { $('log').textContent = String(error.message) }
}

async function startBot() {
  try {
    await api('/api/start', { method: 'POST', body: JSON.stringify({ dryRun: $('dry-run').checked }) })
    toast($('dry-run').checked ? '已启动（试运行）' : '已启动')
    await refreshStatus()
  } catch (error) { toast(error.message, true) }
}

async function stopBot() {
  try {
    await api('/api/stop', { method: 'POST', body: '{}' })
    toast('已请求停止')
    await refreshStatus()
  } catch (error) { toast(error.message, true) }
}

async function resetTokens() {
  try {
    await api('/api/tokens/reset', { method: 'POST', body: '{}' })
    toast('Token 计数器已重置')
    await refreshStatus()
  } catch (error) { toast(error.message, true) }
}

async function checkUpdate() {
  try {
    const result = await api('/api/update')
    if (result === null) { toast('更新检查 URL 为空'); return }
    toast(result.newer ? `发现新版本 ${result.latest.version}` : `已是最新版本 ${result.current}`)
  } catch (error) { toast(`检查更新失败：${error.message}`, true) }
}

async function checkEnv() {
  try {
    const payload = await api('/api/check')
    const qq = payload.windows?.find((w) => w.title === 'QQ')
    toast(`会话 ${payload.session.desktop} · 后端 ${payload.backend} · ${qq ? `QQ ${qq.width}×${qq.height}` : 'QQ 未找到'}`)
  } catch (error) { toast(error.message, true) }
}

async function testConnection() {
  const backend = $('backend').value
  if (backend === 'builtin' || backend === 'websocket') {
    toast(backend === 'builtin' ? '内置模型不联网，不需要测试连接。' : 'WebSocket 模式不调用 LLM，不需要测试连接。')
    return
  }
  const ok = confirm('会向填写的服务器发送一次请求，可能消耗 token，是否继续？')
  if (!ok) return
  try {
    $('btn-test').disabled = true
    // 用当前表单值测试：未保存的切换/填写（例如从内置模型切到 Ollama 或自定义）也要生效。
    const payload = await api('/api/test', { method: 'POST', body: JSON.stringify(collect()) })
    toast(`连接成功：${payload.reply || '(空回复)'}`)
  } catch (error) {
    toast(`连接失败：${error.message}`, true)
  } finally {
    toggleBackend()
  }
}

function switchPage(page) {
  for (const item of $$('.nav-item')) {
    const selected = item.dataset.page === page
    item.classList.toggle('selected', selected)
    if (selected) item.setAttribute('aria-current', 'page')
    else item.removeAttribute('aria-current')
  }
  for (const section of $$('.page')) section.classList.toggle('selected', section.dataset.page === page)
  window.location.hash = page
}

function initTheme() {
  const urlTheme = new URLSearchParams(window.location.search).get('theme')
  const saved = urlTheme || localStorage.getItem('qqpilot-theme')
  const preferred = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  document.documentElement.dataset.theme = saved === 'dark' || saved === 'light' ? saved : preferred
  $('btn-theme').textContent = document.documentElement.dataset.theme === 'dark' ? '☀' : '◐'
}

function toggleTheme() {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
  document.documentElement.dataset.theme = next
  localStorage.setItem('qqpilot-theme', next)
  $('btn-theme').textContent = next === 'dark' ? '☀' : '◐'
}

function bind() {
  for (const item of $$('.nav-item')) item.addEventListener('click', () => switchPage(item.dataset.page))
  $('backend').addEventListener('change', toggleBackend)
  $('api-key-env').addEventListener('change', toggleBackend)
  for (const id of ['btn-save', 'btn-save-2']) $(id).addEventListener('click', saveConfig)
  for (const id of ['btn-start', 'btn-start-2']) $(id).addEventListener('click', startBot)
  for (const id of ['btn-stop', 'btn-stop-2']) $(id).addEventListener('click', stopBot)
  $('btn-reset-token').addEventListener('click', resetTokens)
  $('btn-check').addEventListener('click', checkEnv)
  $('btn-log').addEventListener('click', refreshLog)
  $('btn-test').addEventListener('click', testConnection)
  $('btn-update').addEventListener('click', checkUpdate)
  $('btn-theme').addEventListener('click', toggleTheme)
}

async function main() {
  initTheme()
  bind()
  const hash = window.location.hash.replace('#', '')
  if ($$('.nav-item').some((item) => item.dataset.page === hash)) switchPage(hash)
  if (window.__BOOT__) {
    try { applyConfig(window.__BOOT__) } catch (error) { toast(error.message, true) }
  }
  try { await loadConfig() } catch (error) { toast(error.message, true) }
  await refreshStatus()
  await refreshLog()
  setInterval(refreshStatus, 2500)
  setInterval(refreshLog, 5000)
}

main()
