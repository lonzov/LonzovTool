<script setup>
import { computed, h, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { NDropdown, NIcon, NSwitch } from 'naive-ui'
import {
  ArrowDownload16Filled,
  ArrowDownload24Regular,
  ArrowSync24Regular,
  ArrowUpload24Regular,
  Checkmark12Regular,
  Delete24Regular,
  Document16Regular,
  MoreHorizontal20Filled,
  Play12Regular,
  PuzzlePiece24Filled,
} from '@vicons/fluent'
import AppButton from '../ui/AppButton.vue'
import { avatarDataUri } from '../../account/avatar.js'
import { PLUGIN_LICENSE_MAP } from '../../utils/pluginRuntime.js'
import { isTrustedPluginAuthor } from '../../utils/pluginTrust.js'

const props = defineProps({
  plugin: { type: Object, required: true },
  /** installed：已安装；draft：刚解析出的包；market：市场里的条目 */
  mode: { type: String, default: 'installed' },
  busy: { type: Boolean, default: false },
  enabled: { type: Boolean, default: true },
  /** 市场条目在本地已安装且市场有更新版本 */
  hasUpdate: { type: Boolean, default: false },
  /** 市场条目的本地状态：install / installed / update */
  marketAction: { type: String, default: 'install' },
  /** 本地导入（uid 为 local:<插件id>）：左上角显示「本地」角标 */
  localImport: { type: Boolean, default: false },
  /** 已安装且当前绑定着本地调试来源：左上角角标改为绿色「调试」 */
  debugging: { type: Boolean, default: false },
  /** 从市场安装：不允许再提交到市场，提交入口置灰 */
  marketInstalled: { type: Boolean, default: false },
  /** 有可用更新且远端带更新日志 */
  showChangelog: { type: Boolean, default: false },
})

const emit = defineEmits(['primary', 'run', 'remove', 'toggle', 'submit', 'update', 'download', 'changelog', 'detail'])

const bytesLabel = computed(() => {
  const bytes = Number(props.plugin.bytes ?? props.plugin.size) || 0
  if (!bytes) return ''
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`
})

const downloadsLabel = computed(() => {
  if (props.mode !== 'market') return ''
  return `↓${(Number(props.plugin.downloads) || 0).toLocaleString('zh-CN')}`
})

const licenseLabel = computed(() => PLUGIN_LICENSE_MAP[props.plugin.license]?.label || '')

/**
 * 图标可能来自市场/本地存储，渲染前过滤：
 * 只放行 base64 位图 data URL（png/jpeg/webp），其余（https 外链、javascript:、svg、text/html、超长）
 * 一律降级为占位图标；市场与本地安装的图标在落库前已收紧为受控内联位图。
 */
const ICON_DATA_URL_RE = /^data:image\/(?:png|jpe?g|webp);base64,/i
const ICON_MAX_DATA_URL_LENGTH = 96 * 1024

const safeIcon = computed(() => {
  const raw = props.plugin.iconUrl || props.plugin.icon || ''
  if (typeof raw !== 'string') return ''
  const icon = raw.trim()
  if (!icon || icon.length > ICON_MAX_DATA_URL_LENGTH) return ''
  const match = ICON_DATA_URL_RE.exec(icon)
  if (!match) return ''
  const base64 = icon.slice(match[0].length)
  return /^[A-Za-z0-9+/]+={0,2}$/.test(base64) ? icon : ''
})

const pluginTags = computed(() => {
  const tags = Array.isArray(props.plugin.tags) ? props.plugin.tags.slice(0, 4) : []
  return tags.filter(tag => tag && tag !== props.plugin.category)
})

/**
 * 简介默认显示三行；超出时把「…展开」接在第三行末尾，展开后在完整简介末尾显示「收起」。
 * 收起态的前缀不是在 CSS 里按行裁剪（那样内联的按钮会被一起裁掉），而是用同宽镜像
 * 二分出能在三行内放下「…展开」的最长前缀，再按真实 DOM 渲染。
 */
const DESCRIPTION_LINES = 3
const descText = computed(() => String(props.plugin.summary || props.plugin.description || '这个插件没有填写说明。'))
const descExpanded = ref(false)
const descTruncated = ref(false)
const descMeasured = ref(false)
const descCollapsedText = ref('')
const descWrapEl = ref(null)
const descMirrorEl = ref(null)
const descMirrorTextEl = ref(null)
const descMirrorEllipsisEl = ref(null)
const descMirrorButtonEl = ref(null)
let descMeasureFrame = 0
let descResizeObserver = null

function measureDesc() {
  descMeasureFrame = 0
  const wrap = descWrapEl.value
  const mirror = descMirrorEl.value
  const mirrorText = descMirrorTextEl.value
  const mirrorEllipsis = descMirrorEllipsisEl.value
  const mirrorButton = descMirrorButtonEl.value
  if (!wrap || !mirror || !mirrorText || !mirrorEllipsis || !mirrorButton) return
  // 抽屉未打开/卡片被隐藏时宽度为 0，此时量不出结果，等尺寸恢复后再量
  if (!wrap.getBoundingClientRect().width) return

  const text = descText.value
  const lineHeight = parseFloat(getComputedStyle(mirror).lineHeight) || 20
  const maxHeight = lineHeight * DESCRIPTION_LINES
  const fits = () => mirror.getBoundingClientRect().height <= maxHeight + 0.5

  // 先看整段简介是否超过三行；没超过就只显示原文，不放切换按钮
  mirrorText.textContent = text
  mirrorEllipsis.style.display = 'none'
  mirrorButton.style.display = 'none'
  if (fits()) {
    descTruncated.value = false
    descCollapsedText.value = ''
    descMeasured.value = true
    return
  }

  mirrorEllipsis.style.display = ''
  mirrorButton.style.display = ''
  let low = 0
  let high = text.length
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    mirrorText.textContent = text.slice(0, middle)
    if (fits()) low = middle
    else high = middle - 1
  }
  let end = low
  // 不要把代理对切成半个字符，否则收起态末尾会出现替换符
  if (end > 0 && end < text.length) {
    const previous = text.charCodeAt(end - 1)
    const next = text.charCodeAt(end)
    if (previous >= 0xD800 && previous <= 0xDBFF && next >= 0xDC00 && next <= 0xDFFF) end -= 1
  }
  descCollapsedText.value = text.slice(0, end).replace(/\s+$/u, '')
  descTruncated.value = true
  descMeasured.value = true
}

function scheduleDescMeasure() {
  if (descMeasureFrame) cancelAnimationFrame(descMeasureFrame)
  descMeasureFrame = requestAnimationFrame(measureDesc)
}

function toggleDesc() {
  descExpanded.value = !descExpanded.value
}

watch(descText, () => {
  descExpanded.value = false
  descTruncated.value = false
  descCollapsedText.value = ''
  descMeasured.value = false
  nextTick(scheduleDescMeasure)
})

onMounted(() => {
  nextTick(scheduleDescMeasure)
  // 卡片列宽随抽屉/窗口变化时重新测；展开收起导致的高度变化也由它兜一次
  if (typeof ResizeObserver !== 'undefined' && descWrapEl.value) {
    const observer = new ResizeObserver(scheduleDescMeasure)
    observer.observe(descWrapEl.value)
    descResizeObserver = observer
  }
  // 字体晚到会改变换行位置
  document.fonts?.ready?.then(scheduleDescMeasure).catch(() => {})
})

onBeforeUnmount(() => {
  if (descMeasureFrame) cancelAnimationFrame(descMeasureFrame)
  descMeasureFrame = 0
  descResizeObserver?.disconnect()
  descResizeObserver = null
})

/** uid 派生头像；市场条目带 author_uid，旧数据没有 uid 时退回图标 */
const authorAvatar = computed(() => avatarDataUri(props.plugin.author_uid, 28))
const trustedAuthor = computed(() => isTrustedPluginAuthor(props.plugin))

function menuIcon(component, color) {
  return () => h(NIcon, { component, size: 16, color })
}

const menuOptions = computed(() => {
  const options = [{
    label: '查看详情',
    key: 'detail',
    icon: menuIcon(Document16Regular),
  }]
  if (props.hasUpdate) {
    options.push({ label: '更新到最新版', key: 'update', icon: menuIcon(ArrowSync24Regular) })
  }
  options.push({
    label: '下载插件包',
    key: 'download',
    icon: menuIcon(ArrowDownload24Regular),
    // closed 声明禁止再分发，导出入口保留位置但置灰
    disabled: props.plugin.license === 'closed',
  })
  options.push({
    label: '提交到市场',
    key: 'submit',
    icon: menuIcon(ArrowUpload24Regular),
    // 市场安装的是别人审核上架的版本，入口置灰说明原因比直接消失更清楚
    disabled: props.marketInstalled,
  })
  options.push({
    label: '卸载',
    key: 'remove',
    icon: menuIcon(Delete24Regular, 'var(--destructive)'),
    props: { style: 'color: var(--destructive)' },
  })
  return options
})

const marketMenuOptions = [{
  label: '查看详情',
  key: 'detail',
  icon: menuIcon(Document16Regular),
}]

function onMenuSelect(key) {
  if (key === 'detail') emit('detail')
  else if (key === 'update') emit('update')
  else if (key === 'download') emit('download')
  else if (key === 'submit') emit('submit')
  else if (key === 'remove') emit('remove')
}

const marketIcon = computed(() => (
  props.marketAction === 'installed' ? Checkmark12Regular : ArrowDownload16Filled
))

const marketAriaLabel = computed(() => {
  if (props.marketAction === 'installed') return `已安装「${props.plugin.name}」`
  if (props.marketAction === 'update') return `更新「${props.plugin.name}」到最新版`
  return `安装「${props.plugin.name}」`
})

/** 停用的插件不参与运行，运行按钮置灰并说明原因 */
const runLabel = computed(() => (
  props.enabled ? `运行「${props.plugin.name}」` : `「${props.plugin.name}」已停用，无法运行`
))
</script>

<template>
  <article
    class="plugin-card"
    :class="{ 'plugin-card--installed': mode === 'installed' }"
    :data-preview-id="mode === 'installed'
      ? `installed:${plugin.uid || plugin.plugin_key || plugin.id || ''}`
      : (mode === 'market' && plugin.plugin_key ? `market:${plugin.plugin_key}` : '')"
  >
    <span
      v-if="mode === 'installed' && (debugging || localImport)"
      class="plugin-local-badge"
      :class="{ 'plugin-local-badge--debugging': debugging }"
    >
      {{ debugging ? '调试' : '本地' }}
    </span>
    <div class="plugin-card-head">
      <span class="plugin-icon">
        <img v-if="safeIcon" :src="safeIcon" alt="" />
        <NIcon v-else :component="PuzzlePiece24Filled" :size="18" />
      </span>

      <div class="plugin-ident">
        <span class="plugin-name">{{ plugin.name }}</span>
        <span class="plugin-meta plugin-meta--desktop">
          <img
            v-if="authorAvatar"
            class="plugin-author-avatar"
            :src="authorAvatar"
            alt=""
            width="14"
            height="14"
          />
          <span
            class="plugin-meta-item plugin-author"
            :class="{ 'plugin-author--trusted': trustedAuthor }"
          >
            {{ plugin.author || '未署名' }}
          </span>
          <span class="plugin-meta-dot" aria-hidden="true">·</span>
          <span class="plugin-meta-item plugin-version">v{{ plugin.version }}</span>
          <template v-if="bytesLabel">
            <span class="plugin-meta-dot" aria-hidden="true">·</span>
            <span class="plugin-meta-item plugin-size">{{ bytesLabel }}</span>
          </template>
          <template v-if="downloadsLabel">
            <span class="plugin-meta-dot" aria-hidden="true">·</span>
            <span class="plugin-meta-item plugin-downloads">{{ downloadsLabel }}</span>
          </template>
          <button
            v-if="showChangelog"
            type="button"
            class="plugin-changelog-link"
            @click.stop="emit('changelog')"
          >
            更新日志 &gt;
          </button>
        </span>

        <span class="plugin-meta plugin-meta--mobile">
          <span class="plugin-meta-line">
            <img
              v-if="authorAvatar"
              class="plugin-author-avatar"
              :src="authorAvatar"
              alt=""
              width="14"
              height="14"
            />
            <span
              class="plugin-meta-item plugin-author"
              :class="{ 'plugin-author--trusted': trustedAuthor }"
            >
              {{ plugin.author || '未署名' }}
            </span>
            <template v-if="bytesLabel">
              <span class="plugin-meta-dot" aria-hidden="true">·</span>
              <span class="plugin-meta-item plugin-size">{{ bytesLabel }}</span>
            </template>
          </span>
          <span class="plugin-meta-line plugin-meta-line--indent">
            <span class="plugin-meta-item plugin-version">v{{ plugin.version }}</span>
            <template v-if="downloadsLabel">
              <span class="plugin-meta-dot" aria-hidden="true">·</span>
              <span class="plugin-meta-item plugin-downloads">{{ downloadsLabel }}</span>
            </template>
            <button
              v-if="showChangelog"
              type="button"
              class="plugin-changelog-link"
              @click.stop="emit('changelog')"
            >
              更新日志 &gt;
            </button>
          </span>
        </span>
      </div>

      <div v-if="mode === 'market'" class="plugin-card-actions">
        <NDropdown
          trigger="click"
          placement="bottom-end"
          :options="marketMenuOptions"
          @select="onMenuSelect"
        >
          <AppButton
            class="plugin-card-more"
            variant="outline"
            size="xs"
            icon-only
            :icon="MoreHorizontal20Filled"
            label="插件操作"
          />
        </NDropdown>
        <AppButton
          class="plugin-card-action"
          variant="solid"
          size="sm"
          icon-only
          :icon="marketIcon"
          :label="marketAriaLabel"
          :disabled="marketAction === 'installed'"
          :loading="busy"
          @click="emit('primary')"
        />
      </div>
      <AppButton
        v-else-if="mode === 'draft'"
        class="plugin-card-action"
        variant="solid"
        size="sm"
        icon-only
        :icon="ArrowDownload16Filled"
        :label="`安装「${plugin.name}」`"
        :loading="busy"
        @click="emit('primary')"
      />
      <AppButton
        v-else-if="mode === 'installed'"
        class="plugin-card-action"
        variant="solid"
        size="sm"
        icon-only
        :icon="Play12Regular"
        :label="runLabel"
        :disabled="!enabled"
        @click="emit('run')"
      />
    </div>

    <div ref="descWrapEl" class="plugin-desc-wrap">
      <p v-if="descMeasured && descTruncated && !descExpanded" class="plugin-desc">
        <span>{{ descCollapsedText }}</span><span class="plugin-desc-ellipsis">…</span><button
          type="button"
          class="plugin-desc-toggle"
          aria-expanded="false"
          @click.stop="toggleDesc"
        >展开</button>
      </p>
      <p v-else class="plugin-desc" :class="{ 'plugin-desc--clamped': !descMeasured }">
        <span>{{ descText }}</span><button
          v-if="descMeasured && descTruncated && descExpanded"
          type="button"
          class="plugin-desc-toggle"
          aria-expanded="true"
          @click.stop="toggleDesc"
        >收起</button>
      </p>
      <!-- 与正文同宽同字号，只用于量换行；不可见且不参与交互 -->
      <p ref="descMirrorEl" class="plugin-desc plugin-desc--measure" aria-hidden="true">
        <span ref="descMirrorTextEl"></span><span ref="descMirrorEllipsisEl" class="plugin-desc-ellipsis">…</span><button
          ref="descMirrorButtonEl"
          type="button"
          class="plugin-desc-toggle"
          tabindex="-1"
        >展开</button>
      </p>
    </div>

    <div class="plugin-tags">
      <span class="plugin-tag">{{ plugin.category || '生成器' }}</span>
      <span v-for="tag in pluginTags" :key="tag" class="plugin-tag">{{ tag }}</span>
      <span v-if="licenseLabel" class="plugin-tag">{{ licenseLabel }}</span>
    </div>

    <div v-if="mode === 'installed'" class="plugin-card-foot">
      <div class="plugin-status">
        <span class="plugin-status-label">{{ enabled ? '已启用' : '已停用' }}</span>
        <NSwitch
          size="small"
          :value="enabled"
          :aria-label="enabled ? '停用插件' : '启用插件'"
          @update:value="value => emit('toggle', value)"
        />
      </div>

      <div class="plugin-foot-actions">
        <span v-if="hasUpdate" class="plugin-update-dot">有新版本</span>
        <NDropdown
          trigger="click"
          placement="bottom-end"
          :options="menuOptions"
          @select="onMenuSelect"
        >
          <AppButton
            variant="text"
            size="xs"
            icon-only
            :icon="MoreHorizontal20Filled"
            label="插件操作"
          />
        </NDropdown>
      </div>
    </div>
  </article>
</template>

<style scoped>
.plugin-card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  overflow: hidden;
  transition: border-color 0.2s ease, background-color 0.4s ease;
}
.plugin-card:hover { border-color: var(--muted-foreground); }

/* 角标位于卡片的内边距里，不改变卡片布局、不盖住边框；
   左上角随卡片内圆角裁切，两枚反向圆角把角标熔接进上缘与左缘 */
.plugin-local-badge {
  --plugin-badge-bg: var(--background);
  position: absolute;
  top: 0;
  left: 0;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  height: 11px;
  padding: 0 8px;
  border-bottom-right-radius: calc(var(--radius-xs) * 0.7);
  corner-shape: round;
  background: var(--plugin-badge-bg);
  font-size: 10px;
  font-weight: 500;
  line-height: 1;
  letter-spacing: 0.05em;
  color: var(--muted-foreground);
  pointer-events: none;
  transition: color 0.4s ease, background-color 0.4s ease;
}
.plugin-local-badge--debugging {
  --plugin-badge-bg: color-mix(in srgb, var(--success) 14%, transparent);
  color: var(--success);
}
.plugin-local-badge::before,
.plugin-local-badge::after {
  content: '';
  position: absolute;
  width: 3px;
  height: 3px;
  background: radial-gradient(circle at 100% 100%, transparent 2.5px, var(--plugin-badge-bg) 3px);
}
.plugin-local-badge::before { top: 0; left: 100%; }
.plugin-local-badge::after { top: 100%; left: 0; }

.plugin-card-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-width: 0;
}
/* 安装/更新/运行按钮在发现、导入与已安装页保持同一尺寸与圆角 */
.plugin-card-action {
  width: 25px;
  height: 25px;
  min-width: 25px;
  padding: 0;
  border-radius: var(--radius-xs);
}
.plugin-card-actions {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
}
.plugin-card-more {
  width: 25px;
  height: 25px;
  min-width: 25px;
  padding: 0;
  border-radius: var(--radius-xs);
  color: var(--muted-foreground);
}
.plugin-card-more:hover:not(:disabled) { color: var(--foreground); }
.plugin-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  border-radius: var(--radius-md);
  background: var(--muted);
  border: 1px solid var(--border);
  color: var(--muted-foreground);
  overflow: hidden;
  transition: background-color 0.4s ease, border-color 0.4s ease, color 0.4s ease;
}
.plugin-icon img { width: 100%; height: 100%; object-fit: cover; }

.plugin-ident {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
  padding-top: 1px;
}
.plugin-name {
  font-size: 15px;
  font-weight: 600;
  line-height: 1.35;
  color: var(--foreground);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  transition: color 0.4s ease;
}
.plugin-meta {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  font-size: 11px;
  line-height: 14px;
  color: var(--muted-foreground);
  white-space: nowrap;
  transition: color 0.4s ease;
}
.plugin-author-avatar {
  flex-shrink: 0;
  width: 14px;
  height: 14px;
  border-radius: var(--radius-full);
  corner-shape: round;
  object-fit: cover;
  background: var(--muted);
}
.plugin-author { flex-shrink: 1; }
.plugin-author--trusted {
  text-decoration-line: underline;
  text-decoration-color: color-mix(in srgb, var(--success) 55%, transparent);
  text-decoration-thickness: 1.5px;
  text-underline-offset: 2px;
}
.plugin-meta-item { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.plugin-meta-dot { flex-shrink: 0; }
.plugin-meta--mobile { display: none; }
.plugin-version, .plugin-size, .plugin-downloads { flex-shrink: 0; }
.plugin-changelog-link {
  flex-shrink: 0;
  padding: 0;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 11px;
  color: var(--foreground);
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 2px;
  transition: color 0.2s ease;
}
.plugin-changelog-link:hover { color: var(--muted-foreground); }

.plugin-desc-wrap { position: relative; min-width: 0; }
.plugin-desc {
  margin: 0;
  min-height: 34px;
  font-size: 13px;
  line-height: 1.55;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
/* 首帧还没量出换行位置时先按三行裁剪，量完由脚本决定是否露出「展开」 */
.plugin-desc--clamped {
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
/* 量行用的镜像：同宽同排版，脱离文档流且不可见 */
.plugin-desc--measure {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  min-height: 0;
  visibility: hidden;
  pointer-events: none;
  display: block;
  -webkit-line-clamp: unset;
  overflow: visible;
}
.plugin-desc-ellipsis { white-space: nowrap; }
.plugin-desc-toggle {
  display: inline;
  margin: 0 0 0 4px;
  padding: 0;
  border: 0;
  background: transparent;
  font: inherit;
  line-height: inherit;
  /* 与简介文字同色，只靠下划线提示可点击 */
  color: inherit;
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 2px;
  white-space: nowrap;
}

.plugin-tags { display: flex; flex-wrap: wrap; gap: 6px; }
.plugin-tag {
  display: inline-flex;
  align-items: center;
  padding: 1px 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-full);
  corner-shape: round;
  font-size: 11px;
  color: var(--muted-foreground);
  transition: border-color 0.4s ease, color 0.4s ease;
}

.plugin-card-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: auto;
}
.plugin-status { display: flex; align-items: center; gap: 7px; }
.plugin-status-label {
  font-size: 11px;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
.plugin-foot-actions { display: flex; align-items: center; gap: 6px; }
.plugin-update-dot {
  font-size: 11px;
  color: var(--success);
  transition: color 0.4s ease;
}

@media (max-width: 640px) {
  .plugin-meta--desktop { display: none; }
  .plugin-card--installed .plugin-meta--desktop { display: flex; }
  .plugin-card--installed .plugin-meta--mobile { display: none; }
  .plugin-meta--mobile {
    display: flex;
    align-items: flex-start;
    flex-direction: column;
    gap: 2px;
    white-space: normal;
  }
  .plugin-meta-line {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    white-space: nowrap;
  }
  .plugin-meta-line--indent { padding-left: 18px; }
  .plugin-meta--mobile .plugin-author {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .plugin-meta--mobile .plugin-size,
  .plugin-meta--mobile .plugin-version,
  .plugin-meta--mobile .plugin-downloads {
    overflow: visible;
    text-overflow: clip;
  }
}
</style>
