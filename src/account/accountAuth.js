import { computed, ref } from 'vue'
import { hasCookie } from '../utils/apiClient.js'
import { identifyAccount } from '../utils/analytics.js'
import { AccountApiError, accountFetch, setAccountUnauthorizedHandler } from './accountRequest.js'
import { seedUnread } from './useNotifications.js'

/**
 * 公开站账号会话状态。
 *
 * 凭证是服务端下发的 HttpOnly Cookie（`lt_user`），JS 读不到也不需要保存。
 * 「有没有登录痕迹」靠服务端另发的非 HttpOnly 提示 Cookie `lt_user_hint` 判断：
 * 没有它就只能让每个匿名访客冷启动时打一次注定 401 的 /me，等于把「后端是增强不是依赖」
 * 这条约束还回去。本地只留显示名，且只是首屏占位的体验层数据。
 *
 * 所有字段仍以服务端 `/api/v1/account/me` 为准；`401` 只清本地痕迹，不跳转。
 */

const HINT_COOKIE = 'lt_user_hint'
const ACCOUNT_KEY = 'account_profile'

const LOGIN_URL = '/api/v1/auth/login'
const LOGIN_2FA_URL = '/api/v1/auth/login/2fa'
const LOGIN_2FA_RESEND_URL = '/api/v1/auth/login/2fa/resend'
const LOGIN_2FA_PASSKEY_OPTIONS_URL = '/api/v1/auth/login/2fa/passkey/options'
const LOGIN_2FA_PASSKEY_URL = '/api/v1/auth/login/2fa/passkey'
const LOGIN_VERIFY_EMAIL_URL = '/api/v1/auth/login/verify-email'
const LOGIN_VERIFY_EMAIL_RESEND_URL = '/api/v1/auth/login/verify-email/resend'
const REGISTER_URL = '/api/v1/auth/register'
const REGISTER_VERIFY_URL = '/api/v1/auth/register/verify'
const REGISTER_VERIFY_RESEND_URL = '/api/v1/auth/register/verify/resend'
const REGISTER_CHECK_EMAIL_URL = '/api/v1/auth/register/check-email'
const FORGOT_URL = '/api/v1/auth/password/forgot'
const FORGOT_VERIFY_URL = '/api/v1/auth/password/forgot/verify'
const FORGOT_PASSKEY_OPTIONS_URL = '/api/v1/auth/password/forgot/passkey/options'
const RESET_URL = '/api/v1/auth/password/reset'
const LOGOUT_URL = '/api/v1/auth/logout'
const ME_URL = '/api/v1/account/me'

/**
 * 未激活邮箱的挑战响应归一化。
 *
 * 注册（建号并发激活码）与登录（账号已存在但邮箱未验证）都会返回这组字段，
 * 形状一致：`need_email_verification` + 一次性 challenge。这里只做字段归一，
 * 是否真的需要激活由调用方按 `needEmailVerification` 判断。
 */
function normalizeEmailVerification(payload) {
  return {
    needEmailVerification: true,
    challenge: typeof payload?.challenge === 'string' ? payload.challenge : '',
    expiresAt: Number(payload?.expires_at) || 0,
    maskedEmail: typeof payload?.masked_email === 'string' ? payload.masked_email : '',
    emailResendAfter: Number(payload?.email_resend_after) || 0,
  }
}

function normalizeAccount(info) {
  if (!info || typeof info !== 'object') return null
  const email = typeof info.email === 'string' ? info.email : ''
  const uid = Number(info.uid) || 0
  if (!email && !uid) return null
  return {
    uid,
    email,
    name: typeof info.name === 'string' ? info.name : '',
    tier: Number(info.tier) || 0,
    tierName: typeof info.tier_name === 'string' ? info.tier_name : '',
    tierNextAt: Number(info.tier_next_at) || 0,
    mustChangePassword: info.must_change_password === true,
    email2faEnabled: info.email_2fa_enabled === true,
    totpEnabled: info.totp_enabled === true,
    totpRecoveryGeneratedAt: Number(info.totp_recovery_generated_at) || 0,
    passkeyCount: Number(info.passkey_count) || 0,
    nicknameNextAt: Number(info.nickname_next_at) || 0,
    canEnterConsole: info.can_enter_console === true,
    roles: Array.isArray(info.roles) ? info.roles.filter((role) => typeof role === 'string') : [],
  }
}

