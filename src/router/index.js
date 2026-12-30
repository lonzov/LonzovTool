import { createRouter, createWebHistory } from 'vue-router'
import { Clock24Regular, History24Regular, Image24Regular, People24Regular, Settings24Regular } from '@vicons/fluent'

import HomeView from '../components/HomeView.vue'
import OfflineDiagnostic from '../components/OfflineDiagnostic.vue'
import { getDiscreteMessage } from '../utils/discreteMessage'
import { startLoading, finishLoading } from '../utils/loadingBar'
import { sanitizeRedirect } from '../utils/redirectTarget.js'
import { hasSessionHint } from '../account/accountAuth.js'

// 下载页快照：slug → 快照条目，用于 SEO 与静态路由
import downloadsSnapshot from '../data/downloads.json'
const DOWNLOAD_PAGES = Object.fromEntries(
  (downloadsSnapshot || []).map((item) => [item.slug, item]),
)

/**
 * 下载页 SEO meta：标题用页面名称，简介用页面自己的一句话介绍。
 * 构建后才新增、快照里没有条目的 slug 退回 slug 与通用文案。
 * @param {string} slug - 下载页标识
 * @returns {object|null} 对应的 meta 对象，slug 为空返回 null
 */
function resolveDownloadMeta(slug) {
  const page = DOWNLOAD_PAGES[slug]
  const name = page?.name || slug
  if (!name) return null
  const tagline = (page?.tagline || '').trim()
  return {
    title: `${name} - 文件下载 - 小舟工具箱`,
    description: tagline || `小舟工具箱提供的${name}下载页面，支持快捷直链解析和手动网盘下载。`,
    keywords: `Minecraft,资源下载,${name},MC工具下载,小舟工具箱`,
  }
}

// ===== 路由导航超时机制 =====
const PING_DELAY = 8000
const REFRESH_AT = 15000
const FALLBACK_TIMEOUT = 30000
const SESSION_KEY = 'nav_refreshed'

// ===== 懒加载 chunk 加载失败自愈 =====
// 部署后旧页面的带 hash 资源已被新构建替换，SW 只缓存访问过的懒加载资源，
// 旧页面点新路由时动态导入必然 404；不切到新构建的话，所有未打开过的路由都不可用
const CHUNK_RECOVER_KEY = 'sw_chunk_recover'
// 一次性参数：绕过 SW 对导航请求的缓存命中，否则旧 shell 会被再次返回
const CHUNK_RECOVER_QUERY = '__sw_refresh'
// 恢复刷新后仍失败说明新构建自身也加载不了（服务端/网络异常），不再自动刷新，避免死循环
const CHUNK_RECOVER_WINDOW = 20000

let fallbackTimer = null
let pingTimer = null
let refreshTimer = null
let reloadTimer = null
let abortController = null

/** router 无组件上下文，message 走全局共享的 discrete 实例 */
const getMessage = getDiscreteMessage

/** 清除所有定时器 + 中止在途 ping */
function clearAllTimers() {
  if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null }
  if (pingTimer) { clearTimeout(pingTimer); pingTimer = null }
  if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = null }
  if (reloadTimer) { clearTimeout(reloadTimer); reloadTimer = null }
  if (abortController) { abortController.abort(); abortController = null }
}

/** 强制跳转离线诊断页 */
function goOffline(reason) {
  console.error(`[Router] ${reason}，跳转离线页`)
  clearAllTimers()
  finishLoading()
  window.location.href = '/offline'
}

/**
 * ping 本站服务器，成功返回 true
 * @param {AbortSignal} signal
 */
async function pingServer(signal) {
  try {
    const ctrl = new AbortController()
    const tid = setTimeout(() => ctrl.abort(), 10000)
    if (signal) signal.addEventListener('abort', () => ctrl.abort())
    await fetch('https://tool.lonzov.top/', { mode: 'no-cors', signal: ctrl.signal, cache: 'no-store' })
    clearTimeout(tid)
    return !ctrl.signal.aborted
  } catch {
    return false
  }
}

/** 是否为懒加载 chunk 拉取失败的典型报错（部署换 hash 后必现） */
function isChunkLoadError(error) {
  const message = error?.message || ''
  return (
    message.includes('Failed to fetch dynamically imported module') ||
    message.includes('Importing a module script failed') ||
    message.includes('error loading dynamically imported module') ||
    message.includes('Failed to load module script')
  )
}

/**
 * 切到最新构建：带一次性参数请求目标路由，强制走网络拿新 shell。
 * 不带参数直接刷新时，SW 的导航缓存会再次返回旧 shell，刷新完还是旧资源。
 * @param {import('vue-router').RouteLocationNormalized | undefined} to 加载失败时目标路由
 */
