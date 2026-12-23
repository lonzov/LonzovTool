<script setup>
import { computed, h, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { NavigationFailureType, useRoute, useRouter } from 'vue-router'
import { NDropdown, NIcon, NInput, NPagination, NSelect, NTooltip, useMessage } from 'naive-ui'
import {
  ArrowClockwise24Regular,
  ArrowUndo24Regular,
  ChevronRight20Regular,
  Code24Regular,
  Database24Regular,
  Delete24Regular,
  DocumentText24Regular,
  Eye24Regular,
  Image24Regular,
  MoreHorizontal20Filled,
  PuzzlePiece24Filled,
  Search20Regular,
  Sparkle24Regular,
  TextCaseTitle24Filled,
} from '@vicons/fluent'
import AppButton from '../../components/ui/AppButton.vue'
import AppDrawer from '../../components/ui/AppDrawer.vue'
import AppModal from '../../components/ui/AppModal.vue'
import ConsoleSkeleton from '../../console/components/ConsoleSkeleton.vue'
import { confirmDialog } from '../../composables/useConfirm.js'
import { reduceMotion } from '../../composables/useMotion.js'
import {
  isMarketInstalledPlugin, localUid, pluginList, pluginUid,
} from '../../composables/useRawJsonPlugins.js'
import { openPluginSubmit } from '../../composables/useRawJsonPluginMarket.js'
import { accountFetch } from '../accountAuth.js'

const message = useMessage()
const router = useRouter()
const route = useRoute()

const STATUS_OPTIONS = [
  { label: '全部', value: '' },
  { label: '待审核', value: 'pending' },
  { label: '已上架', value: 'approved' },
  { label: '已拒绝', value: 'rejected' },
  { label: '已撤回', value: 'withdrawn' },
  { label: '已替代', value: 'superseded' },
]

const STATUS_TONE = {
  pending: 'warning',
  approved: 'success',
  rejected: 'destructive',
  withdrawn: 'neutral',
  superseded: 'superseded',
}

/** 上架后被下架的提交在作者侧显示为「已下架」，与从未通过的「审核未通过」区分 */
function isUnpublished(item) {
  return item?.status === 'rejected' && item?.was_published === true
}

function statusLabel(item) {
  if (!item) return ''
  return isUnpublished(item) ? '已下架' : (item.status_label || '')
}

const CATEGORY_VISUALS = {
  '图像与媒体': { icon: Image24Regular, tone: 'image' },
  '文本生成': { icon: TextCaseTitle24Filled, tone: 'text' },
  '开发辅助': { icon: Code24Regular, tone: 'dev' },
  '信息查询': { icon: Database24Regular, tone: 'info' },
  '示例': { icon: Sparkle24Regular, tone: 'sample' },
}

function categoryVisual(category) {
  return CATEGORY_VISUALS[category] || { icon: PuzzlePiece24Filled, tone: 'default' }
}

function categoryIcon(category) {
  return categoryVisual(category).icon
}

function categoryTileClass(category) {
  return `plugin-icon-tile--${categoryVisual(category).tone}`
}

function menuIcon(component, color) {
  return () => h(NIcon, {
    component,
    size: 16,
    color,
  })
}

function emptySummary() {
  return {
    total: 0,
    counts: {
      pending: 0,
      approved: 0,
      rejected: 0,
      superseded: 0,
      withdrawn: 0,
    },
    earliest_pending_seconds: 0,
    total_downloads: 0,
    average_review_seconds: 0,
    approval_rate_30d: 0,
    reviewed_30d: 0,
  }
}

const items = ref([])
const loading = ref(false)
const error = ref('')
const focusError = ref('')
const status = ref('')
const query = ref('')
const category = ref('')
const categories = ref([])
const page = ref(1)
const pageSize = ref(12)
const total = ref(0)
const summary = ref(emptySummary())
const loadedAt = ref(0)
const detailOpen = ref(false)
const detailItem = ref(null)
const showResubmitGuide = ref(false)
const resubmitTarget = ref(null)
let requestSeq = 0
let searchTimer = null
let focusHandled = ''
let focusSeq = 0

const counts = computed(() => summary.value.counts || {})
const pendingCount = computed(() => Number(counts.value.pending) || 0)
const approvedCount = computed(() => Number(counts.value.approved) || 0)
const rejectedCount = computed(() => Number(counts.value.rejected) || 0)

const statusOptions = computed(() => STATUS_OPTIONS.map(option => ({
  ...option,
  count: option.value ? (Number(counts.value[option.value]) || 0) : (Number(summary.value.total) || 0),
})))

const categoryOptions = computed(() => [
  { label: '全部分类', value: '' },
  ...categories.value.map(value => ({ label: value, value })),
])

const pendingSub = computed(() => {
  if (!pendingCount.value) return '暂无排队提交'
  const seconds = Number(summary.value.earliest_pending_seconds) || 0
  return seconds ? `最早已等待 ${formatWait(seconds)}` : '刚刚提交'
})

const approvedSub = computed(() => `累计下载 ${formatCount(summary.value.total_downloads)} 次`)

const rejectedSub = computed(() => (
  rejectedCount.value ? `${rejectedCount.value} 项待修改后重提` : '暂无被拒记录'
))

const reviewValue = computed(() => formatReviewDuration(summary.value.average_review_seconds))

const approvalSub = computed(() => (
  summary.value.reviewed_30d
    ? `近 30 天通过率 ${summary.value.approval_rate_30d}%`
    : '暂无审核记录'
))

const footerText = computed(() => {
  if (!total.value) return '暂无提交'
  const start = (page.value - 1) * pageSize.value + 1
  const end = Math.min(page.value * pageSize.value, total.value)
  return `显示 ${start}–${end} / 共 ${total.value} 条提交`
})

const updatedText = computed(() => formatUpdated(loadedAt.value))

const detailChanges = computed(() => {
  const changes = detailItem.value?.review_changes
  return Array.isArray(changes) ? changes.filter(change => change && change.label) : []
})

/** 单条接口按约定可能返回清单；兼容对象与 JSON 字符串两种形态 */
const detailManifest = computed(() => {
  const manifest = detailItem.value?.manifest
  if (!manifest) return null
  if (typeof manifest === 'string') {
    try {
      const parsed = JSON.parse(manifest)
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
    } catch {
      return null
    }
  }
  return typeof manifest === 'object' ? manifest : null
})

const detailCallout = computed(() => {
  const item = detailItem.value
  if (!item) return null
  if (item.status === 'rejected') {
    const unpublished = isUnpublished(item)
    return {
      type: 'caution',
      title: unpublished ? '已下架' : '审核未通过',
      text: item.review_note || (unpublished ? '该版本已从市场下架，修改后可重新提交审核。' : '请修改后重新提交。'),
    }
  }
  if (item.status === 'approved') {
    return {
      type: 'tip',
      title: '已上架插件市场',
      text: `累计下载 ${formatCount(item.downloads)} 次`,
    }
  }
  if (item.status === 'withdrawn') {
    return {
      type: 'note',
      title: '已撤回',
      text: '该版本已由你撤回，不再出现在市场中。',
    }
  }
  if (item.status === 'superseded') {
    return {
      type: 'note',
      title: '已被新版本替代',
      text: '该版本已下架，历史下载数据保留。',
    }
  }
  return {
    type: 'warning',
    title: '等待审核',
    text: '提交已进入审核队列，预计 1–2 天完成。',
  }
})

async function load({ resetPage = false, clear = false } = {}) {
  if (resetPage) page.value = 1
  const seq = ++requestSeq
  loading.value = true
  error.value = ''
  if (clear) {
    items.value = []
    total.value = 0
  }
  try {
    const params = new URLSearchParams({
      page: String(page.value),
      page_size: String(pageSize.value),
    })
    if (status.value) params.set('status', status.value)
    if (query.value.trim()) params.set('q', query.value.trim())
    if (category.value) params.set('category', category.value)
    const payload = await accountFetch(`/api/v1/account/plugin-submissions?${params.toString()}`)
    if (seq !== requestSeq) return
    items.value = Array.isArray(payload?.items) ? payload.items : []
    total.value = Number(payload?.total) || items.value.length
    summary.value = {
      ...emptySummary(),
      ...payload?.summary,
      counts: {
        ...emptySummary().counts,
        ...payload?.summary?.counts,
      },
    }
    categories.value = Array.isArray(payload?.categories) ? payload.categories : []
    loadedAt.value = Date.now()
    nextTick(syncTabBar)
  } catch (thrown) {
    if (seq !== requestSeq) return
    error.value = thrown?.message || '加载提交记录失败'
  } finally {
    if (seq === requestSeq) loading.value = false
  }
}

function changeStatus(value) {
  status.value = value
  load({ resetPage: true, clear: true })
}

function changePage(value) {
  page.value = value
  load({ clear: true })
}

// ===== 状态分类栏：单行横向滚动 =====
const tabScroller = ref(null)
const tabScroll = ref({ left: false, right: false })
let tabResizeObserver = null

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
  const count = statusOptions.value.length
  let next = -1
  if (event.key === 'ArrowRight') next = (index + 1) % count
  else if (event.key === 'ArrowLeft') next = (index - 1 + count) % count
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = count - 1
  if (next < 0) return
  event.preventDefault()
  if (next === index) return
  changeStatus(statusOptions.value[next].value)
  focusTabAt(next)
}

