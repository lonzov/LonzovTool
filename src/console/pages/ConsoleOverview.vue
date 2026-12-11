<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { NIcon } from 'naive-ui'
import {
  Alert24Regular,
  Apps24Regular,
  ArrowDown24Regular,
  ArrowDown28Filled,
  ArrowDownload24Regular,
  ArrowUp28Filled,
  ChevronRight24Regular,
  DataTrending24Regular,
  Filter24Regular,
  FullScreenMaximize24Regular,
  FullScreenMinimize24Regular,
  Globe24Regular,
  Heart24Regular,
  History24Regular,
  Open24Regular,
  Send24Regular,
  TopSpeed24Regular,
} from '@vicons/fluent'
import {
  cardsData,
  donateRecordsData,
  downloadsData,
  loadDonateRecords,
} from '../../composables/useSiteData.js'
import { useStats } from '../../composables/useStats.js'
import { analyticsShareUrl, loadAnalyticsShare } from '../analyticsShare.js'
import AppButton from '../../components/ui/AppButton.vue'
import AppModal from '../../components/ui/AppModal.vue'
import ConsolePanel from '../components/ConsolePanel.vue'
import ConsoleSkeleton from '../components/ConsoleSkeleton.vue'
import StatCard from '../components/StatCard.vue'
import TodoDrawer from '../components/TodoDrawer.vue'
import { consoleFetch } from '../consoleRequest.js'
import { usePermissions } from '../usePermissions.js'

const router = useRouter()

// 页面挂在控制台外壳下，权限清单在校验通过后才有，这里读到的已经是最终结果
const { can } = usePermissions()
const canReviewSubmissions = computed(() => can('cards.review'))
const canReadLogs = computed(() => can('logs.read'))

const SUBMISSION_STATUS = {
  pending: { label: '待审核', tone: 'warning' },
  approved: { label: '已通过', tone: 'success' },
  rejected: { label: '已拒绝', tone: 'destructive' },
}

/* ===== 站点数据（构建期快照 + 接口刷新，见 useSiteData） ===== */

const allTools = computed(() => cardsData.value.categories.flatMap((category) => category.tools))
const externalTools = computed(() =>
  allTools.value.filter((tool) => /^https?:/i.test(tool.link || '')),
)
const internalCount = computed(() => allTools.value.length - externalTools.value.length)

const externalHosts = computed(() => {
  const counter = new Map()
  for (const tool of externalTools.value) {
    try {
      const host = new URL(tool.link).hostname.replace(/^www\./, '')
      counter.set(host, (counter.get(host) || 0) + 1)
    } catch {
      // 非法 URL 不进分布统计
    }
  }
  return [...counter.entries()]
})

const donateRecords = ref(null)

onMounted(async () => {
  donateRecords.value = await loadDonateRecords().catch(() => [])
})

watch(donateRecordsData, (list) => {
  if (list) donateRecords.value = list
})

const stats = computed(() => [
  {
    label: '工具卡片',
    value: allTools.value.length,
    icon: Apps24Regular,
    hint: `${externalTools.value.length} 站外 · ${internalCount.value} 站内`,
  },
  {
    label: '站外链接',
    value: externalTools.value.length,
    icon: Globe24Regular,
    hint: `${externalHosts.value.length} 个域名`,
  },
  {
    label: '下载页',
    value: downloadsData.value.length,
    icon: ArrowDownload24Regular,
    hint: '公开可见页',
  },
  {
    label: '打赏记录',
    value: donateRecords.value ? donateRecords.value.length : '—',
    icon: Heart24Regular,
    hint: '打赏流水',
    loading: donateRecords.value === null,
  },
])

/* ===== 待办事项 =====
   卡片上只留总数，点开抽屉才看具体条目；合并与排序都在服务端做，
   这里拿到的 items 已经是「紧急优先、同档等得最久的在前」。 */
const overview = ref(null)
const overviewLoading = ref(true)
const overviewError = ref('')
const todoOpen = ref(false)

const todoCounts = computed(() => overview.value?.counts || {})
const todoItems = computed(() => overview.value?.items || [])
const todoBreakdown = computed(() => {
  const parts = []
  if ('submissions_pending' in todoCounts.value) {
    parts.push(`网址提交 ${todoCounts.value.submissions_pending}`)
  }
  if ('feedback_pending' in todoCounts.value) {
    parts.push(`建议反馈 ${todoCounts.value.feedback_pending}`)
  }
  if ('plugins_pending' in todoCounts.value) {
    parts.push(`插件审核 ${todoCounts.value.plugins_pending}`)
  }
  return parts.join(' · ')
})
// 读取失败时也留着这张卡：直接隐藏会让人以为"没有待办"，与真的 0 条分不开
const hasTodoQueue = computed(
  () => Object.keys(todoCounts.value).length > 0 || Boolean(overviewError.value),
)
const todoTotal = computed(() =>
  Object.values(todoCounts.value).reduce((sum, value) => sum + (Number(value) || 0), 0),
)
const todoValue = computed(() => {
  if (overviewError.value) return '—'
  return overviewLoading.value ? '—' : todoTotal.value
})
const todoHint = computed(() => {
  if (overviewError.value) return '读取失败，点击查看原因'
  return todoBreakdown.value || '暂无待处理事项'
})

async function loadOverview() {
  overviewLoading.value = true
  overviewError.value = ''
  try {
    overview.value = await consoleFetch('/api/v1/console/overview')
  } catch (e) {
    if (e?.code === 'unauthorized') {
      router.replace({ path: '/console/login', query: { redirect: '/console' } })
      return
    }
    overviewError.value = e?.message || '待办读取失败，请稍后重试'
  } finally {
    overviewLoading.value = false
  }
}

