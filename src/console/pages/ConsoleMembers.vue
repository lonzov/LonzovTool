<script setup>
import { computed, h, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { NAvatar, NDropdown, NForm, NFormItem, NIcon, NInput, NTag, useMessage } from 'naive-ui'
import { createAvatar } from '@dicebear/core'
import { identicon } from '@dicebear/collection'
import {
  ArrowClockwise24Regular,
  CheckmarkCircle24Regular,
  ChevronDown16Regular,
  Dismiss16Regular,
  Eye24Regular,
  Key24Regular,
  LockClosed24Regular,
  PlugDisconnected24Regular,
  Prohibited24Regular,
  Search16Regular,
  ShieldKeyhole24Regular,
} from '@vicons/fluent'
import AppButton from '../../components/ui/AppButton.vue'
import AppModal from '../../components/ui/AppModal.vue'
import CapabilityBanModal from '../components/CapabilityBanModal.vue'
import ConsolePanel from '../components/ConsolePanel.vue'
import ConsoleSkeleton from '../components/ConsoleSkeleton.vue'
import { confirmDialog } from '../../composables/useConfirm.js'
import { submitOnEnter } from '../../utils/enterSubmit.js'
import { consoleFetch } from '../consoleRequest.js'
import { checkPasswordLength, checkPasswordRemote } from '../passwordStrength.js'
import { useSensitiveTrust } from '../useSensitiveTrust.js'

const route = useRoute()
const router = useRouter()
const message = useMessage()
const { ensureTrust, ensureReceipt } = useSensitiveTrust()

const MEMBERS_URL = '/api/v1/console/members'
const PAGE_SIZE = 50
const searchInputTheme = { paddingMedium: '0 4px 0 12px' }

const rows = ref([])
const keyword = ref('')
const appliedKeyword = ref('')
const inviteId = computed(() => {
  const value = Number(route.query.invite_id)
  return Number.isSafeInteger(value) && value > 0 ? value : 0
})
const nextCursor = ref('')
const total = ref(0)
const loading = ref(false)
const errorText = ref('')
const busyUid = ref(0)
const detail = ref(null)
const detailOpen = ref(false)
const banOpen = ref(false)
const banTarget = ref({ uid: 0, label: '' })
const reset = ref({ show: false, uid: 0, email: '', password: '', saving: false })
const resetSubmitted = ref(false)
const resetServerCheck = ref({ status: '', message: '' })
const hasFilter = computed(() => !!appliedKeyword.value || !!inviteId.value)
const avatars = computed(() => new Map(rows.value.map(({ uid }) => [uid, avatarFor(uid)])))

const resetPasswordCheck = computed(() => {
  if (resetSubmitted.value && !reset.value.password) {
    return { status: 'error', message: '请填写新的临时密码', blocked: true }
  }
  const local = checkPasswordLength(reset.value.password)
  return {
    status: local.status || resetServerCheck.value.status,
    message: local.message || resetServerCheck.value.message,
    blocked: local.blocked,
  }
})

let requestVersion = 0

watch(
  () => reset.value.password,
  () => {
    resetServerCheck.value = { status: '', message: '' }
  },
)

function gotUnauthorized(e) {
  if (e?.code !== 'unauthorized') return false
  router.replace({ path: '/login', query: { redirect: route.fullPath } })
  return true
}

function formatTime(timestamp) {
  const value = Number(timestamp) || 0
  if (!value) return '—'
  return new Date(value * 1000).toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  })
}

function avatarFor(uid) {
  const svg = createAvatar(identicon, { seed: String(uid || ''), size: 72 }).toString()
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}

function menuIcon(component) {
  return () => h(NIcon, { component, size: 16 })
}

