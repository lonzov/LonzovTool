<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { NIcon, NInput, NInputNumber, useMessage } from 'naive-ui'
import {
  ArrowClockwise24Regular,
  ChevronDown24Regular,
  Filter24Regular,
  History24Regular,
  Search16Regular,
  Settings24Regular,
} from '@vicons/fluent'
import AppButton from '../../components/ui/AppButton.vue'
import AppModal from '../../components/ui/AppModal.vue'
import ConsolePanel from '../components/ConsolePanel.vue'
import ConsoleSkeleton from '../components/ConsoleSkeleton.vue'
import LogsFilterModal from '../components/LogsFilterModal.vue'
import { auditActionLabel } from '../auditActions.js'
import { consoleFetch } from '../consoleRequest.js'
import { usePermissions } from '../usePermissions.js'

const LOGS_URL = '/api/v1/console/logs'
const RETENTION_URL = '/api/v1/console/logs/retention'
const PAGE_SIZE = 100

/* 两类日志同表分 scope：页面统一入口，靠筛选区分来源 */
const LOG_SCOPE_DESC = '管理日志记录管理员操作；系统日志记录访客与后台任务事件。'

const route = useRoute()
const router = useRouter()
const message = useMessage()
const { can } = usePermissions()
const canManageRetention = computed(() => can('system.manage'))

const rows = ref([])
/** 默认看全部来源；来源与级别都是筛选条件，不是常驻页签 */
const keyword = ref('')
const filters = ref({ rules: [] })
const filterOpen = ref(false)
const loading = ref(false)
const loadingMore = ref(false)
const errorText = ref('')
const hasMore = ref(false)
const oldestId = ref(0)

const activeFilterCount = computed(() => filters.value.rules.length)
const hasFilter = computed(() => activeFilterCount.value > 0 || keyword.value.trim() !== '')

/** 没按来源筛选时才需要标记每条记录来自哪类日志 */
const showScope = computed(() => !filters.value.rules.some((rule) => rule.field === 'scope'))

function buildParams(extra = {}) {
  const query = new URLSearchParams({ limit: String(PAGE_SIZE), scope: 'all' })
  for (const rule of filters.value.rules) {
    // 来源与级别是接口的独立参数，其余规则（含时间）走统一的 filter 通道
    if (rule.field === 'scope') query.set('scope', rule.value)
    else if (rule.field === 'level') query.set('level', rule.value)
    else query.append('filter', `${rule.field}:${rule.op}:${rule.value}`)
  }
  const word = keyword.value.trim()
  if (word) query.set('q', word)
  for (const [key, value] of Object.entries(extra)) {
    if (value) query.set(key, String(value))
  }
  return query.toString()
}

function gotUnauthorized(e) {
  if (e?.code !== 'unauthorized') return false
  router.replace({ path: '/console/login', query: { redirect: route.fullPath } })
  return true
}

/** 接口按时间正序给一页，展示要最新的在上面 */
function toNewestFirst(items) {
  return [...items].reverse()
}

async function load() {
  loading.value = true
  errorText.value = ''
  try {
    const payload = await consoleFetch(`${LOGS_URL}?${buildParams()}`)
    rows.value = toNewestFirst(payload?.items || [])
    hasMore.value = !!payload?.has_more
    oldestId.value = rows.value.length ? rows.value[rows.value.length - 1].id : 0
  } catch (e) {
    if (gotUnauthorized(e)) return
    errorText.value = e?.message || '读取失败，请稍后重试'
  } finally {
    loading.value = false
  }
}

async function loadMore() {
  if (loadingMore.value || !hasMore.value || !oldestId.value) return
  loadingMore.value = true
  try {
    const payload = await consoleFetch(`${LOGS_URL}?${buildParams({ before: oldestId.value })}`)
    const older = toNewestFirst(payload?.items || [])
    rows.value = rows.value.concat(older)
    hasMore.value = !!payload?.has_more
    if (older.length) oldestId.value = older[older.length - 1].id
  } catch (e) {
    if (gotUnauthorized(e)) return
    message.error(e?.message || '加载失败，请稍后重试')
  } finally {
    loadingMore.value = false
  }
}

function applyFilters(next) {
  filters.value = next
  // 换筛选条件就是换数据集：先清空旧行，避免上一条件的结果短暂停留
  rows.value = []
  hasMore.value = false
  oldestId.value = 0
  load()
}

let searchTimer = null

function onSearchInput() {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(load, 350)
}

function clearSearch() {
  if (!keyword.value) return
  keyword.value = ''
  load()
}

