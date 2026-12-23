<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { langRevision, lookupTranslate } from '../../composables/useRawJsonLang.js'
import { simulator } from '../../composables/useRawJsonSimulator.js'
import { buildPluginPreview } from '../../utils/pluginPreviewRender.js'

/**
 * 发现页插件预览浮层：按住 Shift 跟随鼠标，或点击卡片后固定在触发位置；
 * 点击其他区域、切页或关闭抽屉即销毁，不带过渡动画。
 */
const props = defineProps({
  plugins: { type: Array, default: () => [] },
  enabled: { type: Boolean, default: false },
})

const hover = ref(null)
const click = ref(null)
const cardRef = ref(null)
const cardSize = ref({ width: 0, height: 0 })
const lastPointer = { x: 0, y: 0, key: '' }
let resizeObserver = null
let bound = false

const previews = computed(() => {
  void langRevision.value
  const map = new Map()
  for (const item of props.plugins || []) {
    const key = item?.plugin_key
    const raw = item?.preview
    if (!key || typeof raw !== 'string' || !raw.trim()) continue
    const built = buildPluginPreview(raw, {
      lookup: lookupTranslate,
      simulator: simulator.value,
    })
    if (built.ok) map.set(key, built.html)
  }
  return map
})

const activeTarget = computed(() => hover.value || click.value)
const activeEntry = computed(() => {
  const target = activeTarget.value
  if (!target) return null
  const html = previews.value.get(target.key)
  if (!html) return null
  return { key: target.key, x: target.x, y: target.y, html }
})