/** 封禁剩余时长只用于展示，精确到期时间放在 title 里 */
function formatRemaining(seconds) {
  const total = Math.floor(Number(seconds) || 0)
  if (total <= 0) return '已到期'
  const days = Math.floor(total / 86400)
  const hours = Math.floor((total % 86400) / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  if (days) return hours ? `${days} 天 ${hours} 小时` : `${days} 天`
  if (hours) return minutes ? `${hours} 小时 ${minutes} 分` : `${hours} 小时`
  if (minutes) return `${minutes} 分钟`
  return '不到 1 分钟'
}

function banSummary(item) {
  return (item.bans || [])
    .map((ban) => `${ban.capability_label || ban.capability}：剩余 ${formatRemaining(ban.remaining_seconds)}`)
    .join('\n')
}

function openBans(item) {
  banTarget.value = { uid: item.uid, label: item.display_name || item.email || '' }
  banOpen.value = true
}

/** 封禁弹窗返回该账号生效中的封禁列表，直接替换本行数据，不再整页重拉 */
function onBansUpdated(bans) {
  if (!Array.isArray(bans)) return
  const uid = banTarget.value.uid
  const row = rows.value.find((item) => item.uid === uid)
  if (row) row.bans = bans
  if (detail.value?.uid === uid) detail.value.bans = bans
}

async function load(reset = true) {
  if (!reset && (loading.value || !nextCursor.value)) return
  const version = ++requestVersion
  loading.value = true
  errorText.value = ''
  const query = new URLSearchParams({ limit: String(PAGE_SIZE), sort: 'uid_desc' })
  if (appliedKeyword.value) query.set('query', appliedKeyword.value)
  if (inviteId.value) query.set('invite_id', String(inviteId.value))
  if (reset) {
    nextCursor.value = ''
    rows.value = []
  } else {
    query.set('cursor', nextCursor.value)
  }
  try {
    const payload = await consoleFetch(`${MEMBERS_URL}?${query}`)
    if (version !== requestVersion) return
    const items = Array.isArray(payload?.items) ? payload.items : []
    rows.value = reset ? items : rows.value.concat(items)
    nextCursor.value = payload?.next_cursor || ''
    total.value = Number(payload?.total) || 0
  } catch (e) {
    if (version !== requestVersion || gotUnauthorized(e)) return
    errorText.value = e?.message || '读取访客列表失败，请稍后重试'
  } finally {
    if (version === requestVersion) loading.value = false
  }
}

function search() {
  appliedKeyword.value = keyword.value.trim()
  load()
}

function onSearchEnter(event) {
  if (event.isComposing || event.target.tagName !== 'INPUT') return
  event.preventDefault()
  search()
}

function clearSearch() {
  keyword.value = ''
  search()
}

function clearInviteFilter() {
  const query = { ...route.query }
  delete query.invite_id
  router.replace({ query })
}

function inviteRoute(item) {
  return { path: '/console/invites', query: { id: item.invite_code_id, details: '1' } }
}

function actionOptions(item) {
  const busy = !!busyUid.value
  return [
    { label: '查看详情', key: 'details', icon: menuIcon(Eye24Regular) },
    { label: '下线全部设备', key: 'revoke', disabled: item.disabled || busy, icon: menuIcon(PlugDisconnected24Regular) },
    { type: 'divider', key: 'divider-reset' },
    {
      label: '重置验证',
      key: 'reset-verify',
      disabled: busy,
      icon: menuIcon(ShieldKeyhole24Regular),
      children: [
        { label: '重置密码', key: 'reset-password', icon: menuIcon(Key24Regular) },
        { label: '重置动态口令', key: 'reset-totp', disabled: !item.totp_enabled, icon: menuIcon(ShieldKeyhole24Regular) },
      ],
    },
    { type: 'divider', key: 'divider-status' },
    {
      label: item.disabled ? '启用账号' : '停用账号',
      key: 'toggle',
      disabled: busy,
      icon: menuIcon(item.disabled ? CheckmarkCircle24Regular : Prohibited24Regular),
    },
    { label: '管理封禁', key: 'ban', icon: menuIcon(LockClosed24Regular) },
  ]
}

async function runAction(key, item) {
  if (key === 'details') {
    detail.value = item
    detailOpen.value = true
    return
  }
  if (key === 'ban') {
    openBans(item)
    return
  }
  if (busyUid.value) return
  if (key === 'reset-password') {
    openResetPassword(item)
    return
  }
  if (key === 'reset-totp') {
    await resetTotp(item)
    return
  }
  const next = !item.disabled
  const revoke = key === 'revoke'
  busyUid.value = item.uid
  try {
    if (revoke || next) {
      const confirmed = await confirmDialog({
        title: revoke ? '下线全部设备' : '停用账号',
        message: revoke
          ? `将撤销 ${item.email} 的全部登录会话，该账号的所有设备都需要重新登录。`
          : `停用后 ${item.email} 将无法登录，已登录的设备会立即下线。`,
        confirmText: revoke ? '全部下线' : '停用',
        danger: true,
      })
      if (!confirmed) return
    }
    if (!(await ensureTrust())) return
    if (revoke) {
      const payload = await consoleFetch(`${MEMBERS_URL}/${item.uid}/revoke-sessions`, { method: 'POST' })
      updateRow({ ...item, last_seen_at: 0 })
      message.success(`已撤销 ${Number(payload?.revoked) || 0} 个会话`)
      return
    }
    const updated = await consoleFetch(`${MEMBERS_URL}/${item.uid}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ disabled: next }),
    })
    updateRow(updated)
    message.success(next ? '账号已停用' : '账号已启用')
  } catch (e) {
    if (!gotUnauthorized(e)) message.error(e?.message || '操作失败，请稍后重试')
  } finally {
    busyUid.value = 0
  }
}

function openResetPassword(item) {
  resetSubmitted.value = false
  resetServerCheck.value = { status: '', message: '' }
  reset.value = { show: true, uid: item.uid, email: item.email, password: '', saving: false }
}

async function submitResetPassword() {
  if (reset.value.saving) return
  resetSubmitted.value = true
  if (!reset.value.password || resetPasswordCheck.value.blocked) return
  reset.value.saving = true
  try {
    const verdict = await checkPasswordRemote(reset.value.password, reset.value.email)
    if (!verdict.ok) {
      resetServerCheck.value = { status: 'error', message: verdict.reason }
      return
    }
    // 弱密码在身份确认前就打回：没必要为一次注定失败的提交做两步验证
    const token = await ensureReceipt('重置访客密码前需要确认是你本人')
    if (!token) return
    await consoleFetch(`${MEMBERS_URL}/${reset.value.uid}/password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Verify-Token': token },
      body: JSON.stringify({ password: reset.value.password }),
    })
    message.success('密码已重置，该账号已登录的设备全部退出')
    reset.value.show = false
    load()
  } catch (e) {
    if (!gotUnauthorized(e)) message.error(e?.message || '重置密码失败，请稍后重试')
  } finally {
    reset.value.saving = false
  }
}

