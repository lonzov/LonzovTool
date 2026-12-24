<script setup>
import { computed, h, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { NCascader, NCollapseTransition, NCode, NDropdown, NDynamicTags, NDrawer, NDrawerContent, NIcon, NInput, NPagination, NProgress, NSelect, NSkeleton, NTooltip, useMessage } from 'naive-ui'
import {
  ArrowClockwise24Regular, ArrowDownload24Regular, ArrowUndo24Regular, ArrowUpload24Regular,
  CheckmarkCircle24Regular, ChevronDown24Regular, ChevronUp24Regular, Delete24Regular,
  DismissCircle24Regular, Edit24Regular, Filter24Regular, LockClosed24Regular, PuzzlePiece24Regular,
  Search24Regular,
} from '@vicons/fluent'
import RawJsonPluginPreview from '../../components/tools/RawJsonPluginPreview.vue'
import AppButton from '../../components/ui/AppButton.vue'
import SheetHandle from '../../components/ui/SheetHandle.vue'
import CapabilityBanModal from '../components/CapabilityBanModal.vue'
import CodeTextarea from '../components/CodeTextarea.vue'
import ConsolePanel from '../components/ConsolePanel.vue'
import { avatarDataUri } from '../../account/avatar.js'
import { confirmDialog } from '../../composables/useConfirm.js'
import { useIsMobile } from '../../composables/useIsMobile.js'
import { useMobileSheet } from '../../composables/useMobileSheet.js'
import { reduceMotion } from '../../composables/useMotion.js'
import { consoleFetch } from '../consoleRequest.js'
import { usePermissions } from '../usePermissions.js'
import { useSensitiveTrust } from '../useSensitiveTrust.js'
import { prepareImage } from '../../utils/iconUpload.js'
import { validatePluginPreviewForManifest } from '../../utils/pluginPreview.js'
import { buildPluginZip, downloadBlob } from '../../utils/pluginZip.js'
import { normalizeManifest, PLUGIN_LICENSES, PLUGIN_LICENSE_MAP } from '../../utils/pluginRuntime.js'
import { clearReviewDraft, loadReviewDraft, saveReviewDraft } from '../pluginReviewDraft.js'

const message = useMessage()
const route = useRoute()
const { ensureTrust, ensureReceipt } = useSensitiveTrust()
const { isMobile } = useIsMobile()
const { can, account: consoleAccount } = usePermissions()
const { mobile, sheetPlacement, sheetWidth, sheetHeight, sheetHeaderStyle, sheetStyle } =
  useMobileSheet(isMobile, {
    width: 680,
    desktopStyle: {
      background: 'var(--background)',
      borderLeft: '1px solid var(--border)',
      boxShadow: 'var(--shadow-drawer)',
    },
  })

const FILTERS = [
  { label: '待审核', value: 'pending' },
  { label: '已上架', value: 'approved' },
  { label: '已拒绝', value: 'rejected' },
  { label: '已撤回', value: 'withdrawn' },
  { label: '已替代', value: 'superseded' },
  { label: '全部', value: '' },
]

const STATUS_LABEL = {
  pending: { text: '待审核', tone: 'warning' },
  approved: { text: '已上架', tone: 'success' },
  rejected: { text: '已拒绝', tone: 'destructive' },
  withdrawn: { text: '已撤回', tone: 'muted' },
  superseded: { text: '已替代', tone: 'muted' },
}

const PAGE_SIZE = 12
// 审核编辑预检与后端同一组上限：标签数量/单标签长度、文本字段长度、图标/日志/清单/源码体积
const EDIT_LIMITS = {
  name: 80,
  summary: 200,
  description: 4000,
  category: 40,
  tags: 6,
  tagLength: 7,
  iconDataUrl: 120000,
  iconBytes: 64 * 1024,
  changelogBytes: 5 * 1024,
  manifestBytes: 64 * 1024,
  sourceBytes: 2 * 1024 * 1024,
}
const EDIT_FIELD_ORDER = ['name', 'category', 'summary', 'description', 'tags', 'icon', 'changelog', 'manifest', 'source']
/** 审核草稿按控制台账号隔离；取不到 uid 时插件审核草稿不落盘（见 pluginReviewDraft.js） */
const draftUid = computed(() => Number(consoleAccount.value?.uid) || 0)

const filter = ref('pending')
const items = ref([])
const total = ref(0)
const page = ref(1)
const loading = ref(false)
const errorText = ref('')

const query = ref('')
const category = ref('')
const tag = ref('')
const categories = ref([])
const tags = ref([])
let searchTimer = null
let requestVersion = 0

// ===== 状态分类栏：单行横向滚动 =====
const tabScroller = ref(null)
const tabScroll = ref({ left: false, right: false })
let tabResizeObserver = null

const hasActiveFilter = computed(() => Boolean(category.value || tag.value))
const filterValue = computed(() => {
  const values = []
  if (category.value) values.push(`category:${category.value}`)
  if (tag.value) values.push(`tag:${tag.value}`)
  return values
})
const filterOptions = computed(() => [
  {
    label: '分类',
    value: 'group-category',
    children: [
      { label: '全部分类', value: 'category:__all__' },
      ...categories.value.map(value => ({ label: value, value: `category:${value}` })),
    ],
  },
  {
    label: '标签',
    value: 'group-tag',
    children: [
      { label: '全部标签', value: 'tag:__all__' },
      ...tags.value.map(value => ({ label: value, value: `tag:${value}` })),
    ],
  },
])

const searching = computed(() => Boolean(query.value.trim()))
const emptyTitle = computed(() => {
  if (searching.value || hasActiveFilter.value) return '没有符合条件的插件'
  return filter.value === 'pending' ? '没有待审核的插件提交' : '没有符合状态的提交'
})
const activeFilterCount = computed(() => (
  Number(Boolean(category.value)) + Number(Boolean(tag.value))
))

const avatars = computed(() => new Map(items.value.map(item => [item.id, avatarDataUri(item.owner_uid, 28)])))

const drawerOpen = ref(false)
const detail = ref(null)
const detailLoading = ref(false)
const detailError = ref('')
const note = ref('')
const noteInputRef = ref(null)
const acting = ref(false)
const reviewBlock = ref(null)
const detailReady = computed(() => (
  !detailLoading.value && !detailError.value && Boolean(detail.value?.state_sha256)
))
const notePlaceholder = computed(() => {
  if (detailError.value) return '详情读取失败，暂时不能填写备注'
  if (detailLoading.value) return '正在读取详情…'
  return '拒绝或下架时必填，会展示给提交者；通过时可留空'
})
let detailSeq = 0
let openIntent = 0

const EDIT_FIELD_LABELS = {
  name: '名称',
  summary: '简介',
  description: '详细说明',
  category: '分类',
  tags: '标签',
  icon: '图标',
  license: '开源声明',
  changelog: '更新日志',
  manifest: '清单',
  source: '入口源码',
}

const editOpen = ref(false)
const editForm = ref(createEditForm(null))
const editErrors = ref({})
const editRestored = ref(false)
const iconBusy = ref(false)
const iconInputRef = ref(null)
const editFieldEls = new Map()
let draftTimer = null
// 打开详情时先重置表单再异步读草稿，期间不能让 watch 把草稿当成「已还原为原始值」清掉
let draftWatchPaused = false

const editDiffKeys = computed(() => diffEditKeys(detail.value, editForm.value))
const hasEdits = computed(() => editDiffKeys.value.length > 0)
const editDirtyLabels = computed(() => editDiffKeys.value.map(key => EDIT_FIELD_LABELS[key]))

/**
 * 审核抽屉预览：有未保存修改时跟随编辑表单里的清单（通过时会一并提交），否则用详情里的原始清单。
 * 详情未就绪前不解析清单，避免加载中或读取失败时把空清单误报成预览不合法。
 */
const previewState = computed(() => {
  if (!detailReady.value) return { raw: '', overrideError: '' }
  const manifest = hasEdits.value ? parseManifestText(editForm.value.manifestText) : detail.value?.manifest
  if (hasEdits.value && !manifest) {
    return { raw: '', overrideError: '清单不是合法 JSON，无法读取预览' }
  }
  const value = manifest?.preview
  if (value === undefined || value === null) return { raw: '', overrideError: '' }
  if (typeof value !== 'string') return { raw: '', overrideError: '预览必须是字符串' }
  return { raw: value, overrideError: '' }
})

const banOpen = ref(false)
const banTarget = ref({ uid: 0, label: '' })
const canBanSubmitter = computed(() => (
  can('members.manage') && Number(detail.value?.owner_uid) > 0 && !detail.value?.is_own
))

function menuIcon(component, color) {
  return () => h(NIcon, { component, size: 16, color })
}

/** 次要操作收进「更多」：撤回为待审核（仅已上架）、下载插件包、封禁、删除 */
const detailMoreOptions = computed(() => {
  const item = detail.value
  if (!item) return []
  const notReady = !detailReady.value
  const options = []
  if (item.status === 'approved' && item.can_review) {
    options.push({
      label: '撤回为待审核',
      key: 'pending',
      icon: menuIcon(ArrowUndo24Regular),
      disabled: notReady,
    })
  }
  options.push({
    label: '下载插件包',
    key: 'download',
    icon: menuIcon(ArrowDownload24Regular),
    disabled: notReady || !item.manifest || !item.source,
  })
  options.push({
    label: '封禁提交者',
    key: 'ban',
    icon: menuIcon(LockClosed24Regular),
    disabled: notReady || !canBanSubmitter.value,
  })
  options.push({
    label: '删除',
    key: 'delete',
    icon: menuIcon(Delete24Regular, 'var(--destructive)'),
    props: { style: 'color: var(--destructive)' },
    disabled: notReady,
  })
  return options
})

function downloadSubmission() {
  const item = detail.value
  if (!item) return
  if (!detailReady.value) {
    message.warning(detailError.value ? '详情读取失败，请重试后再下载' : '正在读取详情，请稍后再试')
    return
  }
  if (!item.manifest || !item.source) {
    message.warning('详情缺少清单或源码，无法打包下载')
    return
  }
  try {
    const blob = buildPluginZip({
      manifest: item.manifest,
      source: item.source,
      iconUrl: item.icon,
      changelog: item.changelog,
    })
    downloadBlob(blob, `${item.plugin_id}-${item.version}.zip`)
    message.success('已下载插件包')
  } catch (error) {
    message.error(error?.message || '打包插件失败，请稍后重试')
  }
}

function onMoreSelect(key) {
  const item = detail.value
  if (!item) return
  if (key === 'download') {
    downloadSubmission()
    return
  }
  if (key === 'ban') {
    if (canBanSubmitter.value) openBanModal()
    return
  }
  if (key === 'delete') {
    removeItem(item)
    return
  }
  if (key === 'pending') {
    if (!item.can_review) return
    review(item, key)
  }
}

const analysis = ref(null)
const analysisJob = ref(null)
const analysisConfigured = ref(false)
const analysisLoading = ref(false)
const analysisRunning = ref(false)
const analysisStalled = ref(false)
const analysisRetrying = ref(false)
const analysisLoadFailed = ref(false)
const analysisError = ref('')
const analysisExpanded = ref(false)
const analysisEditsStale = ref(false)
const analysisContextSha = ref('')
const ANALYSIS_POLL_INTERVAL_MS = 2000
// 轮询偶发失败（网络抖动/网关超时）先自动补两次，仍失败才交给「继续查询」手动重试
const ANALYSIS_POLL_RETRY_DELAYS = [3000, 6000]
let analysisPollTimer = null
let analysisSeq = 0
let analysisForceRun = false
let analysisPollRetries = 0

const QUESTION_LABELS = {
  risk_level: '整体风险',
  has_network: '网络 / 远程加载',
  obfuscated: '混淆 / 隐藏行为',
  matches_description: '与描述一致',
  logic_risk: '逻辑风险',
  needs_manual: '需人工复核',
  category: '分类判断',
}

/** 每个问题的“坏方向”：值越大越需要注意；与描述一致则相反 */
const NEGATIVE_QUESTIONS = new Set(['has_network', 'obfuscated', 'logic_risk', 'needs_manual'])

/** 风险等级用短标签展示，模型返回的完整标准放在 title 里，避免长句挤满一行 */
const RISK_SHORT_LABELS = ['无明显风险', '低风险', '中风险', '高风险']
const CATEGORY_LABELS = {
  generator: '生成内容',
  animation: '动画 / 逐帧',
  text: '文本 / 颜色',
  tool: '工具',
  other: '其他',
}

const analysisAnswers = computed(() => analysis.value?.result || {})
const analysisBusy = computed(() => ['queued', 'running'].includes(analysisJob.value?.status))
const analysisStale = computed(() => (
  Boolean(analysis.value) && (
    Boolean(analysis.value.stale)
    || analysisEditsStale.value
    || Boolean(
      analysisContextSha.value
      && detail.value?.state_sha256
      && analysisContextSha.value !== detail.value.state_sha256
    )
  )
))
const analysisButtonText = computed(() => {
  if (analysisRunning.value) {
    return analysisJob.value?.status === 'queued' ? '排队中…' : '分析中…'
  }
  if (analysisBusy.value && analysisStalled.value) return '继续查询'
  return analysis.value ? '重新分析' : '运行分析'
})

const answersComplete = computed(() => {
  const answers = analysisAnswers.value
  return (
    typeof answers.risk_level?.score === 'number' &&
    typeof answers.has_network?.noul === 'number' &&
    typeof answers.obfuscated?.noul === 'number' &&
    typeof answers.matches_description?.noul === 'number' &&
    typeof answers.logic_risk?.noul === 'number' &&
    typeof answers.needs_manual?.noul === 'number' &&
    Boolean(answers.category?.choice)
  )
})

const staticHits = computed(() => {
  const hits = analysisAnswers.value._meta?.static_facts?.pattern_hits
  if (!hits || typeof hits !== 'object') return []
  return Object.entries(hits)
    .filter(([, count]) => Number(count) > 0)
    .map(([key, count]) => `${key}×${count}`)
})

const suggestion = computed(() => {
  if (!analysis.value || analysis.value.status !== 'ok') return null
  if (analysisBusy.value) {
    return { tone: 'warning', text: '分析任务进行中，请等待结果' }
  }
  if (hasEdits.value) {
    return { tone: 'warning', text: '审核修改尚未应用，当前报告基于修改前内容，不能作为新内容的判断依据' }
  }
  if (analysisStale.value) {
    return { tone: 'warning', text: '报告已过期，请重新分析后再判断' }
  }
  if (!answersComplete.value) {
    return { tone: 'warning', text: '报告不完整，建议人工逐行复核' }
  }
  if (sourceTruncated.value) {
    return { tone: 'warning', text: '源码被截断，结论只覆盖前 40K 字符' }
  }
  if (staticHits.value.length) {
    return { tone: 'warning', text: '静态检查有命中项，建议人工核对' }
  }
  const answers = analysisAnswers.value
  const risk = answers.risk_level.score
  const manual = answers.needs_manual.noul
  const network = answers.has_network.noul
  const obfuscated = answers.obfuscated.noul
  const logic = answers.logic_risk.noul
  const matches = answers.matches_description.noul
  if (risk >= 2 || manual >= 0.5 || network >= 0.5 || obfuscated >= 0.5 || matches < 0.5) {
    return { tone: 'danger', text: '建议逐行复核后再决定' }
  }
  if (risk >= 0.6 || manual >= 0.2 || network >= 0.2 || obfuscated >= 0.2 || logic >= 0.3 || matches < 0.8) {
    return { tone: 'warning', text: '存在不确定项，建议人工核对' }
  }
  return { tone: 'success', text: '未见明显风险信号，仍需人工确认关键项' }
})

const analysisMeta = computed(() => {
  if (!analysis.value) return ''
  const parts = [analysis.value.model, `问题集 ${analysis.value.questions_version}`]
  const tokens = analysis.value.usage?.input_tokens
  if (tokens) parts.push(`输入 ${tokens} tokens`)
  if (analysis.value.latency_ms) parts.push(`${analysis.value.latency_ms} ms`)
  parts.push(formatTime(analysis.value.updated_at))
  return parts.filter(Boolean).join(' · ')
})

const sourceTruncated = computed(() => Boolean(analysisAnswers.value._meta?.source_truncated))

const RING_QUESTIONS = [
  { key: 'has_network', label: '网络' },
  { key: 'obfuscated', label: '混淆' },
  { key: 'matches_description', label: '描述一致' },
  { key: 'logic_risk', label: '逻辑风险' },
]

function noulTone(key, value) {
  if (NEGATIVE_QUESTIONS.has(key)) {
    return value >= 0.5 ? 'var(--destructive)' : value >= 0.3 ? 'var(--warning)' : 'var(--success)'
  }
  return value >= 0.5 ? 'var(--success)' : value >= 0.3 ? 'var(--warning)' : 'var(--destructive)'
}

const riskRow = computed(() => {
  const risk = analysisAnswers.value.risk_level
  if (!risk || typeof risk.score !== 'number') return null
  const legend = risk.legend || {}
  const levels = Object.keys(legend)
    .sort((left, right) => Number(left) - Number(right))
    .map((key) => ({
      key,
      label: legend[key],
      probability: risk.probabilities?.[key] ?? 0,
    }))
  const selected = levels.find((item) => Number(item.key) === Math.round(risk.score))
  return {
    value: RISK_SHORT_LABELS[Math.round(risk.score)] || selected?.label || `评分 ${risk.score.toFixed(2)}`,
    title: selected?.label || '',
    // 概率为 0% 的档位不渲染，避免出现点不到、也说明不了问题的空段
    segments: levels
      .filter((item) => Math.round(item.probability * 100) > 0)
      .map((item) => ({
        key: item.key,
        label: item.label,
        percent: Math.round(item.probability * 100),
        probability: item.probability,
        color: ['var(--success)', 'var(--warning)', 'var(--destructive)', 'var(--destructive)'][Number(item.key)] || 'var(--muted-foreground)',
      })),
  }
})

const ringRows = computed(() =>
  RING_QUESTIONS.flatMap(({ key, label }) => {
    const answer = analysisAnswers.value[key]
    if (!answer || typeof answer.noul !== 'number') return []
    return [{
      key,
      label,
      percent: Math.round(answer.noul * 100),
      color: noulTone(key, answer.noul),
    }]
  }),
)

const manualRow = computed(() => {
  const answer = analysisAnswers.value.needs_manual
  if (!answer || typeof answer.noul !== 'number') return null
  return {
    percent: Math.round(answer.noul * 100),
    color: noulTone('needs_manual', answer.noul),
  }
})

const categoryRow = computed(() => {
  const category = analysisAnswers.value.category
  if (!category || !category.choice) return null
  const percent = Math.round((category.probabilities?.[category.choice] ?? 0) * 100)
  return {
    value: `${CATEGORY_LABELS[category.choice] || category.choice} · ${percent}%`,
    choice: category.choice,
  }
})

const categorySegments = computed(() => {
  const category = analysisAnswers.value.category
  const probabilities = category?.probabilities
  if (!probabilities) return []
  return Object.entries(probabilities)
    .map(([key, probability]) => ({
      key,
      label: CATEGORY_LABELS[key] || key,
      percent: Math.round(probability * 100),
      probability,
      chosen: key === category.choice,
    }))
    // 0% 的分类不占位，避免多段条里出现一串点不到的灰点
    .filter((segment) => segment.percent > 0)
    .sort((left, right) => right.probability - left.probability)
})

/** 源码高亮按需加载：highlight.js 不进主包，控制台其余页面也用不到 */
const hljs = shallowRef(null)

async function loadHljs() {
  if (hljs.value) return
  try {
    const [core, javascript, json] = await Promise.all([
      import('highlight.js/lib/core'),
      import('highlight.js/lib/languages/javascript'),
      import('highlight.js/lib/languages/json'),
    ])
    core.default.registerLanguage('javascript', javascript.default)
    core.default.registerLanguage('json', json.default)
    hljs.value = core.default
  } catch {
    // 高亮加载失败不影响审核：Code 组件会退化为纯文本展示
  }
}

function formatTime(ts) {
  if (!ts) return ''
  return new Date(ts * 1000).toLocaleString('zh-CN', { hour12: false })
}

function formatBytes(bytes) {
  const value = Number(bytes) || 0
  if (!value) return '0 B'
  return value < 1024 * 1024
    ? `${Math.max(1, Math.round(value / 1024))} KB`
    : `${(value / 1024 / 1024).toFixed(1)} MB`
}

function retryHint(seconds) {
  const value = Number(seconds) || 0
  if (value <= 0) return ''
  if (value < 60) return `约 ${Math.ceil(value)} 秒后可重试`
  if (value < 3600) return `约 ${Math.ceil(value / 60)} 分钟后可重试`
  return `约 ${Math.ceil(value / 3600)} 小时后可重试`
}

function errorMessage(error, fallback) {
  const text = error?.message || fallback
  const hint = retryHint(error?.retryAfterSeconds)
  if (!hint || /秒后|分钟后|小时后/.test(text)) return text
  return `${text}（${hint}）`
}

async function load({ clear = false } = {}) {
  const version = ++requestVersion
  loading.value = true
  errorText.value = ''
  if (clear) items.value = []
  const params = new URLSearchParams({ page: String(page.value), limit: String(PAGE_SIZE) })
  if (filter.value) params.set('status', filter.value)
  if (query.value.trim()) params.set('q', query.value.trim())
  if (category.value) params.set('category', category.value)
  if (tag.value) params.set('tag', tag.value)
  try {
    const payload = await consoleFetch(`/api/v1/console/plugins?${params}`)
    if (version !== requestVersion) return
    items.value = Array.isArray(payload?.items) ? payload.items : []
    total.value = Number(payload?.total) || 0
    const returnedPage = Number(payload?.page)
    if (Number.isFinite(returnedPage) && returnedPage > 0) page.value = returnedPage
    if (Array.isArray(payload?.categories)) categories.value = payload.categories
    if (Array.isArray(payload?.tags)) tags.value = payload.tags
  } catch (error) {
    if (version !== requestVersion) return
    errorText.value = error?.message || '加载失败，请稍后重试'
  } finally {
    if (version === requestVersion) loading.value = false
  }
}

/** 搜索防抖：输入期间立即切回第 1 页并显示骨架，旧请求的结果由版本号丢弃 */
function onSearchInput() {
  clearTimeout(searchTimer)
  requestVersion += 1
  page.value = 1
  items.value = []
  loading.value = true
  searchTimer = setTimeout(() => load(), 300)
}

function resetToFirstPage() {
  clearTimeout(searchTimer)
  requestVersion += 1
  page.value = 1
  items.value = []
  load()
}

function setFilter(value) {
  if (filter.value === value) return
  filter.value = value
  resetToFirstPage()
}

function updateTabScroll() {
  const el = tabScroller.value
  if (!el) return
  const max = el.scrollWidth - el.clientWidth
  tabScroll.value = {
    left: el.scrollLeft > 1,
    right: max > 1 && el.scrollLeft < max - 1,
  }
}

/** 当前状态标签滚入视野：只在被裁掉时滚动，完整可见时只刷新边缘渐隐 */
function revealActiveTab() {
  const el = tabScroller.value
  if (!el) return
  const active = el.querySelector('.tab-btn--on')
  if (!active) return
  const elRect = el.getBoundingClientRect()
  const activeRect = active.getBoundingClientRect()
  const left = activeRect.left - elRect.left + el.scrollLeft
  const right = left + activeRect.width
  const viewLeft = el.scrollLeft
  const viewRight = viewLeft + el.clientWidth
  if (left < viewLeft || right > viewRight) {
    const pad = 12
    const max = Math.max(0, el.scrollWidth - el.clientWidth)
    const target = left < viewLeft
      ? Math.max(0, Math.min(left - pad, max))
      : Math.min(right - el.clientWidth + pad, max)
    el.scrollTo({ left: target, behavior: reduceMotion.value ? 'auto' : 'smooth' })
  }
  updateTabScroll()
}

function syncTabBar() {
  updateTabScroll()
  revealActiveTab()
}

function focusTabAt(index) {
  nextTick(() => {
    tabScroller.value?.querySelectorAll('.tab-btn')[index]?.focus()
    revealActiveTab()
  })
}

function onTabKeydown(event, index) {
  const count = FILTERS.length
  let next = -1
  if (event.key === 'ArrowRight') next = (index + 1) % count
  else if (event.key === 'ArrowLeft') next = (index - 1 + count) % count
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = count - 1
  if (next < 0) return
  event.preventDefault()
  if (next === index) return
  setFilter(FILTERS[next].value)
  focusTabAt(next)
}

watch(filter, () => nextTick(syncTabBar))

function onFilterSelect(value) {
  const values = Array.isArray(value) ? value.map(String) : []
  const categoryAll = values.includes('category:__all__')
  const tagAll = values.includes('tag:__all__')
  const nextCategory = categoryAll
    ? ''
    : [...values].reverse().find(item => item.startsWith('category:'))?.slice('category:'.length) || ''
  const nextTag = tagAll
    ? ''
    : [...values].reverse().find(item => item.startsWith('tag:'))?.slice('tag:'.length) || ''
  if (nextCategory === category.value && nextTag === tag.value) return
  category.value = nextCategory
  tag.value = nextTag
  resetToFirstPage()
}

function onPageChange(nextPage) {
  if (nextPage === page.value) return
  page.value = nextPage
  items.value = []
  load()
}

function statusText(item) {
  return STATUS_LABEL[item.status]?.text || item.status
}

function statusTone(item) {
  return STATUS_LABEL[item.status]?.tone || 'muted'
}

function pluginTags(item) {
  const values = Array.isArray(item.tags) ? item.tags.slice(0, 4) : []
  return values.filter(value => value && value !== item.category)
}

function licenseLabel(item) {
  return PLUGIN_LICENSE_MAP[item.license]?.label || ''
}

/** 列表里只留到分钟，完整时间放在 title 里 */
function formatShortTime(ts) {
  if (!ts) return ''
  const date = new Date(ts * 1000)
  if (Number.isNaN(date.getTime())) return ''
  const pad = value => String(value).padStart(2, '0')
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function openBanModal() {
  if (!detailReady.value) {
    message.warning(detailError.value ? '详情读取失败，请重试后再操作' : '正在读取详情，请稍后再试')
    return
  }
  if (!canBanSubmitter.value) return
  const ownerUid = Number(detail.value?.owner_uid) || 0
  if (!ownerUid) return
  banTarget.value = { uid: ownerUid, label: detail.value?.account || '' }
  banOpen.value = true
}

function onDrawerShow(show) {
  drawerOpen.value = show
  if (!show) {
    stopAnalysisPoll()
    analysisRunning.value = false
    flushDraftSave()
  }
}

function resetAnalysisState() {
  analysisSeq += 1
  stopAnalysisPoll()
  analysisPollRetries = 0
  analysisRetrying.value = false
  analysis.value = null
  analysisJob.value = null
  analysisRunning.value = false
  analysisStalled.value = false
  analysisLoadFailed.value = false
  analysisError.value = ''
  analysisExpanded.value = false
  analysisEditsStale.value = false
  analysisContextSha.value = ''
  analysisForceRun = false
}

function beginOpen(item) {
  drawerOpen.value = true
  detail.value = item
  detailError.value = ''
  detailLoading.value = true
  draftWatchPaused = true
  editOpen.value = false
  editRestored.value = false
  reviewBlock.value = null
  editErrors.value = {}
  note.value = ''
  resetEditForm(item)
  resetAnalysisState()
  loadHljs()
  loadAnalysis(item.id)
}

async function fetchDetail(item, { preloaded = null } = {}) {
  const seq = ++detailSeq
  detailLoading.value = true
  detailError.value = ''
  draftWatchPaused = true
  try {
    const full = preloaded || await consoleFetch(`/api/v1/console/plugins/${item.id}`)
    if (seq !== detailSeq || detail.value?.id !== item.id) return
    if (!full?.state_sha256) throw new Error('详情数据不完整，请重试')
    detail.value = full
    if (analysis.value && !analysisContextSha.value) {
      analysisContextSha.value = full.state_sha256
    }
    note.value = full.status === 'rejected' ? (full.review_note || '') : ''
    resetEditForm(full)
    await restoreReviewDraft(full, seq)
  } catch (error) {
    if (seq !== detailSeq || detail.value?.id !== item.id) return
    detailError.value = errorMessage(error, '读取详情失败，请重试')
  } finally {
    if (seq === detailSeq && detail.value?.id === item.id) {
      draftWatchPaused = false
      detailLoading.value = false
    }
  }
}

function retryDetail() {
  const item = detail.value
  if (!item?.id || detailLoading.value) return
  fetchDetail(item)
}

async function openItem(item, { preloaded = null } = {}) {
  const target = preloaded || item
  if (!target?.id) return
  const intent = ++openIntent
  await flushDraftSave()
  if (intent !== openIntent) return
  beginOpen(target)
  await fetchDetail(target, { preloaded })
}

function createEditForm(item) {
  return {
    name: item?.name || '',
    summary: item?.summary || '',
    description: item?.description || '',
    category: item?.category || '',
    tags: Array.isArray(item?.tags) ? [...item.tags] : [],
    icon: item?.icon || '',
    license: item?.license || '',
    changelog: item?.changelog || '',
    manifestText: item?.manifest ? JSON.stringify(item.manifest, null, 2) : '{}',
    source: item?.source || '',
  }
}

function resetEditForm(item) {
  editForm.value = createEditForm(item)
}

function parseManifestText(text) {
  try {
    const value = JSON.parse(text)
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

function sameTags(left, right) {
  return left.length === right.length && left.every((tag, index) => tag === right[index])
}

/** 逐字段与详情里的原始值比较，只把真正改过的字段交给后端 */
function diffEditKeys(item, form) {
  if (!item || !form) return []
  const keys = []
  if (form.name !== item.name) keys.push('name')
  if (form.summary !== item.summary) keys.push('summary')
  if (form.description !== (item.description || '')) keys.push('description')
  if (form.category !== (item.category || '')) keys.push('category')
  if (!sameTags(form.tags, item.tags || [])) keys.push('tags')
  if (form.icon !== (item.icon || '')) keys.push('icon')
  if (form.license !== (item.license || '')) keys.push('license')
  if (form.changelog !== (item.changelog || '')) keys.push('changelog')
  const manifest = parseManifestText(form.manifestText)
  if (!manifest || JSON.stringify(manifest) !== JSON.stringify(item.manifest || {})) keys.push('manifest')
  if (form.source !== (item.source || '')) keys.push('source')
  return keys
}

function buildEditsPayload() {
  const form = editForm.value
  const keys = editDiffKeys.value
  const edits = {}
  if (keys.includes('name')) edits.name = form.name.trim()
  if (keys.includes('summary')) edits.summary = form.summary.trim()
  if (keys.includes('description')) edits.description = form.description.trim()
  if (keys.includes('category')) edits.category = form.category.trim()
  if (keys.includes('tags')) edits.tags = [...form.tags]
  if (keys.includes('icon')) edits.icon = form.icon
  if (keys.includes('license')) edits.license = form.license
  if (keys.includes('changelog')) edits.changelog = form.changelog
  if (keys.includes('manifest')) edits.manifest = parseManifestText(form.manifestText)
  if (keys.includes('source')) edits.source = form.source
  return edits
}

function utf8Bytes(text) {
  return new TextEncoder().encode(String(text ?? '')).length
}

/** 与后端多行文本清洗对齐：统一换行并去掉控制字符，长度/体积判断才一致 */
function sanitizeMultiline(text) {
  return Array.from(String(text ?? '').replace(/\r\n?/g, '\n'))
    .filter((char) => {
      const code = char.codePointAt(0)
      return !(code <= 8 || code === 11 || code === 12 || (code >= 14 && code <= 31) || code === 127)
    })
    .join('')
}

function shortTagText(text) {
  const chars = Array.from(String(text))
  return chars.length > 12 ? `${chars.slice(0, 11).join('')}…` : String(text)
}

/** 标签规则与后端一致：去空白、忽略空项、去重后最多 6 个；单标签按 UTF-16 码元 ≤7 */
function tagListError(rawTags, prefix = '') {
  if (rawTags == null) return ''
  if (!Array.isArray(rawTags)) return `${prefix}标签必须是数组`
  const seen = new Set()
  let count = 0
  for (const raw of rawTags) {
    if (typeof raw !== 'string') return `${prefix}标签必须是字符串`
    const tag = raw.trim()
    if (!tag) continue
    if (tag.length > EDIT_LIMITS.tagLength) {
      return `${prefix}标签「${shortTagText(tag)}」超过 ${EDIT_LIMITS.tagLength} 个字符`
    }
    if (!seen.has(tag)) {
      seen.add(tag)
      count += 1
    }
    if (count > EDIT_LIMITS.tags) {
      return `${prefix}标签最多 ${EDIT_LIMITS.tags} 个（当前 ${count} 个）`
    }
  }
  return ''
}

function iconCheckError(icon) {
  const value = String(icon || '').trim()
  if (!value) return ''
  if (value.length > EDIT_LIMITS.iconDataUrl) return '图标过大'
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(value)
  if (!match) return '图标必须是 PNG / JPEG / WEBP 的 data URL'
  let rawBytes
  let head
  try {
    rawBytes = atob(match[2]).length
    head = atob(match[2].slice(0, 24))
  } catch {
    return '图标 base64 无法解码'
  }
  if (rawBytes > EDIT_LIMITS.iconBytes) return '图标过大（解码后超过 64 KB）'
  const png = head.startsWith('\x89PNG\r\n\x1a\n')
  const jpeg = head.startsWith('\xff\xd8\xff')
  const webp = head.length >= 12 && head.slice(0, 4) === 'RIFF' && head.slice(8, 12) === 'WEBP'
  if (!png && !jpeg && !webp) return '图标内容不是有效的 PNG / JPEG / WEBP'
  return ''
}

function manifestRawError(value) {
  const stack = [[value, 1]]
  while (stack.length) {
    const [item, depth] = stack.pop()
    if (depth > 32) return '插件清单嵌套过深'
    if (typeof item === 'string') {
      if (item.includes('\u0000')) return '插件清单包含非法字符'
    } else if (Array.isArray(item)) {
      for (const child of item) stack.push([child, depth + 1])
    } else if (item && typeof item === 'object') {
      for (const [key, child] of Object.entries(item)) {
        if (key.includes('\u0000')) return '插件清单包含非法字符'
        stack.push([child, depth + 1])
      }
    }
  }
  return ''
}

/**
 * 清单里的预览字段检查：空值放行，非字符串、多行、非纯 JSON 或不可渲染都不合规。
 * 审核清单只能存纯 JSON，tellraw/titleraw 前缀仅在提交弹窗输入阶段接受。
 */
function previewCheckError(manifest) {
  const value = manifest?.preview
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') return '预览必须是字符串'
  return validatePluginPreviewForManifest(value)
}

function manifestCheckError(manifest) {
  const rawError = manifestRawError(manifest)
  if (rawError) return rawError
  if (manifest.id !== detail.value.plugin_id || manifest.version !== detail.value.version) {
    return '清单里的 id / 版本不能修改'
  }
  let normalized
  try {
    normalized = normalizeManifest(manifest)
  } catch (error) {
    return String(error?.message || '插件清单格式不合法')
  }
  const previewError = validatePluginPreviewForManifest(normalized.preview)
  if (previewError) return previewError
  const tagError = tagListError(manifest.tags, '清单')
  if (tagError) return tagError
  if (utf8Bytes(JSON.stringify(normalized)) > EDIT_LIMITS.manifestBytes) {
    return '插件清单过大（上限 64 KB）'
  }
  return ''
}

/**
 * 审核通过前的逐字段预检：只校验真正会提交的改动字段，规则与后端审核编辑一致。
 * 返回 errors 供字段下方就地展示，firstKey 指向 DOM 顺序上最先出错的位置。
 */
function validateEditForm() {
  const form = editForm.value
  const diffs = editDiffKeys.value
  const errors = {}
  const setError = (key, text) => {
    if (text && !errors[key]) errors[key] = text
  }

  if (diffs.includes('name')) {
    const name = String(form.name || '').trim()
    if (!name) setError('name', '名称不能为空')
    else if (name.length > EDIT_LIMITS.name) {
      setError('name', `名称不能超过 ${EDIT_LIMITS.name} 个字符（当前 ${name.length} 个字符）`)
    }
  }
  if (diffs.includes('summary')) {
    const summary = String(form.summary || '').trim()
    if (!summary) setError('summary', '简介不能为空')
    else if (summary.length > EDIT_LIMITS.summary) {
      setError('summary', `简介不能超过 ${EDIT_LIMITS.summary} 个字符（当前 ${summary.length} 个字符）`)
    }
  }
  if (diffs.includes('description')) {
    const description = sanitizeMultiline(form.description).trim()
    if (description.length > EDIT_LIMITS.description) {
      setError(
        'description',
        `详细说明不能超过 ${EDIT_LIMITS.description} 个字符（当前 ${description.length} 个字符）`,
      )
    }
  }
  if (diffs.includes('category')) {
    const category = String(form.category || '').trim()
    if (category.length > EDIT_LIMITS.category) {
      setError('category', `分类不能超过 ${EDIT_LIMITS.category} 个字符（当前 ${category.length} 个字符）`)
    }
  }
  if (diffs.includes('tags')) setError('tags', tagListError(form.tags))
  if (diffs.includes('icon')) setError('icon', iconCheckError(form.icon))
  if (diffs.includes('changelog')) {
    const bytes = utf8Bytes(sanitizeMultiline(form.changelog).trim())
    if (bytes > EDIT_LIMITS.changelogBytes) {
      setError('changelog', `更新日志不能超过 5 KB（当前 ${(bytes / 1024).toFixed(1)} KB）`)
    }
  }

  const manifest = parseManifestText(form.manifestText)
  if (diffs.includes('manifest')) {
    if (!manifest) setError('manifest', '清单不是合法的 JSON 对象')
    else setError('manifest', manifestCheckError(manifest))
  } else if (manifest) {
    // 清单没改也要复核预览：通过会连同其它字段的修改一起上架，原清单里的非法预览同样要拦下
    setError('manifest', previewCheckError(manifest))
  }
  // 更新日志正文与清单里的 changelog 路径必须同时存在或同时移除，否则后端会 422；
  // 前端先提示，避免审核员填完正文才发现还要去改清单。
  if (manifest) {
    const changelogPath = typeof manifest.changelog === 'string' ? manifest.changelog.trim() : ''
    const changelogText = sanitizeMultiline(form.changelog).trim()
    if (changelogText && !changelogPath) {
      setError('changelog', '填写了更新日志，但清单没有 changelog 路径；请在清单里加上例如 "changelog": "changelog.md"')
    } else if (!changelogText && changelogPath) {
      setError('changelog', '清单仍指向更新日志文件；清空正文时请同时在清单里移除 changelog 字段')
    }
  }
  if (diffs.includes('source')) {
    const source = String(form.source || '')
    if (!source.trim()) setError('source', '入口源码不能为空')
    else if (source.includes('\u0000')) setError('source', '入口源码包含非法字符')
    else if (utf8Bytes(source) > EDIT_LIMITS.sourceBytes) {
      setError('source', '插件入口源码过大（上限 2 MB）')
    }
  }

  const firstKey = EDIT_FIELD_ORDER.find(key => errors[key]) || ''
  return { errors, firstKey }
}

function setEditFieldEl(key, el) {
  if (el) editFieldEls.set(key, el)
  else editFieldEls.delete(key)
}

/** 预检失败时把焦点和视口带到第一个出错的字段，错误文案已在字段下方就地展示 */
function focusEditError(key) {
  const wrapper = editFieldEls.get(key)
  if (!wrapper) return
  wrapper.scrollIntoView({ block: 'center', behavior: reduceMotion.value ? 'auto' : 'smooth' })
  if (key === 'tags' || key === 'icon') {
    wrapper.focus({ preventScroll: true })
    return
  }
  const control = wrapper.querySelector('textarea, input:not([type="file"])')
  if (control) control.focus({ preventScroll: true })
  else wrapper.focus({ preventScroll: true })
}

/** 给 NInput 内层控件补 id 与错误态 aria 关联；错误只在预检触发后才存在 */
function editInputProps(key, id) {
  const error = editErrors.value[key]
  return {
    id,
    'aria-invalid': error ? 'true' : undefined,
    'aria-describedby': error ? `review-edit-error-${key}` : undefined,
  }
}

function scheduleDraftSave() {
  if (draftTimer) clearTimeout(draftTimer)
  draftTimer = setTimeout(flushDraftSave, 500)
}

async function flushDraftSave() {
  if (draftTimer) {
    clearTimeout(draftTimer)
    draftTimer = null
  }
  const item = detail.value
  if (!item || !hasEdits.value) return
  await saveReviewDraft(draftUid.value, item.id, {
    sha: item.state_sha256,
    savedAt: Date.now(),
    form: { ...editForm.value, tags: [...editForm.value.tags] },
  })
}

async function restoreReviewDraft(item, seq) {
  // 审核编辑只在待审核状态生效；其它状态不恢复（草稿留到条目回到待审核时再用）
  if (item.status !== 'pending') return
  const draft = await loadReviewDraft(draftUid.value, item.id)
  if (seq !== detailSeq || detail.value?.id !== item.id) return
  if (!draft || draft.sha !== item.state_sha256 || !draft.form) {
    if (draft) await clearReviewDraft(draftUid.value, item.id)
    return
  }
  editForm.value = { ...createEditForm(item), ...draft.form }
  editOpen.value = true
  editRestored.value = true
}

async function clearDraft(submissionId = detail.value?.id) {
  if (draftTimer) {
    clearTimeout(draftTimer)
    draftTimer = null
  }
  if (submissionId) await clearReviewDraft(draftUid.value, submissionId)
}

function discardEdits() {
  resetEditForm(detail.value)
  editErrors.value = {}
  editRestored.value = false
  reviewBlock.value = null
  clearDraft()
}

function triggerIconPick() {
  iconInputRef.value?.click()
}

function readFileAsDataUrl(file) {
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => resolve('')
    reader.readAsDataURL(file)
  })
}

const ICON_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp']
const ICON_MAX_DECODED_BYTES = 64 * 1024

/** 后端按解码后的原始字节判断 64 KB 上限，base64 字符数不能直接当体积 */
function dataUrlByteLength(dataUrl) {
  const match = /^data:[^;,]+;base64,(.*)$/.exec(String(dataUrl || ''))
  if (!match) return Infinity
  try {
    return atob(match[1]).length
  } catch {
    return Infinity
  }
}

async function onIconFileChange(event) {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (!file) return
  const extension = (file.name.split('.').pop() || '').toLowerCase()
  if (!ICON_EXTENSIONS.includes(extension)) {
    message.error('图标仅支持 PNG、JPEG 或 WEBP 格式')
    return
  }
  iconBusy.value = true
  try {
    const prepared = await prepareImage(
      file,
      { maxWidth: 128, maxHeight: 128, quality: 0.82 },
      '图标',
    )
    if (prepared.error) {
      message.error(prepared.error)
      return
    }
    const dataUrl = await readFileAsDataUrl(prepared.file)
    if (!dataUrl) {
      message.error('读取图片失败，请换一张')
      return
    }
    if (dataUrlByteLength(dataUrl) > ICON_MAX_DECODED_BYTES) {
      message.error('图标压缩后仍超过 64 KB，请换一张更简单的图片')
      return
    }
    editForm.value.icon = dataUrl
  } finally {
    iconBusy.value = false
  }
}

function removeIcon() {
  editForm.value.icon = ''
}

const licenseOptions = [
  { label: '未声明', value: '' },
  ...PLUGIN_LICENSES.map(item => ({ label: item.label, value: item.value })),
]

watch(editForm, () => {
  if (draftWatchPaused || !detail.value) return
  // 预检错误已在展示时随输入重算：修好的字段立即消错，未修的继续保留
  if (Object.keys(editErrors.value).length) {
    editErrors.value = hasEdits.value ? validateEditForm().errors : {}
  }
  if (!hasEdits.value) {
    clearDraft()
    return
  }
  scheduleDraftSave()
}, { deep: true })

function stopAnalysisPoll() {
  if (analysisPollTimer) {
    clearTimeout(analysisPollTimer)
    analysisPollTimer = null
  }
}

function applyAnalysisPayload(payload) {
  analysisConfigured.value = Boolean(payload?.configured)
  analysis.value = payload?.analysis || null
  analysisJob.value = payload?.job || null
  analysisContextSha.value = detail.value?.state_sha256 || ''
  if (!analysis.value) analysisEditsStale.value = false
}

function scheduleAnalysisPoll(id, delay = ANALYSIS_POLL_INTERVAL_MS) {
  if (analysisPollTimer || !analysisBusy.value) return
  analysisPollTimer = setTimeout(() => {
    analysisPollTimer = null
    pollAnalysis(id)
  }, delay)
}

async function pollAnalysis(id) {
  if (!drawerOpen.value || detail.value?.id !== id) return
  const seq = ++analysisSeq
  try {
    const payload = await consoleFetch(`/api/v1/console/plugins/${id}/analysis`)
    if (seq !== analysisSeq || !drawerOpen.value || detail.value?.id !== id) return
    applyAnalysisPayload(payload)
    analysisLoadFailed.value = false
    analysisError.value = ''
    analysisPollRetries = 0
    analysisRetrying.value = false
    if (analysisBusy.value) {
      analysisRunning.value = true
      analysisStalled.value = false
      scheduleAnalysisPoll(id)
      return
    }
    analysisRunning.value = false
    analysisStalled.value = false
    const job = analysisJob.value
    if (job?.status === 'success') {
      if (analysisForceRun) {
        analysisEditsStale.value = false
        analysisForceRun = false
      }
      message.success('辅助审查已完成')
    } else if (job?.status === 'failed') {
      analysisError.value = job.error || '辅助审查失败，请稍后重试'
      message.error(analysisError.value)
    }
  } catch (error) {
    if (seq !== analysisSeq || !drawerOpen.value || detail.value?.id !== id) return
    if (analysisBusy.value && analysisPollRetries < ANALYSIS_POLL_RETRY_DELAYS.length) {
      const delay = ANALYSIS_POLL_RETRY_DELAYS[analysisPollRetries]
      analysisPollRetries += 1
      analysisRunning.value = true
      analysisStalled.value = false
      analysisRetrying.value = true
      scheduleAnalysisPoll(id, delay)
      return
    }
    analysisPollRetries = 0
    analysisRetrying.value = false
    analysisRunning.value = false
    analysisStalled.value = analysisBusy.value
    analysisError.value = errorMessage(error, '读取辅助审查状态失败')
  }
}

async function loadAnalysis(id) {
  stopAnalysisPoll()
  analysisPollRetries = 0
  analysisRetrying.value = false
  const seq = ++analysisSeq
  analysisLoading.value = true
  analysisLoadFailed.value = false
  analysisError.value = ''
  try {
    const payload = await consoleFetch(`/api/v1/console/plugins/${id}/analysis`)
    if (seq !== analysisSeq || detail.value?.id !== id) return
    applyAnalysisPayload(payload)
    analysisError.value = ''
    analysisLoadFailed.value = false
    if (analysisJob.value?.status === 'failed' && !analysisBusy.value) {
      analysisError.value = analysisJob.value.error || '辅助审查失败，请稍后重试'
    }
    if (analysisBusy.value) {
      analysisRunning.value = true
      analysisStalled.value = false
      scheduleAnalysisPoll(id)
    } else {
      analysisRunning.value = false
      analysisStalled.value = false
    }
  } catch (error) {
    if (seq !== analysisSeq || detail.value?.id !== id) return
    analysisLoadFailed.value = true
    analysisError.value = errorMessage(error, '读取辅助审查失败')
    analysisRunning.value = false
    analysisStalled.value = analysisBusy.value
  } finally {
    if (seq === analysisSeq && detail.value?.id === id) analysisLoading.value = false
  }
}

function retryLoadAnalysis() {
  const id = detail.value?.id
  if (!id || analysisLoading.value || analysisRunning.value) return
  loadAnalysis(id)
}

async function runAnalysis() {
  if (!detailReady.value || analysisLoading.value || analysisRunning.value) return
  const id = detail.value?.id
  if (!id) return
  // 轮询中断但后台任务仍在：先重新读取状态，任务已结束或仍在跑都直接复用，避免 force 重复入队
  if (analysisBusy.value) {
    await loadAnalysis(id)
    return
  }
  const force = Boolean(analysis.value)
  const seq = ++analysisSeq
  analysisPollRetries = 0
  analysisRetrying.value = false
  analysisRunning.value = true
  analysisStalled.value = false
  analysisError.value = ''
  try {
    const payload = await consoleFetch(`/api/v1/console/plugins/${id}/analysis`, {
      method: 'POST',
      body: JSON.stringify({ force }),
    })
    if (seq !== analysisSeq || detail.value?.id !== id) return
    applyAnalysisPayload(payload)
    if (analysisBusy.value) {
      analysisForceRun = force
      analysisStalled.value = false
      scheduleAnalysisPoll(id)
      return
    }
    analysisRunning.value = false
    analysisStalled.value = false
    const job = analysisJob.value
    if (job?.status === 'failed') {
      analysisError.value = job.error || '辅助审查失败，请稍后重试'
      message.error(analysisError.value)
    } else if (analysis.value) {
      if (force) {
        analysisEditsStale.value = false
        analysisForceRun = false
      }
      message.success('已是最新报告')
    } else {
      message.info('未生成新的分析结果，请稍后重试')
    }
  } catch (error) {
    if (seq !== analysisSeq || detail.value?.id !== id) return
    analysisRunning.value = false
    analysisError.value = errorMessage(error, '辅助审查失败，请稍后重试')
  }
}

function fillVersionBumpRejectNote() {
  note.value = reviewBlock.value?.note
    || '审核修改了入口源码，但版本号与当前上架版本相同；请提升版本号后重新提交。'
  reviewBlock.value = null
  message.info('已填入拒绝备注，请确认后点击「拒绝」')
}

async function review(item, status) {
  if (!detailReady.value || !detail.value?.state_sha256) {
    message.warning(detailError.value ? '详情读取失败，请重试后再审核' : '正在读取详情，请稍后再审核')
    return
  }
  if (!item || item.id !== detail.value.id) return
  if (!detail.value.can_review) {
    message.warning('不能审核自己提交的插件，请让其他审核员处理')
    return
  }
  if (acting.value) return
  const fromStatus = item.status || ''
  const unpublishing = status === 'rejected' && fromStatus === 'approved'
  if (status === 'rejected' && !note.value.trim()) {
    message.warning(unpublishing ? '下架时请填写原因，提交者会看到这段说明' : '拒绝时请填写原因，提交者会看到这段说明')
    noteInputRef.value?.focus?.()
    return
  }
  const editing = hasEdits.value
  // 只有待审核条目能编辑内容并会把修改随通过提交；其它状态即使有残留草稿也不涉及编辑生效
  if (status === 'rejected' && fromStatus === 'pending' && editing) {
    const discard = await confirmDialog({
      title: '拒绝后修改不会生效',
      message: '拒绝会以作者原始提交为准，当前审核修改不会保存，草稿也会被清除且无法恢复。',
      confirmText: '继续拒绝',
      danger: true,
    })
    if (!discard) return
    await clearDraft(item.id)
    resetEditForm(detail.value)
    editErrors.value = {}
    editOpen.value = false
    editRestored.value = false
    reviewBlock.value = null
  }
  let edits = null
  if (status === 'approved') {
    if (editing) {
      const validation = validateEditForm()
      editErrors.value = validation.errors
      if (validation.firstKey) {
        editOpen.value = true
        nextTick(() => focusEditError(validation.firstKey))
        return
      }
      edits = buildEditsPayload()
    }
    // 没有编辑时 validateEditForm 不会跑清单规则，这里对最终生效的清单再拦一次预览
    const effectiveManifest = editing ? parseManifestText(editForm.value.manifestText) : detail.value.manifest
    const previewError = previewCheckError(effectiveManifest)
    if (previewError) {
      message.warning('预览不符合规范，请先修正清单里的预览或清空后再通过')
      if (detail.value.status === 'pending' && detail.value.can_review) {
        editErrors.value = { ...editErrors.value, manifest: previewError }
        editOpen.value = true
        nextTick(() => focusEditError('manifest'))
      }
      return
    }
  }
  if (status === 'pending') {
    const confirmed = await confirmDialog({
      title: fromStatus === 'approved' ? '撤回为待审核' : '重新打开待审核',
      message: fromStatus === 'approved'
        ? `将「${item.name}」v${item.version} 撤回为待审核？撤回后市场立即不可见，需要重新审核通过才能再次上架。`
        : `将「${item.name}」v${item.version} 重新标记为待审核？它需要再次通过审核才会被市场收录。`,
      confirmText: fromStatus === 'approved' ? '撤回' : '重新打开',
    })
    if (!confirmed) return
  } else if (status === 'approved' || status === 'rejected') {
    const confirmed = await confirmDialog({
      title: status === 'approved' ? '通过并上架' : (unpublishing ? '下架插件' : '拒绝插件'),
      message: status === 'approved'
        ? (
          edits
            ? `确认通过「${item.name}」v${item.version} 并上架？将同时应用 ${editDirtyLabels.value.length} 处修改：${editDirtyLabels.value.join('、')}。`
            : `确认通过「${item.name}」v${item.version} 并上架？`
        )
        : (
          unpublishing
            ? `确认将「${item.name}」v${item.version} 从市场下架？下架后市场立即不可见；下架必须填写原因，提交者会看到这段说明。`
            : `确认拒绝「${item.name}」v${item.version}？`
        ),
      confirmText: status === 'approved' ? '通过并上架' : (unpublishing ? '下架' : '拒绝'),
      danger: status === 'rejected',
    })
    if (!confirmed) return
  }
  if (!(await ensureTrust())) return
  acting.value = true
  try {
    const oldNote = (item.review_note || '').trim()
    const typedNote = note.value.trim()
    // 重新打开待审核时预填的旧拒绝原因不是新备注，不能随 pending 再写回并带进通知
    const noteToSend = status === 'pending' && fromStatus === 'rejected' && typedNote === oldNote
      ? ''
      : typedNote
    const body = {
      status,
      note: noteToSend,
      expected_sha256: detail.value.state_sha256,
    }
    if (edits) body.edits = edits
    const updated = await consoleFetch(`/api/v1/console/plugins/${item.id}/review`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
    const stillCurrent = detail.value?.id === item.id
    if (stillCurrent) {
      detail.value = updated
      detailError.value = ''
      note.value = ''
      reviewBlock.value = null
      editErrors.value = {}
      resetEditForm(updated)
      editOpen.value = false
      editRestored.value = false
      if (edits && analysis.value) analysisEditsStale.value = true
    }
    await clearDraft(item.id)
    message.success(
      status === 'approved'
        ? '已通过并上架'
        : status === 'rejected'
          ? (unpublishing ? '已下架' : '已拒绝')
          : (fromStatus === 'approved' ? '已撤回为待审核' : '已重新打开待审核'),
    )
    // 审核后条目可能不再属于当前状态页签，本页因此变空时回退一页
    const leavesFilter = Boolean(filter.value) && filter.value !== updated?.status
    if (leavesFilter && items.value.length <= 1 && page.value > 1) page.value -= 1
    if (stillCurrent && updated?.id) loadAnalysis(updated.id)
    await load({ clear: leavesFilter })
  } catch (error) {
    if (error?.code === 'submission_changed') {
      await clearDraft(item.id)
      resetEditForm(detail.value)
      editErrors.value = {}
      editOpen.value = false
      editRestored.value = false
      message.error('提交内容已更新，本地草稿已放弃，请重新审核')
      await openItem(item)
      return
    }
    if (error?.code === 'source_edit_requires_version_bump') {
      // 清单版本前后端都锁定，不能就地改；只能拒绝并让作者升版本后重新提交
      reviewBlock.value = {
        action: 'fill-reject-note',
        message: '审核修改了入口源码，但版本与当前上架版本相同，已安装用户不会收到更新。请拒绝本次提交，并让作者升版本后重新提交。',
        note: '审核修改了入口源码，但版本号与当前上架版本相同；请提升版本号后重新提交。',
      }
      message.warning('修改入口源码需作者升版本后重新提交，不能直接通过')
      return
    }
    if (error?.code === 'version_not_bumped') {
      reviewBlock.value = {
        action: 'fill-reject-note',
        message: '版本号与已上架版本相同但内容有变化，已安装用户不会收到更新。请拒绝本次提交，并让作者升版本后重新提交。',
        note: '版本号与已上架版本相同但内容有变化；请提升版本号后重新提交。',
      }
      message.warning('版本相同但内容有变化，需作者升版本后重新提交，不能直接通过')
      return
    }
    if (error?.code === 'invalid_transition') {
      const base = String(error?.message || '当前状态不允许该操作').replace(/[。.!！]+$/, '')
      message.error(`${base}，请刷新后重试`)
      return
    }
    if (error?.code === 'review_note_required') {
      message.error(error?.message || '拒绝时必须填写原因，提交者会看到这段说明')
      noteInputRef.value?.focus?.()
      return
    }
    if (error?.code === 'edits_require_approval') {
      message.error(error?.message || '只有通过上架时才能应用审核修改')
      return
    }
    if (error?.code === 'edits_not_allowed') {
      const base = String(error?.message || '只有待审核的提交可以修改').replace(/[。.!！]+$/, '')
      message.error(`${base}，请刷新后重试`)
      return
    }
    if (error?.code === 'self_review_forbidden') {
      message.error(error?.message || '不能审核自己提交的插件，请让其他审核员处理')
      return
    }
    if (error?.code === 'invalid_request') {
      // 后端字段级中文原因直接展示；同时留在审核区避免 toast 消失后无从对照
      const text = String(error?.message || '提交内容不符合校验要求，请修改后重试')
      reviewBlock.value = { action: '', message: text, note: '' }
      message.error(text)
      return
    }
    if (error?.code === 'rate_limited' || Number(error?.retryAfterSeconds) > 0) {
      message.error(errorMessage(error, '操作过于频繁，请稍后再试'))
      return
    }
    if (['network_error', 'offline', 'invalid_response'].includes(error?.code)) {
      message.error(`${error?.message || '网络异常，请稍后重试'}；审核结果可能未确认，请刷新详情后再试`)
      return
    }
    message.error(errorMessage(error, '审核失败，请稍后重试'))
  } finally {
    acting.value = false
  }
}

async function removeItem(item) {
  if (!detailReady.value) {
    message.warning(detailError.value ? '详情读取失败，请重试后再删除' : '正在读取详情，请稍后再试')
    return
  }
  if (!item || item.id !== detail.value?.id || acting.value) return
  const confirmed = await confirmDialog({
    title: '删除插件提交',
    message: `删除「${item.name}」的提交记录？源码、图标等全部数据会一并删除，服务器上不会留下文件；已上架的版本会从市场下架。`,
    confirmText: '删除',
    danger: true,
  })
  if (!confirmed) return
  // 物理删除不可回滚：不复用 3 小时信任窗口，每次都要一次性身份凭证
  const token = await ensureReceipt('删除插件提交前需要确认是你本人')
  if (!token) return
  acting.value = true
  try {
    await consoleFetch(`/api/v1/console/plugins/${item.id}`, {
      method: 'DELETE',
      headers: { 'X-Verify-Token': token },
    })
    drawerOpen.value = false
    detail.value = null
    stopAnalysisPoll()
    analysisRunning.value = false
    message.success('已删除')
    // 删掉的是本页最后一条时回退一页，避免停在一个已空的页码上
    if (items.value.length <= 1 && page.value > 1) page.value -= 1
    await load({ clear: true })
  } catch (error) {
    message.error(errorMessage(error, '删除失败，请稍后重试'))
  } finally {
    acting.value = false
  }
}

let deepLinkSeq = 0

async function openRequestedItem() {
  const raw = Array.isArray(route.query.id) ? route.query.id[0] : route.query.id
  const id = Number(raw)
  if (!Number.isInteger(id) || id <= 0) return
  const seq = ++deepLinkSeq
  const existing = items.value.find(item => item.id === id)
  if (existing) {
    await openItem(existing)
    return
  }
  try {
    const full = await consoleFetch(`/api/v1/console/plugins/${id}`)
    if (seq !== deepLinkSeq) return
    if (!full?.id || !full?.state_sha256) throw new Error('详情数据不完整，请重试')
    await openItem(full, { preloaded: full })
  } catch (error) {
    if (seq !== deepLinkSeq) return
    message.error(errorMessage(error, '读取提交详情失败，请稍后重试'))
  }
}

onMounted(() => {
  load()
  loadHljs()
  openRequestedItem()
  window.addEventListener('resize', updateTabScroll)
  if (typeof ResizeObserver !== 'undefined' && tabScroller.value) {
    tabResizeObserver = new ResizeObserver(updateTabScroll)
    tabResizeObserver.observe(tabScroller.value)
  }
  nextTick(syncTabBar)
})

watch(() => route.query.id, (value) => {
  if (!value) {
    deepLinkSeq += 1
    return
  }
  openRequestedItem()
})

onBeforeUnmount(() => {
  clearTimeout(searchTimer)
  if (draftTimer) clearTimeout(draftTimer)
  stopAnalysisPoll()
  window.removeEventListener('resize', updateTabScroll)
  tabResizeObserver?.disconnect()
  tabResizeObserver = null
  deepLinkSeq += 1
  openIntent += 1
})
</script>

<template>
  <div class="console-plugins">
    <div class="plugins-toolbar">
      <div class="tab-group">
        <div
          ref="tabScroller"
          class="tab-scroller"
          role="tablist"
          aria-label="按审核状态筛选"
          @scroll.passive="updateTabScroll"
        >
          <button
            v-for="(option, index) in FILTERS"
            :key="option.value || 'all'"
            type="button"
            role="tab"
            class="tab-btn"
            :class="{ 'tab-btn--on': filter === option.value }"
            :aria-selected="filter === option.value"
            :tabindex="filter === option.value ? 0 : -1"
            @click="setFilter(option.value)"
            @keydown="onTabKeydown($event, index)"
          >
            {{ option.label }}
          </button>
        </div>
        <span
          class="tab-fade tab-fade--left"
          :class="{ 'tab-fade--visible': tabScroll.left }"
          aria-hidden="true"
        />
        <span
          class="tab-fade tab-fade--right"
          :class="{ 'tab-fade--visible': tabScroll.right }"
          aria-hidden="true"
        />
      </div>
      <div class="toolbar-actions">
        <div class="plugin-search">
          <NInput
            v-model:value="query"
            size="small"
            round
            clearable
            placeholder="搜索"
            aria-label="搜索插件"
            @update:value="onSearchInput"
          >
            <template #prefix>
              <NIcon :component="Search24Regular" :size="14" />
            </template>
          </NInput>
        </div>
        <div class="plugin-filter-control">
          <AppButton
            class="plugin-filter-button"
            :class="{ 'tool-btn--on': hasActiveFilter }"
            variant="outline"
            size="sm"
            :icon="Filter24Regular"
            aria-hidden="true"
            tabindex="-1"
          >
            筛选
            <span v-if="activeFilterCount" class="tool-count">{{ activeFilterCount }}</span>
          </AppButton>
          <NCascader
            class="plugin-filter-cascader"
            :value="filterValue"
            :options="filterOptions"
            :menu-props="{ class: 'console-plugin-filter-menu' }"
            placement="bottom-end"
            multiple
            check-strategy="child"
            size="small"
            aria-label="筛选插件"
            @update:value="onFilterSelect"
          />
        </div>
        <AppButton
          variant="outline"
          size="sm"
          icon-only
          label="刷新"
          :icon="ArrowClockwise24Regular"
          :disabled="loading"
          @click="load()"
        />
      </div>
    </div>

    <p v-if="errorText" class="inline-hint inline-hint--error" role="alert">{{ errorText }}</p>

    <ConsolePanel
      :icon="PuzzlePiece24Regular"
      :title="loading && !items.length ? '插件列表' : `插件列表（${total}）`"
    >
      <div v-if="loading" class="plugin-grid" aria-busy="true" aria-label="正在加载插件">
        <article v-for="n in PAGE_SIZE" :key="n" class="plugin-card plugin-card--skeleton" aria-hidden="true">
          <div class="plugin-card-head">
            <NSkeleton width="34px" height="34px" :style="{ borderRadius: 'var(--radius-md)' }" />
            <div class="plugin-ident">
              <NSkeleton text width="58%" />
              <NSkeleton text width="84%" />
            </div>
          </div>
          <div class="plugin-skeleton-desc">
            <NSkeleton text width="92%" />
          </div>
          <div class="plugin-skeleton-tags">
            <NSkeleton text width="52px" />
            <NSkeleton text width="42px" />
            <NSkeleton text width="48px" />
          </div>
        </article>
      </div>

      <div v-else-if="!items.length && !errorText" class="empty-state">
        <p>{{ emptyTitle }}</p>
        <div class="empty-actions">
          <AppButton v-if="filter" variant="outline" size="sm" @click="setFilter('')">
            查看全部状态
          </AppButton>
          <AppButton variant="outline" size="sm" :disabled="loading" @click="load()">
            刷新
          </AppButton>
        </div>
      </div>

      <template v-else>
        <div class="plugin-grid">
          <article
            v-for="item in items"
            :key="item.id"
            class="plugin-card"
            role="button"
            tabindex="0"
            :aria-label="`${item.name} v${item.version}，${statusText(item)}`"
            @click="openItem(item)"
            @keydown.enter.prevent="openItem(item)"
            @keydown.space.prevent="openItem(item)"
          >
            <div class="plugin-card-head">
              <span class="plugin-icon">
                <img v-if="item.icon" :src="item.icon" alt="" />
                <NIcon v-else :component="PuzzlePiece24Regular" :size="18" />
              </span>

              <div class="plugin-ident">
                <div class="plugin-title-line">
                  <span class="plugin-name" :title="item.name">{{ item.name }}</span>
                  <span class="status-pill" :class="`status-pill--${statusTone(item)}`">
                    {{ statusText(item) }}
                  </span>
                </div>
                <span class="plugin-meta">
                  <img
                    v-if="avatars.get(item.id)"
                    class="plugin-author-avatar"
                    :src="avatars.get(item.id)"
                    alt=""
                    width="14"
                    height="14"
                  />
                  <span class="plugin-meta-item plugin-author" :title="item.account || '未知账号'">
                    {{ item.account || '未知账号' }}
                  </span>
                  <span class="plugin-meta-dot" aria-hidden="true">·</span>
                  <span class="plugin-meta-item">v{{ item.version }}</span>
                  <span class="plugin-meta-dot" aria-hidden="true">·</span>
                  <span class="plugin-meta-item">{{ formatBytes(item.source_bytes) }}</span>
                  <span class="plugin-meta-dot plugin-meta-time" aria-hidden="true">·</span>
                  <span class="plugin-meta-item plugin-meta-time" :title="formatTime(item.created_at)">
                    {{ formatShortTime(item.created_at) }}
                  </span>
                </span>
              </div>
            </div>

            <p class="plugin-desc">{{ item.summary || '这个插件没有填写简介。' }}</p>

            <div class="plugin-tags">
              <span class="plugin-tag">{{ item.category || '未分类' }}</span>
              <span v-for="tagValue in pluginTags(item)" :key="tagValue" class="plugin-tag">{{ tagValue }}</span>
              <span v-if="licenseLabel(item)" class="plugin-tag">{{ licenseLabel(item) }}</span>
            </div>
          </article>
        </div>

        <NPagination
          v-if="total > PAGE_SIZE"
          class="plugin-pagination"
          :page="page"
          :page-size="PAGE_SIZE"
          :item-count="total"
          :page-slot="5"
          size="small"
          @update:page="onPageChange"
        />
      </template>
    </ConsolePanel>

    <NDrawer
      v-model:show="drawerOpen"
      :placement="sheetPlacement"
      :width="sheetWidth"
      :height="sheetHeight"
      :z-index="2100"
      :style="sheetStyle"
      @update:show="onDrawerShow"
    >
      <SheetHandle v-if="mobile" :show="drawerOpen" @close="drawerOpen = false" />
      <NDrawerContent
        v-if="detail"
        :native-scrollbar="false"
        closable
        title="插件详情"
        :body-content-style="{ padding: '0' }"
        :header-style="sheetHeaderStyle"
      >
        <div class="detail-body">
          <div class="detail-head">
            <img v-if="detail.icon" class="detail-icon" :src="detail.icon" :alt="detail.name" />
            <span v-else class="detail-icon detail-icon--empty">
              <NIcon :component="PuzzlePiece24Regular" :size="20" />
            </span>
            <div class="detail-ident">
              <span class="detail-title">{{ detail.name }}</span>
              <span class="detail-subline">
                {{ detail.plugin_key || detail.plugin_id }} · v{{ detail.version }}
              </span>
            </div>
            <span
              class="status-pill"
              :class="`status-pill--${STATUS_LABEL[detail.status]?.tone || 'muted'}`"
            >
              {{ STATUS_LABEL[detail.status]?.text || detail.status }}
            </span>
          </div>

          <div v-if="detailError" class="detail-state detail-state--error" role="alert">
            <div class="detail-state-copy">
              <strong>详情读取失败</strong>
              <span>{{ detailError }}</span>
            </div>
            <AppButton variant="outline" size="sm" :loading="detailLoading" @click="retryDetail">
              重试
            </AppButton>
          </div>
          <p v-else-if="detailLoading" class="detail-state" role="status">正在读取详情…</p>

          <dl class="detail-meta">
            <div>
              <dt>提交账号</dt>
              <dd>{{ detail.account || '未知' }}</dd>
            </div>
            <div>
              <dt>提交时间</dt>
              <dd>{{ formatTime(detail.created_at) }}</dd>
            </div>
            <div>
              <dt>来源 IP</dt>
              <dd>{{ detail.source_ip || '—' }}</dd>
            </div>
            <div>
              <dt>分类</dt>
              <dd>{{ detail.category || '—' }}</dd>
            </div>
            <div>
              <dt>开源声明</dt>
              <dd>{{ PLUGIN_LICENSE_MAP[detail.license]?.label || '未声明' }}</dd>
            </div>
            <div>
              <dt>源码体积</dt>
              <dd>{{ formatBytes(detail.source_bytes) }}</dd>
            </div>
            <div>
              <dt>源码哈希</dt>
              <dd class="detail-hash">{{ detail.source_sha256 || '—' }}</dd>
            </div>
            <div>
              <dt>内容哈希</dt>
              <dd class="detail-hash">{{ detail.state_sha256 || '—' }}</dd>
            </div>
            <div>
              <dt>审核时间</dt>
              <dd>{{ formatTime(detail.reviewed_at) || '—' }}</dd>
            </div>
          </dl>

          <section class="detail-section">
            <h3 class="detail-section-title">简介</h3>
            <p class="detail-text">{{ detail.summary || '—' }}</p>
          </section>

          <section v-if="detail.description" class="detail-section">
            <h3 class="detail-section-title">详细说明</h3>
            <p class="detail-text">{{ detail.description }}</p>
          </section>

          <section v-if="detailLoading || detailReady" class="detail-section plugin-preview-section">
            <h3 class="detail-section-title">预览</h3>
            <p v-if="!detailReady" class="detail-text">正在读取详情…</p>
            <RawJsonPluginPreview
              v-else
              variant="stage"
              :raw="previewState.raw"
              :override-error="previewState.overrideError"
              empty-text="未配置预览"
            />
          </section>

          <section v-if="detailReady && detail.changelog" class="detail-section">
            <h3 class="detail-section-title">更新日志</h3>
            <pre class="detail-text detail-changelog">{{ detail.changelog }}</pre>
          </section>

          <section v-if="detailLoading || detailReady" class="detail-section">
            <h3 class="detail-section-title">清单</h3>
            <div class="detail-code">
              <div class="detail-code-scroll">
                <template v-if="detailReady">
                  <NCode
                    v-if="hljs && detail.manifest"
                    :hljs="hljs"
                    :code="JSON.stringify(detail.manifest, null, 2)"
                    language="json"
                    word-wrap
                  />
                  <pre v-else-if="detail.manifest" class="detail-code-plain">{{ JSON.stringify(detail.manifest, null, 2) }}</pre>
                  <p v-else class="detail-text">该提交没有清单内容。</p>
                </template>
                <p v-else class="detail-text">正在读取详情…</p>
              </div>
            </div>
          </section>

          <section v-if="detailReady || detailLoading" class="detail-section">
            <h3 class="detail-section-title">入口源码</h3>
            <div class="detail-code">
              <div class="detail-code-scroll">
                <template v-if="detailReady">
                  <NCode
                    v-if="hljs"
                    :hljs="hljs"
                    :code="detail.source || ''"
                    language="javascript"
                    word-wrap
                  />
                  <pre v-else class="detail-code-plain">{{ detail.source || '' }}</pre>
                </template>
                <p v-else class="detail-text">正在读取详情…</p>
              </div>
            </div>
          </section>

          <section class="detail-section analysis-section">
            <div class="analysis-head">
              <h3 class="detail-section-title">辅助审查</h3>
              <AppButton
                v-if="analysisConfigured"
                variant="outline"
                size="sm"
                :loading="analysisRunning"
                :disabled="!detailReady || analysisLoading || analysisRunning"
                @click="runAnalysis"
              >
                {{ analysisButtonText }}
              </AppButton>
            </div>

            <div v-if="analysisError" class="analysis-error" role="alert">
              <span class="inline-hint inline-hint--error">{{ analysisError }}</span>
              <AppButton
                v-if="analysisLoadFailed"
                variant="outline"
                size="sm"
                :disabled="analysisLoading"
                @click="retryLoadAnalysis"
              >
                重试读取
              </AppButton>
            </div>
            <p v-if="analysisBusy && analysisRunning" class="analysis-meta">
              {{ analysisRetrying
                ? '读取分析状态失败，正在自动重试…'
                : (analysisJob?.status === 'queued' ? '分析任务排队中，结果会自动更新…' : '正在调用模型分析，结果会自动更新…') }}
            </p>
            <p v-else-if="analysisBusy && analysisStalled" class="analysis-meta">
              后台分析仍在进行；点击「继续查询」重新获取结果，不会重复发起分析。
            </p>

            <template v-if="analysis">
              <div
                v-if="suggestion"
                class="analysis-verdict"
                :class="`analysis-verdict--${suggestion.tone}`"
              >
                <span class="analysis-verdict-text">{{ suggestion.text }}</span>
                <span class="analysis-verdict-note">决策模型判断，仅供参考</span>
              </div>
              <p v-if="hasEdits" class="analysis-warn">
                当前有未应用的审核修改，报告基于修改前内容；需重新分析或重新提交后查看。
              </p>
              <p v-if="analysisStale" class="analysis-warn">
                源码或本次提交内容在分析后发生过变化，结论可能已过期，建议重新分析。
              </p>

              <div v-if="riskRow" class="analysis-row">
                <div class="analysis-row-head">
                  <span class="analysis-row-label">{{ QUESTION_LABELS.risk_level }}</span>
                  <span class="analysis-row-value" :title="riskRow.title">{{ riskRow.value }}</span>
                </div>
                <div class="analysis-track analysis-track--risk">
                  <NTooltip
                    v-for="segment in riskRow.segments"
                    :key="segment.key"
                    trigger="click"
                    placement="top"
                  >
                    <template #trigger>
                      <button
                        type="button"
                        class="analysis-segment analysis-segment--clickable"
                        :style="{ flexGrow: segment.probability, backgroundColor: segment.color }"
                        :aria-label="`${segment.label} ${segment.percent}%`"
                      />
                    </template>
                    {{ segment.label }} · {{ segment.percent }}%
                  </NTooltip>
                </div>
              </div>

              <button
                type="button"
                class="analysis-toggle"
                :aria-expanded="analysisExpanded"
                @click="analysisExpanded = !analysisExpanded"
              >
                <NIcon :component="analysisExpanded ? ChevronUp24Regular : ChevronDown24Regular" :size="14" />
                {{ analysisExpanded ? '收起详细指标' : '查看详细指标' }}
              </button>

              <NCollapseTransition :show="analysisExpanded">
                <div class="analysis-details" :inert="!analysisExpanded" :aria-hidden="!analysisExpanded">
                <div v-if="ringRows.length" class="analysis-rings">
                  <div v-for="ring in ringRows" :key="ring.key" class="analysis-ring">
                    <div class="analysis-ring-visual">
                      <NProgress
                        type="circle"
                        :percentage="ring.percent"
                        :stroke-width="7"
                        :show-indicator="false"
                        :color="ring.color"
                      />
                      <span class="analysis-ring-value" :style="{ color: ring.color }">{{ ring.percent }}%</span>
                    </div>
                    <span class="analysis-ring-label">{{ ring.label }}</span>
                  </div>
                </div>

                <div v-if="manualRow" class="analysis-row">
                  <div class="analysis-row-head">
                    <span class="analysis-row-label">{{ QUESTION_LABELS.needs_manual }}</span>
                    <span class="analysis-row-value">{{ manualRow.percent }}%</span>
                  </div>
                  <div class="analysis-track">
                    <span
                      class="analysis-segment"
                      :style="{ width: `${manualRow.percent}%`, backgroundColor: manualRow.color }"
                    />
                  </div>
                </div>

                <div v-if="categoryRow && categorySegments.length" class="analysis-row">
                  <div class="analysis-row-head">
                    <span class="analysis-row-label">{{ QUESTION_LABELS.category }}</span>
                    <span class="analysis-row-value">{{ categoryRow.value }}</span>
                  </div>
                  <div class="analysis-track analysis-track--category">
                    <NTooltip
                      v-for="segment in categorySegments"
                      :key="segment.key"
                      trigger="click"
                      placement="top"
                    >
                      <template #trigger>
                        <button
                          type="button"
                          class="analysis-segment analysis-segment--clickable"
                          :class="{
                            'analysis-segment--category': !segment.chosen,
                            'analysis-segment--chosen': segment.chosen,
                          }"
                          :style="{ flexGrow: segment.probability }"
                          :aria-label="`${segment.label} ${segment.percent}%`"
                        />
                      </template>
                      {{ segment.label }} · {{ segment.percent }}%
                    </NTooltip>
                  </div>
                </div>
                </div>
              </NCollapseTransition>

              <p class="analysis-meta">{{ analysisMeta }}</p>
              <p v-if="staticHits.length" class="analysis-meta">
                静态检查命中：{{ staticHits.join('、') }}
              </p>
              <p v-if="sourceTruncated" class="analysis-meta">
                源码超长，仅送检前 40K 字符；截断后的代码可能丢失上下文。
              </p>
            </template>
            <p v-else-if="analysisLoading" class="detail-text">读取中…</p>
            <p v-else-if="!analysisLoadFailed && !analysisError && analysisConfigured" class="detail-text">
              还没有分析报告。分析只读取源码与静态事实，不执行插件。
            </p>
            <p v-else-if="!analysisLoadFailed && !analysisError" class="detail-text">未配置辅助审查服务。</p>
          </section>

          <section
            v-if="detailReady && detail.status === 'pending' && detail.can_review"
            class="detail-section review-edit-section"
          >
            <div class="review-edit-head">
              <h3 class="detail-section-title">审核修改</h3>
              <AppButton
                variant="outline"
                size="sm"
                :icon="Edit24Regular"
                @click="editOpen = !editOpen"
              >
                {{ editOpen ? '收起' : '编辑内容' }}
              </AppButton>
            </div>
            <p v-if="editRestored && editOpen" class="inline-hint">
              已恢复上次未提交的编辑，通过时会一并生效。
            </p>
            <Transition name="review-edit-reveal">
              <div v-if="editOpen" class="review-edit-body">
                <div class="review-edit-grid">
                  <label
                    class="review-edit-field"
                    for="review-edit-name"
                    :ref="el => setEditFieldEl('name', el)"
                    tabindex="-1"
                  >
                    <span class="review-edit-label">名称</span>
                    <NInput
                      v-model:value="editForm.name"
                      :maxlength="80"
                      :status="editErrors.name ? 'error' : undefined"
                      :input-props="editInputProps('name', 'review-edit-name')"
                    />
                    <p v-if="editErrors.name" id="review-edit-error-name" class="review-edit-error" role="alert">
                      {{ editErrors.name }}
                    </p>
                  </label>
                  <label
                    class="review-edit-field"
                    for="review-edit-category"
                    :ref="el => setEditFieldEl('category', el)"
                    tabindex="-1"
                  >
                    <span class="review-edit-label">分类</span>
                    <NInput
                      v-model:value="editForm.category"
                      :maxlength="40"
                      :status="editErrors.category ? 'error' : undefined"
                      :input-props="editInputProps('category', 'review-edit-category')"
                    />
                    <p
                      v-if="editErrors.category"
                      id="review-edit-error-category"
                      class="review-edit-error"
                      role="alert"
                    >
                      {{ editErrors.category }}
                    </p>
                  </label>
                </div>
                <label
                  class="review-edit-field"
                  for="review-edit-summary"
                  :ref="el => setEditFieldEl('summary', el)"
                  tabindex="-1"
                >
                  <span class="review-edit-label">简介</span>
                  <NInput
                    v-model:value="editForm.summary"
                    :maxlength="200"
                    :status="editErrors.summary ? 'error' : undefined"
                    :input-props="editInputProps('summary', 'review-edit-summary')"
                  />
                  <p v-if="editErrors.summary" id="review-edit-error-summary" class="review-edit-error" role="alert">
                    {{ editErrors.summary }}
                  </p>
                </label>
                <label
                  class="review-edit-field"
                  for="review-edit-description"
                  :ref="el => setEditFieldEl('description', el)"
                  tabindex="-1"
                >
                  <span class="review-edit-label">详细说明</span>
                  <NInput
                    v-model:value="editForm.description"
                    type="textarea"
                    :autosize="{ minRows: 2, maxRows: 5 }"
                    :maxlength="4000"
                    :status="editErrors.description ? 'error' : undefined"
                    :input-props="editInputProps('description', 'review-edit-description')"
                  />
                  <p
                    v-if="editErrors.description"
                    id="review-edit-error-description"
                    class="review-edit-error"
                    role="alert"
                  >
                    {{ editErrors.description }}
                  </p>
                </label>
                <div class="review-edit-grid">
                  <div
                    class="review-edit-field"
                    :ref="el => setEditFieldEl('tags', el)"
                    tabindex="-1"
                    role="group"
                    aria-labelledby="review-edit-tags-label"
                    :aria-describedby="editErrors.tags ? 'review-edit-error-tags' : undefined"
                  >
                    <span id="review-edit-tags-label" class="review-edit-label">标签</span>
                    <NDynamicTags v-model:value="editForm.tags" :max="EDIT_LIMITS.tags" />
                    <p v-if="editErrors.tags" id="review-edit-error-tags" class="review-edit-error" role="alert">
                      {{ editErrors.tags }}
                    </p>
                  </div>
                  <label class="review-edit-field">
                    <span class="review-edit-label">开源声明</span>
                    <NSelect
                      v-model:value="editForm.license"
                      :options="licenseOptions"
                      aria-label="开源声明"
                    />
                  </label>
                </div>
                <div
                  class="review-edit-field"
                  :ref="el => setEditFieldEl('icon', el)"
                  tabindex="-1"
                  role="group"
                  aria-labelledby="review-edit-icon-label"
                  :aria-describedby="editErrors.icon ? 'review-edit-error-icon' : undefined"
                >
                  <span id="review-edit-icon-label" class="review-edit-label">图标</span>
                  <div class="review-edit-icon-row">
                    <img v-if="editForm.icon" class="review-edit-icon" :src="editForm.icon" alt="" />
                    <span v-else class="review-edit-icon review-edit-icon--empty">无</span>
                    <AppButton
                      variant="outline"
                      size="sm"
                      :icon="ArrowUpload24Regular"
                      :loading="iconBusy"
                      @click="triggerIconPick"
                    >
                      上传图片
                    </AppButton>
                    <AppButton
                      v-if="editForm.icon"
                      variant="text"
                      size="sm"
                      :icon="Delete24Regular"
                      @click="removeIcon"
                    >
                      移除
                    </AppButton>
                    <input
                      ref="iconInputRef"
                      class="review-edit-file"
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      @change="onIconFileChange"
                    />
                  </div>
                  <p v-if="editErrors.icon" id="review-edit-error-icon" class="review-edit-error" role="alert">
                    {{ editErrors.icon }}
                  </p>
                </div>
                <label
                  class="review-edit-field"
                  for="review-edit-changelog"
                  :ref="el => setEditFieldEl('changelog', el)"
                  tabindex="-1"
                >
                  <span class="review-edit-label">更新日志</span>
                  <NInput
                    v-model:value="editForm.changelog"
                    type="textarea"
                    :autosize="{ minRows: 2, maxRows: 6 }"
                    :status="editErrors.changelog ? 'error' : undefined"
                    :input-props="editInputProps('changelog', 'review-edit-changelog')"
                  />
                  <p
                    v-if="editErrors.changelog"
                    id="review-edit-error-changelog"
                    class="review-edit-error"
                    role="alert"
                  >
                    {{ editErrors.changelog }}
                  </p>
                </label>
                <label
                  class="review-edit-field"
                  for="review-edit-manifest"
                  :ref="el => setEditFieldEl('manifest', el)"
                  tabindex="-1"
                >
                  <span class="review-edit-label">清单（JSON）</span>
                  <CodeTextarea
                    v-model="editForm.manifestText"
                    language="json"
                    :hljs="hljs"
                    :min-rows="8"
                    :max-rows="18"
                    :status="editErrors.manifest ? 'error' : undefined"
                    :input-props="editInputProps('manifest', 'review-edit-manifest')"
                  />
                  <p
                    v-if="editErrors.manifest"
                    id="review-edit-error-manifest"
                    class="review-edit-error"
                    role="alert"
                  >
                    {{ editErrors.manifest }}
                  </p>
                </label>
                <label
                  class="review-edit-field"
                  for="review-edit-source"
                  :ref="el => setEditFieldEl('source', el)"
                  tabindex="-1"
                >
                  <span class="review-edit-label">入口源码</span>
                  <CodeTextarea
                    v-model="editForm.source"
                    language="javascript"
                    :hljs="hljs"
                    :min-rows="10"
                    :max-rows="22"
                    :status="editErrors.source ? 'error' : undefined"
                    :input-props="editInputProps('source', 'review-edit-source')"
                  />
                  <p
                    v-if="editErrors.source"
                    id="review-edit-error-source"
                    class="review-edit-error"
                    role="alert"
                  >
                    {{ editErrors.source }}
                  </p>
                </label>
                <div class="review-edit-foot">
                  <span class="inline-hint">
                    {{ hasEdits ? `已修改：${editDirtyLabels.join('、')}` : '未修改任何字段' }}
                  </span>
                  <AppButton
                    v-if="hasEdits"
                    variant="text"
                    size="sm"
                    @click="discardEdits"
                  >
                    放弃修改
                  </AppButton>
                </div>
              </div>
            </Transition>
          </section>

          <p v-if="hasEdits && detailReady && detail.status === 'pending'" class="inline-hint review-edit-hint">
            通过时会应用 {{ editDirtyLabels.length }} 处修改：{{ editDirtyLabels.join('、') }}。
          </p>

          <section class="detail-section">
            <h3 class="detail-section-title">审核备注</h3>
            <NInput
              ref="noteInputRef"
              v-model:value="note"
              type="textarea"
              :autosize="{ minRows: 2, maxRows: 4 }"
              :maxlength="300"
              :disabled="!detailReady || acting"
              :placeholder="notePlaceholder"
              aria-label="审核备注"
            />
          </section>

          <div v-if="reviewBlock" class="review-block" role="alert">
            <p class="review-block-text">{{ reviewBlock.message }}</p>
            <AppButton
              v-if="reviewBlock.action === 'fill-reject-note'"
              variant="outline"
              size="sm"
              @click="fillVersionBumpRejectNote"
            >
              填入拒绝备注
            </AppButton>
          </div>

          <div class="detail-actions">
            <p v-if="!detailReady && detail.can_review" class="inline-hint">
              {{ detailLoading ? '正在读取详情，完成前不能编辑或审核。' : '详情读取失败，请重试后再审核。' }}
            </p>
            <p v-else-if="!detail.can_review" class="inline-hint">
              不能审核自己提交的插件，请让其他审核员处理。
            </p>
            <template v-else>
              <template v-if="detail.status === 'pending'">
                <AppButton
                  variant="solid"
                  size="sm"
                  :icon="CheckmarkCircle24Regular"
                  :loading="acting"
                  @click="review(detail, 'approved')"
                >
                  通过并上架
                </AppButton>
                <AppButton
                  variant="outline"
                  size="sm"
                  :icon="DismissCircle24Regular"
                  :loading="acting"
                  @click="review(detail, 'rejected')"
                >
                  拒绝
                </AppButton>
              </template>
              <AppButton
                v-else-if="detail.status === 'approved'"
                variant="outline"
                size="sm"
                :icon="DismissCircle24Regular"
                :loading="acting"
                @click="review(detail, 'rejected')"
              >
                下架
              </AppButton>
              <AppButton
                v-else-if="detail.status === 'rejected'"
                variant="outline"
                size="sm"
                :icon="ArrowUndo24Regular"
                :loading="acting"
                @click="review(detail, 'pending')"
              >
                重新打开待审核
              </AppButton>
            </template>
            <!-- 自审/终态没有审核动作，但下载、封禁、删除仍在「更多」里 -->
            <NDropdown
              trigger="click"
              placement="top-end"
              :options="detailMoreOptions"
              @select="onMoreSelect"
            >
              <AppButton
                variant="outline"
                size="sm"
                :icon="ChevronDown24Regular"
                :loading="acting"
                class="detail-more"
              >
                更多
              </AppButton>
            </NDropdown>
          </div>
        </div>
      </NDrawerContent>
    </NDrawer>

    <CapabilityBanModal
      v-model:show="banOpen"
      :uid="banTarget.uid"
      :account-label="banTarget.label"
    />
  </div>
</template>

<style scoped>
/* 与其它控制台页面同一套骨架：顶部工具栏 + 面板 + 卡片列表 */
.console-plugins {
  display: flex;
  flex-direction: column;
  gap: 16px;
  margin-top: 16px;
  min-width: 0;
}

.plugins-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.toolbar-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: nowrap;
  min-width: 0;
}

.toolbar-actions :deep(.app-btn) {
  flex: 0 0 auto;
}

.plugin-search {
  flex: 1 1 220px;
  min-width: 0;
  max-width: 320px;
}

.plugin-search :deep(.n-input),
.plugin-search :deep(.n-input__border),
.plugin-search :deep(.n-input__state-border) {
  width: 100%;
  border-radius: var(--radius-full);
  corner-shape: round;
}

.plugin-filter-control {
  position: relative;
  display: inline-flex;
  flex-shrink: 0;
}

.plugin-filter-cascader {
  position: absolute;
  inset: 0;
  z-index: 1;
  opacity: 0;
}

.plugin-filter-cascader :deep(.n-base-selection) {
  width: 100%;
  height: 100%;
  overflow: hidden;
}

/* NCascader 的列宽由组件内部固定变量提供，主题层没有对应 token；覆盖列宽让菜单跟随文本长度 */
:global(.console-plugin-filter-menu .n-cascader-submenu),
:global(.console-plugin-filter-menu .n-cascader-submenu--virtual) {
  width: max-content !important;
  min-width: 0 !important;
}

:global(.console-plugin-filter-menu .n-cascader-option) {
  width: max-content !important;
  min-width: 0 !important;
}

.plugin-filter-button {
  flex-shrink: 0;
  pointer-events: none;
}

.plugin-filter-control:focus-within .plugin-filter-button {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
}

.tool-btn--on {
  border-color: var(--border-strong);
  background: var(--accent);
  color: var(--foreground);
}

.tool-count {
  min-width: 18px;
  margin-left: 2px;
  padding: 0 5px;
  border-radius: var(--radius-full);
  corner-shape: round;
  background: var(--primary);
  color: var(--primary-foreground);
  font-size: 0.75rem;
  line-height: 18px;
  text-align: center;
}

.tab-group {
  position: relative;
  display: inline-flex;
  min-width: 0;
  max-width: 100%;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--muted);
}

