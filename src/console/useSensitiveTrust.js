import { ref } from 'vue'
import { consoleFetch, setVerificationRequiredHandler } from './consoleRequest.js'

/**
 * 控制台敏感操作的身份确认。
 *
 * 服务端把敏感操作分两档：内容编辑、账号管理、设备下线这类可回滚操作，确认一次后进入
 * 3 小时信任窗口；重置他人密码、关闭他人动态口令这类凭据操作每次都必须重新确认。
 * 因此这里有两个入口：ensureTrust() 在窗口内直接放行，ensureReceipt() 无条件弹窗并交出
 * 一次性凭证。信任只是服务端窗口在本地的一份近似缓存，真正放行与否始终由接口决定。
 */
const OPTIONS_URL = '/api/v1/console/verify/options'
const DEFAULT_DESCRIPTION = '为了账号的安全，请先确认是你本人'
const RECOVERY_DESCRIPTION = '需要重新确认身份后再操作'

const trustUntil = ref(0)
const modalOpen = ref(false)
const modalDescription = ref(DEFAULT_DESCRIPTION)
let loaded = false
/**
 * 同一时刻只保留一次确认：并发调用共享同一个弹窗。
 * waiters 分开记类型——可回滚操作只关心能否继续，凭据操作要拿一次性 token，
 * 两类并发时不能拿对方的返回值凑数。
 */
let pending = null

function trusted() {
  return trustUntil.value * 1000 > Date.now()
}

async function refresh() {
  try {
    const payload = await consoleFetch(OPTIONS_URL)
    trustUntil.value = Number(payload?.trust_until) || 0
  } catch {
    // 读不到就当作未信任：后面该弹的窗照弹，不阻塞操作
  }
  loaded = true
}

function requestVerification(description, kind) {
  if (!pending) {
    pending = { waiters: [] }
    modalDescription.value = description || DEFAULT_DESCRIPTION
  } else if (description) {
    modalDescription.value = description
  }
  modalOpen.value = true
  const current = pending
  return new Promise((resolve) => {
    current.waiters.push({ kind, resolve })
  })
}

/**
 * 确认可以继续写操作：返回 true 表示已信任（或刚验证通过），false 表示用户取消。
 * 信任窗口内直接返回，不打扰用户。
 */
async function ensureTrust() {
  if (trusted()) return true
  if (!loaded) await refresh()
  if (trusted()) return true
  return requestVerification(DEFAULT_DESCRIPTION, 'trust')
}

/**
 * 凭据操作专用：跨过信任窗口，每次调用都要求重新确认，成功时返回一次性 token。
 * 没拿到 token 按取消处理，避免调用方带着空凭证去撞服务端。
 * @param {string} [description] 弹窗里的说明
 * @returns {Promise<string|null>}
 */
function ensureReceipt(description) {
  return requestVerification(description, 'receipt')
}

function settlePending() {
  const done = pending
  pending = null
  modalDescription.value = DEFAULT_DESCRIPTION
  return done
}

/**
 * 验证弹窗通过后结算等待方。凭据等待方立刻拿 token 去提交；可回滚操作等信任窗口刷新后
 * 再放行，避免紧接着的 ensureTrust 读到旧窗口又弹一次。
 */
function resolveVerification(token) {
  const done = settlePending()
  const receipt = typeof token === 'string' ? token : ''
  if (done) {
    for (const waiter of done.waiters) {
      if (waiter.kind === 'receipt') waiter.resolve(receipt || null)
    }
  }
  refresh().then(() => {
    if (!done) return
    for (const waiter of done.waiters) {
      if (waiter.kind !== 'receipt') waiter.resolve(true)
    }
  })
}

function cancelVerification() {
  const done = settlePending()
  if (!done) return
  for (const waiter of done.waiters) {
    waiter.resolve(waiter.kind === 'receipt' ? null : false)
  }
}

/**
 * 服务端判定需要重新确认身份：本地信任可能已过期或已在服务端被提前作废。
 * 清本地窗口并打开确认弹窗，不重放失败的请求（重放会重复提交），用户确认后重试即可。
 */
function recoverVerification() {
  trustUntil.value = 0
  requestVerification(RECOVERY_DESCRIPTION, 'trust')
}

setVerificationRequiredHandler(recoverVerification)

export function useSensitiveTrust() {
  return {
    modalOpen,
    modalDescription,
    refresh,
    ensureTrust,
    ensureReceipt,
    resolveVerification,
    cancelVerification,
  }
}
