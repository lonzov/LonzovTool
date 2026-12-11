<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { NAvatar, NDropdown, NInput, NInputNumber, useMessage } from 'naive-ui'
import { createAvatar } from '@dicebear/core'
import { identicon } from '@dicebear/collection'
import {
  ArrowClockwise24Regular,
  Add24Regular,
  ChevronDown16Regular,
  TicketDiagonal24Regular,
} from '@vicons/fluent'
import AppButton from '../../components/ui/AppButton.vue'
import AppModal from '../../components/ui/AppModal.vue'
import ConsolePanel from '../components/ConsolePanel.vue'
import ConsoleSkeleton from '../components/ConsoleSkeleton.vue'
import { confirmDialog } from '../../composables/useConfirm.js'
import { consoleFetch } from '../consoleRequest.js'
import { copyText } from '../../utils/clipboard.js'

/**
 * 邀请码。
 *
 * 它是注册渠道归因，不是反滥用手段：公开注册开放后注册不依赖邀请码，
 * 这里的用量与来源只用于看「谁带来的用户」。
 */

const route = useRoute()
const router = useRouter()
const message = useMessage()

const INVITES_URL = '/api/v1/console/invites'

const rows = ref([])
const linkedInvite = ref(null)
const linkedId = computed(() => {
  const value = Number(route.query.id)
  return Number.isSafeInteger(value) && value > 0 ? value : 0
})
const visibleRows = computed(() => {
  if (!linkedInvite.value) return rows.value
  return [linkedInvite.value, ...rows.value.filter((item) => item.id !== linkedInvite.value.id)]
})
const loading = ref(false)
const errorText = ref('')
const busyId = ref(0)
let loadVersion = 0

const createOpen = ref(false)
const draft = ref({ note: '', max_uses: 1, expires_in_days: 30 })
const creating = ref(false)
const createError = ref('')

function gotUnauthorized(e) {
  if (e?.code !== 'unauthorized') return false
  router.replace({ path: '/login', query: { redirect: route.fullPath } })
  return true
}

function formatTime(timestamp) {
  const value = Number(timestamp) || 0
  if (!value) return '—'
  const date = new Date(value * 1000)
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

const now = Math.floor(Date.now() / 1000)

const STATUS_TONES = {
  usable: { label: '可用', tone: 'success' },
  expired: { label: '已过期', tone: 'warning' },
  exhausted: { label: '已用完', tone: 'warning' },
  disabled: { label: '已停用', tone: 'destructive' },
}

function statusOf(item) {
  if (item.disabled) return STATUS_TONES.disabled
  if (item.expires_at && Number(item.expires_at) <= now) return STATUS_TONES.expired
  if (item.max_uses > 0 && item.used_count >= item.max_uses) return STATUS_TONES.exhausted
  return STATUS_TONES.usable
}

function usageText(item) {
  const used = Number(item.used_count) || 0
  const max = Number(item.max_uses) || 0
  return `${used}/${max > 0 ? max : '不限'}`
}

function lastUsedText(item) {
  return item.last_used_at ? formatTime(item.last_used_at) : '从未使用'
}

async function load() {
  const version = ++loadVersion
  loading.value = true
  errorText.value = ''
  const id = linkedId.value
  if (linkedInvite.value?.id !== id) linkedInvite.value = null
  const [list, target] = await Promise.allSettled([
    consoleFetch(INVITES_URL),
    id ? consoleFetch(`${INVITES_URL}/${id}`) : null,
  ])
  if (version !== loadVersion) return
  try {
    if (list.status === 'fulfilled') {
      rows.value = Array.isArray(list.value?.items) ? list.value.items : []
    } else if (!gotUnauthorized(list.reason)) {
      errorText.value = list.reason?.message || '读取邀请码失败，请稍后重试'
    }
    if (!id) return
    linkedInvite.value = target.status === 'fulfilled' ? target.value : rows.value.find((item) => item.id === id) || null
    if (linkedInvite.value && route.query.details === '1') openDetails(linkedInvite.value)
    if (!linkedInvite.value && target.status === 'rejected' && !gotUnauthorized(target.reason)) {
      errorText.value = target.reason?.message || '读取来源邀请码失败，请稍后重试'
    }
  } finally {
    loading.value = false
  }
}

function openCreate() {
  draft.value = { note: '', max_uses: 1, expires_in_days: 30 }
  createError.value = ''
  createOpen.value = true
}

async function submitCreate() {
  if (creating.value) return
  creating.value = true
  createError.value = ''
  try {
    await consoleFetch(INVITES_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        note: draft.value.note.trim(),
        max_uses: Number(draft.value.max_uses) || 1,
        expires_in_days: Number(draft.value.expires_in_days) || 30,
      }),
    })
    createOpen.value = false
    message.success('邀请码已创建')
    await load()
  } catch (e) {
    if (gotUnauthorized(e)) return
    createError.value = e?.message || '创建失败，请稍后重试'
  } finally {
    creating.value = false
  }
}