.tab-scroller {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  max-width: 100%;
  padding: 3px;
  overflow-x: auto;
  overflow-y: hidden;
  border-radius: inherit;
  scrollbar-width: none;
  -ms-overflow-style: none;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior-x: contain;
  touch-action: pan-x;
}

.tab-scroller::-webkit-scrollbar {
  display: none;
}

.tab-fade {
  position: absolute;
  top: 0;
  bottom: 0;
  z-index: 1;
  width: 30px;
  border-radius: inherit;
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.2s ease;
}

.tab-fade--visible {
  opacity: 1;
}

.tab-fade--left {
  left: 0;
  background: linear-gradient(to right, var(--muted) 28%, transparent);
}

.tab-fade--right {
  right: 0;
  background: linear-gradient(to left, var(--muted) 28%, transparent);
}

html[data-motion='reduced'] .tab-fade {
  transition: none;
}

.tab-btn {
  flex: 0 0 auto;
  height: 28px;
  padding: 0 12px;
  border: none;
  border-radius: calc(var(--radius-lg) - 3px);
  background: transparent;
  color: var(--muted-foreground);
  font-family: inherit;
  font-size: 0.8125rem;
  white-space: nowrap;
  cursor: pointer;
  transition: color 0.2s ease, background-color 0.2s ease;
}

