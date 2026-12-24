// 与 Nginx 的敏感路径防嵌入规则保持同步；这些路由不接受被 iframe 嵌入。
const FRAME_RESTRICTED_PREFIXES = ['/console', '/account', '/login', '/register', '/forgot']

/** 路由是否属于禁止嵌入的账号 / 登录 / 控制台页面 */
export function isFrameRestrictedPath(path) {
  // Vue Router 的路径匹配不区分大小写，这里同步按小写判断，避免 /Login 之类的变体绕过。
  const normalized = String(path || '').replace(/\/+$/, '').toLowerCase() || '/'
  return FRAME_RESTRICTED_PREFIXES.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`),
  )
}

/** 当前文档是否在 iframe（含同源嵌入）中运行；读 window.top 失败按嵌入处理 */
export function isInIframe() {
  if (typeof window === 'undefined') return false
  try {
    return window.top !== window.self
  } catch {
    return true
  }
}