async function copyCode(item) {
  const ok = await copyText(item.code)
  if (ok) message.success('邀请码已复制')
  else message.warning('复制失败，请手动选择复制')
}

async function copyLink(item) {
  const url = `${window.location.origin}/register?code=${encodeURIComponent(item.code)}`
  const ok = await copyText(url)
  if (ok) message.success('注册链接已复制')
  else message.warning('复制失败，请手动选择复制')
}

async function toggleDisabled(item) {
  const next = !item.disabled
  if (next) {
    const confirmed = await confirmDialog({
      title: '停用邀请码',
      message: `停用后「${item.code}」不能再用于注册，已注册的账号不受影响。`,
      confirmText: '停用',
      danger: true,
    })
    if (!confirmed) return
  }
  busyId.value = item.id
  try {
    await consoleFetch(`${INVITES_URL}/${item.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ disabled: next }),
    })
    item.disabled = next
    message.success(next ? '邀请码已停用' : '邀请码已启用')
  } catch (e) {
    if (gotUnauthorized(e)) return
    message.error(e?.message || '操作失败，请稍后重试')
  } finally {
    busyId.value = 0
  }
}

/* 用码注册的账号就在本页看，不必跳去访客列表再筛一次 */
const accountModal = ref(false)
const accountRows = ref([])
const accountAvatars = computed(() =>
  new Map(
    accountRows.value.map(({ uid }) => {
      const svg = createAvatar(identicon, { seed: String(uid || ''), size: 72 }).toString()
      return [uid, `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`]
    }),
  ),
)
const accountLoading = ref(false)
const accountError = ref('')
const accountTitle = ref('')

async function openAccountList(item) {
  accountTitle.value = `邀请码 ${item.code} 注册的账号`
  accountRows.value = []
  accountError.value = ''
  accountModal.value = true
  accountLoading.value = true
  try {
    const payload = await consoleFetch(
      `/api/v1/console/members?invite_id=${item.id}&limit=100`,
    )
    accountRows.value = Array.isArray(payload?.items) ? payload.items : []
  } catch (e) {
    if (gotUnauthorized(e)) return
    accountError.value = e?.message || '读取账号失败，请稍后重试'
  } finally {
    accountLoading.value = false
  }
}

function formatDateTime(timestamp) {
  const value = Number(timestamp) || 0
  if (!value) return '—'
  const date = new Date(value * 1000)
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

async function deleteInvite(item) {
  const confirmed = await confirmDialog({
    title: '删除邀请码',
    message: `删除后「${item.code}」不可恢复，已注册的账号不受影响。`,
    confirmText: '删除',
    danger: true,
  })
  if (!confirmed) return
  busyId.value = item.id
  try {
    await consoleFetch(`${INVITES_URL}/${item.id}`, { method: 'DELETE' })
    message.success('邀请码已删除')
    if (linkedId.value === item.id) {
      if (detailsOpen.value) detailsOpen.value = false
      const query = { ...route.query }
      delete query.id
      delete query.details
      await router.replace({ query })
    } else {
      await load()
    }
  } catch (e) {
    if (gotUnauthorized(e)) return
    message.error(e?.message || '删除失败，请稍后重试')
  } finally {
    busyId.value = 0
  }
}

const moreOptions = (item) => {
  const options = [
    { label: '查看详情', key: 'details' },
    { label: '查看注册账号', key: 'accounts', disabled: !Number(item.used_count) },
    { type: 'divider', key: 'divider-copy' },
    {
      label: '复制',
      key: 'copy',
      children: [
        { label: '邀请码', key: 'copy-code' },
        { label: '注册链接', key: 'copy-link' },
      ],
    },
    { type: 'divider', key: 'divider-actions' },
    {
      label: item.disabled ? '启用' : '停用',
      key: 'toggle',
      disabled: busyId.value === item.id,
    },
  ]
  if (item.disabled) {
    options.push({
      label: '删除',
      key: 'delete',
      disabled: busyId.value === item.id,
      props: { style: { color: 'var(--destructive)' } },
    })
  }
  return options
}

const details = ref(null)
const detailsOpen = ref(false)

function openDetails(item) {
  details.value = item
  detailsOpen.value = true
}

function updateDetailsOpen(show) {
  detailsOpen.value = show
  if (!show && route.query.details === '1') {
    const query = { ...route.query }
    delete query.details
    router.replace({ query })
  }
}

function onMoreSelect(key, item) {
  if (key === 'details') openDetails(item)
  else if (key === 'copy-link') copyLink(item)
  else if (key === 'copy-code') copyCode(item)
  else if (key === 'accounts') openAccountList(item)
  else if (key === 'toggle') toggleDisabled(item)
  else if (key === 'delete') deleteInvite(item)
}

const createActions = computed(() => [
  { text: '取消', variant: 'outline', onClick: () => (createOpen.value = false) },
  {
    text: creating.value ? '创建中…' : '创建',
    variant: 'fill',
    disabled: creating.value,
    onClick: submitCreate,
  },
])

watch(linkedId, () => {
  detailsOpen.value = false
  load()
})
onMounted(load)
</script>

<template>
  <ConsolePanel title="邀请码列表">
    <template #extra>
      <div class="head-actions">
        <AppButton
          variant="outline"
          size="sm"
          :icon="ArrowClockwise24Regular"
          icon-only
          label="刷新邀请码"
          :disabled="loading"
          @click="load"
        />
        <AppButton variant="solid" size="sm" :icon="Add24Regular" @click="openCreate">
          新建
        </AppButton>
      </div>
    </template>

    <p v-if="errorText" class="inline-hint inline-hint--error" role="alert">{{ errorText }}</p>

    <div v-if="loading && !visibleRows.length" class="invite-table" aria-hidden="true">
      <div class="invite-row invite-row--head">
        <span>邀请码</span>
        <span>备注</span>
        <span>状态 / 用量</span>
        <span class="col-actions">操作</span>
      </div>
      <div v-for="index in 5" :key="index" class="invite-row">
        <span class="cell-code">
          <ConsoleSkeleton :width="index % 2 ? 72 : 58" height="1.2em" />
        </span>
        <span class="cell-note">
          <ConsoleSkeleton width="72%" height="0.9em" />
        </span>
        <span class="cell-status">
          <ConsoleSkeleton :width="76" :height="20" class="skeleton-pill" radius="var(--radius-full)" />
        </span>
        <span class="col-actions">
          <ConsoleSkeleton :width="68" :height="30" class="skeleton-pill" radius="var(--radius-full)" />
        </span>
      </div>
    </div>

    <p v-else-if="!visibleRows.length && !errorText" class="inline-hint">还没有创建邀请码</p>

    <div v-else-if="visibleRows.length" class="invite-table">
      <div class="invite-row invite-row--head">
        <span>邀请码</span>
        <span>备注</span>
        <span>状态 / 用量</span>
        <span class="col-actions">操作</span>
      </div>
      <div v-for="item in visibleRows" :key="item.id" class="invite-row">
        <span class="cell-code">
          <span class="code-main">
            <TicketDiagonal24Regular class="code-icon" />
            <span class="code-text" :title="item.code">{{ item.code }}</span>
          </span>
        </span>
        <span class="cell-note" :title="item.note || undefined">
          <template v-if="item.note"><span class="cell-label">备注 </span>{{ item.note }}</template>
          <span v-else class="cell-muted">—</span>
        </span>
        <span class="cell-status">
          <span class="status-pill" :class="`status-pill--${statusOf(item).tone}`">
            {{ statusOf(item).label }} {{ usageText(item) }}
          </span>
        </span>
        <span class="col-actions">
          <NDropdown
            trigger="click"
            placement="bottom-end"
            :options="moreOptions(item)"
            @select="key => onMoreSelect(key, item)"
          >
            <AppButton
              variant="outline"
              size="sm"
              :icon="ChevronDown16Regular"
              icon-position="end"
              aria-haspopup="menu"
              :aria-label="`邀请码 ${item.code} 的操作`"
            >
              操作
            </AppButton>
          </NDropdown>
        </span>
      </div>
    </div>
  </ConsolePanel>

  <AppModal
    :show="detailsOpen"
    title="邀请码详情"
    :max-width="420"
    :auto-focus="false"
    content-scrollable
    @update:show="updateDetailsOpen"
  >
    <dl v-if="details" class="invite-details">
      <dt>邀请码</dt>
      <dd>{{ details.code }}</dd>
      <dt>备注</dt>
      <dd>{{ details.note || '未填写' }}</dd>
      <dt>创建者</dt>
      <dd>{{ details.created_by || '未知账号' }}</dd>
      <dt>最近使用</dt>
      <dd>{{ lastUsedText(details) }}</dd>
    </dl>
  </AppModal>

  <AppModal
    v-model:show="accountModal"
    :title="accountTitle"
    description="按注册时间倒序，最多显示最近 100 个"
    :max-width="520"
    :auto-focus="false"
  >
    <p v-if="accountLoading" class="inline-hint">正在读取…</p>
    <p v-else-if="accountError" class="inline-hint inline-hint--error" role="alert">
      {{ accountError }}
    </p>
    <p v-else-if="!accountRows.length" class="inline-hint">还没有用这个码注册的账号</p>
    <ul v-else class="account-list">
      <li v-for="row in accountRows" :key="row.uid" class="account-item">
        <NAvatar
          :src="accountAvatars.get(row.uid)"
          size="medium"
          round
          lazy
          class="corner-round"
          aria-hidden="true"
        />
        <div class="account-details">
          <span class="account-main">
            <span class="account-name">{{ row.display_name || row.email }}</span>
            <span v-if="row.disabled" class="status-pill status-pill--destructive">已停用</span>
          </span>
          <span class="account-meta">
            <span>UID {{ row.uid }}</span>
            <span>注册 {{ formatDateTime(row.created_at) }}</span>
          </span>
        </div>
      </li>
    </ul>
  </AppModal>

  <AppModal
    v-model:show="createOpen"
    title="新建邀请码"
    description="创建后可复制码或注册链接转发"
    :max-width="420"
    :auto-focus="false"
    :actions="createActions"
  >
    <div class="modal-fields">
      <label class="field-label" for="invite-note">备注</label>
      <NInput
        id="invite-note"
        v-model:value="draft.note"
        maxlength="120"
        placeholder="例如：发给贴吧那位"
        :disabled="creating"
      />
      <label class="field-label" for="invite-uses">可用次数</label>
      <NInputNumber
        id="invite-uses"
        v-model:value="draft.max_uses"
        :min="1"
        :max="50"
        :disabled="creating"
      />
      <label class="field-label" for="invite-days">有效期（天）</label>
      <NInputNumber
        id="invite-days"
        v-model:value="draft.expires_in_days"
        :min="1"
        :max="365"
        :disabled="creating"
      />
      <p v-if="createError" class="field-error" role="alert">{{ createError }}</p>
    </div>
  </AppModal>
</template>

<style scoped>
.head-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.invite-table {
  display: flex;
  flex-direction: column;
}

.invite-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr) 112px 76px;
  align-items: center;
  gap: 12px;
  padding: 10px 0;
  border-bottom: 1px solid var(--border);
  transition: border-color 0.4s ease;
}

.invite-row:last-child {
  border-bottom: none;
}

.invite-row--head {
  padding-top: 0;
  color: var(--subtle-foreground);
  font-size: 0.75rem;
  transition: color 0.4s ease;
}

.code-main {
  display: flex;
  align-items: center;
  gap: 6px;
  overflow: hidden;
  color: var(--foreground);
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 0.875rem;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: color 0.4s ease;
}

.code-icon {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  color: var(--subtle-foreground);
}

.code-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cell-note {
  overflow: hidden;
  color: var(--foreground);
  font-size: 0.875rem;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: color 0.4s ease;
}

.cell-muted {
  color: var(--subtle-foreground);
  transition: color 0.4s ease;
}

.cell-status {
  display: flex;
  align-items: center;
}

.status-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border: 1px solid transparent;
  border-radius: var(--radius-full);
  corner-shape: round;
  font-size: 0.75rem;
  white-space: nowrap;
  transition: color 0.4s ease, background-color 0.4s ease, border-color 0.4s ease;
}

.status-pill--success {
  color: var(--success);
  background: color-mix(in srgb, var(--success) 14%, transparent);
  border-color: color-mix(in srgb, var(--success) 28%, transparent);
}

.status-pill--warning {
  color: var(--warning);
  background: color-mix(in srgb, var(--warning) 14%, transparent);
  border-color: color-mix(in srgb, var(--warning) 28%, transparent);
}

.status-pill--destructive {
  color: var(--destructive);
  background: color-mix(in srgb, var(--destructive) 14%, transparent);
  border-color: color-mix(in srgb, var(--destructive) 28%, transparent);
}

.cell-label {
  display: none;
}

/* 骨架块按胶囊形状展示，与真实标签保持同一曲率 */
.skeleton-pill {
  corner-shape: round;
}

.col-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}

.invite-details {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: 12px;
  margin: 0;
  font-size: 0.875rem;
}

.invite-details dt {
  color: var(--muted-foreground);
  transition: color var(--duration-theme) var(--ease-theme);
}

.invite-details dd {
  margin: 0;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.modal-fields {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.field-label {
  color: var(--foreground);
  font-size: 0.8125rem;
  font-weight: 500;
  transition: color 0.4s ease;
}

.field-error {
  margin: 0;
  color: var(--destructive);
  font-size: 0.875rem;
  line-height: 1.5;
}

.account-list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.account-item {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 12px;
  padding: 8px 0;
  border-top: 1px solid var(--border);
  transition: border-color 0.4s ease;
}

.account-item:first-child {
  border-top: none;
  padding-top: 0;
}

.account-main {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--foreground);
  flex-wrap: wrap;
  font-size: 0.875rem;
  transition: color 0.4s ease;
}

.account-name {
  overflow-wrap: anywhere;
  min-width: 0;
}

.account-details {
  display: grid;
  gap: 2px;
}

.account-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 10px;
  color: var(--muted-foreground);
  font-size: 0.75rem;
  overflow-wrap: anywhere;
  transition: color 0.4s ease;
}

@media (width <= 640px) {
  .invite-row--head {
    display: none;
  }

  .invite-row {
    grid-template-areas:
      'code actions'
      'note status';
    grid-template-columns: minmax(0, 1fr) auto;
    row-gap: 4px;
  }

  .cell-code {
    grid-area: code;
  }

  .cell-note {
    grid-area: note;
  }

  .cell-status {
    grid-area: status;
    justify-content: flex-end;
  }

  .col-actions {
    grid-area: actions;
  }

  .cell-label {
    display: inline;
    color: var(--muted-foreground);
    font-size: 0.8125rem;
    font-weight: 500;
    transition: color var(--duration-theme) var(--ease-theme);
  }
}
</style>
