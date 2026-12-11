<script setup>
import { ref, watchEffect, nextTick, computed, onMounted, onBeforeUnmount } from 'vue'
import { createApp } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeft24Regular, ArrowRight24Regular, Code24Regular, Rocket24Regular } from '@vicons/fluent'
import MarkdownRenderer from '../components/MarkdownRenderer.vue'
import AboutView from './AboutView.vue'
import NotFoundView from './NotFoundView.vue'
import DonateCard from '../components/DonateCard.vue'
import DonateRecords from '../components/DonateRecords.vue'
import StatsInfoBar from '../components/StatsInfoBar.vue'
import AppButton from '../components/ui/AppButton.vue'
import { usePageOutline } from '../composables/usePageOutline.js'
import { useSidebarSectionProvider } from '../composables/useSidebarSection.js'
import { reduceMotion } from '../composables/useMotion.js'
import { scrollToElement } from '../utils/scrollToElement.js'
import {
  PLUGIN_DEV_API_DOC,
  PLUGIN_DEV_DOCS,
  findPluginDevApiDoc,
  findPluginDevDoc,
  normalizeDocPath,
} from '../constants/pluginDevDocs.js'

const props = defineProps({
  docName: {
    type: String,
    default: '',
  },
})

const rootEl = ref(null)
// 目录项即 Markdown 渲染出的 h1~h3，故在每次渲染完成后重新采集
const { refresh: refreshOutline } = usePageOutline(
  rootEl,
  () =>
    Array.from(rootEl.value?.querySelectorAll('.md-content :is(h1, h2, h3)') || [])
      .filter((el) => el.id)
      .map((el) => ({
        key: el.id,
        label: el.textContent.trim(),
        level: Number(el.tagName.slice(1)),
      })),
  { id: 'docs' },
)

const router = useRouter()
const route = useRoute()

// 插件开发文档：侧边栏分为「快速开始」教程组与「接口列表」参考组
const currentPluginDoc = computed(() => findPluginDevDoc(props.docName))
const currentApiDoc = computed(() => findPluginDevApiDoc(props.docName))
const isPluginDevPage = computed(() => Boolean(currentPluginDoc.value || currentApiDoc.value))
const pluginDocIndex = computed(() => (
  currentPluginDoc.value ? PLUGIN_DEV_DOCS.indexOf(currentPluginDoc.value) : -1
))
const prevPluginDoc = computed(() => (
  pluginDocIndex.value > 0 ? PLUGIN_DEV_DOCS[pluginDocIndex.value - 1] : null
))
const nextPluginDoc = computed(() => (
  pluginDocIndex.value >= 0 && pluginDocIndex.value < PLUGIN_DEV_DOCS.length - 1
    ? PLUGIN_DEV_DOCS[pluginDocIndex.value + 1]
    : null
))

// 接口列表的段落目录：渲染后从 h2 采集，作为「接口列表」的子项
const apiSections = ref([])
const activeApiSection = ref('')
let apiScrollRaf = 0

function isMobileViewport() {
  return typeof window !== 'undefined' && window.innerWidth <= 770
}

function apiAnchorMargin() {
  return isMobileViewport() ? 80 : 24
}

function resolveActiveApiSection() {
  const nodes = Array.from(rootEl.value?.querySelectorAll('.md-content h2[id]') || [])
  if (!nodes.length) return ''
  const line = apiAnchorMargin() + 8
  let current = nodes[0].id
  for (const node of nodes) {
    if (node.getBoundingClientRect().top > line) break
    current = node.id
  }
  return current
}

function handleApiScroll() {
  if (!currentApiDoc.value || apiScrollRaf) return
  apiScrollRaf = requestAnimationFrame(() => {
    apiScrollRaf = 0
    const key = resolveActiveApiSection()
    if (key && key !== activeApiSection.value) activeApiSection.value = key
  })
}

function apiSectionNode(key) {
  return Array.from(rootEl.value?.querySelectorAll('.md-content h2[id]') || [])
    .find(el => el.id === key) || null
}

