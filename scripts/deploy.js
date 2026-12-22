import { NodeSSH } from 'node-ssh'
import { existsSync, readdirSync, readFileSync, writeFileSync, unlinkSync, statSync } from 'fs'
import { createHash } from 'crypto'
import { join, dirname, resolve } from 'path'
import { fileURLToPath } from 'url'
import { execSync } from 'child_process'
import { isIP } from 'net'
import readline from 'readline'
import { loadProjectEnv } from './env.js'
import {
  DEFAULT_HEALTH_ATTEMPTS,
  DEFAULT_HEALTH_URL,
  HEALTH_HTTP_TIMEOUT_MS,
  MAX_HEALTH_ATTEMPTS,
  assertHealthUrl,
  buildCurlCommand,
  buildResolveTarget,
  collectCriticalFiles,
  extractCacheVersion,
  extractEntryAssets,
  isOriginProbeUnavailable,
  parseCurlResponse,
  planDeployFailure,
  shellQuote,
  verifyCriticalFileHashes,
  verifyFrontendHealth,
  verifySingleSha256,
} from './deploy-health.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')
const DIST_DIR = join(ROOT, 'dist')
const ARCHIVE_LOCAL = join(ROOT, 'dist.7z')
const PUBLIC_FETCH_HEADERS = {
  'Cache-Control': 'no-cache',
  Pragma: 'no-cache',
}

// ── helpers ────────────────────────────────────────────

