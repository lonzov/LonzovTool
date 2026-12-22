<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as echarts from 'echarts/core'
import { BarChart, LineChart } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import AppButton from '../../components/ui/AppButton.vue'
import { useTheme } from '../../composables/useTheme'
import { consoleFetch } from '../consoleRequest.js'

echarts.use([
  LineChart,
  BarChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  CanvasRenderer,
])

const STATS_URL = '/api/v1/console/stats/operations'
const RANGES = [
  { value: 7, label: '7 天' },
  { value: 30, label: '30 天' },
  { value: 90, label: '90 天' },
]
const CONTENT_LABELS = {
  submissions: '网址提交',
  feedback: '建议反馈',
  plugins: '插件审核',
}
const STATUS_LABELS = {
  pending: '待审核',
  approved: '已通过',
  rejected: '已拒绝',
  superseded: '已替代',
  handled: '已处理',
  unresolved: '无法处理',
}

const { themeMode } = useTheme()
const days = ref(30)
const data = ref(null)
const loading = ref(false)
const error = ref('')

const regEl = ref(null)
const tierEl = ref(null)
const dauEl = ref(null)
const contentEl = ref(null)

let charts = []
let compactCharts = false

const lastDau = computed(() => {
  const series = data.value?.members?.active?.dau || []
  return series.length ? series[series.length - 1].count : 0
})

const contentBlocks = computed(() => {
  const content = data.value?.content || {}
  return Object.keys(CONTENT_LABELS)
    .filter((key) => content[key])
    .map((key) => ({
      key,
      label: CONTENT_LABELS[key],
      total: content[key].total,
      byStatus: content[key].by_status || {},
    }))
})

function colors() {
  const style = getComputedStyle(document.documentElement)
  const read = (name) => style.getPropertyValue(name).trim()
  return {
    primary: read('--primary'),
    success: read('--success'),
    warning: read('--warning'),
    destructive: read('--destructive'),
    text: read('--muted-foreground'),
    border: read('--border'),
    card: read('--card'),
  }
}

function baseOption(palette, dates, compact) {
  return {
    animationDuration: 320,
    // 窄屏更少的刻度更容易落在右边界附近，末位日期标签会被画布裁掉，右侧多留半个标签宽的余量
    grid: { left: 8, right: compact ? 36 : 12, top: 32, bottom: 8, containLabel: true },
    tooltip: { trigger: 'axis' },
    legend: {
      top: 0,
      right: 0,
      icon: 'roundRect',
      itemWidth: 10,
      itemHeight: 4,
      textStyle: { color: palette.text, fontSize: 11 },
    },
    xAxis: {
      type: 'category',
      data: dates,
      boundaryGap: false,
      axisLine: { lineStyle: { color: palette.border } },
      axisTick: { show: false },
      axisLabel: { color: palette.text, fontSize: 11, hideOverlap: true },
    },
    yAxis: {
      type: 'value',
      minInterval: 1,
      splitLine: { lineStyle: { color: palette.border, type: 'dashed' } },
      axisLabel: { color: palette.text, fontSize: 11 },
    },
  }
}

function renderLine(el, dates, series, palette, compact) {
  const chart = echarts.init(el)
  charts.push(chart)
  chart.setOption({
    ...baseOption(palette, dates, compact),
    color: series.map((item) => item.color),
    series: series.map((item) => ({
      name: item.name,
      type: 'line',
      smooth: true,
      showSymbol: false,
      data: item.data,
      areaStyle: { opacity: 0.08 },
      lineStyle: { width: 2 },
    })),
  })
}

function renderCharts() {
  const current = data.value
  const compact = window.innerWidth <= 640
  compactCharts = compact
  charts.forEach((chart) => chart.dispose())
  charts = []
  if (!current) return

  const palette = colors()
  const members = current.members
  if (members && regEl.value) {
    const dates = members.series.map((item) => item.date)
    renderLine(
      regEl.value,
      dates,
      [
        { name: '注册', data: members.series.map((item) => item.total), color: palette.primary },
        { name: '激活', data: members.series.map((item) => item.verified), color: palette.success },
      ],
      palette,
      compact,
    )
  }
  if (members && dauEl.value) {
    const dates = members.active.dau.map((item) => item.date)
    renderLine(
      dauEl.value,
      dates,
      [
        {
          name: '活跃账号',
          data: members.active.dau.map((item) => item.count),
          color: palette.primary,
        },
      ],
      palette,
      compact,
    )
  }
  if (members && tierEl.value) {
    const chart = echarts.init(tierEl.value)
    charts.push(chart)
    chart.setOption({
      color: [palette.warning, palette.primary, palette.success],
      grid: { left: 8, right: 16, top: 16, bottom: 8, containLabel: true },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      xAxis: {
        type: 'value',
        minInterval: 1,
        splitLine: { lineStyle: { color: palette.border, type: 'dashed' } },
        axisLabel: { color: palette.text, fontSize: 11 },
      },
      yAxis: {
        type: 'category',
        data: ['Lv.0', 'Lv.1', 'Lv.2'],
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: palette.text, fontSize: 12 },
      },
      series: [
        {
          type: 'bar',
          barWidth: 14,
          itemStyle: { borderRadius: [0, 4, 4, 0] },
          data: [members.tiers.lv0, members.tiers.lv1, members.tiers.lv2],
        },
      ],
    })
  }
  if (current.content && contentEl.value) {
    const blocks = contentBlocks.value
    const dates = blocks.length ? current.content[blocks[0].key].series.map((item) => item.date) : []
    const paletteList = [palette.warning, palette.success, palette.primary]
    renderLine(
      contentEl.value,
      dates,
      blocks.map((block, index) => ({
        name: block.label,
        data: current.content[block.key].series.map((item) => item.count),
        color: paletteList[index % paletteList.length],
      })),
      palette,
      compact,
    )
  }
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    data.value = await consoleFetch(`${STATS_URL}?days=${days.value}`)
    await nextTick()
    renderCharts()
  } catch (thrown) {
    error.value = thrown?.message || '统计加载失败，请稍后重试'
    data.value = null
  } finally {
    loading.value = false
  }
}

