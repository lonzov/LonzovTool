<script setup>
import { h, ref, computed, toRef, onBeforeUnmount, nextTick, watch } from 'vue'
import { NModal, NScrollbar } from 'naive-ui'
import { useHeightTransition } from '../../composables/useHeightTransition.js'
import AppButton from './AppButton.vue'

/**
 * 全站统一的模态框外壳。
 *
 * 收编此前散落在 19 个模态框里的重复实现：modalStyle（宽度/圆角/紧凑高度）、
 * 640px 断点的 isCompact 样板、模糊遮罩层、以及页脚按钮。
 *
 * 只负责外壳与外观，不接管各模态框自己的业务逻辑：
 * 事件（@after-enter / @after-leave / @close / @esc）一律透传，
 * 内容延迟销毁（useModalContent）与内容高度过渡（useHeightTransition）
 * 各自按需在调用方使用。
 */
const props = defineProps({
  show: { type: Boolean, default: false },
  title: { type: String, default: undefined },
  /** 数字按 px 处理；传 null 表示不限制高度 */
  maxWidth: { type: [String, Number], default: 520 },
  maxHeightOffset: { type: Number, default: 48 },
  closable: { type: Boolean, default: true },
  maskClosable: { type: Boolean, default: true },
  closeOnEsc: { type: Boolean, default: true },
  /** 默认跟随 NModal（true=打开即聚焦），显式传 false 可关闭 */
  autoFocus: { type: Boolean, default: true },
  contentScrollable: { type: Boolean, default: false },
  /**
   * 卡片描边。默认开启 —— 全站模态框统一带描边，调用方一般不用传。
   * （NModal 的默认值也是 true，这里保持一致）
   */
  bordered: { type: Boolean, default: true },
  /**
   * 内容背后的毛玻璃遮罩。默认开启 —— 全站模态框统一带它。
   * 个别弹窗不需要时显式传 false 关闭。
   */
  blurMask: { type: Boolean, default: true },
  /**
   * 内容高度变化时给模态框做高度过渡（增删条目、展开折叠、报错信息出现等）。
   * 内部会自行包一层 overflow:hidden 的动画容器，调用方不用再手写 wrap/inner 两层 DOM。
   * 动画目标按卡片可用高度收口，内容超出时不会顶出卡片；内容可能超过一屏的话
   * 必须同时开 contentScrollable，否则超出部分会被裁掉且无法滚动。
   */
  animated: { type: Boolean, default: false },
  /**
   * 内容/页脚分段。默认值取项目惯例（绝大多数模态框都用它），
   * 注意与 NModal 的默认 false 不同 —— 不需要分段时显式传 `:segmented="false"`。
   */
  segmented: { type: [Boolean, Object], default: () => ({ content: true, footer: 'soft' }) },
  /**
   * 页脚按钮。数组项为 { text, variant, disabled, onClick }，
   * variant 可选 fill（主操作，反色块）/ outline（次操作）/ text（弱操作）/ danger（危险）。
   * 需要完全自由布局时改用 #footer 插槽。
   */
  actions: { type: Array, default: null },
  /** 标题下方的说明文字，渲染在头部而不是内容区 */
  description: { type: String, default: '' },
  /** 关闭前置守卫。返回 `false` 可拦截本次关闭（Naive 认这个协议：
   * `Promise.resolve(onClose()).then(v => { if (v === false) return; ... })`）。
   * 不能用 `@close` 代替 —— Vue 的 emit 不把监听器的返回值传回来。
   */
  beforeClose: { type: Function, default: null },
  /** 数值层级；遮罩层自动低 10，保证同在抽屉之上时仍能盖住内容 */
  zIndex: { type: [Number, String], default: 2000 },
})

const emit = defineEmits(['update:show', 'close', 'esc', 'after-enter', 'after-leave'])

const modalZIndex = computed(() => {
  const value = Number(props.zIndex)
  return Number.isFinite(value) ? value : 2000
})

// 本组件是多根（Teleport + NModal），$attrs 不会自动继承，显式转交给 NModal，
// 这样调用方仍能传 :z-index / :to 这类没在 props 里列举的 NModal 原生属性。
defineOptions({ inheritAttrs: false })

