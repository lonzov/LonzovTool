import { computed, ref } from 'vue'
import { useAccountAuth } from '../account/accountAuth.js'
import { identifyAccount } from '../utils/analytics.js'
import { ConsoleApiError, consoleFetch, setUnauthorizedHandler } from './consoleRequest.js'

/**
 * 控制台会话状态。
 *
 * 身份凭证与公开站是同一枚 HttpOnly 会话 Cookie（`lt_user`），控制台额外的门槛是
 * 会话行上的提权窗口（`elevated_until`，12 小时）：`GET /api/v1/console/me` 能通过，
 * 就说明会话有效且已提权。前端不保存任何令牌，这里只留展示用的账号快照与权限清单。
 *
 * 权限清单只存内存、不进 localStorage：授权被回收后本地缓存会继续渲染出点下去就 403 的按钮。
 * 请求与错误映射在 consoleRequest.js，这里只管状态。
 */

const ME_URL = '/api/v1/console/me'
const ELEVATE_URL = '/api/v1/console/elevate'
const LOCK_URL = '/api/v1/console/lock'
const VERIFY_OPTIONS_URL = '/api/v1/account/verify/options'

function normalizeAccount(info) {
  if (!info || typeof info !== 'object') return null
  const email = typeof info.email === 'string' ? info.email : ''
  const name = typeof info.name === 'string' ? info.name : ''
  if (!name && !email) return null
  return {
    uid: Number(info.uid) || 0,
    name,
    email,
    roles: Array.isArray(info.roles) ? info.roles.filter((role) => typeof role === 'string') : [],
    tier: Number(info.tier) || 0,
    tierName: typeof info.tier_name === 'string' ? info.tier_name : '',
    canEnterConsole: info.can_enter_console === true,
    totpEnabled: info.totp_enabled === true,
    totpRecoveryGeneratedAt: Number(info.totp_recovery_generated_at) || 0,
    passkeyCount: Number(info.passkey_count) || 0,
  }
}

const account = ref(null)
const permissions = ref([])
const mustChangePassword = ref(false)
const elevatedUntil = ref(0)
/** 权限清单要到 `/me` 回来才可信，导航与页面闸门都以它为前提 */
const permissionsReady = ref(false)
const isAuthenticated = computed(() => !!account.value)

// 会话在别处失效（401）时同步清掉本地痕迹，外壳随即把人挡回登录页
setUnauthorizedHandler(resetSession)

function resetSession() {
  account.value = null
  permissions.value = []
  mustChangePassword.value = false
  elevatedUntil.value = 0
  permissionsReady.value = false
}

function rememberSession(payload) {
  account.value = normalizeAccount(payload?.account)
  permissions.value = Array.isArray(payload?.permissions) ? payload.permissions : []
  mustChangePassword.value = !!payload?.account?.must_change_password
  elevatedUntil.value = Number(payload?.elevated_until) || 0
  permissionsReady.value = true
  identifyAccount(payload?.analytics_id)
}

/** 进入控制台时向服务端确认会话与提权窗口，刷新权限与临时密码标记 */
async function verify() {
  const payload = await consoleFetch(ME_URL)
  rememberSession(payload)
  return payload
}

/** 提权页读取可用验证方式；确认接口在账号命名空间下，未提权也能调 */
async function verificationOptions() {
  return consoleFetch(VERIFY_OPTIONS_URL)
}

/**
 * 用一次性确认凭证换提权窗口。刚登录 5 分钟内的会话服务端会直接放行，
 * 此时不必先取凭证 —— 先不带 token 调一次，缺凭证时再走验证。
 */
async function elevate(token = '') {
  const headers = token ? { 'X-Verify-Token': token } : undefined
  const payload = await consoleFetch(ELEVATE_URL, { method: 'POST', headers })
  elevatedUntil.value = Number(payload?.elevated_until) || 0
  return payload
}

/** 锁定控制台：只清当前会话的提权窗口，不影响公开站登录态 */
async function lock() {
  try {
    await consoleFetch(LOCK_URL, { method: 'POST' })
  } finally {
    elevatedUntil.value = 0
  }
}

async function logout() {
  try {
    // 退出登录是账号级动作：会话被服务端删除后公开站也会退出
    await useAccountAuth().logout()
  } finally {
    resetSession()
  }
}

/** 提权页读回执之后刷新一次权限与提权状态 */
async function refreshAfterElevation() {
  try {
    await verify()
  } catch {
    // 提权已成事实，/me 失败只影响展示；外壳会走自己的重试
  }
}

export function useConsoleAuth() {
  return {
    account,
    permissions,
    mustChangePassword,
    elevatedUntil,
    permissionsReady,
    isAuthenticated,
    verify,
    verificationOptions,
    elevate,
    lock,
    logout,
    refreshAfterElevation,
  }
}

export { ConsoleApiError }