watch(status, () => nextTick(syncTabBar))

function onSearchInput() {
  clearTimeout(searchTimer)
  requestSeq += 1
  page.value = 1
  items.value = []
  total.value = 0
  error.value = ''
  loading.value = true
  searchTimer = setTimeout(() => {
    searchTimer = null
    load()
  }, 300)
}

function onCategoryChange() {
  load({ resetPage: true, clear: true })
}

function clearFilters() {
  status.value = ''
  query.value = ''
  category.value = ''
  load({ resetPage: true, clear: true })
}

async function withdraw(item) {
  const confirmed = await confirmDialog({
    title: '撤回提交',
    message: `撤回「${item.name}」v${item.version}？${item.status === 'approved' ? '撤回后市场会立即下架该版本。' : ''}`,
    confirmText: '撤回',
    danger: true,
  })
  if (!confirmed) return
  try {
    await accountFetch(`/api/v1/account/plugin-submissions/${item.id}/withdraw`, { method: 'POST' })
    message.success('已撤回')
    if (detailItem.value?.id === item.id) {
      detailOpen.value = false
      detailItem.value = null
    }
    if (items.value.length === 1 && page.value > 1) page.value -= 1
    await load({ clear: true })
  } catch (thrown) {
    message.error(thrown?.message || '撤回失败，请稍后重试')
  }
}

async function remove(item) {
  const confirmed = await confirmDialog({
    title: '删除提交记录',
    message: `删除「${item.name}」v${item.version} 的提交记录？此操作不可恢复。`,
    confirmText: '删除',
    danger: true,
  })
  if (!confirmed) return
  try {
    await accountFetch(`/api/v1/account/plugin-submissions/${item.id}`, { method: 'DELETE' })
    message.success('已删除')
    if (detailItem.value?.id === item.id) {
      detailOpen.value = false
      detailItem.value = null
    }
    if (items.value.length === 1 && page.value > 1) page.value -= 1
    await load({ clear: true })
  } catch (thrown) {
    message.error(thrown?.message || '删除失败，请稍后重试')
  }
}

function installedPluginFor(item) {
  // 作者本地副本 uid 固定为 local:<插件id>；修改后重新提审必须落到本地副本，
  // 市场安装的是别人审核上架的内容，再提交会被拦截
  const local = pluginList.value.find(plugin => pluginUid(plugin) === localUid(item.plugin_id))
  if (local) return local
  return pluginList.value.find(plugin => pluginUid(plugin) === item.plugin_key) || null
}

