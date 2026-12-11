<script setup>
import { ref, watch } from 'vue'
import AppModal from '../ui/AppModal.vue'
import MarkdownRenderer from '../MarkdownRenderer.vue'
import { consoleFetch } from '../../console/consoleRequest.js'

const props = defineProps({
  show: { type: Boolean, default: false },
  /** 完整市场标识 uid/plugin-id；新调用方使用它 */
  pluginKey: { type: String, default: '' },
  version: { type: String, default: '' },
})

const emit = defineEmits(['update:show'])

const loading = ref(false)
const errorText = ref('')
const changelog = ref('')
const cache = new Map()

function changelogPath() {
  const key = String(props.pluginKey || '')
  const [ownerUid, ...rest] = key.split('/')
  const localId = rest.join('/')
  if (!ownerUid || !localId) return ''
  return `/api/v1/plugins/${encodeURIComponent(ownerUid)}/${encodeURIComponent(localId)}/changelog`
}

watch(
  () => [props.show, props.pluginKey, props.version],
  async ([visible, pluginKey, version]) => {
    if (!visible || !pluginKey) return
    const cacheKey = `${pluginKey}:${version}`
    if (cache.has(cacheKey)) {
      changelog.value = cache.get(cacheKey)
      errorText.value = ''
      loading.value = false
      return
    }
    loading.value = true
    errorText.value = ''
    changelog.value = ''
    try {
      const payload = await consoleFetch(changelogPath())
      changelog.value = String(payload?.changelog || '')
      cache.set(cacheKey, changelog.value)
    } catch (error) {
      errorText.value = error?.message || '读取更新日志失败'
    } finally {
      loading.value = false
    }
  },
)
</script>

<template>
  <AppModal
    :show="show"
    title="更新日志"
    :description="version ? `v${version}` : ''"
    :max-width="640"
    content-scrollable
    :auto-focus="false"
    :z-index="2300"
    @update:show="value => emit('update:show', value)"
  >
    <div class="changelog-body">
      <p v-if="loading" class="changelog-state">正在读取更新日志…</p>
      <p v-else-if="errorText" class="changelog-state changelog-state--error">{{ errorText }}</p>
      <p v-else-if="!changelog" class="changelog-state">这个版本没有填写更新日志。</p>
      <MarkdownRenderer v-else :raw="changelog" :allow-html="false" />
    </div>
  </AppModal>
</template>

<style scoped>
.changelog-body {
  min-height: 80px;
  max-height: 58vh;
  overflow: auto;
  padding-right: 4px;
}
.changelog-state {
  margin: 0;
  padding: 18px 0;
  font-size: 13px;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
.changelog-state--error { color: var(--destructive); }
</style>