// 紧凑断点全站只有一份：模态框有十几个实例，各建一个 matchMedia 监听没必要
let compactRef = null
function getCompactRef() {
  if (!compactRef) {
    compactRef = ref(false)
    if (typeof window !== 'undefined' && window.matchMedia) {
      const mq = window.matchMedia('(max-width: 640px)')
      compactRef.value = mq.matches
      mq.addEventListener('change', (e) => {
        compactRef.value = e.matches
      })
    }
  }
  return compactRef
}
const isCompact = getCompactRef()

// 高度过渡：外层容器的高度由 hook 接管，内层高度自适应。
// 两层都由本组件持有，调用方只需加 animated 属性。
const animWrap = ref(null)
const animInner = ref(null)
const scrollbarActive = ref(false)
let scrollbarHideTimer = null

// 非动画滚动弹窗：卡片只设了 max-height，内容区若不按实际剩余高度收口，标题折行或
// 页脚多一行按钮时就会把页脚顶出卡片底部。这里实测标题栏、页脚占用的高度，把剩余
// 空间写回 CSS 变量；只在比 CSS 兜底值更小时收紧，原本装得下的弹窗保持原滚动高度。
// 动画弹窗由 useHeightTransition 负责同一件事。
const scrollRef = ref(null)
let scrollObserver = null
let scrollMeasureFrame = 0
let scrollMeasureTimer = 0

function stopScrollMeasure() {
  clearTimeout(scrollMeasureTimer)
  if (scrollMeasureFrame && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(scrollMeasureFrame)
  }
  scrollMeasureFrame = 0
  if (typeof window !== 'undefined') window.removeEventListener('resize', scheduleScrollMeasure)
  scrollObserver?.disconnect()
  scrollObserver = null
}

function measureScrollable() {
  if (props.animated || !props.contentScrollable) return
  const root = scrollRef.value?.$el
  const contentEl = root?.parentElement
  const cardEl = contentEl?.parentElement
  if (!cardEl) return
  const cardStyle = getComputedStyle(cardEl)
  const maxHeight = parseFloat(cardStyle.maxHeight)
  if (!Number.isFinite(maxHeight) || maxHeight <= 0) return
  let occupied = 0
  for (const child of cardEl.children) {
    if (child !== contentEl) occupied += child.offsetHeight
  }
  const contentStyle = getComputedStyle(contentEl)
  occupied +=
    (parseFloat(cardStyle.paddingTop) || 0) +
    (parseFloat(cardStyle.paddingBottom) || 0) +
    (parseFloat(cardStyle.borderTopWidth) || 0) +
    (parseFloat(cardStyle.borderBottomWidth) || 0) +
    (parseFloat(contentStyle.paddingTop) || 0) +
    (parseFloat(contentStyle.paddingBottom) || 0) +
    (parseFloat(contentStyle.borderTopWidth) || 0) +
    (parseFloat(contentStyle.borderBottomWidth) || 0)
  // 先去掉上一轮写入的值，读到 CSS 兜底高度再取较小值，避免把原本正常的滚动区撑高
  cardEl.style.removeProperty('--app-modal-content-max-height')
  // NScrollbar 是多根组件，$el 可能是片段锚点而不是滚动容器本身，按类名从内容区取真实节点
  const scrollEl = contentEl.querySelector('.app-modal-scroll')
  const fallback = scrollEl ? parseFloat(getComputedStyle(scrollEl).maxHeight) : NaN
  const available = Math.max(0, maxHeight - occupied)
  const limit = Number.isFinite(fallback) ? Math.min(available, fallback) : available
  cardEl.style.setProperty('--app-modal-content-max-height', `${limit}px`)
}

function scheduleScrollMeasure() {
  if (scrollMeasureFrame) return
  scrollMeasureFrame = requestAnimationFrame(() => {
    scrollMeasureFrame = 0
    measureScrollable()
  })
}