async function resubmit(item) {
  const installed = installedPluginFor(item)
  if (detailOpen.value) {
    detailOpen.value = false
    detailItem.value = null
  }
  if (installed && !isMarketInstalledPlugin(installed)) {
    try {
      // 先让编辑器挂载再打开提交弹窗，弹窗挂载时才能读到预填目标
      const failure = await router.push('/c/raw-json')
      if (failure) return
      await nextTick()
      await openPluginSubmit(installed)
    } catch (thrown) {
      message.error(thrown?.message || '无法打开提交窗口，请稍后重试')
    }
    return
  }
  resubmitTarget.value = item
  showResubmitGuide.value = true
}

function openEditorForResubmit() {
  showResubmitGuide.value = false
  router.push('/c/raw-json')
}

const resubmitGuideActions = [
  {
    text: '打开编辑器',
    variant: 'outline',
    onClick: openEditorForResubmit,
  },
  {
    text: '知道了',
    variant: 'fill',
    onClick: () => {
      showResubmitGuide.value = false
    },
  },
]

/**
 * 列表接口不带清单与内容哈希，单条接口才可能返回；详情先用列表数据打开，
 * 后台补一次单条数据，补齐源码哈希与安装包清单（缺失时保持列表数据不变）。
 */
async function enrichDetail(item) {
  if (!item?.id) return
  try {
    const full = await accountFetch(`/api/v1/account/plugin-submissions/${item.id}`)
    if (!full || typeof full !== 'object') return
    if (detailItem.value?.id !== item.id) return
    detailItem.value = { ...item, ...full }
  } catch {
    // 单条接口失败不影响列表数据的展示
  }
}

function openDetail(item, { enrich = true } = {}) {
  detailItem.value = item
  detailOpen.value = true
  if (enrich) enrichDetail(item)
}

function shortSha(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  return text ? text.slice(0, 12) : ''
}

/**
 * 站内信深链：按提交 id 直接打开详情，不依赖列表分页。
 * 打开后保留 query：页面视图按 fullPath 重建，主动清 query 会把刚打开的抽屉一起重建掉。
 */
async function openFocusedSubmission() {
  const rawFocus = Array.isArray(route.query.focus) ? route.query.focus[0] : route.query.focus
  const focus = Number(rawFocus)
  if (!Number.isInteger(focus) || focus <= 0) {
    focusSeq += 1
    focusError.value = ''
    return
  }
  const key = route.fullPath
  if (focusHandled === key) return
  const seq = ++focusSeq
  focusError.value = ''
  try {
    const item = await accountFetch(`/api/v1/account/plugin-submissions/${focus}`)
    if (seq !== focusSeq) return
    focusHandled = key
    if (item?.status && status.value !== item.status) {
      status.value = item.status
      await load({ resetPage: true, clear: true })
      if (seq !== focusSeq) return
    }
    openDetail(item, { enrich: false })
  } catch (thrown) {
    if (seq !== focusSeq) return
    // 失败不置 focusHandled：保留可重试入口，避免同一次失败把深链永久吞掉
    focusError.value = thrown?.message || '读取该条提交失败，请稍后重试'
  }
}

function onRowKeydown(event, item) {
  if (event.target !== event.currentTarget) return
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    openDetail(item)
  }
}

function rowMenuOptions(item) {
  const options = [{ label: '查看详情', key: 'view', icon: menuIcon(Eye24Regular) }]
  if (item.status === 'rejected' || item.status === 'withdrawn') {
    options.push({ label: '修改后重新提审', key: 'resubmit', icon: menuIcon(ArrowClockwise24Regular) })
  }
  if (item.can_withdraw) {
    const danger = item.status === 'approved'
    options.push({
      label: danger ? '撤回并下架' : '撤回',
      key: 'withdraw',
      icon: menuIcon(ArrowUndo24Regular, danger ? 'var(--destructive)' : undefined),
      props: danger ? { style: 'color: var(--destructive)' } : undefined,
    })
  }
  if (item.can_delete) {
    options.push({
      label: '删除记录',
      key: 'delete',
      icon: menuIcon(Delete24Regular, 'var(--destructive)'),
      props: { style: 'color: var(--destructive)' },
    })
  }
  return options
}

function onRowMenuSelect(item, key) {
  if (key === 'view') openDetail(item)
  else if (key === 'resubmit') resubmit(item)
  else if (key === 'withdraw') withdraw(item)
  else if (key === 'delete') remove(item)
}

function formatWait(seconds) {
  const value = Math.max(0, Math.floor(Number(seconds) || 0))
  const days = Math.floor(value / 86400)
  if (days >= 1) return `${days} 天`
  const hours = Math.floor(value / 3600)
  if (hours >= 1) return `${hours} 小时`
  return `${Math.max(1, Math.floor(value / 60))} 分钟`
}

function formatCount(value) {
  return (Number(value) || 0).toLocaleString('zh-CN')
}

function formatReviewDuration(seconds) {
  const value = Number(seconds) || 0
  if (!value) return '—'
  const hours = value / 3600
  return hours < 1 ? '<1 小时' : `${Math.round(hours)} 小时`
}

function formatShortTime(value) {
  const number = Number(value)
  if (!number) return '—'
  const date = new Date(number * 1000)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  const hour = String(date.getHours()).padStart(2, '0')
  const minute = String(date.getMinutes()).padStart(2, '0')
  return `${month}-${day} ${hour}:${minute}`
}

