/**
 * 插件下载计数的静默工作量证明。
 *
 * 服务端先签发一次性 challenge，前端用 SHA-256 找 nonce 使
 * `${challenge}:${nonce}` 的十六进制哈希以指定个数的 0 开头。
 * 期望尝试次数随难度位数指数增长，但单次计算仍是线性哈希，
 * 因此它抬高的是批量脚本的算力成本，不替代 IP 限流。
 */

const encoder = new TextEncoder()

function hex(buffer) {
  return Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function solveDownloadChallenge(token, difficulty) {
  const prefix = '0'.repeat(Math.max(1, Math.min(8, Number(difficulty) || 4)))
  if (!globalThis.crypto?.subtle) throw new Error('当前环境不支持下载验证')
  for (let nonce = 0; nonce < 20_000_000; nonce++) {
    const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`${token}:${nonce}`))
    if (hex(digest).startsWith(prefix)) return String(nonce)
    // 每轮都让出事件循环，避免安装动画被同步计算卡住
    if ((nonce & 1023) === 0) await new Promise(resolve => setTimeout(resolve, 0))
  }
  throw new Error('下载验证超时')
}
