import { computed, ref } from 'vue'
import { accountFetch } from '../account/accountRequest.js'
import { PLUGIN_CHANGELOG_MAX_BYTES, compareVersions, normalizeManifest } from '../utils/pluginRuntime.js'
import { PLUGIN_MAX_ENTRY_BYTES } from '../utils/pluginPackage.js'
import { solveDownloadChallenge } from '../utils/pluginDownloadProof.js'
import { getPluginSource, installPlugin, isMarketInstalledPlugin, pluginIdentity, pluginList } from './useRawJsonPlugins.js'

/**
 * 插件市场：发现列表、搜索/筛选/分页、安装、检查更新与提交审核。
 *
 * 市场接口全部走 accountFetch（同源 Cookie + 写操作 CSRF）。公开列表、详情与下载挑战
 * 不需要登录；提交接口要求登录账号，未登录时前端引导去 `/login`，不把「没登录」当成提交失败。
 */

const LIST_URL = '/api/v1/plugins'
const VERSIONS_URL = '/api/v1/versions'
const SESSION_URL = '/api/v1/account/me'
const TIERS_URL = '/api/v1/tiers'
const SUBMIT_URL = '/api/v1/plugins/submissions'
const SUBMIT_RESTRICTION_URL = '/api/v1/plugins/submissions/restriction'
const MARKET_DB = 'lonzovtool-plugin-market'
const MARKET_STORE = 'market'
const MARKET_KEY = 'list'
const MARKET_CACHE_SCHEMA = 4
export const MARKET_PAGE_SIZE = 12

const ICON_DATA_URL_RE = /^data:image\/(?:png|jpe?g|webp);base64,/i
/** 与后端一致的图标解码上限；data URL 是 base64，字符长度约 4/3 于字节数 */
const ICON_MAX_BYTES = 64 * 1024
const ICON_MAX_DATA_URL_LENGTH = 96 * 1024
const encoder = new TextEncoder()

/**
 * 市场接口下发的图标不可信：只接受 base64 位图 data URL，其余（外链/ SVG / 超大图）一律丢弃。
 * 本地导入路径已用 canvas 重编码，这里补上市场路径的同类约束。
 */
function sanitizeMarketIcon(value) {
  if (typeof value !== 'string') return ''
  const icon = value.trim()
  if (!icon || icon.length > ICON_MAX_DATA_URL_LENGTH) return ''
  const match = ICON_DATA_URL_RE.exec(icon)
  if (!match) return ''
  const base64 = icon.slice(match[0].length)
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return ''
  if (typeof atob !== 'function') return ''
  try {
    return atob(base64).length <= ICON_MAX_BYTES ? icon : ''
  } catch {
    return ''
  }
}

/** 按 UTF-8 字节截断文本；markdown 正文不按字符数截，因为中文 3 字节/字 */
function clampTextBytes(text, maxBytes) {
  const value = String(text ?? '')
  if (!value || encoder.encode(value).length <= maxBytes) return value
  let bytes = 0
  let output = ''
  for (const char of value) {
    const size = encoder.encode(char).length
    if (bytes + size > maxBytes) break
    bytes += size
    output += char
  }
  return output
}

/** 与本地 zip 导入的 changelog 上限对齐（来自插件内核常量） */
export function clampPluginChangelog(text) {
  return clampTextBytes(text, PLUGIN_CHANGELOG_MAX_BYTES)
}

export const marketItems = ref([])
export const marketTotal = ref(0)
export const marketPage = ref(1)
export const marketLoading = ref(false)
export const marketError = ref('')
export const marketLoaded = ref(false)
/** 市场版本号：由后端在插件审核/下架/下载计数时自动递增，刷新按钮只比对它 */
export const marketVersion = ref('')

/** 搜索与筛选条件；由发现页控件直接绑定，改完调用 loadMarketPage() */
export const marketQuery = ref('')
export const marketCategory = ref('')
export const marketTag = ref('')
export const marketCategories = ref([])
export const marketTags = ref([])

