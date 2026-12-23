<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = defineProps({
  modelValue: { type: String, default: '' },
  /** 父级按需加载的 highlight.js 实例；未就绪或超出上限时退化为纯文本 */
  hljs: { type: Object, default: null },
  language: { type: String, default: 'javascript' },
  inputProps: { type: Object, default: () => ({}) },
  minRows: { type: Number, default: 8 },
  maxRows: { type: Number, default: 18 },
  status: { type: String, default: undefined },
})
const emit = defineEmits(['update:modelValue'])

/** 超过该长度的高亮会阻塞输入，改走防抖并在等待期间显示输入框原生文本 */
const SYNC_HIGHLIGHT_LIMIT = 8 * 1024
/** highlight.js 对超大源码的耗时和 DOM 体积都不可接受，超出后保持纯文本 */
const MAX_HIGHLIGHT_CHARS = 64 * 1024
const HIGHLIGHT_DEBOUNCE_MS = 140

const wrapperRef = ref(null)
const textareaRef = ref(null)
const preRef = ref(null)
const composing = ref(false)
const plainMode = ref(true)
const highlighted = ref('')
let highlightTimer = 0
let resizeFrame = 0
let observer = null
let lastWidth = 0

function escapeHtml(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

function computeHighlight() {
  const text = props.modelValue || ''
  if (!text || !props.hljs || text.length > MAX_HIGHLIGHT_CHARS) {
    return text ? escapeHtml(text) : ''
  }
  try {
    const result = props.hljs.highlight(text, {
      language: props.language,
      ignoreIllegals: true,
    }).value
    // 末尾补一个换行，保证 pre 的滚动高度不小于 textarea（内容以换行结尾时尤其明显）
    return `${result}\n`
  } catch {
    return escapeHtml(text)
  }
}

function refreshHighlight() {
  clearTimeout(highlightTimer)
  highlightTimer = 0
  if (composing.value) return
  const text = props.modelValue || ''
  if (!text || !props.hljs || text.length > MAX_HIGHLIGHT_CHARS) {
    highlighted.value = ''
    plainMode.value = true
    return
  }
  if (text.length <= SYNC_HIGHLIGHT_LIMIT) {
    highlighted.value = computeHighlight()
    plainMode.value = false
    return
  }
  // 大文本在停止输入前显示输入框原生文本，不逐键重建高亮 DOM 或强制布局
  plainMode.value = true
  highlightTimer = setTimeout(() => {
    highlightTimer = 0
    highlighted.value = computeHighlight()
    plainMode.value = false
    nextTick(resize)
  }, HIGHLIGHT_DEBOUNCE_MS)
}

function syncOverlay() {
  const textarea = textareaRef.value
  const pre = preRef.value
  if (!textarea || !pre || plainMode.value || composing.value) return
  pre.style.width = `${textarea.clientWidth}px`
  pre.style.height = `${textarea.clientHeight}px`
  pre.scrollTop = textarea.scrollTop
  pre.scrollLeft = textarea.scrollLeft
}

function resize() {
  const ta = textareaRef.value
  if (!ta) return
  ta.style.height = 'auto'
  const style = getComputedStyle(ta)
  const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5 || 18
  const paddingY = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0)
  const minHeight = lineHeight * props.minRows + paddingY
  const maxHeight = lineHeight * props.maxRows + paddingY
  const contentHeight = ta.scrollHeight
  const height = Math.min(maxHeight, Math.max(minHeight, contentHeight))
  ta.style.height = `${height}px`
  ta.style.overflowY = contentHeight > maxHeight + 1 ? 'auto' : 'hidden'
  syncOverlay()
}

function scheduleResize() {
  if (resizeFrame) return
  resizeFrame = requestAnimationFrame(() => {
    resizeFrame = 0
    resize()
  })
}

function onInput(event) {
  emit('update:modelValue', event.target.value)
}

function onScroll() {
  const textarea = textareaRef.value
  const pre = preRef.value
  if (!textarea || !pre || plainMode.value || composing.value) return
  pre.scrollTop = textarea.scrollTop
  pre.scrollLeft = textarea.scrollLeft
}

function onCompositionStart() {
  composing.value = true
  clearTimeout(highlightTimer)
  highlightTimer = 0
}

function onCompositionEnd() {
  composing.value = false
  refreshHighlight()
  nextTick(resize)
}

watch(
  () => [props.modelValue, props.hljs, props.language],
  () => {
    refreshHighlight()
    nextTick(resize)
  },
  { immediate: true },
)

onMounted(() => {
  nextTick(() => {
    resize()
    const wrapper = wrapperRef.value
    lastWidth = wrapper?.clientWidth || 0
    if (wrapper && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(([entry]) => {
        const width = entry?.contentRect?.width || 0
        if (Math.abs(width - lastWidth) < 0.5) return
        lastWidth = width
        scheduleResize()
      })
      observer.observe(wrapper)
    }
  })
})

onBeforeUnmount(() => {
  clearTimeout(highlightTimer)
  if (resizeFrame) cancelAnimationFrame(resizeFrame)
  observer?.disconnect()
  observer = null
})
</script>