function readStoredProfile() {
  try {
    if (typeof localStorage === 'undefined') return null
    const raw = localStorage.getItem(ACCOUNT_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    return {
      uid: Number(parsed.uid) || 0,
      email: typeof parsed.email === 'string' ? parsed.email : '',
      name: typeof parsed.name === 'string' ? parsed.name : '',
    }
  } catch {
    return null
  }
}

function storeProfile(account) {
  try {
    if (typeof localStorage === 'undefined') return
    if (account) {
      localStorage.setItem(
        ACCOUNT_KEY,
        JSON.stringify({ uid: account.uid, email: account.email, name: account.name }),
      )
    } else {
      localStorage.removeItem(ACCOUNT_KEY)
    }
  } catch {
    // storage unavailable
  }
}

/**
 * 是否存在登录痕迹。优先看服务端另发的提示 Cookie（非 HttpOnly，不是凭证）；
 * 它缺失时再退回本地登录痕迹 —— 后者是登录成功时写下的展示快照，401/退出时清掉，
 * 因此不会把「已失效的旧会话」当成已登录。这样即使提示 Cookie 尚未下发，
 * 刚登录完的用户也不会被自己站点误判成未登录。
 */
export function hasSessionHint() {
  if (hasCookie(HINT_COOKIE)) return true
  return !!readStoredProfile()
}

const account = ref(readStoredProfile())
const elevatedUntil = ref(0)
/** 本地已知的提权窗口到期时间，仅用于体验层判断；真正放行与否始终由服务端决定 */
const loaded = ref(false)
let loadPromise = null

const isAuthenticated = computed(() => !!account.value)

setAccountUnauthorizedHandler(() => {
  // 会话在别处失效：只清本地痕迹，等下次进入要求身份的页面再由页面自己决定去登录页
  writeAccount(null)
  loaded.value = false
})

function writeAccount(next) {
  account.value = next
  storeProfile(next)
}

function rememberSession(payload) {
  const info = normalizeAccount(payload?.account)
  writeAccount(info)
  elevatedUntil.value = Number(payload?.elevated_until) || 0
  // 登录成功后把服务端下发的匿名标识交给 Umami，多次访问归到同一访客；
  // 值本身由服务端 HMAC 得出，前端只负责转发，不碰 uid 或邮箱
  identifyAccount(payload?.analytics_id)
  // 站内信未读数随会话一起下发：首帧角标直接用，页面加载后不必再补一次计数请求
  seedUnread(payload?.notifications_unread)
  loaded.value = true
  return info
}

/**
 * 读取当前会话账号。命中提示 Cookie 才发请求；没有痕迹时直接返回 null，不发请求。
 * 并发调用共享同一次请求，侧边栏与页面同时挂载时不会打两遍。
 */
export async function ensureLoaded() {
  if (loaded.value) return account.value
  if (!hasSessionHint()) {
    writeAccount(null)
    loaded.value = true
    return null
  }
  if (loadPromise) return loadPromise
  loadPromise = (async () => {
    try {
      const payload = await accountFetch(ME_URL)
      return rememberSession(payload)
    } catch (e) {
      // 网络故障不等于未登录：保留本地展示状态，下一次再试
      if (e instanceof AccountApiError && e.code === 'unauthorized') writeAccount(null)
      return account.value
    } finally {
      loaded.value = true
      loadPromise = null
    }
  })()
  return loadPromise
}

/** 强制向服务端刷新账号状态（改资料、改密码、开关两步验证之后调用） */
async function refresh() {
  loaded.value = false
  return ensureLoaded()
}

/**
 * 登录有两种正常结局：直接下发会话，或账号开了两步验证时只返回一次性 challenge。
 * 后者绝不能当成功处理——那时没有任何会话，本地记住账号会让侧边栏显示已登录。
 * challenge 由调用方留在组件内存里（等同于「账密已通过」的凭证，不落盘）。
 */
async function login(email, password, captcha = null, fallback = null) {
  const address = (email || '').trim()
  if (!address || !password) {
    throw new AccountApiError('missing_credentials', '请填写邮箱与密码')
  }

  const body = { email: address, password }
  if (fallback?.turnstileToken) {
    body.turnstile_token = fallback.turnstileToken
    body.fallback_token = fallback.fallbackToken || ''
  } else if (captcha) {
    body.lot_number = captcha.lot_number
    body.captcha_output = captcha.captcha_output
    body.pass_token = captcha.pass_token
    body.gen_time = captcha.gen_time
  }

  const payload = await accountFetch(LOGIN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

  // 未激活邮箱的账号拿不到会话，只能先完成邮箱激活再回到登录
  if (payload?.need_email_verification) return normalizeEmailVerification(payload)

  if (payload?.need_2fa) {
    return {
      need2fa: true,
      challenge: typeof payload.challenge === 'string' ? payload.challenge : '',
      maskedEmail: typeof payload.masked_email === 'string' ? payload.masked_email : '',
      methods: Array.isArray(payload.methods) ? payload.methods.filter((m) => typeof m === 'string') : [],
      emailResendAfter: Number(payload.email_resend_after) || 0,
    }
  }

  rememberSession(payload)
  return { need2fa: false, payload }
}

/** 登录中断在「邮箱未激活」时，用激活码换回原登录流程的下一步 */
async function verifyLoginEmail(challenge, code) {
  if (!challenge) throw new AccountApiError('challenge_invalid', '验证已失效，请重新登录')
  if (!code) throw new AccountApiError('missing_code', '请填写验证码')
  const payload = await accountFetch(LOGIN_VERIFY_EMAIL_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challenge, code }),
  })
  // 激活后按原登录逻辑继续：可能直接给会话，也可能接着走两步验证
  if (payload?.need_2fa) {
    return {
      need2fa: true,
      challenge: typeof payload.challenge === 'string' ? payload.challenge : '',
      maskedEmail: typeof payload.masked_email === 'string' ? payload.masked_email : '',
      methods: Array.isArray(payload.methods) ? payload.methods.filter((m) => typeof m === 'string') : [],
      emailResendAfter: Number(payload.email_resend_after) || 0,
    }
  }
  rememberSession(payload)
  return { need2fa: false, payload }
}