function onResize() {
  // 跨过移动端断点后图表网格余量不同，重建一次以套用新的右侧留白
  if ((window.innerWidth <= 640) !== compactCharts) {
    renderCharts()
    return
  }
  charts.forEach((chart) => chart.resize())
}

watch(days, load)
watch(themeMode, async () => {
  await nextTick()
  renderCharts()
})

onMounted(() => {
  load()
  window.addEventListener('resize', onResize)
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize)
  charts.forEach((chart) => chart.dispose())
  charts = []
})
</script>

<template>
  <div class="console-stats">
    <div class="stats-toolbar">
      <div class="range-group" role="group" aria-label="统计范围">
        <AppButton
          v-for="item in RANGES"
          :key="item.value"
          size="sm"
          :variant="days === item.value ? 'solid' : 'outline'"
          @click="days = item.value"
        >
          {{ item.label }}
        </AppButton>
      </div>
      <AppButton variant="text" size="sm" :disabled="loading" @click="load">刷新</AppButton>
    </div>

    <div v-if="loading && !data" class="stats-state">正在加载…</div>

    <div v-else-if="error" class="stats-state">
      <p class="stats-error">{{ error }}</p>
      <AppButton variant="outline" size="sm" @click="load">重试</AppButton>
    </div>

    <template v-else-if="data">
      <section v-if="data.members" class="stats-section">
        <h2 class="stats-title">账号</h2>
        <div class="stats-metrics">
          <div class="stats-metric">
            <span class="stats-metric-label">区间注册</span>
            <span class="stats-metric-value">{{ data.members.totals.registrations }}</span>
            <span class="stats-metric-hint">激活 {{ data.members.totals.verified }}</span>
          </div>
          <div class="stats-metric">
            <span class="stats-metric-label">激活率</span>
            <span class="stats-metric-value">
              {{ Math.round((data.members.totals.activation_rate || 0) * 100) }}%
            </span>
            <span class="stats-metric-hint">按注册区间计算</span>
          </div>
          <div class="stats-metric">
            <span class="stats-metric-label">日活（最近一天）</span>
            <span class="stats-metric-value">{{ lastDau }}</span>
            <span class="stats-metric-hint">去重登录账号</span>
          </div>
          <div class="stats-metric">
            <span class="stats-metric-label">周活 / 月活</span>
            <span class="stats-metric-value">
              {{ data.members.active.wau }} / {{ data.members.active.mau }}
            </span>
            <span class="stats-metric-hint">近 7 / 30 天</span>
          </div>
        </div>

        <div class="stats-panel">
          <h3 class="stats-subtitle">注册与激活趋势</h3>
          <div ref="regEl" class="stats-chart stats-chart--line"></div>
        </div>

        <div class="stats-grid">
          <div class="stats-panel">
            <h3 class="stats-subtitle">等级分布</h3>
            <div ref="tierEl" class="stats-chart stats-chart--bar"></div>
          </div>
          <div class="stats-panel">
            <h3 class="stats-subtitle">日活趋势</h3>
            <div ref="dauEl" class="stats-chart stats-chart--bar"></div>
          </div>
        </div>

        <div class="stats-panel">
          <h3 class="stats-subtitle">邀请码渠道</h3>
          <div v-if="data.members.invites.length" class="stats-table">
            <div class="stats-row stats-row--head">
              <span>邀请码</span>
              <span>注册</span>
              <span>已激活</span>
            </div>
            <div
              v-for="item in data.members.invites"
              :key="item.code"
              class="stats-row"
            >
              <span class="stats-code">{{ item.code }}</span>
              <span>{{ item.registrations }}</span>
              <span>{{ item.verified }}</span>
            </div>
          </div>
          <p v-else class="stats-empty">区间内没有通过邀请码注册的账号</p>
          <p class="stats-note">自然注册 {{ data.members.natural_registrations }}</p>
        </div>
      </section>

      <section v-if="data.content" class="stats-section">
        <h2 class="stats-title">内容审核</h2>
        <div class="stats-panel">
          <h3 class="stats-subtitle">新增趋势</h3>
          <div ref="contentEl" class="stats-chart stats-chart--line"></div>
        </div>
        <div class="stats-metrics">
          <div v-for="block in contentBlocks" :key="block.key" class="stats-metric">
            <span class="stats-metric-label">{{ block.label }}</span>
            <span class="stats-metric-value">{{ block.total }}</span>
            <span class="stats-metric-hint">
              <template v-if="!Object.keys(block.byStatus).length">暂无记录</template>
              <template v-else>
                <span v-for="(count, status) in block.byStatus" :key="status" class="stats-status">
                  {{ STATUS_LABELS[status] || status }} {{ count }}
                </span>
              </template>
            </span>
          </div>
        </div>
      </section>

      <p v-if="!data.members && !data.content" class="stats-empty">
        当前账号没有可查看的统计模块
      </p>
    </template>
  </div>