function clearFilters() {
  filters.value = { rules: [] }
  keyword.value = ''
  load()
}

onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer)
})

function pad(value) {
  return String(value).padStart(2, '0')
}

function formatTime(timestamp) {
  const date = new Date(timestamp * 1000)
  if (Number.isNaN(date.getTime())) return '—'
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  )
}

const LEVEL_STYLE = {
  info: { label: '信息', className: 'level level--info' },
  warn: { label: '警告', className: 'level level--warn' },
  error: { label: '错误', className: 'level level--error' },
}

function levelOf(row) {
  return LEVEL_STYLE[row.level] || LEVEL_STYLE.info
}

const SCOPE_LABEL = { admin: '管理', system: '系统' }

function scopeOf(row) {
  return SCOPE_LABEL[row.scope] || ''
}

function eventTitle(row) {
  return row.target ? `${row.action} · ${row.target}` : row.action
}

const retentionVisible = ref(false)
const retentionLoading = ref(false)
const retentionSaving = ref(false)
const retentionError = ref('')
const retentionForm = ref({
  retentionDays: 90,
  warnRetentionDays: 365,
  maxRows: 100000,
})

async function loadRetention() {
  retentionLoading.value = true
  retentionError.value = ''
  try {
    const payload = await consoleFetch(RETENTION_URL)
    retentionForm.value = {
      retentionDays: payload.retention_days,
      warnRetentionDays: payload.warn_retention_days,
      maxRows: payload.max_rows,
    }
  } catch (e) {
    if (gotUnauthorized(e)) return
    retentionError.value = e?.message || '读取留存设置失败'
  } finally {
    retentionLoading.value = false
  }
}

function openRetention() {
  retentionVisible.value = true
  loadRetention()
}

