<script setup>
import { computed, onMounted, ref, shallowRef } from 'vue'
import { jsonOutput } from '../../composables/useRawJsonEditor.js'
import AppScrollbar from '../ui/AppScrollbar.vue'
import RawJsonCard from './RawJsonCard.vue'
import RawJsonFormatToggle from './RawJsonFormatToggle.vue'
import RawJsonPreviewBox from './RawJsonPreviewBox.vue'

defineProps({
  /**
   * JSON 模式下 JSON 已经占着大预览区，这里让位给游戏渲染。
   * 桌面端两块内容同屏可见，调用方不传。
   */
  swapJson: { type: Boolean, default: false },
  /** 桌面端分栏里撑满所在面板：文本区吃掉剩余高度，高度由分栏决定 */
  stretch: { type: Boolean, default: false },
})

const scroller = ref(null)
const highlighter = shallowRef(null)

function escapeHtml(text) {
  return text.replace(/[&<>]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[char]))
}

const highlightedJson = computed(() => {
  const text = jsonOutput.value
  if (!highlighter.value) return escapeHtml(text)
  try {
    return highlighter.value.highlight(text, { language: 'json' }).value
  } catch {
    return escapeHtml(text)
  }
})

// 高亮只在输出区挂载后异步拉取，highlight.js 与主界面分包，不阻塞编辑器首屏
onMounted(async () => {
  try {
    const [core, json] = await Promise.all([
      import('highlight.js/lib/core'),
      import('highlight.js/lib/languages/json'),
    ])
    core.default.registerLanguage('json', json.default)
    highlighter.value = core.default
  } catch {
    // 加载失败时保持纯文本输出，不影响选择和复制
  }
})
</script>

<template>
  <RawJsonCard :title="swapJson ? '游戏渲染' : 'JSON 输出'" :stretch="stretch">
    <template #actions>
      <RawJsonFormatToggle v-if="!swapJson" />
    </template>

    <RawJsonPreviewBox v-if="swapJson" />
    <div v-else class="json-body" :class="{ 'json-body--fill': stretch }">
      <pre
        ref="scroller"
        class="json-code"
        tabindex="0"
        role="region"
        aria-label="JSON 输出"
      ><code class="hljs" v-html="highlightedJson" /></pre>
      <AppScrollbar :target="scroller" />
    </div>
  </RawJsonCard>
</template>

<style scoped>
.json-body {
  position: relative;
  display: flex;
  height: 104px;
}
.json-body--fill {
  flex: 1;
  min-height: 0;
  height: auto;
}
.json-code {
  flex: 1;
  width: 100%;
  min-height: 0;
  margin: 0;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--muted);
  color: var(--foreground);
  font-family: 'Cascadia Code', 'Fira Code', 'SF Mono', Consolas, monospace;
  font-size: 13px;
  line-height: 1.75;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  scrollbar-width: none;
  transition: border-color 0.4s ease, background-color 0.4s ease, color 0.4s ease;
}
/* 浏览器给 code 的 UA 字体是通用 monospace，不继承 pre 的字体栈；显式继承才能和文档代码块一致 */
.json-code code {
  font-family: inherit;
  font-size: inherit;
  line-height: inherit;
}
.json-code::-webkit-scrollbar {
  display: none;
}
.json-code:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 1px;
}
/* 语法配色复用文档代码块的语义变量，深浅色切换自动跟随 */
.json-code :deep(.hljs-attr) { color: var(--syntax-attr); }
.json-code :deep(.hljs-string) { color: var(--syntax-string); }
.json-code :deep(.hljs-number) { color: var(--syntax-attr); }
.json-code :deep(.hljs-literal) { color: var(--syntax-literal); }
.json-code :deep(.hljs-punctuation) { color: var(--muted-foreground); }
</style>