</template>

<style scoped>
.console-stats {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.stats-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.range-group {
  display: flex;
  gap: 6px;
}

.stats-state {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 12px;
  padding: 24px 0;
  font-size: 0.875rem;
  color: var(--muted-foreground);
}

.stats-error {
  margin: 0;
  color: var(--destructive);
}

.stats-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.stats-title {
  margin: 0;
  font-size: 0.95rem;
  font-weight: 600;
  color: var(--foreground);
}

.stats-subtitle {
  margin: 0;
  font-size: 0.8125rem;
  font-weight: 500;
  color: var(--muted-foreground);
}

.stats-metrics {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
  gap: 10px;
}

.stats-metric {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--card);
  transition: background-color 0.4s ease, border-color 0.4s ease;
}

.stats-metric-label {
  font-size: 0.75rem;
  color: var(--muted-foreground);
}

.stats-metric-value {
  font-size: 1.35rem;
  font-weight: 600;
  line-height: 1.2;
  color: var(--foreground);
}

.stats-metric-hint {
  font-size: 0.75rem;
  color: var(--muted-foreground);
}

.stats-status {
  margin-right: 8px;
}

.stats-panel {
  padding: 14px 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--card);
  transition: background-color 0.4s ease, border-color 0.4s ease;
}

.stats-chart {
  width: 100%;
}

.stats-chart--line {
  height: 240px;
}

.stats-chart--bar {
  height: 180px;
}

.stats-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 12px;
}

.stats-table {
  margin-top: 8px;
  display: flex;
  flex-direction: column;
}

.stats-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 80px 80px;
  gap: 8px;
  padding: 8px 0;
  border-top: 1px solid var(--border);
  font-size: 0.8125rem;
  color: var(--foreground);
}

.stats-row--head {
  border-top: none;
  color: var(--muted-foreground);
}

.stats-code {
  font-family: var(--font-mono, monospace);
}

.stats-empty {
  margin: 8px 0 0;
  font-size: 0.8125rem;
  color: var(--muted-foreground);
}

.stats-note {
  margin: 8px 0 0;
  font-size: 0.75rem;
  color: var(--muted-foreground);
}

@media (max-width: 770px) {
  .stats-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

/* 移动端：指标卡压成两列、收紧卡片留白与图表高度，让首屏能同时容纳指标与趋势图 */
@media (max-width: 640px) {
  .console-stats {
    gap: 12px;
  }

  .stats-toolbar {
    gap: 8px;
  }

  .stats-section {
    gap: 10px;
  }

  .stats-metrics {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }

  .stats-metric {
    min-height: 86px;
    gap: 2px;
    padding: 10px 12px;
  }

  /* 指标卡为奇数张时（如内容审核的三张）末卡占满整行，避免右侧留出半格空洞 */
  .stats-metrics > .stats-metric:last-child:nth-child(odd) {
    grid-column: 1 / -1;
  }

  .stats-metric-label {
    font-weight: 500;
    line-height: 1.5;
  }

  .stats-metric-value {
    font-size: 1.3rem;
    line-height: 1.2;
  }

  .stats-metric-hint {
    line-height: 1.45;
  }

  .stats-panel {
    padding: 10px 12px;
  }

  .stats-chart--line {
    height: 190px;
  }

  .stats-chart--bar {
    height: 150px;
  }

  .stats-grid {
    gap: 10px;
  }

  .stats-table {
    margin-top: 6px;
  }

  .stats-row {
    grid-template-columns: minmax(0, 1fr) 64px 64px;
    padding: 6px 0;
  }

  .stats-note,
  .stats-empty {
    margin-top: 6px;
  }
}
</style>
