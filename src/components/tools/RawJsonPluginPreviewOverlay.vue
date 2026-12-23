<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { langRevision, lookupTranslate } from '../../composables/useRawJsonLang.js'
import { simulator } from '../../composables/useRawJsonSimulator.js'
import { buildPluginPreview } from '../../utils/pluginPreviewRender.js'

/**
 * 发现页与已安装页的插件预览浮层。
 *
 * 位置/宽高由 rAF 直接写 transform 与尺寸，移动阶段不触发 Vue 更新与内容重排；
 * 切卡时保留浮层并以内容淡入淡出、宽高与位置过渡衔接；悬停离开卡片有短暂宽限，
 * 点击其他区域、切页或关闭抽屉立即销毁。
 */
const props = defineProps({
  /** 可预览卡片的来源：{ id: 'market:...' | 'installed:...', preview } */
  sources: { type: Array, default: () => [] },
  enabled: { type: Boolean, default: false },
  /** 当前页签：切换页签时清掉预览 */
  tab: { type: String, default: '' },
})

const HOVER_GRACE_MS = 120
const FOLLOW_EASE = 0.2
const LAYER_CLEANUP_MS = 170

const rootRef = ref(null)
const measureRef = ref(null)
const shown = ref(false)
const layers = ref([])
const measureHtml = ref('')

let bound = false
let rafId = 0
let lastTick = 0
let syncToken = 0
let layerSeq = 0
let layerTimer = 0
let graceTimer = 0

let activeKey = ''
let targetW = 0
let targetH = 0
let curX = 0
let curY = 0
let curW = 0
let curH = 0
let lastW = -1
let lastH = -1

let hoverState = null
let clickState = null
const hoverCursor = { x: 0, y: 0 }
const lastPointer = { x: 0, y: 0, key: '' }