function scrollToApiHash() {
  if (typeof window === 'undefined' || !route.hash) return
  let id
  try {
    id = decodeURIComponent(route.hash.replace(/^#/, ''))
  } catch {
    return
  }
  const target = id ? apiSectionNode(id) : null
  if (target) {
    scrollToElement(target, { marginTop: apiAnchorMargin(), behavior: 'auto', focusReset: false })
  }
}

function refreshApiSections() {
  if (!currentApiDoc.value) {
    apiSections.value = []
    activeApiSection.value = ''
    return
  }
  apiSections.value = Array.from(rootEl.value?.querySelectorAll('.md-content h2[id]') || [])
    .map(el => ({ key: el.id, label: el.textContent.trim() }))
  activeApiSection.value = resolveActiveApiSection()
  scrollToApiHash()
}

function scrollToApiSection(key) {
  const target = apiSectionNode(key)
  if (!target) return
  activeApiSection.value = key
  scrollToElement(target, {
    marginTop: apiAnchorMargin(),
    behavior: reduceMotion.value ? 'auto' : 'smooth',
    focusReset: isMobileViewport(),
  })
}

const navSelectedKey = computed(() => {
  if (currentApiDoc.value) {
    return activeApiSection.value ? `api:${activeApiSection.value}` : currentApiDoc.value.path
  }
  return currentPluginDoc.value?.path || null
})

useSidebarSectionProvider('plugin-dev-docs', () => {
  if (!isPluginDevPage.value) return null
  const apiChildren = currentApiDoc.value
    ? apiSections.value.map(section => ({ key: `api:${section.key}`, label: section.label }))
    : []
  return {
    key: 'plugin-dev-docs',
    items: [
      {
        key: 'plugin-dev-quickstart',
        label: '快速开始',
        icon: Rocket24Regular,
        children: [
          ...PLUGIN_DEV_DOCS.map(page => ({
            key: page.path,
            label: page.navTitle || page.title,
            icon: page.icon,
          })),
        ],
      },
      {
        key: PLUGIN_DEV_API_DOC.path,
        label: '接口列表',
        icon: Code24Regular,
        children: apiChildren,
      },
    ],
    selectedKey: navSelectedKey.value,
    onSelect: (key) => {
      if (key.startsWith('api:')) {
        scrollToApiSection(key.slice(4))
        return
      }
      if (normalizeDocPath(key) === normalizeDocPath(route.path)) return
      router.push(key)
    },
  }
}, -1)

onMounted(() => {
  window.addEventListener('scroll', handleApiScroll, { capture: true, passive: true })
  window.addEventListener('resize', handleApiScroll, { passive: true })
})

onBeforeUnmount(() => {
  window.removeEventListener('scroll', handleApiScroll, { capture: true })
  window.removeEventListener('resize', handleApiScroll)
  if (apiScrollRaf) cancelAnimationFrame(apiScrollRaf)
})

const processedRaw = ref('')
const loading = ref(true)
const error = ref(null)
const docNotFound = computed(() => error.value && error.value.startsWith('文档不存在'))

// 存储组件实例以便清理
const componentApps = []

// 使用 Vite 的 import.meta.glob 动态加载 markdown 文件（插件开发文档在子目录里）
const docsModules = import.meta.glob('../docs/**/*.md', { query: '?raw', import: 'default' })

// 文档映射：URL 路径 -> 文件路径
const docMap = {
  '': '../docs/index.md',
  '/': '../docs/index.md',
  introduction: '../docs/introduction.md',
  promotion: '../docs/promotion.md',
  privacy: '../docs/privacy.md',
  terms: '../docs/terms.md',
  account: '../docs/account.md',
  donate: '../docs/donate.md',
  faq: '../docs/faq.md',
  dev: '../docs/dev.md',
  'third-party': '../docs/third-party.md',
}

// 将组件渲染到 markdown 中的占位符位置
function mountComponentsToPlaceholders() {
  // SSR 安全：DOM 操作仅在客户端执行
  if (typeof window === 'undefined') return

  // 清理旧的组件实例
  componentApps.forEach(app => app.unmount())
  componentApps.length = 0

  nextTick(() => {
    // donate-card 占位符
    const donatePlaceholders = document.querySelectorAll('.donate-card-placeholder')
    donatePlaceholders.forEach(placeholder => {
      const app = createApp(DonateCard)
      app.mount(placeholder)
      componentApps.push(app)
    })

    // donate-records 占位符
    const recordsPlaceholders = document.querySelectorAll('.donate-records-placeholder')
    recordsPlaceholders.forEach(placeholder => {
      const app = createApp(DonateRecords)
      app.mount(placeholder)
      componentApps.push(app)
    })

    // stats-info-bar 占位符
    const statsPlaceholders = document.querySelectorAll('.stats-info-bar-placeholder')
    statsPlaceholders.forEach(placeholder => {
      const app = createApp(StatsInfoBar)
      app.mount(placeholder)
      componentApps.push(app)
    })
  })
}

// Markdown 渲染完成后：挂载占位组件，并把 h1~h3 目录交给侧边栏分类栏
function handleRendered() {
  mountComponentsToPlaceholders()
  refreshOutline()
  refreshApiSections()
}

async function loadDoc(name) {
  loading.value = true
  error.value = null

  try {
    const pluginDoc = findPluginDevDoc(name) || findPluginDevApiDoc(name)
    const filePath = pluginDoc ? pluginDoc.file : docMap[name]
    if (!filePath) {
      throw new Error(`文档不存在: ${name}`)
    }
    const loader = docsModules[filePath]
    if (!loader) {
      throw new Error(`文档不存在: ${name}`)
    }
    const raw = await loader()

    // 替换 donate-card 组件标记
    let result = raw.replace(
      /<donate-card\s*\/>/g,
      '<div class="donate-card-placeholder"></div>'
    )

    // 替换 donate-records 组件标记
    result = result.replace(
      /<donate-records\s*\/>/g,
      '<div class="donate-records-placeholder"></div>'
    )

    // 替换 stats-info-bar 组件标记
    result = result.replace(
      /<stats-info-bar\s*\/>/g,
      '<div class="stats-info-bar-placeholder"></div>'
    )

    // 处理流光渐变文字标签
    result = result.replace(
      /<gradient-text(?:\s+color="(\w+)")?\s*>(.+?)<\/gradient-text>/gs,
      (match, color, text) => {
        const cls = color ? `shimmer shimmer-${color}` : 'shimmer'
        return `<span class="${cls}">${text}</span>`
      }
    )

    processedRaw.value = result
  } catch (e) {
    error.value = e.message
    processedRaw.value = ''
  } finally {
    loading.value = false
  }
}

// 当 docName 变化时自动加载
watchEffect(() => {
  const name = props.docName || ''
  // 换页时先清掉上一页的接口段落，避免旧子项残留到新页
  apiSections.value = []
  activeApiSection.value = ''
  if (name === '' || name === '/') {
    loading.value = false
    error.value = null
    processedRaw.value = ''
    return
  }
  loadDoc(name)
})
</script>

<template>
  <div class="docs-view" ref="rootEl">
    <AboutView v-if="!docName || docName === '' || docName === '/'" />

    <NotFoundView v-if="docNotFound" />
    <div v-else-if="loading || error" class="docs-loading" :class="{ 'docs-loading--error': error }">
      <div class="docs-loader-wrapper">
        <div class="docs-loader"></div>
      </div>
      <div class="docs-loading-text">{{ error ? ('加载失败：' + error) : '加载中...' }}</div>
    </div>
    <div v-else class="md-reading">
      <MarkdownRenderer :raw="processedRaw" @rendered="handleRendered" />

      <nav v-if="currentPluginDoc" class="docs-pager" aria-label="插件开发文档翻页">
        <AppButton
          v-if="prevPluginDoc"
          class="docs-pager-link"
          variant="outline"
          size="sm"
          :icon="ArrowLeft24Regular"
          :to="prevPluginDoc.path"
        >
          上一篇：{{ prevPluginDoc.title }}
        </AppButton>
        <span v-else class="docs-pager-spacer" aria-hidden="true"></span>

        <span class="docs-pager-index">{{ pluginDocIndex + 1 }} / {{ PLUGIN_DEV_DOCS.length }}</span>

        <AppButton
          v-if="nextPluginDoc"
          class="docs-pager-link docs-pager-link--next"
          variant="outline"
          size="sm"
          :icon="ArrowRight24Regular"
          icon-position="end"
          :to="nextPluginDoc.path"
        >
          下一篇：{{ nextPluginDoc.title }}
        </AppButton>
        <span v-else class="docs-pager-spacer" aria-hidden="true"></span>
      </nav>
    </div>
  </div>
</template>

<style scoped>
/* 加载动画 */
.docs-loading {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1.6em;
  padding: 14em 0;
}

.docs-loader-wrapper {
  font-size: clamp(7px, 1.75vw, 12px);
  line-height: 0;
}

.docs-loader {
  width: 50px;
  aspect-ratio: 1;
  border-radius: 50%;
  corner-shape: round;
  border: 8px solid;
  border-color: var(--foreground) transparent;
  animation: docs-loader-spin 1s infinite;
  filter: drop-shadow(0 0 8px rgba(128, 140, 160, 0.4));
}

/* 错误状态：停止转动，颜色变红 */
.docs-loading--error .docs-loader {
  animation: none;
  border-color: var(--destructive) transparent;
}

@keyframes docs-loader-spin {
  to { transform: rotate(0.5turn); }
}

.docs-loading-text {
  color: var(--muted-foreground);
  font-size: 1em;
  font-weight: 500;
  letter-spacing: 0.08em;
  text-align: center;
  position: relative;
}

/* 分页教程的上一篇/下一篇：与正文同一阅读栏，靠边对齐 */
.docs-pager {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 12px;
  margin-top: 40px;
  padding-top: 20px;
  border-top: 1px solid var(--border);
  transition: border-color 0.4s ease;
}

.docs-pager-link {
  justify-self: start;
  max-width: 100%;
}
.docs-pager-link--next {
  justify-self: end;
}
.docs-pager-link :deep(.app-btn__label) {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.docs-pager-index {
  justify-self: center;
  color: var(--subtle-foreground);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  transition: color 0.4s ease;
}

.docs-pager-spacer {
  min-width: 0;
}

@media (max-width: 640px) {
  .docs-pager {
    grid-template-columns: 1fr;
    justify-items: stretch;
    margin-top: 28px;
  }
  .docs-pager-link,
  .docs-pager-link--next {
    justify-self: stretch;
  }
  .docs-pager-index {
    justify-self: center;
    order: -1;
    margin-bottom: 4px;
  }
  .docs-pager-spacer {
    display: none;
  }
}
</style>
