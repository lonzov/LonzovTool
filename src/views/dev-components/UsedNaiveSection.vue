<script setup>
import { ref } from 'vue'
import { RouterLink } from 'vue-router'
import {
  NAvatar,
  NBadge,
  NBreadcrumb,
  NBreadcrumbItem,
  NCarousel,
  NCarouselItem,
  NCheckbox,
  NCheckboxGroup,
  NCode,
  NCollapseTransition,
  NColorPicker,
  NDynamicTags,
  NForm,
  NFormItem,
  NHighlight,
  NIcon,
  NInput,
  NInputNumber,
  NNumberAnimation,
  NPagination,
  NProgress,
  NRadio,
  NRadioGroup,
  NSelect,
  NSkeleton,
  NSpin,
  NSplit,
  NTag,
} from 'naive-ui'
import {
  Add24Regular,
  ArrowClockwise24Regular,
  ArrowDownload24Regular,
  Checkmark24Filled,
  ChevronDown16Regular,
  Copy24Regular,
  Delete24Regular,
  Edit24Regular,
  Search24Regular,
  Send16Regular,
  Settings24Regular,
} from '@vicons/fluent'
import hljs from 'highlight.js/lib/core'
import javascript from 'highlight.js/lib/languages/javascript'
import AppButton from '../../components/ui/AppButton.vue'
import PreviewCard from './PreviewCard.vue'

hljs.registerLanguage('javascript', javascript)

const carouselSlides = [
  {
    eyebrow: '工具推荐',
    title: 'JSON 格式化',
    desc: '整理转义文本与嵌套结构，本地解析不上传',
    tone: 'muted',
  },
  {
    eyebrow: '插件审核',
    title: '审核进度同步',
    desc: '待审核、已上架与已拒绝状态一屏可查',
    tone: 'accent',
  },
  {
    eyebrow: '站内公告',
    title: '维护窗口提醒',
    desc: '接口变更与维护安排会提前在公告发布',
    tone: 'card',
  },
]

// NCarousel 的指示点与箭头颜色只能经 themeOverrides 传入（dot-color / arrow-color 不是组件 props）；
// 默认的白色指示点在浅色滑片上不可见，这里用语义 token 覆盖四个颜色变量。
const carouselTheme = {
  dotColor: 'var(--muted-foreground)',
  dotColorActive: 'var(--foreground)',
  dotColorFocus: 'var(--foreground)',
  arrowColor: 'var(--foreground)',
}

const permissionValues = ref(['member:view', 'plugin:review'])
const pluginSource = `export default function run(input) {
  const payload = JSON.parse(input)
  return {
    ok: true,
    size: JSON.stringify(payload).length,
  }
}`
const detailOpen = ref(false)
const pluginColor = ref('#4078F2')
const pluginTags = ref(['工具', '插件', '界面'])
const profileForm = ref({ displayName: '舟舟', notifyChannel: 'inbox' })
const notifyOptions = [
  { label: '站内信', value: 'inbox' },
  { label: '邮件通知', value: 'email' },
  { label: '不接收', value: 'none' },
]
const searchPatterns = ['JSON', '转义', '本地解析']
const highlightStyle = {
  backgroundColor: 'var(--highlight)',
  color: 'var(--highlight-foreground)',
  padding: '0 2px',
  borderRadius: 'var(--radius-xs)',
}
const exportLimit = ref(50)
const animationKey = ref(0)
const animationDone = ref(false)
const page = ref(3)
const notifyMode = ref('inbox')
const splitSize = ref(0.38)
const filterTags = ref(['分类：工具', '状态：待审核'])

function handleAnimationFinish() {
  animationDone.value = true
}

function replayAnimation() {
  animationDone.value = false
  animationKey.value += 1
}

function removeFilterTag(tag) {
  filterTags.value = filterTags.value.filter((item) => item !== tag)
}
</script>

