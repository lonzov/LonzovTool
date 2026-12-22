<script setup>
import { useRouter } from 'vue-router'
import { NIcon, useMessage } from 'naive-ui'
import {
  Alert24Regular,
  ChatHelp24Regular,
  CheckmarkCircle24Regular,
  DismissCircle24Regular,
  LockClosed24Regular,
  MailInbox24Regular,
} from '@vicons/fluent'
import AppButton from '../../components/ui/AppButton.vue'
import AppDrawer from '../../components/ui/AppDrawer.vue'
import { confirmDialog } from '../../composables/useConfirm.js'
import {
  clearRead,
  clearing,
  closeNotifications,
  drawerOpen,
  error,
  items,
  loadFirstPage,
  loadMore,
  loadMoreError,
  loading,
  loadingMore,
  markAllRead,
  markRead,
  nextBefore,
  unread,
} from '../useNotifications.js'

const router = useRouter()
const message = useMessage()
const DESKTOP_STYLE = {
  background: 'var(--background)',
  borderLeft: '1px solid var(--border)',
  boxShadow: 'var(--shadow-drawer)',
}

const KIND_ICONS = {
  'plugin.approved': CheckmarkCircle24Regular,
  'plugin.rejected': DismissCircle24Regular,
  'feedback.handled': ChatHelp24Regular,
  'feedback.unresolved': ChatHelp24Regular,
  'console.todo_digest': Alert24Regular,
  'account.capability_banned': LockClosed24Regular,
}

const KIND_TONES = {
  'plugin.approved': 'success',
  'plugin.rejected': 'danger',
  'feedback.handled': 'success',
  'feedback.unresolved': 'warning',
  'console.todo_digest': 'warning',
  'account.capability_banned': 'warning',
}

function iconOf(item) {
  return KIND_ICONS[item.kind] || MailInbox24Regular
}

function toneOf(item) {
  return KIND_TONES[item.kind] || 'info'
}

/** 相对时间：通知列表关心「多久之前」，精确时间在详情里没有承载 */
function relativeTime(seconds) {
  const value = Number(seconds)
  if (!Number.isFinite(value) || value <= 0) return ''
  const diff = Date.now() / 1000 - value
  if (diff < 60) return '刚刚'
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`
  if (diff < 86400 * 30) return `${Math.floor(diff / 86400)} 天前`
  return new Date(value * 1000).toLocaleDateString('zh-CN')
}

function onShowChange(visible) {
  if (!visible) closeNotifications()
}

async function openItem(item) {
  await markRead(item.id)
  if (!item.link) return
  closeNotifications()
  router.push(item.link)
}

async function handleClearRead() {
  const confirmed = await confirmDialog({
    title: '清空已读通知',
    message: '将永久删除全部已读通知，未读消息会保留。',
    confirmText: '清空',
    danger: true,
  })
  if (!confirmed) return
  try {
    const deleted = await clearRead()
    if (deleted > 0) message.success(`已清空 ${deleted} 条已读通知`)
    else message.info('没有可清空的已读通知')
  } catch (thrown) {
    message.error(thrown?.message || '清空失败，请稍后重试')
  }
}
</script>

<template>
  <AppDrawer
    :show="drawerOpen"
    title="通知"
    :width="420"
    :z-index="2200"
    :desktop-style="DESKTOP_STYLE"
    :body-content-style="{ padding: '0' }"
    @update:show="onShowChange"
  >
      <div class="notice-body">
        <p v-if="loading && !items.length" class="notice-state">正在加载…</p>

        <div v-else-if="error" class="notice-state">
          <p class="notice-error">{{ error }}</p>
          <AppButton variant="outline" size="sm" @click="loadFirstPage">重试</AppButton>
        </div>

        <p v-else-if="!items.length" class="notice-state">还没有通知</p>

        <ul v-else class="notice-list">
          <li v-for="item in items" :key="item.id">
            <button
              type="button"
              class="notice-row"
              :class="{ 'notice-row--unread': !item.read }"
              @click="openItem(item)"
            >
              <span class="notice-icon" :class="`notice-icon--${toneOf(item)}`">
                <NIcon :component="iconOf(item)" :size="16" />
              </span>
              <span class="notice-main">
                <span class="notice-title-line">
                  <span class="notice-title">{{ item.title }}</span>
                  <span v-if="!item.read" class="notice-dot" aria-label="未读"></span>
                  <span class="notice-time">{{ relativeTime(item.created_at) }}</span>
                </span>
                <span v-if="item.body" class="notice-text">{{ item.body }}</span>
              </span>
            </button>
          </li>
        </ul>

        <div v-if="nextBefore" class="notice-more">
          <template v-if="loadMoreError">
            <p class="notice-error notice-more-error" role="alert">{{ loadMoreError }}</p>
            <AppButton variant="outline" size="sm" :loading="loadingMore" @click="loadMore">
              重试
            </AppButton>
          </template>
          <AppButton v-else variant="outline" size="sm" :disabled="loadingMore" @click="loadMore">
            {{ loadingMore ? '加载中…' : '加载更多' }}
          </AppButton>
        </div>
      </div>

      <template #footer>
        <div class="notice-footer">
          <AppButton variant="outline" size="sm" :loading="clearing" @click="handleClearRead">
            清空已读
          </AppButton>
          <AppButton
            variant="text"
            size="sm"
            :class="{ 'notice-readall--idle': unread === 0 }"
            :disabled="loading"
            @click="markAllRead"
          >
            全部已读
          </AppButton>
        </div>
      </template>
  </AppDrawer>
</template>

<style scoped>
.notice-readall--idle {
  opacity: var(--app-btn-disabled-opacity);
}

.notice-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px 20px 20px;
}

.notice-state {
  margin: 0;
  padding: 20px 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  font-size: 0.875rem;
  color: var(--muted-foreground);
}

.notice-error {
  margin: 0;
  color: var(--destructive);
  line-height: 1.5;
}

.notice-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.notice-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.2s ease, border-color 0.2s ease;
}

.notice-row:hover,
.notice-row:focus-visible {
  background: var(--muted);
}

.notice-row:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 1px;
}

.notice-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: var(--muted);
  color: var(--muted-foreground);
}

.notice-icon--success {
  color: var(--success);
  background: color-mix(in srgb, var(--success) 14%, transparent);
}

.notice-icon--danger {
  color: var(--destructive);
  background: color-mix(in srgb, var(--destructive) 14%, transparent);
}

.notice-icon--warning {
  color: var(--warning);
  background: color-mix(in srgb, var(--warning) 14%, transparent);
}

.notice-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.notice-title-line {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
}

.notice-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.875rem;
  line-height: 1.4;
  color: var(--muted-foreground);
}

.notice-row--unread .notice-title {
  color: var(--foreground);
  font-weight: 600;
}

.notice-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  corner-shape: round;
  background: var(--destructive);
}

.notice-text {
  font-size: 0.8125rem;
  line-height: 1.5;
  color: var(--muted-foreground);
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.notice-time {
  flex: none;
  margin-left: auto;
  white-space: nowrap;
  font-size: 0.75rem;
  color: var(--muted-foreground);
  opacity: 0.8;
}

.notice-more {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding-top: 4px;
}

.notice-more-error {
  margin: 0;
  text-align: center;
  font-size: 0.8125rem;
  line-height: 1.5;
}

.notice-footer {
  display: flex;
  justify-content: flex-start;
  gap: 8px;
  width: 100%;
}
</style>
