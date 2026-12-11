<script setup>
import { computed, onMounted, ref } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { NBreadcrumb, NBreadcrumbItem, NSpin } from 'naive-ui'
import AppButton from '../../components/ui/AppButton.vue'
import AuthShell from '../../account/components/AuthShell.vue'
import VerifyIdentityModal from '../../account/components/VerifyIdentityModal.vue'
import { ConsoleApiError, useConsoleAuth } from '../consoleAuth.js'
import { accountFetch } from '../../account/accountRequest.js'
import { sanitizeRedirect } from '../../utils/redirectTarget.js'
import { useResendCountdown } from '../../composables/useResendCountdown.js'

/**
 * 控制台入口。
 *
 * 公开站登录（`/login`）只建立身份，控制台另需一次提权：会话有效但提权窗口过期时，
 * 服务端回 403 elevation_required，恢复动作在这里完成——只确认身份，不重新登录。
 * 会话本身不存在时才回登录页，两者的恢复成本差一整次账密输入。
 *
 * 账号尚未开启任何两步验证时服务端拒绝提权，此时引导去账号中心开启，而不是在这里
 * 提供一条绕过路径。
 */

const route = useRoute()
const router = useRouter()
const { elevate, refreshAfterElevation } = useConsoleAuth()

const phase = ref('checking')
const error = ref('')
const modalOpen = ref(false)
/** 失败次数超限后的冷却：到点自动恢复重试按钮，避免用户对着死按钮反复点 */
const { remaining: retryBlockRemaining, start: startRetryBlock } = useResendCountdown()

const target = computed(() => sanitizeRedirect(route.query.redirect, '/console'))

function goLogin() {
  router.replace({ path: '/login', query: { redirect: target.value } })
}

/** 刚登录完 5 分钟内服务端会直接放行；所以先不带凭证试一次，需要验证再开弹窗 */
async function tryElevate(token = '') {
  try {
    await elevate(token)
    await refreshAfterElevation()
    // 先结束验证态再跳转：跳转过程中页面可能还在收尾，弹窗不能停在“验证中…”
    modalOpen.value = false
    router.replace(target.value)
  } catch (e) {
    if (!(e instanceof ConsoleApiError)) {
      phase.value = 'error'
      error.value = '提权失败，请稍后重试'
      return
    }
    if (e.code === 'verify_required' || e.code === 'verify_invalid') {
      // 凭证缺失只是「还需要确认身份」，不是失败：直接进验证
      phase.value = 'confirm'
      modalOpen.value = true
      return
    }
    if (e.code === 'unauthorized') {
      goLogin()
      return
    }
    if (e.code === 'two_factor_required') {
      phase.value = 'blocked'
      error.value = '进入控制台前需要先开启两步验证'
      return
    }
    if (e.code === 'no_permission') {
      phase.value = 'blocked'
      error.value = '该账号没有控制台权限'
      return
    }
    if (e.code === 'verify_rate_limited') {
      // 失败次数超限：文案由请求层统一给出，按钮按服务端给的秒数冷却
      phase.value = 'error'
      error.value = e.message || '验证失败次数过多，请稍后重试'
      if (e.retryAfterSeconds > 0) startRetryBlock(e.retryAfterSeconds)
      return
    }
    phase.value = 'error'
    error.value = e.message || '提权失败，请稍后重试'
  }
}

async function onVerified(token) {
  if (!token) {
    error.value = '身份确认凭证无效，请重试'
    return
  }
  // 父级先收起弹窗，再等待提权与刷新完成，避免导航与弹窗关闭的竞态
  modalOpen.value = false
  await tryElevate(token)
}

function retry() {
  phase.value = 'checking'
  error.value = ''
  tryElevate()
}

function openConfirm() {
  phase.value = 'confirm'
  modalOpen.value = true
}

onMounted(() => {
  // 提权只对已经有身份的人有意义；没有登录痕迹时直接回登录页，省掉一次注定失败的请求
  if (typeof document !== 'undefined' && !document.cookie.includes('lt_user_hint=')) {
    goLogin()
    return
  }
  tryElevate()
})
</script>

<template>
  <div class="console-elevate">
    <AuthShell description="进入控制台前需要再确认一次是你本人，公开站的登录状态不受影响。">
      <template #topbar>
        <NBreadcrumb class="elevate-crumbs">
          <NBreadcrumbItem>
            <RouterLink to="/account">账号中心</RouterLink>
          </NBreadcrumbItem>
          <NBreadcrumbItem>
            <RouterLink to="/console">控制台</RouterLink>
          </NBreadcrumbItem>
          <NBreadcrumbItem>验证身份</NBreadcrumbItem>
        </NBreadcrumb>
      </template>

      <div v-if="phase === 'checking'" class="state-row">
        <NSpin size="small" />
        <span>正在确认身份…</span>
      </div>

      <div v-else-if="phase === 'confirm'" class="state-row">
        <p class="state-text">请完成身份确认后继续。</p>
        <AppButton variant="solid" size="md" @click="openConfirm">确认身份</AppButton>
      </div>

      <div v-else-if="phase === 'blocked'" class="state-row">
        <p class="state-text">{{ error }}</p>
        <AppButton variant="solid" size="md" to="/account">去账号中心</AppButton>
      </div>

      <div v-else class="state-row">
        <p class="state-error" role="alert">{{ error || '提权失败，请稍后重试' }}</p>
        <AppButton
          variant="outline"
          size="md"
          :disabled="retryBlockRemaining > 0"
          @click="retry"
        >
          {{ retryBlockRemaining > 0 ? `${retryBlockRemaining} 秒后可重试` : '重试' }}
        </AppButton>
      </div>
    </AuthShell>

    <VerifyIdentityModal
      v-model:show="modalOpen"
      :client="accountFetch"
      base-path="/api/v1/account/verify"
      :z-index="2200"
      description="控制台只允许授权人员在确认身份后进入"
      @verified="onVerified"
    />
  </div>
</template>

<style scoped>
.console-elevate {
  max-width: 1200px;
  padding-top: 24px;
}

.elevate-crumbs :deep(a) {
  color: var(--muted-foreground);
  text-decoration: none;
  transition: color 0.2s ease;
}

.elevate-crumbs :deep(a:hover) {
  color: var(--foreground);
}

.state-row {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
  font-size: 0.875rem;
  color: var(--muted-foreground);
}

.state-text,
.state-error {
  margin: 0;
  line-height: 1.5;
  transition: color 0.4s ease;
}

.state-error {
  color: var(--destructive);
}
</style>