.tab-btn:hover {
  color: var(--foreground);
}

.tab-btn:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 1px;
}

.tab-btn--on {
  background: var(--card);
  color: var(--foreground);
  box-shadow: var(--shadow-sm);
}

/* 卡片网格与发现页同构：两列，窄屏单列 */
.plugin-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.plugin-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--card);
  cursor: pointer;
  transition: border-color 0.2s ease, background-color 0.4s ease, box-shadow 0.2s ease;
}

.plugin-card:hover {
  border-color: var(--muted-foreground);
}

.plugin-card:focus-visible {
  outline: none;
  border-color: var(--ring);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--ring) 35%, transparent);
}

.plugin-card-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-width: 0;
}

.plugin-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--muted);
  color: var(--muted-foreground);
  overflow: hidden;
  transition: background-color 0.4s ease, border-color 0.4s ease, color 0.4s ease;
}

.plugin-icon img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.plugin-ident {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-width: 0;
  padding-top: 1px;
}

.plugin-title-line {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.plugin-name {
  min-width: 0;
  overflow: hidden;
  font-size: 0.9375rem;
  font-weight: 600;
  line-height: 1.35;
  color: var(--foreground);
  white-space: nowrap;
  text-overflow: ellipsis;
  transition: color 0.4s ease;
}

.plugin-meta {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  font-size: 0.6875rem;
  line-height: 14px;
  color: var(--muted-foreground);
  white-space: nowrap;
  transition: color 0.4s ease;
}

.plugin-author-avatar {
  flex-shrink: 0;
  width: 14px;
  height: 14px;
  border-radius: var(--radius-full);
  corner-shape: round;
  object-fit: cover;
  background: var(--muted);
}

.plugin-author {
  flex-shrink: 1;
}

.plugin-meta-item {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.plugin-meta-dot {
  flex-shrink: 0;
}

.plugin-meta :where(.plugin-meta-item):not(.plugin-author) {
  flex-shrink: 0;
}

.plugin-desc {
  margin: 0;
  min-height: 34px;
  font-size: 0.8125rem;
  line-height: 1.55;
  color: var(--muted-foreground);
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  transition: color 0.4s ease;
}

.plugin-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.plugin-tag {
  display: inline-flex;
  align-items: center;
  padding: 1px 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-full);
  corner-shape: round;
  font-size: 0.6875rem;
  color: var(--muted-foreground);
  transition: border-color 0.4s ease, color 0.4s ease;
}

.plugin-skeleton-desc {
  min-height: 34px;
}

.plugin-skeleton-tags {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 22px;
}

.plugin-card--skeleton {
  cursor: default;
  pointer-events: none;
}

.plugin-card--skeleton .plugin-ident {
  gap: 5px;
}

.plugin-card--skeleton .plugin-ident .n-skeleton {
  height: 16px;
}

.plugin-pagination {
  display: flex;
  justify-content: center;
  margin-top: 14px;
}

/* 空态只占一行说明的高度，并把可执行入口放在下面，避免整页只剩一块空白 */
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 14px 12px;
  border: 1px dashed var(--border);
  border-radius: var(--radius-lg);
  color: var(--subtle-foreground);
  font-size: 0.8125rem;
  text-align: center;
}

