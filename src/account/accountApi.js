import { accountFetch } from './accountRequest.js'

/**
 * 账号中心接口。
 *
 * 全部落在 `/api/v1/account/*`：会话有效即可，不要求控制台提权。
 * 凭据类操作另需一次性确认凭证（`X-Verify-Token`），由调用方先用身份确认弹窗换取，
 * 本模块只负责把凭证放进请求头。
 */

const ME_URL = '/api/v1/account/me'
const NICKNAME_URL = '/api/v1/account/nickname'
const PASSWORD_URL = '/api/v1/account/password'
const SESSIONS_URL = '/api/v1/account/sessions'
const VERIFY_OPTIONS_URL = '/api/v1/account/verify/options'
const VERIFY_URL = '/api/v1/account/verify'
const TWOFA_ENABLE_URL = '/api/v1/account/2fa/email/enable'
const TWOFA_CONFIRM_URL = '/api/v1/account/2fa/email/confirm'
const TWOFA_DISABLE_URL = '/api/v1/account/2fa/email/disable'
const TOTP_SETUP_URL = '/api/v1/account/2fa/totp/setup'
const TOTP_CONFIRM_URL = '/api/v1/account/2fa/totp/verify'
const TOTP_DISABLE_URL = '/api/v1/account/2fa/totp/disable'
const PASSKEYS_URL = '/api/v1/account/2fa/passkeys'
const DELETE_URL = '/api/v1/account/delete'

/** 确认凭证是可选头：没有凭证且不在信任窗口时服务端会回 verify_required */
export function verifyHeaders(token) {
  return token ? { 'X-Verify-Token': token } : undefined
}

function jsonHeaders(token) {
  return { 'Content-Type': 'application/json', ...(token ? { 'X-Verify-Token': token } : {}) }
}

export const accountApi = {
  me: () => accountFetch(ME_URL),

  /** 昵称单独走一个接口：等级门槛、7 天冷却与内容审核都在服务端判定 */
  updateNickname: (nickname) =>
    accountFetch(NICKNAME_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname }),
    }),

  changePassword: (newPassword, token) =>
    accountFetch(PASSWORD_URL, {
      method: 'POST',
      headers: jsonHeaders(token),
      body: JSON.stringify({ new_password: newPassword }),
    }),

  sessions: () => accountFetch(SESSIONS_URL),

  revokeSession: (id, token) =>
    accountFetch(`${SESSIONS_URL}/${id}`, { method: 'DELETE', headers: verifyHeaders(token) }),

  revokeOtherSessions: (token) =>
    accountFetch(`${SESSIONS_URL}/revoke-others`, { method: 'POST', headers: verifyHeaders(token) }),

  verifyOptions: () => accountFetch(VERIFY_OPTIONS_URL),

  verify: (method, credential, token = '') =>
    accountFetch(VERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ method, credential, token }),
    }),

  sendEnableCode: () => accountFetch(TWOFA_ENABLE_URL, { method: 'POST' }),

  confirmEnable: (code) =>
    accountFetch(TWOFA_CONFIRM_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    }),

  disableTwoFactor: (token) =>
    accountFetch(TWOFA_DISABLE_URL, { method: 'POST', headers: verifyHeaders(token) }),

  totpSetup: (token) =>
    accountFetch(TOTP_SETUP_URL, { method: 'POST', headers: verifyHeaders(token) }),

  totpConfirm: (code) =>
    accountFetch(TOTP_CONFIRM_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    }),

  totpDisable: (token) =>
    accountFetch(TOTP_DISABLE_URL, { method: 'POST', headers: verifyHeaders(token) }),

  passkeys: () => accountFetch(PASSKEYS_URL),

  passkeyOptions: (token) =>
    accountFetch(`${PASSKEYS_URL}/options`, { method: 'POST', headers: verifyHeaders(token) }),

  addPasskey: (token, credential, name) =>
    accountFetch(PASSKEYS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, credential, name }),
    }),

  removePasskey: (id, token) =>
    accountFetch(`${PASSKEYS_URL}/${id}`, { method: 'DELETE', headers: verifyHeaders(token) }),

  deleteAccount: (reason, token) =>
    accountFetch(DELETE_URL, {
      method: 'POST',
      headers: jsonHeaders(token),
      body: JSON.stringify({ reason: reason || '' }),
    }),
}
