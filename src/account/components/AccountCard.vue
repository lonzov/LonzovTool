<script setup>
import { computed, h, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { NDropdown, NBadge, NIcon, useMessage } from 'naive-ui'
import {
  ChevronRight16Regular,
  ChevronUp16Regular,
  LockClosed24Regular,
  MailInbox24Regular,
  Person24Regular,
  PersonCircle24Regular,
  Settings24Regular,
  SignOut24Regular,
} from '@vicons/fluent'
import { avatarDataUri } from '../avatar.js'
import { useAccountAuth } from '../accountAuth.js'
import { confirmDialog } from '../../composables/useConfirm.js'
import {
  checkNotifications,
  openNotifications,
  startNotifications,
  stopNotifications,
  unread,
} from '../useNotifications.js'

/**
 * 侧边栏底部的账号卡片。
 *
 * 登录态只读服务端下发的提示 Cookie 与一次 /account/me：未登录不产生额外请求。
 * 头像与账号中心一致，由 uid 派生 Identicon，不存图也不允许上传。
 */

const props = defineProps({ active: { type: Boolean, default: true } })
const emit = defineEmits(['select'])

const route = useRoute()
const router = useRouter()
const message = useMessage()
const { account, ensureLoaded, logout, refresh } = useAccountAuth()
const open = ref(false)
const busy = ref(false)
const inConsole = computed(() => route.matched.some((record) => record.path === '/console'))

function menuItem(key, label, component) {
  return { key, label, icon: () => h(NIcon, { component }) }
}

const options = computed(() => {
  if (!account.value) return []
  return [
    {
      key: 'identity',
      type: 'render',
      render: () => h('div', { class: 'account-menu-identity' }, [
        h('span', account.value.email || displayName.value),
        account.value.roles?.length ? h('span', account.value.roles.join(' · ')) : null,
      ]),
    },
    { type: 'divider', key: 'identity-divider' },
    menuItem('profile', '账号中心', PersonCircle24Regular),
    {
      key: 'notifications',
      label: () => h('span', { class: 'account-menu-notify' }, [
        h('span', '通知'),
        unread.value > 0
          ? h(NBadge, { value: unread.value, max: 99, type: 'error' })
          : null,
      ]),
      icon: () => h(NIcon, { component: MailInbox24Regular }),
    },
    ...(account.value.canEnterConsole
      ? [inConsole.value
        ? menuItem('lock', '锁定控制台', LockClosed24Regular)
        : menuItem('console', '进入控制台', Settings24Regular)]
      : []),
    { type: 'divider', key: 'session-divider' },
    menuItem('logout', '退出登录', SignOut24Regular),
  ]
})

const displayName = computed(() => {
  const current = account.value
  if (!current) return ''
  const email = String(current.email || '')
  const name = String(current.name || '')
  // 服务端在没设昵称时用邮箱顶替 name，这里按「是否等于邮箱」判断
  if (name && name !== email) return name
  return email.includes('@') ? email.slice(0, email.lastIndexOf('@')) : email
})

const avatarSrc = computed(() => {
  const current = account.value
  if (!current) return ''
  // 只用 uid 作 seed：用邮箱会让头像可反推邮箱；uid 缺失时退回空串，不回落邮箱
  return avatarDataUri(current.uid, 56)
})

/** 未登录时卡片本身就是登录入口，没有可展开的菜单：直接带路由过去 */
function goLogin() {
  emit('select', 'login')
  router.push('/login')
}

async function handleSelect(key) {
  if (busy.value) return
  open.value = false
  emit('select', key)

  if (key === 'notifications') {
    await openNotifications()
    return
  }

  const destinations = { profile: '/account', console: '/console' }
  if (destinations[key]) {
    await router.push(destinations[key])
    return
  }

  if (key === 'logout') {
    const confirmed = await confirmDialog({
      title: '退出登录',
      message: '退出后需要重新登录才能使用账号功能。确定退出登录吗？',
    })
    if (!confirmed) return
  }

  busy.value = true
  try {
    if (key === 'lock') {
      const redirect = route.fullPath
      const { useConsoleAuth } = await import('../../console/consoleAuth.js')
      try {
        await useConsoleAuth().lock()
      } catch (error) {
        message.warning(error?.message || '无法锁定控制台，请稍后重试')
        return
      }
      await router.replace({ path: '/console/login', query: { redirect } })
      void refresh().catch(() => {})
    } else if (key === 'logout') {
      const returnToConsoleLogin = inConsole.value
      try {
        if (returnToConsoleLogin) {
          const { useConsoleAuth } = await import('../../console/consoleAuth.js')
          await useConsoleAuth().logout()
        } else {
          await logout()
        }
      } catch {
        message.warning('本地已退出，未能通知服务端注销会话')
      }
      await router.replace(returnToConsoleLogin ? '/login' : '/')
    }
  } finally {
    busy.value = false
  }
}

watch(() => [props.active, route.fullPath], () => {
  open.value = false
  // 切页时顺带检查一次待办/新通知；冷却窗口在 composable 里统一控制
  if (account.value) checkNotifications()
})

// 登录后开始轮询未读数，退出登录清空：站内信是模块级单例，两处卡片共享同一份状态
watch(
  () => !!account.value,
  (signedIn) => {
    if (signedIn) startNotifications()
    else stopNotifications()
  },
)

onMounted(async () => {
  // /me 的响应里已带未读数，等它回来再启动，避免首帧再发一次计数请求
  await ensureLoaded?.()
  if (account.value) startNotifications()
})
</script>

<template>
  <NDropdown
    v-if="account"
    v-model:show="open"
    trigger="click"
    placement="top-end"
    width="trigger"
    :options="options"
    @select="handleSelect"
  >
    <button
      type="button"
      class="account-card"
      :disabled="busy"
      aria-haspopup="menu"
      :aria-expanded="open"
      :aria-label="`${displayName}，账号菜单`"
    >
      <img class="account-card-avatar" :src="avatarSrc" alt="" width="28" height="28" />
      <span class="account-card-main">
        <span class="account-card-name">{{ displayName }}</span>
        <span class="account-card-meta">UID {{ account.uid }}</span>
      </span>
      <NBadge :show="unread > 0" dot class="account-card-unread-badge" aria-hidden="true">
        <NIcon :component="ChevronUp16Regular" :size="16" class="account-card-chevron" aria-hidden="true" />
      </NBadge>
    </button>
  </NDropdown>

  <button v-else type="button" class="account-card" aria-label="登录或注册账号" @click="goLogin">
    <span class="account-card-avatar account-card-avatar--empty" aria-hidden="true">
      <NIcon :component="Person24Regular" :size="16" />
    </span>
    <span class="account-card-main">
      <span class="account-card-name">未登录</span>
      <span class="account-card-meta">登录或注册</span>
    </span>
    <NIcon :component="ChevronRight16Regular" :size="16" class="account-card-chevron" aria-hidden="true" />
  </button>
</template>

<style scoped>
.account-card {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  column-gap: 8px;
  width: 100%;
  padding: 9px 12px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  font: inherit;
  text-align: start;
  cursor: pointer;
  transition: background-color 0.2s ease, border-color 0.2s ease;
}

.account-card:hover:not(:disabled),
.account-card[aria-expanded='true'] {
  border-color: var(--border-strong);
}

.account-card:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
}

