<script setup>
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { NCollapseTransition, NIcon, useMessage } from 'naive-ui'
import {
  ArrowDownload24Regular,
  ChevronDown24Regular,
  ChevronUp24Regular,
  Copy24Regular,
  Document24Regular,
  Folder24Regular,
  Key24Regular,
  PuzzlePiece24Filled,
  ShieldCheckmark24Regular,
  Tag24Regular,
} from '@vicons/fluent'
import AppButton from '../ui/AppButton.vue'
import AppModal from '../ui/AppModal.vue'
import MarkdownRenderer from '../MarkdownRenderer.vue'
import RawJsonPreviewBox from './RawJsonPreviewBox.vue'
import RawJsonPluginErrorNotice from './RawJsonPluginErrorNotice.vue'
import { avatarDataUri } from '../../account/avatar.js'
import { accountFetch } from '../../account/accountRequest.js'
import { useFeedbackDrawer } from '../../composables/useFeedbackDrawer.js'
import { langRevision, lookupTranslate } from '../../composables/useRawJsonLang.js'
import { simulator } from '../../composables/useRawJsonSimulator.js'
import { copyText } from '../../utils/clipboard.js'
import { buildPluginErrorFeedback, classifyPluginError } from '../../utils/pluginErrors.js'
import { buildPluginPreview } from '../../utils/pluginPreviewRender.js'
import { PLUGIN_LICENSE_MAP } from '../../utils/pluginRuntime.js'
import { isTrustedPluginAuthor, pluginAuthorUid, untrustPluginAuthor } from '../../utils/pluginTrust.js'

const props = defineProps({
  show: { type: Boolean, default: false },
  plugin: { type: Object, default: null },
})

const emit = defineEmits(['update:show'])
const route = useRoute()
const message = useMessage()
const { openFeedbackDrawer } = useFeedbackDrawer()

const target = computed(() => (props.plugin && typeof props.plugin === 'object' ? props.plugin : {}))
const name = computed(() => String(target.value.name || '').trim() || '未命名插件')
const author = computed(() => String(target.value.author || '').trim() || '未署名')
const version = computed(() => String(target.value.version || '').trim())
const category = computed(() => String(target.value.category || '').trim())
const pluginIdLabel = computed(() => String(
  target.value.plugin_key || target.value.uid || target.value.id || '',
).trim())
const authorUid = computed(() => pluginAuthorUid(target.value))
const authorAvatar = computed(() => avatarDataUri(authorUid.value, 28))
const trustedAuthor = computed(() => isTrustedPluginAuthor(target.value))

/**
 * 图标可能来自市场条目或本地存储，渲染前过滤：
 * 只放行 base64 位图 data URL（png/jpeg/webp），其余（https 外链、javascript:、svg、text/html、超长）
 * 一律降级为占位图标；市场与本地安装的图标在落库前已收紧为受控内联位图。
 */
const ICON_DATA_URL_RE = /^data:image\/(?:png|jpe?g|webp);base64,/i
const ICON_MAX_DATA_URL_LENGTH = 96 * 1024

const safeIcon = computed(() => {
  const raw = target.value.iconUrl || target.value.icon || ''
  if (typeof raw !== 'string') return ''
  const icon = raw.trim()
  if (!icon || icon.length > ICON_MAX_DATA_URL_LENGTH) return ''
  const match = ICON_DATA_URL_RE.exec(icon)
  if (!match) return ''
  const base64 = icon.slice(match[0].length)
  return /^[A-Za-z0-9+/]+={0,2}$/.test(base64) ? icon : ''
})

const licenseInfo = computed(() => {
  const value = String(target.value.license || '')
  return Object.prototype.hasOwnProperty.call(PLUGIN_LICENSE_MAP, value)
    ? PLUGIN_LICENSE_MAP[value]
    : null
})
const tags = computed(() => {
  const list = Array.isArray(target.value.tags) ? target.value.tags : []
  return list
    .filter(tag => typeof tag === 'string' && tag && tag !== category.value)
    .slice(0, 6)
})
const summaryText = computed(() => String(target.value.summary || '').trim())
const descriptionText = computed(() => String(target.value.description || '').trim())
/** 摘要与详细说明相同时只展示一份，避免同一段话出现两次 */
const showSummary = computed(() => Boolean(summaryText.value) && summaryText.value !== descriptionText.value)

