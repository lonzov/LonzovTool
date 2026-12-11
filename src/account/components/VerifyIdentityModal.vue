<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import { NInput, NSpin, useMessage } from 'naive-ui'
import { ArrowClockwise24Regular } from '@vicons/fluent'
import AppButton from '../../components/ui/AppButton.vue'
import AppModal from '../../components/ui/AppModal.vue'
import InputOtp from '../../components/ui/InputOtp.vue'
import { useResendCountdown } from '../../composables/useResendCountdown.js'
import { submitOnEnter } from '../../utils/enterSubmit.js'
import { authenticationCredentialJSON, prepareRequestOptions } from '../../utils/webauthn.js'

/**
 * 身份确认。
 *
 * 改密码、开关两步验证、注销、进控制台提权这类动作仅凭一个活着的会话不该能完成：
 * 会话可能是被偷的。这里把「确认是本人」做成统一模态框，验证通过后交出一张一次性凭证，
 * 由调用方带进真正的请求。
 *
 * 可用方式完全由服务端决定（`GET {basePath}/options`）：
 * 账号开了任意两步验证就不再给「密码」这一项，避免偷到密码的人直接过关。
 *
 * 公开站与控制台各用自己的请求上下文：`client` 决定会话与错误回调，`basePath` 决定
 * 落在 `/api/v1/account/verify` 还是 `/api/v1/console/verify`，逻辑只有这一份。
 */
const props = defineProps({
  show: { type: Boolean, default: false },
  /** 请求函数，来自 createApiClient；两边各传自己那份，处理器才不会互相覆盖 */
  client: { type: Function, required: true },
  /** 确认接口前缀，不含结尾斜杠 */
  basePath: { type: String, default: '/api/v1/account/verify' },
  /** 标题下方的说明，默认就是敏感操作的通用提示 */
  description: { type: String, default: '为了账号的安全，请先确认是你本人' },
  // 身份确认可能从抽屉里触发，层级要压过抽屉，否则弹窗会被盖住
  zIndex: { type: [Number, String], default: 2000 },
})

const emit = defineEmits(['update:show', 'verified'])
const message = useMessage()

const METHOD_LABEL = {
  password: '密码',
  email: '邮箱验证码',
  totp: '动态口令',
  passkey: '通行密钥',
}

const methods = ref([])
const method = ref('')
const optionsLoading = ref(true)
const maskedEmail = ref('')
const password = ref('')
const code = ref('')
const codeSent = ref(false)
const sending = ref(false)
const busy = ref(false)
const check = ref({ status: '', message: '' })
const passkeyToken = ref('')
const passkeyOptions = ref(null)
const otpRef = ref(null)
const { remaining, start: startCountdown, reset: resetCountdown } = useResendCountdown()
/** 失败次数超限后的冷却：服务端给出剩余秒数，到点自动恢复提交按钮 */
const {
  remaining: blockRemaining,
  start: startBlock,
  reset: resetBlock,
} = useResendCountdown()

const onlyOne = computed(() => methods.value.length <= 1)
const blocked = computed(() => blockRemaining.value > 0)
const blockMessage = computed(() =>
  blocked.value ? `验证失败次数过多，请 ${blockRemaining.value} 秒后重试` : '',
)
const canSubmit = computed(() => {
  if (busy.value || !method.value || blocked.value) return false
  if (method.value === 'password') return password.value.length > 0
  if (method.value === 'passkey') return !!passkeyOptions.value
  return /^\d{6}$/.test(code.value)
})

const optionsUrl = computed(() => `${props.basePath}/options`)
const sendUrl = computed(() => `${props.basePath}/email/send`)

function reset() {
  methods.value = []
  method.value = ''
  optionsLoading.value = true
  maskedEmail.value = ''
  password.value = ''
  code.value = ''
  codeSent.value = false
  sending.value = false
  busy.value = false
  check.value = { status: '', message: '' }
  passkeyToken.value = ''
  passkeyOptions.value = null
  resetCountdown()
  resetBlock()
}