async function resetTotp(item) {
  busyUid.value = item.uid
  try {
    const confirmed = await confirmDialog({
      title: '重置动态口令',
      message: `将关闭 ${item.email} 的动态口令验证。关闭后该账号登录不再要求动态口令，用户可自行重新开启绑定。`,
      confirmText: '关闭动态口令',
      danger: true,
    })
    if (!confirmed) return
    const token = await ensureReceipt('关闭动态口令前需要确认是你本人')
    if (!token) return
    await consoleFetch(`${MEMBERS_URL}/${item.uid}/totp/reset`, {
      method: 'POST',
      headers: { 'X-Verify-Token': token },
    })
    updateRow({ ...item, totp_enabled: false })
    message.success('动态口令已关闭，用户可自行重新开启绑定')
    load()
  } catch (e) {
    if (!gotUnauthorized(e)) {
      if (e?.code === 'totp_not_enabled') updateRow({ ...item, totp_enabled: false })
      message.error(e?.message || '操作失败，请稍后重试')
    }
  } finally {
    busyUid.value = 0
  }
}

function updateRow(updated) {
  const row = rows.value.find((item) => item.uid === updated.uid)
  if (row) Object.assign(row, updated)
  if (detail.value?.uid === updated.uid) Object.assign(detail.value, updated)
}

