import { markClientOutdated } from '../composables/useClientOutdated.js'
import { ApiError, createApiClient } from '../utils/apiClient.js'

/**
 * 控制台请求层：不依赖组件上下文，可脱离 Vue 组件单独验证错误映射。
 *
 * 同源自动带 Cookie，写操作回填 double-submit CSRF 头。
 * 处理器是模块级状态，只服务控制台；公开站的访客会话另在 account/accountRequest.js
 * 建一份独立客户端，两边互不覆盖。
 */

export const ConsoleApiError = ApiError

/** 会话失效时的回调，由持有会话状态的一侧注册（见 consoleAuth） */
let unauthorizedHandler = null

export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = handler
}

/**
 * 服务端要求/判定身份确认失效时的回调，由 useSensitiveTrust 注册：
 * 恢复动作是清掉本地信任并重新打开身份确认弹窗，而不是只弹一条普通错误。
 */
let verificationHandler = null

export function setVerificationRequiredHandler(handler) {
  verificationHandler = typeof handler === 'function' ? handler : null
}

/**
 * 有会话但提权窗口已过期时的回调，由控制台壳层注册：
 * 恢复动作是去提权页重新确认身份，而不是回登录页重输一次密码。
 */
let elevationHandler = null

export function setElevationRequiredHandler(handler) {
  elevationHandler = typeof handler === 'function' ? handler : null
}

const VERIFY_CODES = ['verify_required', 'verify_invalid']

export const consoleFetch = createApiClient({
  verifyCodes: VERIFY_CODES,
  // 确认身份自身的请求不参与恢复：失败要留在弹窗里展示，不能反过来再开一次弹窗。
  // 提权接口的 verify_required 是「还没确认身份」的正常第一步，由提权页自己处理，
  // 若也触发了恢复回调，会在进入控制台后留下一只没人用的确认弹窗。
  verifyPathPrefix: ['/api/v1/console/verify', '/api/v1/console/elevate'],
  onUnauthorized: () => unauthorizedHandler?.(),
  onVerificationRequired: (code) => verificationHandler?.(code),
  onElevationRequired: () => elevationHandler?.(),
  onRetired: () => markClientOutdated('console_request'),
})