async function saveRetention() {
  if (retentionSaving.value) return
  const infoDays = Number(retentionForm.value.retentionDays)
  const warnDays = Number(retentionForm.value.warnRetentionDays)
  const maxRows = Number(retentionForm.value.maxRows)
  // 服务端会拒绝越界值；这里先拦一次，避免把用户输入原样送上去再看一条 400
  if (!Number.isFinite(infoDays) || infoDays < 1) {
    message.error('信息级日志至少保留 1 天')
    return
  }
  if (!Number.isFinite(warnDays) || warnDays < 90) {
    message.error('警告与错误日志至少保留 90 天')
    return
  }
  if (!Number.isFinite(maxRows) || maxRows < 100) {
    message.error('最大日志条数至少 100 条')
    return
  }
  retentionSaving.value = true
  try {
    const payload = await consoleFetch(RETENTION_URL, {
      method: 'PATCH',
      body: JSON.stringify({
        retention_days: retentionForm.value.retentionDays,
        warn_retention_days: retentionForm.value.warnRetentionDays,
        max_rows: retentionForm.value.maxRows,
      }),
    })
    retentionForm.value = {
      retentionDays: payload.retention_days,
      warnRetentionDays: payload.warn_retention_days,
      maxRows: payload.max_rows,
    }
    retentionVisible.value = false
    message.success('留存设置已保存')
  } catch (e) {
    if (gotUnauthorized(e)) return
    message.error(e?.message || '保存失败，请稍后重试')
  } finally {
    retentionSaving.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="console-logs">
    <div class="logs-toolbar">
      <NInput
        v-model:value="keyword"
        class="logs-search"
        clearable
        maxlength="64"
        placeholder="搜索日志"
        @update:value="onSearchInput"
        @clear="clearSearch"
      >
        <template #prefix>
          <NIcon :component="Search16Regular" :size="14" />
        </template>
      </NInput>

      <div class="logs-actions">
        <AppButton
          variant="outline"
          size="sm"
          :icon="Filter24Regular"
          :class="{ 'tool-btn--on': activeFilterCount > 0 }"
          @click="filterOpen = true"
        >
          筛选
          <span v-if="activeFilterCount" class="tool-count">{{ activeFilterCount }}</span>
        </AppButton>
        <AppButton
          variant="outline"
          size="sm"
          icon-only
          label="刷新"
          :icon="ArrowClockwise24Regular"
          :disabled="loading"
          @click="load"
        />
        <AppButton
          v-if="canManageRetention"
          variant="outline"
          size="sm"
          icon-only
          label="留存设置"
          :icon="Settings24Regular"
          @click="openRetention"
        />
      </div>
    </div>

    <p v-if="errorText" class="inline-hint inline-hint--error" role="alert">{{ errorText }}</p>

    <ConsolePanel :icon="History24Regular" title="审计记录" :description="LOG_SCOPE_DESC">
      <template #extra>
        <span v-if="loading && !rows.length" class="count-tag">
          <ConsoleSkeleton width="10em" height="1.2em" />
        </span>
        <span v-else class="count-tag">
          {{ hasFilter ? '筛选结果' : '最近记录' }} · 已载入 {{ rows.length }} 条
        </span>
      </template>

      <div v-if="loading && !rows.length" class="log-scroll" aria-hidden="true">
        <div class="log-table">
          <div class="log-row log-row--head">
            <span class="cell cell--time">时间</span>
            <span class="cell cell--user">用户名</span>
            <span class="cell cell--event">事件</span>
            <span class="cell cell--ip">IP</span>
            <span class="cell cell--level">级别</span>
            <span class="cell cell--detail">详情</span>
          </div>
          <div v-for="index in 8" :key="index" class="log-row">
            <div class="cell cell--time">
              <ConsoleSkeleton width="80%" height="1.2em" />
            </div>
            <div class="cell cell--user">
              <ConsoleSkeleton width="70%" height="1.2em" />
            </div>
            <div class="cell cell--event">
              <ConsoleSkeleton :width="index % 2 ? '72%' : '58%'" height="1.2em" />
            </div>
            <div class="cell cell--ip">
              <ConsoleSkeleton width="76%" height="1.2em" />
            </div>
            <div class="cell cell--level">
              <ConsoleSkeleton width="44" :height="18" radius="var(--radius-full)" />
            </div>
            <div class="cell cell--detail">
              <ConsoleSkeleton :width="index % 2 ? '86%' : '64%'" height="1.1em" />
            </div>
          </div>
        </div>
      </div>
      <div v-else-if="!rows.length && !errorText" class="empty-state">
        <p>{{ hasFilter ? '没有匹配的记录' : '还没有日志' }}</p>
        <div class="empty-actions">
          <AppButton v-if="hasFilter" variant="outline" size="sm" @click="clearFilters">
            清除筛选
          </AppButton>
          <AppButton variant="outline" size="sm" :disabled="loading" @click="load">
            刷新
          </AppButton>
        </div>
      </div>

      <template v-else-if="rows.length">
        <div class="log-scroll">
          <div class="log-table">
            <div class="log-row log-row--head">
              <span class="cell cell--time">时间</span>
              <span class="cell cell--user">用户名</span>
              <span class="cell cell--event">事件</span>
              <span class="cell cell--ip">IP</span>
              <span class="cell cell--level">级别</span>
              <span class="cell cell--detail">详情</span>
            </div>
            <div v-for="row in rows" :key="row.id" class="log-row">
              <div class="cell cell--time">
                <span class="cell-label">时间</span>
                <span class="log-time">{{ formatTime(row.created_at) }}</span>
              </div>
              <div class="cell cell--user">
                <span class="cell-label">用户名</span>
                <span class="log-actor">
                  <span v-if="showScope" class="log-scope">{{ scopeOf(row) }}</span>
                  <span class="log-actor-name">{{ row.actor || '匿名' }}</span>
                </span>
              </div>
              <div class="cell cell--event">
                <span class="cell-label">事件</span>
                <span class="log-event" :title="eventTitle(row)">
                  <span class="log-event-name">{{ auditActionLabel(row.action) }}</span>
                  <span v-if="row.target" class="log-target">（{{ row.target }}）</span>
                </span>
              </div>
              <div class="cell cell--ip">
                <span class="cell-label">IP</span>
                <span class="log-ip" :title="row.ip || undefined">{{ row.ip || '—' }}</span>
              </div>
              <div class="cell cell--level">
                <span class="cell-label">级别</span>
                <span :class="levelOf(row).className">{{ levelOf(row).label }}</span>
              </div>
              <div class="cell cell--detail">
                <span class="cell-label">详情</span>
                <span class="log-detail" :title="row.detail">{{ row.detail || '—' }}</span>
              </div>
            </div>
          </div>
        </div>

        <div class="log-footer">
          <AppButton
            v-if="hasMore"
            variant="outline"
            size="sm"
            :icon="ChevronDown24Regular"
            :disabled="loadingMore"
            @click="loadMore"
          >
            {{ loadingMore ? '加载中…' : '加载更多' }}
          </AppButton>
          <span v-else class="log-end">已经到底了</span>
        </div>
      </template>
    </ConsolePanel>

    <LogsFilterModal v-model:show="filterOpen" :filters="filters" @apply="applyFilters" />

    <AppModal
      v-model:show="retentionVisible"
      title="日志留存设置"
      description="按级别设置保留天数；超出总条数时只清理信息级记录，警告与错误记录不会因条数上限被删除"
      :max-width="520"
      :z-index="2200"
      :auto-focus="false"
    >
      <div class="retention-body">
        <p v-if="retentionError" class="inline-hint inline-hint--error" role="alert">
          {{ retentionError }}
        </p>
        <div class="retention-row">
          <div class="retention-label">
            <span>信息级日志保留</span>
            <p>最少 1 天，到期后才会被清理</p>
          </div>
          <div class="retention-control">
            <NInputNumber
              v-model:value="retentionForm.retentionDays"
              :min="1"
              :max="3650"
              :disabled="retentionLoading || retentionSaving"
            />
            <span>天</span>
          </div>
        </div>
        <div class="retention-row">
          <div class="retention-label">
            <span>警告 / 错误日志保留</span>
            <p>最少 90 天，且不会因条数上限被提前清理</p>
          </div>
          <div class="retention-control">
            <NInputNumber
              v-model:value="retentionForm.warnRetentionDays"
              :min="90"
              :max="3650"
              :disabled="retentionLoading || retentionSaving"
            />
            <span>天</span>
          </div>
        </div>
        <div class="retention-row">
          <div class="retention-label">
            <span>最大日志条数</span>
            <p>所有级别合计；超出时从最旧的信息级记录开始清理</p>
          </div>
          <div class="retention-control">
            <NInputNumber
              v-model:value="retentionForm.maxRows"
              :min="100"
              :max="1000000"
              :disabled="retentionLoading || retentionSaving"
            />
            <span>条</span>
          </div>
        </div>
      </div>

      <template #footer>
        <div class="retention-actions">
          <AppButton
            variant="outline"
            size="md"
            :disabled="retentionSaving"
            @click="retentionVisible = false"
          >
            取消
          </AppButton>
          <AppButton
            variant="solid"
            size="md"
            :loading="retentionSaving"
            :disabled="retentionLoading || retentionSaving"
            @click="saveRetention"
          >
            保存
          </AppButton>
        </div>
      </template>
    </AppModal>
  </div>
</template>

<style scoped>
.console-logs {
  display: flex;
  flex-direction: column;
  gap: 16px;
  margin-top: 16px;
  min-width: 0;
}

.logs-toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.logs-search {
  width: 260px;
  max-width: 100%;
  height: 36px;
}

.logs-search :deep(.n-input__border),
.logs-search :deep(.n-input__state-border) {
  border-radius: var(--radius-lg);
}

.logs-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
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
  background: var(--muted);
  color: var(--muted-foreground);
  font-size: 0.75rem;
  line-height: 18px;
  text-align: center;
}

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

.count-tag {
  color: var(--subtle-foreground);
  font-size: 0.75rem;
  font-variant-numeric: tabular-nums;
}

/* ===== 列表：宽表格，列宽按内容给足，放不下时横向滚动 =====
   表格高度收到一屏以内：横向滚动条始终停在可视区底部，不用先滚到 100 条末尾才能拖。
   表头在内部滚动时吸顶，列名不会跟着丢。 */
.log-scroll {
  max-height: max(360px, calc(100vh - 320px));
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--border-strong) transparent;
}

