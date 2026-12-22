/**
 * Umami 统计桥：账号标识、异常上报与表单漏斗事件。
 *
 * 脚本在 index.html 里直接加载，可能比应用代码更晚就绪；这里统一做可用性判断，
 * 拿不到 tracker 时只退回 console，不抛错、不阻塞业务流程。
 * 账号标识是服务端 HMAC 后的值（见后端 accounts/analytics.py），前端不接触 uid 原文。
 *
 * 错误诊断是独立的可选项（隐私同意第 4 位）：关闭时既不上报，也不弹带编号的提示。
 * index.html 里的 `__umamiBeforeSend` 是同一开关的兜底，防止 tracker 自动捕获绕过这里。
 */

import { getDiscreteMessage } from './discreteMessage.js'

// 去掉容易看混的 0/O、1/I/L 等字符，用户报编号时不易抄错
const ERROR_REF_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const ERROR_REF_LENGTH = 6
// 渲染异常可能连续触发，提示只弹第一条：编号仍逐条上报，用户看到任意一条都能定位
const TOAST_INTERVAL_MS = 10000
const CONSENT_KEY = 'privacy_consent'
// 隐私同意位：[必要(固定1), 51la, 回放, 错误诊断]
const ERROR_CONSENT_INDEX = 3
// 最近错误只存本地，供反馈时一键引用；不上传、不含堆栈，7 天后自然过期
const LOCAL_ERROR_KEY = 'recent_errors_v1'
const LOCAL_ERROR_LIMIT = 5
const LOCAL_ERROR_TTL_MS = 7 * 24 * 3600 * 1000
const LOCAL_ERROR_MESSAGE_MAX = 180

let pendingIdentify = ''
const pendingEvents = []
let loadFlushWired = false
let lastToastAt = 0

function tracker() {
  return typeof window === 'undefined' ? null : window.umami
}

function consentBits() {
  if (typeof window === 'undefined' || !window.localStorage) return []
  try {
    const raw = window.localStorage.getItem(CONSENT_KEY) || ''
    return raw ? raw.split(',').map(Number) : []
  } catch {
    return []
  }
}

/** 错误诊断开关；旧的三位记录没有这一位，按关闭处理 */
export function errorDiagnosticsEnabled() {
  return consentBits()[ERROR_CONSENT_INDEX] === 1
}

function trackEvent(name, data) {
  const target = tracker()
  if (!target || typeof target.track !== 'function') return
  try {
    target.track(name, data)
  } catch {
    // 统计失败不影响业务
  }
}

function attemptPendingEvent(entry) {
  const target = tracker()
  if (!target || typeof target.track !== 'function') return false
  try {
    target.track(entry.name, entry.data)
  } catch {
    return false
  }
  try {
    entry.onDone?.(true)
  } catch {
    // 上报后的本地状态写入失败不影响事件已经发出的事实
  }
  return true
}

function flushPendingEvents() {
  const target = tracker()
  if (!target || typeof target.track !== 'function') {
    const dropped = pendingEvents.splice(0)
    dropped.forEach((entry) => {
      try {
        entry.onDone?.(false)
      } catch {
        // 上报回调失败不影响后续事件
      }
    })
    return
  }
  while (pendingEvents.length) {
    const entry = pendingEvents.shift()
    if (!attemptPendingEvent(entry)) {
      try {
        entry.onDone?.(false)
      } catch {
        // 同上
      }
    }
  }
}

function wireLoadFlush() {
  if (
    loadFlushWired
    || typeof window === 'undefined'
    || typeof document === 'undefined'
    || document.readyState === 'complete'
  ) {
    return
  }
  loadFlushWired = true
  window.addEventListener('load', () => {
    flushIdentify()
    flushPendingEvents()
  }, { once: true })
}

/**
 * 页面启动期事件：tracker 未就绪时挂到 load 后由 installAnalyticsBridge 补发。
 * onDone(true) 只在真正调用到 tracker.track 后触发；失败或 tracker 始终不可用时传 false。
 */
export function trackEventWhenReady(name, data, onDone) {
  const entry = { name, data, onDone }
  if (attemptPendingEvent(entry)) return true
  if (
    typeof window === 'undefined'
    || typeof document === 'undefined'
    || document.readyState === 'complete'
  ) {
    return false
  }
  pendingEvents.push(entry)
  wireLoadFlush()
  return true
}

/** 表单漏斗：start 只发一次，submit 每次提交尝试发，success/error 由请求结果决定 */
export function trackFormStart(form) {
  trackEvent('form-start', { form })
}

export function trackFormSubmit(form) {
  trackEvent('form-submit', { form })
}

export function trackFormSuccess(form) {
  trackEvent('form-success', { form })
}

export function trackFormError(form, code) {
  trackEvent('form-error', { form, code: String(code || 'unknown') })
}

function flushIdentify() {
  const target = tracker()
  if (!target || typeof target.identify !== 'function' || !pendingIdentify) return
  try {
    target.identify(pendingIdentify)
    pendingIdentify = ''
  } catch {
    // tracker 内部异常不影响页面，下次登录或刷新会再试
  }
}

/** 登录态确定后调用；脚本未就绪时先记下，load 事件后补发 */
export function identifyAccount(analyticsId) {
  const value = typeof analyticsId === 'string' ? analyticsId.trim() : ''
  if (!value) return
  pendingIdentify = value
  flushIdentify()
}

export function installAnalyticsBridge() {
  if (typeof window === 'undefined') return
  if (window.umami) {
    flushIdentify()
    flushPendingEvents()
    return
  }
  wireLoadFlush()
}

