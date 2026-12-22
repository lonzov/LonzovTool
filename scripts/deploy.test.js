import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import http from 'node:http'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { activateRemote } from './deploy.js'
import {
  DEFAULT_HEALTH_ATTEMPTS,
  DEFAULT_HEALTH_URL,
  HEALTH_CACHE_BUSTER_PARAM,
  HEALTH_REQUEST_BUDGET,
  HEALTH_RETRY_DELAY_MS,
  HEALTH_STATUS_MARKER,
  MAX_HEALTH_ATTEMPTS,
  appendCacheBuster,
  assertHealthUrl,
  buildCurlCommand,
  buildResolveTarget,
  collectCriticalFiles,
  distRelativePath,
  evaluateAssetHealth,
  evaluateHtmlHealth,
  evaluateSwHealth,
  extractCacheVersion,
  extractEntryAssets,
  isOriginProbeUnavailable,
  parseCurlResponse,
  parseSha256sumOutput,
  planDeployFailure,
  resolveHealthAssetUrl,
  shellQuote,
  verifyCriticalFileHashes,
  verifyFrontendHealth,
  verifySingleSha256,
} from './deploy-health.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const TEST_VERBOSE = Boolean(process.env.DEPLOY_TEST_VERBOSE)
let savedConsole = null

// 部署编排的 mock 测试会触发脚本日志，默认收口以免刷屏；DEPLOY_TEST_VERBOSE=1 可恢复
beforeEach(() => {
  if (TEST_VERBOSE) return
  savedConsole = { log: console.log, error: console.error }
  console.log = () => {}
  console.error = () => {}
})

afterEach(() => {
  if (!savedConsole) return
  console.log = savedConsole.log
  console.error = savedConsole.error
  savedConsole = null
})

const ASSETS = {
  script: '/assets/js/app-D8FCFcIA.js',
  style: '/assets/css/app-g1eCeFCK.css',
}
const GOOD_HTML = [
  '<!DOCTYPE html><html><head>',
  '<link rel="modulepreload" crossorigin href="/assets/js/vicons-fluent-BHy9slK_.js">',
  '<link rel="stylesheet" crossorigin href="/assets/css/app-g1eCeFCK.css">',
  '<link rel="stylesheet" href="/assets/css/ShareModal-BZ4Q2q1C.css">',
  '<script type="module" crossorigin src="/assets/js/app-D8FCFcIA.js"></script>',
  '</head><body></body></html>',
].join('')
const GOOD_SW = `const CACHE_VERSION = '3.7.5.16'\nconst CACHE_NAME = \`lt-v3-\${CACHE_VERSION}\`\n`

function markUnavailable(error) {
  error.unavailable = true
  return error
}

function createHealthMock({
  html = GOOD_HTML,
  sw = GOOD_SW,
  htmlStatus = 200,
  jsStatus = 200,
  cssStatus = 200,
  swStatus = 200,
  htmlSequence = null,
  unavailableAt = null,
} = {}) {
  const calls = []
  let htmlIndex = 0
  return {
    calls,
    async fetchText(url) {
      calls.push(url)
      if (unavailableAt === 'html') throw markUnavailable(new Error('未安装 curl'))
      if (url.includes('/sw.js')) {
        if (unavailableAt === 'sw') throw markUnavailable(new Error('SSH 命令执行失败'))
        return { status: swStatus, body: sw }
      }
      const next = htmlSequence?.[htmlIndex]
      htmlIndex += 1
      if (next) return next
      return { status: htmlStatus, body: html }
    },
    async fetchStatus(url) {
      calls.push(url)
      if (unavailableAt === 'asset') throw markUnavailable(new Error('SSH 命令执行失败'))
      return { status: url.includes('/css/') ? cssStatus : jsStatus }
    },
  }
}

async function runHealth(mock, overrides = {}) {
  const sleeps = []
  const logs = []
  const result = await verifyFrontendHealth({
    label: '公网',
    healthUrl: DEFAULT_HEALTH_URL,
    assets: ASSETS,
    localSwVersion: '3.7.5.16',
    fetchText: mock.fetchText,
    fetchStatus: mock.fetchStatus,
    sleep: async (ms) => {
      sleeps.push(ms)
    },
    log: (line) => logs.push(line),
    ...overrides,
  })
  return { result, sleeps, logs }
}

test('常量：默认尝试次数与请求预算低于 Cloudflare 限流阈值', () => {
  assert.equal(DEFAULT_HEALTH_URL, 'https://tool.lonzov.top/')
  assert.equal(DEFAULT_HEALTH_ATTEMPTS, 3)
  assert.equal(HEALTH_RETRY_DELAY_MS, 3000)
  assert.ok(HEALTH_RETRY_DELAY_MS >= 2000 && HEALTH_RETRY_DELAY_MS <= 5000)
  assert.ok(MAX_HEALTH_ATTEMPTS * 4 <= HEALTH_REQUEST_BUDGET)
  assert.ok(HEALTH_REQUEST_BUDGET < 20)
})