async function resendLoginVerifyEmail(challenge) {
  if (!challenge) throw new AccountApiError('challenge_invalid', '验证已失效，请重新登录')
  return accountFetch(LOGIN_VERIFY_EMAIL_RESEND_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challenge }),
  })
}

async function submitTwoFactor(challenge, code, remember = false, method = 'email') {
  if (!challenge) throw new AccountApiError('challenge_invalid', '验证已失效，请重新登录')
  if (!code) throw new AccountApiError('missing_code', '请填写验证码')
  const payload = await accountFetch(LOGIN_2FA_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challenge, code, method, remember: remember === true }),
  })
  rememberSession(payload)
  return payload
}

async function resendTwoFactorCode(challenge) {
  if (!challenge) throw new AccountApiError('challenge_invalid', '验证已失效，请重新登录')
  return accountFetch(LOGIN_2FA_RESEND_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challenge }),
  })
}

async function passkeyLoginOptions(challenge) {
  if (!challenge) throw new AccountApiError('challenge_invalid', '验证已失效，请重新登录')
  return accountFetch(LOGIN_2FA_PASSKEY_OPTIONS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challenge }),
  })
}

async function submitPasskey(challenge, token, credential, remember = false) {
  const payload = await accountFetch(LOGIN_2FA_PASSKEY_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challenge, token, credential, remember: remember === true }),
  })
  rememberSession(payload)
  return payload
}

/**
 * 注册：一次请求完成建号并发激活码，返回邮箱激活挑战（无会话）。
 * 邮箱验证通过前账号不可用，因此这里不做任何本地登录态处理。
 */
async function register(email, password, inviteCode, captcha = null, fallback = null) {
  const body = { email: (email || '').trim(), password }
  if (inviteCode) body.invite_code = inviteCode
  if (fallback?.turnstileToken) {
    body.turnstile_token = fallback.turnstileToken
    body.fallback_token = fallback.fallbackToken || ''
  } else if (captcha) {
    body.lot_number = captcha.lot_number
    body.captcha_output = captcha.captcha_output
    body.pass_token = captcha.pass_token
    body.gen_time = captcha.gen_time
  }
  const payload = await accountFetch(REGISTER_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  // 契约保证注册返回激活挑战；直接返回会话时同样按登录成功处理，不在这里写两套分支
  if (payload?.account) {
    rememberSession(payload)
    return { needEmailVerification: false, payload }
  }
  return normalizeEmailVerification(payload)
}

/** 注册邮箱激活：验证码通过后可能直接建立会话，也可能继续两步验证 */
async function verifyRegisterEmail(challenge, code) {
  if (!challenge) throw new AccountApiError('challenge_invalid', '验证已失效，请重新注册')
  if (!code) throw new AccountApiError('missing_code', '请填写验证码')
  const payload = await accountFetch(REGISTER_VERIFY_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challenge, code }),
  })
  if (payload?.need_2fa) {
    return {
      need2fa: true,
      challenge: typeof payload.challenge === 'string' ? payload.challenge : '',
      maskedEmail: typeof payload.masked_email === 'string' ? payload.masked_email : '',
      methods: Array.isArray(payload.methods) ? payload.methods.filter((m) => typeof m === 'string') : [],
      emailResendAfter: Number(payload.email_resend_after) || 0,
    }
  }
  rememberSession(payload)
  return { need2fa: false, payload }
}

