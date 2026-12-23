<script setup>
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import AppModal from '../ui/AppModal.vue'
import MarkdownRenderer from '../MarkdownRenderer.vue'
import RawJsonPluginErrorNotice from './RawJsonPluginErrorNotice.vue'
import { accountFetch } from '../../account/accountRequest.js'
import { useFeedbackDrawer } from '../../composables/useFeedbackDrawer.js'
import { buildPluginErrorFeedback, classifyPluginError } from '../../utils/pluginErrors.js'

const props = defineProps({
  show: { type: Boolean, default: false },
  /** 完整市场标识 uid/plugin-id；新调用方使用它 */
  pluginKey: { type: String, default: '' },
  version: { type: String, default: '' },
})

const emit = defineEmits(['update:show'])
const route = useRoute()
const { openFeedbackDrawer } = useFeedbackDrawer()

/** 与插件包一致：更新日志正文上限 5 KB（按 UTF-8 字节截断，中文 3 字节/字） */
const CHANGELOG_MAX_BYTES = 5 * 1024
const encoder = new TextEncoder()

const loading = ref(false)
const errorText = ref('')
const errorCode = ref('')
const changelog = ref('')
const cache = new Map()

function clampChangelog(value) {
  const text = String(value ?? '')
  if (!text || encoder.encode(text).length <= CHANGELOG_MAX_BYTES) return text
  let bytes = 0
  let output = ''
  for (const char of text) {
    const size = encoder.encode(char).length
    if (bytes + size > CHANGELOG_MAX_BYTES) break
    bytes += size
    output += char
  }
  return output
}

function changelogPath() {
  const key = String(props.pluginKey || '')
  const [ownerUid, ...rest] = key.split('/')
  const localId = rest.join('/')
  if (!ownerUid || !localId) return ''
  // 版本号进 URL：避免浏览器 HTTP 缓存把旧版更新日志沿用 5 分钟
  const version = String(props.version || '').trim()
  const query = version ? `?v=${encodeURIComponent(version)}` : ''
  return `/api/v1/plugins/${encodeURIComponent(ownerUid)}/${encodeURIComponent(localId)}/changelog${query}`
}

const errorInfo = computed(() => classifyPluginError(
  { code: errorCode.value, message: errorText.value },
  '读取更新日志失败',
))

async function loadChangelog() {
  const pluginKey = String(props.pluginKey || '')
  const version = String(props.version || '')
  if (!pluginKey) return
  const cacheKey = `${pluginKey}:${version}`
  if (cache.has(cacheKey)) {
    changelog.value = cache.get(cacheKey)
    errorText.value = ''
    errorCode.value = ''
    loading.value = false
    return
  }
  loading.value = true
  errorText.value = ''
  errorCode.value = ''
  changelog.value = ''
  try {
    // 公开只读接口，走账号请求层即可（匿名可用，不需要控制台会话）
    const payload = await accountFetch(changelogPath(), { timeoutMs: 10_000 })
    changelog.value = clampChangelog(payload?.changelog)
    cache.set(cacheKey, changelog.value)
  } catch (error) {
    errorText.value = error?.message || '读取更新日志失败'
    errorCode.value = error?.code || ''
  } finally {
    loading.value = false
  }
}

function feedbackChangelogError() {
  const key = String(props.pluginKey || '')
  openFeedbackDrawer(buildPluginErrorFeedback({
    action: '读取更新日志',
    error: { code: errorCode.value, message: errorText.value },
    plugin: { name: key || '插件更新日志', plugin_key: key },
    pagePath: route.fullPath,
  }))
}

watch(
  () => [props.show, props.pluginKey, props.version],
  async ([visible]) => {
    if (!visible) return
    await loadChangelog()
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
      <RawJsonPluginErrorNotice
        v-else-if="errorText"
        :message="errorInfo.message"
        @retry="loadChangelog"
        @feedback="feedbackChangelogError"
      />
      <p v-else-if="!changelog" class="changelog-state">这个版本没有填写更新日志。</p>
      <MarkdownRenderer v-else :raw="changelog" :allow-html="false" :allow-remote-images="false" />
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