<template>
  <div class="dc-cards">
    <PreviewCard id="naive-badge">
      <div class="dc-example">
        <span class="dc-example__label">未读提醒与入口计数</span>
        <div class="dc-row dc-badge-row">
          <NBadge :value="3" type="error" class="corner-round">
            <NAvatar round class="dc-badge-avatar">舟</NAvatar>
          </NBadge>
          <NBadge dot type="error" class="corner-round">
            <NAvatar round class="dc-badge-avatar">舟</NAvatar>
          </NBadge>
          <NBadge :value="12" :max="9" type="error" class="corner-round">
            <NAvatar round class="dc-badge-avatar">舟</NAvatar>
          </NBadge>
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-breadcrumb">
      <div class="dc-example">
        <span class="dc-example__label">账号中心路径</span>
        <NBreadcrumb>
          <NBreadcrumbItem>
            <RouterLink class="dc-crumb-link" to="/">首页</RouterLink>
          </NBreadcrumbItem>
          <NBreadcrumbItem>
            <RouterLink class="dc-crumb-link" to="/account">账号中心</RouterLink>
          </NBreadcrumbItem>
          <NBreadcrumbItem>
            <span class="dc-crumb-current" aria-current="page">登录</span>
          </NBreadcrumbItem>
        </NBreadcrumb>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-carousel">
      <div class="dc-example">
        <span class="dc-example__label">首页推广位</span>
        <div class="dc-stage dc-carousel-stage">
          <NCarousel
            autoplay
            :interval="4000"
            dot-type="dot"
            dot-placement="bottom"
            :loop="true"
            :show-arrow="true"
            :theme-overrides="carouselTheme"
          >
            <NCarouselItem v-for="slide in carouselSlides" :key="slide.title">
              <div class="dc-carousel-slide" :class="`dc-carousel-slide--${slide.tone}`">
                <span class="dc-carousel-eyebrow">{{ slide.eyebrow }}</span>
                <span class="dc-carousel-title">{{ slide.title }}</span>
                <span class="dc-carousel-desc">{{ slide.desc }}</span>
              </div>
            </NCarouselItem>
          </NCarousel>
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-checkbox-group">
      <div class="dc-example">
        <span class="dc-example__label">控制台角色权限</span>
        <NCheckboxGroup v-model:value="permissionValues" class="dc-check-group">
          <NCheckbox value="member:view">查看访客账号</NCheckbox>
          <NCheckbox value="plugin:review">审核插件提交</NCheckbox>
          <NCheckbox value="notice:manage">管理站内公告</NCheckbox>
        </NCheckboxGroup>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-code">
      <div class="dc-example">
        <span class="dc-example__label">插件入口源码</span>
        <div class="dc-code">
          <NCode :hljs="hljs" :code="pluginSource" language="javascript" word-wrap />
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-collapse-transition">
      <div class="dc-example">
        <span class="dc-example__label">审核详情展开</span>
        <div class="dc-stack">
          <AppButton
            variant="outline"
            size="sm"
            :aria-expanded="detailOpen"
            @click="detailOpen = !detailOpen"
          >
            {{ detailOpen ? '收起详情' : '展开详情' }}
          </AppButton>
          <div class="dc-collapse-body">
            <NCollapseTransition :show="detailOpen">
              <div class="dc-collapse-panel">
                <span class="dc-collapse-title">审核结论：通过</span>
                <span class="dc-collapse-text">插件清单与入口源码已核对，未发现越权调用。</span>
              </div>
            </NCollapseTransition>
          </div>
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-color-picker">
      <div class="dc-example">
        <span class="dc-example__label">插件强调色</span>
        <div class="dc-row dc-color-row">
          <div class="dc-control dc-control--sm dc-color-control">
            <NColorPicker
              v-model:value="pluginColor"
              size="small"
              :modes="['hex']"
              :show-alpha="false"
            />
          </div>
          <code class="dc-color-value">{{ pluginColor || '未设置' }}</code>
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-dynamic-tags">
      <div class="dc-example">
        <span class="dc-example__label">插件标签</span>
        <div class="dc-stack dc-stack--stretch">
          <NDynamicTags v-model:value="pluginTags" />
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-form">
      <div class="dc-example">
        <span class="dc-example__label">账号资料</span>
        <div class="dc-stack dc-stack--stretch">
          <NForm label-placement="top" :model="profileForm" @submit.prevent>
            <NFormItem label="显示名">
              <NInput
                v-model:value="profileForm.displayName"
                :maxlength="24"
                placeholder="在控制台与留言中展示"
              />
            </NFormItem>
            <NFormItem label="通知方式">
              <NSelect v-model:value="profileForm.notifyChannel" :options="notifyOptions" />
            </NFormItem>
          </NForm>
          <p class="dc-note">NFormItem 同时承载标签、反馈与校验态。</p>
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-highlight">
      <div class="dc-example">
        <span class="dc-example__label">搜索命中关键词</span>
        <div class="dc-control dc-control--wide dc-highlight">
          <span class="dc-highlight-title">
            <NHighlight
              text="JSON 格式化"
              :patterns="searchPatterns"
              :highlight-style="highlightStyle"
            />
          </span>
          <span class="dc-highlight-desc">
            <NHighlight
              text="整理转义文本与嵌套结构，本地解析不上传服务器"
              :patterns="searchPatterns"
              :highlight-style="highlightStyle"
            />
          </span>
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-icon">
      <div class="dc-example">
        <span class="dc-example__label">常用操作</span>
        <div class="dc-row dc-icon-row">
          <NIcon :component="Copy24Regular" :size="16" aria-hidden="true" />
          <NIcon :component="Add24Regular" :size="18" aria-hidden="true" />
          <NIcon :component="Edit24Regular" :size="20" aria-hidden="true" />
          <NIcon :component="Delete24Regular" :size="24" aria-hidden="true" />
          <NIcon :component="Checkmark24Filled" :size="20" aria-hidden="true" />
          <NIcon :component="ArrowClockwise24Regular" :size="18" aria-hidden="true" />
        </div>
      </div>
      <div class="dc-example">
        <span class="dc-example__label">次级色图标</span>
        <div class="dc-row dc-icon-row">
          <NIcon
            :component="Search24Regular"
            :size="16"
            color="var(--muted-foreground)"
            class="dc-icon-muted"
            aria-hidden="true"
          />
          <NIcon
            :component="Settings24Regular"
            :size="18"
            color="var(--muted-foreground)"
            class="dc-icon-muted"
            aria-hidden="true"
          />
          <NIcon
            :component="ArrowDownload24Regular"
            :size="20"
            color="var(--muted-foreground)"
            class="dc-icon-muted"
            aria-hidden="true"
          />
          <NIcon
            :component="Send16Regular"
            :size="16"
            color="var(--muted-foreground)"
            class="dc-icon-muted"
            aria-hidden="true"
          />
          <NIcon
            :component="ChevronDown16Regular"
            :size="16"
            color="var(--muted-foreground)"
            class="dc-icon-muted"
            aria-hidden="true"
          />
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-input-number">
      <div class="dc-example">
        <span class="dc-example__label">每日导出配额</span>
        <div class="dc-row">
          <div class="dc-control dc-control--sm">
            <NInputNumber
              v-model:value="exportLimit"
              class="dc-number"
              :min="0"
              :max="100"
              :step="1"
            >
              <template #suffix>条</template>
            </NInputNumber>
          </div>
          <span class="dc-value-hint">当前配额 {{ exportLimit ?? 0 }} 条</span>
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-number-animation">
      <div class="dc-example">
        <span class="dc-example__label">累计下载</span>
        <div class="dc-row dc-stat-row">
          <span class="dc-stat-value">
            <NNumberAnimation
              :key="animationKey"
              :from="0"
              :to="1280"
              :duration="1200"
              @finish="handleAnimationFinish"
            />
          </span>
          <span class="dc-stat-unit">次</span>
          <AppButton
            variant="outline"
            size="sm"
            :disabled="!animationDone"
            @click="replayAnimation"
          >
            重播
          </AppButton>
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-pagination">
      <div class="dc-example">
        <span class="dc-example__label">提交记录分页</span>
        <div class="dc-stack">
          <NPagination v-model:page="page" :page-count="8" :page-slot="5" />
          <span class="dc-page-status">第 {{ page }} / 8 页</span>
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-progress">
      <div class="dc-example">
        <span class="dc-example__label">导入进度与审核占比</span>
        <div class="dc-row dc-progress-row">
          <div class="dc-progress-line">
            <NProgress
              class="corner-round"
              type="line"
              :percentage="62"
              color="var(--foreground)"
            />
            <span class="dc-progress-caption">数据导入</span>
          </div>
          <div class="dc-progress-ring-wrap">
            <NProgress
              class="dc-progress-ring"
              type="circle"
              :percentage="38"
              :stroke-width="7"
              color="var(--foreground)"
            >
              <span class="dc-progress-ring-value">38%</span>
            </NProgress>
            <span class="dc-progress-caption">审核通过率</span>
          </div>
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-radio">
      <div class="dc-example">
        <span class="dc-example__label">反馈处理通知</span>
        <NRadioGroup v-model:value="notifyMode" name="dc-feedback-notify" class="dc-radio-group">
          <NRadio value="email">邮件通知</NRadio>
          <NRadio value="inbox">站内信</NRadio>
          <NRadio value="none">不接收</NRadio>
        </NRadioGroup>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-skeleton">
      <div class="dc-example">
        <span class="dc-example__label">插件卡片加载占位</span>
        <div class="dc-stage dc-stage--pad dc-skeleton-stage" aria-hidden="true">
          <div class="dc-skeleton-card">
            <div class="dc-skeleton-head">
              <NSkeleton
                circle
                width="36px"
                height="36px"
                class="dc-skeleton-circle corner-round"
              />
              <div class="dc-skeleton-ident">
                <NSkeleton text width="58%" height="16px" />
                <NSkeleton text width="84%" height="16px" />
              </div>
            </div>
            <NSkeleton text width="92%" height="16px" />
            <div class="dc-skeleton-tags">
              <NSkeleton text width="52px" height="16px" />
              <NSkeleton text width="42px" height="16px" />
              <NSkeleton text width="48px" height="16px" />
            </div>
          </div>
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-spin">
      <div class="dc-example">
        <span class="dc-example__label">三种尺寸</span>
        <div class="dc-row dc-spin-row">
          <div class="dc-spin-item">
            <NSpin size="small" stroke="var(--muted-foreground)" aria-hidden="true" />
            <span class="dc-spin-label">小号</span>
          </div>
          <div class="dc-spin-item">
            <NSpin size="medium" stroke="var(--muted-foreground)" aria-hidden="true" />
            <span class="dc-spin-label">中号</span>
          </div>
          <div class="dc-spin-item">
            <NSpin size="large" stroke="var(--muted-foreground)" aria-hidden="true" />
            <span class="dc-spin-label">大号</span>
          </div>
        </div>
      </div>
      <div class="dc-example">
        <span class="dc-example__label">保存状态</span>
        <div class="dc-row" role="status">
          <NSpin size="small" stroke="var(--muted-foreground)" aria-hidden="true" />
          <span class="dc-spin-status">保存中…</span>
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-split">
      <div class="dc-example">
        <span class="dc-example__label">元素列表与实时预览</span>
        <div class="dc-stage dc-split-stage">
          <NSplit
            v-model:size="splitSize"
            direction="horizontal"
            :min="0.2"
            :max="0.7"
            :resize-trigger-size="12"
          >
            <template #1>
              <div class="dc-split-pane">
                <span class="dc-split-title">元素列表</span>
                <span class="dc-split-item">标题文本</span>
                <span class="dc-split-item">图片轮播</span>
                <span class="dc-split-item">按钮组</span>
              </div>
            </template>
            <template #2>
              <div class="dc-split-pane dc-split-pane--preview">
                <span class="dc-split-title">实时预览</span>
                <span class="dc-split-text">标题、图片与按钮按当前顺序实时渲染。</span>
              </div>
            </template>
          </NSplit>
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-tag">
      <div class="dc-example">
        <span class="dc-example__label">访客状态</span>
        <div class="dc-row">
          <NTag>已认证</NTag>
          <NTag type="warning" size="small">封禁中</NTag>
          <NTag type="error" size="small">已停用</NTag>
        </div>
      </div>
      <div class="dc-example">
        <span class="dc-example__label">筛选条件</span>
        <div class="dc-row">
          <NTag v-for="tag in filterTags" :key="tag" closable @close="removeFilterTag(tag)">
            {{ tag }}
          </NTag>
          <span v-if="!filterTags.length" class="dc-note">筛选条件已清空</span>
        </div>
      </div>
    </PreviewCard>
  </div>