function readLocalErrors() {
  if (typeof window === 'undefined' || !window.localStorage) return []
  try {
    const raw = JSON.parse(window.localStorage.getItem(LOCAL_ERROR_KEY) || '[]')
    return Array.isArray(raw) ? raw.filter((row) => row && typeof row.time === 'number') : []
  } catch {
    return []
  }
}

function recordLocalError({ message, path = '', ref = '', uploaded = false }) {
  if (typeof window === 'undefined' || !window.localStorage) return
  try {
    const now = Date.now()
    const rows = readLocalErrors().filter((row) => now - row.time < LOCAL_ERROR_TTL_MS)
    rows.unshift({
      message: String(message || '').slice(0, LOCAL_ERROR_MESSAGE_MAX),
      path: String(path || '').slice(0, 200),
      ref: String(ref || ''),
      uploaded: uploaded === true,
      time: now,
    })
    window.localStorage.setItem(
      LOCAL_ERROR_KEY,
      JSON.stringify(rows.slice(0, LOCAL_ERROR_LIMIT)),
    )
  } catch {
    // 隐私模式或配额用尽时静默放弃：本地错误记录不该影响页面
  }
}

/** 反馈表单用：最近一条仍在有效期内的错误；没有则返回 null */
export function latestLocalError() {
  const now = Date.now()
  const row = readLocalErrors().find((item) => now - item.time < LOCAL_ERROR_TTL_MS)
  return row || null
}

function createErrorRef() {
  const bytes = new Uint8Array(ERROR_REF_LENGTH)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256)
    }
  }
  let ref = ''
  for (const byte of bytes) ref += ERROR_REF_ALPHABET[byte % ERROR_REF_ALPHABET.length]
  return `ERR-${ref}`
}

function messageOf(error, fallback) {
  if (error instanceof Error && error.message) return error.message
  if (typeof error === 'string' && error) return error
  return fallback
}

function capture(error, options) {
  if (!errorDiagnosticsEnabled()) return false
  const target = tracker()
  if (!target || typeof target.captureException !== 'function') {
    console.error('[umami] 错误追踪不可用', error)
    return false
  }
  try {
    target.captureException(error, options)
    return true
  } catch (thrown) {
    console.error('[umami] 上报异常失败', thrown)
    return false
  }
}

function showGenericErrorToast() {
  const now = Date.now()
  if (now - lastToastAt < TOAST_INTERVAL_MS) return
  lastToastAt = now
  getDiscreteMessage()?.error('页面出错了，请刷新后重试', { duration: 12000, closable: true })
}

/**
 * Vue 组件错误。Vue 的 errorHandler 会吞掉异常，自动捕获看不到，必须手动上报。
 * 编号写进消息末尾：Umami 的 Errors 支持按消息搜索，用户报编号时可以直接定位；
 * 分组用固定 fingerprint，编号不会把同一个错误拆成不同 issue。
 */
export function reportVueError(error, instance, info, routePath = '') {
  try {
    const uploaded = errorDiagnosticsEnabled()
    const ref = createErrorRef()
    const component = instance?.$options?.name || instance?.$options?.__name || ''
    const message = messageOf(error, '组件异常')
    // 本地留存与上传开关无关：用户关掉错误诊断后仍可在反馈里引用刚才的报错
    recordLocalError({ message, path: routePath, ref, uploaded })
    if (!uploaded) {
      showGenericErrorToast()
      return ''
    }
    const wrapped = new Error(`${message} [ref:${ref}]`)
    if (error instanceof Error && error.stack) wrapped.stack = error.stack
    capture(wrapped, {
      tags: {
        error_ref: ref,
        route: routePath,
        component,
        info: String(info || ''),
      },
      fingerprint: ['vue', component || routePath || 'unknown', String(info || '')],
    })
    const now = Date.now()
    if (now - lastToastAt >= TOAST_INTERVAL_MS) {
      lastToastAt = now
      getDiscreteMessage()?.error(
        `页面出错了，请刷新后重试。反馈时请附上编号 ${ref}`,
        { duration: 15000, closable: true },
      )
    }
    return ref
  } catch (thrown) {
    console.error('[error] 组件异常处理失败', thrown)
    return ''
  }
}

/** 路由层错误（例如发版后旧页面加载到已删除的 chunk） */
export function reportRouteError(error, routePath = '') {
  try {
    const uploaded = errorDiagnosticsEnabled()
    const ref = createErrorRef()
    const message = messageOf(error, '路由加载失败')
    recordLocalError({ message, path: routePath, ref, uploaded })
    if (!uploaded) return ''
    const wrapped = new Error(`${message} [ref:${ref}]`)
    if (error instanceof Error && error.stack) wrapped.stack = error.stack
    capture(wrapped, {
      tags: { error_ref: ref, route: routePath, component: 'router' },
      fingerprint: ['router', routePath],
    })
    return ref
  } catch (thrown) {
    console.error('[error] 路由异常处理失败', thrown)
    return ''
  }
}

/** 接口层 5xx / 网络失败：由请求层统一调用，调用方自己展示提示，这里只上报 */
export function reportRequestFailure({ path, method = '', status = 0, code = '', requestId = '' }) {
  const uploaded = errorDiagnosticsEnabled()
  const message = `${method} ${path} 失败：${code || `HTTP ${status}`}`
  recordLocalError({ message, path, uploaded })
  if (!uploaded) return
  try {
    capture(new Error(message), {
      tags: {
        endpoint: path,
        method,
        status: String(status),
        request_id: requestId,
        code,
      },
      fingerprint: ['request', path, String(status || code)],
    })
  } catch (thrown) {
    console.error('[error] 接口异常上报失败', thrown)
  }
}