watch(inviteId, () => load())
onMounted(() => load())
</script>

<template>
  <ConsolePanel title="访客列表">
    <template #extra>
      <AppButton
        size="sm"
        :icon="ArrowClockwise24Regular"
        icon-only
        label="刷新访客列表"
        :disabled="loading"
        @click="load()"
      />
    </template>

    <form class="toolbar" role="search" @submit.prevent="search">
      <NInput
        v-model:value="keyword"
        class="toolbar-search"
        size="medium"
        :input-props="{ 'aria-label': '搜索邮箱或 UID', enterkeyhint: 'search' }"
        placeholder="搜索邮箱或 UID"
        :theme-overrides="searchInputTheme"
        @keydown.enter="onSearchEnter"
      >
        <template #suffix>
          <AppButton
            variant="text"
            size="xs"
            :type="keyword ? 'button' : 'submit'"
            :icon="keyword ? Dismiss16Regular : Search16Regular"
            icon-only
            :label="keyword ? '清空搜索' : '搜索'"
            @click="keyword && clearSearch()"
          />
        </template>
      </NInput>
      <NTag v-if="inviteId" closable @close="clearInviteFilter">邀请码来源</NTag>
      <span v-if="hasFilter && !loading && !errorText" class="toolbar-count" role="status">
        {{ total }} 个结果
      </span>
    </form>

    <p v-if="errorText" class="inline-hint inline-hint--error" role="alert">{{ errorText }}</p>

    <div v-if="loading || rows.length" class="member-table" role="table" aria-label="访客账号" :aria-busy="loading">
      <div class="member-row member-row--head" role="row">
        <span class="cell-uid" role="columnheader" aria-sort="descending">UID</span>
        <span class="cell-account" role="columnheader">账号</span>
        <span class="cell-tier" role="columnheader">等级</span>
        <span class="col-actions" role="columnheader">操作</span>
      </div>
      <template v-if="loading && !rows.length">
        <div v-for="index in 5" :key="index" class="member-row" aria-hidden="true">
          <span class="cell-uid"><ConsoleSkeleton :width="28" height="1em" /></span>
          <span class="cell-account">
            <ConsoleSkeleton :width="34" :height="34" circle />
            <span class="account-copy">
              <ConsoleSkeleton width="72%" height="1em" />
              <ConsoleSkeleton width="82%" height="1em" />
            </span>
          </span>
          <span class="cell-tier"><ConsoleSkeleton :width="28" height="1em" /></span>
          <span class="col-actions"><ConsoleSkeleton :width="64" :height="30" /></span>
        </div>
      </template>
      <div v-for="item in rows" :key="item.uid" class="member-row" role="row">
        <span class="cell-uid" role="cell"><span class="uid-label">UID</span>{{ item.uid }}</span>
        <span class="cell-account" role="cell">
          <NAvatar
            :src="avatars.get(item.uid)"
            size="medium"
            round
            lazy
            class="corner-round"
            aria-hidden="true"
          />
          <span class="account-copy">
            <span class="account-name">
              {{ item.display_name || item.email }}
            </span>
            <span v-if="item.display_name && item.display_name !== item.email" class="account-email">
              {{ item.email }}
            </span>
          </span>
        </span>
        <span class="cell-tier" role="cell">
          <span>Lv.{{ item.tier }}</span>
          <NTag v-if="item.disabled" type="error" size="small">已停用</NTag>
          <NTag v-if="item.bans?.length" type="warning" size="small" :title="banSummary(item)">封禁中</NTag>
        </span>
        <span class="col-actions" role="cell">
          <NDropdown trigger="click" placement="bottom-end" :options="actionOptions(item)" @select="key => runAction(key, item)">
            <AppButton
              size="sm"
              :icon="ChevronDown16Regular"
              icon-position="end"
              aria-haspopup="menu"
              :aria-label="`UID ${item.uid} 的操作`"
            >操作</AppButton>
          </NDropdown>
        </span>
      </div>
    </div>
    <p v-else-if="!errorText" class="inline-hint">
      {{ hasFilter ? '没有符合条件的访客账号' : '还没有注册的访客账号' }}
    </p>

    <div v-if="nextCursor" class="panel-more">
      <AppButton size="sm" :disabled="loading" @click="load(false)">
        {{ loading ? '加载中…' : '加载更多' }}
      </AppButton>
    </div>
  </ConsolePanel>

  <AppModal v-model:show="detailOpen" title="访客账号详情" :max-width="480" :auto-focus="false" content-scrollable>
    <dl v-if="detail" class="member-details">
      <dt>UID</dt><dd>{{ detail.uid }}</dd>
      <dt>显示名</dt><dd>{{ detail.display_name || '未设置' }}</dd>
      <dt>邮箱</dt><dd>{{ detail.email }}</dd>
      <dt>等级</dt><dd>Lv.{{ detail.tier }}</dd>
      <dt>注册来源</dt>
      <dd>
        <RouterLink v-if="detail.invite_code_id" class="invite-link" :to="inviteRoute(detail)">
          {{ detail.invite_code || '查看邀请码' }}
        </RouterLink>
        <template v-else>{{ detail.invite_code || '直接注册' }}</template>
      </dd>
      <dt>账号状态</dt><dd>{{ detail.disabled ? '已停用' : '已启用' }}</dd>
      <dt>封禁</dt>
      <dd>
        <span v-if="!detail.bans?.length" class="detail-muted">无</span>
        <ul v-else class="detail-bans">
          <li v-for="ban in detail.bans" :key="ban.id" class="detail-ban">
            <span class="detail-ban-head">
              {{ ban.capability_label || ban.capability }}
              <span class="detail-ban-remaining">剩余 {{ formatRemaining(ban.remaining_seconds) }}</span>
            </span>
            <span v-if="ban.reason" class="detail-ban-reason">{{ ban.reason }}</span>
          </li>
        </ul>
      </dd>
      <dt>注册时间</dt><dd>{{ formatTime(detail.created_at) }}</dd>
      <dt>最近会话活动</dt><dd>{{ detail.last_seen_at ? formatTime(detail.last_seen_at) : '无有效会话' }}</dd>
    </dl>
  </AppModal>

  <CapabilityBanModal
    v-model:show="banOpen"
    :uid="banTarget.uid"
    :account-label="banTarget.label"
    @updated="onBansUpdated"
  />

  <AppModal
    v-model:show="reset.show"
    title="重置密码"
    :max-width="420"
    :auto-focus="false"
    :actions="[
      { text: '取消', variant: 'outline', onClick: () => (reset.show = false) },
      {
        text: reset.saving ? '重置中…' : '重置',
        variant: 'fill',
        disabled: reset.saving,
        onClick: submitResetPassword,
      },
    ]"
  >
    <NForm label-placement="top" @keydown.enter="submitOnEnter($event, submitResetPassword)">
      <p class="form-note">为 <span class="mono">{{ reset.email }}</span> 设置一次性临时密码：该账号下次登录必须修改，已登录设备全部下线。</p>
      <NFormItem
        label="新的临时密码"
        :validation-status="resetPasswordCheck.status || undefined"
        :feedback="resetPasswordCheck.message || undefined"
      >
        <NInput
          v-model:value="reset.password"
          type="password"
          show-password-on="click"
          maxlength="1024"
          placeholder="至少满足服务端的密码强度要求"
          :disabled="reset.saving"
        />
      </NFormItem>
    </NForm>
  </AppModal>
