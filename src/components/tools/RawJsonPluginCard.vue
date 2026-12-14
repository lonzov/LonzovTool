<script setup>
import { computed, h } from 'vue'
import { NDropdown, NIcon, NSwitch } from 'naive-ui'
import {
  ArrowDownload16Filled,
  ArrowDownload24Regular,
  ArrowSync24Regular,
  ArrowUpload24Regular,
  Checkmark12Regular,
  Delete24Regular,
  MoreHorizontal20Filled,
  Play24Regular,
  PuzzlePiece24Filled,
} from '@vicons/fluent'
import AppButton from '../ui/AppButton.vue'
import { avatarDataUri } from '../../account/avatar.js'
import { PLUGIN_LICENSE_MAP } from '../../utils/pluginRuntime.js'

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
  /** 已安装但不在当前市场列表里（本地导入或已下架） */
  localImport: { type: Boolean, default: false },
  /** 从市场安装：不允许再提交到市场，提交入口置灰 */
  marketInstalled: { type: Boolean, default: false },
  /** 有可用更新且远端带更新日志 */
  showChangelog: { type: Boolean, default: false },
})

const emit = defineEmits(['primary', 'run', 'remove', 'toggle', 'submit', 'update', 'download', 'changelog'])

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
 * 只放行 base64 位图 data URL 与 https 外链，其余（javascript:、svg、text/html、超长）一律降级为占位图标。
 */
const ICON_DATA_URL_RE = /^data:image\/(?:png|jpe?g|webp);base64,/i
const SAFE_ICON_URL_RE = /^https:\/\/[^\s"'<>\\]+$/i
const ICON_MAX_DATA_URL_LENGTH = 96 * 1024

const safeIcon = computed(() => {
  const raw = props.plugin.iconUrl || props.plugin.icon || ''
  if (typeof raw !== 'string') return ''
  const icon = raw.trim()
  if (!icon || icon.length > ICON_MAX_DATA_URL_LENGTH) return ''
  if (SAFE_ICON_URL_RE.test(icon)) return icon
  const match = ICON_DATA_URL_RE.exec(icon)
  if (!match) return ''
  const base64 = icon.slice(match[0].length)
  return /^[A-Za-z0-9+/]+={0,2}$/.test(base64) ? icon : ''
})

const pluginTags = computed(() => {
  const tags = Array.isArray(props.plugin.tags) ? props.plugin.tags.slice(0, 4) : []
  return tags.filter(tag => tag && tag !== props.plugin.category)
})

/** uid 派生头像；市场条目带 author_uid，旧数据没有 uid 时退回图标 */
const authorAvatar = computed(() => avatarDataUri(props.plugin.author_uid, 28))

function menuIcon(component, color) {
  return () => h(NIcon, { component, size: 16, color })
}

/** 停用的插件不出现在运行列表里，菜单里的「运行」同步置灰 */
const menuOptions = computed(() => {
  const options = [
    { label: '运行', key: 'run', disabled: !props.enabled, icon: menuIcon(Play24Regular) },
  ]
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

function onMenuSelect(key) {
  if (key === 'run') emit('run')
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
</script>

<template>
  <article class="plugin-card" :class="{ 'plugin-card--installed': mode === 'installed' }">
    <span v-if="mode === 'installed' && localImport" class="plugin-local-badge">本地导入</span>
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
          <span class="plugin-meta-item plugin-author">{{ plugin.author || '未署名' }}</span>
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
            <span class="plugin-meta-item plugin-author">{{ plugin.author || '未署名' }}</span>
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

      <AppButton
        v-if="mode === 'draft' || mode === 'market'"
        class="plugin-card-action"
        variant="solid"
        size="sm"
        icon-only
        :icon="mode === 'draft' ? ArrowDownload16Filled : marketIcon"
        :label="mode === 'draft' ? `安装「${plugin.name}」` : marketAriaLabel"
        :disabled="mode === 'market' && marketAction === 'installed'"
        :loading="busy"
        @click="emit('primary')"
      />
    </div>

    <p class="plugin-desc">{{ plugin.summary || plugin.description || '这个插件没有填写说明。' }}</p>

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
  transition: border-color 0.2s ease, background-color 0.4s ease;
}
.plugin-card:hover { border-color: var(--muted-foreground); }

.plugin-local-badge {
  position: absolute;
  top: 8px;
  right: 10px;
  padding: 1px 6px;
  border: 1px solid var(--border);
  border-radius: var(--radius-full);
  corner-shape: round;
  background: var(--background);
  font-size: 10px;
  line-height: 1.5;
  color: var(--subtle-foreground);
  transition: color 0.4s ease, border-color 0.4s ease, background-color 0.4s ease;
}

.plugin-card-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-width: 0;
}
/* 安装/更新按钮在发现页与导入页保持同一尺寸与圆角 */
.plugin-card-action {
  width: 25px;
  height: 25px;
  min-width: 25px;
  padding: 0;
  border-radius: var(--radius-xs);
}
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
}
.plugin-changelog-link:hover { color: var(--muted-foreground); }

.plugin-desc {
  margin: 0;
  min-height: 34px;
  font-size: 13px;
  line-height: 1.55;
  color: var(--muted-foreground);
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  transition: color 0.4s ease;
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
