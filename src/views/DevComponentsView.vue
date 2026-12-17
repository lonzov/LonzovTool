<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Code24Regular, PuzzlePiece24Regular, Settings24Regular } from '@vicons/fluent'
import { GROUPS, ITEMS, TOTAL_COUNT } from './dev-components/inventory.js'
import { reduceMotion } from '../composables/useMotion.js'
import { useSidebarSectionProvider } from '../composables/useSidebarSection.js'
import { scrollToElement } from '../utils/scrollToElement.js'
import { cancelScrollToTop } from '../utils/scrollToTop.js'
import CustomComponentsSection from './dev-components/CustomComponentsSection.vue'
import ThemedNaiveSection from './dev-components/ThemedNaiveSection.vue'
import UsedNaiveSection from './dev-components/UsedNaiveSection.vue'
import './dev-components/preview.css'

// 移动端顶部有 56px 固定栏，锚点落位比桌面端多留空隙（与 App.vue、usePageOutline 一致）
const MOBILE_MAX_WIDTH = 770
const ACTIVE_LINE_OFFSET = 8

const GROUP_META = {
  custom: { icon: Code24Regular, navLabel: '自研组件' },
  themed: { icon: Settings24Regular, navLabel: '调整过的 Naive' },
  used: { icon: PuzzlePiece24Regular, navLabel: '在用的 Naive' },
}

const rootRef = ref(null)
const activeId = ref(GROUPS[0].items[0].id)
let nodes = []
let rafId = 0
// 点选靠近页尾的组件时目标卡片到不了判定线，滚动期间与落位后都保留点选项，用户再次操作才交还
let pinnedId = null

function isMobileViewport() {
  return typeof window !== 'undefined' && window.innerWidth <= MOBILE_MAX_WIDTH
}

function anchorMargin() {
  return isMobileViewport() ? 80 : 24
}

// 目录交给全局侧边栏分类栏：三个分组可展开，选中项跟随当前滚到的组件
const sidebarGroups = GROUPS.map((group) => ({
  key: `group-${group.key}`,
  label: GROUP_META[group.key].navLabel,
  icon: GROUP_META[group.key].icon,
  children: group.items.map((item) => ({ key: item.id, label: item.name })),
}))

function updateActive() {
  if (!nodes.length) return
  const line = anchorMargin() + ACTIVE_LINE_OFFSET
  if (pinnedId) {
    const pinned = nodes.find((item) => item.id === pinnedId)
    if (pinned && pinned.getBoundingClientRect().top > line + 1) return
    pinnedId = null
  }
  let current = nodes[0].id
  for (const node of nodes) {
    if (node.getBoundingClientRect().top > line) break
    current = node.id
  }
  if (activeId.value !== current) activeId.value = current
}

function handleScroll() {
  if (rafId) return
  rafId = requestAnimationFrame(() => {
    rafId = 0
    updateActive()
  })
}

// 用户主动滚动（滚轮、触摸、键盘、拖滚动条）后解除点选锁定，交还滚动高亮
function releasePin() {
  if (!pinnedId) return
  pinnedId = null
  handleScroll()
}

// 选中项落在侧边栏可视区外时把目录滚到它那里；滚动监听只改选中态，避免长目录里高亮项看不见
function revealSelectedInSidebar() {
  const selected = document.querySelector('.app-menu-section .n-menu-item-content--selected')
  if (!selected || selected.offsetParent === null) return
  let scroller = selected.parentElement
  while (scroller && scroller !== document.body) {
    const { overflowY } = getComputedStyle(scroller)
    if (/(auto|scroll)/.test(overflowY) && scroller.scrollHeight > scroller.clientHeight + 1) break
    scroller = scroller.parentElement
  }
  if (!scroller || scroller === document.body) return
  const box = scroller.getBoundingClientRect()
  const row = selected.getBoundingClientRect()
  const pad = 8
  if (row.top < box.top + pad) {
    scroller.scrollTop -= box.top + pad - row.top
  } else if (row.bottom > box.bottom - pad) {
    scroller.scrollTop += row.bottom - box.bottom + pad
  }
}

watch(activeId, (id) => {
  if (!id) return
  nextTick(() => requestAnimationFrame(revealSelectedInSidebar))
})

const SCROLL_KEYS = new Set(['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '])

function releasePinOnPointer(event) {
  if (pinnedId && event.target instanceof Element && event.target.closest('.n-scrollbar-rail')) {
    releasePin()
  }
}