function startScrollMeasure() {
  if (typeof window === 'undefined') return
  stopScrollMeasure()
  measureScrollable()
  const root = scrollRef.value?.$el
  const contentEl = root?.parentElement
  const cardEl = contentEl?.parentElement
  if (!cardEl) return
  window.addEventListener('resize', scheduleScrollMeasure)
  if (typeof ResizeObserver !== 'undefined') {
    scrollObserver = new ResizeObserver(scheduleScrollMeasure)
    for (const child of cardEl.children) {
      if (child !== contentEl) scrollObserver.observe(child)
    }
  }
}

watch(() => props.show, async (visible) => {
  if (!visible) {
    stopScrollMeasure()
    return
  }
  if (props.animated || !props.contentScrollable) return
  await nextTick()
  clearTimeout(scrollMeasureTimer)
  // NModal 显示后才挂载卡片 DOM，再等一拍确保能测到标题栏与页脚
  scrollMeasureTimer = setTimeout(startScrollMeasure, 0)
}, { immediate: true })

function handleModalScroll() {
  scrollbarActive.value = true
  if (scrollbarHideTimer) clearTimeout(scrollbarHideTimer)
  scrollbarHideTimer = setTimeout(() => {
    scrollbarActive.value = false
    scrollbarHideTimer = null
  }, 700)
}

onBeforeUnmount(() => {
  if (scrollbarHideTimer) clearTimeout(scrollbarHideTimer)
  stopScrollMeasure()
})
useHeightTransition({ show: toRef(props, 'show'), inner: animInner, wrap: animWrap })

// @close 的返回值决定 Naive 是否真的关闭，必须原样传回去
function handleClose() {
  if (props.beforeClose) return props.beforeClose()
  emit('close')
}

// NCard 的 header 规则是「有 title 属性就忽略 header 插槽」，所以标题与说明
// 一起做成渲染函数交给 title，说明才会跟着标题出现在头部而不是内容区。
const headTitle = computed(() => {
  if (!props.description) return props.title
  return () =>
    h('div', { class: 'app-modal-head' }, [
      h('span', { class: 'app-modal-title' }, props.title),
      h('p', { class: 'app-modal-desc' }, props.description),
    ])
})

const modalStyle = computed(() => ({
  maxWidth: typeof props.maxWidth === 'number' ? `${props.maxWidth}px` : props.maxWidth,
  width: 'calc(100% - 32px)',
  maxHeight: isCompact.value ? 'calc(100vh - 120px)' : `calc(100vh - ${props.maxHeightOffset}px)`,
  borderRadius: 'var(--radius-2xl)',
}))
</script>

<template>
  <!-- 毛玻璃遮罩：NModal 自带遮罩的 background-color 是写死的，改不了，
       所以额外叠一层。遮罩层级始终比模态框低 10，能盖住抽屉又不会盖住弹窗本身 -->
  <Teleport to="body">
    <Transition name="app-modal-blur">
      <div v-if="show && blurMask" class="app-modal-blur" :style="{ zIndex: modalZIndex - 10 }" />
    </Transition>
  </Teleport>

  <NModal
    v-bind="$attrs"
    :show="show"
    :z-index="modalZIndex"
    preset="card"
    :class="['app-modal', contentScrollable ? 'app-modal--scrollable' : '']"
    :title="headTitle"
    :style="modalStyle"
    :segmented="segmented"
    :bordered="bordered"
    :closable="closable"
    :mask-closable="maskClosable"
    :close-on-esc="closeOnEsc"
    :auto-focus="autoFocus"
    @update:show="emit('update:show', $event)"
    @close="handleClose"
    @esc="emit('esc')"
    @after-enter="emit('after-enter')"
    @after-leave="emit('after-leave')"
  >
    <div v-if="animated" ref="animWrap" class="app-modal-anim">
      <div ref="animInner">
        <NScrollbar
          ref="scrollRef"
          v-if="contentScrollable"
          class="app-modal-scroll"
          :class="{ 'app-modal-scroll--active': scrollbarActive }"
          trigger="none"
          @scroll="handleModalScroll"
        >
          <div class="app-modal-scroll-content"><slot /></div>
        </NScrollbar>
        <slot v-else />
      </div>
    </div>
    <NScrollbar
      ref="scrollRef"
      v-else-if="contentScrollable"
      class="app-modal-scroll"
      :class="{ 'app-modal-scroll--active': scrollbarActive }"
      trigger="none"
      @scroll="handleModalScroll"
    >
      <div class="app-modal-scroll-content"><slot /></div>
    </NScrollbar>
    <slot v-else />

    <template #footer>
      <slot name="footer">
        <div v-if="actions" class="app-modal-actions">
          <AppButton
            v-for="(action, i) in actions"
            :key="i"
            :variant="
              action.variant === 'fill' || action.variant === 'danger'
                ? 'solid'
                : action.variant || 'outline'
            "
            :tone="action.variant === 'danger' || action.tone === 'danger' ? 'danger' : 'default'"
            :size="action.size || 'md'"
            :icon="action.icon || null"
            :icon-only="!!action.iconOnly"
            :label="action.label || (action.iconOnly ? action.text : '')"
            :loading="!!action.loading"
            :disabled="!!action.disabled"
            @click="action.onClick"
          >
            {{ action.text }}
          </AppButton>
        </div>
      </slot>
    </template>
  </NModal>
