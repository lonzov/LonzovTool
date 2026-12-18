// 全局单例：仅 1 个 document mousemove 监听器 + RAF 平滑广播（lerp 差值跟随）
import { ref } from 'vue'

const GLOW_KEY = 'mouse_glow_enabled'

let targetX = 0
let targetY = 0
let currentX = 0
let currentY = 0
let rafId = null
const subscribers = new Set()
// 元素型高光：由 tick 统一批量读写，订阅回调接口留给需要自行取值的旧调用方
const glowTargets = new Set()
// 监听器是否已挂上。放模块级而不是 useMouseGlow() 的闭包里：本模块有多个调用方，
// 各记一份时，后订阅的那个实例自己没挂过监听器，取消订阅会提前 return，监听器永远摘不掉
let listenersAttached = false

// 平滑系数：越小越丝滑但越迟钝，越大越跟手但越生硬
const LERP_FACTOR = 0.15

// 鼠标距元素中心小于「元素对角线 × 该倍数」时点亮高光
const DEFAULT_THRESHOLD_MULTIPLIER = 1.8

// 触控状态：区分鼠标（一直跟随）与移动端触控（手指离开即消失）
let touchActive = false
let touchJustEnded = false
let touchEndTimer = null

function readStoredGlow() {
  if (import.meta.env.SSR) return true
  try {
    const v = localStorage.getItem(GLOW_KEY)
    return v === null ? true : v === 'true'
  } catch { return true }
}

/** 高光开关。设置页与监听器共用同一份状态，改动即时生效 */
const glowEnabled = ref(readStoredGlow())

/**
 * 开关高光并持久化。关闭时立刻摘掉监听器、并给一次清除信号收起已亮起的边框。
 * 不能拖到下次订阅才生效：减少动态效果会联动关它，而那份设置是即时的。
 */
export function setGlowEnabled(value) {
  if (glowEnabled.value === value) return
  glowEnabled.value = value
  try {
    localStorage.setItem(GLOW_KEY, String(value))
  } catch { /* 隐私模式下写不进去，本次会话仍然生效 */ }
  syncListeners()
  // RAF 停掉后 tick 不再广播，得手动通知一次 (-1, -1) 让订阅方收起高光
  if (!value) clearGlow()
}

/** 收起全部高光：订阅方收到清除信号，已注册元素摘掉 glow-active */
function clearGlow() {
  for (const cb of subscribers) cb(-1, -1)
  for (const target of glowTargets) {
    if (!target.active) continue
    target.active = false
    target.lastX = null
    target.lastY = null
    target.el.classList.remove('glow-active')
  }
}

/**
 * 批量刷新已注册元素的高光。
 * 先把所有 rect 与距离判断读完，再统一写 CSS 变量和 class：
 * 逐个元素边读边写时，每次写后的下一次读都可能触发强制布局计算。
 */
function applyGlowTargets() {
  if (glowTargets.size === 0) return

  const mouseX = currentX
  const mouseY = currentY
  const viewportWidth = window.innerWidth
  const viewportHeight = window.innerHeight

  for (const target of glowTargets) {
    const rect = target.el.getBoundingClientRect()
    // 完全滚出视口的元素不可能被看见，跳过距离计算；若之前点亮过，写阶段会摘掉状态
    const inViewport =
      rect.bottom >= 0 && rect.top <= viewportHeight && rect.right >= 0 && rect.left <= viewportWidth
    if (!inViewport) {
      target.nextActive = false
      continue
    }
    const x = mouseX - rect.left
    const y = mouseY - rect.top
    const centerX = rect.width / 2
    const centerY = rect.height / 2
    const dist = Math.sqrt((x - centerX) ** 2 + (y - centerY) ** 2)
    const threshold = Math.sqrt(rect.width ** 2 + rect.height ** 2) * target.thresholdMultiplier
    target.nextActive = dist < threshold
    if (target.nextActive) {
      target.nextX = x
      target.nextY = y
    }
  }

  for (const target of glowTargets) {
    const el = target.el
    if (!target.nextActive) {
      if (target.active) {
        el.classList.remove('glow-active')
        target.active = false
        target.lastX = null
        target.lastY = null
      }
      continue
    }
    if (target.lastX !== target.nextX || target.lastY !== target.nextY) {
      el.style.setProperty('--mouse-x', `${target.nextX}px`)
      el.style.setProperty('--mouse-y', `${target.nextY}px`)
      target.lastX = target.nextX
      target.lastY = target.nextY
    }
    if (!target.active) {
      el.classList.add('glow-active')
      target.active = true
    }
  }
}

function tick() {
  const dx = targetX - currentX
  const dy = targetY - currentY

  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) {
    currentX = targetX
    currentY = targetY
    rafId = null
  } else {
    currentX += dx * LERP_FACTOR
    currentY += dy * LERP_FACTOR
    rafId = requestAnimationFrame(tick)
  }

  applyGlowTargets()
  for (const cb of subscribers) {
    cb(currentX, currentY)
  }
}

function onMouseMove(e) {
  if (touchJustEnded) return // 忽略触控结束后的模拟 mousemove
  touchActive = false
  targetX = e.clientX
  targetY = e.clientY
  if (!rafId) {
    rafId = requestAnimationFrame(tick)
  }
}

