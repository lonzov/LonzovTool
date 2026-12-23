<script setup>
import { computed } from 'vue'
import RawJsonPreviewBox from './RawJsonPreviewBox.vue'
import { langRevision, lookupTranslate } from '../../composables/useRawJsonLang.js'
import { simulator } from '../../composables/useRawJsonSimulator.js'
import { buildPluginPreview } from '../../utils/pluginPreviewRender.js'

const props = defineProps({
  raw: { type: String, default: '' },
  /** stage：审核/详情里的完整游戏预览框；float：发现页悬浮卡片内的紧凑内容 */
  variant: { type: String, default: 'stage' },
  emptyText: { type: String, default: '未配置预览' },
  /** 调用方已确定无法读取预览（如审核编辑中的清单 JSON 不合法） */
  overrideError: { type: String, default: '' },
})

const built = computed(() => {
  // 语言包与模拟器变化时重新渲染
  void langRevision.value
  if (props.overrideError) {
    return { ok: false, empty: false, error: props.overrideError, html: '' }
  }
  return buildPluginPreview(props.raw, {
    lookup: lookupTranslate,
    simulator: simulator.value,
  })
})
</script>

<template>
  <template v-if="variant === 'float'">
    <div v-if="built.ok" class="pp-float mcfc" v-html="built.html" />
  </template>
  <template v-else>
    <RawJsonPreviewBox v-if="built.ok" :html="built.html" :zoomable="false" />
    <p v-else-if="built.empty" class="pp-empty">{{ emptyText }}</p>
    <p v-else class="pp-error" role="alert">
      <span class="pp-error-dot" aria-hidden="true" />
      <span>预览不规范：{{ built.error }}</span>
    </p>
  </template>
</template>

<style scoped>
.pp-float {
  display: block;
  max-width: 100%;
  font-size: 14px;
  line-height: 1.25;
  text-align: left;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--foreground);
}
.pp-empty {
  margin: 0;
  font-size: 0.875rem;
  line-height: 1.6;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
.pp-error {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 0;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--destructive) 32%, var(--border));
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--destructive) 8%, var(--background));
  font-size: 0.875rem;
  line-height: 1.6;
  color: var(--destructive);
  overflow-wrap: anywhere;
}
.pp-error-dot {
  flex: none;
  width: 6px;
  height: 6px;
  margin-top: 7px;
  border-radius: var(--radius-full);
  corner-shape: round;
  background: currentColor;
}
</style>