</template>

<style>
/* 类名落在 NCard 上（NModal 会把 $attrs.class 合并过去），
   半径走 token，平滑曲率下自动放大，不需要各处再写 @supports */
.app-modal {
  border-radius: var(--radius-2xl);
  /* 内容滚动区的高度上限；动画弹窗会由 useHeightTransition 实测后以内联变量覆盖，
     这里是非动画弹窗的兜底值 */
  --app-modal-content-max-height: calc(100vh - 208px);
}

/* 自己管理滚动，避免 NModal/NCard 的 content-scrollable 在组件边界传 VNode 插槽时反复告警 */
/* 滚动容器铺满卡片内容区，内边距移到滚动内容里，滚动条轨道才能贴住模态框边缘 */
.app-modal--scrollable > .n-card-content {
  padding: 0;
}

.app-modal--scrollable.n-card--content-segmented > .n-card-content {
  padding-top: 0;
}

.app-modal-scroll {
  width: 100%;
  max-height: var(--app-modal-content-max-height);
}

.app-modal-scroll .n-scrollbar {
  max-height: inherit;
}

@media (width <= 640px) {
  /* 紧凑模态框本身会多留 120px 上下边距，内容高度要同步让出头/尾空间 */
  .app-modal {
    --app-modal-content-max-height: calc(100vh - 280px);
  }
}

.app-modal-scroll-content {
  padding: 0 var(--n-padding-left, 24px) var(--n-padding-bottom, 20px);
}

.app-modal--scrollable.n-card--content-segmented .app-modal-scroll-content {
  padding-top: var(--n-padding-bottom, 20px);
}

.app-modal-scroll .n-scrollbar-rail__scrollbar {
  opacity: 0;
  transition: opacity 160ms var(--n-bezier, ease);
}

.app-modal-scroll:hover .n-scrollbar-rail__scrollbar,
.app-modal-scroll--active .n-scrollbar-rail__scrollbar {
  opacity: 1;
}

/* 高度过渡容器：外层高度由 useHeightTransition 接管，内层高度自适应 */
.app-modal-anim {
  overflow: hidden;
  transition: height 260ms cubic-bezier(0.4, 0, 0.2, 1);
}

.app-modal-blur {
  position: fixed;
  inset: 0;
  z-index: var(--z-blur-mask);
  background: var(--mask-blur);
  -webkit-backdrop-filter: blur(4px);
  backdrop-filter: blur(4px);
  pointer-events: none;
}

.app-modal-blur-enter-active,
.app-modal-blur-leave-active {
  transition: opacity 0.3s ease;
}

.app-modal-blur-enter-from,
.app-modal-blur-leave-to {
  opacity: 0;
}

.app-modal-head {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.app-modal-title {
  color: var(--foreground);
  font-size: 1rem;
  font-weight: 600;
}

.app-modal-desc {
  margin: 0;
  color: var(--muted-foreground);
  font-size: 0.8125rem;
  line-height: 1.5;
}

.app-modal-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 10px;
  padding-top: 8px;
}
</style>
