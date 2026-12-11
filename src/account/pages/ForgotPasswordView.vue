<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  NBreadcrumb,
  NBreadcrumbItem,
  NForm,
  NFormItem,
  NInput,
  NPopconfirm,
  NRadio,
  NRadioGroup,
  useMessage,
} from 'naive-ui'
import { QuestionCircle32Regular } from '@vicons/fluent'
import AuthShell from '../components/AuthShell.vue'
import AppButton from '../../components/ui/AppButton.vue'
import InputOtp from '../../components/ui/InputOtp.vue'
import TurnstileFallback from '../../components/TurnstileFallback.vue'
import { AccountApiError, useAccountAuth } from '../accountAuth.js'
import { useAuthCaptcha } from '../useAuthCaptcha.js'
import { useResendCountdown } from '../../composables/useResendCountdown.js'
import { copyText } from '../../utils/clipboard.js'
import { authenticationCredentialJSON, prepareRequestOptions } from '../../utils/webauthn.js'

/**
 * 找回密码。
 *
 * 发码接口无论邮箱是否存在都返回成功；响应里的 methods 决定第二步用哪种方式验证，
 * 前端只按服务端给出的清单渲染，不在本地推断账号开了哪些验证手段。
 */

const router = useRouter()
const message = useMessage()
const { forgotPassword, resetPassword, forgotPasskeyOptions, forgotVerify, logout } =
  useAccountAuth()

/** 表单级错误统一走消息提示，卡片内只保留字段级校验反馈 */
function notify(text) {
  if (text) message.error(text)
}

/** 429 也要给出可见提醒：倒计时只负责锁按钮，不能替代“为什么暂时发不了”的反馈 */
function notifyRateLimited(error, fallback) {
  const seconds = Number(error?.retryAfterSeconds) || 0
  const text = error?.message || fallback
  if (seconds <= 0) {
    notify(text)
    return
  }
  const wait =
    seconds >= 3600
      ? `约 ${Math.ceil(seconds / 3600)} 小时`
      : seconds >= 60
        ? `约 ${Math.ceil(seconds / 60)} 分钟`
        : `${seconds} 秒`
  notify(`${text}（${wait}后可重试）`)
}

const MIN_PASSWORD_LENGTH = 8
const METHOD_LABEL = {
  email: '邮箱验证码',
  totp: '动态口令',
  passkey: '通行密钥',
  recovery: '恢复码',
}

const SUPPORT_EMAIL = 'feedback@lonzov.top'
const HELP_TEXT = `请使用注册邮箱发送邮件到${SUPPORT_EMAIL}，主题注明「申请重置密码」，我们会在24小时内处理`
const helpOpen = ref(false)

async function copySupportEmail() {
  if (await copyText(SUPPORT_EMAIL)) {
    message.success('邮箱已复制')
    return
  }
  message.error('复制失败，请手动选择邮箱')
}

const step = ref('email')
const email = ref('')
const code = ref('')
const password = ref('')
/** 第二步可用的验证方式，顺序沿用服务端下发结果，第一项即默认选中项 */
const methods = ref([])
const method = ref('email')
/** 动态口令与通行密钥共用的一次性挑战，邮箱验证码不使用 */
const challenge = ref('')
const submitting = ref(false)
const sending = ref(false)
const codeCheck = ref({ status: '', message: '' })
const lookupHint = ref('')
const otpRef = ref(null)
const { remaining, start: startResend, reset: resetResend } = useResendCountdown()
/** 验证接口的 429 冷却：与发码冷却分开，两者互不覆盖对方的倒计时 */
const { remaining: retryRemaining, start: startRetry, reset: resetRetry } = useResendCountdown()

const {
  openCaptcha,
  captchaError,
  handleCaptchaError,
  buildFallback,
  turnstileVisible,
  turnstileRef,
  closeTurnstile,
} = useAuthCaptcha((result) => sendCode(result))

const canSend = computed(() => !!email.value.trim() && !sending.value && remaining.value === 0)

const passwordHint = computed(() => {
  if (!password.value) return ''
  return password.value.length < MIN_PASSWORD_LENGTH ? `密码至少 ${MIN_PASSWORD_LENGTH} 位` : ''
})

const needMethodChoice = computed(() => methods.value.length > 1)

const retryHint = computed(() =>
  retryRemaining.value > 0 ? `验证尝试过于频繁，请 ${retryRemaining.value} 秒后重试` : '',
)

const canSubmit = computed(() => {
  if (step.value !== 'verify' || submitting.value || retryRemaining.value > 0) return false
  if (!password.value || passwordHint.value) return false
  if (method.value === 'passkey') return true
  if (method.value === 'recovery') return !!code.value.trim()
  return /^\d{6}$/.test(code.value)
})

