/**
 * 插件下载计数的静默工作量证明。
 *
 * 服务端先签发一次性 challenge，前端用 SHA-256 找 nonce 使
 * `${challenge}:${nonce}` 的十六进制哈希以指定个数的 0 开头。
 * 期望尝试次数随难度位数指数增长，但单次计算仍是线性哈希，
 * 因此它抬高的是批量脚本的算力成本，不替代 IP 限流。
 *
 * 难度上限 6：服务端在异常条件下会继续加位，但 2^24 次已超出前端 tolerable 成本，
 * 再高的位数只会让安装动画空转。超时/取消都按失败处理，计数失败不影响安装。
 */

const encoder = new TextEncoder()
const MAX_DIFFICULTY = 6
const DEFAULT_TIMEOUT_MS = 9000
const MAX_NONCE = 20_000_000

function hex(buffer) {
  return Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function solveDownloadChallenge(token, difficulty, { signal, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const digits = Math.max(1, Math.min(MAX_DIFFICULTY, Math.floor(Number(difficulty) || 3)))
  const prefix = '0'.repeat(digits)
  if (!globalThis.crypto?.subtle) throw new Error('当前环境不支持下载验证')
  if (signal?.aborted) throw new Error('已取消')
  const deadline = Date.now() + Math.max(1000, Number(timeoutMs) || DEFAULT_TIMEOUT_MS)
  for (let nonce = 0; nonce < MAX_NONCE; nonce++) {
    if (signal?.aborted) throw new Error('已取消')
    if ((nonce & 255) === 0 && Date.now() > deadline) throw new Error('下载验证超时')
    const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`${token}:${nonce}`))
    if (hex(digest).startsWith(prefix)) return String(nonce)
    // 每轮都让出事件循环，避免安装动画被同步计算卡住
    if ((nonce & 1023) === 0) await new Promise(resolve => setTimeout(resolve, 0))
  }
  throw new Error('下载验证超时')
}