.log-scroll::-webkit-scrollbar {
  width: 10px;
  height: 10px;
}

.log-scroll::-webkit-scrollbar-thumb {
  border: 2px solid transparent;
  border-radius: var(--radius-full);
  corner-shape: round;
  background: var(--border-strong);
  background-clip: content-box;
}

.log-scroll::-webkit-scrollbar-thumb:hover {
  background: var(--muted-foreground);
  background-clip: content-box;
}

.log-scroll::-webkit-scrollbar-track {
  background: transparent;
}

.log-table {
  display: flex;
  flex-direction: column;
  min-width: 1420px;
}

.log-row {
  display: grid;
  grid-template-columns: 185px 180px minmax(390px, 1.6fr) 150px 96px minmax(320px, 1.2fr);
  align-items: center;
  gap: 16px;
  padding: 13px 8px;
  border-bottom: 1px solid var(--border);
  border-radius: var(--radius-sm);
  transition: background-color 0.2s ease;
}

.log-row:not(.log-row--head):hover {
  background: var(--accent);
}

.log-row--head {
  position: sticky;
  top: 0;
  z-index: 2;
  padding: 0 8px 8px;
  border-bottom: 1px solid var(--border);
  background: var(--card);
  color: var(--subtle-foreground);
  font-size: 0.75rem;
  font-weight: 500;
}