.account-card:disabled {
  cursor: default;
}

.account-card-avatar {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  corner-shape: round;
  background: var(--muted);
  object-fit: cover;
}

.account-card-avatar--empty {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--muted-foreground);
}

.account-card-main {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.account-card-name {
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: 0.875rem;
  font-weight: 500;
  line-height: 1.4;
  color: var(--foreground);
  transition: color 0.4s ease;
}

.account-card-meta {
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: 0.8125rem;
  line-height: 1.4;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}

.account-card-chevron {
  color: var(--muted-foreground);
  transition: color var(--duration-theme) var(--ease-theme);
}

/* Naive 的 dot 默认 8px、按自身尺寸定位；这里压到 5px，
   并把圆心对齐到展开图标 16×16 的右上角（缺一个 badge 尺寸的 token，只能覆盖内部实现） */
.account-card-unread-badge :deep(.n-badge-sup) {
  width: 5px;
  height: 5px;
  min-width: 5px;
  border-radius: 50%;
  corner-shape: round;
  left: 100%;
  bottom: 100%;
  /* 圆心落在图标右上角后再向下 7px，贴住展开箭头而非悬空 */
  transform: translate(-50%, calc(50% + 4px));
}

:global(.account-menu-notify) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  width: 100%;
}

/* 菜单里的数字角标：高度压到 12px（原 18px 的 2/3），单数字靠 min-width 保持正圆 */
:global(.account-menu-notify .n-badge-sup) {
  box-sizing: border-box;
  height: 15px;
  min-width: 15px;
  padding: 0 2px;
  line-height: 12px;
  border-radius: 50%;
  corner-shape: round;
  font-size: 11px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transform: translateX(0);
  position: static;
}

:global(.account-menu-identity) {
  display: grid;
  gap: 4px;
  padding: 8px 12px;
  color: var(--muted-foreground);
  font-size: 0.875rem;
  overflow-wrap: anywhere;
  transition: color var(--duration-theme) var(--ease-theme);
}
</style>