test('parseSha256sumOutput：解析文本/二进制输出与 CRLF', () => {
  const a = 'a'.repeat(64)
  const b = 'b'.repeat(64)
  const c = 'c'.repeat(64)
  const hashes = parseSha256sumOutput(
    `${a}  index.html\r\n${b} *assets/js/app-abc.js\n${c}  ./assets/css/app-abc.css\n`,
  )
  assert.equal(hashes.get('index.html'), a)
  assert.equal(hashes.get('assets/js/app-abc.js'), b)
  assert.equal(hashes.get('assets/css/app-abc.css'), c)
  assert.throws(() => parseSha256sumOutput('not-a-hash  index.html'), /无法解析 sha256sum 输出/)
})

test('verifySingleSha256：上传归档哈希比对与错误原因', () => {
  const local = 'a'.repeat(64)
  const remote = 'b'.repeat(64)
  assert.deepEqual(verifySingleSha256({ expectedHash: local, output: `${local}  /site/dist.7z.tmp\n` }), {
    ok: true,
    actual: local,
  })
  const mismatch = verifySingleSha256({ expectedHash: local, output: `${remote}  /site/dist.7z.tmp\n` })
  assert.equal(mismatch.ok, false)
  assert.equal(mismatch.actual, remote)
  assert.match(mismatch.reason, /SHA-256 不一致（本地 a{64}，远端 b{64}）/)
  assert.match(verifySingleSha256({ expectedHash: local, output: '' }).reason, /未返回 SHA-256 值/)
  assert.match(verifySingleSha256({ expectedHash: local, output: 'garbage' }).reason, /无法解析远端 SHA-256 输出/)
})

test('verifyCriticalFileHashes：解压后关键文件缺漏/不一致分别列出', () => {
  const a = 'a'.repeat(64)
  const b = 'b'.repeat(64)
  const expected = [
    { path: 'index.html', sha256: a },
    { path: 'sw.js', sha256: b },
  ]
  assert.deepEqual(
    verifyCriticalFileHashes({
      expected,
      output: `${a}  index.html\n${b}  sw.js\n`,
    }),
    { ok: true },
  )

  const missingAndMismatch = verifyCriticalFileHashes({
    expected,
    output: `${'c'.repeat(64)}  index.html\n`,
  })
  assert.equal(missingAndMismatch.ok, false)
  assert.match(missingAndMismatch.reason, /缺少关键文件 sw\.js/)
  assert.match(missingAndMismatch.reason, /index\.html 哈希不一致（本地 a{64}，远端 c{64}）/)
  assert.match(
    verifyCriticalFileHashes({ expected, output: 'bad output' }).reason,
    /无法解析解压后关键文件哈希/,
  )
})

test('extractEntryAssets：选主入口 JS/CSS，忽略预加载与懒加载样式', () => {
  const assets = extractEntryAssets(GOOD_HTML)
  assert.equal(assets.script, ASSETS.script)
  assert.equal(assets.style, ASSETS.style)
  assert.deepEqual(assets.scripts, [ASSETS.script])
  assert.deepEqual(assets.styles, [
    '/assets/css/app-g1eCeFCK.css',
    '/assets/css/ShareModal-BZ4Q2q1C.css',
  ])

  const singleQuoted = extractEntryAssets(
    `<script src='/assets/js/entry.js'></script><link href='/assets/css/main.css' rel='stylesheet'>`,
  )
  assert.equal(singleQuoted.script, '/assets/js/entry.js')
  assert.equal(singleQuoted.style, '/assets/css/main.css')

  const empty = extractEntryAssets('<html><body>no assets</body></html>')
  assert.equal(empty.script, null)
  assert.equal(empty.style, null)
})

test('extractCacheVersion：兼容未压缩与压缩后的 sw.js', () => {
  assert.equal(extractCacheVersion("const CACHE_VERSION = '3.7.5.16'"), '3.7.5.16')
  assert.equal(
    extractCacheVersion('const CACHE_VERSION="3.7.5.16",CACHE_NAME="lt-v3-3.7.5.16"'),
    '3.7.5.16',
  )
  assert.equal(extractCacheVersion('const OTHER_CACHE_VERSION = "1.0.0"'), null)
  assert.equal(extractCacheVersion(''), null)
})

test('distRelativePath / collectCriticalFiles：关键文件清单与路径安全', () => {
  assert.equal(distRelativePath('/assets/js/app-abc.js?v=1'), 'assets/js/app-abc.js')
  assert.equal(distRelativePath('assets/css/app.css'), 'assets/css/app.css')
  assert.throws(() => distRelativePath('https://cdn.example.com/app.js'), /站内路径/)
  assert.throws(() => distRelativePath('/assets/..%2f..%2fsecret'), /非法/)
  assert.throws(() => distRelativePath('/assets/..%5c..%5csecret'), /非法/)
  assert.throws(() => distRelativePath(''), /为空/)

  assert.deepEqual(collectCriticalFiles(ASSETS), [
    'index.html',
    'sw.js',
    'assets/js/app-D8FCFcIA.js',
    'assets/css/app-g1eCeFCK.css',
  ])
  assert.deepEqual(collectCriticalFiles({ script: '/sw.js', style: '/index.html' }), [
    'index.html',
    'sw.js',
  ])
  assert.throws(() => collectCriticalFiles({ script: '/assets/js/app.js' }), /主入口 CSS/)
  assert.throws(() => collectCriticalFiles({ style: '/assets/css/app.css' }), /主入口 JS/)
})

