<script setup>
import { computed } from 'vue'
import { NIcon } from 'naive-ui'
import {
  ArrowDownload24Regular,
  ContactCard24Regular,
  Document24Regular,
  Person24Regular,
  Tag24Regular,
} from '@vicons/fluent'
import { avatarDataUri } from '../../account/avatar.js'
import { pluginAuthorUid } from '../../utils/pluginTrust.js'

const props = defineProps({
  plugin: { type: Object, default: null },
})

const target = computed(() => (props.plugin && typeof props.plugin === 'object' ? props.plugin : {}))
const author = computed(() => String(target.value.author || '').trim() || '未署名')
const authorUid = computed(() => pluginAuthorUid(target.value))
const authorUidLabel = computed(() => (authorUid.value ? String(authorUid.value) : '—'))
const authorAvatar = computed(() => avatarDataUri(authorUid.value, 20))
const downloadsLabel = computed(() => (Number(target.value.downloads) || 0).toLocaleString('zh-CN'))
const versionLabel = computed(() => {
  const version = String(target.value.version || '').trim()
  return version ? `v${version}` : '—'
})
const sizeLabel = computed(() => {
  const bytes = Number(target.value.bytes ?? target.value.size) || 0
  if (!bytes) return '—'
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`
})
</script>

<template>
  <dl class="risk-facts">
    <dt class="risk-fact-label">
      <NIcon :component="Person24Regular" :size="16" class="risk-fact-icon" />
      <span>作者</span>
    </dt>
    <dd class="risk-fact-value risk-fact-author">
      <img
        v-if="authorAvatar"
        class="risk-fact-avatar"
        :src="authorAvatar"
        alt=""
        width="20"
        height="20"
      />
      <span>{{ author }}</span>
    </dd>
    <dt class="risk-fact-label">
      <NIcon :component="ContactCard24Regular" :size="16" class="risk-fact-icon" />
      <span>作者UID</span>
    </dt>
    <dd class="risk-fact-value">{{ authorUidLabel }}</dd>
    <dt class="risk-fact-label">
      <NIcon :component="ArrowDownload24Regular" :size="16" class="risk-fact-icon" />
      <span>下载量</span>
    </dt>
    <dd class="risk-fact-value">{{ downloadsLabel }}</dd>
    <dt class="risk-fact-label">
      <NIcon :component="Tag24Regular" :size="16" class="risk-fact-icon" />
      <span>版本</span>
    </dt>
    <dd class="risk-fact-value">{{ versionLabel }}</dd>
    <dt class="risk-fact-label">
      <NIcon :component="Document24Regular" :size="16" class="risk-fact-icon" />
      <span>体积</span>
    </dt>
    <dd class="risk-fact-value">{{ sizeLabel }}</dd>
  </dl>
</template>

<style scoped>
.risk-facts {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  align-items: center;
  column-gap: 10px;
  row-gap: 8px;
  margin: 0;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--muted);
  transition: background-color 0.4s ease, border-color 0.4s ease;
}
.risk-fact-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 0.8125rem;
  line-height: 1.6;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
.risk-fact-icon {
  flex: none;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
.risk-fact-value {
  min-width: 0;
  margin: 0;
  font-size: 0.8125rem;
  line-height: 1.6;
  color: var(--foreground);
  overflow-wrap: anywhere;
  transition: color 0.4s ease;
}
.risk-fact-author {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.risk-fact-author > span {
  min-width: 0;
  overflow-wrap: anywhere;
}
.risk-fact-avatar {
  flex: none;
  width: 20px;
  height: 20px;
  border-radius: var(--radius-full);
  corner-shape: round;
  object-fit: cover;
  background: var(--muted);
}
</style>