function recoverFromChunkError(to) {
  let lastAttempt = 0
  try { lastAttempt = Number(sessionStorage.getItem(CHUNK_RECOVER_KEY)) || 0 } catch { /* noop */ }

  if (Date.now() - lastAttempt < CHUNK_RECOVER_WINDOW) {
    getMessage()?.error('页面资源加载异常，请手动刷新页面重试', { duration: 8000 })
    return
  }
  try { sessionStorage.setItem(CHUNK_RECOVER_KEY, String(Date.now())) } catch { /* noop */ }

  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`
  const url = new URL(to?.fullPath || current, window.location.origin)
  url.searchParams.set(CHUNK_RECOVER_QUERY, Date.now().toString(36))
  const target = `${url.pathname}${url.search}${url.hash}`
  console.warn('[Router] 资源加载失败，切换到最新构建:', target)
  window.location.replace(target)
}

/** 先 ping 排除离线，再决定是跳离线诊断页还是切到最新构建 */
async function recoverAfterCheck(to) {
  const ok = await pingServer()
  if (!ok) {
    goOffline('资源加载失败且服务器不可达')
    return
  }
  recoverFromChunkError(to)
}

/** 清掉自愈刷新带的一次性参数，避免留在地址栏与分享链接里 */
function stripRecoveryQuery() {
  const url = new URL(window.location.href)
  if (!url.searchParams.has(CHUNK_RECOVER_QUERY)) return
  url.searchParams.delete(CHUNK_RECOVER_QUERY)
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
}

// 内置工具页的 SEO meta 映射（path slug -> meta）
const TOOL_META_MAP = {
  qjzh: {
    title: '艺术字转换工具 - 小舟工具箱',
    description: '在线 Minecraft 艺术字生成器，支持标准艺术字、上角标、下角标、拉丁文等多种模式，一键转换字母数字用于基岩版指令 UI 设计与美化。',
    keywords: 'Minecraft,艺术字,基岩版指令,UI美化,上角标,下角标,Unicode字符,小舟工具箱',
  },
  tr: {
    title: 'T显动画生成器 - 小舟工具箱',
    description: 'Minecraft 基岩版 T显打字机动画在线生成工具。输入文本即可转换为 rawtext 动画序列，支持自定义计分板名称、初始分数等参数，无需手动穷举命令。',
    keywords: 'Minecraft,T显动画,T显生成器,打字机动画,rawtext,基岩版指令,小舟工具箱',
  },
  'raw-json': {
    title: 'T显可视化编辑器 - 小舟工具箱',
    description: 'Minecraft 基岩版 T显 rawJSON 可视化编辑器，0代码轻松实现复杂嵌套文本结构。支持实时预览、导入导出 rawJSON，以及插件市场、本地插件导入与沙箱运行，适用于标题、动作栏、Boss 栏等场景。',
    keywords: 'Minecraft,T显编辑器,T显模板,rawjson编辑器,可视化编辑器,rawtext,基岩版指令,MC工具,雪球菜单,插件市场,插件,小舟工具箱',
  },
  selector: {
    title: '选择器参数编辑器 - 小舟工具箱',
    description: 'Minecraft 基岩版目标选择器参数可视化编辑器，支持嵌套结构。直观编辑 @a/@e/@p/@r/@s 选择器参数，实时预览生成的选择器指令。',
    keywords: 'Minecraft,选择器,目标选择器,参数编辑器,基岩版指令,@a,@e,@p,@r,@s,指令生成,小舟工具箱',
  },
  execute: {
    title: 'Execute语法升级工具 - 小舟工具箱',
    description: 'Minecraft 基岩版 execute 指令旧版本语法自动升级工具，一键将旧格式 execute 命令转换为新版本语法结构。',
    keywords: 'Minecraft,execute,语法升级,指令转换,基岩版,MC命令,旧版语法,新版本语法,小舟工具箱',
  },
  fuhao: {
    title: 'MC特殊符号大全 - 小舟工具箱',
    description: 'Minecraft 基岩版特殊符号合集，包含鸡腿、M币等私有区 Unicode 字符及常用特殊符号，以及空字符。点击即可复制到剪贴板，有效提升 MC 开发效率与聊天美化体验。',
    keywords: 'Minecraft,特殊符号,特殊字符,MC符号,基岩版符号,私有区字符,Unicode,鸡腿符号,M币符号,空字符,小舟工具箱',
  },
}

// 文档子页的 SEO meta 映射（docName -> meta）
const DOCS_META_MAP = {
  privacy: {
    title: '隐私政策 - 小舟工具箱',
    description: '小舟工具箱隐私政策，说明个人信息处理方式、第三方服务、Cookie 与保存期限。',
    keywords: '小舟工具箱,隐私政策,个人信息,数据保护,用户隐私,Cookie设置,Minecraft工具',
  },
  terms: {
    title: '用户协议 - 小舟工具箱',
    description: '小舟工具箱用户协议：账号注册与使用、行为规范、内容提交、注销与责任说明。',
    keywords: '小舟工具箱,用户协议,账号规则,注册,注销,使用规范',
  },
  account: {
    title: '账号与等级 - 小舟工具箱',
    description: '小舟工具箱账号说明：账号能力、等级权益、插件提交配额与昵称规则。',
    keywords: '小舟工具箱,账号,注册,账号等级,插件提交配额',
  },
  dev: {
    title: '开发文档 - 小舟工具箱',
    description: '小舟工具箱开发文档，面向第三方开发者，包含 URL 参数等说明，提升双方用户体验。',
    keywords: '小舟工具箱,文档,开发文档,开发规范,URL参数,第三方开发,Minecraft工具',
  },
  'plugin-dev': {
    title: '插件开发 · 快速开始 - 小舟工具箱',
    description: 'T显编辑器插件开发教程第一篇：插件是什么，用 Hello World 写出第一个能运行的插件。',
    keywords: '小舟工具箱,T显编辑器,插件开发,Hello World,快速开始,插件教程',
  },
  'plugin-dev/parameters': {
    title: '插件开发 · 参数 - 小舟工具箱',
    description: 'T显编辑器插件开发教程：用参数表单让插件可配置，覆盖文本、数字、开关、取色器与下拉选择。',
    keywords: '小舟工具箱,T显编辑器,插件开发,参数表单,fields,插件教程',
  },
  'plugin-dev/rawtext': {
    title: '插件开发 · 元素 - 小舟工具箱',
    description: 'T显编辑器插件开发教程：返回 rawtext 元素，混排玩家名、计分板与翻译键。',
    keywords: '小舟工具箱,T显编辑器,插件开发,rawtext,元素,selector,score,translate',
  },
  'plugin-dev/display': {
    title: '插件开发 · 展示 - 小舟工具箱',
    description: 'T显编辑器插件开发教程：用 display.markdown 生成只展示、不写入文档的内容。',
    keywords: '小舟工具箱,T显编辑器,插件开发,Markdown,展示,颜色参考表',
  },
  'plugin-dev/storage': {
    title: '插件开发 · 存储 - 小舟工具箱',
    description: 'T显编辑器插件开发教程：用字段持久化与 input.storage 记住用户上一次的输入。',
    keywords: '小舟工具箱,T显编辑器,插件开发,持久化,storage,persist',
  },
  'plugin-dev/debug': {
    title: '插件开发 · 调试 - 小舟工具箱',
    description: 'T显编辑器插件开发教程：实时预览、console 调试与常见报错对照表。',
    keywords: '小舟工具箱,T显编辑器,插件开发,调试,报错,console',
  },
  'plugin-dev/publish': {
    title: '插件开发 · 上架 - 小舟工具箱',
    description: 'T显编辑器插件开发教程：打包 zip、清单字段、开源声明与提交上架插件市场。',
    keywords: '小舟工具箱,T显编辑器,插件开发,打包,manifest,插件市场,上架',
  },
  'plugin-dev/api': {
    title: '插件开发 · 接口列表 - 小舟工具箱',
    description: 'T显编辑器插件接口速查：包格式、清单字段、参数表单、generate 返回值、rawtext 元素、storage 与运行限制。',
    keywords: '小舟工具箱,T显编辑器,插件接口,manifest,fields,rawtext,storage,插件开发文档',
  },
  faq: {
    title: '常见问题 - 小舟工具箱',
    description: '小舟工具箱常见问题解答，包含使用技巧、常见疑问与解决方案。',
    keywords: '小舟工具箱,常见问题,FAQ,使用帮助,Minecraft工具,故障排查',
  },
  promotion: {
    title: '推广合作 - 小舟工具箱',
    description: '小舟工具箱首页推广位合作说明：收录范围、展示尺寸、价格与周期、免费推广资格、素材要求与联系方式。',
    keywords: '小舟工具箱,推广合作,首页推广位,广告合作,Minecraft推广,广告位投放',
  },
  'third-party': {
    title: '第三方组件与许可声明 - 小舟工具箱',
    description: '小舟工具箱使用的第三方组件、字体资源及其许可证与修改情况说明。',
    keywords: '小舟工具箱,第三方组件,开源声明,开源许可证,字体授权,MIT,Apache',
  },
}

/**
 * 解析 /docs/:docName 动态路由的 SEO meta
 * @param {string} docName - 文档名（如 "privacy"）
 * @returns {object|null} 对应的 meta 对象，无匹配返回 null
 */
function resolveDocsMeta(docName) {
  const slug = docName.replace(/\/+$/, '')
  return DOCS_META_MAP[slug] || null
}

/**
 * 解析 /c/:path 动态路由的 SEO meta
 * @param {string} path - 路由路径（如 "qjzh"、"tr/"）
 * @returns {object|null} 对应的 meta 对象，无匹配返回 null
 */
function resolveToolMeta(path) {
  const slug = path.replace(/\/+$/, '')
  return TOOL_META_MAP[slug] || null
}

// 懒加载组件引用（复用实例避免重复 import）
const DocsView = () => import('../views/DocsView.vue')
const SubmitView = () => import('../views/SubmitView.vue')
const DownView = () => import('../views/DownView.vue')
const WorkspaceView = () => import('../components/WorkspaceView.vue')
const SettingsView = () => import('../views/SettingsView.vue')
const ChangelogView = () => import('../views/ChangelogView.vue')
const NotFoundView = () => import('../views/NotFoundView.vue')
const ConsoleLayout = () => import('../console/ConsoleLayout.vue')
const ConsoleOverview = () => import('../console/pages/ConsoleOverview.vue')
const ConsoleCards = () => import('../console/pages/ConsoleCards.vue')
const ConsoleNotices = () => import('../console/pages/ConsoleNotices.vue')
const ConsoleAnnouncements = () => import('../console/pages/ConsoleAnnouncements.vue')
const ConsolePromo = () => import('../console/pages/ConsolePromo.vue')
const ConsolePeople = () => import('../console/pages/ConsolePeople.vue')
const ConsoleDownloads = () => import('../console/pages/ConsoleDownloads.vue')
const ConsoleLogs = () => import('../console/pages/ConsoleLogs.vue')
const ConsoleSubmissions = () => import('../console/pages/ConsoleSubmissions.vue')
const ConsolePlugins = () => import('../console/pages/ConsolePlugins.vue')
const ConsoleFeedback = () => import('../console/pages/ConsoleFeedback.vue')
const ConsoleAccounts = () => import('../console/pages/ConsoleAccounts.vue')
const ConsoleInvites = () => import('../console/pages/ConsoleInvites.vue')
const ConsoleStats = () => import('../console/pages/ConsoleStats.vue')
const ConsoleMembers = () => import('../console/pages/ConsoleMembers.vue')
const ConsoleSystem = () => import('../console/pages/ConsoleSystem.vue')
const ConsoleSystemAssets = () => import('../console/pages/ConsoleSystemAssets.vue')
const ConsoleSystemTasks = () => import('../console/pages/ConsoleSystemTasks.vue')
const ConsoleSystemSettings = () => import('../console/pages/ConsoleSystemSettings.vue')
const ConsoleLogin = () => import('../console/pages/ConsoleElevate.vue')
const DevOptionsView = () => import('../views/DevOptionsView.vue')
const AccountAuthView = () => import('../account/pages/AuthView.vue')
const AccountForgotView = () => import('../account/pages/ForgotPasswordView.vue')
const AccountLayout = () => import('../account/AccountLayout.vue')
const AccountCenterView = () => import('../account/pages/AccountCenterView.vue')
const AccountSubmissionsView = () => import('../account/pages/AccountSubmissionsView.vue')

// 已知的文档页面路径（具体静态路由，用于 SSG 预渲染）
const KNOWN_DOCS = [
  { slug: 'privacy', meta: DOCS_META_MAP.privacy },
  { slug: 'terms', meta: DOCS_META_MAP.terms },
  { slug: 'account', meta: DOCS_META_MAP.account },
  { slug: 'faq', meta: DOCS_META_MAP.faq },
  { slug: 'dev', meta: DOCS_META_MAP.dev },
  { slug: 'plugin-dev', meta: DOCS_META_MAP['plugin-dev'] },
  { slug: 'plugin-dev/parameters', meta: DOCS_META_MAP['plugin-dev/parameters'] },
  { slug: 'plugin-dev/rawtext', meta: DOCS_META_MAP['plugin-dev/rawtext'] },
  { slug: 'plugin-dev/display', meta: DOCS_META_MAP['plugin-dev/display'] },
  { slug: 'plugin-dev/storage', meta: DOCS_META_MAP['plugin-dev/storage'] },
  { slug: 'plugin-dev/debug', meta: DOCS_META_MAP['plugin-dev/debug'] },
  { slug: 'plugin-dev/publish', meta: DOCS_META_MAP['plugin-dev/publish'] },
  { slug: 'plugin-dev/api', meta: DOCS_META_MAP['plugin-dev/api'] },
  { slug: 'promotion', meta: DOCS_META_MAP.promotion },
  { slug: 'third-party', meta: DOCS_META_MAP['third-party'] },
]

// 已知的下载页面路径（具体静态路由，用于 SSG 预渲染）
const KNOWN_DOWNLOADS = Object.keys(DOWNLOAD_PAGES).map((slug) => ({
  slug,
  meta: resolveDownloadMeta(slug),
}))

// 已知的工具页面路径（具体静态路由，用于 SSG 预渲染）
const KNOWN_TOOLS = [
  { slug: 'qjzh', meta: TOOL_META_MAP.qjzh },
  { slug: 'tr', meta: TOOL_META_MAP.tr },
  { slug: 'raw-json', meta: TOOL_META_MAP['raw-json'] },
  { slug: 'selector', meta: TOOL_META_MAP.selector },
  { slug: 'execute', meta: TOOL_META_MAP.execute },
  { slug: 'fuhao', meta: TOOL_META_MAP.fuhao },
]

export const routes = [
  {
    path: '/',
    name: 'home',
    component: HomeView,
    meta: {
      title: '小舟工具箱 - Minecraft 基岩版指令工具聚合平台',
      description: '小舟工具箱是一个简洁高效的 Minecraft 工具导航网站，聚合各类 MC 相关工具、文档与社区资源。包含指令工具、文档百科、社区论坛、资源素材等分类。',
      keywords: 'Minecraft,基岩版,MC工具,指令生成器,艺术字,T显编辑器,命令助手,小舟工具箱,MC导航',
    },
  },
  {
    path: '/docs',
    name: 'docs-index',
    component: DocsView,
    props: { docName: '' },
    meta: {
      title: '关于本站 - 小舟工具箱',
      description: '查看小舟工具箱的项目文档、隐私政策、使用指南等信息。',
      keywords: '小舟工具箱,项目文档,使用指南,隐私政策',
    },
  },
  // 已知文档页的具体静态路由（SSG 预渲染）；插件开发文档的子页路径带斜杠，路由名换成短横线
  ...KNOWN_DOCS.map(({ slug, meta }) => ({
    path: `/docs/${slug}`,
    name: `docs-${slug.replace(/\//g, '-')}`,
    component: DocsView,
    props: { docName: slug },
    meta,
  })),
  // 未知文档页的兜底动态路由（客户端 SPA 处理）
  {
    path: '/docs/:docName(.*)',
    name: 'docs',
    component: DocsView,
    props: true,
  },
  {
    path: '/submit',
    name: 'submit',
    component: SubmitView,
    meta: {
      title: '网址提交 - 小舟工具箱',
      description: '向小舟工具箱提交您推荐的 Minecraft 相关工具或资源网址。',
      keywords: '网址提交,Minecraft工具推荐,MC资源投稿',
    },
  },
  {
    path: '/donate',
    name: 'donate',
    component: DocsView,
    props: { docName: 'donate' },
    meta: {
      title: '打赏支持 - 小舟工具箱',
      description: '支持小舟工具箱的持续运营，通过微信、支付宝、QQ打赏，或前往爱发电赞助。所有打赏收入用于补贴服务器与开发成本。',
      keywords: '小舟工具箱,打赏,赞助,爱发电,捐赠,支持',
    },
  },
  // 已知下载页的具体静态路由（SSG 预渲染）
  ...KNOWN_DOWNLOADS.map(({ slug, meta }) => ({
    path: `/down/${slug}`,
    name: `download-${slug}`,
    component: DownView,
    props: { path: slug },
    meta,
  })),
  // 未知下载页的兜底动态路由（客户端 SPA 处理）
  {
    path: '/down/:path(.*)',
    name: 'download',
    component: DownView,
    props: true,
  },
  // 已知工具页的具体静态路由（SSG 预渲染）
  ...KNOWN_TOOLS.map(({ slug, meta }) => ({
    path: `/c/${slug}`,
    name: `tool-${slug}`,
    component: WorkspaceView,
    props: { path: slug },
    meta,
  })),
  // 未知工具页的兜底动态路由（客户端 SPA 处理）
  {
    path: '/c/:path(.*)',
    name: 'workspace',
    component: WorkspaceView,
    props: true,
  },
  // 站外站点 iframe 嵌入路由：复用工作站视图，独立目录 /embed/（robots.txt 已屏蔽）
  {
    path: '/embed/:path(.*)',
    name: 'external',
    component: WorkspaceView,
    props: true,
  },
  {
    path: '/changelog',
    name: 'changelog',
    component: ChangelogView,
    meta: {
      title: '更新日志 - 小舟工具箱',
      description: '小舟工具箱的版本更新记录，按版本倒序列出每个版本的新增、优化与修复内容。',
      keywords: '小舟工具箱,更新日志,版本记录,更新内容,changelog',
    },
  },
  {
    path: '/settings',
    name: 'settings',
    component: SettingsView,
    meta: {
      title: '设置 - 小舟工具箱',
      description: '小舟工具箱全局设置，自定义主题模式等偏好。',
      keywords: '小舟工具箱,设置,主题模式,偏好设置',
    },
  },
  // 访客账号：登录、注册、找回密码、账号中心。三者与 /console 同款处理，
  // 不参与预渲染也不进 sitemap（见 vite.config.js 的 includedRoutes 与 scripts/generate-seo.js）。
  {
    path: '/login',
    name: 'login',
    component: AccountAuthView,
    meta: {
      title: '登录 - 小舟工具箱',
    },
  },
  // 登录与注册共用一页，注册状态用片段标识区分；旧地址保留跳转，邀请链接与书签不会断
  {
    path: '/register',
    name: 'register',
    redirect: (to) => ({ path: '/login', hash: '#register', query: to.query }),
  },
  {
    path: '/forgot',
    name: 'forgot-password',
    component: AccountForgotView,
    meta: {
      title: '找回密码 - 小舟工具箱',
    },
  },
  {
    path: '/account',
    component: AccountLayout,
    children: [
      {
        path: '',
        name: 'account',
        component: AccountCenterView,
        meta: {
          title: '账号中心 - 小舟工具箱',
        },
      },
      {
        path: 'submissions',
        name: 'account-submissions',
        component: AccountSubmissionsView,
        meta: {
          title: '我的提交 - 小舟工具箱',
        },
      },
    ],
  },
  // 控制台：仅客户端使用，不参与预渲染（includedRoutes 在 vite.config.js）也不进 sitemap
  // （见 scripts/generate-seo.js 的 DISALLOW_PATHS）。子页面在 ConsoleLayout 的 children 下登记。
  // 登录页与控制台布局同级：未登录时不该注册控制台目录，登录后由守卫送回 /console。
  {
    path: '/console/login',
    name: 'console-login',
    component: ConsoleLogin,
    meta: {
      title: '验证身份 - 小舟工具箱',
    },
  },
  {
    path: '/console',
    component: ConsoleLayout,
    children: [
      {
        path: '',
        name: 'console-overview',
        component: ConsoleOverview,
        meta: {
          title: '概览 - 控制台 - 小舟工具箱',
        },
      },
      {
        path: 'cards',
        name: 'console-cards',
        component: ConsoleCards,
        meta: {
          title: '卡片管理 - 控制台 - 小舟工具箱',
          permission: 'cards.write',
        },
      },
      {
        path: 'notices',
        name: 'console-notices',
        component: ConsoleNotices,
        meta: {
          title: '公告管理 - 控制台 - 小舟工具箱',
          permission: 'notices.write',
        },
      },
      {
        path: 'announcements',
        name: 'console-announcements',
        component: ConsoleAnnouncements,
        meta: {
          title: '弹窗公告 - 控制台 - 小舟工具箱',
          permission: 'notices.write',
        },
      },
      {
        path: 'promo',
        name: 'console-promo',
        component: ConsolePromo,
        meta: {
          title: '推广位 - 控制台 - 小舟工具箱',
          permission: 'promo.write',
        },
      },
      {
        path: 'people',
        name: 'console-people',
        component: ConsolePeople,
        meta: {
          title: '共建者与打赏 - 控制台 - 小舟工具箱',
          permission: 'people.write',
        },
      },
      {
        path: 'downloads',
        name: 'console-downloads',
        component: ConsoleDownloads,
        meta: {
          title: '下载页 - 控制台 - 小舟工具箱',
          permission: 'downloads.write',
        },
      },
      {
        path: 'submissions',
        name: 'console-submissions',
        component: ConsoleSubmissions,
        meta: {
          title: '网址提交审核 - 控制台 - 小舟工具箱',
          permission: 'cards.review',
        },
      },
      // 账号中心已迁到公开站：旧地址保留为跳转，避免书签与旧链接落进 404
      {
        path: 'account',
        redirect: '/account',
      },
      {
        path: 'plugins',
        name: 'console-plugins',
        component: ConsolePlugins,
        meta: {
          title: '插件市场审核 - 控制台 - 小舟工具箱',
          permission: 'plugins.review',
        },
      },
      {
        path: 'feedback',
        name: 'console-feedback',
        component: ConsoleFeedback,
        meta: {
          title: '反馈处理 - 控制台 - 小舟工具箱',
          permission: 'feedback.manage',
        },
      },
      {
        path: 'members',
        name: 'console-members',
        component: ConsoleMembers,
        meta: {
          title: '访客账号 - 控制台 - 小舟工具箱',
          permission: 'members.manage',
        },
      },
      {
        path: 'invites',
        name: 'console-invites',
        component: ConsoleInvites,
        meta: {
          title: '邀请码 - 控制台 - 小舟工具箱',
          permission: 'members.manage',
        },
      },
      {
        path: 'stats',
        name: 'console-stats',
        component: ConsoleStats,
        meta: {
          title: '运营统计 - 控制台 - 小舟工具箱',
          // 各模块由接口按权限下发，命中任一权限即可进入页面
          permissions: ['members.manage', 'cards.review', 'feedback.manage', 'plugins.review'],
        },
      },
      {
        path: 'system',
        component: ConsoleSystem,
        meta: {
          title: '系统设置 - 控制台 - 小舟工具箱',
        },
        // 系统设置是分组而非页面：子页各有权限点（system.manage / accounts.manage /
        // logs.read），父级不再统一要求 system.manage，否则后两者账号会被拦在门外。
        // 精确路径 /console/system 的落地由 ConsoleSystem 按第一个可访问子页决定。
        children: [
          {
            path: 'settings',
            name: 'console-system-settings',
            component: ConsoleSystemSettings,
            meta: {
              title: '系统设置 - 控制台 - 小舟工具箱',
              headerTitle: '系统设置',
              headerDescription: '',
              headerIcon: Settings24Regular,
              permission: 'system.manage',
            },
          },
          {
            path: 'assets',
            name: 'console-system-assets',
            component: ConsoleSystemAssets,
            meta: {
              title: '图片资产 - 系统设置 - 控制台 - 小舟工具箱',
              headerTitle: '图片资产',
              headerDescription: '',
              headerIcon: Image24Regular,
              permission: 'system.manage',
            },
          },
          {
            path: 'tasks',
            name: 'console-system-tasks',
            component: ConsoleSystemTasks,
            meta: {
              title: '定时任务 - 系统设置 - 控制台 - 小舟工具箱',
              headerTitle: '定时任务',
              headerDescription: '',
              headerIcon: Clock24Regular,
              permission: 'system.manage',
            },
          },
          {
            path: 'accounts',
            name: 'console-system-accounts',
            component: ConsoleAccounts,
            meta: {
              title: '账号管理 - 系统设置 - 控制台 - 小舟工具箱',
              headerTitle: '账号管理',
              headerDescription: '',
              headerIcon: People24Regular,
              permission: 'accounts.manage',
            },
          },
          {
            path: 'logs',
            name: 'console-system-logs',
            component: ConsoleLogs,
            meta: {
              title: '审计日志 - 系统设置 - 控制台 - 小舟工具箱',
              headerTitle: '审计日志',
              headerDescription: '',
              headerIcon: History24Regular,
              permission: 'logs.read',
            },
          },
        ],
      },
    ],
  },
  {
    path: '/offline',
    name: 'offline',
    component: OfflineDiagnostic,
    meta: {
      title: '连接失败 - 小舟工具箱',
    },
  },
  // 开发者选项：入口是页脚「本站已运行」连点 5 次。生产环境也注册，方便线上排障，
  // 因此必须排除预渲染与收录（见 vite.config 的 includedRoutes、scripts/generate-seo.js 的 DISALLOW_PATHS）。
  {
    path: '/dev/options',
    name: 'dev-options',
    component: DevOptionsView,
    meta: {
      title: '开发者选项 - 小舟工具箱',
    },
  },
  // 开发专用预览页：仅 dev 注册，不进生产产物、不进 sitemap（见 scripts/route-list.js 的过滤）
  ...(import.meta.env.DEV
    ? [
        {
          path: '/dev/palette',
          name: 'dev-palette',
          component: () => import('../views/DevPaletteView.vue'),
        },
        {
          path: '/dev/markdown',
          name: 'dev-markdown',
          component: () => import('../views/DevMarkdownView.vue'),
        },
        {
          path: '/dev/components',
          name: 'dev-components',
          component: () => import('../views/DevComponentsView.vue'),
        },
      ]
    : []),
  {
    path: '/:pathMatch(.*)*',
    name: 'not-found',
    component: NotFoundView,
  },
]

