import assert from 'node:assert/strict'
import test from 'node:test'
import { isNewer, parseRelease } from '../src/update.js'

test('版本比较忽略 v 和后缀', () => {
  assert.equal(isNewer('v1.6.0', '1.5.21'), true)
  assert.equal(isNewer('1.5.21r', '1.5.21'), false)
  assert.equal(isNewer('Test', '0.0.1'), false)
})

test('解析 GitHub release 并挑选架构资源', () => {
  const release = parseRelease(JSON.stringify({
    name: '1.2.3',
    html_url: 'https://example.com/release',
    body: 'notes',
    assets: [
      { name: 'x64.zip', browser_download_url: 'https://example.com/x64.zip' },
      { name: 'arm64.zip', browser_download_url: 'https://example.com/arm64.zip' }
    ]
  }))
  assert.ok(release !== null)
  assert.equal(release.version, '1.2.3')
  assert.equal(release.htmlUrl, 'https://example.com/release')
  assert.equal(release.assetUrl, process.arch === 'arm64' ? 'https://example.com/arm64.zip' : 'https://example.com/x64.zip')
})