</template>

<style scoped>
/* 本分区只放示例的局部尺寸与演示数据样式；颜色一律走语义 token。 */

/* ===== Badge ===== */
/* Avatar 底色已由主题映射到 --muted，文字色仍是 Naive 写死的白色；改取前景 token，浅色下才可读 */
.dc-badge-row {
  gap: 16px;
}

.dc-badge-avatar {
  color: var(--foreground);
  font-size: 16px;
  font-weight: 500;
}

/* ===== Breadcrumb ===== */
/* 面包屑链接默认取 --subtle-foreground（textColor3），对比度偏低；前级提到次级文字色，末级用前景色 */
.dc-crumb-link {
  color: var(--muted-foreground);
  text-decoration: none;
  transition: color 0.2s ease;
}

.dc-crumb-link:hover {
  color: var(--foreground);
}

.dc-crumb-link:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
  border-radius: var(--radius-xs);
}

.dc-crumb-current {
  color: var(--foreground);
  font-weight: 500;
}

/* ===== Carousel ===== */
.dc-carousel-stage {
  max-width: 400px;
  height: 132px;
}

.dc-carousel-slide {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  height: 100%;
  padding: 12px 18px 44px;
}

.dc-carousel-slide--muted {
  background: var(--muted);
}

.dc-carousel-slide--accent {
  background: var(--accent);
}