.empty-state p {
  margin: 0;
}

.empty-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
}

.status-pill {
  flex-shrink: 0;
  padding: 1px 7px;
  border-radius: var(--radius-full);
  corner-shape: round;
  font-size: 0.6875rem;
  line-height: 1.5;
  white-space: nowrap;
  transition: color 0.4s ease;
}

.status-pill--warning {
  color: var(--warning);
  background: color-mix(in srgb, var(--warning) 12%, transparent);
}

.status-pill--success {
  color: var(--success);
  background: color-mix(in srgb, var(--success) 12%, transparent);
}

.status-pill--destructive {
  color: var(--destructive);
  background: color-mix(in srgb, var(--destructive) 12%, transparent);
}

.status-pill--muted {
  color: var(--muted-foreground);
  background: var(--muted);
}

/* ===== 详情抽屉 =====
   抽屉内容包装器不带内边距，这里自己补，和设置抽屉的处理一致 */
.detail-body {
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 12px 24px 24px;
  /* 折叠动画会改高度；把正文隔成独立绘制范围，避免桌面端整层抽屉重绘 */
  contain: paint;
}

/* 每个区块各自缓存绘制结果：上面的源码、下面的备注不随折叠动画每帧重画 */
.detail-body > .detail-section {
  contain: paint;
}