async function loadOptions() {
  try {
    const payload = await props.client(optionsUrl.value)
    methods.value = Array.isArray(payload?.methods) ? payload.methods : []
    maskedEmail.value = payload?.masked_email || ''
    passkeyToken.value = payload?.passkey_token || ''
    passkeyOptions.value = payload?.passkey_options || null
    const emailCodeSent = payload?.email_code_sent === true && methods.value.includes('email')
    // 关掉弹窗再打开时，服务端会告诉这个邮箱是否已有待验证码；
    // 有就直接回到邮箱验证码输入，并恢复冷却，不要求用户重发一封。
    method.value = emailCodeSent ? 'email' : methods.value[0] || ''
    codeSent.value = emailCodeSent
    if (emailCodeSent) {
      const wait = Number(payload?.email_resend_after) || 0
      if (wait > 0) startCountdown(wait)
      nextTick(() => otpRef.value?.focus())
    } else if (method.value === 'totp') {
      nextTick(() => otpRef.value?.focus())
    }
  } catch (e) {
    message.error(e?.message || '读取验证方式失败，请稍后重试')
  } finally {
    optionsLoading.value = false
  }
}

watch(
  () => props.show,
  (open) => {
    if (open) {
      reset()
      loadOptions()
      return
    }
    // 父级可能在验证成功后直接跳转或收起弹窗：关闭时立刻结束提交态，
    // 否则再次打开会残留“验证中…”的加载态
    busy.value = false
    sending.value = false
  },
  // 弹窗可能以已打开状态挂载（确认状态在模块级，先于当前页面被打开）：
  // 不立即执行的话选项请求永远不会发出，界面会停在加载中
  { immediate: true },
)

function choose(next) {
  if (busy.value || sending.value) return
  method.value = next
  code.value = ''
  password.value = ''
  check.value = { status: '', message: '' }
  if (next === 'totp') nextTick(() => otpRef.value?.focus())
}

async function sendCode() {
  if (sending.value || remaining.value > 0) return
  sending.value = true
  try {
    await props.client(sendUrl.value, { method: 'POST' })
    codeSent.value = true
    startCountdown()
    nextTick(() => otpRef.value?.focus())
  } catch (e) {
    if (e?.code === 'resend_too_soon' || e?.code === 'rate_limited') {
      if (e.retryAfterSeconds > 0) startCountdown(e.retryAfterSeconds)
    }
    message.error(e?.message || '验证码发送失败，请稍后重试')
  } finally {
    sending.value = false
  }
}

async function submit() {
  if (!canSubmit.value) return
  busy.value = true
  check.value = { status: '', message: '' }
  try {
    let credential = method.value === 'password' ? password.value : code.value.trim()
    let token = ''
    if (method.value === 'passkey') {
      if (!window.PublicKeyCredential || !navigator.credentials) {
        throw new Error('passkey_unsupported')
      }
      const assertion = await navigator.credentials.get({
        publicKey: prepareRequestOptions(passkeyOptions.value),
      })
      if (!assertion) throw new Error('passkey_cancelled')
      credential = JSON.stringify(authenticationCredentialJSON(assertion))
      token = passkeyToken.value
    }
    const payload = await props.client(props.basePath, {
      method: 'POST',
      body: JSON.stringify({ method: method.value, credential, token }),
    })
    emit('verified', payload?.token || '')
    emit('update:show', false)
  } catch (e) {
    if (e?.message === 'passkey_unsupported') {
      message.error('当前设备不支持通行密钥')
    } else if (e?.name === 'NotAllowedError' || e?.message === 'passkey_cancelled') {
      message.warning('通行密钥验证已取消')
    } else if (e?.code === 'verify_rate_limited') {
      // 失败次数超限：文案由请求层统一给出，这里只负责按住按钮直到冷却结束。
      // 有等待秒数时交给倒计时实时刷新，避免冷却结束后还挂着一条过期文案
      check.value = { status: 'error', message: e.retryAfterSeconds > 0 ? '' : e.message }
      if (e.retryAfterSeconds > 0) startBlock(e.retryAfterSeconds)
    } else if (
      e?.code === 'invalid_code' ||
      e?.code === 'totp_invalid' ||
      e?.code === 'current_password_incorrect'
    ) {
      check.value = { status: 'error', message: e.message || '验证不通过' }
      if (method.value !== 'password') {
        code.value = ''
        nextTick(() => otpRef.value?.focus())
      }
    } else {
      message.error(e?.message || '验证失败，请稍后重试')
    }
  } finally {
    busy.value = false
  }
}

const actions = computed(() => [
  { text: '取消', variant: 'outline', onClick: () => emit('update:show', false) },
  {
    text: busy.value ? '验证中…' : '确认',
    variant: 'fill',
    disabled: busy.value || !canSubmit.value,
    onClick: submit,
  },
])
</script>