</template>

<style scoped>
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  margin-bottom: 12px;
}

.toolbar-search {
  width: min(100%, 320px);
}

.toolbar-count {
  color: var(--muted-foreground);
  font-size: 0.8125rem;
  transition: color var(--duration-theme) var(--ease-theme);
}

.member-row {
  display: grid;
  grid-template-columns: var(--member-columns);
  grid-column: 1 / -1;
  grid-template-columns: subgrid;
  align-items: center;
  gap: 12px;
  padding: 10px 0;
  color: var(--foreground);
  font-size: 0.875rem;
  transition: color var(--duration-theme) var(--ease-theme);
}

.member-row + .member-row {
  border-top: 1px solid var(--border);
  transition: border-color var(--duration-theme) var(--ease-theme), color var(--duration-theme) var(--ease-theme);
}

.member-row--head {
  padding-top: 0;
  color: var(--muted-foreground);
  font-size: 0.8125rem;
  transition: color var(--duration-theme) var(--ease-theme);
}

.member-table {
  --member-columns: minmax(7ch, max-content) minmax(0, 1fr) max-content max-content;

  display: grid;
  grid-template-columns: var(--member-columns);
  column-gap: 12px;
}

.cell-uid,
.cell-tier {
  font-variant-numeric: tabular-nums;
}