const submitText = computed(() => {
  if (submitting.value) return method.value === 'passkey' ? '验证中…' : '重置中…'
  return method.value === 'passkey' ? '使用通行密钥验证' : '重置密码'
})

/**
 * 发码响应里的验证方式清单。
 *
 * 旧后端没有 methods 字段，按邮箱验证码处理；只保留有对应界面的方式，
 * 未知取值不渲染，避免出现点不动的步骤。
 */
function resolveMethods(raw) {
  if (!Array.isArray(raw)) return ['email']
  const available = []
  for (const item of raw) {
    if (METHOD_LABEL[item] && !available.includes(item)) available.push(item)
  }
  return available
}

function requestCode() {
  if (!canSend.value) return
  if (!openCaptcha() && captchaError.value) notify(captchaError.value)
}

function enterVerifyStep(payload) {
  const challengeText = typeof payload?.challenge === 'string' ? payload.challenge : ''
  // 动态口令与通行密钥都靠这次挑战推进，没有它只能按「没有可用方式」处理
  const available = resolveMethods(payload?.methods).filter(
    (item) => item === 'email' || !!challengeText,
  )
  if (!available.length) {
    lookupHint.value = '没有找到可用的验证方式，请确认邮箱是否正确'
    return false
  }

  step.value = 'verify'
  methods.value = available
  method.value = available[0]
  challenge.value = challengeText
  code.value = ''
  codeCheck.value = { status: '', message: '' }
  lookupHint.value = ''
  resetRetry()

  if (method.value === 'email') {
    const wait = Number(payload?.resend_after) || 0
    startResend(wait > 0 ? wait : 60)
  } else {
    resetResend()
  }
  if (method.value !== 'passkey') nextTick(() => otpRef.value?.focus())
  return true
}

function backToEmailStep(text = '') {
  step.value = 'email'
  methods.value = []
  method.value = 'email'
  challenge.value = ''
  code.value = ''
  password.value = ''
  codeCheck.value = { status: '', message: '' }
  lookupHint.value = ''
  resetResend()
  resetRetry()
  notify(text)
}

async function sendCode(captchaResult, turnstileToken = '') {
  if (!canSend.value) return
  sending.value = true
  lookupHint.value = ''
  try {
    const payload = await forgotPassword(email.value, captchaResult, buildFallback(turnstileToken))
    if (enterVerifyStep(payload)) return
    // 没有可用方式时留在邮箱步，允许改动邮箱或稍后重试；冷却时间照服务端下发的走
    const wait = Number(payload?.resend_after) || 0
    if (wait > 0) startResend(wait)
    else resetResend()
  } catch (e) {
    if (handleCaptchaError(e)) {
      if (captchaError.value) notify(captchaError.value)
      return
    }
    if (e instanceof AccountApiError && e.code === 'rate_limited') {
      if (e.retryAfterSeconds > 0) startResend(e.retryAfterSeconds)
      notifyRateLimited(e, '验证码发送过于频繁，请稍后重试')
      return
    }
    notify(e?.message || '验证码发送失败，请稍后重试')
  } finally {
    sending.value = false
  }
}

function onTurnstileSuccess(token) {
  turnstileVisible.value = false
  sendCode(null, token)
}

async function finishReset() {
  // 改密会作废全部会话：本地痕迹一并清掉，避免停在半登录状态
  await logout().catch(() => {})
  router.replace({ path: '/login' })
}

async function submit() {
  if (!canSubmit.value) return
  if (method.value === 'passkey') {
    await verifyWithPasskey()
    return
  }
  submitting.value = true
  codeCheck.value = { status: '', message: '' }
  try {
    if (method.value === 'totp' || method.value === 'recovery') {
      await forgotVerify({
        email: email.value,
        challenge: challenge.value,
        method: method.value,
        code: code.value,
        newPassword: password.value,
      })
    } else {
      await resetPassword(email.value, code.value, password.value)
    }
    await finishReset()
  } catch (e) {
    handleVerifyFailure(e)
  } finally {
    submitting.value = false
  }
}

async function verifyWithPasskey() {
  if (!window.PublicKeyCredential || !navigator.credentials) {
    notify('当前浏览器不支持通行密钥，请换一种验证方式')
    return
  }
  submitting.value = true
  try {
    const options = await forgotPasskeyOptions(email.value, challenge.value)
    const credential = await navigator.credentials.get({
      publicKey: prepareRequestOptions(options.public_key),
    })
    if (!credential) throw new Error('empty credential')
    await forgotVerify({
      email: email.value,
      challenge: challenge.value,
      method: 'passkey',
      token: options.token,
      credential: authenticationCredentialJSON(credential),
      newPassword: password.value,
    })
    await finishReset()
  } catch (e) {
    handleVerifyFailure(e)
  } finally {
    submitting.value = false
  }
}