<template>
  <AppModal
    :show="show"
    title="验证身份"
    :description="description"
    :max-width="420"
    :auto-focus="false"
    :z-index="zIndex"
    animated
    content-scrollable
    :actions="actions"
    @update:show="emit('update:show', $event)"
  >
    <div class="verify-body" @keydown.enter="submitOnEnter($event, submit)">
      <div v-if="optionsLoading" class="verify-loading">
        <NSpin size="small" />
      </div>
      <template v-else>
        <!-- 只有一种方式时不显示切换器，避免「只有一个选项还要点一下」 -->
        <div v-if="!onlyOne" class="method-tabs" role="tablist">
          <button
            v-for="item in methods"
            :key="item"
            class="method-tab"
            :class="{ 'method-tab--on': method === item }"
            type="button"
            role="tab"
            :aria-selected="method === item"
            :disabled="busy || sending"
            @click="choose(item)"
          >
            {{ METHOD_LABEL[item] || item }}
          </button>
        </div>

        <div v-if="method === 'password'" class="field">
          <label class="field-label" for="verify-password">当前密码</label>
          <NInput
            id="verify-password"
            v-model:value="password"
            type="password"
            show-password-on="click"
            maxlength="1024"
            autocomplete="current-password"
            placeholder="请输入当前密码"
            :disabled="busy"
            @keydown.enter="submitOnEnter($event, submit)"
          />
        </div>

        <div v-else-if="method === 'email'" class="field">
          <div class="code-label">
            <span class="field-label">邮箱验证码</span>
            <AppButton
              variant="outline"
              size="xs"
              shape="rect"
              :icon="ArrowClockwise24Regular"
              :disabled="sending || remaining > 0"
              @click="sendCode"
            >
              {{ sending ? '发送中…' : remaining > 0 ? `${remaining}s` : codeSent ? '重新发送' : '发送' }}
            </AppButton>
          </div>
          <InputOtp
            ref="otpRef"
            v-model:value="code"
            :status="check.status"
            :autofocus="false"
            :disabled="busy"
            @keydown.enter="submitOnEnter($event, submit)"
          />
          <p class="field-hint">
            {{ codeSent ? `验证码已发送至 ${maskedEmail || '你的邮箱'}` : `验证码将发送至 ${maskedEmail || '你的邮箱'}` }}
          </p>
        </div>

        <div v-else-if="method === 'totp'" class="field">
          <InputOtp
            ref="otpRef"
            v-model:value="code"
            :status="check.status"
            :autofocus="false"
            :disabled="busy"
            @keydown.enter="submitOnEnter($event, submit)"
          />
          <p class="field-hint">打开你绑定过的身份验证器 App，输入当前显示的 6 位数字</p>
        </div>

        <div v-else-if="method === 'passkey'" class="field">
          <p class="field-hint">
            点击下方“确认”后，会调用你设备上已保存的通行密钥（指纹 / 面容 / PIN）进行验证
          </p>
        </div>

        <p v-if="blockMessage" class="field-error" role="alert">{{ blockMessage }}</p>
        <p v-else-if="check.message" class="field-error">{{ check.message }}</p>
      </template>
    </div>
  </AppModal>
</template>

<style scoped>
.verify-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 132px;
}

/* 方式切换沿用控制台既有的分段标签样式 */
.method-tabs {
  display: inline-flex;
  gap: 4px;
  margin-bottom: 14px;
  padding: 3px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--muted);
}

.method-tab {
  padding: 4px 12px;
  border: none;
  border-radius: calc(var(--radius-md) - 3px);
  background: transparent;
  color: var(--muted-foreground);
  font-family: inherit;
  font-size: 0.8125rem;
  cursor: pointer;
  transition: color 0.2s ease, background-color 0.2s ease;
}

.method-tab:hover:not(:disabled) {
  color: var(--foreground);
}

.method-tab--on {
  background: var(--card);
  color: var(--foreground);
  box-shadow: var(--shadow-sm);
}

.field {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.code-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.field-label {
  color: var(--foreground);
  font-size: 0.875rem;
  font-weight: 500;
  transition: color 0.4s ease;
}

.field-hint {
  margin: 0;
  color: var(--muted-foreground);
  font-size: 0.8125rem;
  line-height: 1.5;
  transition: color 0.4s ease;
}

.field-error {
  margin: 8px 0 0;
  color: var(--destructive);
  font-size: 0.8125rem;
  line-height: 1.45;
  transition: color 0.4s ease;
}
</style>