.uid-label {
  display: none;
}

.cell-account {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.cell-tier {
  display: flex;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
}

.account-copy {
  display: grid;
  gap: 2px;
}

.account-name,
.account-email {
  overflow-wrap: anywhere;
}

.account-email {
  color: var(--muted-foreground);
  transition: color var(--duration-theme) var(--ease-theme);
}

.invite-link {
  color: var(--foreground);
  text-decoration: underline;
  text-underline-offset: 0.2em;
  transition: color var(--duration-theme) var(--ease-theme);
}

.col-actions {
  justify-self: end;
}

.panel-more {
  display: flex;
  justify-content: center;
  padding-top: 12px;
}

.member-details {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: 12px;
  margin: 0;
  font-size: 0.875rem;
}

.member-details dt {
  color: var(--muted-foreground);
  transition: color var(--duration-theme) var(--ease-theme);
}

.member-details dd {
  margin: 0;
  overflow-wrap: anywhere;
}

.detail-muted {
  color: var(--muted-foreground);
  transition: color var(--duration-theme) var(--ease-theme);
}

.detail-bans {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.detail-ban {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.detail-ban-head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 8px;
  color: var(--foreground);
  font-weight: 500;
  transition: color var(--duration-theme) var(--ease-theme);
}

.detail-ban-remaining {
  color: var(--muted-foreground);
  font-weight: 400;
  font-size: 0.8125rem;
  transition: color var(--duration-theme) var(--ease-theme);
}

.detail-ban-reason {
  color: var(--muted-foreground);
  font-size: 0.8125rem;
  line-height: 1.5;
  transition: color var(--duration-theme) var(--ease-theme);
}

.mono {
  color: var(--muted-foreground);
  font-family: 'SF Mono', 'Cascadia Code', 'Consolas', monospace;
  font-size: 0.875rem;
  overflow-wrap: anywhere;
}

.form-note {
  margin: 0 0 16px;
  color: var(--muted-foreground);
  font-size: 0.875rem;
  line-height: 1.6;
  transition: color var(--duration-theme) var(--ease-theme);
}

@media (width <= 768px) {
  .toolbar-search {
    width: 100%;
  }

  .member-table {
    --member-columns: minmax(0, 1fr) max-content max-content;

    column-gap: 8px;
  }

  .member-row--head {
    display: none;
  }

  .member-row {
    grid-template-areas:
      'uid tier actions'
      'account account account';
    gap: 8px;
  }

  .cell-uid {
    display: flex;
    grid-area: uid;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 0 4px;
    overflow-wrap: anywhere;
  }

  .cell-account {
    grid-area: account;
  }

  .cell-tier {
    grid-area: tier;
  }

  .col-actions {
    grid-area: actions;
  }

  .uid-label {
    display: block;
    color: var(--muted-foreground);
    font-size: 0.8125rem;
    transition: color var(--duration-theme) var(--ease-theme);
  }
}
</style>