test('evaluateHtmlHealth：状态码、入口 JS 与 CSS 必须匹配', () => {
  assert.deepEqual(evaluateHtmlHealth({ status: 200, html: GOOD_HTML, assets: ASSETS }), { ok: true })
  assert.match(
    evaluateHtmlHealth({ status: 500, html: GOOD_HTML, assets: ASSETS }).reason,
    /状态码 500/,
  )
  assert.match(
    evaluateHtmlHealth({ status: 200, html: '<html>old</html>', assets: ASSETS }).reason,
    /app-D8FCFcIA\.js.*app-g1eCeFCK\.css/,
  )
  assert.match(
    evaluateHtmlHealth({
      status: 200,
      html: `<script type="module" src="${ASSETS.script}"></script>`,
      assets: ASSETS,
    }).reason,
    /app-g1eCeFCK\.css/,
  )
  assert.equal(
    evaluateHtmlHealth({
      status: 200,
      html: `<script type="module" src="${ASSETS.script}"></script>`,
      assets: { script: ASSETS.script },
    }).ok,
    true,
  )
})

test('evaluateAssetHealth / evaluateSwHealth：资源与 SW 版本判定', () => {
  assert.deepEqual(evaluateAssetHealth({ label: '主入口 JS', status: 200 }), { ok: true })
  assert.match(evaluateAssetHealth({ label: '主入口 JS', status: 404 }).reason, /主入口 JS.*404/)

  assert.deepEqual(
    evaluateSwHealth({ status: 200, body: GOOD_SW, localVersion: '3.7.5.16' }),
    { ok: true, remoteVersion: '3.7.5.16' },
  )
  assert.match(
    evaluateSwHealth({ status: 200, body: "CACHE_VERSION='3.6.0'", localVersion: '3.7.5.16' }).reason,
    /不一致.*本地 3\.7\.5\.16.*远端 3\.6\.0/,
  )
  assert.match(
    evaluateSwHealth({ status: 200, body: 'no version', localVersion: '3.7.5.16' }).reason,
    /未解析到 CACHE_VERSION/,
  )
  assert.match(
    evaluateSwHealth({ status: 503, body: GOOD_SW, localVersion: '3.7.5.16' }).reason,
    /状态码 503/,
  )
})

test('isOriginProbeUnavailable：curl 缺失/SSH 失败才降级，请求错误按源站失败处理', () => {
  assert.equal(isOriginProbeUnavailable({ code: 127, stderr: 'sh: 1: curl: not found' }), true)
  assert.equal(isOriginProbeUnavailable({ code: 126, stderr: 'Permission denied' }), true)
  assert.equal(isOriginProbeUnavailable({ code: 255, stderr: '' }), true)
  assert.equal(isOriginProbeUnavailable({ code: null, stderr: '' }), true)
  assert.equal(isOriginProbeUnavailable({ signal: 'SIGTERM', code: 0 }), true)
  assert.equal(isOriginProbeUnavailable({ code: 1, stderr: 'bash: curl: command not found' }), true)
  assert.equal(isOriginProbeUnavailable({ code: 7, stderr: 'curl: (7) Failed to connect' }), false)
  assert.equal(isOriginProbeUnavailable({ code: 28, stderr: 'curl: (28) Operation timed out' }), false)
  assert.equal(isOriginProbeUnavailable({ code: 0, stderr: '' }), false)
})

test('buildCurlCommand / parseCurlResponse / shellQuote：源站探测命令与响应解析', () => {
  const url = 'https://tool.lonzov.top/sw.js?__deploy_check=abc'
  const command = buildCurlCommand({
    url,
    resolveTarget: 'tool.lonzov.top:443:127.0.0.1',
    statusOnly: true,
  })
  assert.match(command, /^curl -k -sS -L --max-redirs 3 --max-time 10 --connect-timeout 5 /)
  assert.ok(command.includes("--resolve 'tool.lonzov.top:443:127.0.0.1'"))
  assert.ok(command.includes("-o /dev/null"))
  assert.ok(command.includes("'Cache-Control: no-cache'"))
  assert.ok(command.includes(`'${url}'`))
  assert.ok(command.includes(HEALTH_STATUS_MARKER))

  const textCommand = buildCurlCommand({ url, resolveTarget: null })
  assert.ok(!textCommand.includes('--resolve'))
  assert.ok(!textCommand.includes('-o /dev/null'))

  assert.equal(shellQuote("a'b c"), `'a'\\''b c'`)

  const parsed = parseCurlResponse(`<html>body\n${HEALTH_STATUS_MARKER}:500</html>\n${HEALTH_STATUS_MARKER}200\n`)
  assert.equal(parsed.status, 200)
  assert.equal(parsed.body, `<html>body\n${HEALTH_STATUS_MARKER}:500</html>\n`)
  assert.throws(() => parseCurlResponse('no marker'), /缺少 HTTP 状态标记/)
  assert.throws(() => parseCurlResponse(`${HEALTH_STATUS_MARKER}oops`), /无法解析 HTTP 状态码/)
})

