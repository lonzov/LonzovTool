<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  NBreadcrumb,
  NBreadcrumbItem,
  NCheckbox,
  NForm,
  NFormItem,
  NIcon,
  NInput,
  NTab,
  NTabs,
  useMessage,
} from 'naive-ui'
import AuthShell from '../components/AuthShell.vue'
import AppButton from '../../components/ui/AppButton.vue'
import InputOtp from '../../components/ui/InputOtp.vue'
import TurnstileFallback from '../../components/TurnstileFallback.vue'
import { Fingerprint24Regular, Mail24Regular, Shield24Regular } from '@vicons/fluent'
import { AccountApiError, useAccountAuth } from '../accountAuth.js'
import { useAuthCaptcha } from '../useAuthCaptcha.js'
import { useResendCountdown } from '../../composables/useResendCountdown.js'
import { sanitizeRedirect } from '../../utils/redirectTarget.js'
import { authenticationCredentialJSON, prepareRequestOptions } from '../../utils/webauthn.js'

/**
 * 登录与注册。
 *
 * 两个流程共用一张卡片：登录页签常驻卡片上方，进入两步验证或注册表单后由返回入口接管，
 * 表单区高度变化不会带动页签跳动。页签用片段标识区分（#register），
 * 邀请链接与找回密码跳转因此可以直达对应状态。
 *
 * 邮箱域名与别名只做即时提示，白名单由 registration-config 下发，判定仍在服务端。
 */

const route = useRoute()
const router = useRouter()
const {
  account,
  ensureLoaded,
  login,
  submitTwoFactor,
  resendTwoFactorCode,
  passkeyLoginOptions,
  submitPasskey,
  verifyLoginEmail,
  resendLoginVerifyEmail,
  register,
  verifyRegisterEmail,
  resendRegisterEmailCode,
  checkRegisterEmail,
  registrationConfig,
} = useAccountAuth()

const message = useMessage()

/** 表单级错误统一走消息提示，卡片内只保留字段级校验反馈 */
function notify(text) {
  if (text) message.error(text)
}

const MIN_PASSWORD_LENGTH = 8
const INVITE_CODE_MAX_LENGTH = 32
const TAB_LOGIN = 'login'
const TAB_REGISTER = 'register'

const activeTab = computed(() => (route.hash === '#register' ? TAB_REGISTER : TAB_LOGIN))

function switchTab(name) {
  if (name === activeTab.value) return
  router.replace({
    path: '/login',
    hash: name === TAB_REGISTER ? '#register' : '',
    query: route.query,
  })
}

function resolveRedirect() {
  return sanitizeRedirect(route.query.redirect, '/account')
}

/* ===== 登录：凭据 ===== */

const email = ref('')
const password = ref('')
const submitting = ref(false)

const {
  openCaptcha,
  captchaError,
  handleCaptchaError,
  buildFallback,
  turnstileVisible,
  turnstileRef,
  closeTurnstile,
} = useAuthCaptcha((result) => submitCredentials(result))


const lockoutSeconds = ref(0)
let lockoutTimer = null

const canSubmit = computed(
  () => !!email.value.trim() && !!password.value && !submitting.value && lockoutSeconds.value === 0,
)