async function resendRegisterEmailCode(challenge) {
  if (!challenge) throw new AccountApiError('challenge_invalid', '验证已失效，请重新注册')
  return accountFetch(REGISTER_VERIFY_RESEND_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challenge }),
  })
}

/**
 * 注册邮箱预检：供失焦时提前暴露「已注册 / 未激活 / 域名或邀请码不可用」。
 * 只返回 `{ available: true }` 或抛错，前端不据此替代正式提交时的服务端判定。
 */
async function checkRegisterEmail(email, inviteCode) {
  const body = { email: (email || '').trim() }
  if (inviteCode) body.invite_code = inviteCode
  return accountFetch(REGISTER_CHECK_EMAIL_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function forgotPassword(email, captcha = null, fallback = null) {
  const body = { email: (email || '').trim() }
  if (fallback?.turnstileToken) {
    body.turnstile_token = fallback.turnstileToken
    body.fallback_token = fallback.fallbackToken || ''
  } else if (captcha) {
    body.lot_number = captcha.lot_number
    body.captcha_output = captcha.captcha_output
    body.pass_token = captcha.pass_token
    body.gen_time = captcha.gen_time
  }
  return accountFetch(FORGOT_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function resetPassword(email, code, newPassword) {
  return accountFetch(RESET_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: (email || '').trim(), code, new_password: newPassword }),
  })
}

/** 通行密钥找回：用发码响应里的一次性 challenge 换 WebAuthn 请求选项 */
async function forgotPasskeyOptions(email, challenge) {
  if (!challenge) throw new AccountApiError('challenge_invalid', '验证已失效，请重新获取验证码')
  return accountFetch(FORGOT_PASSKEY_OPTIONS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: (email || '').trim(), challenge }),
  })
}

/**
 * 找回密码的第二步验证：动态口令与通行密钥共用同一端点。
 * 动态口令交一次性动态码，通行密钥交 options 下发的 token 与 WebAuthn 断言；
 * 邮箱验证码仍走 resetPassword，不经过这里。
 */
async function forgotVerify({
  email,
  challenge,
  method,
  newPassword,
  code = '',
  token = '',
  credential = null,
}) {
  if (!challenge) throw new AccountApiError('challenge_invalid', '验证已失效，请重新获取验证码')
  const body = {
    email: (email || '').trim(),
    challenge,
    method,
    new_password: newPassword,
  }
  if (method === 'passkey') {
    body.token = token
    body.credential = credential
  } else {
    body.code = code
  }
  return accountFetch(FORGOT_VERIFY_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function logout() {
  try {
    await accountFetch(LOGOUT_URL, { method: 'POST' })
  } finally {
    // 解绑是本地最终动作：服务端请求失败也不该把用户留在登录态里
    writeAccount(null)
    elevatedUntil.value = 0
    loaded.value = true
  }
}

/** 公开只读：注册开关、邀请码要求与邮箱域名白名单由服务端下发，前端不另存一份 */
async function registrationConfig() {
  return accountFetch('/api/v1/auth/registration-config')
}

/** 公开只读：账号等级与配额，供账号中心与插件提交页展示 */
async function tiers() {
  return accountFetch('/api/v1/tiers')
}

export function useAccountAuth() {
  return {
    account,
    elevatedUntil,
    loaded,
    isAuthenticated,
    ensureLoaded,
    refresh,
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
    forgotPassword,
    resetPassword,
    forgotPasskeyOptions,
    forgotVerify,
    logout,
    registrationConfig,
    tiers,
  }
}

export { AccountApiError, accountFetch }