/** 挑战或验证方式已失效：重新发码比停在不可用的步骤里更好 */
const VERIFY_ABORT_CODES = new Set([
  'challenge_invalid',
  'challenge_expired',
  'passkey_challenge_invalid',
  'totp_not_enabled',
  'code_attempts_exhausted',
])

const CODE_RETRY_TEXT = {
  totp_invalid: '动态码不正确，请查看验证器后重新输入',
  totp_replayed: '这枚动态码已经用过，请等下一枚',
}

function setCodeError(text) {
  codeCheck.value = { status: 'error', message: text }
  code.value = ''
  nextTick(() => otpRef.value?.focus())
}

function handleVerifyFailure(e) {
  if (e instanceof AccountApiError) {
    if (e.code === 'invalid_code') {
      const left = e.meta?.remaining
      setCodeError(
        Number.isInteger(left) && left > 0
          ? `验证码错误，还可尝试 ${left} 次`
          : '验证码错误，请重新输入',
      )
      return
    }
    if (CODE_RETRY_TEXT[e.code]) {
      setCodeError(e.message || CODE_RETRY_TEXT[e.code])
      return
    }
    if (e.code === 'rate_limited' || e.code === 'verify_rate_limited') {
      if (e.retryAfterSeconds > 0) startRetry(e.retryAfterSeconds)
      notifyRateLimited(e, '验证尝试过于频繁，请稍后重试')
      return
    }
    if (VERIFY_ABORT_CODES.has(e.code)) {
      backToEmailStep(e.message || '验证已失效，请重新获取验证码')
      return
    }
    notify(e.message || '重置密码失败，请稍后重试')
    return
  }
  if (e?.name === 'NotAllowedError') {
    notify('通行密钥验证已取消，请重试')
    return
  }
  if (e?.name === 'NotSupportedError') {
    notify('当前设备不支持通行密钥，请换一种验证方式')
    return
  }
  notify(method.value === 'passkey' ? '通行密钥验证失败，请重试' : '重置密码失败，请稍后重试')
}

watch(code, (val) => {
  if (val && codeCheck.value.status) codeCheck.value = { status: '', message: '' }
})

watch(method, (next) => {
  code.value = ''
  codeCheck.value = { status: '', message: '' }
  if (step.value === 'verify' && next !== 'passkey') nextTick(() => otpRef.value?.focus())
})

watch(email, () => {
  lookupHint.value = ''
})

onMounted(() => {
  resetResend()
  resetRetry()
})
</script>

