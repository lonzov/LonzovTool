/**
 * 部署健康检查与失败处置的纯逻辑。
 * 不发起 HTTP/SSH 请求，网络与 SSH 探测由 scripts/deploy.js 注入，便于用 mock 覆盖请求预算和重试。
 */

export const DEFAULT_HEALTH_URL = 'https://tool.lonzov.top/'
export const HEALTH_CACHE_BUSTER_PARAM = '__deploy_check'
export const HEALTH_STATUS_MARKER = '__DEPLOY_HEALTH_STATUS__:'
export const HEALTH_HTTP_TIMEOUT_SECONDS = 10
export const HEALTH_HTTP_TIMEOUT_MS = HEALTH_HTTP_TIMEOUT_SECONDS * 1000
export const HEALTH_RETRY_DELAY_MS = 3000
export const DEFAULT_HEALTH_ATTEMPTS = 3
// 每次尝试最多 4 个请求（HTML、主 JS、主 CSS、sw.js）；4 次尝试最多 16 个，
// 低于 20 个/10 秒的预算，给 Cloudflare 每 10 秒 250 次/IP 的防火墙阈值留出足够余量
export const MAX_HEALTH_ATTEMPTS = 4
export const HEALTH_REQUEST_BUDGET = 16
export const CRITICAL_DIST_FILES = ['index.html', 'sw.js']