test('URL 工具：防缓存参数、资源 URL、源站解析目标与前端边界', () => {
  const withQuery = appendCacheBuster('https://tool.lonzov.top/?a=1', '123')
  const url = new URL(withQuery)
  assert.equal(url.searchParams.get('a'), '1')
  assert.equal(url.searchParams.get(HEALTH_CACHE_BUSTER_PARAM), '123')

  const assetUrl = new URL(resolveHealthAssetUrl(DEFAULT_HEALTH_URL, '/assets/js/app-a.js', 't'))
  assert.equal(assetUrl.origin, 'https://tool.lonzov.top')
  assert.equal(assetUrl.pathname, '/assets/js/app-a.js')
  assert.equal(assetUrl.searchParams.get(HEALTH_CACHE_BUSTER_PARAM), 't')

  assert.equal(buildResolveTarget('https://tool.lonzov.top/', '127.0.0.1'), 'tool.lonzov.top:443:127.0.0.1')
  assert.equal(buildResolveTarget('http://example.com:8080/path', '10.0.0.2'), 'example.com:8080:10.0.0.2')
  assert.equal(buildResolveTarget('https://example.com/', '::1'), 'example.com:443:[::1]')

  assert.equal(assertHealthUrl('https://tool.lonzov.top/').hostname, 'tool.lonzov.top')
  assert.throws(() => assertHealthUrl('ftp://tool.lonzov.top/'), /只支持 http\/https/)
  assert.throws(() => assertHealthUrl('not a url'), /不是合法 URL/)
  assert.throws(() => assertHealthUrl('https://tool.lonzov.top/api/health'), /只校验前端/)
})

test('planDeployFailure：失败处置矩阵', () => {
  for (const stage of ['upload', 'prepare']) {
    const plan = planDeployFailure({ stage, hasOld: true })
    assert.equal(plan.action, 'abort')
    assert.equal(plan.rollback, false)
    assert.equal(plan.keepNew, false)
    assert.equal(plan.exitCode, 1)
  }

  for (const stage of ['switch', 'permissions', 'afterCmd', 'originHealth']) {
    const withOld = planDeployFailure({ stage, hasOld: true })
    assert.equal(withOld.action, 'rollback')
    assert.equal(withOld.rollback, true)
    assert.equal(withOld.keepNew, true)
    assert.equal(withOld.removeOld, false)
    assert.equal(withOld.exitCode, 1)

    const firstDeploy = planDeployFailure({ stage, hasOld: false })
    assert.equal(firstDeploy.action, 'keep-new-error')
    assert.equal(firstDeploy.rollback, false)
    assert.equal(firstDeploy.keepNew, true)
    assert.equal(firstDeploy.exitCode, 1)
  }

  const publicWithOrigin = planDeployFailure({
    stage: 'publicHealth',
    hasOld: true,
    originVerified: true,
  })
  assert.equal(publicWithOrigin.action, 'warn-keep')
  assert.equal(publicWithOrigin.rollback, false)
  assert.equal(publicWithOrigin.keepNew, true)
  assert.equal(publicWithOrigin.keepOld, true)
  assert.equal(publicWithOrigin.removeOld, false)
  assert.equal(publicWithOrigin.exitCode, 1)

  assert.equal(
    planDeployFailure({ stage: 'publicHealth', hasOld: false, originVerified: true }).action,
    'warn-keep',
  )
  assert.equal(
    planDeployFailure({ stage: 'publicHealth', hasOld: true, originVerified: false }).action,
    'rollback',
  )
  assert.equal(
    planDeployFailure({ stage: 'publicHealth', hasOld: false, originVerified: false }).action,
    'keep-new-error',
  )
  assert.throws(() => planDeployFailure({ stage: 'unknown' }), /未知的部署失败阶段/)
})

test('verifyFrontendHealth：一次通过时按 HTML→JS→CSS→SW 顺序请求并带防缓存参数', async () => {
  const mock = createHealthMock()
  const { result, sleeps, logs } = await runHealth(mock)
  assert.equal(result.ok, true)
  assert.equal(result.unavailable, false)
  assert.equal(result.attempts, 1)
  assert.equal(result.requests, 4)
  assert.equal(mock.calls.length, 4)
  assert.deepEqual(sleeps, [])
  assert.deepEqual(logs, [])
  for (const call of mock.calls) {
    const url = new URL(call)
    assert.equal(url.origin, 'https://tool.lonzov.top')
    assert.ok(url.searchParams.get(HEALTH_CACHE_BUSTER_PARAM))
  }
  assert.equal(new URL(mock.calls[0]).pathname, '/')
  assert.equal(new URL(mock.calls[1]).pathname, ASSETS.script)
  assert.equal(new URL(mock.calls[2]).pathname, ASSETS.style)
  assert.equal(new URL(mock.calls[3]).pathname, '/sw.js')
})

test('verifyFrontendHealth：首次 HTML 缺少新资源，重试后通过', async () => {
  const mock = createHealthMock({
    htmlSequence: [{ status: 200, body: '<html><body>旧版本</body></html>' }],
  })
  const { result, sleeps, logs } = await runHealth(mock)
  assert.equal(result.ok, true)
  assert.equal(result.attempts, 2)
  assert.equal(result.requests, 5)
  assert.deepEqual(sleeps, [HEALTH_RETRY_DELAY_MS])
  assert.equal(logs.length, 1)
  assert.match(logs[0], /第 1\/3 次未通过.*HTML 未包含当前入口资源/)
})

