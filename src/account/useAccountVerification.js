import { ref } from 'vue'
import { accountApi } from './accountApi.js'

/**
 * 账号中心的一次性身份确认。
 *
 * 服务端把敏感操作分两档：凭据类（改密码、开关两步验证、增删通行密钥、注销）每次都要
 * 新凭证；可回滚类（下线设备）在 3 小时信任窗口内可直接放行。这里只做一件事：
 * 需要凭证时弹一次窗并把它交出去，信任窗口内的放行判断仍然在服务端。
 *
 * 状态是模块级单例：页面上多个分区共用同一个弹窗，不会叠出两层。
 */

const modalOpen = ref(false)
const modalDesc = ref('为了账号的安全，请先确认是你本人')
const trustUntil = ref(0)
let pending = null

function trusted() {
  return trustUntil.value * 1000 > Date.now()
}

/** 从服务端取回当前信任窗口；读不到就当没有，后面该弹窗照弹 */
async function refreshTrust() {
  try {
    const payload = await accountApi.verifyOptions()
    trustUntil.value = Number(payload?.trust_until) || 0
  } catch {
    trustUntil.value = 0
  }
}

function requestProof(description) {
  if (pending) return pending.promise
  modalDesc.value = description || '为了账号的安全，请先确认是你本人'
  modalOpen.value = true
  let resolve
  const promise = new Promise((done) => {
    resolve = done
  })
  pending = { promise, resolve }
  return promise
}

/** 只有一次性的凭证可用；用于每次都必须确认的操作。取消时返回 null */
export function requireProof(description) {
  return requestProof(description)
}

/**
 * 可回滚操作：信任窗口内返回空串直接放行，否则要一次新凭证。
 * 取消时返回 null —— 空串与「取消」必须区分开，否则调用方会拿着空凭证去撞 verify_required。
 * @returns {Promise<string|null>} 凭证，空串表示服务端信任窗口内无需凭证
 */
export async function ensureTrust(description) {
  if (trusted()) return ''
  if (!trustUntil.value) await refreshTrust()
  if (trusted()) return ''
  return requestProof(description)
}

export function useAccountVerification() {
  function resolveVerified(token) {
    const done = pending
    pending = null
    modalOpen.value = false
    // 确认成功即开启新的信任窗口，用刚拿到的那一刻近似，避免多打一次 options
    trustUntil.value = Math.floor(Date.now() / 1000) + 3 * 60 * 60
    done?.resolve(token || '')
  }

  function cancelVerification() {
    const done = pending
    pending = null
    done?.resolve(null)
  }

  return {
    modalOpen,
    modalDesc,
    refreshTrust,
    resolveVerified,
    cancelVerification,
  }
}