/* ===== Uptime（服务端代取 Uptime Kuma 状态页） ===== */
const UPTIME_LIMIT = 6
const UPTIME_TONE = { 0: 'down', 1: 'up', 2: 'pending', 3: 'maintenance' }
const UPTIME_STATUS_TEXT = { 0: '异常', 1: '正常', 2: '待确认', 3: '维护中' }

const uptime = ref(null)
const uptimeLoading = ref(true)
const uptimeError = ref('')

const statusPageUrl = computed(() => uptime.value?.status_page_url || '')

const uptimeRows = computed(() =>
  (uptime.value?.items || []).map((item) => {
    const ratio = typeof item.uptime_24h === 'number' ? item.uptime_24h : null
    return {
      id: item.id,
      name: item.name,
      tone: UPTIME_TONE[item.status] ?? 'unknown',
      beats: (item.beats || []).map((status) => UPTIME_TONE[status] ?? 'unknown'),
      pctText: ratio === null ? '—' : `${(ratio * 100).toFixed(ratio >= 0.9995 ? 0 : 1)}%`,
      pctTone:
        ratio === null ? 'muted' : ratio >= 0.99 ? 'ok' : ratio >= 0.9 ? 'warn' : 'bad',
      tip: uptimeTip(item),
    }
  }),
)

function uptimeTip(item) {
  const parts = [item.name, UPTIME_STATUS_TEXT[item.status] || '未知状态']
  if (typeof item.ping_ms === 'number') parts.push(`响应 ${item.ping_ms} ms`)
  if (item.checked_at) {
    parts.push(`检测于 ${new Date(item.checked_at * 1000).toLocaleTimeString('zh-CN', { hour12: false })}`)
  }
  return parts.join(' · ')
}

// 卡片上只显示更新时间，读取失败时不再显示上一次的时间戳，免得看起来像刚更新过
const uptimeNote = computed(() => {
  if (uptimeLoading.value) return '读取中…'
  if (uptimeError.value) return '读取失败'
  const updated = uptime.value?.updated_at
  if (!updated) return ''
  return `更新于 ${new Date(updated * 1000).toLocaleTimeString('zh-CN', { hour12: false })}`
})

async function loadUptime() {
  uptimeLoading.value = true
  uptimeError.value = ''
  try {
    uptime.value = await consoleFetch(`/api/v1/console/uptime?limit=${UPTIME_LIMIT}`)
  } catch (e) {
    if (e?.code === 'unauthorized') {
      router.replace({ path: '/console/login', query: { redirect: '/console' } })
      return
    }
    uptimeError.value = e?.message || '监控数据读取失败'
  } finally {
    uptimeLoading.value = false
  }
}

/* ===== 错误摘要 =====
   前端错误取自 Umami 错误追踪（服务端代取），接口 5xx 取系统日志；这里只给
   「值不值得点进去看」的数字，明细与堆栈留在 Umami 的 Errors tab。 */
const ERROR_WINDOW_HOURS = 24
const observability = ref(null)
const observabilityLoading = ref(false)
const observabilityError = ref('')

const observabilityNote = computed(() => {
  if (observabilityError.value) return '读取失败，不影响其他面板'
  if (!observability.value) return ''
  if (!observability.value.available) return 'Umami 暂不可用，仅接口错误有效'
  return `近 ${observability.value.window_hours} 小时`
})

async function loadObservability() {
  if (!canReadLogs.value) return
  observabilityLoading.value = true
  observabilityError.value = ''
  try {
    observability.value = await consoleFetch(
      `/api/v1/console/observability/summary?hours=${ERROR_WINDOW_HOURS}`,
    )
  } catch (e) {
    if (e?.code === 'unauthorized') {
      router.replace({ path: '/console/login', query: { redirect: '/console' } })
      return
    }
    observabilityError.value = e?.message || '错误摘要读取失败'
  } finally {
    observabilityLoading.value = false
  }
}

/* ===== 访问统计（后端代理 Umami，模块级缓存 30 分钟） ===== */
const { stats: siteStats, loading: statsLoading, lastUpdate, isMocked, fetchStats } = useStats()

function formatCount(value) {
  return value == null ? '—' : String(value).toLocaleString('zh-CN')
}

/* 环比标记按「红涨绿跌」上色：数据看板沿用看盘习惯，涨用红、跌用绿。
   持平不给箭头，只写 0%，免得读成一格涨跌。 */
function deltaBadge(delta) {
  if (delta === null || delta === undefined) return null
  if (delta > 0) return { text: `${delta}%`, tone: 'up', icon: ArrowUp28Filled }
  if (delta < 0) return { text: `${Math.abs(delta)}%`, tone: 'down', icon: ArrowDown28Filled }
  return { text: '0%', tone: 'flat', icon: null }
}

const trafficRows = computed(() => [
  {
    label: '今日访问量',
    value: formatCount(siteStats.value.todayPV),
    delta: deltaBadge(siteStats.value.todayPvDelta),
  },
  {
    label: '今日独立访客',
    value: formatCount(siteStats.value.todayUV),
    delta: deltaBadge(siteStats.value.todayUvDelta),
  },
  {
    label: '昨日独立访客',
    value: formatCount(siteStats.value.yesterdayUV),
    delta: deltaBadge(siteStats.value.yesterdayUvDelta),
  },
  {
    label: '本月独立访客',
    value: formatCount(siteStats.value.monthUV),
    delta: deltaBadge(siteStats.value.monthUvDelta),
  },
  {
    label: '本年独立访客',
    value: formatCount(siteStats.value.yearUV),
    delta: null,
  },
])

const statsNote = computed(() => {
  if (statsLoading.value) return '读取中…'
  if (!lastUpdate.value) return '暂无数据'
  // 接口可能回估算值，必须让管理侧一眼看出这不是真实口径
  return `更新于 ${lastUpdate.value}${isMocked.value ? '（估算）' : ''}`
})

