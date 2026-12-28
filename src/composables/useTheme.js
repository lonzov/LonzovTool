import { ref, onMounted, onUnmounted, nextTick } from 'vue'
import { reduceMotion } from './useMotion.js'

const STORAGE_KEY = 'theme_mode'
const THEME_MODES = ['auto', 'light', 'dark']

// 主题模式：'auto' | 'light' | 'dark'
const themeMode = ref('auto')

// 当前实际主题（用于应用样式）
const actualTheme = ref('dark')

// 是否深色模式
const isDark = ref(true)

// 同一时刻只保留一个 View Transition；新切换会跳过旧快照，用 token 丢弃过期的更新回调
let activeThemeTransition = null
let themeRequestId = 0

// 检测系统主题（预渲染安全）
function getSystemTheme() {
  if (typeof window === 'undefined') return 'dark'
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function resolveTheme(mode) {
  return mode === 'auto' ? getSystemTheme() : mode
}

// 应用主题到 document（预渲染安全）
function applyTheme(theme) {
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', theme)
  }
}

function applyResolvedTheme(theme) {
  actualTheme.value = theme
  isDark.value = theme === 'dark'
  applyTheme(theme)
}

function addSwitchingClass() {
  if (typeof document !== 'undefined') {
    document.documentElement.classList.add('theme-switching')
  }
}

function removeSwitchingClass() {
  if (typeof document !== 'undefined' && document.documentElement.classList.contains('theme-switching')) {
    document.documentElement.classList.remove('theme-switching')
  }
}

function persistMode(mode) {
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(STORAGE_KEY, mode)
  }
}

function canAnimateThemeChange() {
  return (
    typeof document !== 'undefined' &&
    typeof document.startViewTransition === 'function' &&
    document.visibilityState !== 'hidden' &&
    !reduceMotion.value
  )
}

async function animateWithoutViewTransition(requestId, applyState) {
  if (typeof document === 'undefined') {
    applyState()
    return
  }
  addSwitchingClass()
  applyState()
  await nextTick()
  if (requestId !== themeRequestId) return
  // 先让“新主题 + 禁止过渡”完成一次样式计算，再撤掉抑制类；
  // 否则撤类本身会被当成一次样式变化，元素上声明的 transition 反而被触发。
  void document.documentElement.offsetHeight
  void getComputedStyle(document.body).color
  removeSwitchingClass()
}

/**
 * 应用一次主题变化。
 *
 * 使用 View Transitions 时由浏览器分别截取旧/新页面快照，再交给合成器交叉淡入淡出，
 * 页面元素不会在过渡期间逐帧变色重绘。截取前必须关掉元素自身的 transition：
 * 否则新快照会捕获到过渡的起始色，真实 DOM 也会在快照下方继续逐帧重绘。
 */
function requestThemeChange(mode) {
  if (mode !== undefined && !THEME_MODES.includes(mode)) return

  const nextMode = mode ?? themeMode.value
  const nextTheme = resolveTheme(nextMode)

  // 只切换模式而实际配色没变（如跟随系统为浅色时从「自动」切到「浅色」），不触发过渡
  if (nextTheme === actualTheme.value) {
    if (mode !== undefined) {
      themeMode.value = mode
      persistMode(mode)
    }
    if (activeThemeTransition) {
      themeRequestId++
      try {
        activeThemeTransition.skipTransition?.()
      } catch {
        // 已经结束的过渡无法跳过，交给 finished 清理
      }
    }
    return
  }

  const requestId = ++themeRequestId
  const applyState = () => {
    if (mode !== undefined) {
      themeMode.value = mode
      persistMode(mode)
    }
    applyResolvedTheme(nextTheme)
  }

  if (!canAnimateThemeChange()) {
    animateWithoutViewTransition(requestId, applyState)
    return
  }

  let transition
  try {
    transition = document.startViewTransition(async () => {
      if (requestId !== themeRequestId) return
      addSwitchingClass()
      applyState()
      // 等 Vue / Naive 的主题样式全部落到 DOM 后再截取新快照
      await nextTick()
      if (requestId !== themeRequestId) return
      // 新主题先完成一次样式计算再恢复元素自己的过渡；避免在 snapshot 之后才触发过渡
      void document.documentElement.offsetHeight
      void getComputedStyle(document.body).color
      removeSwitchingClass()
    })
  } catch {
    animateWithoutViewTransition(requestId, applyState)
    return
  }

  activeThemeTransition = transition
  // 视口变化或过渡被新切换跳过时浏览器会拒绝 ready；动画直接跳过，主题仍由更新回调应用
  transition.ready?.catch(() => {})
  transition.updateCallbackDone?.catch(() => {})
  transition.finished
    .catch(() => {})
    .finally(() => {
      if (activeThemeTransition !== transition) return
      activeThemeTransition = null
      removeSwitchingClass()
    })
}

// 监听系统主题变化（仅客户端）
let mediaQuery = null
let themeConsumerCount = 0
let cleanupSystemThemeListener = null

function setupSystemThemeListener() {
  if (typeof window === 'undefined') return () => {}
  mediaQuery = window.matchMedia('(prefers-color-scheme: dark)')
  const handleChange = () => {
    if (themeMode.value === 'auto') {
      requestThemeChange()
    }
  }
  mediaQuery.addEventListener('change', handleChange)
  return () => {
    mediaQuery.removeEventListener('change', handleChange)
  }
}

// 初始化主题（预渲染安全）——首屏直接应用，不播放切换过渡
function initTheme() {
  if (typeof localStorage !== 'undefined') {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved && THEME_MODES.includes(saved)) {
      themeMode.value = saved
    }
  }
  applyResolvedTheme(resolveTheme(themeMode.value))
  return setupSystemThemeListener()
}

// 切换主题模式（预渲染安全）
function setThemeMode(mode) {
  requestThemeChange(mode)
}

// 切换到下一个模式
function cycleTheme() {
  const currentIndex = THEME_MODES.indexOf(themeMode.value)
  const nextIndex = (currentIndex + 1) % THEME_MODES.length
  setThemeMode(THEME_MODES[nextIndex])
}

export function useTheme() {
  onMounted(() => {
    themeConsumerCount++
    // 多个组件都会调用 useTheme；只初始化一次、只挂一个系统主题监听，
    // 避免系统主题变化时重复启动 View Transition
    if (themeConsumerCount === 1) {
      cleanupSystemThemeListener = initTheme()
    }
  })

  onUnmounted(() => {
    themeConsumerCount--
    if (themeConsumerCount === 0 && cleanupSystemThemeListener) {
      cleanupSystemThemeListener()
      cleanupSystemThemeListener = null
    }
  })

  return {
    themeMode,
    actualTheme,
    isDark,
    setThemeMode,
    cycleTheme
  }
}

// 具名导出供无需组件上下文的消费方（如 useUrlTheme）读取实时值
export { themeMode, actualTheme, isDark }