class DeployError extends Error {
  constructor(message, options = {}) {
    super(message, options.cause ? { cause: options.cause } : undefined)
    this.name = 'DeployError'
    if (options.stage) this.stage = options.stage
    if (options.retryable === false) this.retryable = false
    if (options.originVerified === true) this.originVerified = true
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes}B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`
}

/** pip 风格 Unicode 1/8 block 进度条 */
function renderBar(percent, width = 30) {
  const clamped = Math.max(0, Math.min(100, percent))
  const slot = (width * clamped) / 100
  const full = Math.floor(slot)
  const frac = slot - full
  const FRAC_CHARS = ['', '▏', '▎', '▍', '▌', '▋', '▊', '▉']
  const fracChar = FRAC_CHARS[Math.round(frac * 8)] || ''
  const used = full + (fracChar ? 1 : 0)
  const empty = Math.max(0, width - used)
  return '█'.repeat(full) + fracChar + '░'.repeat(empty)
}

function pad(n, len = 2) {
  return String(n).padStart(len, '0')
}

function timestamp() {
  const d = new Date()
  return [
    d.getFullYear(),
    pad(d.getMonth() + 1),
    pad(d.getDate()),
    '-',
    pad(d.getHours()),
    pad(d.getMinutes()),
    pad(d.getSeconds()),
  ].join('')
}

function clearLine() {
  process.stdout.write('\r\x1b[K')
}

// ── config ─────────────────────────────────────────────

function requiredEnv(name) {
  const value = (process.env[name] || '').trim()
  if (!value) {
    console.log(`❌ 缺少 ${name}，请在项目根目录 .env 中配置（模板见 .env.example）`)
    process.exit(1)
  }
  return value
}

function optionalEnv(name, fallback = '') {
  return (process.env[name] || '').trim() || fallback
}

function envInt(name, fallback, { min = 1, max = Number.POSITIVE_INFINITY } = {}) {
  const raw = (process.env[name] || '').trim()
  if (!raw) return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value < min || value > max) {
    const range = Number.isFinite(max) ? `${min}–${max} 之间的整数` : `不小于 ${min} 的整数`
    console.log(`❌ ${name} 必须是${range}`)
    process.exit(1)
  }
  return value
}

function envBool(name, fallback = false) {
  const raw = (process.env[name] || '').trim().toLowerCase()
  if (!raw) return fallback
  if (['1', 'true', 'yes', 'on'].includes(raw)) return true
  if (['0', 'false', 'no', 'off'].includes(raw)) return false
  console.log(`❌ ${name} 必须是 true/false`)
  process.exit(1)
}

function loadConfig() {
  loadProjectEnv(ROOT)
  const healthUrl = optionalEnv('DEPLOY_HEALTH_URL', DEFAULT_HEALTH_URL)
  assertHealthUrl(healthUrl)
  const healthOriginUrl = optionalEnv('DEPLOY_HEALTH_ORIGIN_URL', healthUrl)
  assertHealthUrl(healthOriginUrl)
  const healthOriginCheck = envBool('DEPLOY_HEALTH_ORIGIN_CHECK', true)
  const healthOriginIp = optionalEnv('DEPLOY_HEALTH_ORIGIN_IP', '127.0.0.1')
  if (healthOriginCheck && !isIP(healthOriginIp)) {
    throw new Error(`DEPLOY_HEALTH_ORIGIN_IP 必须是 IPv4/IPv6 地址：${healthOriginIp}`)
  }
  return {
    host: requiredEnv('DEPLOY_HOST'),
    port: envInt('DEPLOY_PORT', 22),
    username: requiredEnv('DEPLOY_USERNAME'),
    privateKey: requiredEnv('DEPLOY_PRIVATE_KEY_PATH'),
    sitePath: requiredEnv('DEPLOY_SITE_PATH'),
    distName: optionalEnv('DEPLOY_DIST_NAME', 'dist'),
    archivePath: optionalEnv('DEPLOY_ARCHIVE_PATH'),
    owner: optionalEnv('DEPLOY_OWNER'),
    afterCmd: optionalEnv('DEPLOY_AFTER_CMD'),
    keepArchives: envInt('DEPLOY_KEEP_ARCHIVES', 4),
    skipConfirm: envBool('DEPLOY_SKIP_CONFIRM'),
    maxRetries: envInt('DEPLOY_MAX_RETRIES', 3),
    healthUrl,
    healthOriginUrl,
    healthOriginCheck,
    healthOriginIp,
    healthRetries: envInt('DEPLOY_HEALTH_RETRIES', DEFAULT_HEALTH_ATTEMPTS, {
      min: 1,
      max: MAX_HEALTH_ATTEMPTS,
    }),
  }
}

function persistSkipConfirm() {
  const envPath = join(ROOT, '.env')
  if (!existsSync(envPath)) return
  const source = readFileSync(envPath, 'utf-8')
  const next = /^DEPLOY_SKIP_CONFIRM=.*$/m.test(source)
    ? source.replace(/^DEPLOY_SKIP_CONFIRM=.*$/m, 'DEPLOY_SKIP_CONFIRM=true')
    : `${source.replace(/\s*$/, '')}\nDEPLOY_SKIP_CONFIRM=true\n`
  writeFileSync(envPath, next, 'utf-8')
}

// ── archive ────────────────────────────────────────────

function find7z() {
  const configured = (process.env.DEPLOY_7Z_PATH || '').trim()
  if (configured) {
    const binary = resolve(ROOT, configured)
    if (!existsSync(binary)) {
      console.log(`❌ DEPLOY_7Z_PATH 指向的文件不存在：${binary}`)
      process.exit(1)
    }
    return `"${binary}"`
  }
  // 未配置 DEPLOY_7Z_PATH 时回退到 PATH 中的 7z
  try {
    execSync('7z --help', { stdio: 'pipe' })
    return '7z'
  } catch {
    console.log('❌ 未找到 7z，请在 .env 的 DEPLOY_7Z_PATH 中配置 7-Zip 可执行文件路径')
    process.exit(1)
  }
}

/** 发布前确认 dist 是完整且不早于源码的构建产物，避免把旧 dist/缺 SEO 文件的产物推上线 */
function assertDistFresh() {
  const required = [
    'index.html',
    'sw.js',
    'sitemap.xml',
    'robots.txt',
    'llms.txt',
    'agent/plugin-dev/index.md',
  ]
  const missing = required.filter(file => !existsSync(join(DIST_DIR, file)))
  if (missing.length) {
    console.log(`❌ 构建产物不完整（缺少 ${missing.join('、')}），请先执行完整的 pnpm build`)
    process.exit(1)
  }
  const newestSource = ['src', 'public', 'scripts', 'vite.config.js', 'index.html']
    .map(entry => join(ROOT, entry))
    .filter(existsSync)
    .reduce((latest, entry) => Math.max(latest, latestMtime(entry)), 0)
  const oldestDist = required.reduce(
    (oldest, file) => Math.min(oldest, statSync(join(DIST_DIR, file)).mtimeMs),
    Number.POSITIVE_INFINITY,
  )
  if (newestSource > oldestDist) {
    console.log('❌ dist 早于当前源码（可能未重新构建），请先执行 pnpm build 再部署')
    process.exit(1)
  }
}

function latestMtime(path) {
  const stat = statSync(path)
  if (!stat.isDirectory()) return stat.mtimeMs
  let latest = stat.mtimeMs
  for (const name of readdirSync(path)) {
    latest = Math.max(latest, latestMtime(join(path, name)))
  }
  return latest
}

function createArchive() {
  if (!existsSync(DIST_DIR)) {
    console.log(`❌ 未找到构建产物 ${DIST_DIR}，请先执行 pnpm build`)
    process.exit(1)
  }
  assertDistFresh()
  // 删除旧压缩包
  if (existsSync(ARCHIVE_LOCAL)) unlinkSync(ARCHIVE_LOCAL)
  console.log('  📦 打包构建产物 (7z)...')
  const cmd7z = find7z()
  execSync(`${cmd7z} a -mx=9 "${ARCHIVE_LOCAL}" .`, { cwd: DIST_DIR, stdio: 'pipe' })
  const size = statSync(ARCHIVE_LOCAL).size
  console.log(`  ✓ 打包完成 (${formatSize(size)})`)
  return size
}

function fileSha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

/** 读取本地归档与关键文件哈希；健康检查依赖的入口资源也从这里统一提取 */
function inspectLocalDist() {
  const indexPath = join(DIST_DIR, 'index.html')
  const swPath = join(DIST_DIR, 'sw.js')
  const assets = extractEntryAssets(readFileSync(indexPath, 'utf-8'))
  const localSwVersion = extractCacheVersion(readFileSync(swPath, 'utf-8'))
  if (!localSwVersion) throw new Error('无法从 dist/sw.js 解析 CACHE_VERSION，请确认构建产物完整')
  const criticalFiles = collectCriticalFiles(assets)
  const criticalHashes = criticalFiles.map((relativePath) => {
    const filePath = join(DIST_DIR, ...relativePath.split('/'))
    if (!existsSync(filePath)) throw new Error(`dist 缺少关键文件：${relativePath}`)
    return { path: relativePath, sha256: fileSha256(filePath) }
  })
  return {
    assets,
    localSwVersion,
    criticalHashes,
    archiveSha256: fileSha256(ARCHIVE_LOCAL),
  }
}

// ── confirm ────────────────────────────────────────────

async function confirmDeploy(config) {
  if (config.skipConfirm) return

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })

  const question = [
    '',
    `目标: ${config.username}@${config.host}:${config.port}`,
    `路径: ${config.sitePath}/${config.distName}`,
    `存档: 保留最近 ${config.keepArchives} 个`,
    `健康检查: ${config.healthUrl}${config.healthOriginCheck ? `（源站校验 ${config.healthOriginIp}）` : '（仅公网）'}`,
    '',
    '[y] 继续  [n] 取消  [ay] 继续且不再询问',
  ].join('\n')

  return new Promise((resolve) => {
    rl.question(question + '\n> ', (answer) => {
      rl.close()
      const a = answer.trim().toLowerCase()
      if (a === 'n') {
        console.log('  已取消部署')
        process.exit(0)
      }
      if (a === 'ay') {
        config.skipConfirm = true
        persistSkipConfirm()
        console.log('  已保存，下次不再询问\n')
      }
      if (a === 'y' || a === 'ay') {
        resolve()
      } else {
        console.log('  无效输入，已取消部署')
        process.exit(0)
      }
    })
  })
}

// ── SSH / SFTP ─────────────────────────────────────────

async function connectSSH(config) {
  const ssh = new NodeSSH()
  const privateKey = readFileSync(resolve(ROOT, config.privateKey), 'utf-8')
  await ssh.connect({
    host: config.host,
    port: config.port || 22,
    username: config.username,
    privateKey,
    readyTimeout: 30000,
  })
  return ssh
}

async function execChecked(ssh, command, label, { stage } = {}) {
  let result
  try {
    result = await ssh.execCommand(command)
  } catch (err) {
    throw new DeployError(`${label}失败：SSH 命令执行异常（${err.message}）`, { stage, cause: err })
  }
  if (result.code !== 0) {
    const detail = (result.stderr || result.stdout || '').trim().slice(0, 500)
    throw new DeployError(
      `${label}失败（退出码 ${result.code ?? '未知'}）${detail ? `：${detail}` : ''}`,
      { stage },
    )
  }
  return result
}

async function remotePathExists(ssh, path, { type = 'd', stage, label = '检查远端路径' } = {}) {
  const flag = type === 'f' ? '-f' : type === 'e' ? '-e' : '-d'
  let result
  try {
    result = await ssh.execCommand(`test ${flag} ${shellQuote(path)} && printf yes || printf no`)
  } catch (err) {
    throw new DeployError(`${label}失败：SSH 命令执行异常（${err.message}）`, { stage, cause: err })
  }
  if (result.code !== 0) {
    throw new DeployError(`${label}失败（退出码 ${result.code ?? '未知'}）`, { stage })
  }
  return result.stdout.trim() === 'yes'
}

async function removeRemoteFile(ssh, path) {
  try {
    const result = await ssh.execCommand(`rm -f ${shellQuote(path)}`)
    return result.code === 0
  } catch {
    return false
  }
}

async function uploadWithProgress(ssh, config, local) {
  const size = statSync(ARCHIVE_LOCAL).size
  const tmpPath = `${config.sitePath}/dist.7z.tmp`
  const finalPath = `${config.sitePath}/dist.7z`

  // 清理远端残留 .tmp
  await ssh.execCommand(`rm -f ${shellQuote(tmpPath)}`)

  console.log('  ⬆ 上传中...')
  let lastLineLen = 0

  await ssh.putFile(ARCHIVE_LOCAL, tmpPath, null, {
    step(totalTransferred) {
      const pct = size > 0 ? (totalTransferred / size) * 100 : 0
      const bar = renderBar(pct)
      const line = `  ${pct.toFixed(1).padStart(5)}% |${bar}| ${formatSize(totalTransferred)}/${formatSize(size)}`
      clearLine()
      process.stdout.write(line)
      lastLineLen = line.length
    },
  })

  clearLine()
  // 用空格覆盖残留字符防止终端残留
  process.stdout.write(`  ✓ 上传完成 (${formatSize(size)})${' '.repeat(Math.max(0, lastLineLen - 20))}\n`)

  console.log('  🔐 校验远端 SHA-256...')
  let hashResult
  try {
    hashResult = await ssh.execCommand(`sha256sum ${shellQuote(tmpPath)}`)
  } catch (err) {
    const cleaned = await removeRemoteFile(ssh, tmpPath)
    throw new DeployError(
      `远端 SHA-256 校验失败：SSH 命令执行异常（${err.message}）；已终止部署且未改动线上${cleaned ? '，已清理远端临时文件' : `，但远端临时文件清理失败：${tmpPath}`}`,
      { stage: 'upload', retryable: false, cause: err },
    )
  }
  if (hashResult.code !== 0) {
    const detail = (hashResult.stderr || hashResult.stdout || '').trim().slice(0, 300)
    const cleaned = await removeRemoteFile(ssh, tmpPath)
    throw new DeployError(
      `远端 SHA-256 校验失败（退出码 ${hashResult.code ?? '未知'}）${detail ? `：${detail}` : ''}；已终止部署且未改动线上${cleaned ? '' : `，但远端临时文件清理失败：${tmpPath}`}`,
      { stage: 'upload', retryable: false },
    )
  }

  const hashCheck = verifySingleSha256({
    expectedHash: local.archiveSha256,
    output: hashResult.stdout,
  })
  if (!hashCheck.ok) {
    const cleaned = await removeRemoteFile(ssh, tmpPath)
    throw new DeployError(
      `${hashCheck.reason}；已终止部署且未改动线上${cleaned ? '，已清理远端临时文件' : `，但远端临时文件清理失败：${tmpPath}`}`,
      { stage: 'upload', retryable: false },
    )
  }
  console.log('  ✓ 远端 SHA-256 一致')

  // 哈希通过后才转为正式上传包，失败重试可安全覆盖
  const moved = await ssh.execCommand(`mv ${shellQuote(tmpPath)} ${shellQuote(finalPath)}`)
  if (moved.code !== 0) {
    const detail = (moved.stderr || moved.stdout || '').trim().slice(0, 300)
    throw new DeployError(
      `上传文件转存失败（退出码 ${moved.code ?? '未知'}）${detail ? `：${detail}` : ''}`,
      { stage: 'upload' },
    )
  }
}

// ── remote deploy ──────────────────────────────────────

/** 可重试的切换前准备：归档、恢复残留状态、解压到临时目录并核对关键文件哈希 */
async function prepareRemote(ssh, config, deploy, local) {
  const sp = config.sitePath
  const dn = config.distName
  const archiveDir = config.archivePath || `${sp}/archives`
  const archivePath = `${archiveDir}/${deploy.archiveName}`
  const distPath = `${sp}/${dn}`
  const newPath = `${sp}/${dn}-new`
  const oldPath = `${sp}/${dn}-old`
  const stage = 'prepare'

  console.log('  🔧 远端准备中...')
  await execChecked(ssh, `mkdir -p ${shellQuote(archiveDir)}`, '创建归档目录', { stage })

  // 失败重试时包可能已归档：只要本次部署的归档还在就继续，避免重复 mv 找不到源文件
  const uploadedExists = await remotePathExists(ssh, `${sp}/dist.7z`, { type: 'f', stage })
  if (uploadedExists) {
    await execChecked(
      ssh,
      `mv ${shellQuote(`${sp}/dist.7z`)} ${shellQuote(archivePath)}`,
      '归档上传包',
      { stage },
    )
  } else {
    const archivedExists = await remotePathExists(ssh, archivePath, { type: 'f', stage })
    if (!archivedExists) {
      throw new DeployError(`远端缺少待部署压缩包 ${sp}/dist.7z 或 ${archivePath}`, {
        stage,
        retryable: false,
      })
    }
    console.log('  ↻ 检测到已归档的本次压缩包，继续重试')
  }

  // 清理旧存档（保留最近 N 个），失败不阻断部署
  try {
    const prune = await ssh.execCommand(
      `cd ${shellQuote(archiveDir)} && ls -1t *.7z 2>/dev/null | tail -n +${config.keepArchives + 1} | xargs -r rm -f`,
    )
    if (prune.code !== 0) console.log('  ⚠ 清理旧归档失败（继续部署）')
  } catch {
    console.log('  ⚠ 清理旧归档异常（继续部署）')
  }

  // 上次异常中断可能留下 dist 缺失：先把 old 恢复成 live，避免后续切换丢失线上目录
  const distExists = await remotePathExists(ssh, distPath, { type: 'd', stage })
  const oldExists = await remotePathExists(ssh, oldPath, { type: 'd', stage })
  if (!distExists && oldExists) {
    await execChecked(ssh, `mv ${shellQuote(oldPath)} ${shellQuote(distPath)}`, '恢复上次残留的旧版本目录', {
      stage,
    })
    console.log('  ↻ 检测到上次切换中断，已恢复旧版本目录')
  }

  await execChecked(ssh, `rm -rf ${shellQuote(newPath)}`, '清理临时解压目录', { stage })
  await execChecked(ssh, `mkdir -p ${shellQuote(newPath)}`, '创建临时解压目录', { stage })

  console.log('  📦 解压到临时目录...')
  try {
    await execChecked(ssh, `7z x -y ${shellQuote(archivePath)} -o${shellQuote(newPath)}`, '解压构建产物', {
      stage,
    })
  } catch (err) {
    throw new DeployError(`${err.message}（归档：${archivePath}）`, { stage, cause: err })
  }

  const hashArgs = local.criticalHashes.map(item => shellQuote(item.path)).join(' ')
  const hashResult = await execChecked(
    ssh,
    `cd ${shellQuote(newPath)} && sha256sum ${hashArgs}`,
    '计算解压后关键文件哈希',
    { stage },
  )
  const hashCheck = verifyCriticalFileHashes({
    expected: local.criticalHashes,
    output: hashResult.stdout,
  })
  if (!hashCheck.ok) {
    throw new DeployError(
      `解压后关键文件校验失败：${hashCheck.reason}；已终止且未改动线上（归档：${archivePath}）`,
      { stage, retryable: false },
    )
  }
  console.log(`  ✓ 解压后关键文件哈希与本地一致 (${local.criticalHashes.length} 个)`)

  return { archiveDir, archivePath, distPath, newPath, oldPath }
}

async function publicFetchText(url) {
  const response = await fetch(url, {
    cache: 'no-store',
    redirect: 'follow',
    headers: PUBLIC_FETCH_HEADERS,
    signal: AbortSignal.timeout(HEALTH_HTTP_TIMEOUT_MS),
  })
  const body = await response.text()
  return { status: response.status, body }
}

async function publicFetchStatus(url) {
  const response = await fetch(url, {
    cache: 'no-store',
    redirect: 'follow',
    headers: PUBLIC_FETCH_HEADERS,
    signal: AbortSignal.timeout(HEALTH_HTTP_TIMEOUT_MS),
  })
  await response.arrayBuffer()
  return { status: response.status }
}

function createOriginHealthTransport(ssh, resolveTarget) {
  async function runCurl(url, statusOnly) {
    const command = buildCurlCommand({ url, resolveTarget, statusOnly })
    let result
    try {
      result = await ssh.execCommand(command, { noTrim: true })
    } catch (err) {
      const error = new Error(`SSH 命令执行失败：${err.message}`, { cause: err })
      error.unavailable = true
      throw error
    }
    if (result.code !== 0) {
      const detail = (result.stderr || result.stdout || '').trim().slice(0, 300)
      if (isOriginProbeUnavailable({ code: result.code, signal: result.signal, stderr: detail })) {
        const error = new Error(
          `无法执行源站 curl 校验（退出码 ${result.code ?? '未知'}）${detail ? `：${detail}` : ''}`,
        )
        error.unavailable = true
        throw error
      }
      throw new Error(`curl 请求失败（退出码 ${result.code ?? '未知'}）${detail ? `：${detail}` : ''}`)
    }
    return parseCurlResponse(result.stdout)
  }
  return {
    fetchText: url => runCurl(url, false),
    fetchStatus: url => runCurl(url, true),
  }
}

async function rollbackRemote(ssh, paths, failedPath, cause, archivePath) {
  const { distPath, oldPath } = paths
  try {
    await execChecked(ssh, `rm -rf ${shellQuote(failedPath)}`, '清理旧的失败版本目录', {
      stage: 'rollback',
    })
    const distExists = await remotePathExists(ssh, distPath, { type: 'd', stage: 'rollback' })
    if (distExists) {
      await execChecked(
        ssh,
        `mv ${shellQuote(distPath)} ${shellQuote(failedPath)}`,
        '移出失败的新版本',
        { stage: 'rollback' },
      )
    }
    await execChecked(ssh, `mv ${shellQuote(oldPath)} ${shellQuote(distPath)}`, '回滚到旧版本', {
      stage: 'rollback',
    })
  } catch (rollbackErr) {
    throw new DeployError(
      `${cause.message}；回滚旧版本失败：${rollbackErr.message}。请立即人工检查 ${distPath}、${oldPath}、${failedPath}（归档：${archivePath}）`,
      { stage: cause.stage, cause },
    )
  }
  throw new DeployError(
    `${cause.message}；已回滚到旧版本，失败的新版本保留在 ${failedPath}（归档：${archivePath}）`,
    { stage: cause.stage, cause },
  )
}

async function activateRemote(ssh, config, deploy, local, paths) {
  const { distPath, newPath, oldPath, archivePath } = paths
  const failedPath = `${config.sitePath}/${config.distName}-failed-${deploy.id}`
  let oldBackedUp = false

  try {
    const distExists = await remotePathExists(ssh, distPath, { type: 'd', stage: 'switch' })
    if (distExists) {
      await execChecked(ssh, `rm -rf ${shellQuote(oldPath)}`, '清理残留的旧版本备份', {
        stage: 'switch',
      })
      await execChecked(
        ssh,
        `mv ${shellQuote(distPath)} ${shellQuote(oldPath)}`,
        '备份当前站点目录',
        { stage: 'switch' },
      )
      oldBackedUp = true
    }
    await execChecked(ssh, `mv ${shellQuote(newPath)} ${shellQuote(distPath)}`, '切换到新版本目录', {
      stage: 'switch',
    })
  } catch (err) {
    if (oldBackedUp) {
      try {
        await execChecked(ssh, `mv ${shellQuote(oldPath)} ${shellQuote(distPath)}`, '恢复旧版本目录', {
          stage: 'switch',
        })
      } catch (restoreErr) {
        throw new DeployError(
          `原子切换失败：${err.message}；恢复旧版本失败：${restoreErr.message}。请立即人工检查 ${distPath} 与 ${oldPath}（归档：${archivePath}）`,
          { stage: 'switch', cause: err },
        )
      }
      throw new DeployError(
        `原子切换失败：${err.message}；已恢复旧版本目录，线上未变更（归档：${archivePath}）`,
        { stage: 'switch', cause: err },
      )
    }
    throw new DeployError(`原子切换失败：${err.message}（归档：${archivePath}）`, {
      stage: 'switch',
      cause: err,
    })
  }
  console.log('  ✓ 已原子切换到新版本目录')

  try {
    if (config.owner) {
      console.log(`  🔧 修正目录属主与权限 (${config.owner})...`)
      await execChecked(ssh, `chown -R ${shellQuote(config.owner)} ${shellQuote(distPath)}`, '修正目录属主', {
        stage: 'permissions',
      })
      await execChecked(
        ssh,
        `find ${shellQuote(distPath)} -type d -exec chmod 755 {} +`,
        '修正目录权限',
        { stage: 'permissions' },
      )
      await execChecked(
        ssh,
        `find ${shellQuote(distPath)} -type f -exec chmod 644 {} +`,
        '修正文件权限',
        { stage: 'permissions' },
      )
    }

    if (config.afterCmd) {
      console.log(`  ⚡ 执行后置命令: ${config.afterCmd}`)
      let result
      try {
        result = await ssh.execCommand(config.afterCmd)
      } catch (err) {
        throw new DeployError(`后置命令执行异常：${err.message}`, { stage: 'afterCmd', cause: err })
      }
      if (result.stdout) console.log(result.stdout.trim())
      if (result.stderr) console.error(result.stderr.trim())
      if (result.signal) {
        throw new DeployError(`后置命令被信号 ${result.signal} 终止`, { stage: 'afterCmd' })
      }
      if (result.code !== 0) {
        throw new DeployError(`后置命令执行失败（退出码 ${result.code ?? '未知'}）`, {
          stage: 'afterCmd',
        })
      }
    }

    let originVerified = false
    if (config.healthOriginCheck) {
      const originUrl = config.healthOriginUrl || config.healthUrl
      const resolveTarget = buildResolveTarget(originUrl, config.healthOriginIp)
      const originTransport = createOriginHealthTransport(ssh, resolveTarget)
      console.log(`  🩺 源站健康检查（curl --resolve ${resolveTarget}）...`)
      let originResult
      try {
        originResult = await verifyFrontendHealth({
          label: '源站',
          healthUrl: originUrl,
          assets: local.assets,
          localSwVersion: local.localSwVersion,
          attempts: config.healthRetries,
          fetchText: originTransport.fetchText,
          fetchStatus: originTransport.fetchStatus,
          log: line => console.log(line),
        })
      } catch (err) {
        throw new DeployError(`源站健康检查执行异常：${err.message}`, {
          stage: 'originHealth',
          cause: err,
        })
      }
      if (originResult.ok) {
        originVerified = true
        console.log(
          `  ✓ 源站健康检查通过（${originResult.attempts} 次尝试，${originResult.requests} 次请求）`,
        )
      } else if (originResult.unavailable) {
        console.log(`  ⚠ 源站校验不可用：${originResult.reason}`)
        console.log('  ⚠ 已降级为仅公网判定（不视为源站错误）；公网校验失败时将回滚')
      } else {
        throw new DeployError(
          `源站健康检查失败（已尝试 ${originResult.attempts} 次）：${originResult.reason}`,
          { stage: 'originHealth' },
        )
      }
    } else {
      console.log('  ⚠ 已关闭源站校验（DEPLOY_HEALTH_ORIGIN_CHECK=false），仅校验公网')
    }

    console.log('  🩺 公网健康检查（附加防缓存参数）...')
    let publicResult
    try {
      publicResult = await verifyFrontendHealth({
        label: '公网',
        healthUrl: config.healthUrl,
        assets: local.assets,
        localSwVersion: local.localSwVersion,
        attempts: config.healthRetries,
        fetchText: publicFetchText,
        fetchStatus: publicFetchStatus,
        log: line => console.log(line),
      })
    } catch (err) {
      throw new DeployError(`公网健康检查执行异常：${err.message}`, {
        stage: 'publicHealth',
        originVerified,
        cause: err,
      })
    }
    if (!publicResult.ok) {
      throw new DeployError(
        `公网健康检查失败（已尝试 ${publicResult.attempts} 次）：${publicResult.reason}`,
        { stage: 'publicHealth', originVerified },
      )
    }
    console.log(
      `  ✓ 公网健康检查通过（${publicResult.attempts} 次尝试，${publicResult.requests} 次请求）`,
    )

    // 全量校验通过后才删除旧版本
    if (oldBackedUp) {
      try {
        const rmResult = await ssh.execCommand(`rm -rf ${shellQuote(oldPath)}`)
        if (rmResult.code !== 0) {
          const detail = (rmResult.stderr || '').trim()
          console.log(
            `  ⚠ 旧版本目录清理失败（退出码 ${rmResult.code ?? '未知'}）${detail ? `：${detail}` : ''}；请手动删除 ${oldPath}`,
          )
        }
      } catch (err) {
        console.log(`  ⚠ 旧版本目录清理异常：${err.message}；请手动删除 ${oldPath}`)
      }
    }
    console.log(`  📦 本次归档：${archivePath}`)
  } catch (err) {
    const stage = err?.stage || 'afterCmd'
    const plan = planDeployFailure({
      stage,
      hasOld: oldBackedUp,
      originVerified: err?.originVerified === true,
    })
    if (plan.action === 'rollback') {
      await rollbackRemote(ssh, paths, failedPath, err, archivePath)
    }
    if (plan.action === 'keep-new-error') {
      throw new DeployError(
        `${err.message}；没有可回滚的 dist-old（首次部署），已保留新版但校验未通过，请人工检查线上（归档：${archivePath}）`,
        { stage, cause: err },
      )
    }
    if (plan.action === 'warn-keep') {
      const manualRollback = `cd ${shellQuote(config.sitePath)} && mv ${shellQuote(config.distName)} ${shellQuote(`${config.distName}-failed-${deploy.id}`)} && mv ${shellQuote(`${config.distName}-old`)} ${shellQuote(config.distName)}`
      console.log('\n  ⚠ 公网（CF）校验未通过，但源站校验已通过：保留新版、不回滚')
      if (oldBackedUp) {
        console.log(`  ⚠ 旧版本保留在 ${oldPath}，如需手动回滚：${manualRollback}`)
      } else {
        console.log('  ⚠ 首次部署没有 dist-old，无法手动回滚；请检查 CF 缓存/防火墙后复查')
      }
      throw new DeployError(
        `公网健康检查失败（源站正常，已保留新版${oldBackedUp ? `；旧版本保留在 ${oldPath}` : '；首次部署无 dist-old'}）：${err.message}`,
        { stage, cause: err },
      )
    }
    throw err
  }
}

// ── retry wrapper ──────────────────────────────────────

async function withRetry(fn, label, maxRetries) {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await fn()
    } catch (err) {
      if (err?.retryable === false) {
        throw new Error(`${label} 失败：${err.message}`, { cause: err })
      }
      if (attempt === maxRetries) {
        throw new Error(`${label} 失败 (${attempt}/${maxRetries}): ${err.message}`, { cause: err })
      }
      console.log(`  ⚠ ${label} 失败 (${attempt}/${maxRetries})，重试中...`)
      await sleep(2000)
    }
  }
}

// ── main ───────────────────────────────────────────────

async function main() {
  console.log('\n🚀 小舟工具箱 · 部署脚本\n')

  const config = loadConfig()

  // 1. 打包并读取本地校验基准
  createArchive()
  const local = inspectLocalDist()
  console.log(`  🔐 本地归档 SHA-256: ${local.archiveSha256}`)
  console.log(`  🔐 关键文件校验: ${local.criticalHashes.map(item => item.path).join('、')}`)

  // 2. 确认
  await confirmDeploy(config)

  // 3. 连接 & 部署
  const deployId = timestamp()
  const deploy = { id: deployId, archiveName: `${config.distName}-${deployId}.7z` }
  let ssh
  let succeeded = false
  try {
    ssh = await withRetry(
      () => connectSSH(config),
      'SSH 连接',
      config.maxRetries || 3,
    )

    await withRetry(
      () => uploadWithProgress(ssh, config, local),
      '上传',
      config.maxRetries || 3,
    )

    const paths = await withRetry(
      () => prepareRemote(ssh, config, deploy, local),
      '远端准备',
      config.maxRetries || 3,
    )

    await activateRemote(ssh, config, deploy, local, paths)

    succeeded = true
    console.log('\n✅ 部署成功!\n')
  } finally {
    if (ssh) ssh.dispose()
    if (existsSync(ARCHIVE_LOCAL)) {
      if (succeeded) {
        try {
          unlinkSync(ARCHIVE_LOCAL)
          console.log('  🧹 已清理本地临时文件')
        } catch (err) {
          console.log(`  ⚠ 清理本地临时文件失败：${err.message}；已保留 ${ARCHIVE_LOCAL}`)
        }
      } else {
        console.log(`  🧹 本地压缩包保留供排障：${ARCHIVE_LOCAL}`)
      }
    }
  }
}

const isMainModule =
  Boolean(process.argv[1]) &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))

if (isMainModule) {
  main().catch((err) => {
    console.error(`\n❌ 部署失败: ${err.message}\n`)
    process.exit(1)
  })
}

export { activateRemote }