.dc-carousel-slide--card {
  background: var(--card);
}

.dc-carousel-eyebrow {
  color: var(--muted-foreground);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.5;
}

.dc-carousel-title {
  color: var(--foreground);
  font-size: 15px;
  font-weight: 600;
  line-height: 1.35;
}

.dc-carousel-desc {
  color: var(--muted-foreground);
  font-size: 14px;
  line-height: 1.5;
}

/* ===== Checkbox / Radio group ===== */
.dc-check-group {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

/* NRadioGroup 本身不带项间距，改为 flex 排布后由 gap 控制 */
.dc-radio-group {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 18px;
}

/* ===== Code ===== */
.dc-code {
  width: 100%;
  max-width: 420px;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--muted);
  overflow: hidden;
}

/* ===== Collapse transition ===== */
.dc-collapse-body {
  width: 100%;
  max-width: 360px;
}

.dc-collapse-panel {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--muted);
}

.dc-collapse-title {
  color: var(--foreground);
  font-size: 14px;
  font-weight: 500;
  line-height: 1.5;
}

.dc-collapse-text {
  color: var(--muted-foreground);
  font-size: 14px;
  line-height: 1.65;
}

/* ===== Color picker ===== */
/* 取色器与同行色值都按 Naive small 控件的 28px 外高对齐：包裹层去内联块基线留白，
   色值框用 border-box 固定同高并做垂直居中，避免内边距把两者顶出视觉错位。 */