<template>
  <div>
    <AuthShell>
      <template #topbar>
        <NBreadcrumb class="auth-crumbs">
          <NBreadcrumbItem>
            <RouterLink to="/login">登录</RouterLink>
          </NBreadcrumbItem>
          <NBreadcrumbItem>找回密码</NBreadcrumbItem>
        </NBreadcrumb>
      </template>

      <div class="auth-panel">
        <template v-if="step === 'email'">
          <NForm label-placement="top" :show-feedback="false" @submit.prevent="requestCode">
            <NFormItem label="邮箱">
              <NInput
                v-model:value="email"
                type="text"
                autocomplete="email"
                placeholder="请输入注册邮箱"
                :disabled="sending"
                @keydown.enter.prevent="requestCode"
              />
            </NFormItem>
          </NForm>

          <p v-if="lookupHint" class="auth-step-hint" role="status">{{ lookupHint }}</p>

          <AppButton
            class="auth-submit"
            variant="solid"
            size="lg"
            block
            :disabled="!canSend"
            @click="requestCode"
          >
            {{ sending ? '发送中…' : '发送验证码' }}
          </AppButton>
        </template>

        <template v-else>
          <NForm label-placement="top" @submit.prevent="submit">
            <NFormItem v-if="needMethodChoice" label="验证方式">
              <NRadioGroup
                v-model:value="method"
                class="auth-methods"
                name="password-forgot-method"
                :disabled="submitting"
              >
                <NRadio v-for="item in methods" :key="item" :value="item">
                  {{ METHOD_LABEL[item] }}
                </NRadio>
              </NRadioGroup>
            </NFormItem>

            <NFormItem
              v-if="method === 'email'"
              :validation-status="codeCheck.status || undefined"
              :feedback="codeCheck.message || undefined"
            >
              <template #label>
                <span class="auth-code-label">
                  <span>邮箱验证码</span>
                  <AppButton
                    variant="outline"
                    size="xs"
                    shape="rect"
                    :disabled="!canSend || submitting"
                    @click="requestCode"
                  >
                    {{ sending ? '发送中…' : remaining > 0 ? `${remaining}s 后重试` : '重新发送' }}
                  </AppButton>
                </span>
              </template>
              <InputOtp
                ref="otpRef"
                v-model:value="code"
                :status="codeCheck.status"
                :autofocus="false"
                :disabled="submitting"
              />
            </NFormItem>

            <NFormItem
              v-else-if="method === 'totp'"
              label="动态口令"
              :validation-status="codeCheck.status || undefined"
              :feedback="codeCheck.message || undefined"
            >
              <InputOtp
                ref="otpRef"
                v-model:value="code"
                :status="codeCheck.status"
                :autofocus="false"
                :disabled="submitting"
              />
            </NFormItem>

            <NFormItem
              v-else-if="method === 'recovery'"
              label="恢复码"
              :validation-status="codeCheck.status || undefined"
              :feedback="codeCheck.message || undefined"
            >
              <NInput
                v-model:value="code"
                type="text"
                placeholder="xxxxx-xxxxx"
                autocomplete="one-time-code"
                :disabled="submitting"
              />
            </NFormItem>

            <NFormItem
              label="新密码"
              :validation-status="passwordHint ? 'error' : undefined"
              :feedback="passwordHint || undefined"
            >
              <NInput
                v-model:value="password"
                type="password"
                show-password-on="click"
                autocomplete="new-password"
                :placeholder="`至少 ${MIN_PASSWORD_LENGTH} 位`"
                :disabled="submitting"
                @keydown.enter.prevent="submit"
              />
            </NFormItem>
          </NForm>

          <p v-if="retryHint" class="auth-warn" role="alert">{{ retryHint }}</p>

          <div class="auth-help">
            <span class="auth-help-label">无法验证？</span>
            <NPopconfirm v-model:show="helpOpen" placement="top" :show-icon="false">
              <template #trigger>
                <AppButton
                  variant="text"
                  size="xs"
                  icon-only
                  :icon="QuestionCircle32Regular"
                  label="无法验证时的处理方式"
                />
              </template>
              <p class="auth-help-body">{{ HELP_TEXT }}</p>
              <template #action>
                <div class="auth-help-actions">
                  <AppButton variant="outline" size="xs" @click="copySupportEmail">
                    复制邮箱
                  </AppButton>
                  <AppButton variant="solid" size="xs" @click="helpOpen = false">
                    确认
                  </AppButton>
                </div>
              </template>
            </NPopconfirm>
          </div>

          <AppButton
            class="auth-submit"
            variant="solid"
            size="lg"
            block
            :disabled="!canSubmit"
            @click="submit"
          >
            {{ submitText }}
          </AppButton>
        </template>
      </div>
    </AuthShell>

    <TurnstileFallback
      ref="turnstileRef"
      :show="turnstileVisible"
      action="password_reset"
      description="极验服务暂时不可用，请完成下方备用验证后继续。"
      @update:show="turnstileVisible = $event"
      @success="onTurnstileSuccess"
      @close="closeTurnstile"
    />
  </div>
</template>

<style scoped>
.auth-crumbs :deep(a) {
  color: var(--muted-foreground);
  text-decoration: none;
  transition: color 0.2s ease;
}

.auth-crumbs :deep(a:hover) {
  color: var(--foreground);
}

.auth-code-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
}

/* NRadioGroup 没有项间距 token，沿用反馈类型那组的 18px（缺一个单选组间距 token） */
.auth-methods :deep(.n-radio) {
  margin-right: 18px;
}

.auth-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.auth-panel :deep(.n-form-item) {
  margin-bottom: 12px;
}

.auth-panel :deep(.n-form-item:last-child) {
  margin-bottom: 0;
}

.auth-step-hint {
  margin: 0;
  font-size: 0.86rem;
  line-height: 1.5;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}

.auth-warn {
  margin: 0;
  font-size: 0.82rem;
  line-height: 1.5;
  color: var(--warning);
  transition: color 0.4s ease;
}

.auth-help {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 2px;
}

.auth-help-label {
  color: var(--muted-foreground);
  font-size: 0.875rem;
  transition: color 0.4s ease;
}

.auth-help-body {
  width: 280px;
  max-width: 100%;
  margin: 0;
  color: var(--foreground);
  font-size: 0.875rem;
  line-height: 1.6;
}

.auth-help-actions {
  display: flex;
  gap: 8px;
}

.auth-submit {
  border-radius: var(--radius-sm);
}
</style>