function onTouchStart(e) {
  touchActive = true
  touchJustEnded = false
  clearTimeout(touchEndTimer)
  const touch = e.touches[0]
  // 直接从触点位置出现，不做从旧位置平滑过渡
  currentX = targetX = touch.clientX
  currentY = targetY = touch.clientY
  if (!rafId) {
    rafId = requestAnimationFrame(tick)
  }
}

function onTouchMove(e) {
  if (!touchActive) return
  const touch = e.touches[0]
  targetX = touch.clientX
  targetY = touch.clientY
  if (!rafId) {
    rafId = requestAnimationFrame(tick)
  }
}

function onTouchEnd() {
  touchActive = false
  touchJustEnded = true
  // 停止 RAF 循环
  if (rafId !== null) {
    cancelAnimationFrame(rafId)
    rafId = null
  }
  // 重置位置到当前触点，避免下次触控从旧位置过渡
  currentX = targetX
  currentY = targetY
  // 通知订阅者隐藏高光（(-1, -1) 为清除信号）
  clearGlow()
  // 延迟重置标记以忽略触控后的模拟 mousemove
  touchEndTimer = setTimeout(() => { touchJustEnded = false }, 500)
}

function attachListeners() {
  if (listenersAttached) return
  listenersAttached = true
  document.addEventListener('mousemove', onMouseMove, { passive: true })
  document.addEventListener('touchstart', onTouchStart, { passive: true })
  document.addEventListener('touchmove', onTouchMove, { passive: true })
  document.addEventListener('touchend', onTouchEnd, { passive: true })
}

function detachListeners() {
  if (!listenersAttached) return
  listenersAttached = false
  document.removeEventListener('mousemove', onMouseMove)
  document.removeEventListener('touchstart', onTouchStart)
  document.removeEventListener('touchmove', onTouchMove)
  document.removeEventListener('touchend', onTouchEnd)
  clearTimeout(touchEndTimer)
  if (rafId !== null) {
    cancelAnimationFrame(rafId)
    rafId = null
  }
}

// 开关与高光消费者（订阅回调 / 注册元素）数量任一决定监听器去留，两者都可能单独变化
function syncListeners() {
  if (glowEnabled.value && (subscribers.size > 0 || glowTargets.size > 0)) attachListeners()
  else detachListeners()
}

/**
 * 对单个元素应用鼠标跟随边框高光
 * @param {HTMLElement} el - 目标元素（需 position: relative，并挂载 .glow-border 类）
 * @param {number} mouseX - 鼠标 clientX
 * @param {number} mouseY - 鼠标 clientY
 * @param {Object} [options]
 * @param {number} [options.thresholdMultiplier=1.8] - 距离阈值倍数（元素对角线长度 * 此值）
 */
export function applyGlow(el, mouseX, mouseY, options = {}) {
  if (!el || typeof window === 'undefined') return
  // 负值信号：触控结束，隐藏高光
  if (mouseX < 0) {
    el.classList.remove('glow-active')
    return
  }
  const { thresholdMultiplier = 1.8 } = options
  const rect = el.getBoundingClientRect()
  const x = mouseX - rect.left
  const y = mouseY - rect.top
  const centerX = rect.width / 2
  const centerY = rect.height / 2
  const dist = Math.sqrt((x - centerX) ** 2 + (y - centerY) ** 2)
  const threshold = Math.sqrt(rect.width ** 2 + rect.height ** 2) * thresholdMultiplier

  if (dist < threshold) {
    el.style.setProperty('--mouse-x', `${x}px`)
    el.style.setProperty('--mouse-y', `${y}px`)
    el.classList.add('glow-active')
  } else {
    el.classList.remove('glow-active')
  }
}

/**
 * 注册元素型跟随高光，返回取消注册函数。
 * 与 subscribe(callback) + applyGlow 的区别：注册后由 tick 统一批量读取 rect、批量写样式，
 * 适合同屏多卡片的场景；订阅回调接口保留给需要自行批量取值的旧调用方。
 * @param {HTMLElement} el - 目标元素（需 position: relative，并挂载 .glow-border 类）
 * @param {Object} [options]
 * @param {number} [options.thresholdMultiplier] - 距离阈值倍数（元素对角线长度 * 此值）
 * @returns {() => void} 取消注册函数（幂等）
 */
export function registerGlow(el, options = {}) {
  if (!el || typeof window === 'undefined') return () => {}
  const target = {
    el,
    thresholdMultiplier: options.thresholdMultiplier ?? DEFAULT_THRESHOLD_MULTIPLIER,
    nextActive: false,
    nextX: 0,
    nextY: 0,
    active: false,
    lastX: null,
    lastY: null,
  }
  glowTargets.add(target)
  syncListeners()
  return () => {
    if (!glowTargets.delete(target)) return
    el.classList.remove('glow-active')
    target.active = false
    target.lastX = null
    target.lastY = null
    syncListeners()
  }
}

export function useMouseGlow() {
  if (import.meta.env.SSR) {
    return {
      glowEnabled,
      setGlowEnabled,
      subscribe: () => {},
      unsubscribe: () => {},
      registerGlow: () => () => {},
    }
  }

  function subscribe(callback) {
    if (subscribers.has(callback)) return
    subscribers.add(callback)
    syncListeners()
  }

  function unsubscribe(callback) {
    if (!subscribers.has(callback)) return
    subscribers.delete(callback)
    syncListeners()
  }

  return { glowEnabled, setGlowEnabled, subscribe, unsubscribe, registerGlow }
}