.dc-color-row {
  align-items: center;
}

.dc-color-control {
  display: flex;
  align-items: center;
}

.dc-color-value {
  display: inline-flex;
  align-items: center;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--input);
  border-radius: var(--radius-sm);
  background: var(--input-background);
  color: var(--foreground);
  font-family: 'Cascadia Code', 'Fira Code', Consolas, monospace;
  font-size: 14px;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  white-space: nowrap;
  transition:
    background-color var(--duration-theme) var(--ease-theme),
    border-color var(--duration-theme) var(--ease-theme),
    color var(--duration-theme) var(--ease-theme);
}

/* ===== Highlight ===== */
.dc-highlight {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.dc-highlight-title {
  color: var(--foreground);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.45;
}

.dc-highlight-desc {
  color: var(--muted-foreground);
  font-size: 14px;
  line-height: 1.6;
}

/* ===== Icon ===== */
.dc-icon-row {
  gap: 16px;
}

/* NIcon 的 color 走行内样式，切主题时需要自己补颜色过渡 */
.dc-icon-muted {
  transition: color var(--duration-theme) var(--ease-theme);
}

/* ===== Input number ===== */
.dc-number {
  width: 100%;
}

.dc-value-hint {
  color: var(--muted-foreground);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  line-height: 1.5;
}

/* ===== Number animation ===== */
.dc-stat-row {
  gap: 8px;
}

.dc-stat-value {
  display: inline-block;
  color: var(--foreground);
  font-size: 20px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1.4;
}

.dc-stat-unit {
  color: var(--muted-foreground);
  font-size: 14px;
  line-height: 1.5;
}

/* ===== Pagination ===== */
.dc-page-status {
  color: var(--muted-foreground);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  line-height: 1.5;
}

/* ===== Progress ===== */
.dc-progress-row {
  align-items: center;
  gap: 20px;
}

.dc-progress-line {
  display: flex;
  flex: 1 1 220px;
  flex-direction: column;
  gap: 8px;
  max-width: 320px;
  min-width: 0;
}

.dc-progress-caption {
  color: var(--muted-foreground);
  font-size: 13px;
  line-height: 1.5;
}

.dc-progress-ring-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

/* Naive 给 circle 进度写死 120px 宽，经 .dc-progress-row 提高特异性压到 80px */
.dc-progress-row .dc-progress-ring {
  width: 80px;
}

.dc-progress-ring-value {
  color: var(--foreground);
  font-size: 15px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1.4;
}

/* ===== Skeleton ===== */
.dc-skeleton-stage {
  max-width: 320px;
  background: var(--card);
}

.dc-skeleton-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dc-skeleton-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.dc-skeleton-ident {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
  padding-top: 2px;
}

.dc-skeleton-circle {
  flex-shrink: 0;
}

.dc-skeleton-tags {
  display: flex;
  align-items: center;
  gap: 6px;
}

/* ===== Spin ===== */
.dc-spin-row {
  align-items: flex-end;
  gap: 20px;
}

.dc-spin-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}

.dc-spin-label {
  color: var(--muted-foreground);
  font-size: 13px;
  line-height: 1.5;
}

.dc-spin-status {
  color: var(--muted-foreground);
  font-size: 14px;
  line-height: 1.5;
}

/* ===== Split ===== */
.dc-split-stage {
  height: 150px;
}

.dc-split-pane {
  display: flex;
  flex-direction: column;
  gap: 6px;
  height: 100%;
  padding: 12px;
  background: var(--muted);
}

.dc-split-pane--preview {
  background: var(--card);
}

.dc-split-title {
  color: var(--foreground);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.5;
}

.dc-split-item {
  color: var(--muted-foreground);
  font-size: 14px;
  line-height: 1.5;
}

.dc-split-text {
  color: var(--muted-foreground);
  font-size: 14px;
  line-height: 1.6;
}
</style>
