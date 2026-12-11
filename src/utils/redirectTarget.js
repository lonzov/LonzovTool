/** 路径里出现控制字符说明不是正常路由，浏览器/终端可能按各自方式截断 */
function hasControlCharacter(value) {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

/**
 * 登录成功后的回跳参数只允许站内绝对路径。
 * 反斜杠会被部分浏览器当成斜杠，`//` 与带协议的值都会离开本站，一律回落到给定默认值。
 *
 * @param {unknown} value route.query.redirect
 * @param {string} [fallback] 非法值或缺失时的回落路径
 */
export function sanitizeRedirect(value, fallback = '/') {
  if (typeof value !== 'string') return fallback
  const target = value.trim()
  if (!target.startsWith('/') || target.startsWith('//')) return fallback
  if (target.includes('\\') || hasControlCharacter(target)) return fallback
  return target
}