/* 高度过渡单独提成合成层：桌面端抽屉本身是一个大合成层，不隔离会让
   整层在动画期间每帧重绘（源码、图标等没变化的部分也会跟着刷） */
.analysis-section {
  will-change: transform;
}

.detail-head {
  display: flex;
  align-items: center;
  gap: 12px;
}

.detail-state {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin: 0;
  padding: 9px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--muted);
  color: var(--muted-foreground);
  font-size: 0.8rem;
  line-height: 1.6;
}

.detail-state--error {
  border-color: color-mix(in srgb, var(--destructive) 30%, transparent);
  background: color-mix(in srgb, var(--destructive) 10%, transparent);
  color: var(--destructive);
}

.detail-state-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.detail-state-copy strong {
  font-size: 0.82rem;
}

.detail-icon {
  width: 44px;
  height: 44px;
  flex-shrink: 0;
  border-radius: var(--radius-sm);
  object-fit: contain;
  background: var(--muted);
}

.detail-icon--empty {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--muted-foreground);
  border: 1px solid var(--border);
}

.detail-ident {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  flex: 1;
}

.detail-title {
  font-size: 1rem;
  font-weight: 600;
  color: var(--foreground);
  transition: color 0.4s ease;
}

.detail-subline {
  font-size: 0.78rem;
  color: var(--subtle-foreground);
  transition: color 0.4s ease;
}