function releasePinOnKey(event) {
  if (!pinnedId || !SCROLL_KEYS.has(event.key)) return
  const target = event.target
  if (
    target instanceof HTMLElement &&
    (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
  ) {
    return
  }
  releasePin()
}

function scrollToKey(key, { instant = false } = {}) {
  const node = nodes.find((item) => item.id === key)
  if (!node) return
  pinnedId = key
  activeId.value = key
  scrollToElement(node, {
    marginTop: anchorMargin(),
    behavior: instant || reduceMotion.value ? 'auto' : 'smooth',
    focusReset: isMobileViewport(),
  })
  if (window.location.hash !== `#${key}`) {
    // 保留 Vue Router 写入的 history.state，只改 hash，避免后退时历史位置丢失
    window.history.replaceState(window.history.state, '', `#${key}`)
  }
}

function selectComponent(key) {
  if (!ITEMS[key]) return
  scrollToKey(key)
}

useSidebarSectionProvider('dev-components', () => ({
  key: 'dev-components',
  items: sidebarGroups,
  selectedKey: activeId.value,
  onSelect: selectComponent,
}))

onMounted(() => {
  const root = rootRef.value
  nodes = Object.values(ITEMS)
    .map((item) => root?.querySelector(`#${item.id}`) ?? null)
    .filter(Boolean)
  window.addEventListener('scroll', handleScroll, { capture: true, passive: true })
  window.addEventListener('resize', handleScroll, { passive: true })
  window.addEventListener('wheel', releasePin, { capture: true, passive: true })
  window.addEventListener('touchstart', releasePin, { capture: true, passive: true })
  window.addEventListener('keydown', releasePinOnKey, true)
  window.addEventListener('pointerdown', releasePinOnPointer, true)
  updateActive()

  const hash = window.location.hash.replace(/^#/, '')
  if (hash && ITEMS[hash]) {
    // 外壳在路由切换后会平滑回顶，等它结束再定位锚点，并掐掉残留回顶动画
    window.setTimeout(
      () => {
        cancelScrollToTop()
        scrollToKey(hash, { instant: true })
      },
      reduceMotion.value ? 120 : 950,
    )
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('scroll', handleScroll, true)
  window.removeEventListener('resize', handleScroll)
  window.removeEventListener('wheel', releasePin, true)
  window.removeEventListener('touchstart', releasePin, true)
  window.removeEventListener('keydown', releasePinOnKey, true)
  window.removeEventListener('pointerdown', releasePinOnPointer, true)
  if (rafId) cancelAnimationFrame(rafId)
  rafId = 0
  nodes = []
})
</script>

<template>
  <div ref="rootRef" class="dc-page">
    <header class="dc-hero">
      <div class="dc-hero__main">
        <p class="dc-eyebrow">设计规范 · 仅开发环境</p>
        <h1 class="dc-hero__title">组件预览</h1>
        <p class="dc-hero__desc">
          自研基础组件、按项目 token 调整过的 Naive 组件，以及项目正在使用的 Naive 组件。
          切换浅色或深色后本页同步渲染，调整主题映射后先在这里核对实际效果。
        </p>
      </div>
      <nav class="dc-hero__links" aria-label="相关页面">
        <RouterLink class="dc-link" to="/dev/palette">← 设计规范</RouterLink>
        <RouterLink class="dc-link" to="/dev/markdown">Markdown 排版 →</RouterLink>
      </nav>
    </header>

    <div class="dc-main">
      <section class="dc-section" aria-labelledby="dc-section-custom">
        <header class="dc-section__head">
          <div class="dc-section__title-row">
            <h2 id="dc-section-custom" class="dc-section__title">{{ GROUPS[0].title }}</h2>
            <span class="dc-section__count">{{ GROUPS[0].items.length }}</span>
          </div>
          <p class="dc-section__desc">{{ GROUPS[0].description }}</p>
        </header>
        <CustomComponentsSection />
      </section>

      <section class="dc-section" aria-labelledby="dc-section-themed">
        <header class="dc-section__head">
          <div class="dc-section__title-row">
            <h2 id="dc-section-themed" class="dc-section__title">{{ GROUPS[1].title }}</h2>
            <span class="dc-section__count">{{ GROUPS[1].items.length }}</span>
          </div>
          <p class="dc-section__desc">{{ GROUPS[1].description }}</p>
        </header>
        <ThemedNaiveSection />
      </section>

      <section class="dc-section" aria-labelledby="dc-section-used">
        <header class="dc-section__head">
          <div class="dc-section__title-row">
            <h2 id="dc-section-used" class="dc-section__title">{{ GROUPS[2].title }}</h2>
            <span class="dc-section__count">{{ GROUPS[2].items.length }}</span>
          </div>
          <p class="dc-section__desc">{{ GROUPS[2].description }}</p>
        </header>
        <UsedNaiveSection />
      </section>

      <footer class="dc-foot">
        <span>共 {{ TOTAL_COUNT }} 个组件</span>
        <span>仅开发环境可访问，不进入生产构建</span>
      </footer>
    </div>
  </div>
</template>