.log-row:last-of-type {
  border-bottom: none;
}

.cell {
  min-width: 0;
}

.cell-label {
  display: none;
}

.log-time {
  color: var(--muted-foreground);
  font-size: 0.875rem;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.log-actor {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.log-actor-name {
  overflow: hidden;
  color: var(--foreground);
  font-size: 0.875rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 来源标记：没按来源筛选时才出现，只在全部视图区分两类日志。
   保持辅助层级，不抢正文焦点。 */
.log-scope {
  flex-shrink: 0;
  padding: 0 5px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  color: var(--subtle-foreground);
  font-size: 0.75rem;
  line-height: 16px;
}

.level {
  justify-self: start;
  padding: 1px 7px;
  border-radius: var(--radius-full);
  corner-shape: round;
  font-size: 0.75rem;
  line-height: 1.5;
  white-space: nowrap;
}

.level--info {
  background: var(--muted);
  color: var(--muted-foreground);
}

.level--warn {
  background: color-mix(in srgb, var(--warning) 16%, transparent);
  color: var(--warning);
}

.level--error {
  background: color-mix(in srgb, var(--destructive) 14%, transparent);
  color: var(--destructive);
}

.log-event {
  display: block;
  overflow: hidden;
  color: var(--foreground);
  font-size: 0.875rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.log-target {
  color: var(--muted-foreground);
}

.log-ip {
  display: block;
  overflow: hidden;
  color: var(--muted-foreground);
  font-family: 'Cascadia Code', 'Fira Code', 'SF Mono', Consolas, monospace;
  font-size: 0.875rem;
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.log-detail {
  display: block;
  overflow: hidden;
  color: var(--muted-foreground);
  font-size: 0.875rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.log-footer {
  display: flex;
  justify-content: center;
  padding-top: 14px;
}

.log-end {
  color: var(--subtle-foreground);
  font-size: 0.75rem;
}

/* ===== 留存设置 ===== */
.retention-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.retention-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
}

.retention-label {
  min-width: 0;
}

.retention-label > span {
  display: block;
  color: var(--foreground);
  font-size: 0.9rem;
  font-weight: 500;
}

.retention-label > p {
  margin: 3px 0 0;
  color: var(--subtle-foreground);
  font-size: 0.78rem;
  line-height: 1.45;
}

.retention-control {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
  color: var(--muted-foreground);
  font-size: 0.82rem;
}

.retention-control :deep(.n-input-number) {
  width: 150px;
}

.retention-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

/* ===== 窄屏：表格转卡片，字段带标签，列表不再横向滚动 ===== */
@media (width <= 771px) {
  .logs-toolbar {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
  }

  .logs-search {
    width: 100%;
  }

  .logs-actions {
    margin-left: 0;
  }

  .log-scroll {
    max-height: none;
    overflow: visible;
  }

  .log-table {
    min-width: 0;
    gap: 12px;
  }

  .log-row {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    grid-template-rows: auto auto auto auto;
    gap: 14px 16px;
    padding: 14px;
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background: var(--card);
  }

  .log-row:last-of-type {
    border-bottom: 1px solid var(--border);
  }

  .log-row--head {
    display: none;
  }

  .cell--time {
    grid-column: 1;
    grid-row: 1;
    align-self: center;
  }

  .cell--level {
    grid-column: 2;
    grid-row: 1;
    justify-self: end;
    align-self: center;
  }

  .cell--user {
    grid-column: 1;
    grid-row: 2;
  }

  /* 事件是主体信息且常带长对象名，独占整行，避免被压成五六行 */
  .cell--event {
    grid-column: 1 / -1;
    grid-row: 3;
  }

  .cell--ip {
    grid-column: 2;
    grid-row: 2;
  }

  .cell--detail {
    grid-column: 1 / -1;
    grid-row: 4;
  }

  .cell-label {
    display: block;
    margin-bottom: 4px;
    color: var(--subtle-foreground);
    font-size: 0.75rem;
    line-height: 1.3;
  }

  .cell--level .cell-label {
    display: none;
  }

  .log-actor-name,
  .log-event,
  .log-ip,
  .log-detail {
    /* 窄屏没有 hover tooltip，截断就等于丢信息；卡片按内容增高，完整展示 */
    white-space: normal;
    overflow-wrap: anywhere;
  }
}

@media (max-width: 600px) {
  .retention-row {
    align-items: stretch;
    flex-direction: column;
    gap: 8px;
  }

  .retention-control {
    justify-content: flex-end;
  }
}
</style>