const previews = computed(() => {
  void langRevision.value
  const map = new Map()
  for (const item of props.sources || []) {
    const key = item?.id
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

function activeState() {
  return hoverState || clickState
}

function activeAnchor() {
  if (hoverState) return hoverCursor
  if (clickState) return { x: clickState.anchorX, y: clickState.anchorY }
  return { x: 0, y: 0 }
}

function cardPreviewId(target) {
  if (!(target instanceof Element)) return ''
  const card = target.closest('.plugin-card')
  if (!card) return ''
  return card.dataset.previewId || ''
}

function isInteractiveTarget(target) {
  return target instanceof Element && Boolean(target.closest(
    'button, a, input, textarea, select, label, [role="button"], [role="switch"], [role="menuitem"], [contenteditable="true"]',
  ))
}

function resolvePosition(anchorX, anchorY, width, height) {
  const gap = 16
  const margin = 8
  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1024
  const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 768
  let left = anchorX + gap
  let top = anchorY + gap
  if (width) {
    if (left + width > viewportWidth - margin) left = anchorX - width - gap
    left = Math.max(margin, Math.min(left, Math.max(margin, viewportWidth - margin - width)))
  }
  if (height) {
    if (top + height > viewportHeight - margin) top = anchorY - height - gap
    top = Math.max(margin, Math.min(top, Math.max(margin, viewportHeight - margin - height)))
  }
  return { x: left, y: top }
}

function applyRootStyles(force = false) {
  const el = rootRef.value
  if (!el) return
  el.style.transform = `translate3d(${curX}px, ${curY}px, 0)`
  if (force || Math.abs(curW - lastW) > 0.01) {
    el.style.width = `${curW}px`
    lastW = curW
  }
  if (force || Math.abs(curH - lastH) > 0.01) {
    el.style.height = `${curH}px`
    lastH = curH
  }
}

function requestTick() {
  if (rafId || !shown.value || !targetW || !activeState()) return
  lastTick = 0
  rafId = requestAnimationFrame(tick)
}

function tick(now) {
  rafId = 0
  if (!shown.value || !targetW || !activeState()) {
    lastTick = 0
    return
  }
  const anchor = activeAnchor()
  const target = resolvePosition(anchor.x, anchor.y, targetW, targetH)
  const delta = lastTick ? Math.min(50, Math.max(8, now - lastTick)) : 16.67
  lastTick = now
  const factor = 1 - Math.pow(1 - FOLLOW_EASE, delta / 16.67)
  curX += (target.x - curX) * factor
  curY += (target.y - curY) * factor
  curW += (targetW - curW) * factor
  curH += (targetH - curH) * factor
  const settled = Math.abs(target.x - curX) < 0.35
    && Math.abs(target.y - curY) < 0.35
    && Math.abs(targetW - curW) < 0.35
    && Math.abs(targetH - curH) < 0.35
  if (settled) {
    curX = target.x
    curY = target.y
    curW = targetW
    curH = targetH
    lastTick = 0
    applyRootStyles(true)
    return
  }
  applyRootStyles()
  rafId = requestAnimationFrame(tick)
}

function measureBox() {
  const el = measureRef.value
  if (!el) return { width: 1, height: 1 }
  const rect = el.getBoundingClientRect()
  return {
    width: Math.max(1, Math.ceil(rect.width)),
    height: Math.max(1, Math.ceil(rect.height)),
  }
}

function switchLayers(html, width) {
  const current = layers.value.find(layer => layer.state === 'active' || layer.state === 'entering')
  const next = []
  if (current) next.push({ ...current, state: 'leaving', animation: 'leaving' })
  next.push({ id: ++layerSeq, html, width, state: 'entering', animation: 'entering' })
  layers.value = next
  clearTimeout(layerTimer)
  layerTimer = setTimeout(() => {
    layerTimer = 0
    const active = layers.value.find(layer => layer.state === 'entering')
    layers.value = active ? [{ ...active, state: 'active', animation: '' }] : []
  }, LAYER_CLEANUP_MS)
}

async function syncActive() {
  const token = ++syncToken
  const active = activeState()
  if (!active) {
    hideOverlay()
    return
  }
  if (shown.value && activeKey === active.key) {
    requestTick()
    return
  }
  measureHtml.value = active.html
  await nextTick()
  if (token !== syncToken) return
  const size = measureBox()
  if (token !== syncToken) return
  activeKey = active.key
  targetW = size.width
  targetH = size.height
  if (!shown.value) {
    layers.value = [{
      id: ++layerSeq,
      html: active.html,
      width: size.width,
      state: 'active',
      animation: '',
    }]
    const anchor = activeAnchor()
    const pos = resolvePosition(anchor.x, anchor.y, size.width, size.height)
    curX = pos.x
    curY = pos.y
    curW = size.width
    curH = size.height
    lastW = curW
    lastH = curH
    applyRootStyles(true)
    shown.value = true
    return
  }
  switchLayers(active.html, size.width)
  requestTick()
}

function hideOverlay() {
  syncToken += 1
  cancelGrace()
  clearTimeout(layerTimer)
  layerTimer = 0
  if (rafId) cancelAnimationFrame(rafId)
  rafId = 0
  lastTick = 0
  shown.value = false
  layers.value = []
  measureHtml.value = ''
  activeKey = ''
  targetW = 0
  targetH = 0
  lastW = -1
  lastH = -1
  hoverState = null
  clickState = null
}

function cancelGrace() {
  if (graceTimer) clearTimeout(graceTimer)
  graceTimer = 0
}

function scheduleGrace() {
  if (graceTimer) return
  graceTimer = setTimeout(() => {
    graceTimer = 0
    if (hoverState) {
      hoverState = null
      void syncActive()
    }
  }, HOVER_GRACE_MS)
}

function setHover(key, x, y) {
  hoverCursor.x = x
  hoverCursor.y = y
  cancelGrace()
  const html = previews.value.get(key)
  if (!html) return
  if (!hoverState || hoverState.key !== key) {
    hoverState = { key, html }
    void syncActive()
    return
  }
  requestTick()
}

function stopHoverNow() {
  cancelGrace()
  if (!hoverState) return
  hoverState = null
  void syncActive()
}

function clearPreview() {
  cancelGrace()
  hoverState = null
  clickState = null
  void syncActive()
}

function onPointerMove(event) {
  if (!props.enabled) return
  if (event.pointerType === 'touch') return
  const key = cardPreviewId(event.target)
  lastPointer.x = event.clientX
  lastPointer.y = event.clientY
  lastPointer.key = key
  if (!event.shiftKey) {
    if (hoverState) stopHoverNow()
    return
  }
  if (key && previews.value.has(key)) {
    setHover(key, event.clientX, event.clientY)
    return
  }
  if (hoverState) {
    hoverCursor.x = event.clientX
    hoverCursor.y = event.clientY
    requestTick()
    scheduleGrace()
  }
}

function onKeyDown(event) {
  if (!props.enabled || event.key !== 'Shift') return
  if (lastPointer.key && previews.value.has(lastPointer.key)) {
    setHover(lastPointer.key, lastPointer.x, lastPointer.y)
  }
}

function onKeyUp(event) {
  if (event.key === 'Shift') stopHoverNow()
}

function onPointerDown(event) {
  if (!props.enabled) return
  const key = cardPreviewId(event.target)
  if (event.button !== 0 || !key || isInteractiveTarget(event.target)) {
    if (hoverState || clickState) clearPreview()
  }
}

function onClick(event) {
  if (!props.enabled) return
  const key = cardPreviewId(event.target)
  if (!key || isInteractiveTarget(event.target) || !previews.value.has(key)) {
    if (hoverState || clickState) clearPreview()
    return
  }
  cancelGrace()
  hoverState = null
  clickState = {
    key,
    html: previews.value.get(key),
    anchorX: event.clientX,
    anchorY: event.clientY,
  }
  void syncActive()
}

function onFocusIn(event) {
  const target = event.target
  if (target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"]')) {
    stopHoverNow()
  }
}

function onViewportResize() {
  if (!shown.value || !activeState()) return
  const size = measureBox()
  if (size.width > 1) {
    targetW = size.width
    targetH = size.height
  }
  requestTick()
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
  window.addEventListener('resize', onViewportResize)
  window.addEventListener('blur', stopHoverNow)
  document.documentElement.addEventListener('pointerleave', stopHoverNow)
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
  window.removeEventListener('resize', onViewportResize)
  window.removeEventListener('blur', stopHoverNow)
  document.documentElement.removeEventListener('pointerleave', stopHoverNow)
}

watch(
  () => props.enabled,
  (enabled) => {
    if (enabled) {
      bind()
      return
    }
    unbind()
    clearPreview()
  },
)

watch(
  () => props.tab,
  () => {
    clearPreview()
  },
)

onMounted(() => {
  if (props.enabled) bind()
})

onBeforeUnmount(() => {
  unbind()
  hideOverlay()
})
</script>

<template>
  <Teleport to="body">
    <div
      ref="rootRef"
      v-show="shown"
      class="plugin-preview-float"
      aria-hidden="true"
    >
      <div
        v-for="layer in layers"
        :key="layer.id"
        class="plugin-preview-float-layer"
        :class="{
          'is-entering': layer.animation === 'entering',
          'is-leaving': layer.animation === 'leaving',
        }"
        :style="{ width: `${layer.width}px` }"
      >
        <div class="plugin-preview-float-content mcfc" v-html="layer.html" />
      </div>
    </div>
    <div ref="measureRef" class="plugin-preview-measure" aria-hidden="true">
      <div class="plugin-preview-float-content mcfc" v-html="measureHtml" />
    </div>
  </Teleport>
</template>

<style scoped>
/* stylelint-disable declaration-property-value-disallowed-list --
   浮层是游戏聊天预览：固定深色半透明底保证 MC 字色可读，与 RawJsonPreviewBox 一致；
   预览文字本身不加透明度。 */
.plugin-preview-float {
  position: fixed;
  top: 0;
  left: 0;
  z-index: 2200;
  max-width: min(380px, calc(100vw - 16px));
  max-height: min(60vh, 440px);
  overflow: hidden;
  border-radius: var(--radius-lg);
  background: color-mix(in srgb, #101012 74%, transparent);
  pointer-events: none;
  will-change: transform;
  contain: layout paint style;
  transition: none;
  animation: none;
}
/* stylelint-enable declaration-property-value-disallowed-list */

.plugin-preview-float-layer {
  position: absolute;
  top: 0;
  left: 0;
  will-change: opacity;
}
.plugin-preview-float-layer.is-entering {
  animation: plugin-preview-layer-in 120ms ease-out both;
}
.plugin-preview-float-layer.is-leaving {
  animation: plugin-preview-layer-out 110ms ease-in both;
}
.plugin-preview-float-content {
  box-sizing: border-box;
  width: auto;
  padding: 14px 16px;
  font-size: 14px;
  line-height: 1.25;
  text-align: left;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--foreground);
}
.plugin-preview-float-layer .plugin-preview-float-content {
  width: 100%;
}

.plugin-preview-measure {
  position: fixed;
  top: 0;
  left: -10000px;
  z-index: -1;
  width: max-content;
  max-width: min(380px, calc(100vw - 16px));
  max-height: min(60vh, 440px);
  overflow: hidden;
  visibility: hidden;
  pointer-events: none;
}

@keyframes plugin-preview-layer-in {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes plugin-preview-layer-out {
  from { opacity: 1; }
  to { opacity: 0; }
}
</style>