const bytesLabel = computed(() => {
  const bytes = Number(target.value.bytes ?? target.value.size) || 0
  if (!bytes) return ''
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`
})
const hasDownloads = computed(() => target.value.downloads !== undefined && target.value.downloads !== null)
const downloadsLabel = computed(() => (Number(target.value.downloads) || 0).toLocaleString('zh-CN'))

const previewRaw = computed(() => String(target.value.preview || '').trim())
const previewHtml = computed(() => {
  if (!previewRaw.value) return ''
  void langRevision.value
  return buildPluginPreview(previewRaw.value, {
    lookup: lookupTranslate,
    simulator: simulator.value,
  }).html || ''
})

const hasChangelog = computed(() => Boolean(
  target.value.has_changelog || target.value.changelog || target.value.changelogPath,
))
const changelogOpen = ref(false)
const changelogLoading = ref(false)
const changelogLoaded = ref(false)
const changelogText = ref('')
const changelogError = ref('')
const changelogErrorCode = ref('')
const changelogErrorInfo = computed(() => classifyPluginError(
  { code: changelogErrorCode.value, message: changelogError.value },
  '读取更新日志失败',
))

function changelogEndpoint() {
  const key = String(target.value.plugin_key || target.value.uid || '')
  const [ownerUid, ...rest] = key.split('/')
  const localId = rest.join('/')
  if (!ownerUid || !localId) return ''
  const query = version.value ? `?v=${encodeURIComponent(version.value)}` : ''
  return `/api/v1/plugins/${encodeURIComponent(ownerUid)}/${encodeURIComponent(localId)}/changelog${query}`
}

async function loadChangelog() {
  if (changelogLoading.value) return
  const local = String(target.value.changelog || '')
  if (local) {
    changelogText.value = local
    changelogLoaded.value = true
    changelogError.value = ''
    changelogErrorCode.value = ''
    return
  }
  const endpoint = changelogEndpoint()
  if (!endpoint) {
    changelogText.value = ''
    changelogLoaded.value = true
    return
  }
  changelogLoading.value = true
  changelogError.value = ''
  changelogErrorCode.value = ''
  try {
    const payload = await accountFetch(endpoint, { timeoutMs: 10_000 })
    changelogText.value = String(payload?.changelog || '')
    changelogLoaded.value = true
  } catch (error) {
    changelogError.value = error?.message || '读取更新日志失败'
    changelogErrorCode.value = error?.code || ''
  } finally {
    changelogLoading.value = false
  }
}

function toggleChangelog() {
  changelogOpen.value = !changelogOpen.value
  if (changelogOpen.value && !changelogLoaded.value) loadChangelog()
}

function feedbackChangelogError() {
  openFeedbackDrawer(buildPluginErrorFeedback({
    action: '读取更新日志',
    error: { code: changelogErrorCode.value, message: changelogError.value },
    plugin: target.value,
    pagePath: route.fullPath,
  }))
}

watch(
  () => [props.show, pluginIdLabel.value, version.value],
  () => {
    changelogOpen.value = false
    changelogLoading.value = false
    changelogLoaded.value = false
    changelogText.value = ''
    changelogError.value = ''
    changelogErrorCode.value = ''
  },
)

async function copyPluginId() {
  if (!pluginIdLabel.value) return
  const copied = await copyText(pluginIdLabel.value)
  if (copied) message.success('已复制插件 ID')
  else message.error('复制失败，请手动复制')
}

function close() {
  emit('update:show', false)
}

function untrustAuthor() {
  untrustPluginAuthor(target.value)
}
</script>

<template>
  <AppModal
    :show="show"
    title="插件详情"
    :max-width="640"
    :max-height-offset="110"
    content-scrollable
    :auto-focus="false"
    :z-index="2300"
    @update:show="value => emit('update:show', value)"
  >
    <div class="pd-body">
      <div class="pd-head">
        <span class="pd-icon">
          <img v-if="safeIcon" :src="safeIcon" alt="" />
          <NIcon v-else :component="PuzzlePiece24Filled" :size="22" />
        </span>
        <div class="pd-ident">
          <h3 class="pd-name">{{ name }}</h3>
          <p class="pd-meta">
            <img
              v-if="authorAvatar"
              class="pd-author-avatar"
              :src="authorAvatar"
              alt=""
              width="16"
              height="16"
            />
            <span class="pd-author" :class="{ 'pd-author--trusted': trustedAuthor }">{{ author }}</span>
            <span v-if="trustedAuthor" class="pd-trusted-badge">已信任此作者</span>
            <template v-if="version">
              <span class="pd-dot" aria-hidden="true">·</span>
              <span>v{{ version }}</span>
            </template>
          </p>
        </div>
      </div>

      <dl class="pd-facts">
        <dt class="pd-fact-label">
          <NIcon :component="Key24Regular" :size="16" class="pd-fact-icon" />
          <span>插件 ID</span>
        </dt>
        <dd class="pd-fact-value pd-id-value">
          <span class="pd-id-text">{{ pluginIdLabel || '—' }}</span>
          <AppButton
            v-if="pluginIdLabel"
            class="pd-id-copy"
            variant="outline"
            size="xs"
            icon-only
            :icon="Copy24Regular"
            label="复制插件 ID"
            @click="copyPluginId"
          />
        </dd>
        <dt class="pd-fact-label">
          <NIcon :component="Folder24Regular" :size="16" class="pd-fact-icon" />
          <span>分类</span>
        </dt>
        <dd class="pd-fact-value">{{ category || '未分类' }}</dd>
        <template v-if="tags.length">
          <dt class="pd-fact-label">
            <NIcon :component="Tag24Regular" :size="16" class="pd-fact-icon" />
            <span>标签</span>
          </dt>
          <dd class="pd-fact-value pd-tags">
            <span v-for="tag in tags" :key="tag" class="pd-tag">{{ tag }}</span>
          </dd>
        </template>
        <dt class="pd-fact-label">
          <NIcon :component="ShieldCheckmark24Regular" :size="16" class="pd-fact-icon" />
          <span>开源声明</span>
        </dt>
        <dd class="pd-fact-value">
          <span>{{ licenseInfo ? licenseInfo.label : '未声明' }}</span>
          <span v-if="licenseInfo" class="pd-license-desc">{{ licenseInfo.description }}</span>
        </dd>
        <template v-if="bytesLabel">
          <dt class="pd-fact-label">
            <NIcon :component="Document24Regular" :size="16" class="pd-fact-icon" />
            <span>体积</span>
          </dt>
          <dd class="pd-fact-value">{{ bytesLabel }}</dd>
        </template>
        <template v-if="hasDownloads">
          <dt class="pd-fact-label">
            <NIcon :component="ArrowDownload24Regular" :size="16" class="pd-fact-icon" />
            <span>下载</span>
          </dt>
          <dd class="pd-fact-value">{{ downloadsLabel }} 次</dd>
        </template>
      </dl>

      <section v-if="showSummary" class="pd-section">
        <h4 class="pd-section-title">摘要</h4>
        <p class="pd-summary">{{ summaryText }}</p>
      </section>

      <section class="pd-section">
        <h4 class="pd-section-title">详细说明</h4>
        <p v-if="descriptionText" class="pd-description">{{ descriptionText }}</p>
        <p v-else class="pd-description pd-description--empty">这个插件没有填写详细说明。</p>
      </section>

      <section v-if="previewHtml" class="pd-section pd-preview-section">
        <h4 class="pd-section-title">预览</h4>
        <RawJsonPreviewBox :html="previewHtml" :zoomable="false" />
      </section>

      <section v-if="hasChangelog" class="pd-section pd-changelog-section">
        <button
          type="button"
          class="pd-collapse-toggle"
          :aria-expanded="changelogOpen"
          aria-controls="pd-changelog-panel"
          @click="toggleChangelog"
        >
          <span>更新日志</span>
          <NIcon
            :component="changelogOpen ? ChevronUp24Regular : ChevronDown24Regular"
            :size="16"
            class="pd-collapse-arrow"
          />
        </button>
        <NCollapseTransition :show="changelogOpen">
          <div id="pd-changelog-panel" class="pd-changelog-panel">
            <p v-if="changelogLoading" class="pd-changelog-state">正在读取更新日志…</p>
            <RawJsonPluginErrorNotice
              v-else-if="changelogError"
              :message="changelogErrorInfo.message"
              @retry="loadChangelog"
              @feedback="feedbackChangelogError"
            />
            <MarkdownRenderer
              v-else-if="changelogText"
              class="pd-changelog-md"
              :raw="changelogText"
              :allow-html="false"
              :allow-remote-images="false"
            />
            <p v-else class="pd-changelog-state">这个版本没有填写更新日志。</p>
          </div>
        </NCollapseTransition>
      </section>
    </div>

    <template #footer>
      <div class="app-modal-actions">
        <AppButton v-if="trustedAuthor" variant="outline" @click="untrustAuthor">
          取消信任
        </AppButton>
        <AppButton :variant="trustedAuthor ? 'solid' : 'outline'" @click="close">
          关闭
        </AppButton>
      </div>
    </template>
  </AppModal>
</template>

<style scoped>
.pd-body {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}
.pd-head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  min-width: 0;
}
.pd-icon {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 48px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--muted);
  color: var(--muted-foreground);
  overflow: hidden;
  transition: background-color 0.4s ease, border-color 0.4s ease, color 0.4s ease;
}
.pd-icon img { width: 100%; height: 100%; object-fit: cover; }
.pd-ident {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  padding-top: 2px;
}
.pd-name {
  margin: 0;
  font-size: 1.0625rem;
  font-weight: 600;
  line-height: 1.4;
  color: var(--foreground);
  word-break: break-word;
  transition: color 0.4s ease;
}
.pd-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  margin: 0;
  font-size: 0.875rem;
  line-height: 1.5;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
.pd-author-avatar {
  flex-shrink: 0;
  width: 16px;
  height: 16px;
  border-radius: var(--radius-full);
  corner-shape: round;
  background: var(--muted);
  object-fit: cover;
}
.pd-author {
  color: var(--foreground);
  transition: color 0.4s ease;
}
.pd-author--trusted {
  text-decoration-line: underline;
  text-decoration-color: color-mix(in srgb, var(--success) 55%, transparent);
  text-decoration-thickness: 1.5px;
  text-underline-offset: 2px;
}
.pd-trusted-badge {
  flex-shrink: 0;
  padding: 1px 6px;
  border: 1px solid color-mix(in srgb, var(--success) 35%, transparent);
  border-radius: var(--radius-full);
  corner-shape: round;
  background: color-mix(in srgb, var(--success) 12%, transparent);
  color: color-mix(in srgb, var(--success) 82%, var(--foreground));
  font-size: 0.6875rem;
  line-height: 1.5;
}
.pd-dot { flex-shrink: 0; }

.pd-facts {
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
.pd-fact-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 0.8125rem;
  line-height: 1.7;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
.pd-fact-icon {
  flex: none;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
.pd-fact-value {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  min-width: 0;
  margin: 0;
  font-size: 0.875rem;
  line-height: 1.6;
  color: var(--foreground);
  word-break: break-word;
  transition: color 0.4s ease;
}
.pd-id-value { justify-content: space-between; gap: 10px; }
.pd-id-text {
  min-width: 0;
  font-family: 'SF Mono', 'Cascadia Code', 'Consolas', monospace;
  font-size: 0.8125rem;
  overflow-wrap: anywhere;
}
.pd-id-copy { flex: none; }
.pd-license-desc {
  flex-basis: 100%;
  font-size: 0.8125rem;
  line-height: 1.6;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
.pd-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}
.pd-tag {
  display: inline-flex;
  align-items: center;
  padding: 1px 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-full);
  corner-shape: round;
  font-size: 0.8125rem;
  line-height: 1.5;
  color: var(--muted-foreground);
  transition: border-color 0.4s ease, color 0.4s ease;
}

.pd-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.pd-section-title {
  margin: 0;
  font-size: 0.875rem;
  font-weight: 600;
  line-height: 1.5;
  color: var(--foreground);
  transition: color 0.4s ease;
}
.pd-summary,
.pd-description {
  margin: 0;
  font-size: 0.875rem;
  line-height: 1.75;
  color: var(--foreground);
  white-space: pre-wrap;
  word-break: break-word;
  overflow-wrap: anywhere;
  transition: color 0.4s ease;
}
.pd-description--empty {
  color: var(--muted-foreground);
}
.pd-preview-section :deep(.preview-box) { max-height: 260px; }

.pd-changelog-section {
  padding-top: 12px;
  border-top: 1px solid var(--border);
  transition: border-color 0.4s ease;
}
.pd-collapse-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  padding: 0;
  border: none;
  background: transparent;
  font-family: inherit;
  font-size: 0.9375rem;
  font-weight: 600;
  line-height: 1.5;
  color: var(--foreground);
  text-align: left;
  cursor: pointer;
  transition: color 0.2s ease;
}
.pd-collapse-toggle:hover { color: var(--muted-foreground); }
.pd-collapse-toggle:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
  border-radius: var(--radius-sm);
}
.pd-collapse-arrow {
  flex: none;
  color: var(--muted-foreground);
  transition: color 0.2s ease;
}
.pd-changelog-panel { padding-top: 10px; }
.pd-changelog-md {
  --typeset-size: 0.875rem;
  --typeset-leading: 1.7;
}
.pd-changelog-state {
  margin: 0;
  padding: 2px 0;
  font-size: 0.875rem;
  line-height: 1.7;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
</style>
