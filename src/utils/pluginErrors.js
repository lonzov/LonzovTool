/**
 * 插件市场错误的统一归类与反馈预填。
 *
 * 网络异常、超时、包不完整在前端需要不同的提示与排查方向，但后端/请求层只会给出
 * code 或原始 message；这里集中映射一次，避免每个弹窗各写一套判断。
 */

function rawMessage(error) {
  return String(error?.message || '').trim()
}

export function classifyPluginError(error, fallback = '操作失败，请稍后重试') {
  const code = String(error?.code || '')
  const raw = rawMessage(error)
  const offline = code === 'offline'
    || (code !== 'timeout' && typeof navigator !== 'undefined' && navigator.onLine === false)
  if (offline) {
    return {
      kind: 'offline',
      label: '网络不可用',
      message: '当前网络不可用，请检查网络后重试',
      detail: raw || '当前网络不可用',
    }
  }
  if (code === 'timeout' || /请求(?:插件市场)?超时/.test(raw)) {
    return {
      kind: 'timeout',
      label: '请求超时',
      message: '请求超时，请稍后重试',
      detail: raw || '请求超时',
    }
  }
  if (
    code === 'plugin_package_incomplete'
    || /市场返回的插件包不完整|市场插件清单不合法|市场插件清单与条目 id 不一致/.test(raw)
  ) {
    return {
      kind: 'incomplete',
      label: '插件包不完整',
      message: '插件包不完整或内容异常，请重试，或去反馈告诉我们',
      detail: raw || '插件包不完整',
    }
  }
  if (code === 'invalid_response') {
    return {
      kind: 'incomplete',
      label: '返回内容不完整',
      message: '返回内容不完整或异常，请重试，或去反馈告诉我们',
      detail: raw || '返回内容无法解析',
    }
  }
  if (code === 'network_error' || /无法连接(?:服务器|插件市场)/.test(raw)) {
    return {
      kind: 'network',
      label: '网络连接失败',
      message: raw || '无法连接服务器，请稍后重试',
      detail: raw || '无法连接服务器',
    }
  }
  return {
    kind: 'other',
    label: '其他错误',
    message: raw || fallback,
    detail: raw || fallback,
  }
}

function pluginLabel(plugin) {
  const name = String(plugin?.name || plugin?.id || '未知插件').trim()
  const key = String(plugin?.plugin_key || plugin?.plugin_id || plugin?.uid || '').trim()
  return key ? `${name}（${key}）` : name
}

/** 生成反馈抽屉的预填内容；失败项可传 plugins 数组（每项可带 error 字段） */
export function buildPluginErrorFeedback({ action, error, plugin = null, plugins = [], pagePath = '' }) {
  const info = classifyPluginError(error, `${action}失败，请稍后重试`)
  const lines = [`【插件系统】${action}失败`]
  if (plugin) lines.push(`插件：${pluginLabel(plugin)}`)
  if (Array.isArray(plugins) && plugins.length) {
    lines.push(`涉及插件（${plugins.length} 个）：`)
    for (const item of plugins) {
      const reason = item?.error ? `：${classifyPluginError(item.error).message}` : ''
      lines.push(`- ${pluginLabel(item)}${reason}`)
    }
  }
  lines.push(`错误类型：${info.label}`)
  lines.push(`错误信息：${info.detail || info.message}`)
  lines.push(`时间：${new Date().toLocaleString('zh-CN', { hour12: false })}`)
  const suffix = plugin?.name ? `：${plugin.name}` : ''
  return {
    kind: 'bug',
    title: `${action}失败${suffix}`.slice(0, 100),
    detail: lines.join('\n').slice(0, 2000),
    pagePath: String(pagePath || '').slice(0, 200),
  }
}