/** 检查更新时临时拉到的完整目录；不覆盖当前分页展示 */
const updateCatalog = ref([])

export const marketById = computed(() => {
  const map = new Map()
  for (const item of marketItems.value) map.set(item.plugin_key, item)
  return map
})

function remoteForInstalled(plugin) {
  const key = plugin?.marketKey || ''
  if (key) {
    // 有完整市场标识就只认 key：作者下架/撤回后应视为「来源不可用」，
    // 不能把同名不同作者的条目当成它的新版本
    return marketItems.value.find(item => item.plugin_key === key)
      || updateCatalog.value.find(item => item.plugin_key === key)
      || null
  }
  // 旧版本安装记录没有 marketKey：只有市场里恰好一个同名插件时才敢回退
  const pluginId = plugin?.id || ''
  if (!pluginId) return null
  const matches = marketItems.value.filter(item => item.plugin_id === pluginId)
  return matches.length === 1 ? matches[0] : null
}

/** 已安装卡片补全市场作者信息；旧安装记录没有 marketKey 时按唯一同名回退 */
export function marketEntryForInstalled(plugin) {
  return remoteForInstalled(plugin)
}

/** 已安装且市场有更新版本的插件：本地身份 → 市场条目 */
export const marketUpdates = computed(() => {
  const updates = new Map()
  for (const plugin of pluginList.value) {
    const remote = remoteForInstalled(plugin)
    if (remote && compareVersions(remote.version, plugin.version) > 0) {
      updates.set(pluginIdentity(plugin), remote)
    }
  }
  return updates
})

export const updateCount = computed(() => marketUpdates.value.size)

const DOWNLOAD_MARKER_KEY = 'lonzovtool-plugin-download-marker'

