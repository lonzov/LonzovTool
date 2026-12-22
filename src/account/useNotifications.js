/**
 * 站内信状态：未读数轮询、列表分页与已读操作。
 *
 * 模块级单例：桌面侧栏与移动端菜单共用同一份未读数，避免两处各起一个轮询。
 * 未登录不轮询；退出登录时清空，避免把上一个账号的数字带到登录页。
 */

import { ref } from 'vue'
import { accountFetch } from './accountRequest.js'

const LIST_URL = '/api/v1/account/notifications'
const PAGE_SIZE = 20
const POLL_INTERVAL_MS = 60000
// 登录/恢复会话的响应已带过未读数，10 秒内不再补一次相同请求
const SEED_FRESH_MS = 10000
// 切页、打开抽屉这类主动检查：同一窗口内只打一次，避免快速操作连发请求
const CHECK_COOLDOWN_MS = 10000

export const unread = ref(0)
export const items = ref([])
export const loading = ref(false)
export const loadingMore = ref(false)
export const clearing = ref(false)
export const error = ref('')
/** 加载更多失败单独保存：已加载的列表要保持可见，不能整块切到首屏错误态 */
export const loadMoreError = ref('')
export const drawerOpen = ref(false)
export const nextBefore = ref(null)

let started = false
let timer = 0
let seededAt = 0
let lastCheckAt = 0

/** 用会话响应里的未读数初始化角标；字段缺失（旧后端）时退回请求拉取 */
export function seedUnread(value) {
  const count = Number(value)
  if (!Number.isFinite(count)) return false
  unread.value = Math.max(0, count)
  seededAt = Date.now()
  return true
}

/**
 * 主动检查一次：服务端会顺带同步待办摘要，返回最新未读数。
 * 切页与打开通知抽屉都会调用，10 秒冷却内直接跳过。
 */
export async function checkNotifications() {
  const now = Date.now()
  if (now - lastCheckAt < CHECK_COOLDOWN_MS) return false
  lastCheckAt = now
  try {
    const payload = await accountFetch(`${LIST_URL}/check`, { method: 'POST' })
    unread.value = Number(payload?.unread) || 0
    return true
  } catch {
    // 检查失败保持原状态，轮询会继续兜底
    return false
  }
}

function onVisibilityChange() {
  if (typeof document !== 'undefined' && !document.hidden) fetchUnread()
}

async function fetchUnread() {
  try {
    const payload = await accountFetch(`${LIST_URL}/unread-count`)
    unread.value = Number(payload?.unread) || 0
  } catch {
    // 未登录或网络失败保持上一次数字：轮询失败不该让角标闪烁
  }
}

export function startNotifications() {
  if (started) return
  started = true
  // 会话响应刚下发的未读数足够首帧使用；没有种子或已过新鲜期才补一次请求
  if (Date.now() - seededAt > SEED_FRESH_MS) fetchUnread()
  timer = window.setInterval(() => {
    if (typeof document === 'undefined' || document.hidden) return
    fetchUnread()
  }, POLL_INTERVAL_MS)
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange)
  }
}

export function resetNotifications() {
  unread.value = 0
  items.value = []
  nextBefore.value = null
  error.value = ''
  loadMoreError.value = ''
  loading.value = false
  loadingMore.value = false
  clearing.value = false
  drawerOpen.value = false
  seededAt = 0
  lastCheckAt = 0
}

export function stopNotifications() {
  started = false
  if (timer) {
    clearInterval(timer)
    timer = 0
  }
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', onVisibilityChange)
  }
  resetNotifications()
}

export async function loadFirstPage() {
  loading.value = true
  error.value = ''
  loadMoreError.value = ''
  try {
    const payload = await accountFetch(`${LIST_URL}?limit=${PAGE_SIZE}`)
    items.value = Array.isArray(payload?.items) ? payload.items : []
    unread.value = Number(payload?.unread_count) || 0
    nextBefore.value = payload?.next_before ?? null
  } catch (thrown) {
    error.value = thrown?.message || '通知加载失败，请稍后重试'
  } finally {
    loading.value = false
  }
}

export async function loadMore() {
  if (loadingMore.value || !nextBefore.value) return
  loadingMore.value = true
  loadMoreError.value = ''
  try {
    const payload = await accountFetch(
      `${LIST_URL}?limit=${PAGE_SIZE}&before=${nextBefore.value}`,
    )
    items.value = [...items.value, ...(payload?.items || [])]
    if (typeof payload?.unread_count === 'number') unread.value = payload.unread_count
    nextBefore.value = payload?.next_before ?? null
  } catch (thrown) {
    loadMoreError.value = thrown?.message || '加载更多通知失败'
  } finally {
    loadingMore.value = false
  }
}

export async function markRead(id) {
  const row = items.value.find((item) => item.id === id)
  if (!row || row.read) return
  try {
    const payload = await accountFetch(`${LIST_URL}/${id}/read`, { method: 'POST' })
    row.read = true
    unread.value = Number(payload?.unread) || 0
  } catch {
    // 标记失败保留未读态，下次打开可重试
  }
}

export async function markAllRead() {
  try {
    const payload = await accountFetch(`${LIST_URL}/read-all`, { method: 'POST' })
    items.value.forEach((item) => {
      item.read = true
    })
    unread.value = Number(payload?.unread) || 0
  } catch {
    // 失败保持原状
  }
}

/** 物理删除全部已读消息，返回删除条数；未读消息由服务端保留 */
export async function clearRead() {
  if (clearing.value) return 0
  clearing.value = true
  try {
    const payload = await accountFetch(`${LIST_URL}/clear-read`, { method: 'POST' })
    await loadFirstPage()
    return Number(payload?.deleted) || 0
  } finally {
    clearing.value = false
  }
}

export async function openNotifications() {
  drawerOpen.value = true
  // 先同步一次待办再拉列表：冷却期内跳过检查，列表本身仍会带回最新未读数
  await checkNotifications()
  await loadFirstPage()
}

export function closeNotifications() {
  drawerOpen.value = false
}