function formatDuration(seconds) {
  if (seconds < 60) return `${seconds} 秒`
  return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`
}

const lockoutText = computed(() =>
  lockoutSeconds.value > 0
    ? `登录尝试过于频繁，请在 ${formatDuration(lockoutSeconds.value)} 后重试`
    : '',
)

function startLockout(seconds) {
  stopLockout()
  lockoutSeconds.value = seconds
  lockoutTimer = setInterval(() => {
    lockoutSeconds.value -= 1
    if (lockoutSeconds.value <= 0) stopLockout()
  }, 1000)
}

function stopLockout() {
  if (lockoutTimer) clearInterval(lockoutTimer)
  lockoutTimer = null
  lockoutSeconds.value = 0
}

onBeforeUnmount(stopLockout)


/* ===== 登录：两步验证 ===== */

const challenge = ref('')
const maskedEmail = ref('')
const methods = ref([])
const method = ref('')
const code = ref('')
const codeCheck = ref({ status: '', message: '' })
const rememberDevice = ref(false)
const sendingCode = ref(false)
const codeSent = ref(false)
const otpRef = ref(null)
const { remaining: resendSeconds, start: startResend, reset: resetResend } = useResendCountdown()

const METHOD_LABEL = { totp: '身份验证器', email: '邮箱验证码', recovery: '恢复码', passkey: '通行密钥' }
const METHOD_DESC = {
  totp: '用手机上的身份验证器 App',
  email: '发送 6 位验证码到邮箱',
  passkey: '使用指纹、面容或设备 PIN',
}
const METHOD_ICON = {
  totp: Shield24Regular,
  email: Mail24Regular,
  passkey: Fingerprint24Regular,
}
/** 恢复码是兜底入口，不做成主选项卡片 */
const choiceMethods = computed(() => methodChoices.value.filter((item) => item !== 'recovery'))
const methodChoices = computed(() => methods.value.filter((item) => METHOD_LABEL[item]))
const needMethodChoice = computed(() => !method.value && methodChoices.value.length > 1)
const isRecovery = computed(() => method.value === 'recovery')
const isPasskey = computed(() => method.value === 'passkey')
const isCodeStep = computed(() => !!challenge.value)
const canSendCode = computed(() => !sendingCode.value && resendSeconds.value === 0 && !!challenge.value)

const canSubmitCode = computed(() => {
  if (submitting.value || !method.value) return false
  if (isPasskey.value) return true
  if (isRecovery.value) return code.value.trim().length >= 8
  return /^\d{6}$/.test(code.value)
})

const codeStepHint = computed(() => {
  if (method.value !== 'email') return ''
  if (!codeSent.value && resendSeconds.value > 0) {
    return `发送过于频繁，请 ${formatDuration(resendSeconds.value)} 后重试`
  }
  if (!codeSent.value) return maskedEmail.value ? `验证码将发送至 ${maskedEmail.value}` : '验证码将发送至你的邮箱'
  return maskedEmail.value ? `验证码已发送至 ${maskedEmail.value}` : '验证码已发送至你的邮箱'
})

const LOGIN_ERROR_TEXT = {
  account_disabled: '账号已被停用，请联系管理员恢复',
}

const CODE_ABORT_TEXT = {
  challenge_invalid: '验证已失效，请重新登录',
  code_attempts_exhausted: '验证码尝试次数已用完，请重新登录',
  totp_not_enabled: '该账号没有开启身份验证器，请换一种方式',
}

const CODE_RETRY_TEXT = {
  invalid_code: '验证码不正确，请重新输入',
  code_not_sent: '请先发送验证码',
  totp_invalid: '动态码不正确，请查看验证器后重新输入',
  totp_replayed: '这枚动态码已经用过，请等下一枚',
  recovery_invalid: '恢复码无效或已使用',
}

function enterCodeStep(result) {
  challenge.value = result.challenge
  maskedEmail.value = result.maskedEmail
  methods.value = Array.isArray(result.methods) ? result.methods : ['email']
  codeSent.value = false
  method.value = methodChoices.value.length === 1 ? methodChoices.value[0] : ''
  code.value = ''
  codeCheck.value = { status: '', message: '' }
  rememberDevice.value = false

  const wait = Number(result.emailResendAfter) || 0
  if (wait > 0) startResend(wait)
  else resetResend()
  if (method.value === 'email' && wait === 0) sendCode()
}

function backToCredentials(text = '') {
  challenge.value = ''
  maskedEmail.value = ''
  methods.value = []
  method.value = ''
  codeSent.value = false
  code.value = ''
  codeCheck.value = { status: '', message: '' }
  rememberDevice.value = false
  resetResend()
  notify(text)
}

async function chooseMethod(next) {
  if (submitting.value || sendingCode.value) return
  method.value = next
  code.value = ''
  codeCheck.value = { status: '', message: '' }
  if (next === 'email') await sendCode()
  if (next !== 'recovery') nextTick(() => otpRef.value?.focus())
}

async function sendCode() {
  if (!canSendCode.value) return
  sendingCode.value = true
  try {
    await resendTwoFactorCode(challenge.value)
    codeSent.value = true
    startResend()
  } catch (e) {
    if (e instanceof AccountApiError && (e.code === 'resend_too_soon' || e.code === 'rate_limited')) {
      if (e.retryAfterSeconds > 0) startResend(e.retryAfterSeconds)
      notify(e.message || '验证码刚刚发过，请稍后再试')
      return
    }
    if (e instanceof AccountApiError && CODE_ABORT_TEXT[e.code]) {
      backToCredentials(CODE_ABORT_TEXT[e.code])
      return
    }
    notify(e?.message || '验证码发送失败，请稍后再试')
  } finally {
    sendingCode.value = false
  }
}

function handleSubmit() {
  return isCodeStep.value ? submitCode() : startLogin()
}

function startLogin() {
  if (!canSubmit.value) return
  if (!openCaptcha() && captchaError.value) notify(captchaError.value)
}

async function submitCredentials(captchaResult, turnstileToken = '') {
  if (!canSubmit.value) return
  submitting.value = true
  try {
    const result = await login(email.value, password.value, captchaResult, buildFallback(turnstileToken))
    // 邮箱未激活的账号拿不到会话：先完成激活，再回到登录流程（可能还要过两步验证）
    if (result?.needEmailVerification) {
      if (!result.challenge) {
        notify('激活码下发失败，请稍后重试')
        return
      }
      enterActivateStep(result)
      return
    }
    if (result?.need2fa) {
      if (!result.challenge) {
        notify('验证码下发失败，请重新登录')
        return
      }
      enterCodeStep(result)
      return
    }
    router.replace(resolveRedirect())
  } catch (e) {
    if (handleCaptchaError(e)) {
      if (captchaError.value) notify(captchaError.value)
      return
    }
    if (e instanceof AccountApiError && e.code === 'rate_limited') {
      if (e.retryAfterSeconds > 0) startLockout(e.retryAfterSeconds)
      notify(e.retryAfterSeconds > 0 ? '' : e.message)
      return
    }
    if (e instanceof AccountApiError) {
      notify(LOGIN_ERROR_TEXT[e.code] || e.message)
      return
    }
    notify('登录失败，请稍后重试')
  } finally {
    submitting.value = false
  }
}

function onTurnstileSuccess(token) {
  turnstileVisible.value = false
  submitCredentials(null, token)
}

function handleCodeFailure(failure) {
  if (!(failure instanceof AccountApiError)) {
    notify('验证失败，请稍后重试')
    return
  }
  if (failure.code === 'invalid_code') {
    const remaining = failure.meta?.remaining
    codeCheck.value = {
      status: 'error',
      message:
        Number.isInteger(remaining) && remaining > 0
          ? `验证码错误，还可尝试 ${remaining} 次`
          : '验证码错误，请重新输入',
    }
    code.value = ''
    nextTick(() => otpRef.value?.focus())
    return
  }
  if (CODE_ABORT_TEXT[failure.code]) {
    backToCredentials(CODE_ABORT_TEXT[failure.code])
    return
  }
  if (CODE_RETRY_TEXT[failure.code]) {
    codeCheck.value = { status: 'error', message: CODE_RETRY_TEXT[failure.code] }
    code.value = ''
    nextTick(() => otpRef.value?.focus())
    return
  }
  notify(failure.message || '验证失败，请稍后重试')
}

async function submitCode() {
  if (!canSubmitCode.value) return
  if (isPasskey.value) {
    await loginWithPasskey()
    return
  }
  codeCheck.value = { status: '', message: '' }
  submitting.value = true
  try {
    await submitTwoFactor(challenge.value, code.value, rememberDevice.value, method.value)
    router.replace(resolveRedirect())
  } catch (e) {
    handleCodeFailure(e)
  } finally {
    submitting.value = false
  }
}

async function loginWithPasskey() {
  if (!window.PublicKeyCredential || !navigator.credentials) {
    notify('当前浏览器不支持通行密钥，请换一种验证方式')
    return
  }
  submitting.value = true
  try {
    const options = await passkeyLoginOptions(challenge.value)
    const credential = await navigator.credentials.get({
      publicKey: prepareRequestOptions(options.public_key),
    })
    if (!credential) throw new Error('empty credential')
    await submitPasskey(
      challenge.value,
      options.token,
      authenticationCredentialJSON(credential),
      rememberDevice.value,
    )
    router.replace(resolveRedirect())
  } catch (e) {
    if (e instanceof AccountApiError) {
      if (e.code === 'challenge_invalid' || e.code === 'passkey_challenge_invalid') {
        backToCredentials(e.message || '验证已失效，请重新登录')
      } else {
        notify(e.message || '通行密钥验证失败，请重试')
      }
    } else if (e?.name === 'NotAllowedError') {
      notify('通行密钥验证已取消，请重试')
    } else if (e?.name === 'NotSupportedError') {
      notify('当前设备不支持通行密钥，请换一种验证方式')
    } else {
      notify('通行密钥验证失败，请重试')
    }
  } finally {
    submitting.value = false
  }
}

/* ===== 登录：邮箱未激活 ===== */

const activateChallenge = ref('')
const activateMaskedEmail = ref('')
const activateCode = ref('')
const activateCheck = ref({ status: '', message: '' })
const activateSubmitting = ref(false)
const activateResending = ref(false)
const activateOtpRef = ref(null)
const {
  remaining: activateRemaining,
  start: startActivateResend,
  reset: resetActivateResend,
} = useResendCountdown()

const canSubmitActivate = computed(
  () =>
    !!activateChallenge.value &&
    !activateSubmitting.value &&
    !activateResending.value &&
    /^\d{6}$/.test(activateCode.value),
)

const canResendActivate = computed(
  () =>
    !!activateChallenge.value &&
    !activateResending.value &&
    !activateSubmitting.value &&
    activateRemaining.value === 0,
)

const activateHint = computed(() => {
  if (activateResending.value) return '正在发送激活码…'
  return activateMaskedEmail.value
    ? `激活码已发送至 ${activateMaskedEmail.value}`
    : '激活码将发送至注册邮箱'
})

/** 账号已存在但邮箱未验证：拿 challenge 完成激活，再回到原登录流程 */
function enterActivateStep(result) {
  activateChallenge.value = result.challenge
  activateMaskedEmail.value = result.maskedEmail || ''
  activateCode.value = ''
  activateCheck.value = { status: '', message: '' }
  resetActivateResend()
  const wait = Number(result.emailResendAfter) || 0
  if (wait > 0) startActivateResend(wait)
  // 登录这一段本身不发信：没在别处发过就主动发一封，冷却是 0 才发，避免撞 429
  else resendActivateCode({ silent: true })
  nextTick(() => activateOtpRef.value?.focus())
}

function backToLoginForm(text = '') {
  activateChallenge.value = ''
  activateMaskedEmail.value = ''
  activateCode.value = ''
  activateCheck.value = { status: '', message: '' }
  resetActivateResend()
  backToCredentials(text)
}

async function resendActivateCode({ silent = false } = {}) {
  if (!activateChallenge.value || activateResending.value) return
  activateResending.value = true
  try {
    const payload = await resendLoginVerifyEmail(activateChallenge.value)
    startActivateResend(Number(payload?.resend_after) || 60)
  } catch (e) {
    if (e instanceof AccountApiError && (e.code === 'resend_too_soon' || e.code === 'rate_limited')) {
      if (e.retryAfterSeconds > 0) startActivateResend(e.retryAfterSeconds)
      // 自动首发的 silent 只该压掉成功提示；限流失败必须让用户看见为什么没收到信
      notify(e.message || '验证码发送过于频繁，请稍后再试')
      return
    }
    if (e instanceof AccountApiError && CODE_ABORT_TEXT[e.code]) {
      backToLoginForm(CODE_ABORT_TEXT[e.code])
      return
    }
    if (!silent) notify(e?.message || '验证码发送失败，请稍后再试')
  } finally {
    activateResending.value = false
  }
}

async function submitActivateCode() {
  if (!canSubmitActivate.value) return
  activateSubmitting.value = true
  activateCheck.value = { status: '', message: '' }
  try {
    const result = await verifyLoginEmail(activateChallenge.value, activateCode.value)
    if (result?.need2fa) {
      activateChallenge.value = ''
      activateMaskedEmail.value = ''
      resetActivateResend()
      if (!result.challenge) {
        backToLoginForm('验证码下发失败，请重新登录')
        return
      }
      enterCodeStep({
        challenge: result.challenge,
        maskedEmail: result.maskedEmail,
        methods: result.methods,
        emailResendAfter: result.emailResendAfter,
      })
      return
    }
    router.replace(resolveRedirect())
  } catch (e) {
    handleActivateFailure(e)
  } finally {
    activateSubmitting.value = false
  }
}

function handleActivateFailure(e) {
  if (!(e instanceof AccountApiError)) {
    notify('验证失败，请稍后重试')
    return
  }
  if (e.code === 'invalid_code') {
    const left = e.meta?.remaining
    activateCheck.value = {
      status: 'error',
      message:
        Number.isInteger(left) && left > 0 ? `验证码错误，还可尝试 ${left} 次` : '验证码错误，请重新输入',
    }
    activateCode.value = ''
    nextTick(() => activateOtpRef.value?.focus())
    return
  }
  if (e.code === 'rate_limited') {
    if (e.retryAfterSeconds > 0) startActivateResend(e.retryAfterSeconds)
    notify(e.message || '验证尝试过于频繁，请稍后再试')
    return
  }
  if (CODE_ABORT_TEXT[e.code]) {
    backToLoginForm(CODE_ABORT_TEXT[e.code])
    return
  }
  notify(e.message || '激活失败，请稍后重试')
}

watch(activateCode, (val) => {
  if (val && activateCheck.value.status) activateCheck.value = { status: '', message: '' }
})

watch(code, (val) => {
  if (val && codeCheck.value.status) codeCheck.value = { status: '', message: '' }
})

/* ===== 注册 ===== */

const loadingConfig = ref(false)
const config = ref(null)
const configError = ref('')

/** 邀请链接把码放在查询里：进入页面即回填，切页签时随查询一起保留 */
const inviteCode = ref(typeof route.query.code === 'string' ? route.query.code.trim() : '')
const registerEmail = ref('')
const registerCode = ref('')
const registerPassword = ref('')
/** 提交激活码中 */
const registerSubmitting = ref(false)
/** 建号与首发激活码中：点提交后立即进入验证码步骤，等待期间不允许输入 */
const registerSending = ref(false)
/** 验证码步骤内重发中 */
const registerResending = ref(false)
const registerChallenge = ref('')
const registerMaskedEmail = ref('')
const registerCodeCheck = ref({ status: '', message: '' })
const registerOtpRef = ref(null)
/** 注册分两步：第一步填资料并过人机验证（同时建号发激活码），第二步输激活码 */
const registerStep = ref('form')
const {
  remaining: registerRemaining,
  start: startRegisterResend,
  reset: resetRegisterResend,
} = useResendCountdown()

/** 邮箱失焦预检的结果：只做提示，不参与提交判定，请求失败也不阻塞表单 */
const registerEmailCheck = ref({ status: '', message: '' })
const inviteCheck = ref({ status: '', message: '' })
const checkingRegisterEmail = ref(false)
let emailCheckTimer = null
let emailCheckSeq = 0

const {
  openCaptcha: openRegisterCaptcha,
  captchaError: registerCaptchaError,
  handleCaptchaError: handleRegisterCaptchaError,
  buildFallback: buildRegisterFallback,
  turnstileVisible: registerTurnstileVisible,
  turnstileRef: registerTurnstileRef,
  closeTurnstile: closeRegisterTurnstile,
} = useAuthCaptcha((result) => sendRegisterRequest(result))

const closed = computed(() => config.value?.mode === 'closed')
const inviteRequired = computed(() => config.value?.require_invite === true)
const allowedDomains = computed(() =>
  Array.isArray(config.value?.allowed_domains) ? config.value.allowed_domains : [],
)

/** 域名与别名的即时提示：完整邮箱且不在白名单内才报，不列支持清单 */
const registerEmailError = computed(() => {
  const value = registerEmail.value.trim().toLowerCase()
  const at = value.lastIndexOf('@')
  if (at <= 0 || at === value.length - 1) return ''
  const local = value.slice(0, at)
  const domain = value.slice(at + 1)
  if (local.includes('+')) return '不支持邮箱别名，请填写不带 + 的主邮箱地址'
  if (allowedDomains.value.length && !allowedDomains.value.includes(domain)) {
    return `不支持 ${domain} 邮箱`
  }
  if ((domain === 'gmail.com' || domain === 'googlemail.com') && local.includes('.')) {
    return 'Gmail 地址不区分点号，请去掉点号后再填写'
  }
  return ''
})

const EMAIL_CHECK_ERROR_TEXT = {
  email_taken: '该邮箱已注册，可直接登录或找回密码',
  email_unverified: '该邮箱已注册但尚未激活，请去登录完成激活',
  email_domain_not_allowed: '该邮箱域名暂不支持注册',
  email_alias_not_allowed: '不支持邮箱别名：请填不带 + 的主邮箱，Gmail 请去掉点号',
}

const INVITE_CHECK_ERROR_TEXT = {
  invite_required: '本次注册需要邀请码',
  invite_invalid: '邀请码无效',
  invite_exhausted: '邀请码已用完',
}

function isValidEmailFormat(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
}

/** 邀请码只做「有值且无空白」的粗判，合法性以服务端为准，不自己定字符集 */
function inviteFormatUsable() {
  const value = inviteCode.value.trim()
  return value.length >= 4 && value.length <= INVITE_CODE_MAX_LENGTH && !/\s/.test(value)
}

function clearRegisterChecks() {
  registerEmailCheck.value = { status: '', message: '' }
  inviteCheck.value = { status: '', message: '' }
}

function cancelEmailCheck() {
  if (emailCheckTimer) clearTimeout(emailCheckTimer)
  emailCheckTimer = null
  emailCheckSeq += 1
  checkingRegisterEmail.value = false
}

/**
 * 邮箱失焦预检：先隔掉本地就能判定的格式／域名／别名，再在邀请码可用的前提下
 * 防抖 300ms 问一次服务端。结果只显示在字段下方，不影响能否提交——
 * 服务端在正式提交时还会再判一次，这里的作用是让用户少走一趟。
 */
function onRegisterEmailBlur() {
  cancelEmailCheck()
  registerEmailCheck.value = { status: '', message: '' }
  const value = registerEmail.value.trim().toLowerCase()
  if (!value) return
  if (!isValidEmailFormat(value)) {
    registerEmailCheck.value = { status: 'error', message: '请输入有效的邮箱地址' }
    return
  }
  if (registerEmailError.value) {
    registerEmailCheck.value = { status: 'error', message: registerEmailError.value }
    return
  }
  if (!inviteFormatUsable()) {
    if (inviteRequired.value) {
      inviteCheck.value = { status: 'error', message: '请先填写邀请码，再检测邮箱' }
    }
    return
  }
  const seq = ++emailCheckSeq
  emailCheckTimer = setTimeout(() => runRegisterEmailCheck(value, seq), 300)
}

/** 邀请码失焦时若邮箱已可用，复用同一套检测，省掉用户再点一次邮箱 */
function onInviteBlur() {
  inviteCheck.value = { status: '', message: '' }
  const value = registerEmail.value.trim().toLowerCase()
  if (!value || !isValidEmailFormat(value) || registerEmailError.value) return
  if (!inviteFormatUsable()) return
  onRegisterEmailBlur()
}

async function runRegisterEmailCheck(value, seq) {
  checkingRegisterEmail.value = true
  try {
    await checkRegisterEmail(value, inviteCode.value.trim())
    if (seq !== emailCheckSeq) return
    clearRegisterChecks()
  } catch (e) {
    // 检测失败不说明邮箱不可用：网络或限流都只留一句提示，表单照常可提交
    if (seq !== emailCheckSeq || !(e instanceof AccountApiError)) return
    if (e.code === 'rate_limited') {
      registerEmailCheck.value = { status: '', message: '检测过于频繁，可直接提交注册' }
      return
    }
    if (INVITE_CHECK_ERROR_TEXT[e.code]) {
      inviteCheck.value = { status: 'error', message: INVITE_CHECK_ERROR_TEXT[e.code] }
      return
    }
    const text = EMAIL_CHECK_ERROR_TEXT[e.code]
    if (text) registerEmailCheck.value = { status: 'error', message: text }
  } finally {
    if (seq === emailCheckSeq) checkingRegisterEmail.value = false
  }
}

const registerPasswordHint = computed(() => {
  if (!registerPassword.value) return ''
  return registerPassword.value.length < MIN_PASSWORD_LENGTH ? `密码至少 ${MIN_PASSWORD_LENGTH} 位` : ''
})

/** 邮箱字段的反馈：本地规则优先，其次是失焦预检结论，检测中给一行占位 */
const registerEmailFeedbackStatus = computed(() =>
  registerEmailError.value ? 'error' : registerEmailCheck.value.status,
)

const registerEmailFeedback = computed(() => {
  if (registerEmailError.value) return registerEmailError.value
  if (registerEmailCheck.value.message) return registerEmailCheck.value.message
  if (checkingRegisterEmail.value) return '正在检测邮箱…'
  return ''
})

const canRegisterForm = computed(
  () =>
    !!registerEmail.value.trim() &&
    !registerEmailError.value &&
    !!registerPassword.value &&
    !registerPasswordHint.value &&
    (!inviteRequired.value || !!inviteCode.value.trim()) &&
    !registerSubmitting.value &&
    !registerSending.value &&
    !!config.value &&
    !closed.value,
)

const canRegisterCode = computed(
  () =>
    !!registerChallenge.value &&
    !registerSubmitting.value &&
    !registerSending.value &&
    /^\d{6}$/.test(registerCode.value),
)

const canResendRegisterCode = computed(
  () =>
    !!registerChallenge.value &&
    !registerSending.value &&
    !registerResending.value &&
    registerRemaining.value === 0,
)

const REGISTER_ERROR_TEXT = {
  email_domain_not_allowed: '该邮箱域名暂不支持注册',
  email_alias_not_allowed: '不支持邮箱别名：请填不带 + 的主邮箱，Gmail 请去掉点号',
  email_taken: '该邮箱已注册，可直接登录或找回密码',
  email_unverified: '该邮箱已注册但尚未激活，请先登录完成激活',
  invite_required: '本次注册需要邀请码',
  invite_invalid: '邀请码无效',
  invite_exhausted: '邀请码已用完',
  registration_closed: '注册暂未开放',
}

const REGISTER_CODE_ABORT_TEXT = {
  challenge_invalid: '激活已失效，请重新注册',
  code_attempts_exhausted: '验证码尝试次数已用完，请重新注册',
}

async function ensureRegisterConfig() {
  if (config.value || loadingConfig.value) return
  loadingConfig.value = true
  configError.value = ''
  try {
    config.value = await registrationConfig()
  } catch (e) {
    configError.value = e?.message || '读取注册信息失败，请稍后重试'
  } finally {
    loadingConfig.value = false
  }
}

async function retryRegisterConfig() {
  loadingConfig.value = true
  configError.value = ''
  try {
    config.value = await registrationConfig()
  } catch (e) {
    configError.value = e?.message || '读取注册信息失败，请稍后重试'
  } finally {
    loadingConfig.value = false
  }
}

function handleRegisterBusinessError(e) {
  // 邮箱已注册但没激活：不是普通失败，直接把邮箱带到登录页，让用户走登录后的激活流程
  if (e instanceof AccountApiError && e.code === 'email_unverified') {
    email.value = registerEmail.value.trim()
    switchTab(TAB_LOGIN)
    notify(REGISTER_ERROR_TEXT.email_unverified)
    return
  }
  // 能落到具体字段的错误就落到字段下，公共提示只留跨字段与未知异常
  if (e instanceof AccountApiError && EMAIL_CHECK_ERROR_TEXT[e.code]) {
    registerEmailCheck.value = { status: 'error', message: EMAIL_CHECK_ERROR_TEXT[e.code] }
    return
  }
  if (e instanceof AccountApiError && INVITE_CHECK_ERROR_TEXT[e.code]) {
    inviteCheck.value = { status: 'error', message: INVITE_CHECK_ERROR_TEXT[e.code] }
    return
  }
  if (handleRegisterCaptchaError(e)) {
    if (registerCaptchaError.value) notify(registerCaptchaError.value)
    return
  }
  if (e instanceof AccountApiError) {
    if (e.code === 'rate_limited') {
      if (e.retryAfterSeconds > 0) startRegisterResend(e.retryAfterSeconds)
      notify(e.message || '注册请求过于频繁，请稍后再试')
      return
    }
    if (e.code === 'invalid_code') {
      const left = e.meta?.remaining
      registerCodeCheck.value = {
        status: 'error',
        message:
          Number.isInteger(left) && left > 0 ? `验证码错误，还可尝试 ${left} 次` : '验证码错误，请重新输入',
      }
      registerCode.value = ''
      nextTick(() => registerOtpRef.value?.focus())
      return
    }
    notify(REGISTER_ERROR_TEXT[e.code] || e.message)
    return
  }
  notify('注册失败，请稍后重试')
}

async function sendRegisterRequest(captchaResult, turnstileToken = '') {
  if (!canRegisterForm.value || registerSending.value) return
  // 建号与首发激活码是同一个请求：点击提交后立即进入验证码步骤并保持发送中，
  // 避免用户停在表单上重复点击
  cancelEmailCheck()
  registerStep.value = 'code'
  registerSending.value = true
  registerChallenge.value = ''
  registerMaskedEmail.value = maskEmail(registerEmail.value)
  registerCode.value = ''
  registerCodeCheck.value = { status: '', message: '' }
  resetRegisterResend()
  try {
    const result = await register(
      registerEmail.value,
      registerPassword.value,
      inviteCode.value.trim(),
      captchaResult,
      buildRegisterFallback(turnstileToken),
    )
    // 服务端直接给了会话：等同注册即登录，不用再走激活步骤
    if (!result?.needEmailVerification) {
      router.replace(resolveRedirect())
      return
    }
    if (!result.challenge) {
      registerStep.value = 'form'
      notify('激活码下发失败，请稍后重试')
      return
    }
    registerChallenge.value = result.challenge
    if (result.maskedEmail) registerMaskedEmail.value = result.maskedEmail
    startRegisterResend(result.emailResendAfter > 0 ? result.emailResendAfter : 60)
    nextTick(() => registerOtpRef.value?.focus())
  } catch (e) {
    registerStep.value = 'form'
    handleRegisterBusinessError(e)
  } finally {
    registerSending.value = false
  }
}

function submitRegisterForm() {
  if (!canRegisterForm.value || registerSending.value) return
  if (!openRegisterCaptcha() && registerCaptchaError.value) {
    notify(registerCaptchaError.value)
  }
}

function backToRegisterForm() {
  cancelEmailCheck()
  registerStep.value = 'form'
  registerChallenge.value = ''
  registerMaskedEmail.value = ''
  registerCode.value = ''
  registerCodeCheck.value = { status: '', message: '' }
  resetRegisterResend()
}

function onRegisterTurnstileSuccess(token) {
  registerTurnstileVisible.value = false
  sendRegisterRequest(null, token)
}

function handleRegisterVerifyError(e) {
  if (!(e instanceof AccountApiError)) {
    notify('激活失败，请稍后重试')
    return
  }
  if (e.code === 'invalid_code') {
    const left = e.meta?.remaining
    registerCodeCheck.value = {
      status: 'error',
      message:
        Number.isInteger(left) && left > 0 ? `验证码错误，还可尝试 ${left} 次` : '验证码错误，请重新输入',
    }
    registerCode.value = ''
    nextTick(() => registerOtpRef.value?.focus())
    return
  }
  if (e.code === 'rate_limited') {
    if (e.retryAfterSeconds > 0) startRegisterResend(e.retryAfterSeconds)
    notify(e.message || '验证尝试过于频繁，请稍后再试')
    return
  }
  if (REGISTER_CODE_ABORT_TEXT[e.code]) {
    backToRegisterForm()
    notify(REGISTER_CODE_ABORT_TEXT[e.code])
    return
  }
  notify(REGISTER_ERROR_TEXT[e.code] || e.message)
}

async function submitRegister() {
  if (!canRegisterCode.value) return
  registerSubmitting.value = true
  registerCodeCheck.value = { status: '', message: '' }
  try {
    const result = await verifyRegisterEmail(registerChallenge.value, registerCode.value)
    if (result?.need2fa) {
      if (!result.challenge) {
        backToRegisterForm()
        notify('验证码下发失败，请重新登录')
        return
      }
      backToRegisterForm()
      router.replace({ path: '/login', query: route.query })
      enterCodeStep(result)
      return
    }
    router.replace(resolveRedirect())
  } catch (e) {
    handleRegisterVerifyError(e)
  } finally {
    registerSubmitting.value = false
  }
}

async function resendRegisterCode() {
  if (!canResendRegisterCode.value) return
  registerResending.value = true
  registerCodeCheck.value = { status: '', message: '' }
  try {
    const payload = await resendRegisterEmailCode(registerChallenge.value)
    startRegisterResend(Number(payload?.resend_after) || 60)
  } catch (e) {
    if (e instanceof AccountApiError && (e.code === 'resend_too_soon' || e.code === 'rate_limited')) {
      if (e.retryAfterSeconds > 0) startRegisterResend(e.retryAfterSeconds)
      notify(e.message || '验证码刚刚发过，请稍后再试')
      return
    }
    if (e instanceof AccountApiError && REGISTER_CODE_ABORT_TEXT[e.code]) {
      backToRegisterForm()
      notify(REGISTER_CODE_ABORT_TEXT[e.code])
      return
    }
    notify(e?.message || '验证码发送失败，请稍后再试')
  } finally {
    registerResending.value = false
  }
}

watch([registerEmail, inviteCode], () => {
  // 输入变化后旧的预检结论立即失效，避免用户改完邮箱还看着上一封邮箱的提示
  cancelEmailCheck()
  clearRegisterChecks()
})

watch(registerCode, (val) => {
  if (val && registerCodeCheck.value.status) registerCodeCheck.value = { status: '', message: '' }
})

watch(activeTab, (tab) => {
  if (tab === TAB_REGISTER) {
    ensureRegisterConfig()
  } else {
    registerStep.value = 'form'
  }
})

/* ===== 顶部导航：基础状态用页签，子步骤用面包屑 ===== */

function maskEmail(value) {
  const email = String(value || '').trim()
  const at = email.lastIndexOf('@')
  if (at <= 0) return email
  const local = email.slice(0, at)
  return `${local.slice(0, 1)}***@${email.slice(at + 1)}`
}

const panel = computed(() => {
  if (activeTab.value === TAB_LOGIN) {
    if (activateChallenge.value) return 'login-activate'
    return isCodeStep.value ? 'login-code' : 'login-form'
  }
  return registerStep.value === 'code' ? 'register-code' : 'register-form'
})

const showTabs = computed(() => panel.value === 'login-form' || panel.value === 'register-form')

const crumbs = computed(() => {
  if (panel.value === 'login-activate') {
    return [{ label: '登录', action: () => backToLoginForm() }, { label: '验证邮箱', current: true }]
  }
  if (panel.value === 'login-code') {
    const items = [{ label: '登录', action: () => backToCredentials() }]
    if (!method.value) return [...items, { label: '两步验证', current: true }]
    if (methodChoices.value.length > 1) {
      items.push({ label: '两步验证', action: () => chooseMethod('') })
    } else {
      items.push({ label: '两步验证' })
    }
    items.push({ label: METHOD_LABEL[method.value], current: true })
    return items
  }
  if (panel.value === 'register-code') {
    return [
      { label: '登录', to: '/login' },
      { label: '注册', action: backToRegisterForm },
      { label: '验证邮箱', current: true },
    ]
  }
  return []
})

onMounted(async () => {
  await ensureLoaded()
  if (account.value) {
    router.replace(resolveRedirect())
    return
  }
  if (typeof route.query.code === 'string' && route.query.code.trim()) {
    if (activeTab.value !== TAB_REGISTER) {
      router.replace({ path: '/login', hash: '#register', query: route.query })
    }
  }
  if (activeTab.value === TAB_REGISTER) ensureRegisterConfig()
})
</script>

<template>
  <div>
    <AuthShell>
      <template #topbar>
        <!-- 这里只有页签导航、没有面板内容；空 NTabPane 在当前 Naive 版本会渲染成空白标签，故用 NTab -->
        <NTabs
          v-if="showTabs"
          class="auth-tabs"
          :value="activeTab"
          type="line"
          size="large"
          animated
          @update:value="switchTab"
        >
          <NTab name="login" tab="登录" />
          <NTab name="register" tab="注册" />
        </NTabs>

        <NBreadcrumb v-else class="auth-crumbs">
          <NBreadcrumbItem v-for="(item, index) in crumbs" :key="index">
            <RouterLink v-if="!item.current && item.to" :to="item.to">{{ item.label }}</RouterLink>
            <button
              v-else-if="!item.current && item.action"
              type="button"
              class="auth-crumb-action"
              @click="item.action"
            >
              {{ item.label }}
            </button>
            <span v-else :class="item.current ? 'auth-crumb-current' : 'auth-crumb-soft'">
              {{ item.label }}
            </span>
          </NBreadcrumbItem>
        </NBreadcrumb>
      </template>

      <Transition name="auth-swap" mode="out-in">
        <!-- 登录：账号密码 -->
        <div v-if="panel === 'login-form'" key="login-form" class="auth-panel">
          <NForm label-placement="top" :show-feedback="false" @submit.prevent="handleSubmit">
            <NFormItem label="邮箱">
              <NInput
                v-model:value="email"
                type="text"
                autocomplete="email"
                placeholder="请输入邮箱地址"
                :disabled="submitting"
                @keydown.enter.prevent="handleSubmit"
              />
            </NFormItem>
            <NFormItem label="密码">
              <NInput
                v-model:value="password"
                type="password"
                show-password-on="click"
                autocomplete="current-password"
                placeholder="请输入密码"
                :disabled="submitting"
                @keydown.enter.prevent="handleSubmit"
              />
            </NFormItem>
          </NForm>

          <div class="auth-forgot">
            <AppButton variant="text" size="sm" to="/forgot">忘记密码</AppButton>
          </div>

          <p v-if="lockoutText" class="auth-alert auth-alert--warn" role="alert">{{ lockoutText }}</p>

          <AppButton
            class="auth-submit"
            variant="solid"
            size="lg"
            block
            :disabled="!canSubmit"
            @click="handleSubmit"
          >
            {{ submitting ? '登录中…' : '登录' }}
          </AppButton>
        </div>

        <!-- 登录：邮箱未激活 -->
        <div v-else-if="panel === 'login-activate'" key="login-activate" class="auth-panel">
          <p class="auth-step-hint">{{ activateHint }}</p>

          <NForm label-placement="top" @submit.prevent="submitActivateCode">
            <NFormItem
              :validation-status="activateCheck.status || undefined"
              :feedback="activateCheck.message || undefined"
            >
              <template #label>
                <span class="auth-code-label">
                  <span>邮箱激活码</span>
                  <AppButton
                    variant="outline"
                    size="xs"
                    shape="rect"
                    :disabled="!canResendActivate"
                    @click="resendActivateCode()"
                  >
                    {{
                      activateResending
                        ? '发送中…'
                        : activateRemaining > 0
                          ? `${activateRemaining}s 后重试`
                          : '重新发送'
                    }}
                  </AppButton>
                </span>
              </template>
              <InputOtp
                ref="activateOtpRef"
                v-model:value="activateCode"
                :status="activateCheck.status"
                :autofocus="false"
                :disabled="activateSubmitting || activateResending"
              />
            </NFormItem>
          </NForm>

          <p class="auth-note">激活后会自动继续登录；若账号开启了两步验证，还需要再验证一次。</p>

          <AppButton
            class="auth-submit"
            variant="solid"
            size="lg"
            block
            :disabled="!canSubmitActivate"
            @click="submitActivateCode"
          >
            {{ activateSubmitting ? '激活中…' : '激活并继续' }}
          </AppButton>
        </div>

        <!-- 登录：两步验证 -->
        <div v-else-if="panel === 'login-code'" key="login-code" class="auth-panel">
          <div v-if="needMethodChoice" class="method-choices">
            <p class="method-subtitle">请选择一种验证方式</p>
            <button
              v-for="item in choiceMethods"
              :key="item"
              type="button"
              class="method-choice"
              :disabled="submitting || sendingCode"
              @click="chooseMethod(item)"
            >
              <NIcon :component="METHOD_ICON[item]" :size="20" class="method-choice-icon" />
              <span class="method-choice-main">
                <span class="method-choice-title">{{ METHOD_LABEL[item] }}</span>
                <span class="method-choice-desc">{{ METHOD_DESC[item] }}</span>
              </span>
            </button>
            <button
              v-if="methodChoices.includes('recovery')"
              type="button"
              class="method-recovery"
              :disabled="submitting || sendingCode"
              @click="chooseMethod('recovery')"
            >
              手机不在身边？用恢复码
            </button>
          </div>

          <p v-if="codeStepHint" class="auth-step-hint">{{ codeStepHint }}</p>

          <div v-if="method === 'email'" class="auth-code-field">
            <div class="auth-code-label">
              <span class="auth-code-title">邮箱验证码</span>
              <AppButton
                variant="outline"
                size="xs"
                shape="rect"
                :disabled="!canSendCode"
                @click="sendCode"
              >
                {{
                  sendingCode
                    ? '发送中…'
                    : resendSeconds > 0
                      ? `${resendSeconds}s 后重试`
                      : codeSent
                        ? '重新发送'
                        : '发送验证码'
                }}
              </AppButton>
            </div>
            <InputOtp
              ref="otpRef"
              v-model:value="code"
              :status="codeCheck.status"
              :autofocus="false"
              :disabled="submitting || sendingCode"
            />
            <p v-if="codeCheck.message" class="auth-field-error">{{ codeCheck.message }}</p>
          </div>

          <div v-else-if="method === 'totp'" class="auth-code-field">
            <span class="auth-code-title">动态码</span>
            <InputOtp
              ref="otpRef"
              v-model:value="code"
              :status="codeCheck.status"
              :autofocus="false"
              :disabled="submitting"
            />
            <p v-if="codeCheck.message" class="auth-field-error">{{ codeCheck.message }}</p>
          </div>

          <NForm v-else-if="method === 'recovery'" label-placement="top">
            <NFormItem
              label="恢复码"
              :validation-status="codeCheck.status || undefined"
              :feedback="codeCheck.message || undefined"
            >
              <NInput
                v-model:value="code"
                type="text"
                autocomplete="one-time-code"
                placeholder="abc12-def34"
                :disabled="submitting"
                @keydown.enter.prevent="handleSubmit"
              />
            </NFormItem>
          </NForm>

          <NCheckbox v-if="method && !isRecovery" v-model:checked="rememberDevice" :disabled="submitting">
            30 天内在此设备免验证
          </NCheckbox>

          <p v-if="lockoutText" class="auth-alert auth-alert--warn" role="alert">{{ lockoutText }}</p>

          <AppButton
            v-if="method"
            class="auth-submit"
            variant="solid"
            size="lg"
            block
            :disabled="!canSubmitCode"
            @click="handleSubmit"
          >
            {{ submitting ? '验证中…' : '验证' }}
          </AppButton>
        </div>

        <!-- 注册：第一步 -->
        <div v-else-if="panel === 'register-form'" key="register-form" class="auth-panel">
          <p v-if="loadingConfig" class="auth-note">正在读取注册信息…</p>

          <div v-else-if="configError" class="auth-state">
            <p class="auth-alert" role="alert">{{ configError }}</p>
            <AppButton variant="outline" size="sm" @click="retryRegisterConfig">重试</AppButton>
          </div>

          <p v-else-if="closed" class="auth-note">注册暂未开放，如需提交插件请联系站长。</p>

          <template v-else>
            <NForm label-placement="top" @submit.prevent="submitRegisterForm">
              <NFormItem
                label="邮箱"
                :validation-status="registerEmailFeedbackStatus || undefined"
                :feedback="registerEmailFeedback || undefined"
              >
                <NInput
                  v-model:value="registerEmail"
                  type="text"
                  autocomplete="email"
                  placeholder="请输入邮箱地址"
                  :disabled="registerSubmitting || registerSending"
                  @blur="onRegisterEmailBlur"
                />
              </NFormItem>

              <NFormItem
                label="密码"
                :validation-status="registerPasswordHint ? 'error' : undefined"
                :feedback="registerPasswordHint || undefined"
              >
                <NInput
                  v-model:value="registerPassword"
                  type="password"
                  show-password-on="click"
                  autocomplete="new-password"
                  :placeholder="`至少 ${MIN_PASSWORD_LENGTH} 位`"
                  :disabled="registerSubmitting || registerSending"
                  @keydown.enter.prevent="submitRegisterForm"
                />
              </NFormItem>

              <NFormItem
                :label="inviteRequired ? '邀请码' : '邀请码（选填）'"
                :validation-status="inviteCheck.status || undefined"
                :feedback="inviteCheck.message || undefined"
              >
                <NInput
                  v-model:value="inviteCode"
                  type="text"
                  :maxlength="INVITE_CODE_MAX_LENGTH"
                  spellcheck="false"
                  :placeholder="inviteRequired ? '请输入邀请码' : '有邀请码可填在这里'"
                  :disabled="registerSubmitting || registerSending"
                  @blur="onInviteBlur"
                />
              </NFormItem>
            </NForm>

            <p class="auth-note">
              注册即表示同意<RouterLink class="auth-link" to="/docs/privacy">隐私政策</RouterLink>与<RouterLink
                class="auth-link"
                to="/docs/terms"
                >用户协议</RouterLink
              >。
            </p>

            <AppButton
              class="auth-submit"
              variant="solid"
              size="lg"
              block
              :disabled="!canRegisterForm"
              @click="submitRegisterForm"
            >
              {{ registerSending ? '发送激活码…' : '注册' }}
            </AppButton>
          </template>
        </div>

        <!-- 注册：第二步 -->
        <div v-else key="register-code" class="auth-panel">
          <p class="auth-step-hint">
            {{
              registerSending
                ? '正在发送激活码…'
                : registerMaskedEmail
                  ? `激活码已发送至 ${registerMaskedEmail}`
                  : '激活码将发送至注册邮箱'
            }}
          </p>

          <NForm label-placement="top" @submit.prevent="submitRegister">
            <NFormItem
              :validation-status="registerCodeCheck.status || undefined"
              :feedback="registerCodeCheck.message || undefined"
            >
              <template #label>
                <span class="auth-code-label">
                  <span>邮箱激活码</span>
                  <AppButton
                    variant="outline"
                    size="xs"
                    shape="rect"
                    :disabled="!canResendRegisterCode"
                    @click="resendRegisterCode"
                  >
                    {{
                      registerSending || registerResending
                        ? '发送中…'
                        : registerRemaining > 0
                          ? `${registerRemaining}s 后重试`
                          : '重新发送'
                    }}
                  </AppButton>
                </span>
              </template>
              <InputOtp
                ref="registerOtpRef"
                v-model:value="registerCode"
                :status="registerCodeCheck.status"
                :autofocus="false"
                :disabled="registerSubmitting || registerSending"
              />
            </NFormItem>
          </NForm>

          <AppButton
            class="auth-submit"
            variant="solid"
            size="lg"
            block
            :disabled="!canRegisterCode"
            @click="submitRegister"
          >
            {{ registerSubmitting ? '激活中…' : '完成注册' }}
          </AppButton>
        </div>
      </Transition>
    </AuthShell>

    <TurnstileFallback
      ref="turnstileRef"
      :show="turnstileVisible"
      action="login"
      description="极验服务暂时不可用，请完成下方备用验证后继续登录。"
      @update:show="turnstileVisible = $event"
      @success="onTurnstileSuccess"
      @close="closeTurnstile"
    />
    <TurnstileFallback
      ref="registerTurnstileRef"
      :show="registerTurnstileVisible"
      action="register"
      description="极验服务暂时不可用，请完成下方备用验证后继续注册。"
      @update:show="registerTurnstileVisible = $event"
      @success="onRegisterTurnstileSuccess"
      @close="closeRegisterTurnstile"
    />
  </div>
</template>

<style scoped>
.auth-tabs {
  margin-bottom: -4px;
}

/* 页签切换只换表单区，高度变化由面板自己的过渡承接 */
.auth-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* 卡片内单列字段，表单项之间的留白收到 12px */
.auth-panel :deep(.n-form-item) {
  margin-bottom: 12px;
}

.auth-panel :deep(.n-form-item:last-child) {
  margin-bottom: 0;
}

/* 主操作按小圆角矩形处理，与页签、面包屑的轻量感区分开 */
.auth-submit {
  border-radius: var(--radius-sm);
}

.auth-forgot {
  display: flex;
  justify-content: flex-end;
  margin: 2px 0 -2px;
}

/* 两步验证的方式清单：每项一行卡片，标题下带一句用途 */
.method-choices {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.method-subtitle {
  margin: 0;
  font-size: 0.8125rem;
  color: var(--muted-foreground);
}

.method-choice {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--foreground);
  text-align: left;
  cursor: pointer;
  transition: border-color 0.2s ease, background-color 0.2s ease;
}

.method-choice:hover:not(:disabled) {
  border-color: var(--border-strong);
  background: var(--muted);
}

.method-choice:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
}

.method-choice-icon {
  flex-shrink: 0;
  color: var(--muted-foreground);
}

.method-choice-main {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.method-choice-title {
  font-size: 0.875rem;
  font-weight: 500;
  line-height: 1.4;
  color: var(--foreground);
}

.method-choice-desc {
  font-size: 0.75rem;
  line-height: 1.4;
  color: var(--muted-foreground);
}

.method-recovery {
  align-self: flex-start;
  padding: 0;
  border: none;
  background: transparent;
  font: inherit;
  font-size: 0.8125rem;
  color: var(--muted-foreground);
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 2px;
  transition: color 0.2s ease;
}

.method-recovery:hover {
  color: var(--foreground);
}

.auth-crumb-action {
  padding: 0;
  border: none;
  background: transparent;
  font: inherit;
  color: var(--muted-foreground);
  cursor: pointer;
  transition: color 0.2s ease;
}

.auth-crumb-action:hover {
  color: var(--foreground);
}

.auth-crumb-current {
  color: var(--foreground);
}

.auth-crumb-soft {
  color: var(--muted-foreground);
}

.auth-crumbs :deep(a) {
  color: var(--muted-foreground);
  text-decoration: none;
  transition: color 0.2s ease;
}

.auth-crumbs :deep(a:hover) {
  color: var(--foreground);
}

.auth-swap-enter-active,
.auth-swap-leave-active {
  transition: opacity 0.18s ease, transform 0.18s ease;
}

.auth-swap-enter-from {
  opacity: 0;
  transform: translateY(6px);
}

.auth-swap-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}

html[data-motion='reduced'] .auth-swap-enter-active,
html[data-motion='reduced'] .auth-swap-leave-active {
  transition: none !important;
}

.auth-step-hint {
  margin: 0;
  font-size: 0.86rem;
  line-height: 1.5;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}

.auth-code-field {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.auth-code-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
}

.auth-code-title {
  font-size: 0.875rem;
  font-weight: 500;
  color: var(--foreground);
  transition: color 0.4s ease;
}

.auth-field-error {
  margin: 0;
  font-size: 0.78rem;
  line-height: 1.45;
  color: var(--destructive);
  transition: color 0.4s ease;
}

.auth-note {
  margin: 0;
  font-size: 0.82rem;
  line-height: 1.6;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}

.auth-link {
  color: var(--foreground);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.auth-alert {
  margin: 0;
  font-size: 0.82rem;
  line-height: 1.5;
  color: var(--destructive);
  transition: color 0.4s ease;
}

.auth-alert--warn {
  color: var(--warning);
}

.auth-state {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
}
</style>