function formatFullTime(value) {
  const number = Number(value)
  if (!number) return '—'
  return new Date(number * 1000).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

function formatUpdated(value) {
  if (!value) return '—'
  const date = new Date(value)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  const hour = String(date.getHours()).padStart(2, '0')
  const minute = String(date.getMinutes()).padStart(2, '0')
  return `${month}-${day} ${hour}:${minute}`
}

function formatBytes(value) {
  const bytes = Number(value) || 0
  if (!bytes) return '—'
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function downloadsText(item) {
  return Number(item.downloads) ? formatCount(item.downloads) : '—'
}

function tagsText(item) {
  return Array.isArray(item.tags) && item.tags.length ? item.tags.join(' · ') : '—'
}

onMounted(async () => {
  window.addEventListener('resize', updateTabScroll)
  if (typeof ResizeObserver !== 'undefined' && tabScroller.value) {
    tabResizeObserver = new ResizeObserver(updateTabScroll)
    tabResizeObserver.observe(tabScroller.value)
  }
  await load()
  await openFocusedSubmission()
})
watch(() => route.fullPath, () => {
  openFocusedSubmission()
})
// 点同一条通知时路径不变，路由会以 duplicated 结束且不触发 fullPath 变化；这里让深链可再次打开
const removeAfterEach = router.afterEach((to, _from, failure) => {
  if (failure?.type !== NavigationFailureType.duplicated) return
  if (to.name !== 'account-submissions' || !to.query.focus) return
  focusHandled = ''
  openFocusedSubmission()
})
onBeforeUnmount(() => {
  clearTimeout(searchTimer)
  focusSeq += 1
  removeAfterEach()
  window.removeEventListener('resize', updateTabScroll)
  tabResizeObserver?.disconnect()
  tabResizeObserver = null
})
</script>

<template>
  <div class="account-submissions">
    <section class="submission-stats" aria-label="提交概览">
      <article class="stat-card">
        <div class="stat-label">
          <span class="stat-dot stat-dot--warning" aria-hidden="true" />
          <span>待审核</span>
        </div>
        <strong class="stat-value">{{ pendingCount }}</strong>
        <p class="stat-note">{{ pendingSub }}</p>
      </article>

      <article class="stat-card">
        <div class="stat-label">
          <span class="stat-dot stat-dot--success" aria-hidden="true" />
          <span>已上架</span>
        </div>
        <strong class="stat-value">{{ approvedCount }}</strong>
        <p class="stat-note">{{ approvedSub }}</p>
      </article>

      <article class="stat-card">
        <div class="stat-label">
          <span class="stat-dot stat-dot--destructive" aria-hidden="true" />
          <span>已拒绝</span>
        </div>
        <strong class="stat-value">{{ rejectedCount }}</strong>
        <p class="stat-note">{{ rejectedSub }}</p>
      </article>

      <article class="stat-card">
        <div class="stat-label">
          <span class="stat-dot stat-dot--neutral" aria-hidden="true" />
          <span>平均审核时长</span>
        </div>
        <strong class="stat-value">{{ reviewValue }}</strong>
        <p class="stat-note">{{ approvalSub }}</p>
      </article>
    </section>

    <section class="submissions-panel">
      <div class="panel-toolbar">
        <div class="tab-group">
          <div
            ref="tabScroller"
            class="tab-scroller"
            role="tablist"
            aria-label="按状态筛选"
            @scroll.passive="updateTabScroll"
          >
            <button
              v-for="(option, index) in statusOptions"
              :key="option.value || 'all'"
              type="button"
              role="tab"
              class="tab-btn"
              :class="{ 'tab-btn--on': status === option.value }"
              :aria-selected="status === option.value"
              :tabindex="status === option.value ? 0 : -1"
              @click="changeStatus(option.value)"
              @keydown="onTabKeydown($event, index)"
            >
              <span>{{ option.label }}</span>
              <span class="tab-count">{{ option.count }}</span>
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

        <div class="toolbar-tools">
          <NInput
            v-model:value="query"
            class="submission-search"
            size="small"
            clearable
            placeholder="搜索名称、标识或简介"
            @update:value="onSearchInput"
          >
            <template #prefix>
              <NIcon :component="Search20Regular" :size="15" />
            </template>
          </NInput>
          <NSelect
            v-model:value="category"
            class="submission-category"
            size="small"
            :options="categoryOptions"
            @update:value="onCategoryChange"
          />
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

      <p v-if="error" class="submissions-error" role="alert">{{ error }}</p>
      <div v-if="focusError" class="submissions-error submissions-error--action" role="alert">
        <span>{{ focusError }}</span>
        <AppButton variant="outline" size="sm" @click="openFocusedSubmission()">重试</AppButton>
      </div>

      <div v-if="loading && !items.length" class="table-skeleton" aria-hidden="true">
        <div v-for="n in 5" :key="n" class="skeleton-row">
          <ConsoleSkeleton circle :width="36" :height="36" />
          <div class="skeleton-copy">
            <ConsoleSkeleton :width="n % 2 ? '34%' : '46%'" height="1.5em" />
            <ConsoleSkeleton :width="n % 2 ? '24%' : '32%'" height="1.1em" />
          </div>
          <ConsoleSkeleton :width="72" height="22" :radius="'var(--radius-full)'" />
          <ConsoleSkeleton :width="64" height="1.2em" />
        </div>
      </div>

      <div v-else-if="!items.length && !error" class="empty-state">
        <span class="empty-icon">
          <NIcon :component="DocumentText24Regular" :size="22" />
        </span>
        <h3>没有符合条件的提交</h3>
        <p>试试调整状态筛选、分类或搜索关键词。</p>
        <div class="empty-actions">
          <AppButton
            v-if="status || query || category"
            variant="outline"
            size="sm"
            @click="clearFilters"
          >
            清除全部筛选
          </AppButton>
          <AppButton variant="outline" size="sm" to="/c/raw-json">
            去编辑器
          </AppButton>
        </div>
      </div>

      <div v-else-if="items.length" class="table-shell">
        <table class="submissions-table">
          <thead>
            <tr>
              <th class="cell-plugin">插件</th>
              <th class="cell-status">状态</th>
              <th class="cell-category">分类</th>
              <th class="cell-downloads">下载</th>
              <th class="cell-time">提交时间</th>
              <th class="cell-time">审核时间</th>
              <th class="cell-actions"><span class="sr-only">操作</span></th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="item in items"
              :key="item.id"
              class="submission-row"
              tabindex="0"
              @click="openDetail(item)"
              @keydown="onRowKeydown($event, item)"
            >
              <td class="cell-plugin">
                <div class="plugin-cell">
                  <span class="plugin-icon-tile" :class="categoryTileClass(item.category)">
                    <img v-if="item.icon" :src="item.icon" :alt="item.name" />
                    <NIcon v-else :component="categoryIcon(item.category)" :size="18" />
                  </span>
                  <span class="plugin-copy">
                    <span class="plugin-title-line">
                      <span class="plugin-name">{{ item.name }}</span>
                      <span v-if="item.review_changes?.length" class="review-edit-tag">审核修改</span>
                      <span class="status-pill mobile-status" :class="`status-pill--${STATUS_TONE[item.status] || 'neutral'}`">
                        {{ statusLabel(item) }}
                      </span>
                    </span>
                    <span class="plugin-meta-line">
                      <span class="plugin-version">v{{ item.version }}</span>
                      <span class="plugin-dot" aria-hidden="true">·</span>
                      <span class="plugin-key">{{ item.plugin_key }}</span>
                      <span class="plugin-date">{{ formatShortTime(item.created_at) }}</span>
                    </span>
                  </span>
                  <NIcon class="plugin-chevron" :component="ChevronRight20Regular" :size="16" />
                </div>
              </td>
              <td class="cell-status">
                <NTooltip v-if="item.review_note" placement="top">
                  <template #trigger>
                    <span class="status-pill" :class="`status-pill--${STATUS_TONE[item.status] || 'neutral'}`">
                      {{ statusLabel(item) }}
                    </span>
                  </template>
                  {{ item.review_note }}
                </NTooltip>
                <span v-else class="status-pill" :class="`status-pill--${STATUS_TONE[item.status] || 'neutral'}`">
                  {{ statusLabel(item) }}
                </span>
              </td>
              <td class="cell-category">{{ item.category || '—' }}</td>
              <td class="cell-downloads">{{ downloadsText(item) }}</td>
              <td class="cell-time">{{ formatShortTime(item.created_at) }}</td>
              <td class="cell-time">{{ formatShortTime(item.reviewed_at) }}</td>
              <td class="cell-actions" @click.stop>
                <NDropdown
                  trigger="click"
                  placement="bottom-end"
                  :options="rowMenuOptions(item)"
                  @select="key => onRowMenuSelect(item, key)"
                >
                  <AppButton
                    variant="text"
                    size="xs"
                    icon-only
                    label="更多操作"
                    :icon="MoreHorizontal20Filled"
                  />
                </NDropdown>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <footer class="panel-footer">
        <div class="footer-meta">
          <span>{{ footerText }}</span>
          <span class="footer-updated">更新于 {{ updatedText }}</span>
        </div>
        <NPagination
          v-if="total > pageSize"
          class="footer-pagination"
          :page="page"
          :page-size="pageSize"
          :item-count="total"
          :page-slot="5"
          size="small"
          @update:page="changePage"
        />
      </footer>
    </section>

    <AppDrawer
      v-model:show="detailOpen"
      title="提交详情"
      :width="480"
      :auto-focus="false"
      :body-content-style="{ padding: '0' }"
    >
      <div v-if="detailItem" class="detail-body">
        <header class="detail-hero">
          <span class="plugin-icon-tile detail-icon" :class="categoryTileClass(detailItem.category)">
            <img v-if="detailItem.icon" :src="detailItem.icon" :alt="detailItem.name" />
            <NIcon v-else :component="categoryIcon(detailItem.category)" :size="22" />
          </span>
          <div class="detail-heading">
            <h2 class="detail-name">{{ detailItem.name }}</h2>
            <p class="detail-ident">
              <span class="detail-key">{{ detailItem.plugin_key }}</span>
              <span class="detail-ident-dot" aria-hidden="true">·</span>
              <span class="detail-version">v{{ detailItem.version }}</span>
            </p>
          </div>
        </header>

        <div
          v-if="detailCallout"
          class="detail-callout md-callout"
          :class="`md-callout--${detailCallout.type}`"
        >
          <p class="md-callout-title">
            <span class="md-callout-dot" aria-hidden="true" />
            <span class="md-callout-label">{{ detailCallout.title }}</span>
          </p>
          <div class="md-callout-body">
            <p>{{ detailCallout.text }}</p>
          </div>
        </div>

        <section v-if="detailChanges.length" class="detail-section">
          <h3 class="detail-section-title">审核时调整的内容</h3>
          <p v-if="detailItem.status === 'approved'" class="detail-section-note">
            市场版本以审核后内容为准，与你提交时的内容可能存在差异。
          </p>
          <ul class="review-change-list">
            <li v-for="change in detailChanges" :key="change.key" class="review-change-item">
              <span class="review-change-label">{{ change.label }}</span>
              <span v-if="change.before && change.after" class="review-change-values">
                <span class="review-change-old">{{ change.before }}</span>
                <span class="review-change-arrow" aria-hidden="true">→</span>
                <span class="review-change-new">{{ change.after }}</span>
              </span>
              <span v-else-if="change.after" class="review-change-values review-change-new">
                {{ change.after }}
              </span>
              <span v-else class="review-change-values">已修改</span>
            </li>
          </ul>
        </section>

        <section v-if="detailItem.summary" class="detail-section">
          <h3 class="detail-section-title">简介</h3>
          <p class="detail-prose">{{ detailItem.summary }}</p>
        </section>

        <section v-if="detailItem.description" class="detail-section">
          <h3 class="detail-section-title">详细说明</h3>
          <p class="detail-prose">{{ detailItem.description }}</p>
        </section>

        <section v-if="detailItem.changelog" class="detail-section">
          <h3 class="detail-section-title">更新说明</h3>
          <p class="detail-prose">{{ detailItem.changelog }}</p>
        </section>

        <section class="detail-section">
          <h3 class="detail-section-title">基本信息</h3>
          <dl class="detail-meta">
            <div class="detail-meta-item">
              <dt>分类</dt>
              <dd>{{ detailItem.category || '—' }}</dd>
            </div>
            <div class="detail-meta-item">
              <dt>标签</dt>
              <dd>{{ tagsText(detailItem) }}</dd>
            </div>
            <div class="detail-meta-item">
              <dt>下载</dt>
              <dd class="detail-num">{{ downloadsText(detailItem) }}</dd>
            </div>
            <div class="detail-meta-item">
              <dt>提交时间</dt>
              <dd class="detail-num">{{ formatFullTime(detailItem.created_at) }}</dd>
            </div>
            <div class="detail-meta-item">
              <dt>审核时间</dt>
              <dd class="detail-num">{{ formatFullTime(detailItem.reviewed_at) }}</dd>
            </div>
          </dl>
        </section>

        <section class="detail-section">
          <h3 class="detail-section-title">版本信息</h3>
          <dl class="detail-meta">
            <div class="detail-meta-item">
              <dt>文件大小</dt>
              <dd class="detail-num">{{ formatBytes(detailItem.source_bytes) }}</dd>
            </div>
            <div v-if="shortSha(detailItem.source_sha256)" class="detail-meta-item">
              <dt>源码哈希</dt>
              <dd class="detail-hash" :title="detailItem.source_sha256">{{ shortSha(detailItem.source_sha256) }}</dd>
            </div>
            <div v-if="detailManifest?.name" class="detail-meta-item">
              <dt>清单名称</dt>
              <dd>{{ detailManifest.name }}</dd>
            </div>
            <div v-if="detailManifest?.version" class="detail-meta-item">
              <dt>清单版本</dt>
              <dd>v{{ detailManifest.version }}</dd>
            </div>
          </dl>
        </section>
      </div>

      <template #footer>
        <div v-if="detailItem" class="detail-footer">
          <AppButton
            v-if="detailItem.status === 'rejected' || detailItem.status === 'withdrawn'"
            variant="solid"
            size="sm"
            :icon="ArrowClockwise24Regular"
            @click="resubmit(detailItem)"
          >
            修改后重新提审
          </AppButton>
          <AppButton
            v-if="detailItem.can_withdraw"
            variant="outline"
            size="sm"
            :icon="ArrowUndo24Regular"
            @click="withdraw(detailItem)"
          >
            撤回
          </AppButton>
          <AppButton
            v-if="detailItem.can_delete"
            variant="outline"
            size="sm"
            :icon="Delete24Regular"
            @click="remove(detailItem)"
          >
            删除记录
          </AppButton>
        </div>
      </template>
    </AppDrawer>

    <AppModal
      v-model:show="showResubmitGuide"
      title="修改后重新提审"
      :max-width="460"
      :auto-focus="false"
      :actions="resubmitGuideActions"
    >
      <p class="guide-lead">修改安装包并重新提交后，会生成一条新的待审核记录。</p>
      <div v-if="resubmitTarget?.review_note" class="resubmit-reason">
        <span>上次拒绝原因</span>
        <p>{{ resubmitTarget.review_note }}</p>
      </div>
      <ol class="guide-steps">
        <li>打开 T 显编辑器，导入或覆盖安装修改后的插件。</li>
        <li>在已安装插件卡片的更多菜单里选择「提交到市场」。</li>
        <li>确认提交信息后重新提交审核。</li>
      </ol>
    </AppModal>
  </div>
</template>

<style scoped>
.account-submissions {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.submission-stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}

.stat-card {
  min-width: 0;
  padding: 14px 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-xl);
  background: var(--card);
  transition: background-color 0.4s ease, border-color 0.4s ease;
}

.stat-label {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--muted-foreground);
  font-size: 0.8rem;
}

