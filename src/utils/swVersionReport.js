/**
 * SW 客户端版本上报。
 *
 * 只用于观察近期客户端版本分布：首次、跨天活跃与版本变化各报一次，同一天同指纹去重。
 * 事件名里的 SW 版本是主维度；页面构建 release 放在事件数据里，用于区分「旧页面 + 新 SW」
 * 这类过渡态，也方便和 Umami 错误追踪的 release 对齐。
 */

import { trackEventWhenReady } from './analytics.js'

const REPORT_KEY = 'sw_version_report_v1'
const EVENT_PREFIX = 'SW+'
const VERSION_TIMEOUT_MS = 3000
// 站点按北京时间切日，和统计口径、日志日期一致
const SITE_DAY_OFFSET_MS = 8 * 60 * 60 * 1000

let initialized = false
let reportSeq = 0
let memoryReport = null
const queuedKeys = new Set()

function siteDayKey(now = Date.now()) {
  return new Date(now + SITE_DAY_OFFSET_MS).toISOString().slice(0, 10)
}

function readPageRelease() {
  if (typeof document === 'undefined') return ''
  const raw = document.querySelector('script[data-release]')?.getAttribute('data-release') || ''
  const release = raw.trim()
  return release && !release.startsWith('__') ? release.slice(0, 80) : ''
}

function readLastReport() {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(REPORT_KEY) || 'null')
    if (
      parsed
      && typeof parsed === 'object'
      && typeof parsed.day === 'string'
      && typeof parsed.sw === 'string'
      && typeof parsed.page === 'string'
    ) {
      return { day: parsed.day, sw: parsed.sw, page: parsed.page }
    }
  } catch {
    // 存储不可用或内容损坏时按未上报处理
  }
  return memoryReport
}

function saveReport(record) {
  memoryReport = record
  try {
    window.localStorage.setItem(REPORT_KEY, JSON.stringify(record))
  } catch {
    // 仅影响下一次去重，不影响本次上报
  }
}

function normalizeVersion(value) {
  if (typeof value !== 'string') return ''
  const version = value.trim()
  return /^[0-9A-Za-z._-]{1,40}$/.test(version) ? version : ''
}

function requestControllerVersion(controller, timeoutMs = VERSION_TIMEOUT_MS) {
  return new Promise((resolve) => {
    if (typeof MessageChannel === 'undefined') {
      resolve('')
      return
    }
    const channel = new MessageChannel()
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        channel.port1.close()
      } catch {
        // 端口已不可用时忽略
      }
      resolve(normalizeVersion(value))
    }
    const timer = setTimeout(() => finish(''), timeoutMs)
    channel.port1.onmessage = (event) => {
      if (event?.data?.type !== 'VERSION_RESPONSE') return
      finish(event.data.version)
    }
    try {
      controller.postMessage({ type: 'GET_VERSION' }, [channel.port2])
    } catch {
      finish('')
    }
  })
}

function pickTrigger(previous, day, sw, page) {
  if (!previous) return 'first'
  if (previous.day === day && previous.sw === sw && previous.page === page) return ''
  return previous.sw !== sw || previous.page !== page ? 'change' : 'daily'
}

async function reportCurrentVersion(seq) {
  if (typeof navigator === 'undefined' || !navigator.serviceWorker) return
  const controller = navigator.serviceWorker.controller
  if (!controller) return
  const sw = await requestControllerVersion(controller)
  if (!sw || seq !== reportSeq) return
  // 查询期间又换了 controller：交给后续 controllerchange 的流程，避免把旧版本记到新会话上
  if (navigator.serviceWorker.controller !== controller) return

  const page = readPageRelease()
  const day = siteDayKey()
  const previous = readLastReport()
  const trigger = pickTrigger(previous, day, sw, page)
  if (!trigger) return

  const key = `${day}|${sw}|${page}`
  if (queuedKeys.has(key)) return
  queuedKeys.add(key)
  const record = { day, sw, page }
  const accepted = trackEventWhenReady(
    `${EVENT_PREFIX}${sw}`,
    { page, trigger },
    (sent) => {
      queuedKeys.delete(key)
      if (sent) saveReport(record)
    },
  )
  if (!accepted) queuedKeys.delete(key)
}

function scheduleReport() {
  reportSeq += 1
  const seq = reportSeq
  reportCurrentVersion(seq).catch(() => {})
}

export function initSWVersionReport() {
  if (initialized) return
  if (
    typeof window === 'undefined'
    || typeof navigator === 'undefined'
    || !('serviceWorker' in navigator)
  ) {
    return
  }
  initialized = true
  navigator.serviceWorker.addEventListener('controllerchange', scheduleReport)
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) scheduleReport()
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') scheduleReport()
  })
  scheduleReport()
}
