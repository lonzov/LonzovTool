<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { NIcon } from 'naive-ui'
import {
  ArrowDownload24Regular,
  ContactCard24Regular,
  Document24Regular,
  Person24Regular,
  Tag24Regular,
} from '@vicons/fluent'
import AppButton from '../ui/AppButton.vue'
import AppModal from '../ui/AppModal.vue'
import MarkdownRenderer from '../MarkdownRenderer.vue'
import { avatarDataUri } from '../../account/avatar.js'
import { pluginAuthorUid } from '../../utils/pluginTrust.js'

const WARNING_MARKDOWN = [
  ':::warning[请谨慎安装插件]',
  '插件可读取输入内容并运行代码，可能窃取数据；我们尽力审查，但无法保证完全安全。',
  ':::',
].join('\n')
const TRUST_DELAY_MS = 2000

const props = defineProps({
  show: { type: Boolean, default: false },
  plugin: { type: Object, default: null },
})
const emit = defineEmits(['update:show', 'confirm'])

const target = computed(() => (props.plugin && typeof props.plugin === 'object' ? props.plugin : {}))
const name = computed(() => String(target.value.name || '').trim() || '未命名插件')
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

const trustProgress = ref(1)
const trustCountdown = ref(null)
const trustDelayActive = computed(() => trustProgress.value < 1)
let trustTimer = null
let trustStartedAt = 0

function stopTrustCountdown() {
  if (trustTimer) clearInterval(trustTimer)
  trustTimer = null
  trustProgress.value = 1
  trustCountdown.value = null
}

function startTrustDelay() {
  stopTrustCountdown()
  trustStartedAt = performance.now()
  trustProgress.value = 0
  trustCountdown.value = Math.ceil(TRUST_DELAY_MS / 1000)
  trustTimer = setInterval(() => {
    const elapsed = performance.now() - trustStartedAt
    const progress = Math.min(1, elapsed / TRUST_DELAY_MS)
    trustProgress.value = progress
    trustCountdown.value = progress >= 1 ? null : Math.ceil((TRUST_DELAY_MS - elapsed) / 1000)
    if (progress >= 1) {
      stopTrustCountdown()
    }
  }, 100)
}

function confirmInstall() {
  emit('confirm', { trust: false })
}

function trustAndInstall() {
  if (trustDelayActive.value) return
  emit('confirm', { trust: true })
}

watch(
  () => props.show,
  (visible) => {
    if (visible) startTrustDelay()
    else stopTrustCountdown()
  },
  { immediate: true },
)

onBeforeUnmount(stopTrustCountdown)
</script>

<template>
  <AppModal
    :show="show"
    :title="`安装${name}`"
    :max-width="500"
    content-scrollable
    :auto-focus="false"
    :z-index="2300"
    @update:show="value => emit('update:show', value)"
  >
    <div class="install-body">
      <MarkdownRenderer
        class="install-warning"
        :raw="WARNING_MARKDOWN"
        :allow-html="false"
        :allow-remote-images="false"
      />

      <dl class="install-facts">
        <dt class="install-fact-label">
          <NIcon :component="Person24Regular" :size="16" class="install-fact-icon" />
          <span>作者：</span>
        </dt>
        <dd class="install-fact-value install-fact-author">
          <img
            v-if="authorAvatar"
            class="install-fact-avatar"
            :src="authorAvatar"
            alt=""
            width="20"
            height="20"
          />
          <span>{{ author }}</span>
        </dd>
        <dt class="install-fact-label">
          <NIcon :component="ContactCard24Regular" :size="16" class="install-fact-icon" />
          <span>作者UID：</span>
        </dt>
        <dd class="install-fact-value">{{ authorUidLabel }}</dd>
        <dt class="install-fact-label">
          <NIcon :component="ArrowDownload24Regular" :size="16" class="install-fact-icon" />
          <span>下载量：</span>
        </dt>
        <dd class="install-fact-value">{{ downloadsLabel }}</dd>
        <dt class="install-fact-label">
          <NIcon :component="Tag24Regular" :size="16" class="install-fact-icon" />
          <span>版本：</span>
        </dt>
        <dd class="install-fact-value">{{ versionLabel }}</dd>
        <dt class="install-fact-label">
          <NIcon :component="Document24Regular" :size="16" class="install-fact-icon" />
          <span>体积：</span>
        </dt>
        <dd class="install-fact-value">{{ sizeLabel }}</dd>
      </dl>
    </div>

    <template #footer>
      <div class="app-modal-actions">
        <AppButton
          variant="outline"
          size="sm"
          :progress="trustProgress"
          :countdown="trustCountdown"
          :disabled="trustDelayActive"
          @click="trustAndInstall"
        >
          信任此作者
        </AppButton>
        <AppButton
          variant="solid"
          size="sm"
          @click="confirmInstall"
        >
          安装
        </AppButton>
      </div>
    </template>
  </AppModal>
</template>

<style scoped>
.install-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.install-warning {
  --typeset-size: 0.875rem;
  --typeset-leading: 1.65;
}
.install-warning :deep(.md-callout) { margin: 0; }
.install-warning :deep(.md-callout-body > :first-child) { margin-block-start: 4px; }

.install-facts {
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
.install-fact-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 0.8125rem;
  line-height: 1.6;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
.install-fact-icon {
  flex: none;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
.install-fact-value {
  min-width: 0;
  margin: 0;
  font-size: 0.8125rem;
  line-height: 1.6;
  color: var(--foreground);
  overflow-wrap: anywhere;
  transition: color 0.4s ease;
}
.install-fact-author {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.install-fact-author > span {
  min-width: 0;
  overflow-wrap: anywhere;
}
.install-fact-avatar {
  flex: none;
  width: 20px;
  height: 20px;
  border-radius: var(--radius-full);
  corner-shape: round;
  object-fit: cover;
  background: var(--muted);
}
</style>