.stat-dot {
  width: 7px;
  height: 7px;
  flex-shrink: 0;
  border-radius: var(--radius-full);
  corner-shape: round;
}

.stat-dot--warning { background: var(--warning); }
.stat-dot--success { background: var(--success); }
.stat-dot--destructive { background: var(--destructive); }
.stat-dot--neutral { background: var(--subtle-foreground); }

.stat-value {
  display: block;
  margin-top: 10px;
  color: var(--foreground);
  font-size: 26px;
  font-weight: 700;
  line-height: 1.1;
}

.stat-note {
  margin: 5px 0 0;
  color: var(--subtle-foreground);
  font-size: 0.75rem;
  line-height: 1.45;
}

.submissions-panel {
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: var(--radius-xl);
  background: var(--card);
}

.panel-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--border);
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

.tab-scroller::-webkit-scrollbar { display: none; }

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

.tab-fade--visible { opacity: 1; }

.tab-fade--left {
  left: 0;
  background: linear-gradient(to right, var(--muted) 28%, transparent);
}

.tab-fade--right {
  right: 0;
  background: linear-gradient(to left, var(--muted) 28%, transparent);
}

html[data-motion='reduced'] .tab-fade { transition: none; }

.tab-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  border: none;
  border-radius: calc(var(--radius-lg) - 3px);
  background: transparent;
  color: var(--muted-foreground);
  font-family: inherit;
  font-size: 0.8125rem;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  transition: color 0.2s ease, background-color 0.2s ease;
}