const trafficLoading = computed(() => statsLoading.value && !lastUpdate.value)

/* ===== 网址提交预览 =====
   这里只读最新 5 条待审核（接口按 id 倒序，即时间从新到旧）；
   真正的审核动作在独立页面，查看按钮带 id 跳过去定位。 */
const submissionPreview = ref([])
const submissionLoading = ref(false)

function formatSubmissionTime(timestamp) {
  const date = new Date(timestamp * 1000)
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function openSubmission(id) {
  router.push({ path: '/console/submissions', query: { id: String(id) } })
}

async function loadSubmissionPreview() {
  submissionLoading.value = true
  try {
    const payload = await consoleFetch('/api/v1/console/submissions?status=pending&limit=5')
    submissionPreview.value = payload?.items || []
  } catch (e) {
    if (e?.code === 'unauthorized') {
      router.replace({ path: '/console/login', query: { redirect: '/console' } })
    }
  } finally {
    submissionLoading.value = false
  }
}

/* ===== 管理日志 =====
   读后端 console_audit_log（GET /api/v1/console/logs）：登录、内容增删改等操作。
   用 after=last_id 增量拉取，只把新行追加到尾部；其余筛选在前端做，省一次往返。 */
const LEVEL_FILTERS = [
  { value: 'all', label: '全部' },
  { value: 'info', label: '信息' },
  { value: 'warn', label: '警告' },
  { value: 'error', label: '错误' },
]
const LEVEL_LABELS = { info: 'INFO', warn: 'WARN', error: 'ERROR' }

const LOG_POLL_MS = 5000
const LOG_PAGE_SIZE = 100
const LOG_MAX_ROWS = 300

const logRows = ref([])
const logLevel = ref('all')
const logError = ref('')
const logLoading = ref(true)
const logFilterOpen = ref(false)
const autoScroll = ref(true)
const fullscreen = ref(false)
const logBox = ref(null)
let logTimer = null

const visibleRows = computed(() =>
  logLevel.value === 'all'
    ? logRows.value
    : logRows.value.filter((row) => row.level === logLevel.value),
)

function formatLogTime(timestamp) {
  const date = new Date(timestamp * 1000)
  const pad = (value) => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function levelLabel(level) {
  return LEVEL_LABELS[level] || level
}

function scrollLogToBottom() {
  nextTick(() => {
    if (logBox.value) logBox.value.scrollTop = logBox.value.scrollHeight
  })
}

async function fetchLogs({ initial = false } = {}) {
  try {
    const last = logRows.value[logRows.value.length - 1]
    const params = new URLSearchParams({ limit: String(LOG_PAGE_SIZE) })
    if (!initial && last) params.set('after', String(last.id))

    const payload = await consoleFetch(`/api/v1/console/logs?${params.toString()}`)
    logError.value = ''

    const incoming = payload?.items || []
    if (!incoming.length) return

    const merged = initial ? incoming : [...logRows.value, ...incoming]
    logRows.value = merged.slice(-LOG_MAX_ROWS)
    if (autoScroll.value) scrollLogToBottom()
  } catch (e) {
    // 会话失效回登录页；其余错误只落在面板里，不能让整页变成错误态
    if (e?.code === 'unauthorized') {
      router.replace({ path: '/console/login', query: { redirect: '/console' } })
      return
    }
    logError.value = e?.message || '日志读取失败，请稍后重试'
  } finally {
    if (initial) logLoading.value = false
  }
}

function toggleAutoScroll() {
  autoScroll.value = !autoScroll.value
  if (autoScroll.value) scrollLogToBottom()
}

function onLogScroll() {
  const box = logBox.value
  if (!box) return
  // 往上翻即暂停自动滚动，回到底部再恢复
  autoScroll.value = box.scrollHeight - box.scrollTop - box.clientHeight < 24
}

function onKeydown(event) {
  if (event.key === 'Escape' && fullscreen.value) fullscreen.value = false
}

onMounted(() => {
  fetchStats()
  loadOverview()
  loadUptime()
  loadObservability()
  loadAnalyticsShare().catch(() => {})
  if (canReviewSubmissions.value) loadSubmissionPreview()

  // 日志读取需要 logs.read，没有权限时连轮询都不起来
  if (canReadLogs.value) {
    fetchLogs({ initial: true })
    logTimer = setInterval(() => fetchLogs(), LOG_POLL_MS)
  }
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  if (logTimer) clearInterval(logTimer)
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <div class="console-overview">
    <div class="metric-row">
      <button
        v-if="hasTodoQueue || overviewLoading"
        class="todo-card"
        type="button"
        title="查看待处理的具体条目"
        @click="todoOpen = true"
      >
        <span class="todo-card-head">
          <NIcon :component="Alert24Regular" :size="15" class="todo-card-icon" />
          <span class="todo-card-label">待办事项</span>
        </span>
        <span class="todo-card-value">
          <ConsoleSkeleton v-if="overviewLoading" width="2.4em" height="1.25em" />
          <template v-else>{{ todoValue }}</template>
        </span>
        <span class="todo-card-hint">
          <ConsoleSkeleton v-if="overviewLoading" width="9em" height="1.45em" />
          <template v-else>{{ todoHint }}</template>
        </span>
        <NIcon class="todo-card-arrow" :component="ChevronRight24Regular" :size="14" />
      </button>

      <StatCard v-for="item in stats" :key="item.label" v-bind="item" />
    </div>

    <div class="panel-columns">
      <ConsolePanel v-if="canReviewSubmissions" :icon="Send24Regular" title="网址提交">
        <template #extra>
          <span class="panel-note">最新 5 条待审核</span>
        </template>
        <div class="data-table submission-table">
          <div class="data-row data-row--head">
            <span>标题 / 网址</span>
            <span>提交时间</span>
            <span>状态</span>
            <span>操作</span>
          </div>
          <template v-if="submissionLoading && !submissionPreview.length">
            <div
              v-for="index in 5"
              :key="`submission-skeleton-${index}`"
              class="data-row"
              aria-hidden="true"
            >
              <span class="cell-main">
                <ConsoleSkeleton :width="index % 2 ? '58%' : '42%'" height="1.5em" />
                <ConsoleSkeleton :width="index % 3 ? '82%' : '64%'" height="1.1em" />
              </span>
              <ConsoleSkeleton width="112" height="1.2em" />
              <ConsoleSkeleton width="48" height="20" radius="var(--radius-full)" />
              <ConsoleSkeleton width="44" height="20" radius="var(--radius-full)" />
            </div>
          </template>
          <p v-else-if="!submissionPreview.length" class="inline-empty">暂无待审核提交</p>
          <div v-for="item in submissionPreview" :key="item.id" class="data-row">
            <span class="cell-main">
              <span class="cell-title">{{ item.title }}</span>
              <span class="cell-sub">{{ item.link }}</span>
            </span>
            <span class="cell-meta">{{ formatSubmissionTime(item.created_at) }}</span>
            <span>
              <span class="status-pill" :class="`status-pill--${SUBMISSION_STATUS[item.status].tone}`">
                {{ SUBMISSION_STATUS[item.status].label }}
              </span>
            </span>
            <span>
              <button class="cell-btn" type="button" @click="openSubmission(item.id)">查看</button>
            </span>
          </div>
        </div>
      </ConsolePanel>

      <ConsolePanel :icon="TopSpeed24Regular" title="站点监控">
        <template #extra>
          <div class="uptime-extra">
            <span v-if="uptimeNote" class="panel-note">{{ uptimeNote }}</span>
            <a
              v-if="statusPageUrl"
              class="icon-link"
              :href="statusPageUrl"
              target="_blank"
              rel="noopener noreferrer"
              title="前往状态页"
              aria-label="前往状态页"
            >
              <NIcon :component="Open24Regular" :size="14" />
            </a>
          </div>
        </template>

        <div v-if="uptimeError" class="inline-empty inline-empty--action">
          <p>监控数据暂不可用，不影响内容管理</p>
          <AppButton variant="outline" size="sm" @click="loadUptime">重试</AppButton>
        </div>
        <ul v-else-if="uptimeLoading && !uptimeRows.length" class="uptime-list" aria-hidden="true">
          <li v-for="index in UPTIME_LIMIT" :key="`uptime-skeleton-${index}`" class="uptime-row">
            <span class="uptime-name">
              <ConsoleSkeleton width="6" height="6" circle />
              <ConsoleSkeleton :width="index % 2 ? '38%' : '52%'" height="1.5em" />
            </span>
            <span class="uptime-beats">
              <ConsoleSkeleton width="104" height="14" radius="var(--radius-full)" />
            </span>
            <ConsoleSkeleton width="44" height="1.2em" />
          </li>
        </ul>
        <p v-else-if="!uptimeRows.length" class="inline-empty">暂无监控数据</p>
        <ul v-else class="uptime-list">
          <li v-for="row in uptimeRows" :key="row.id" class="uptime-row" :title="row.tip">
            <span class="uptime-name">
              <i class="uptime-dot" :class="`uptime-dot--${row.tone}`"></i>
              <span class="uptime-name-text">{{ row.name }}</span>
            </span>
            <span class="uptime-beats" aria-hidden="true">
              <i
                v-for="(tone, index) in row.beats"
                :key="index"
                class="uptime-beat"
                :class="`uptime-beat--${tone}`"
              ></i>
            </span>
            <span class="uptime-pct" :class="`uptime-pct--${row.pctTone}`">{{ row.pctText }}</span>
          </li>
        </ul>
      </ConsolePanel>
    </div>

    <ConsolePanel
      :icon="DataTrending24Regular"
      title="最近网站数据"
      description="数据来自站点访问统计"
    >
      <template #extra>
        <div class="traffic-extra">
          <span class="panel-note">{{ statsNote }}</span>
          <AppButton
            v-if="!statsLoading && !lastUpdate"
            variant="outline"
            size="sm"
            @click="fetchStats"
          >
            重试
          </AppButton>
          <a
            v-if="analyticsShareUrl"
            class="icon-link"
            :href="analyticsShareUrl"
            target="_blank"
            rel="noopener noreferrer"
            title="打开访问统计"
            aria-label="打开访问统计"
          >
            <NIcon :component="Open24Regular" :size="14" />
          </a>
        </div>
      </template>
      <div class="traffic-grid">
        <div v-for="row in trafficRows" :key="row.label" class="traffic-cell">
          <span class="traffic-label">{{ row.label }}</span>
          <span class="traffic-cell-value">
            <ConsoleSkeleton v-if="trafficLoading" width="4.5em" height="1.3em" />
            <template v-else>
              {{ row.value }}
              <span
                v-if="row.delta"
                class="traffic-delta"
                :class="`traffic-delta--${row.delta.tone}`"
              >
                <NIcon v-if="row.delta.icon" :component="row.delta.icon" :size="12" />
                {{ row.delta.text }}
              </span>
            </template>
          </span>
        </div>
      </div>
    </ConsolePanel>

    <ConsolePanel
      v-if="canReadLogs"
      :icon="Alert24Regular"
      title="错误摘要"
      description="前端错误来自 Umami，接口错误来自系统日志"
    >
      <template #extra>
        <div class="error-extra">
          <span v-if="observabilityNote" class="panel-note">{{ observabilityNote }}</span>
          <AppButton
            v-if="observabilityError"
            variant="outline"
            size="sm"
            @click="loadObservability"
          >
            重试
          </AppButton>
          <a
            v-if="observability?.umami_url"
            class="icon-link"
            :href="observability.umami_url"
            target="_blank"
            rel="noopener noreferrer"
            title="打开 Umami"
            aria-label="打开 Umami"
          >
            <NIcon :component="Open24Regular" :size="14" />
          </a>
        </div>
      </template>

      <div v-if="observabilityLoading && !observability" class="error-metrics" aria-hidden="true">
        <div v-for="index in 4" :key="`error-skeleton-${index}`" class="error-metric">
          <ConsoleSkeleton width="4.5em" height="1.2em" />
          <ConsoleSkeleton :width="index % 2 ? '3em' : '4em'" height="1.4em" />
        </div>
      </div>
      <p v-else-if="!observability" class="inline-empty">错误摘要暂不可用</p>
      <template v-else>
        <div class="error-metrics">
          <div class="error-metric">
            <span class="error-metric-label">前端错误</span>
            <span class="error-metric-value">
              {{ observability.available ? formatCount(observability.error_occurrences) : '—' }}
            </span>
          </div>
          <div class="error-metric">
            <span class="error-metric-label">未解决 issue</span>
            <span class="error-metric-value">
              {{ observability.available ? formatCount(observability.error_issues) : '—' }}
            </span>
          </div>
          <div class="error-metric">
            <span class="error-metric-label">影响会话</span>
            <span class="error-metric-value">
              {{ observability.available ? formatCount(observability.error_visits) : '—' }}
            </span>
          </div>
          <div class="error-metric">
            <span class="error-metric-label">接口 5xx</span>
            <span class="error-metric-value">{{ formatCount(observability.api_5xx) }}</span>
          </div>
        </div>

        <ul v-if="observability.top_issues?.length" class="error-issue-list">
          <li v-for="issue in observability.top_issues" :key="issue.id" class="error-issue">
            <span class="error-issue-title" :title="issue.title">{{ issue.title }}</span>
            <span class="error-issue-meta">
              {{ issue.occurrences }} 次 · {{ issue.visits }} 会话
            </span>
          </li>
        </ul>
        <p v-else-if="observability.available" class="inline-empty">
          窗口内没有未解决的前端错误
        </p>

        <ul v-if="observability.api_5xx_top?.length" class="error-issue-list">
          <li v-for="row in observability.api_5xx_top" :key="row.target" class="error-issue">
            <span class="error-issue-title" :title="row.target">{{ row.target }}</span>
            <span class="error-issue-meta">{{ row.total }} 次</span>
          </li>
        </ul>
        <p v-if="!observability.available" class="inline-empty">
          Umami 暂不可用，接口错误仍照常统计
        </p>
      </template>
    </ConsolePanel>

    <ConsolePanel
      v-if="canReadLogs"
      class="log-panel"
      :class="{ 'log-panel--full': fullscreen }"
      :icon="History24Regular"
      title="管理日志"
      description="登录、内容增删改等管理操作，按时间正序"
      to="/console/system/logs"
    >
      <template #extra>
        <div class="log-toolbar">
          <AppButton
            variant="text"
            size="xs"
            icon-only
            :class="{ 'log-tool--on': logLevel !== 'all' }"
            :label="logLevel === 'all' ? '筛选日志' : `筛选日志：${LEVEL_FILTERS.find((item) => item.value === logLevel)?.label}`"
            :icon="Filter24Regular"
            @click="logFilterOpen = true"
          />
          <AppButton
            variant="text"
            size="xs"
            icon-only
            :class="{ 'log-tool--on': autoScroll }"
            :label="autoScroll ? '暂停自动滚动' : '恢复自动滚动'"
            :icon="ArrowDown24Regular"
            @click="toggleAutoScroll"
          />
          <AppButton
            variant="text"
            size="xs"
            icon-only
            :label="fullscreen ? '退出全屏' : '全屏查看'"
            :icon="fullscreen ? FullScreenMinimize24Regular : FullScreenMaximize24Regular"
            @click="fullscreen = !fullscreen"
          />
        </div>
      </template>

      <div ref="logBox" class="log-box" @scroll="onLogScroll">
        <p v-if="logError" class="log-hint" role="alert">{{ logError }}</p>
        <div
          v-else-if="logLoading && !visibleRows.length"
          class="log-skeleton"
          aria-hidden="true"
        >
          <div v-for="index in 8" :key="`log-skeleton-${index}`" class="log-row log-row--skeleton">
            <ConsoleSkeleton width="56" height="1em" />
            <ConsoleSkeleton width="38" height="1em" />
            <ConsoleSkeleton width="72" height="1em" />
            <ConsoleSkeleton :width="index % 2 ? '84' : '56'" height="1em" />
            <ConsoleSkeleton :width="index % 3 ? '22%' : '15%'" height="1em" />
          </div>
        </div>
        <p v-else-if="!visibleRows.length" class="log-hint">暂无记录</p>
        <div v-for="row in visibleRows" :key="row.id" class="log-row">
          <span class="log-time">{{ formatLogTime(row.created_at) }}</span>
          <span class="log-level" :class="`log-level--${row.level}`">{{ levelLabel(row.level) }}</span>
          <span class="log-actor">{{ row.actor || '—' }}</span>
          <span class="log-ip">{{ row.ip || '—' }}</span>
          <span class="log-action">{{ row.action }}</span>
          <span class="log-detail">{{ row.detail || row.target }}</span>
        </div>
      </div>
    </ConsolePanel>

    <AppModal
      v-model:show="logFilterOpen"
      title="筛选管理日志"
      :max-width="420"
      :auto-focus="false"
      :actions="[{ text: '完成', variant: 'fill', onClick: () => (logFilterOpen = false) }]"
    >
      <div class="tab-group log-filter-options" role="tablist">
        <button
          v-for="option in LEVEL_FILTERS"
          :key="option.value"
          class="tab-btn"
          :class="{ 'tab-btn--on': logLevel === option.value }"
          type="button"
          role="tab"
          :aria-selected="logLevel === option.value"
          @click="logLevel = option.value"
        >
          {{ option.label }}
        </button>
      </div>
    </AppModal>

    <TodoDrawer
      v-model:show="todoOpen"
      :counts="todoCounts"
      :items="todoItems"
      :loading="overviewLoading"
      :error="overviewError"
      :truncated="Boolean(overview && overview.truncated)"
    />
  </div>
</template>

<style scoped>
.console-overview {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* ===== 指标行：待办数量卡 + 四张指标卡同处一行 =====
   一行里的卡片天然等高，待办从整块列表改成数量卡后也不会在下方留出空洞。 */
.metric-row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
  gap: 12px;
}

/* ===== 待办数量卡：与指标卡同一套外观，整卡可点 ===== */
.todo-card {
  position: relative;
  display: flex;
  flex-direction: column;
  padding: 16px 18px;
  border: 1px solid var(--border);
  border-radius: var(--radius-xl);
  background: var(--card);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.4s ease, border-color 0.2s ease;
}

.todo-card:hover {
  border-color: var(--border-strong);
}

.todo-card-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.todo-card-icon {
  flex-shrink: 0;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}

.todo-card-label {
  font-size: 0.82rem;
  font-weight: 500;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}

.todo-card-value {
  margin-top: 10px;
  font-size: 1.6rem;
  font-weight: 700;
  line-height: 1.25;
  color: var(--foreground);
  font-variant-numeric: tabular-nums;
  transition: color 0.4s ease;
}

.todo-card-hint {
  margin-top: 4px;
  overflow: hidden;
  font-size: 0.75rem;
  color: var(--subtle-foreground);
  line-height: 1.45;
  white-space: nowrap;
  text-overflow: ellipsis;
  transition: color 0.4s ease;
}

.todo-card-arrow {
  position: absolute;
  top: 16px;
  right: 16px;
  color: var(--subtle-foreground);
  transition: color 0.2s ease, transform 0.2s ease;
}

.todo-card:hover .todo-card-arrow {
  color: var(--foreground);
  transform: translateX(2px);
}

/* ===== 中区：同行两张卡等高 =====
   与首页卡片同一套做法：grid 默认 stretch，矮的那张被拉齐到行高（内容顶部对齐、下方留白）；
   同时给高度上限，内容再多也不会把整行撑开，超出部分在卡片内部滚动。 */
.panel-columns {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
  align-items: stretch;
  gap: 16px;
}

.panel-columns :deep(.console-panel) {
  height: 100%;
  max-height: var(--console-panel-max-height, 420px);
}

/* ===== 访问统计：整行铺开的五格，不再是一列 label/value ===== */
.traffic-extra {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.traffic-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 10px;
}

.traffic-cell {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px 14px;
  border-radius: var(--radius-lg);
  background: var(--muted);
  transition: background-color 0.4s ease;
}

.traffic-label {
  font-size: 0.75rem;
  color: var(--muted-foreground);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: color 0.4s ease;
}

.traffic-cell-value {
  display: flex;
  align-items: baseline;
  gap: 6px;
  font-size: 1.15rem;
  font-weight: 700;
  line-height: 1.3;
  color: var(--foreground);
  font-variant-numeric: tabular-nums;
  transition: color 0.4s ease;
}

/* 环比胶囊：箭头 + 百分比，底色由语义色按透明度派生（与状态胶囊同一套做法） */
.traffic-delta {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  align-self: center;
  padding: 1px 7px;
  border-radius: var(--radius-full);
  corner-shape: round;
  font-size: 0.75rem;
  font-weight: 600;
  line-height: 1.6;
  white-space: nowrap;
  transition: color 0.4s ease, background-color 0.4s ease;
}

.traffic-delta--up {
  color: var(--destructive);
  background: color-mix(in srgb, var(--destructive) 12%, transparent);
}

.traffic-delta--down {
  color: var(--success);
  background: color-mix(in srgb, var(--success) 12%, transparent);
}

.traffic-delta--flat {
  color: var(--subtle-foreground);
  background: color-mix(in srgb, var(--muted-foreground) 12%, transparent);
}

/* ===== 错误摘要 ===== */
.error-extra {
  display: flex;
  align-items: center;
  gap: 10px;
}

.error-metrics {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 10px;
}

.error-metric {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px 14px;
  border-radius: var(--radius-lg);
  background: var(--muted);
  transition: background-color 0.4s ease;
}

.error-metric-label {
  font-size: 0.75rem;
  color: var(--muted-foreground);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.error-metric-value {
  font-size: 1.15rem;
  font-weight: 700;
  line-height: 1.3;
  color: var(--foreground);
  font-variant-numeric: tabular-nums;
  transition: color 0.4s ease;
}

.error-issue-list {
  display: flex;
  flex-direction: column;
  margin: 12px 0 0;
  padding: 0;
  list-style: none;
}

.error-issue {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  position: relative;
  padding: 8px 0;
  font-size: 0.82rem;
}

.error-issue + .error-issue::before {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 1px;
  background: var(--border);
  transition: background-color 0.4s ease;
}

.error-issue-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--foreground);
}

.error-issue-meta {
  flex: none;
  color: var(--muted-foreground);
  font-variant-numeric: tabular-nums;
}

/* ===== 数据表 ===== */
.data-table {
  display: flex;
  flex-direction: column;
}

.data-row {
  display: grid;
  align-items: center;
  gap: 10px;
  padding: 9px 0;
  position: relative;
  font-size: 0.82rem;
}

.data-row + .data-row::before {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 1px;
  background: var(--border);
  transition: background-color 0.4s ease;
}

.data-row--head {
  padding-top: 0;
  font-size: 0.75rem;
  color: var(--subtle-foreground);
  transition: color 0.4s ease;
}

.data-row--head::before {
  display: none;
}

.submission-table .data-row {
  grid-template-columns: minmax(0, 1fr) auto auto auto;
}

.cell-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.cell-title {
  color: var(--foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: color 0.4s ease;
}

.cell-sub {
  font-size: 0.75rem;
  color: var(--subtle-foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: color 0.4s ease;
}

.cell-meta {
  color: var(--muted-foreground);
  font-size: 0.78rem;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  transition: color 0.4s ease;
}

.inline-empty {
  margin: 0;
  padding: 10px 0;
  color: var(--subtle-foreground);
  font-size: 0.78rem;
  text-align: center;
  transition: color 0.4s ease;
}

.inline-empty--action {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 12px 0;
}

.inline-empty--action p {
  margin: 0;
}

/* 状态胶囊：底色由语义色按透明度派生 */
.status-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: var(--radius-full);
  corner-shape: round;
  font-size: 0.75rem;
  white-space: nowrap;
  border: 1px solid transparent;
  transition: color 0.4s ease, background-color 0.4s ease, border-color 0.4s ease;
}

.status-pill--warning {
  color: var(--warning);
  background: color-mix(in srgb, var(--warning) 14%, transparent);
  border-color: color-mix(in srgb, var(--warning) 28%, transparent);
}

.status-pill--success {
  color: var(--success);
  background: color-mix(in srgb, var(--success) 14%, transparent);
  border-color: color-mix(in srgb, var(--success) 28%, transparent);
}

.status-pill--destructive {
  color: var(--destructive);
  background: color-mix(in srgb, var(--destructive) 14%, transparent);
  border-color: color-mix(in srgb, var(--destructive) 28%, transparent);
}

.cell-btn {
  padding: 3px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-full);
  corner-shape: round;
  background: transparent;
  color: var(--muted-foreground);
  font-size: 0.75rem;
  font-family: inherit;
  white-space: nowrap;
  transition: color 0.4s ease, border-color 0.4s ease;
}

.cell-btn:disabled {
  color: var(--disabled-foreground);
  cursor: not-allowed;
}

/* ===== Uptime：名称 + 心跳条 + 24 小时可用率 ===== */
.uptime-extra {
  display: flex;
  align-items: center;
  gap: 8px;
}

.icon-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  color: var(--muted-foreground);
  transition: color 0.2s ease, border-color 0.2s ease;
}

.icon-link:hover {
  color: var(--foreground);
  border-color: var(--border-strong);
}

.uptime-list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.uptime-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 12px;
  padding: 8px 0;
  position: relative;
  font-size: 0.82rem;
}

.uptime-row + .uptime-row::before {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 1px;
  background: var(--border);
  transition: background-color 0.4s ease;
}

.uptime-name {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.uptime-name-text {
  color: var(--foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: color 0.4s ease;
}

.uptime-dot {
  width: 6px;
  height: 6px;
  flex-shrink: 0;
  border-radius: var(--radius-full);
  corner-shape: round;
  background: currentColor;
  transition: background-color 0.4s ease;
}

.uptime-dot--up {
  color: var(--success);
}

.uptime-dot--down {
  color: var(--destructive);
}

.uptime-dot--pending {
  color: var(--warning);
}

.uptime-dot--maintenance {
  color: var(--muted-foreground);
}

.uptime-dot--unknown {
  color: var(--subtle-foreground);
}

/* 心跳条：正常状态压得很淡，异常才跳出来——一眼扫过去先看到红点 */
.uptime-beats {
  display: inline-flex;
  gap: 2px;
  align-items: flex-end;
  height: 14px;
}

.uptime-beat {
  width: 4px;
  height: 100%;
  border-radius: var(--radius-full);
  corner-shape: round;
  transition: background-color 0.4s ease;
}

/* 正常态用实色：45% 的绿压在白色卡片上对比度只有 1.7:1，30 格连成一片几乎融进背景。
   异常与维护仍靠色相和灰阶区分，不再靠"把正常态压淡"来突出 */
.uptime-beat--up {
  background: var(--success);
}

.uptime-beat--down {
  background: var(--destructive);
}

.uptime-beat--pending {
  background: var(--warning);
}

.uptime-beat--maintenance {
  background: color-mix(in srgb, var(--muted-foreground) 45%, transparent);
}

.uptime-beat--unknown {
  background: var(--border);
}

/* 可用率是右对齐的定宽列：各行的数字位数不同（9.9% / 99.9% / 100%），
   宽度跟着文字走会让每行的网格不同宽，心跳条整列跟着左右错位 */
.uptime-pct {
  width: 3.6em;
  text-align: right;
  font-size: 0.78rem;
  font-variant-numeric: tabular-nums;
  transition: color 0.4s ease;
}

.uptime-pct--ok {
  color: var(--muted-foreground);
}

.uptime-pct--warn {
  color: var(--warning);
}

.uptime-pct--bad {
  color: var(--destructive);
}

.uptime-pct--muted {
  color: var(--subtle-foreground);
}

/* ===== 管理日志 ===== */
/* 全屏：整张卡浮起来，标题与工具栏跟着走，读长流水时不被页面其他内容挤着 */
.log-panel--full {
  position: fixed;
  inset: 16px;
  z-index: 1500;
  margin: 0;
  max-height: none;
  box-shadow: var(--shadow-popover);
}

.log-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-left: auto;
}

.log-tool--on {
  color: var(--foreground);
  background: var(--accent);
}

.log-filter-options {
  margin: 0;
}

.tab-group {
  display: inline-flex;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--muted);
}

.tab-btn {
  height: 28px;
  padding: 0 12px;
  border: none;
  border-radius: calc(var(--radius-lg) - 3px);
  background: transparent;
  color: var(--muted-foreground);
  font-family: inherit;
  font-size: 0.8125rem;
  cursor: pointer;
  transition: color 0.2s ease, background-color 0.2s ease;
}

.tab-btn:hover {
  color: var(--foreground);
}

.tab-btn--on {
  background: var(--card);
  color: var(--foreground);
  box-shadow: var(--shadow-sm);
}

.log-pill {
  padding: 2px 9px;
  border: 1px solid var(--border);
  border-radius: var(--radius-full);
  corner-shape: round;
  background: transparent;
  color: var(--muted-foreground);
  font-family: inherit;
  font-size: 0.75rem;
  line-height: 1.6;
  cursor: pointer;
  transition: color 0.2s ease, border-color 0.2s ease, background-color 0.2s ease;
}

.log-pill--link {
  text-decoration: none;
}

.log-pill--link:hover {
  color: var(--foreground);
  border-color: var(--foreground);
}

.log-pill:hover {
  color: var(--foreground);
}

.log-pill--on {
  color: var(--foreground);
  border-color: var(--border-strong);
  background: var(--accent);
}

.log-box {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 260px;
  padding: 10px 12px;
  border-radius: var(--radius-lg);
  background: var(--muted);
  font-family: 'SF Mono', 'Cascadia Code', 'Consolas', monospace;
  font-size: 0.75rem;
  line-height: 1.7;
  overflow: auto;
  transition: background-color 0.4s ease;
}

.log-panel--full .log-box {
  flex: 1;
  max-height: none;
}

.log-row {
  display: flex;
  gap: 8px;
  min-width: 0;
}

.log-skeleton {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

/* 骨架行与真实日志行同高，避免加载完成后日志区突然长高 */
.log-row--skeleton {
  align-items: center;
  min-height: 1.7em;
}

.log-time,
.log-actor {
  flex-shrink: 0;
  color: var(--subtle-foreground);
  transition: color 0.4s ease;
}

.log-ip {
  flex-shrink: 0;
  min-width: 88px;
  color: var(--subtle-foreground);
  transition: color 0.4s ease;
}

.log-level {
  flex-shrink: 0;
  width: 38px;
  transition: color 0.4s ease;
}

.log-level--info {
  color: var(--muted-foreground);
}

.log-level--warn {
  color: var(--warning);
}

.log-level--error {
  color: var(--destructive);
}

.log-action {
  flex-shrink: 0;
  color: var(--foreground);
  transition: color 0.4s ease;
}

.log-detail {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}

.log-hint {
  margin: 0;
  padding: 2px 0;
  color: var(--subtle-foreground);
  font-family: inherit;
  transition: color 0.4s ease;
}

/* ===== 标记与提示 ===== */
.panel-note {
  font-size: 0.75rem;
  color: var(--subtle-foreground);
  white-space: nowrap;
  transition: color 0.4s ease;
}

@media (max-width: 1100px) {
  .metric-row {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 720px) {
  .console-overview {
    gap: 12px;
  }

  .metric-row {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }

  /* 待办是首页的首要动作：横条置顶，四项指标压成 2×2 */
  .todo-card {
    display: grid;
    grid-column: 1 / -1;
    grid-template-areas:
      'head value arrow'
      'hint value arrow';
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    column-gap: 10px;
    padding: 12px 14px;
  }

  .todo-card-head {
    grid-area: head;
  }

  .todo-card-value {
    display: flex;
    grid-area: value;
    align-self: stretch;
    align-items: center;
    justify-self: end;
    margin-top: 0;
    font-size: 1.6rem;
    line-height: 1;
  }

  .todo-card-hint {
    grid-area: hint;
    overflow: hidden;
    margin-top: 2px;
    font-size: 0.75rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .todo-card-arrow {
    position: static;
    grid-area: arrow;
    align-self: center;
  }

  .panel-columns {
    gap: 12px;
  }

  .console-overview :deep(.console-panel) {
    padding: 12px 14px 14px;
    border-radius: var(--radius-lg);
  }

  .console-overview :deep(.panel-head) {
    gap: 8px;
    margin-bottom: 8px;
  }

  .console-overview :deep(.panel-desc) {
    font-size: 0.75rem;
    line-height: 1.4;
  }

  .traffic-grid {
    gap: 8px;
  }

  .traffic-cell {
    padding: 9px 10px;
  }

  /* 窄屏只保留「标题 + 状态」，时间与操作列让位 */
  .submission-table .data-row {
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .submission-table .data-row > *:nth-child(2),
  .submission-table .data-row > *:nth-child(4) {
    display: none;
  }

  /* 心跳条在窄屏放不下，留名称与可用率 */
  .uptime-beats {
    display: none;
  }

  /* 日志行在窄屏折行：原来一行排不下就横向滚动，等于把动作与详情推到屏幕外，
     而这两列恰是看日志时唯一非看不可的内容 */
  .log-row {
    flex-wrap: wrap;
    row-gap: 0;
  }

  .log-row--skeleton {
    flex-wrap: nowrap;
  }

  /* 窄屏不再为对齐留 88px，IP 按自身长度占位，把宽度让给右侧 */
  .log-ip {
    min-width: 0;
  }

  /* 详情独占一行并允许折行，不再用省略号截断 */
  .log-detail {
    flex: 1 1 100%;
    white-space: normal;
    overflow-wrap: anywhere;
  }
}
</style>
