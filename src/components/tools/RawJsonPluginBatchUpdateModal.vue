<script setup>
import { computed } from 'vue'
import { NIcon } from 'naive-ui'
import { PuzzlePiece24Filled } from '@vicons/fluent'
import AppButton from '../ui/AppButton.vue'
import AppModal from '../ui/AppModal.vue'
import MarkdownRenderer from '../MarkdownRenderer.vue'
import RawJsonPluginRiskFacts from './RawJsonPluginRiskFacts.vue'

const WARNING_MARKDOWN = [
  ':::warning[请谨慎安装插件]',
  '插件可读取输入内容并运行代码，可能窃取数据；我们尽力审查，但无法保证完全安全。',
  ':::',
].join('\n')

const props = defineProps({
  show: { type: Boolean, default: false },
  plugins: { type: Array, default: () => [] },
})
const emit = defineEmits(['update:show', 'confirm'])

const list = computed(() => (Array.isArray(props.plugins) ? props.plugins : []))
const title = computed(() => `更新 ${list.value.length} 个插件`)

const ICON_DATA_URL_RE = /^data:image\/(?:png|jpe?g|webp);base64,/i
const ICON_MAX_DATA_URL_LENGTH = 96 * 1024

function safeIcon(plugin) {
  const raw = plugin?.iconUrl || plugin?.icon || ''
  if (typeof raw !== 'string') return ''
  const icon = raw.trim()
  if (!icon || icon.length > ICON_MAX_DATA_URL_LENGTH) return ''
  const match = ICON_DATA_URL_RE.exec(icon)
  if (!match) return ''
  const base64 = icon.slice(match[0].length)
  return /^[A-Za-z0-9+/]+={0,2}$/.test(base64) ? icon : ''
}

function close() {
  emit('update:show', false)
}

function confirm() {
  emit('confirm')
}
</script>

<template>
  <AppModal
    :show="show"
    :title="title"
    :max-width="500"
    content-scrollable
    :auto-focus="false"
    :z-index="2300"
    @update:show="value => emit('update:show', value)"
  >
    <div class="batch-body">
      <MarkdownRenderer
        class="batch-warning"
        :raw="WARNING_MARKDOWN"
        :allow-html="false"
        :allow-remote-images="false"
      />

      <div class="batch-list">
        <section v-for="plugin in list" :key="plugin.plugin_key || plugin.plugin_id" class="batch-item">
          <div class="batch-item-head">
            <span class="batch-item-icon">
              <img v-if="safeIcon(plugin)" :src="safeIcon(plugin)" alt="" />
              <NIcon v-else :component="PuzzlePiece24Filled" :size="18" />
            </span>
            <span class="batch-item-name">{{ plugin.name || plugin.plugin_id || '未命名插件' }}</span>
          </div>
          <RawJsonPluginRiskFacts :plugin="plugin" />
        </section>
      </div>
    </div>

    <template #footer>
      <div class="app-modal-actions">
        <AppButton variant="outline" @click="close">取消</AppButton>
        <AppButton variant="solid" @click="confirm">全部更新</AppButton>
      </div>
    </template>
  </AppModal>
</template>

<style scoped>
.batch-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.batch-warning {
  --typeset-size: 0.875rem;
  --typeset-leading: 1.65;
}
.batch-warning :deep(.md-callout) { margin: 0; }
.batch-warning :deep(.md-callout-body > :first-child) { margin-block-start: 4px; }

.batch-list {
  display: flex;
  flex-direction: column;
  gap: 18px;
  min-width: 0;
}
.batch-item {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
.batch-item-head {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.batch-item-icon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--muted);
  color: var(--muted-foreground);
  overflow: hidden;
}
.batch-item-icon img { width: 100%; height: 100%; object-fit: cover; }
.batch-item-name {
  min-width: 0;
  font-size: 0.9375rem;
  font-weight: 600;
  line-height: 1.5;
  color: var(--foreground);
  overflow-wrap: anywhere;
  transition: color 0.4s ease;
}
</style>