test('verifyFrontendHealth：SW 版本不一致重试 3 次后失败，公网请求数为 12', async () => {
  const mock = createHealthMock({ sw: "const CACHE_VERSION='3.6.0'" })
  const { result, sleeps, logs } = await runHealth(mock)
  assert.equal(result.ok, false)
  assert.equal(result.unavailable, false)
  assert.equal(result.attempts, 3)
  assert.equal(result.requests, 12)
  assert.equal(mock.calls.length, 12)
  assert.ok(result.requests <= HEALTH_REQUEST_BUDGET)
  assert.deepEqual(sleeps, [HEALTH_RETRY_DELAY_MS, HEALTH_RETRY_DELAY_MS])
  assert.equal(logs.length, 2)
  assert.match(result.reason, /CACHE_VERSION 不一致/)
})

test('verifyFrontendHealth：attempts 被限制在 MAX_HEALTH_ATTEMPTS，请求数仍低于预算', async () => {
  const mock = createHealthMock({ sw: "const CACHE_VERSION='3.6.0'" })
  const { result, sleeps } = await runHealth(mock, { attempts: 99 })
  assert.equal(result.ok, false)
  assert.equal(result.attempts, MAX_HEALTH_ATTEMPTS)
  assert.equal(result.requests, MAX_HEALTH_ATTEMPTS * 4)
  assert.ok(result.requests <= HEALTH_REQUEST_BUDGET)
  assert.ok(result.requests < 20)
  assert.equal(sleeps.length, MAX_HEALTH_ATTEMPTS - 1)
})

test('verifyFrontendHealth：资源 404 与 HTML 非 200 均会重试并失败', async () => {
  const js404 = createHealthMock({ jsStatus: 404 })
  const jsResult = await runHealth(js404)
  assert.equal(jsResult.result.ok, false)
  assert.equal(jsResult.result.requests, 6)
  assert.match(jsResult.result.reason, /主入口 JS 响应状态码 404/)

  const html500 = createHealthMock({ htmlStatus: 500 })
  const htmlResult = await runHealth(html500)
  assert.equal(htmlResult.result.ok, false)
  assert.equal(htmlResult.result.requests, 3)
  assert.match(htmlResult.result.reason, /HTML 响应状态码 500/)
})

test('verifyFrontendHealth：源站 curl 不可用立即降级，不重试不记失败', async () => {
  const missingCurl = createHealthMock({ unavailableAt: 'html' })
  const first = await runHealth(missingCurl)
  assert.equal(first.result.ok, false)
  assert.equal(first.result.unavailable, true)
  assert.equal(first.result.attempts, 1)
  assert.equal(first.result.requests, 1)
  assert.deepEqual(first.sleeps, [])
  assert.deepEqual(first.logs, [])
  assert.match(first.result.reason, /未安装 curl/)

  const sshBroken = createHealthMock({ unavailableAt: 'sw' })
  const second = await runHealth(sshBroken)
  assert.equal(second.result.unavailable, true)
  assert.equal(second.result.attempts, 1)
  assert.equal(second.result.requests, 4)
  assert.deepEqual(second.sleeps, [])
})

test('verifyFrontendHealth：无 CSS 资源时只请求 HTML、JS、SW', async () => {
  const mock = createHealthMock({
    html: `<script type="module" src="${ASSETS.script}"></script>`,
  })
  const { result } = await runHealth(mock, {
    assets: { script: ASSETS.script },
    localSwVersion: '3.7.5.16',
  })
  assert.equal(result.ok, true)
  assert.equal(result.requests, 3)
})

test('本地 dist 集成：当前构建产物可提取入口资源、CACHE_VERSION 且关键文件存在', {
  skip: !existsSync(join(ROOT, 'dist', 'index.html')) || !existsSync(join(ROOT, 'dist', 'sw.js')),
}, () => {
  const assets = extractEntryAssets(readFileSync(join(ROOT, 'dist', 'index.html'), 'utf-8'))
  assert.match(assets.script, /^\/assets\/js\/.+\.js$/)
  assert.match(assets.style, /^\/assets\/css\/.+\.css$/)
  assert.ok(extractCacheVersion(readFileSync(join(ROOT, 'dist', 'sw.js'), 'utf-8')))
  for (const file of collectCriticalFiles(assets)) {
    assert.ok(existsSync(join(ROOT, 'dist', ...file.split('/'))), `缺少 ${file}`)
  }
})

// ── 远端切换/回滚编排（mock SSH + 本地健康检查服务） ──────────────

const REMOTE_ASSETS = {
  script: '/assets/js/app-test.js',
  style: '/assets/css/app-test.css',
}
const REMOTE_HTML = `<script type="module" src="${REMOTE_ASSETS.script}"></script><link rel="stylesheet" href="${REMOTE_ASSETS.style}">`
const REMOTE_SW = "const CACHE_VERSION='1.0.0'"
const REMOTE_LOCAL = { assets: REMOTE_ASSETS, localSwVersion: '1.0.0' }
const REMOTE_DEPLOY = { id: '20260101-000000', archiveName: 'dist-test.7z' }
const REMOTE_PATHS = {
  archivePath: '/site/archives/dist-test.7z',
  distPath: '/site/dist',
  newPath: '/site/dist-new',
  oldPath: '/site/dist-old',
}
const FAILED_PATH = '/site/dist-failed-20260101-000000'
const UNREACHABLE_URL = 'http://127.0.0.1:1/'