<template>
  <div
    ref="wrapperRef"
    class="code-textarea"
    :class="{
      'code-textarea--error': status === 'error',
      'code-textarea--composing': composing,
      'code-textarea--plain': plainMode || composing,
    }"
  >
    <pre ref="preRef" class="code-textarea__highlight" aria-hidden="true"><code class="hljs" v-html="highlighted" /></pre>
    <textarea
      ref="textareaRef"
      class="code-textarea__input"
      :value="modelValue"
      :rows="minRows"
      v-bind="inputProps"
      spellcheck="false"
      autocomplete="off"
      autocapitalize="off"
      :wrap="'soft'"
      @input="onInput"
      @scroll="onScroll"
      @compositionstart="onCompositionStart"
      @compositionend="onCompositionEnd"
    />
  </div>
</template>

<style scoped>
.code-textarea {
  position: relative;
  box-sizing: border-box;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--input-background);
  transition: border-color 0.3s ease, background-color 0.4s ease;
}
.code-textarea:hover { border-color: var(--muted-foreground); }
.code-textarea:focus-within { border-color: var(--foreground); }
.code-textarea--error,
.code-textarea--error:hover,
.code-textarea--error:focus-within { border-color: var(--destructive); }

.code-textarea__highlight,
.code-textarea__input {
  box-sizing: border-box;
  margin: 0;
  padding: 6.5px 12px;
  font-family: 'Cascadia Code', 'Fira Code', 'SF Mono', Consolas, monospace;
  font-size: 0.78rem;
  font-weight: 400;
  line-height: 1.5;
  letter-spacing: normal;
  tab-size: 2;
  white-space: pre-wrap;
  overflow-wrap: break-word;
  word-break: normal;
}
.code-textarea__highlight {
  position: absolute;
  top: 0;
  left: 0;
  overflow: hidden;
  color: var(--foreground);
  background: transparent;
  pointer-events: none;
}
.code-textarea__highlight code {
  padding: 0;
  font: inherit;
  color: inherit;
  background: transparent;
}
.code-textarea__input {
  position: relative;
  z-index: 1;
  display: block;
  width: 100%;
  min-height: 0;
  border: 0;
  outline: none;
  resize: none;
  background: transparent;
  color: transparent;
  caret-color: var(--foreground);
  overflow-x: hidden;
  overflow-y: hidden;
}
.code-textarea__input::selection {
  background: color-mix(in srgb, var(--primary) 22%, transparent);
  color: transparent;
}
.code-textarea--composing .code-textarea__highlight,
.code-textarea--plain .code-textarea__highlight { visibility: hidden; }
.code-textarea--composing .code-textarea__input,
.code-textarea--plain .code-textarea__input { color: var(--foreground); }

/* 与 MarkdownRenderer 的代码高亮共用同一组语义色，避免出现两套配色 */
.code-textarea__highlight :deep(.hljs-comment),
.code-textarea__highlight :deep(.hljs-quote) {
  color: var(--syntax-comment);
  font-style: italic;
}
.code-textarea__highlight :deep(.hljs-keyword),
.code-textarea__highlight :deep(.hljs-doctag),
.code-textarea__highlight :deep(.hljs-formula) {
  color: var(--syntax-keyword);
  font-weight: 600;
}
.code-textarea__highlight :deep(.hljs-section),
.code-textarea__highlight :deep(.hljs-name),
.code-textarea__highlight :deep(.hljs-selector-tag),
.code-textarea__highlight :deep(.hljs-deletion),
.code-textarea__highlight :deep(.hljs-subst) {
  color: var(--syntax-tag);
}
.code-textarea__highlight :deep(.hljs-literal) { color: var(--syntax-literal); }
.code-textarea__highlight :deep(.hljs-string),
.code-textarea__highlight :deep(.hljs-regexp),
.code-textarea__highlight :deep(.hljs-addition),
.code-textarea__highlight :deep(.hljs-attribute),
.code-textarea__highlight :deep(.hljs-meta-string) {
  color: var(--syntax-string);
}
.code-textarea__highlight :deep(.hljs-built_in),
.code-textarea__highlight :deep(.hljs-class .hljs-title) {
  color: var(--syntax-builtin);
}
.code-textarea__highlight :deep(.hljs-attr),
.code-textarea__highlight :deep(.hljs-variable),
.code-textarea__highlight :deep(.hljs-template-variable),
.code-textarea__highlight :deep(.hljs-type),
.code-textarea__highlight :deep(.hljs-selector-class),
.code-textarea__highlight :deep(.hljs-selector-attr),
.code-textarea__highlight :deep(.hljs-selector-pseudo),
.code-textarea__highlight :deep(.hljs-number) {
  color: var(--syntax-attr);
}
.code-textarea__highlight :deep(.hljs-symbol),
.code-textarea__highlight :deep(.hljs-bullet),
.code-textarea__highlight :deep(.hljs-link),
.code-textarea__highlight :deep(.hljs-meta),
.code-textarea__highlight :deep(.hljs-selector-id),
.code-textarea__highlight :deep(.hljs-title) {
  color: var(--syntax-title);
}
.code-textarea__highlight :deep(.hljs-emphasis) { font-style: italic; }
.code-textarea__highlight :deep(.hljs-strong) { font-weight: 600; }
</style>
