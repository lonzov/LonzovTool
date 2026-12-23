/**
 * 同源接口请求客户端。
 *
 * 公开站与控制器会同时存在两套身份上下文（访客会话 / 控制台提权），
 * 服务端错误含义不同，恢复动作也不同：401 要清当前上下文的本地痕迹，
 * 403 elevation_required 要去提权页而不是登录页。因此处理器不能共用模块级单槽，
 * 每个上下文用 createApiClient 各建一份，不要依赖注册顺序。
 *
 * 只做四件事：拼 CSRF 头、超时、把响应统一成「错误信封 → 状态码 → 网络/超时」三档，
 * 并在识别出特定 code 时回调。业务分支一律由调用方按 error.code 决定。
 */

import { reportRequestFailure } from './analytics.js'

/** 请求超时。CF 免费版对大陆不稳，网络卡住时不该让按钮一直转 */
const REQUEST_TIMEOUT_MS = 15000

/** 拿不到错误信封时按状态码兜底；调用方只认 code，不看状态码 */
const STATUS_CODES = {
  400: 'bad_request',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  410: 'endpoint_retired',
  422: 'invalid_request',
  429: 'rate_limited',
}

/**
 * 带 code 的接口错误：调用方按 code 分支，message 只用于展示。
 * meta 是该错误特有的机器可读数据（如登录还剩几次机会），文案由调用方组织。
 * retryAfterSeconds 仅在服务端给出 Retry-After 时有值（目前用于限流）。
 * requestId 是 500 时服务端下发的请求编号，用户报障时可直接提供。
 */
export class ApiError extends Error {
  constructor(code, message, status = 0, retryAfterSeconds = 0, meta = null, requestId = '') {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
    this.retryAfterSeconds = retryAfterSeconds
    this.meta = meta
    this.requestId = requestId
  }
}

