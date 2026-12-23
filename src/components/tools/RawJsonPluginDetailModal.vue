<script setup>
import { computed } from 'vue'
import { NIcon } from 'naive-ui'
import { PuzzlePiece24Filled } from '@vicons/fluent'
import AppButton from '../ui/AppButton.vue'
import AppModal from '../ui/AppModal.vue'
import { avatarDataUri } from '../../account/avatar.js'
import { PLUGIN_LICENSE_MAP } from '../../utils/pluginRuntime.js'
import { isTrustedPluginAuthor, pluginAuthorUid, untrustPluginAuthor } from '../../utils/pluginTrust.js'

const props = defineProps({
  show: { type: Boolean, default: false },
  plugin: { type: Object, default: null },
})

const emit = defineEmits(['update:show'])

const target = computed(() => (props.plugin && typeof props.plugin === 'object' ? props.plugin : {}))
const name = computed(() => String(target.value.name || '').trim() || '未命名插件')
const author = computed(() => String(target.value.author || '').trim() || '未署名')
const version = computed(() => String(target.value.version || '').trim())
const category = computed(() => String(target.value.category || '').trim())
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
        <div class="pd-fact">
          <dt>分类</dt>
          <dd>{{ category || '未分类' }}</dd>
        </div>
        <div v-if="tags.length" class="pd-fact">
          <dt>标签</dt>
          <dd class="pd-tags">
            <span v-for="tag in tags" :key="tag" class="pd-tag">{{ tag }}</span>
          </dd>
        </div>
        <div class="pd-fact">
          <dt>开源声明</dt>
          <dd>
            <span>{{ licenseInfo ? licenseInfo.label : '未声明' }}</span>
            <span v-if="licenseInfo" class="pd-license-desc">{{ licenseInfo.description }}</span>
          </dd>
        </div>
        <div v-if="bytesLabel" class="pd-fact">
          <dt>体积</dt>
          <dd>{{ bytesLabel }}</dd>
        </div>
        <div v-if="hasDownloads" class="pd-fact">
          <dt>下载</dt>
          <dd>{{ downloadsLabel }} 次</dd>
        </div>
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
    </div>

    <template #footer>
      <div class="app-modal-actions">
        <AppButton v-if="trustedAuthor" variant="outline" size="sm" @click="untrustAuthor">
          取消信任
        </AppButton>
        <AppButton :variant="trustedAuthor ? 'solid' : 'outline'" size="sm" @click="close">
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
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--muted);
  transition: background-color 0.4s ease, border-color 0.4s ease;
}
.pd-fact {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-width: 0;
}
.pd-fact dt {
  flex: none;
  width: 4.5em;
  font-size: 0.8125rem;
  line-height: 1.7;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
.pd-fact dd {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  min-width: 0;
  margin: 0;
  font-size: 0.875rem;
  line-height: 1.7;
  color: var(--foreground);
  word-break: break-word;
  transition: color 0.4s ease;
}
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
</style>