const floatStyle = computed(() => {
  const entry = activeEntry.value
  if (!entry) return {}
  const gap = 16
  const margin = 8
  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1024
  const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 768
  const { width, height } = cardSize.value
  let left = entry.x + gap
  let top = entry.y + gap
  if (width) {
    if (left + width > viewportWidth - margin) left = entry.x - width - gap
    left = Math.max(margin, Math.min(left, Math.max(margin, viewportWidth - margin - width)))
  }
  if (height) {
    if (top + height > viewportHeight - margin) top = entry.y - height - gap
    top = Math.max(margin, Math.min(top, Math.max(margin, viewportHeight - margin - height)))
  }
  return { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` }
})

function marketCardKey(target) {
  if (!(target instanceof Element)) return ''
  const card = target.closest('.plugin-card')
  if (!card || card.classList.contains('plugin-card--installed')) return ''
  return card.dataset.pluginKey || ''
}

function isInteractiveTarget(target) {
  return target instanceof Element && Boolean(target.closest(
    'button, a, input, textarea, select, label, [role="button"], [role="switch"], [role="menuitem"], [contenteditable="true"]',
  ))
}

function clearHover() {
  hover.value = null
  lastPointer.key = ''
}

function clearAll() {
  hover.value = null
  click.value = null
  lastPointer.key = ''
}

function onPointerMove(event) {
  if (!props.enabled) return
  if (event.pointerType === 'touch') return
  const key = marketCardKey(event.target)
  lastPointer.x = event.clientX
  lastPointer.y = event.clientY
  lastPointer.key = key
  if (key && event.shiftKey && previews.value.has(key)) {
    hover.value = { key, x: event.clientX, y: event.clientY }
  } else {
    hover.value = null
  }
}

function onKeyDown(event) {
  if (!props.enabled || event.key !== 'Shift') return
  if (lastPointer.key && previews.value.has(lastPointer.key)) {
    hover.value = { key: lastPointer.key, x: lastPointer.x, y: lastPointer.y }
  }
}

function onKeyUp(event) {
  if (event.key === 'Shift') hover.value = null
}

function onPointerDown(event) {
  if (!props.enabled) return
  const key = marketCardKey(event.target)
  if (!key) hover.value = null
  if (event.button !== 0) {
    hover.value = null
    click.value = null
    return
  }
  if (isInteractiveTarget(event.target)) {
    hover.value = null
    click.value = null
    return
  }
  if (click.value && (!key || key !== click.value.key)) click.value = null
}

function onClick(event) {
  if (!props.enabled) return
  const key = marketCardKey(event.target)
  if (!key || isInteractiveTarget(event.target) || !previews.value.has(key)) {
    if (!key || isInteractiveTarget(event.target)) hover.value = null
    click.value = null
    return
  }
  click.value = { key, x: event.clientX, y: event.clientY }
  hover.value = null
}

function onFocusIn(event) {
  const target = event.target
  if (target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"]')) {
    clearHover()
  }
}

function measureCard() {
  const el = cardRef.value
  if (!el) {
    cardSize.value = { width: 0, height: 0 }
    return
  }
  const rect = el.getBoundingClientRect()
  cardSize.value = { width: rect.width, height: rect.height }
}

function observeCard() {
  resizeObserver?.disconnect()
  resizeObserver = null
  const el = cardRef.value
  if (!el || typeof ResizeObserver === 'undefined') return
  resizeObserver = new ResizeObserver(measureCard)
  resizeObserver.observe(el)
  measureCard()
}

function bind() {
  if (bound || typeof window === 'undefined') return
  bound = true
  window.addEventListener('pointermove', onPointerMove, { passive: true })
  document.addEventListener('pointerdown', onPointerDown, true)
  document.addEventListener('click', onClick, true)
  document.addEventListener('keydown', onKeyDown)
  document.addEventListener('keyup', onKeyUp)
  document.addEventListener('focusin', onFocusIn)
  window.addEventListener('blur', clearHover)
  window.addEventListener('resize', measureCard)
  document.documentElement.addEventListener('pointerleave', clearHover)
}

function unbind() {
  if (!bound || typeof window === 'undefined') return
  bound = false
  window.removeEventListener('pointermove', onPointerMove)
  document.removeEventListener('pointerdown', onPointerDown, true)
  document.removeEventListener('click', onClick, true)
  document.removeEventListener('keydown', onKeyDown)
  document.removeEventListener('keyup', onKeyUp)
  document.removeEventListener('focusin', onFocusIn)
  window.removeEventListener('blur', clearHover)
  window.removeEventListener('resize', measureCard)
  document.documentElement.removeEventListener('pointerleave', clearHover)
}

watch(
  () => props.enabled,
  (enabled) => {
    if (enabled) bind()
    else {
      unbind()
      clearAll()
    }
  },
)

watch(
  () => activeEntry.value?.key || '',
  () => {
    cardSize.value = { width: 0, height: 0 }
    nextTick(observeCard)
  },
)

onMounted(() => {
  if (props.enabled) bind()
})

onBeforeUnmount(() => {
  unbind()
  resizeObserver?.disconnect()
  resizeObserver = null
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="activeEntry"
      ref="cardRef"
      class="plugin-preview-float"
      :style="floatStyle"
      aria-hidden="true"
    >
      <div class="plugin-preview-float-content mcfc" v-html="activeEntry.html" />
    </div>
  </Teleport>
</template>

<style scoped>
/* stylelint-disable declaration-property-value-disallowed-list --
   浮层是游戏聊天预览：固定深色半透明底保证 MC 字色可读，与 RawJsonPreviewBox 一致；
   描边保持不透明，预览文字本身不加透明度。 */
.plugin-preview-float {
  position: fixed;
  z-index: 2200;
  width: max-content;
  max-width: min(380px, calc(100vw - 16px));
  max-height: min(60vh, 440px);
  overflow: hidden;
  padding: 14px 16px;
  border: 1px solid #d4d4d4;
  border-radius: var(--radius-lg);
  background: color-mix(in srgb, #101012 74%, transparent);
  pointer-events: none;
  transition: none;
  animation: none;
}
/* stylelint-enable declaration-property-value-disallowed-list */
.plugin-preview-float-content {
  display: block;
  font-size: 14px;
  line-height: 1.25;
  text-align: left;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--foreground);
}
</style>