function readCookie(name) {
  if (typeof document === 'undefined' || !document.cookie) return ''
  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`))
  if (!match) return ''
  try {
    return decodeURIComponent(match[1])
  } catch {
    // 同域其它应用可能写入畸形值；返回空串，交给服务端按 csrf_failed 给出可读错误
    return ''
  }
}

function parseRetryAfter(response) {
  const raw = Number(response.headers.get('Retry-After'))
  return Number.isFinite(raw) && raw > 0 ? Math.ceil(raw) : 0
}

/**
 * 需要统一文案的 code。
 *
 * 这些错误的可读文案属于产品口径，不该由每个调用点各写一份；写在这里之后，
 * 调用方照常展示 `error.message` 就是统一文案，需要倒计时的再读 `retryAfterSeconds`。
 */
function friendlyMessage(code, fallback, retryAfterSeconds) {
  if (code === 'verify_rate_limited') {
    return retryAfterSeconds > 0
      ? `验证失败次数过多，请 ${retryAfterSeconds} 秒后重试`
      : '验证失败次数过多，请稍后重试'
  }
  return fallback
}

/** 限流等待秒数：优先 Retry-After 头，其次错误信封里的 meta.retry_after（协议级信息在头，业务值在 meta） */
function resolveRetrySeconds(response, meta) {
  const fromHeader = parseRetryAfter(response)
  if (fromHeader > 0) return fromHeader
  const fromMeta = Number(meta?.retry_after)
  return Number.isFinite(fromMeta) && fromMeta > 0 ? Math.ceil(fromMeta) : 0
}

/**
 * @param {object} [options]
 * @param {(code: string) => void} [options.onUnauthorized] 会话失效（401 unauthorized）
 * @param {(code: string) => void} [options.onVerificationRequired] 身份确认凭证失效
 * @param {() => void} [options.onElevationRequired] 有会话但控制台提权过期
 * @param {(path: string) => void} [options.onRetired] 接口代次淘汰（410）
 * @param {string[]} [options.verifyCodes] 触发 onVerificationRequired 的 code
 * @param {string|string[]} [options.verifyPathPrefix] 该前缀下的请求不触发确认回调（在提供确认接口自身时避免递归）；可传多个前缀
 * @param {string} [options.timeoutMs] 默认超时
 * @returns {(path: string, options?: object) => Promise<any>}
 */
export function createApiClient(options = {}) {
  const {
    onUnauthorized = null,
    onVerificationRequired = null,
    onElevationRequired = null,
    onRetired = null,
    verifyCodes = [],
    verifyPathPrefix = '',
    timeoutMs = REQUEST_TIMEOUT_MS,
  } = options
  const verifyCodeSet = new Set(verifyCodes)
  const verifyPrefixes = (
    Array.isArray(verifyPathPrefix) ? verifyPathPrefix : [verifyPathPrefix]
  ).filter(Boolean)

  return async function request(path, fetchOptionsIn = {}) {
    // 上传大图比普通读写慢，允许调用方单独放宽超时；其余请求保持默认值
    const { timeoutMs: callTimeout, ...fetchOptions } = fetchOptionsIn
    const method = (fetchOptions.method || 'GET').toUpperCase()
    const headers = { Accept: 'application/json', ...fetchOptions.headers }
    if (method !== 'GET' && method !== 'HEAD') {
      headers['X-CSRFToken'] = readCookie('csrftoken')
    }

    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, callTimeout ?? timeoutMs)

    let response
    try {
      response = await fetch(path, { ...fetchOptions, method, headers, signal: controller.signal })
    } catch {
      // 超时主动 abort 与网络不可达落到同一个 catch，但提示与排查方向不同
      if (timedOut) {
        reportRequestFailure({ path, method, code: 'timeout' })
        throw new ApiError('timeout', '请求超时，请稍后重试')
      }
      // 主动 abort 与服务端不可达都落到这里，对用户是同一件事：这次请求没发出去
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false
      const code = offline ? 'offline' : 'network_error'
      // 离线是用户网络问题，不上报；超时/不可达可能是服务端或链路问题，留一条记录
      if (!offline) reportRequestFailure({ path, method, code })
      throw new ApiError(
        code,
        offline ? '当前网络不可用，请检查网络后重试' : '无法连接服务器，请稍后重试',
      )
    } finally {
      clearTimeout(timer)
    }

    const payload = await response.json().catch(() => null)
    if (!response.ok) {
      const code = payload?.error?.code || STATUS_CODES[response.status] || 'server_error'
      const meta = payload?.error?.meta || null
      const retryAfterSeconds = resolveRetrySeconds(response, meta)
      const requestId =
        payload?.error?.request_id || response.headers.get('X-Request-Id') || ''
      let message = friendlyMessage(
        code,
        payload?.error?.message || '服务暂时不可用，请稍后重试',
        retryAfterSeconds,
      )
      // 500 的编号要在用户眼前，报障时直接抄给维护者，后端据此捞日志
      if (response.status >= 500 && requestId) {
        message += `（请求编号 ${requestId}）`
      }
      if (response.status >= 500) {
        reportRequestFailure({ path, method, status: response.status, code, requestId })
      }
      if (code === 'endpoint_retired') onRetired?.(path)
      if (code === 'unauthorized') onUnauthorized?.(code)
      if (code === 'elevation_required') onElevationRequired?.()
      if (
        verifyCodeSet.has(code) &&
        !verifyPrefixes.some((prefix) => path.startsWith(prefix))
      ) {
        onVerificationRequired?.(code)
      }
      throw new ApiError(code, message, response.status, retryAfterSeconds, meta, requestId)
    }
    // 2xx 却不是 JSON：边缘质询页、网关页面都可能这样返回，绝不能把 null 交给调用方
    if (payload === null) {
      reportRequestFailure({ path, method, status: response.status, code: 'invalid_response' })
      throw new ApiError('invalid_response', '服务返回了无法解析的内容，请稍后重试', response.status)
    }
    return payload
  }
}

/** 读取非 HttpOnly 的提示 Cookie，用于在不发请求的前提下判断本地是否有登录痕迹 */
export function hasCookie(name) {
  if (typeof document === 'undefined') return false
  return document.cookie
    .split(';')
    .some((item) => item.trim().startsWith(`${name}=`))
}