function readDownloadMarkers() {
  if (import.meta.env.SSR) return {}
  try {
    const raw = localStorage.getItem(DOWNLOAD_MARKER_KEY)
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

function shouldCountDownload(pluginKey, version) {
  const markers = readDownloadMarkers()
  const used = markers[pluginKey]
  if (!used) return true
  return compareVersions(version, used) > 0
}

function markDownloaded(pluginKey, version) {
  if (import.meta.env.SSR) return
  try {
    const markers = readDownloadMarkers()
    markers[pluginKey] = String(version)
    localStorage.setItem(DOWNLOAD_MARKER_KEY, JSON.stringify(markers))
  } catch {
    // 本地标记失败最多多计一次，不影响安装
  }
}

function pluginDownloadPath(item) {
  return `${LIST_URL}/${encodeURIComponent(item.owner_uid)}/${encodeURIComponent(item.plugin_id)}`
}

/**
 * 下载计数：首次安装与后续版本更新才上报；同一版本反复卸载重装不重复计数。
 * 先领服务端 challenge，再做一次静默 SHA-256 工作量证明；失败静默，绝不阻断安装。
 */
async function recordMarketDownload(item) {
  const key = item.plugin_key
  if (!key || !shouldCountDownload(key, item.version)) return
  try {
    const challenge = await accountFetch(`${pluginDownloadPath(item)}/download-challenge`, {
      cache: 'no-store',
      timeoutMs: 10_000,
    })
    if (!challenge?.token) return
    const nonce = await solveDownloadChallenge(challenge.token, challenge.difficulty)
    const result = await accountFetch(`${pluginDownloadPath(item)}/download`, {
      method: 'POST',
      keepalive: true,
      timeoutMs: 10_000,
      body: JSON.stringify({ challenge: challenge.token, nonce }),
    })
    markDownloaded(key, item.version)
    const target = marketItems.value.find(row => row.plugin_key === key)
    if (target && Number.isFinite(Number(result?.downloads))) {
      target.downloads = Number(result.downloads)
      // 只有「默认查询第一页」才能代表完整缓存：筛选/分页时写回会把子集当全量
      if (isDefaultFirstPage()) {
        await writeMarketCache(marketItems.value, marketVersion.value, marketTotal.value)
      }
    }
  } catch {
    // 计数失败不重试；下一次更新时仍会尝试
  }
}

let marketPromise = null
let marketCachePromise = null
let marketStorePromise = null

function getMarketStore() {
  if (import.meta.env.SSR) return Promise.resolve(null)
  if (marketStorePromise) return marketStorePromise
  marketStorePromise = (async () => {
    const module = await import('localforage')
    const localforage = module.default ?? module
    return localforage.createInstance({
      name: MARKET_DB,
      storeName: MARKET_STORE,
      driver: [localforage.INDEXEDDB, localforage.LOCALSTORAGE],
    })
  })().catch(() => null)
  return marketStorePromise
}

async function readMarketCache() {
  if (marketCachePromise) return marketCachePromise
  marketCachePromise = (async () => {
    const store = await getMarketStore()
    if (!store) return null
    try {
      const cached = await store.getItem(MARKET_KEY)
      if (!cached || !Array.isArray(cached.items) || cached.schema !== MARKET_CACHE_SCHEMA) return null
      // 缓存可能被本机其它程序/旧版本写坏：过滤掉结构不成立的条目，
      // 残留条目会直接进入卡片渲染与安装流程
      const items = cached.items.filter(item => (
        item && typeof item === 'object'
        && typeof item.plugin_key === 'string' && item.plugin_key
        && typeof item.plugin_id === 'string' && item.plugin_id
      ))
      if (!items.length && cached.items.length) return null
      marketItems.value = items
      marketTotal.value = Math.max(items.length, Number(cached.total) || 0)
      marketPage.value = 1
      marketVersion.value = String(cached.version || '')
      marketLoaded.value = true
      return cached
    } catch {
      return null
    }
  })()
  return marketCachePromise
}

async function writeMarketCache(items, version, total = 0) {
  const store = await getMarketStore()
  if (!store) return
  try {
    await store.setItem(MARKET_KEY, {
      schema: MARKET_CACHE_SCHEMA,
      version: String(version || ''),
      // 列表项读自响应式数组，直接写入会触发 DataCloneError
      items: JSON.parse(JSON.stringify(items)),
      total: Number(total) || items.length,
      savedAt: Date.now(),
    })
  } catch {
    // 缓存写失败不影响在线数据
  }
}

async function fetchRemoteVersion() {
  const response = await fetch(VERSIONS_URL, {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const payload = await response.json()
  return String(payload?.plugins || '')
}

function isDefaultQuery(q, category, tag) {
  return !q && !category && !tag
}

/** 缓存只能由「默认查询 + 第一页」写入，否则筛选/分页结果会被当成完整市场目录 */
function isDefaultFirstPage() {
  return isDefaultQuery(marketQuery.value, marketCategory.value, marketTag.value)
    && Number(marketPage.value) === 1
}

async function fetchMarketPage({
  page = marketPage.value,
  q = marketQuery.value,
  category = marketCategory.value,
  tag = marketTag.value,
  writeCache = false,
} = {}) {
  const params = new URLSearchParams()
  params.set('page', String(Math.max(1, Number(page) || 1)))
  if (q) params.set('q', q)
  if (category) params.set('category', category)
  if (tag) params.set('tag', tag)
  if (marketVersion.value) params.set('v', marketVersion.value)
  const response = await fetch(`${LIST_URL}?${params.toString()}`, {
    headers: { Accept: 'application/json' },
    cache: 'no-cache',
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const payload = await response.json()
  marketItems.value = Array.isArray(payload?.items) ? payload.items : []
  marketTotal.value = Number(payload?.total) || marketItems.value.length
  marketPage.value = Number(payload?.page) || 1
  marketCategories.value = Array.isArray(payload?.categories) ? payload.categories : []
  marketTags.value = Array.isArray(payload?.tags) ? payload.tags : []
  marketVersion.value = response.headers.get('X-Plugins-Version') || marketVersion.value
  marketLoaded.value = true
  if (writeCache && isDefaultQuery(q, category, tag) && marketPage.value === 1) {
    await writeMarketCache(marketItems.value, marketVersion.value, marketTotal.value)
  }
  return payload
}

export async function loadMarketPage(options = {}) {
  marketLoading.value = true
  marketError.value = ''
  try {
    return await fetchMarketPage(options)
  } catch (error) {
    marketError.value = error?.message || '暂时无法访问插件市场'
    throw error
  } finally {
    marketLoading.value = false
  }
}

/** 拉取市场列表：先用 IndexedDB 缓存秒开，再按版本号决定是否回源。失败时保留缓存 */
export async function fetchMarket({ force = false } = {}) {
  if (marketLoaded.value && !force) return marketItems.value
  if (marketPromise) return marketPromise
  marketLoading.value = true
  marketError.value = ''
  marketPromise = (async () => {
    try {
      await readMarketCache()
      let version = marketVersion.value
      try {
        version = await fetchRemoteVersion()
      } catch {
        // 版本接口不可用：有缓存就先展示，没缓存再尝试直接拉列表
        if (marketLoaded.value && marketItems.value.length) return marketItems.value
      }
      if (!marketLoaded.value || version !== marketVersion.value) {
        return (await fetchMarketPage({ page: 1, writeCache: true })).items
      }
      return marketItems.value
    } catch (error) {
      marketError.value = error?.message || '暂时无法访问插件市场'
      return marketItems.value
    } finally {
      marketLoading.value = false
      marketPromise = null
    }
  })()
  return marketPromise
}

/** 刷新按钮：只查版本号，变了才重拉当前页；筛选状态下直接重拉当前页。 */
export async function refreshMarket() {
  marketError.value = ''
  marketLoading.value = true
  try {
    if (isDefaultQuery(marketQuery.value, marketCategory.value, marketTag.value)) {
      const version = await fetchRemoteVersion()
      if (version && version === marketVersion.value) return { changed: false }
    }
    await fetchMarketPage({ writeCache: isDefaultFirstPage() })
    return { changed: true }
  } catch (error) {
    marketError.value = error?.message || '暂时无法访问插件市场'
    throw error
  } finally {
    marketLoading.value = false
  }
}

async function fetchMarketCatalog() {
  const all = []
  let page = 1
  for (let guard = 0; guard < 42; guard++) {
    const params = new URLSearchParams({ page: String(page) })
    const response = await fetch(`${LIST_URL}?${params.toString()}`, {
      headers: { Accept: 'application/json' },
      cache: 'no-cache',
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const payload = await response.json()
    const items = Array.isArray(payload?.items) ? payload.items : []
    all.push(...items)
    const total = Number(payload?.total) || all.length
    if (!items.length || all.length >= total) break
    page += 1
  }
  updateCatalog.value = all
}

/** 检查更新：拉完整目录（跨分页）后比对已安装版本 */
export async function checkMarketUpdates() {
  await fetchMarketCatalog()
  if (marketError.value) throw new Error(marketError.value)
  return updateCount.value
}

/** 卡片上按已安装版本给出动作：安装 / 已安装 / 更新 */
export function marketActionFor(item) {
  // 市场记录只按 plugin_key 对应；旧版记录（无 marketKey）仅在全局唯一同名时回退
  const installedByKey = pluginList.value.find(plugin => plugin.marketKey === item.plugin_key)
  const legacyMatches = marketItems.value.filter(row => row.plugin_id === item.plugin_id)
  const legacyInstalled = legacyMatches.length === 1
    ? pluginList.value.find(plugin => !plugin.marketKey && plugin.id === item.plugin_id)
    : null
  const installed = installedByKey || legacyInstalled
  if (!installed) return 'install'
  return compareVersions(item.version, installed.version) > 0 ? 'update' : 'installed'
}

/** 下载并安装/更新市场插件 */
export async function installMarketPlugin(item) {
  // 版本号进入 URL：CDN 缓存按 URL 区分，避免市场更新后仍装到旧详情
  const detail = await accountFetch(
    `${pluginDownloadPath(item)}?v=${encodeURIComponent(item.version || '')}`,
  )
  if (!detail?.manifest || typeof detail.source !== 'string' || !detail.source.trim()) {
    throw new Error('市场返回的插件包不完整')
  }
  let manifest
  try {
    manifest = normalizeManifest(detail.manifest)
  } catch (error) {
    throw new Error(`市场插件清单不合法：${error.message}`, { cause: error })
  }
  if (manifest.id !== item.plugin_id) throw new Error('市场插件清单与条目 id 不一致')
  // 市场展示字段以提交/审核结果为准：审核改过名称、简介、分类、标签时，
  // 安装后的卡片与导出包也要跟市场一致，不能沿用作者原清单里的旧值
  manifest.name = String(detail.name || manifest.name).trim() || manifest.name
  if (detail.description) manifest.description = String(detail.description).trim()
  if (detail.category) manifest.category = String(detail.category).trim()
  if (Array.isArray(detail.tags) && detail.tags.length) {
    manifest.tags = detail.tags.map(tag => String(tag)).slice(0, 6)
  }
  // 市场包没有经过 zip 解析，本地导入的体积上限必须在这里补一份：
  // 接口异常/被篡改时前端不能把超大源码原样写进 IndexedDB
  const source = detail.source
  const sourceBytes = new TextEncoder().encode(source).length
  if (sourceBytes > PLUGIN_MAX_ENTRY_BYTES) {
    throw new Error('市场插件源码超过 2 MB，已拒绝安装')
  }
  let changelog = ''
  if (detail.has_changelog) {
    try {
      const payload = await accountFetch(`${pluginDownloadPath(item)}/changelog`)
      // 契约上限 5 KB：超长正文截断而不是阻断安装
      changelog = clampPluginChangelog(payload?.changelog)
    } catch {
      // 更新日志取不到不影响安装；本地下载包会缺这一项
    }
  }
  const result = await installPlugin(
    {
      manifest,
      source,
      // 外链图标/SVG/超大 data URL 一律丢弃，不阻断安装
      iconUrl: sanitizeMarketIcon(detail.icon) || sanitizeMarketIcon(item.icon),
      fileName: `${manifest.id}.js`,
      bytes: sourceBytes,
      changelog,
      author: detail.author || item.author || '',
      authorUid: Number(detail.author_uid || item.author_uid) || 0,
    },
    { overwrite: true, identity: item.plugin_key, marketKey: item.plugin_key },
  )
  // 计数在后台完成，不阻塞安装：挑战/证明失败只影响计数，安装结果立即返回
  recordMarketDownload(item).catch(() => {})
  return result
}

// ========== 提交到市场 ==========

export const showPluginSubmit = ref(false)
export const submitTarget = ref(null)
/** idle：未打开；checking：确认登录；ready：可提交；visitor：未登录；banned：提交权限被暂停；error：会话接口不可用 */
export const submitAccessState = ref('idle')
export const submitAccount = ref(null)
export const submitError = ref('')
/** 提交权限暂停信息：由提交前查询或提交 403 写入，null 表示可提交 */
export const submitRestriction = ref(null)
export const submitBusy = ref(false)
/** 账号等级决定的提交配额：Lv.0 与其他等级不同，弹窗据此展示当前额度 */
export const submitTierLimits = ref(null)
let tiersPromise = null

function normalizeRestriction(source = {}) {
  return {
    capability: String(source.capability || ''),
    capabilityLabel: String(source.capability_label || '提交插件到市场'),
    reason: String(source.reason || ''),
    expiresAt: Number(source.expires_at) || 0,
    remainingSeconds: Number(source.remaining_seconds) || 0,
  }
}

/** 提交前查询权限；查询失败按未封禁继续，真正的限制由提交接口返回 */
async function loadSubmitRestriction() {
  try {
    const payload = await accountFetch(SUBMIT_RESTRICTION_URL, { cache: 'no-store' })
    return payload?.banned ? normalizeRestriction(payload) : null
  } catch {
    return null
  }
}

async function loadTierLimits() {
  if (submitTierLimits.value) return submitTierLimits.value
  if (tiersPromise) return tiersPromise
  tiersPromise = (async () => {
    try {
      const payload = await accountFetch(TIERS_URL)
      submitTierLimits.value = Array.isArray(payload?.tiers) ? payload.tiers : []
    } catch {
      // 配额只用于展示，取不到就不显示；真正的限制由提交接口返回
      submitTierLimits.value = []
    } finally {
      tiersPromise = null
    }
    return submitTierLimits.value
  })()
  return tiersPromise
}

export async function openPluginSubmit(plugin) {
  // 市场安装的是别人审核上架的版本，再提交一次等于把别人的作品挂到自己名下
  if (isMarketInstalledPlugin(plugin)) {
    throw new Error('从插件市场安装的插件不能提交到市场，请改为导入自己的插件包')
  }
  submitTarget.value = plugin
  submitAccount.value = null
  submitError.value = ''
  submitRestriction.value = null
  submitAccessState.value = 'checking'
  showPluginSubmit.value = true
  loadTierLimits()
  try {
    const payload = await accountFetch(SESSION_URL)
    submitAccount.value = payload?.account || null
    const restriction = await loadSubmitRestriction()
    if (restriction) {
      submitRestriction.value = restriction
      submitAccessState.value = 'banned'
      return
    }
    submitAccessState.value = 'ready'
  } catch (error) {
    if (error?.code === 'unauthorized') {
      submitAccessState.value = 'visitor'
      return
    }
    submitAccessState.value = 'error'
    submitError.value = error?.message || '无法确认登录状态，请稍后重试'
  }
}

export function closePluginSubmit() {
  showPluginSubmit.value = false
  submitTarget.value = null
  submitAccessState.value = 'idle'
  submitAccount.value = null
  submitError.value = ''
  submitRestriction.value = null
}

function manifestOf(plugin) {
  const manifest = {
    id: plugin.id,
    name: plugin.name,
    version: plugin.version,
    apiVersion: plugin.apiVersion ?? 1,
    tags: plugin.tags || [],
    fields: plugin.fields || [],
  }
  if (plugin.author) manifest.author = plugin.author
  if (plugin.description) manifest.description = plugin.description
  if (plugin.category) manifest.category = plugin.category
  if (plugin.entry) manifest.entry = plugin.entry
  if (plugin.license) manifest.license = plugin.license
  if (plugin.textInput === false) manifest.textInput = false
  if (plugin.changelogPath) manifest.changelog = plugin.changelogPath
  return manifest
}

/**
 * 提交审核。
 * @param {{ name: string, summary: string, description: string, category: string, tags: string[], icon: string }} form
 */
export async function submitPluginToMarket(form) {
  // 先抢占提交锁再读源码：读 IDB 是异步的，置位放在 await 之后会漏掉双击的第二发
  if (submitBusy.value) throw new Error('正在提交，请稍候')
  const plugin = submitTarget.value
  if (!plugin) throw new Error('没有待提交的插件')
  submitBusy.value = true
  submitError.value = ''
  try {
    const source = await getPluginSource(pluginIdentity(plugin))
    if (!source) throw new Error('本地插件数据读取失败，请重新安装后再提交')
    const payload = await accountFetch(SUBMIT_URL, {
      method: 'POST',
      body: JSON.stringify({
        plugin_id: plugin.id,
        version: plugin.version,
        name: form.name.trim(),
        summary: form.summary.trim(),
        description: form.description.trim(),
        category: form.category.trim(),
        tags: Array.isArray(form.tags) ? form.tags : [],
        icon: form.icon || '',
        manifest: manifestOf(plugin),
        source,
        changelog: plugin.changelog || '',
      }),
    })
    closePluginSubmit()
    return payload
  } catch (error) {
    if (error?.code === 'capability_banned') {
      // 错误信封带的是最新处罚，覆盖打开弹窗时查到的旧值
      submitRestriction.value = normalizeRestriction(error.meta || {})
      submitError.value = ''
      submitAccessState.value = 'banned'
    } else {
      submitError.value = error?.message || '提交失败，请稍后重试'
    }
    throw error
  } finally {
    submitBusy.value = false
  }
}