.tab-btn:hover { color: var(--foreground); }

.tab-btn:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 1px;
}

.tab-btn--on {
  background: var(--card);
  color: var(--foreground);
  box-shadow: var(--shadow-sm);
}

.tab-count {
  color: var(--subtle-foreground);
  font-size: 0.7rem;
  font-variant-numeric: tabular-nums;
}

.tab-btn--on .tab-count { color: var(--muted-foreground); }

.toolbar-tools {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.submission-search { width: 220px; }
.submission-category { width: 132px; }

.submissions-error {
  margin: 0;
  padding: 10px 14px;
  border-bottom: 1px solid var(--border);
  color: var(--destructive);
  font-size: 0.8rem;
}

.submissions-error--action {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.table-shell { overflow-x: auto; }

.submissions-table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
}

.submissions-table th {
  padding: 10px 14px;
  border-bottom: 1px solid var(--border);
  color: var(--subtle-foreground);
  font-size: 0.72rem;
  font-weight: 500;
  text-align: left;
}

.submissions-table td {
  padding: 11px 14px;
  border-bottom: 1px solid var(--border);
  color: var(--muted-foreground);
  font-size: 0.8rem;
  vertical-align: middle;
}

.submissions-table tbody tr:last-child td { border-bottom: 0; }

.submission-row {
  cursor: pointer;
  transition: background-color 0.2s ease;
}

.submission-row:hover { background: var(--muted); }
.submission-row:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: -2px;
}

