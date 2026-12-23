<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import AppButton from '../ui/AppButton.vue'
import AppModal from '../ui/AppModal.vue'
import MarkdownRenderer from '../MarkdownRenderer.vue'
import RawJsonPluginRiskFacts from './RawJsonPluginRiskFacts.vue'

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

      <RawJsonPluginRiskFacts :plugin="target" />
    </div>

    <template #footer>
      <div class="app-modal-actions">
        <AppButton
          variant="outline"
          :progress="trustProgress"
          :countdown="trustCountdown"
          :disabled="trustDelayActive"
          @click="trustAndInstall"
        >
          信任此作者
        </AppButton>
        <AppButton
          variant="solid"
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

</style>