export function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`
}

export function assertHealthUrl(rawUrl) {
  let url
  try {
    url = new URL(String(rawUrl ?? '').trim())
  } catch {
    throw new Error(`DEPLOY_HEALTH_URL 不是合法 URL：${rawUrl}`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`DEPLOY_HEALTH_URL 只支持 http/https：${rawUrl}`)
  }
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
    throw new Error('部署健康检查只校验前端，DEPLOY_HEALTH_URL 不能指向后端接口')
  }
  return url
}

export function appendCacheBuster(rawUrl, token) {
  const url = new URL(rawUrl)
  url.searchParams.set(HEALTH_CACHE_BUSTER_PARAM, token)
  return url.toString()
}

export function resolveHealthAssetUrl(healthUrl, assetPath, token) {
  const url = new URL(assetPath, healthUrl)
  url.searchParams.set(HEALTH_CACHE_BUSTER_PARAM, token)
  return url.toString()
}

export function buildResolveTarget(healthUrl, ip) {
  const url = assertHealthUrl(healthUrl)
  const port = url.port || (url.protocol === 'https:' ? '443' : '80')
  const address = ip.includes(':') && !ip.startsWith('[') ? `[${ip}]` : ip
  return `${url.hostname}:${port}:${address}`
}

export function buildCurlCommand({
  url,
  resolveTarget,
  statusOnly = false,
  timeoutSeconds = HEALTH_HTTP_TIMEOUT_SECONDS,
}) {
  // 源站探测走 --resolve 直连并只比对内容；证书与域名有效性由公网校验覆盖，
  // 加 -k 避免源站使用自签/Cloudflare Origin 证书时误判为源站失败
  const parts = [
    'curl',
    '-k',
    '-sS',
    '-L',
    '--max-redirs',
    '3',
    '--max-time',
    String(timeoutSeconds),
    '--connect-timeout',
    '5',
    '-H',
    shellQuote('Cache-Control: no-cache'),
    '-H',
    shellQuote('Pragma: no-cache'),
  ]
  if (resolveTarget) parts.push('--resolve', shellQuote(resolveTarget))
  if (statusOnly) parts.push('-o', '/dev/null')
  parts.push('-w', shellQuote(`\n${HEALTH_STATUS_MARKER}%{http_code}\n`))
  parts.push(shellQuote(url))
  return parts.join(' ')
}

export function parseCurlResponse(output) {
  const raw = String(output ?? '')
  const markerIndex = raw.lastIndexOf(HEALTH_STATUS_MARKER)
  if (markerIndex < 0) throw new Error('curl 输出缺少 HTTP 状态标记')
  const statusMatch = /^(\d{3})/.exec(raw.slice(markerIndex + HEALTH_STATUS_MARKER.length))
  if (!statusMatch) throw new Error('curl 输出无法解析 HTTP 状态码')
  return { status: Number(statusMatch[1]), body: raw.slice(0, markerIndex) }
}

/**
 * curl 缺失或 SSH 命令本身无法执行属于部署环境不可用，调用方应降级为仅公网判定；
 * curl 已执行但连接/超时失败属于源站请求错误，按源站校验失败处理。
 */
export function isOriginProbeUnavailable({ code, signal, stderr } = {}) {
  if (signal) return true
  if (code === null || code === undefined) return true
  if (code === 126 || code === 127 || code === 255) return true
  const output = String(stderr ?? '')
  return /command not found|\bcurl\b[^\n]*\bnot found\b/i.test(output)
}

export function parseSha256sumOutput(output) {
  const hashes = new Map()
  for (const rawLine of String(output ?? '').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const match = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(line)
    if (!match) throw new Error(`无法解析 sha256sum 输出：${line.slice(0, 80)}`)
    hashes.set(match[2].trim().replace(/^\.\//, ''), match[1].toLowerCase())
  }
  return hashes
}

/** 校验上传后的单个归档哈希；解析失败也折算为校验失败，由调用方统一清理并终止 */
export function verifySingleSha256({ expectedHash, output }) {
  let hashes
  try {
    hashes = parseSha256sumOutput(output)
  } catch (err) {
    return { ok: false, reason: `无法解析远端 SHA-256 输出：${err.message}` }
  }
  const actual = [...hashes.values()][0]
  if (!actual) return { ok: false, reason: '远端未返回 SHA-256 值' }
  if (actual !== expectedHash) {
    return {
      ok: false,
      actual,
      reason: `上传文件 SHA-256 不一致（本地 ${expectedHash}，远端 ${actual}）`,
    }
  }
  return { ok: true, actual }
}

/** 对比解压后关键文件与本地哈希；缺文件与不一致分别列出，便于定位坏包 */
export function verifyCriticalFileHashes({ expected, output }) {
  let remoteHashes
  try {
    remoteHashes = parseSha256sumOutput(output)
  } catch (err) {
    return { ok: false, reason: `无法解析解压后关键文件哈希：${err.message}` }
  }
  const missing = []
  const mismatched = []
  for (const item of expected ?? []) {
    const actual = remoteHashes.get(item.path)
    if (!actual) {
      missing.push(item.path)
    } else if (actual !== item.sha256) {
      mismatched.push(`${item.path} 哈希不一致（本地 ${item.sha256}，远端 ${actual}）`)
    }
  }
  const problems = []
  if (missing.length) problems.push(`缺少关键文件 ${missing.join('、')}`)
  problems.push(...mismatched)
  if (problems.length) return { ok: false, reason: problems.join('；') }
  return { ok: true }
}

function decodeHtmlEntities(value) {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
}

function parseTagAttributes(tag) {
  const attrs = {}
  const inner = tag
    .replace(/^<\s*[a-zA-Z][a-zA-Z0-9:-]*/, '')
    .replace(/\/?\s*>$/, '')
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g
  let match
  while ((match = re.exec(inner))) {
    attrs[match[1].toLowerCase()] = decodeHtmlEntities(match[2] ?? match[3] ?? match[4] ?? '')
  }
  return attrs
}

/** 提取主入口 JS 与主 CSS：优先 module script / app-*.css，避免把预加载 chunk 当入口 */
export function extractEntryAssets(html) {
  const source = String(html ?? '')
  const scripts = []
  for (const tag of source.match(/<script\b[^>]*>/gi) ?? []) {
    const attrs = parseTagAttributes(tag)
    if (!attrs.src) continue
    scripts.push({
      src: attrs.src,
      isModule: (attrs.type || '').trim().toLowerCase() === 'module',
    })
  }
  const script =
    scripts.find(item => item.isModule && /\/assets\/js\/app-[^/]+\.js(?:\?.*)?$/.test(item.src))?.src ||
    scripts.find(item => item.isModule)?.src ||
    scripts.find(item => item.src.startsWith('/assets/'))?.src ||
    scripts[0]?.src ||
    null

  const styles = []
  for (const tag of source.match(/<link\b[^>]*>/gi) ?? []) {
    const attrs = parseTagAttributes(tag)
    if (!attrs.href) continue
    const rels = (attrs.rel || '').toLowerCase().split(/\s+/)
    if (!rels.includes('stylesheet')) continue
    styles.push(attrs.href)
  }
  const style =
    styles.find(href => /\/assets\/css\/app-[^/]+\.css(?:\?.*)?$/.test(href)) ||
    styles.find(href => href.startsWith('/assets/css/')) ||
    styles[0] ||
    null

  return { script, style, scripts: scripts.map(item => item.src), styles }
}

export function extractCacheVersion(source) {
  const match = /(?:^|[^\w$])CACHE_VERSION\s*=\s*(['"])([^'"]+)\1/.exec(String(source ?? ''))
  return match ? match[2] : null
}

export function distRelativePath(assetUrl) {
  if (typeof assetUrl !== 'string' || !assetUrl.trim()) throw new Error('入口资源路径为空')
  let url
  try {
    url = new URL(assetUrl, 'https://deploy-check.invalid')
  } catch {
    throw new Error(`无法解析入口资源路径：${assetUrl}`)
  }
  if (url.origin !== 'https://deploy-check.invalid') {
    throw new Error(`入口资源必须是站内路径：${assetUrl}`)
  }
  let pathname
  try {
    pathname = decodeURIComponent(url.pathname)
  } catch {
    throw new Error(`入口资源路径编码非法：${assetUrl}`)
  }
  const relative = pathname.replace(/^\/+/, '')
  if (!relative || relative.includes('\\') || relative.split('/').includes('..')) {
    throw new Error(`入口资源路径非法：${assetUrl}`)
  }
  return relative
}

export function collectCriticalFiles(assets = {}) {
  if (!assets.script) throw new Error('未从 dist/index.html 解析到主入口 JS')
  if (!assets.style) throw new Error('未从 dist/index.html 解析到主入口 CSS')
  return [...new Set([...CRITICAL_DIST_FILES, distRelativePath(assets.script), distRelativePath(assets.style)])]
}

export function evaluateHtmlHealth({ status, html, assets }) {
  if (status !== 200) return { ok: false, reason: `HTML 响应状态码 ${status}（期望 200）` }
  const body = String(html ?? '')
  const missing = []
  if (!assets?.script || !body.includes(assets.script)) missing.push(assets?.script || '主入口 JS')
  if (assets?.style && !body.includes(assets.style)) missing.push(assets.style)
  if (missing.length) return { ok: false, reason: `HTML 未包含当前入口资源：${missing.join('、')}` }
  return { ok: true }
}

export function evaluateAssetHealth({ label = '资源', status }) {
  if (status === 200) return { ok: true }
  return { ok: false, reason: `${label} 响应状态码 ${status}（期望 200）` }
}

export function evaluateSwHealth({ status, body, localVersion }) {
  if (status !== 200) return { ok: false, reason: `sw.js 响应状态码 ${status}（期望 200）` }
  if (!localVersion) return { ok: false, reason: '本地 sw.js 缺少 CACHE_VERSION' }
  const remoteVersion = extractCacheVersion(body)
  if (!remoteVersion) return { ok: false, reason: '远端 sw.js 未解析到 CACHE_VERSION' }
  if (remoteVersion !== localVersion) {
    return { ok: false, reason: `sw.js CACHE_VERSION 不一致（本地 ${localVersion}，远端 ${remoteVersion}）` }
  }
  return { ok: true, remoteVersion }
}

const PRE_SWITCH_STAGES = new Set(['upload', 'prepare'])
const POST_SWITCH_STAGES = new Set(['switch', 'permissions', 'afterCmd', 'originHealth'])

/**
 * 失败处置矩阵：
 * - 切换前失败：线上未变更，直接终止；
 * - 切换后失败：有 dist-old 则回滚并保留失败版本，首次部署无 dist-old 则保留新版并报错；
 * - 仅公网失败且源站已确认正确：保留新版与 dist-old，警告并以非 0 退出。
 */
export function planDeployFailure({ stage, hasOld = false, originVerified = false } = {}) {
  if (PRE_SWITCH_STAGES.has(stage)) {
    return {
      stage,
      action: 'abort',
      rollback: false,
      keepNew: false,
      keepOld: false,
      removeOld: false,
      exitCode: 1,
    }
  }
  if (stage === 'publicHealth' && originVerified) {
    return {
      stage,
      action: 'warn-keep',
      rollback: false,
      keepNew: true,
      keepOld: Boolean(hasOld),
      removeOld: false,
      exitCode: 1,
    }
  }
  if (POST_SWITCH_STAGES.has(stage) || stage === 'publicHealth') {
    if (hasOld) {
      return {
        stage,
        action: 'rollback',
        rollback: true,
        keepNew: true,
        keepOld: false,
        removeOld: false,
        exitCode: 1,
      }
    }
    return {
      stage,
      action: 'keep-new-error',
      rollback: false,
      keepNew: true,
      keepOld: false,
      removeOld: false,
      exitCode: 1,
    }
  }
  throw new Error(`未知的部署失败阶段：${stage}`)
}

function defaultSleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * 校验一个目标（公网或源站）的前端健康状态。
 * 每次尝试依次请求 HTML、主 JS、主 CSS、sw.js；任一步失败即进入下一次尝试。
 * transport 抛出带 unavailable 标记的错误时立即返回，交由调用方降级为仅公网判定。
 */
export async function verifyFrontendHealth({
  label = '健康检查',
  healthUrl,
  assets,
  localSwVersion,
  attempts = DEFAULT_HEALTH_ATTEMPTS,
  retryDelayMs = HEALTH_RETRY_DELAY_MS,
  fetchText,
  fetchStatus,
  sleep = defaultSleep,
  log = () => {},
} = {}) {
  if (typeof fetchText !== 'function' || typeof fetchStatus !== 'function') {
    throw new Error('健康检查缺少 fetchText/fetchStatus 实现')
  }
  if (!assets?.script) throw new Error('健康检查缺少主入口 JS 路径')

  const maxAttempts = Math.min(Math.max(1, Math.trunc(Number(attempts) || 1)), MAX_HEALTH_ATTEMPTS)
  let requests = 0
  let lastReason = '未知错误'

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const token = `${Date.now()}-${attempt}-${Math.random().toString(36).slice(2, 10)}`
    try {
      requests += 1
      const htmlResponse = await fetchText(appendCacheBuster(healthUrl, token))
      const htmlCheck = evaluateHtmlHealth({ status: htmlResponse.status, html: htmlResponse.body, assets })
      if (!htmlCheck.ok) throw new Error(htmlCheck.reason)

      requests += 1
      const scriptResponse = await fetchStatus(resolveHealthAssetUrl(healthUrl, assets.script, token))
      const scriptCheck = evaluateAssetHealth({ label: '主入口 JS', status: scriptResponse.status })
      if (!scriptCheck.ok) throw new Error(scriptCheck.reason)

      if (assets.style) {
        requests += 1
        const styleResponse = await fetchStatus(resolveHealthAssetUrl(healthUrl, assets.style, token))
        const styleCheck = evaluateAssetHealth({ label: '主入口 CSS', status: styleResponse.status })
        if (!styleCheck.ok) throw new Error(styleCheck.reason)
      }

      requests += 1
      const swResponse = await fetchText(resolveHealthAssetUrl(healthUrl, '/sw.js', token))
      const swCheck = evaluateSwHealth({ status: swResponse.status, body: swResponse.body, localVersion: localSwVersion })
      if (!swCheck.ok) throw new Error(swCheck.reason)

      return { ok: true, unavailable: false, attempts: attempt, requests, label }
    } catch (err) {
      lastReason = err?.message || String(err)
      if (err?.unavailable) {
        return { ok: false, unavailable: true, attempts: attempt, requests, reason: lastReason, label }
      }
      if (attempt < maxAttempts) {
        log(`   ⚠ ${label}健康检查第 ${attempt}/${maxAttempts} 次未通过：${lastReason}；${Math.round(retryDelayMs / 1000)} 秒后重试`)
        await sleep(retryDelayMs)
      }
    }
  }

  return { ok: false, unavailable: false, attempts: maxAttempts, requests, reason: lastReason, label }
}