function quotedArgs(command) {
  return [...command.matchAll(/'([^']*)'/g)].map(match => match[1])
}

function createFakeSsh({
  state = {},
  origin = {},
  afterCmdResult = { code: 0, stdout: '', stderr: '' },
  failSwitch = false,
  failPermissions = false,
} = {}) {
  const dirs = new Map(Object.entries(state))
  const calls = []
  const ok = (stdout = '') => ({ code: 0, stdout, stderr: '', signal: null })
  const fail = (code, stderr) => ({ code, stdout: '', stderr, signal: null })

  async function execCommand(command) {
    calls.push(command)
    if (command.startsWith('curl ')) {
      if (origin.mode === 'unavailable') return fail(127, 'sh: 1: curl: not found')
      if (origin.mode === 'connect-error') return fail(7, 'curl: (7) Failed to connect')
      const target = new URL(quotedArgs(command).at(-1))
      const statusOnly = command.includes('-o /dev/null')
      let status = 200
      let body
      if (target.pathname === '/sw.js') body = origin.sw ?? REMOTE_SW
      else if (target.pathname.startsWith('/assets/')) {
        status = origin.assetStatus ?? 200
        body = 'asset'
      } else {
        status = origin.htmlStatus ?? 200
        body = origin.html ?? REMOTE_HTML
      }
      if (statusOnly) return ok(`\n${HEALTH_STATUS_MARKER}${status}\n`)
      return ok(`${body}\n${HEALTH_STATUS_MARKER}${status}\n`)
    }
    if (command.startsWith('test -d ')) {
      return ok(dirs.has(quotedArgs(command)[0]) ? 'yes' : 'no')
    }
    if (command.startsWith('rm -rf ')) {
      const path = quotedArgs(command)[0]
      for (const key of Array.from(dirs.keys())) {
        if (key === path || key.startsWith(`${path}/`)) dirs.delete(key)
      }
      return ok()
    }
    if (command.startsWith('mv ')) {
      const [src, dst] = quotedArgs(command)
      if (failSwitch && src === REMOTE_PATHS.newPath) return fail(1, 'simulated switch failure')
      if (!dirs.has(src)) return fail(1, `mv: cannot stat '${src}'`)
      dirs.set(dst, dirs.get(src))
      dirs.delete(src)
      return ok()
    }
    if (command.startsWith('chown ') || command.startsWith('find ')) {
      if (failPermissions) return fail(1, 'simulated permission failure')
      return ok()
    }
    if (command === 'reload-nginx') return afterCmdResult
    return fail(127, `unsupported fake command: ${command}`)
  }

  return { dirs, calls, execCommand, dispose() {} }
}

function remoteConfig(healthUrl, overrides = {}) {
  return {
    sitePath: '/site',
    distName: 'dist',
    owner: '',
    afterCmd: '',
    healthUrl,
    healthOriginCheck: true,
    healthOriginIp: '127.0.0.1',
    healthRetries: 1,
    ...overrides,
  }
}