.cell-plugin { width: 36%; }

.plugin-cell {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.cell-status { width: 90px; }
.cell-category { width: 12%; }
.cell-downloads { width: 74px; font-variant-numeric: tabular-nums; }
.cell-time { width: 116px; font-variant-numeric: tabular-nums; }
.cell-actions { width: 46px; text-align: right; }

.plugin-icon-tile {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  overflow: hidden;
  border-radius: var(--radius-sm);
  background: var(--muted);
  color: var(--subtle-foreground);
}

.plugin-icon-tile img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.plugin-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.plugin-title-line {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.plugin-name {
  overflow: hidden;
  min-width: 0;
  color: var(--foreground);
  font-size: 0.82rem;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.review-edit-tag {
  flex: none;
  padding: 1px 6px;
  border: 1px solid var(--border);
  border-radius: var(--radius-full);
  background: var(--muted);
  color: var(--muted-foreground);
  font-size: 0.65rem;
  font-weight: 500;
  line-height: 1.4;
  transition: background-color 0.4s ease, border-color 0.4s ease, color 0.4s ease;
}

.plugin-meta-line {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  color: var(--subtle-foreground);
  font-family: 'SF Mono', 'Cascadia Code', 'Consolas', monospace;
  font-size: 0.7rem;
}

.plugin-version {
  flex-shrink: 0;
  white-space: nowrap;
}

.plugin-dot {
  flex-shrink: 0;
}

.plugin-key {
  overflow: hidden;
  min-width: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.plugin-date {
  display: none;
  flex-shrink: 0;
  white-space: nowrap;
}

.plugin-chevron {
  display: none;
  flex-shrink: 0;
  margin-left: auto;
  color: var(--subtle-foreground);
}

.plugin-icon-tile--image {
  color: var(--syntax-keyword);
  background: color-mix(in srgb, var(--syntax-keyword) 14%, transparent);
}

.plugin-icon-tile--text {
  color: var(--success);
  background: color-mix(in srgb, var(--success) 13%, transparent);
}

.plugin-icon-tile--dev {
  color: var(--warning);
  background: color-mix(in srgb, var(--warning) 13%, transparent);
}

.plugin-icon-tile--info {
  color: var(--syntax-literal);
  background: color-mix(in srgb, var(--syntax-literal) 14%, transparent);
}

.plugin-icon-tile--sample {
  color: var(--muted-foreground);
  background: var(--muted);
}

.plugin-icon-tile--default {
  color: var(--subtle-foreground);
  background: var(--muted);
}

.mobile-status { display: none; }
.status-pill.mobile-status { display: none; }

.status-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: var(--radius-full);
  corner-shape: round;
  font-size: 0.7rem;
  line-height: 1.4;
  white-space: nowrap;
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

.status-pill--superseded {
  color: var(--muted-foreground);
  background: color-mix(in srgb, var(--foreground) 8%, transparent);
}

.status-pill--neutral {
  color: var(--muted-foreground);
  background: var(--muted);
}

.table-skeleton {
  display: flex;
  flex-direction: column;
}

.skeleton-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--border);
}

.skeleton-row:last-child { border-bottom: 0; }
.skeleton-copy { display: flex; flex: 1; flex-direction: column; gap: 6px; }

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 7px;
  padding: 38px 16px;
  color: var(--subtle-foreground);
  text-align: center;
}

.empty-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 42px;
  height: 42px;
  border-radius: var(--radius-full);
  corner-shape: round;
  background: var(--muted);
}

.empty-state h3 {
  margin: 2px 0 0;
  color: var(--foreground);
  font-size: 0.9rem;
  font-weight: 600;
}

.empty-state p {
  margin: 0;
  font-size: 0.78rem;
}

.empty-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-top: 4px;
}

.panel-footer {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  padding: 10px 14px;
  border-top: 1px solid var(--border);
  color: var(--subtle-foreground);
  font-size: 0.72rem;
}

.footer-meta {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.footer-pagination { margin-left: auto; }

/* ===== 详情抽屉 ===== */
.detail-body {
  display: flex;
  flex-direction: column;
  gap: 24px;
  min-width: 0;
  padding: 20px 24px 28px;
  font-size: 0.875rem;
  line-height: 1.7;
}

.detail-hero {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}

.detail-icon {
  width: 44px;
  height: 44px;
}

.detail-heading {
  flex: 1;
  min-width: 0;
}

.detail-name {
  margin: 0;
  color: var(--foreground);
  font-size: clamp(1.25rem, 1.19rem + 0.25vw, 1.375rem);
  font-weight: 600;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.detail-ident {
  margin: 5px 0 0;
  overflow-wrap: anywhere;
  color: var(--muted-foreground);
  font-size: 0.8125rem;
  line-height: 1.5;
}

.detail-key {
  font-family: 'SF Mono', 'Cascadia Code', 'Consolas', monospace;
}

.detail-ident-dot {
  margin-inline: 5px;
  color: var(--subtle-foreground);
}

.detail-version {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* 状态标注块与 MarkdownRenderer 的 .md-callout 同构同参（改动需两处同步），样式随本页路由直接加载 */
.detail-callout {
  --callout-color: var(--info);
  padding: 0.875em 1em;
  border: 1px solid color-mix(in srgb, var(--callout-color) 30%, var(--border));
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--callout-color) 8%, var(--background));
  transition: background-color 0.4s ease, border-color 0.4s ease;
}

.detail-callout.md-callout--note { --callout-color: var(--info); }
.detail-callout.md-callout--tip { --callout-color: var(--success); }
.detail-callout.md-callout--warning { --callout-color: var(--warning); }
.detail-callout.md-callout--caution { --callout-color: var(--destructive); }

.detail-callout .md-callout-title {
  display: flex;
  align-items: center;
  gap: 0.5em;
  margin: 0;
  color: color-mix(in srgb, var(--callout-color) 72%, var(--foreground));
  font-size: 1em;
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: 0.02em;
}

.detail-callout .md-callout-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: var(--radius-full);
  corner-shape: round;
  background: currentColor;
}

