import { markClientOutdated } from '../composables/useClientOutdated.js'
import { ApiError, createApiClient } from '../utils/apiClient.js'

/**
 * 公开站账号请求层。
 *
 * 与控制台共用同一枚 HttpOnly 会话 Cookie，但错误处理器必须分开：控制台那边 401 要
 * 把人送回登录页，公开站这边 401 只清本地痕迹、不跳转（见 docs/api-integration.md 第八节）。
 * 两边各持一个 createApiClient 实例，互不覆盖。
 */

export const AccountApiError = ApiError

let unauthorizedHandler = null

/** 访客会话失效时的回调：只清本地展示状态，不做路由跳转 */
export function setAccountUnauthorizedHandler(handler) {
  unauthorizedHandler = typeof handler === 'function' ? handler : null
}

/** 账号接口之外、由调用方自行处理身份确认，故这里不注册确认回调 */
export const accountFetch = createApiClient({
  onUnauthorized: () => unauthorizedHandler?.(),
  onRetired: () => markClientOutdated('account_request'),
})