.detail-meta {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 16px;
  margin: 0;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--muted);
}

.detail-meta div {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.detail-meta dt {
  font-size: 0.72rem;
  color: var(--subtle-foreground);
}

.detail-meta dd {
  margin: 0;
  font-size: 0.8rem;
  color: var(--foreground);
  word-break: break-all;
}

.detail-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.detail-section-title {
  margin: 0;
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--foreground);
  transition: color 0.4s ease;
}

.plugin-preview-section {
  min-width: 0;
}

/* 预览框限高并内部滚动，长内容不撑开抽屉；窄屏由预览框自己横向滚动，不溢出抽屉 */
.plugin-preview-section :deep(.preview-stage) {
  min-width: 0;
  max-width: 100%;
}

.plugin-preview-section :deep(.preview-box) {
  max-width: 100%;
  max-height: 260px;
}

.review-edit-section {
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--muted);
  transition: background-color 0.4s ease, border-color 0.4s ease;
}

.review-edit-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.review-edit-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-top: 4px;
}

.review-edit-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.review-edit-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.review-edit-label {
  font-size: 0.8rem;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}

.review-edit-error {
  margin: 0;
  padding: 0;
  color: var(--destructive);
  font-size: 0.8rem;
  line-height: 1.5;
}

.review-edit-icon-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.review-edit-icon {
  width: 36px;
  height: 36px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  object-fit: cover;
}