.detail-callout .md-callout-body {
  color: var(--foreground);
}

.detail-callout .md-callout-body > p {
  margin: 0;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.detail-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.detail-section-title {
  margin: 0;
  color: var(--foreground);
  font-size: 1rem;
  font-weight: 600;
  line-height: 1.4;
}

.detail-section-note {
  margin: 0;
  overflow-wrap: anywhere;
  color: var(--muted-foreground);
  font-size: 0.8125rem;
  line-height: 1.7;
}

.detail-prose {
  margin: 0;
  overflow-wrap: anywhere;
  color: var(--foreground);
  font-size: 0.875rem;
  line-height: 1.7;
  white-space: pre-wrap;
}

.detail-meta {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 20px;
  margin: 0;
}

.detail-meta-item {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.detail-meta dt {
  color: var(--muted-foreground);
  font-size: 0.8125rem;
  font-weight: 500;
  line-height: 1.5;
}

.detail-meta dd {
  margin: 0;
  min-width: 0;
  overflow-wrap: anywhere;
  color: var(--foreground);
  font-size: 0.875rem;
  line-height: 1.55;
}

.detail-num {
  font-variant-numeric: tabular-nums;
}

.detail-meta dd.detail-hash {
  font-family: 'SF Mono', 'Cascadia Code', 'Consolas', monospace;
  font-size: 0.8125rem;
  overflow-wrap: anywhere;
}

.review-change-list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.review-change-item {
  display: grid;
  grid-template-columns: minmax(4.5em, max-content) minmax(0, 1fr);
  align-items: baseline;
  column-gap: 12px;
  min-width: 0;
  padding-block: 10px;
  border-block-start: 1px solid var(--border);
  font-size: 0.875rem;
  line-height: 1.7;
}

.review-change-item:first-child {
  padding-block-start: 0;
  border-block-start: 0;
}

.review-change-item:last-child {
  padding-block-end: 0;
}

.review-change-label {
  color: var(--muted-foreground);
  font-size: 0.8125rem;
  font-weight: 500;
  line-height: 1.7;
}

.review-change-values {
  min-width: 0;
  overflow-wrap: anywhere;
  color: var(--muted-foreground);
}

.review-change-old {
  color: var(--muted-foreground);
  text-decoration: line-through;
}

.review-change-arrow {
  margin-inline: 5px;
  color: var(--subtle-foreground);
}

.review-change-new {
  color: var(--foreground);
  font-weight: 500;
}

.detail-footer {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}

.guide-lead {
  margin: 0 0 10px;
  color: var(--muted-foreground);
  font-size: 0.84rem;
  line-height: 1.7;
}

.resubmit-reason {
  margin: 0 0 12px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--destructive) 9%, transparent);
}

.resubmit-reason span {
  color: var(--destructive);
  font-size: 0.72rem;
  font-weight: 600;
}

.resubmit-reason p {
  margin: 4px 0 0;
  color: var(--muted-foreground);
  font-size: 0.8rem;
  line-height: 1.6;
}

.guide-steps {
  margin: 0;
  padding-left: 1.2em;
  color: var(--muted-foreground);
  font-size: 0.8rem;
  line-height: 1.8;
}

@media (max-width: 900px) {
  .submission-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .cell-downloads { display: none; }
  .cell-plugin { width: 42%; }
  .cell-category { width: 18%; }
  .cell-time { width: 120px; }
}

@media (max-width: 760px) {
  .panel-toolbar { align-items: stretch; flex-direction: column; }
  .tab-group { width: 100%; }
  .toolbar-tools { width: 100%; gap: 6px; flex-wrap: nowrap; }
  .submission-search { flex: 1 1 0; width: auto; min-width: 0; }
  .submission-category { flex: 0 0 96px; width: 96px; }

  .table-shell { overflow: visible; }
  .submissions-table, .submissions-table tbody, .submissions-table tr, .submissions-table td {
    display: block;
  }

  .submissions-table thead { display: none; }
  .submission-row {
    position: relative;
    padding: 11px 12px;
    border-bottom: 1px solid var(--border);
  }

  .submission-row:last-child { border-bottom: 0; }

  .submissions-table td {
    padding: 0;
    border: 0;
  }

  .submission-row .cell-plugin { width: auto; padding-right: 0; }
  .submission-row .cell-category,
  .submission-row .cell-status,
  .submission-row .cell-downloads,
  .submission-row .cell-time { display: none; }
  .submission-row .cell-actions { display: none; }

  .plugin-cell { gap: 8px; }
  .plugin-icon-tile { width: 38px; height: 38px; }
  .plugin-copy { flex: 1; }
  .plugin-title-line { gap: 6px; }
  .plugin-name { flex: 0 1 auto; font-size: 0.84rem; }
  .plugin-meta-line { gap: 3px; font-size: 0.69rem; }
  .plugin-key { flex: 1; }
  .plugin-date { display: inline; margin-left: auto; }
  .plugin-chevron { display: block; }
  .status-pill.mobile-status { display: inline-flex; flex-shrink: 0; }

  .submission-stats { gap: 8px; }
  .stat-card { padding: 11px 12px; }
  .stat-value { font-size: 22px; }
  .stat-label { font-size: 0.75rem; }
  .stat-note { font-size: 0.7rem; }

  .panel-footer { align-items: flex-start; }
  .footer-pagination { margin-left: 0; }
}

/* 双列字段属于抽屉内的信息栅格，按内部栅格在 480 塌成单列，不跟随页面级断点 */
@media (max-width: 480px) {
  .detail-meta { grid-template-columns: 1fr; }
}
</style>