export { resolveToolMeta, resolveDocsMeta, resolveDownloadMeta }
export default routes

/**
 * 为给定 router 实例附加导航守卫（顶部加载条 + SEO head）
 * ViteSSG 回调中调用此函数，客户端/SSR 共用
 */
export function setupRouterGuards(router) {
  // 账号中心要求已登录：这里只看服务端下发的提示 Cookie（非凭证），真正的鉴权在接口侧，
  // 伪造它最多让页面自己请求失败并回到登录页。
  router.beforeEach((to, from, next) => {
    if (to.path === '/login' && to.query.redirect !== undefined) {
      // 非法回跳参数在进入登录页前就地规范化，页面读取时不需要再判一次
      const redirect = sanitizeRedirect(to.query.redirect, '/account')
      if (redirect !== to.query.redirect) {
        next({ path: '/login', query: { ...to.query, redirect } })
        return
      }
    }

    if (!to.path.startsWith('/account')) {
      next()
      return
    }
    if (!hasSessionHint()) {
      next({ path: '/login', query: { redirect: to.fullPath } })
      return
    }
    next()
  })

  // 控制台访问控制：没有会话痕迹直接去登录页，有痕迹但未提权由提权页处理。
  // 两者恢复动作不同，所以不能都送回登录页。
  router.beforeEach((to, from, next) => {
    if (!to.path.startsWith('/console')) { next(); return }

    const isLoginRoute = to.path === '/console/login'
    const signedIn = hasSessionHint()

    if (isLoginRoute && to.query.redirect !== undefined) {
      const redirect = sanitizeRedirect(to.query.redirect, '/console')
      if (redirect !== to.query.redirect) {
        next({ path: '/console/login', query: { ...to.query, redirect } })
        return
      }
    }

    if (!signedIn && !isLoginRoute) {
      next({ path: '/login', query: { redirect: to.fullPath } })
      return
    }
    next()
  })

  // 路由前置守卫：进度条 + 超时 / ping / 刷新 / 兜底（仅客户端）
  router.beforeEach((to, from, next) => {
    if (typeof window === 'undefined') { next(); return }

    if (to.path !== from.path && to.name !== 'offline') {
      clearAllTimers()

      const navStart = Date.now()
      let alreadyRefreshed = false
      try {
        alreadyRefreshed = sessionStorage.getItem(SESSION_KEY) === '1'
      } catch { /* noop */ }

      console.log(
        `[Router] 开始导航: ${from.path} → ${to.path}`,
        `(已刷新:${alreadyRefreshed ? '是' : '否'})`,
      )

      // ---- 定时器 1：8s ping 本站 ----
      // 成功 → 动态安排刷新（对齐 15s 时间线）
      // 失败 → 立即跳 /offline
      const controller = new AbortController()
      abortController = controller
      pingTimer = setTimeout(async () => {
        const elapsed = Date.now() - navStart
        console.log(`[Router] ${elapsed}ms 未完成，开始 ping 服务器...`)
        const ok = await pingServer(controller.signal)
        if (controller.signal.aborted) return

        if (!ok) {
          goOffline('服务器 ping 失败')
        } else {
          console.log('[Router] 服务器连通正常，安排刷新')
          const remaining = Math.max(0, REFRESH_AT - (Date.now() - navStart))
          refreshTimer = setTimeout(() => {
            if (alreadyRefreshed) {
              console.log('[Router] 已刷新过一次，本轮不再刷新，等待 30s 兜底')
              return
            }
            console.warn(`[Router] 加载超过 15s 且服务器连通，跳转目标页: ${to.path}`)
            try { sessionStorage.setItem(SESSION_KEY, '1') } catch { /* noop */ }
            if (getMessage()) {
              getMessage().warning('加载过久，正在刷新重试…')
            }
            reloadTimer = setTimeout(() => { window.location.href = to.path }, 600)
          }, remaining)
        }
      }, PING_DELAY)

      // ---- 定时器 2：30s 最终兜底 ----
      fallbackTimer = setTimeout(() => {
        goOffline('30s 兜底超时')
      }, FALLBACK_TIMEOUT)

      startLoading()
    }
    next()
  })

  // 路由错误处理：懒加载 chunk 失败说明页面跑的是旧构建，切到最新构建；先 ping 排除离线
  router.onError((error, to) => {
    if (!isChunkLoadError(error)) return
    clearAllTimers()
    finishLoading()
    recoverAfterCheck(to)
  })

  // 路由后置守卫：导航成功 → 清除所有定时器 + 清除刷新标记
  router.afterEach((to) => {
    clearAllTimers()
    try {
      sessionStorage.removeItem(SESSION_KEY)
      // 导航成功说明当前构建可用，下次再遇到 chunk 失败可以重新触发一次自愈
      sessionStorage.removeItem(CHUNK_RECOVER_KEY)
    } catch { /* noop */ }
    console.log(`[Router] 导航完成: ${to.path}`)

    setTimeout(finishLoading, 100)
  })

  return router
}

/**
 * 创建完整的 router 实例（用于 vite-ssg 和传统 dev 模式）
 * @returns {import('vue-router').Router}
 */
export function createRouterInstance() {
  // 必须在 createWebHistory 读取 location 之前清掉自愈参数，路由初始化后才是干净 URL
  stripRecoveryQuery()
  const router = createRouter({
    history: createWebHistory(import.meta.env.BASE_URL),
    routes,
  })
  return setupRouterGuards(router)
}

// 向后兼容：默认导出一个已创建好的 router 实例（仅客户端可用）
// vite-ssg 在 SSR 构建时使用 createMemoryHistory，不依赖此实例
const router = typeof window !== 'undefined' ? createRouterInstance() : null
export { router }