.review-edit-icon--empty {
  display: grid;
  place-items: center;
  font-size: 0.75rem;
  color: var(--muted-foreground);
  background: var(--background);
}

.review-edit-file {
  display: none;
}

.review-edit-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.review-edit-hint {
  margin: 0;
}

.review-block {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 9px 12px;
  border: 1px solid color-mix(in srgb, var(--warning) 30%, transparent);
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--warning) 10%, transparent);
}

.review-block-text {
  flex: 1;
  min-width: 0;
  margin: 0;
  color: var(--warning);
  font-size: 0.8rem;
  line-height: 1.6;
}

.review-edit-reveal-enter-active,
.review-edit-reveal-leave-active {
  transition: opacity 0.16s ease, transform 0.16s ease;
}

.review-edit-reveal-enter-from,
.review-edit-reveal-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

html[data-motion='reduced'] .review-edit-reveal-enter-active,
html[data-motion='reduced'] .review-edit-reveal-leave-active {
  transition: none !important;
}

@media (max-width: 760px) {
  .review-edit-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

.analysis-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.analysis-verdict {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--muted);
  transition: background-color 0.4s ease, border-color 0.4s ease;
}

.analysis-verdict--success {
  border-color: color-mix(in srgb, var(--success) 30%, transparent);
  background: color-mix(in srgb, var(--success) 10%, transparent);
}