async function createPublicServer(state = {}) {
  const server = http.createServer((req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname
    if (path === '/sw.js') {
      res.writeHead(state.swStatus ?? 200)
      res.end(state.sw ?? REMOTE_SW)
      return
    }
    if (path.startsWith('/assets/')) {
      res.writeHead(state.assetStatus ?? 200)
      res.end('asset')
      return
    }
    res.writeHead(state.htmlStatus ?? 200)
    res.end(state.html ?? REMOTE_HTML)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${server.address().port}/`,
    close: () => new Promise(resolve => server.close(resolve)),
  }
}

async function withPublicServer(state, fn) {
  const server = await createPublicServer(state)
  try {
    return await fn(server)
  } finally {
    await server.close()
  }
}

test('activateRemote：成功部署时切换目录并在校验通过后删除 dist-old', async () => {
  await withPublicServer({}, async (server) => {
    const fake = createFakeSsh({
      state: { [REMOTE_PATHS.distPath]: 'old', [REMOTE_PATHS.newPath]: 'new' },
    })
    await activateRemote(fake, remoteConfig(server.url), REMOTE_DEPLOY, REMOTE_LOCAL, REMOTE_PATHS)
    assert.equal(fake.dirs.get(REMOTE_PATHS.distPath), 'new')
    assert.equal(fake.dirs.has(REMOTE_PATHS.oldPath), false)
    assert.equal(fake.dirs.has(FAILED_PATH), false)
    assert.equal(fake.dirs.has(REMOTE_PATHS.newPath), false)
    assert.ok(fake.calls.some(call => call.startsWith('curl ')))
  })
})

test('activateRemote：首次部署无 dist-old，健康检查通过', async () => {
  await withPublicServer({}, async (server) => {
    const fake = createFakeSsh({ state: { [REMOTE_PATHS.newPath]: 'new' } })
    await activateRemote(fake, remoteConfig(server.url), REMOTE_DEPLOY, REMOTE_LOCAL, REMOTE_PATHS)
    assert.equal(fake.dirs.get(REMOTE_PATHS.distPath), 'new')
    assert.equal(fake.dirs.has(REMOTE_PATHS.oldPath), false)
  })
})

test('activateRemote：DEPLOY_HEALTH_ORIGIN_URL 可单独指定源站探测地址', async () => {
  await withPublicServer({}, async (server) => {
    const fake = createFakeSsh({
      state: { [REMOTE_PATHS.distPath]: 'old', [REMOTE_PATHS.newPath]: 'new' },
    })
    await activateRemote(
      fake,
      remoteConfig(server.url, { healthOriginUrl: 'http://origin.example/' }),
      REMOTE_DEPLOY,
      REMOTE_LOCAL,
      REMOTE_PATHS,
    )
    const curlCalls = fake.calls.filter(call => call.startsWith('curl '))
    assert.equal(curlCalls.length, 4)
    assert.ok(curlCalls.every(call => call.includes("--resolve 'origin.example:80:127.0.0.1'")))
    assert.ok(curlCalls[0].includes("'http://origin.example/?__deploy_check="))
    assert.equal(fake.dirs.get(REMOTE_PATHS.distPath), 'new')
    assert.equal(fake.dirs.has(REMOTE_PATHS.oldPath), false)
  })
})

test('activateRemote：afterCmd 退出码非 0 时回滚并保留失败版本', async () => {
  const fake = createFakeSsh({
    state: { [REMOTE_PATHS.distPath]: 'old', [REMOTE_PATHS.newPath]: 'new' },
    afterCmdResult: { code: 2, stdout: '', stderr: 'reload failed' },
  })
  await assert.rejects(
    () =>
      activateRemote(
        fake,
        remoteConfig(UNREACHABLE_URL, { afterCmd: 'reload-nginx' }),
        REMOTE_DEPLOY,
        REMOTE_LOCAL,
        REMOTE_PATHS,
      ),
    /后置命令执行失败（退出码 2）.*已回滚到旧版本/,
  )
  assert.equal(fake.dirs.get(REMOTE_PATHS.distPath), 'old')
  assert.equal(fake.dirs.get(FAILED_PATH), 'new')
  assert.equal(fake.dirs.has(REMOTE_PATHS.oldPath), false)
  assert.equal(fake.calls.some(call => call.startsWith('curl ')), false)
})

test('activateRemote：首次部署 afterCmd 失败时保留新版并报错', async () => {
  const fake = createFakeSsh({
    state: { [REMOTE_PATHS.newPath]: 'new' },
    afterCmdResult: { code: 1, stdout: '', stderr: 'boom' },
  })
  await assert.rejects(
    () =>
      activateRemote(
        fake,
        remoteConfig(UNREACHABLE_URL, { afterCmd: 'reload-nginx' }),
        REMOTE_DEPLOY,
        REMOTE_LOCAL,
        REMOTE_PATHS,
      ),
    /没有可回滚的 dist-old.*已保留新版/,
  )
  assert.equal(fake.dirs.get(REMOTE_PATHS.distPath), 'new')
  assert.equal(fake.dirs.has(REMOTE_PATHS.oldPath), false)
  assert.equal(fake.dirs.has(FAILED_PATH), false)
})

test('activateRemote：权限修正失败时回滚', async () => {
  const fake = createFakeSsh({
    state: { [REMOTE_PATHS.distPath]: 'old', [REMOTE_PATHS.newPath]: 'new' },
    failPermissions: true,
  })
  await assert.rejects(
    () =>
      activateRemote(
        fake,
        remoteConfig(UNREACHABLE_URL, { owner: 'www:www' }),
        REMOTE_DEPLOY,
        REMOTE_LOCAL,
        REMOTE_PATHS,
      ),
    /修正目录属主失败.*已回滚到旧版本/,
  )
  assert.equal(fake.dirs.get(REMOTE_PATHS.distPath), 'old')
  assert.equal(fake.dirs.get(FAILED_PATH), 'new')
})

test('activateRemote：原子切换失败时恢复旧目录', async () => {
  const fake = createFakeSsh({
    state: { [REMOTE_PATHS.distPath]: 'old', [REMOTE_PATHS.newPath]: 'new' },
    failSwitch: true,
  })
  await assert.rejects(
    () =>
      activateRemote(
        fake,
        remoteConfig(UNREACHABLE_URL),
        REMOTE_DEPLOY,
        REMOTE_LOCAL,
        REMOTE_PATHS,
      ),
    /原子切换失败.*已恢复旧版本目录/,
  )
  assert.equal(fake.dirs.get(REMOTE_PATHS.distPath), 'old')
  assert.equal(fake.dirs.get(REMOTE_PATHS.newPath), 'new')
  assert.equal(fake.dirs.has(REMOTE_PATHS.oldPath), false)
})

test('activateRemote：源站请求失败（curl 已执行但连不上）时回滚，且不再探测公网', async () => {
  const fake = createFakeSsh({
    state: { [REMOTE_PATHS.distPath]: 'old', [REMOTE_PATHS.newPath]: 'new' },
    origin: { mode: 'connect-error' },
  })
  await assert.rejects(
    () =>
      activateRemote(
        fake,
        remoteConfig(UNREACHABLE_URL),
        REMOTE_DEPLOY,
        REMOTE_LOCAL,
        REMOTE_PATHS,
      ),
    /源站健康检查失败.*已回滚到旧版本/,
  )
  assert.equal(fake.dirs.get(REMOTE_PATHS.distPath), 'old')
  assert.equal(fake.dirs.get(FAILED_PATH), 'new')
  assert.equal(fake.calls.filter(call => call.startsWith('curl ')).length, 1)
})

test('activateRemote：源站内容不匹配时回滚', async () => {
  const fake = createFakeSsh({
    state: { [REMOTE_PATHS.distPath]: 'old', [REMOTE_PATHS.newPath]: 'new' },
    origin: { html: '<html>stale</html>' },
  })
  await assert.rejects(
    () =>
      activateRemote(
        fake,
        remoteConfig(UNREACHABLE_URL),
        REMOTE_DEPLOY,
        REMOTE_LOCAL,
        REMOTE_PATHS,
      ),
    /源站健康检查失败.*HTML 未包含当前入口资源.*已回滚到旧版本/,
  )
  assert.equal(fake.dirs.get(REMOTE_PATHS.distPath), 'old')
  assert.equal(fake.dirs.get(FAILED_PATH), 'new')
})

test('activateRemote：curl 不存在时降级为仅公网判定，公网通过则成功', async () => {
  await withPublicServer({}, async (server) => {
    const fake = createFakeSsh({
      state: { [REMOTE_PATHS.distPath]: 'old', [REMOTE_PATHS.newPath]: 'new' },
      origin: { mode: 'unavailable' },
    })
    await activateRemote(fake, remoteConfig(server.url), REMOTE_DEPLOY, REMOTE_LOCAL, REMOTE_PATHS)
    assert.equal(fake.dirs.get(REMOTE_PATHS.distPath), 'new')
    assert.equal(fake.dirs.has(REMOTE_PATHS.oldPath), false)
    assert.equal(fake.calls.filter(call => call.startsWith('curl ')).length, 1)
  })
})

test('activateRemote：curl 不可用且公网失败时，因源站未确认而回滚', async () => {
  await withPublicServer({ html: '<html>stale</html>' }, async (server) => {
    const fake = createFakeSsh({
      state: { [REMOTE_PATHS.distPath]: 'old', [REMOTE_PATHS.newPath]: 'new' },
      origin: { mode: 'unavailable' },
    })
    await assert.rejects(
      () =>
        activateRemote(fake, remoteConfig(server.url), REMOTE_DEPLOY, REMOTE_LOCAL, REMOTE_PATHS),
      /公网健康检查失败.*已回滚到旧版本/,
    )
    assert.equal(fake.dirs.get(REMOTE_PATHS.distPath), 'old')
    assert.equal(fake.dirs.get(FAILED_PATH), 'new')
  })
})

test('activateRemote：源站通过但公网失败，保留新版与 dist-old 并报错', async () => {
  await withPublicServer({ html: '<html>CF 缓存旧版本</html>' }, async (server) => {
    const fake = createFakeSsh({
      state: { [REMOTE_PATHS.distPath]: 'old', [REMOTE_PATHS.newPath]: 'new' },
    })
    await assert.rejects(
      () =>
        activateRemote(fake, remoteConfig(server.url), REMOTE_DEPLOY, REMOTE_LOCAL, REMOTE_PATHS),
      /公网健康检查失败（源站正常，已保留新版；旧版本保留在 \/site\/dist-old）/,
    )
    assert.equal(fake.dirs.get(REMOTE_PATHS.distPath), 'new')
    assert.equal(fake.dirs.get(REMOTE_PATHS.oldPath), 'old')
    assert.equal(fake.dirs.has(FAILED_PATH), false)
  })
})

test('activateRemote：首次部署源站通过但公网失败，保留新版并报错', async () => {
  await withPublicServer({ html: '<html>CF 缓存旧版本</html>' }, async (server) => {
    const fake = createFakeSsh({ state: { [REMOTE_PATHS.newPath]: 'new' } })
    await assert.rejects(
      () =>
        activateRemote(fake, remoteConfig(server.url), REMOTE_DEPLOY, REMOTE_LOCAL, REMOTE_PATHS),
      /公网健康检查失败（源站正常，已保留新版；首次部署无 dist-old）/,
    )
    assert.equal(fake.dirs.get(REMOTE_PATHS.distPath), 'new')
    assert.equal(fake.dirs.has(REMOTE_PATHS.oldPath), false)
  })
})

test('activateRemote：关闭源站校验后公网失败按回滚处理', async () => {
  await withPublicServer({ html: '<html>stale</html>' }, async (server) => {
    const fake = createFakeSsh({
      state: { [REMOTE_PATHS.distPath]: 'old', [REMOTE_PATHS.newPath]: 'new' },
    })
    await assert.rejects(
      () =>
        activateRemote(
          fake,
          remoteConfig(server.url, { healthOriginCheck: false }),
          REMOTE_DEPLOY,
          REMOTE_LOCAL,
          REMOTE_PATHS,
        ),
      /公网健康检查失败.*已回滚到旧版本/,
    )
    assert.equal(fake.dirs.get(REMOTE_PATHS.distPath), 'old')
    assert.equal(fake.dirs.get(FAILED_PATH), 'new')
    assert.equal(fake.calls.some(call => call.startsWith('curl ')), false)
  })
})