.analysis-verdict--warning {
  border-color: color-mix(in srgb, var(--warning) 30%, transparent);
  background: color-mix(in srgb, var(--warning) 10%, transparent);
}

.analysis-verdict--danger {
  border-color: color-mix(in srgb, var(--destructive) 30%, transparent);
  background: color-mix(in srgb, var(--destructive) 10%, transparent);
}

.analysis-verdict-text {
  font-size: 0.82rem;
  font-weight: 600;
  color: var(--foreground);
  transition: color 0.4s ease;
}

.analysis-verdict-note {
  font-size: 0.72rem;
  color: var(--subtle-foreground);
  transition: color 0.4s ease;
}

.analysis-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.analysis-error .inline-hint {
  flex: 1;
  min-width: 0;
  padding: 0;
}

.analysis-warn {
  margin: 0;
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--warning) 30%, transparent);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--warning) 10%, transparent);
  color: var(--warning);
  font-size: 0.75rem;
  line-height: 1.5;
}

.analysis-rows {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

/* 整体风险是主判断，轨道加粗一档，和下面的详细指标区分开 */
.analysis-track.analysis-track--risk {
  height: 12px;
  gap: 2px;
}

.analysis-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  align-self: flex-start;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--muted-foreground);
  font-family: inherit;
  font-size: 0.78rem;
  cursor: pointer;
  transition: color 0.2s ease;
}

.analysis-toggle:hover {
  color: var(--foreground);
}

.analysis-details {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.analysis-rings {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

.analysis-ring {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.analysis-ring-visual {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 64px;
  height: 64px;
}

.analysis-ring-visual :deep(.n-progress) {
  width: 100%;
}

.analysis-ring-value {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 0.87rem;
  font-weight: 600;
  color: var(--foreground);
  transition: color 0.4s ease;
}

.analysis-ring-label {
  font-size: 0.72rem;
  color: var(--muted-foreground);
  white-space: nowrap;
  transition: color 0.4s ease;
}

/* 分类判断返回的是全部选项的概率：用多段条展示，点某段用 tooltip 给出名称 */
.analysis-track.analysis-track--category {
  height: 12px;
  gap: 2px;
  overflow: hidden;
  background: transparent;
}

.analysis-segment--clickable {
  flex: 0 1 0;
  min-width: 8px;
  height: 100%;
  padding: 0;
  border: none;
  border-radius: 2px;
  cursor: pointer;
  transition: opacity 0.2s ease, background-color 0.4s ease;
}

.analysis-segment--category {
  background: var(--muted-foreground);
  opacity: 0.45;
}

.analysis-segment--category:hover {
  opacity: 0.75;
}

.analysis-segment--chosen {
  background: var(--foreground);
  opacity: 1;
}

.analysis-row {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.analysis-row-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  font-size: 0.78rem;
}

.analysis-row-label {
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}

.analysis-row-value {
  color: var(--foreground);
  font-weight: 500;
  text-align: right;
  transition: color 0.4s ease;
}

.analysis-track {
  display: flex;
  height: 6px;
  border-radius: var(--radius-full);
  corner-shape: round;
  overflow: hidden;
  background: var(--muted);
  transition: background-color 0.4s ease;
}

.analysis-segment {
  height: 100%;
  transition: width 0.3s ease, background-color 0.4s ease;
}

.analysis-meta {
  margin: 0;
  font-size: 0.72rem;
  line-height: 1.6;
  color: var(--subtle-foreground);
  transition: color 0.4s ease;
}

.detail-text {
  margin: 0;
  font-size: 0.8rem;
  line-height: 1.7;
  color: var(--muted-foreground);
  white-space: pre-wrap;
  word-break: break-word;
  transition: color 0.4s ease;
}
.detail-changelog {
  font-family: inherit;
  max-height: 260px;
  overflow: auto;
}
.detail-hash {
  font-family: var(--font-mono, monospace);
  font-size: 0.72rem;
  word-break: break-all;
}

.detail-code {
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--muted);
  overflow: hidden;
  /* 代码区独立成层：折叠动画期间抽屉整层重绘时不必重新栅格化源码 */
  will-change: transform;
}

/* 固定最大高度并自行滚动：长插件不会把抽屉撑成一整屏 */
.detail-code-scroll {
  max-height: 360px;
  overflow: auto;
  padding: 12px 14px;
}

.detail-code-plain {
  margin: 0;
  color: var(--foreground);
  font-family: 'Cascadia Code', 'Fira Code', 'SF Mono', Consolas, monospace;
  font-size: 0.75rem;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-all;
}

.detail-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding-top: 4px;
}

.detail-more {
  margin-left: auto;
}

@media (width <= 720px) {
  .console-plugins {
    gap: 12px;
  }

  .detail-meta {
    grid-template-columns: minmax(0, 1fr);
  }

  .detail-body {
    padding: 12px 16px 24px;
  }

  .detail-code-scroll {
    max-height: 300px;
  }
}

@media (width <= 640px) {
  .plugins-toolbar {
    align-items: stretch;
    gap: 8px;
  }

  .toolbar-actions {
    flex: 1 1 100%;
    flex-wrap: nowrap;
    gap: 6px;
  }

  .plugin-search {
    flex: 1 1 auto;
    max-width: none;
  }

  .plugin-search :deep(.n-input) {
    height: 30px;
  }

  .plugin-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  /* 窄屏元信息放不下「账号 · 版本 · 体积 · 时间」，提交时间收进详情抽屉 */
  .plugin-meta-time {
    display: none;
  }
}
</style>
