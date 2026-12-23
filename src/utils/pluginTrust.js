import { ref } from 'vue'

const STORAGE_KEY = 'lonzovtool-plugin-trusted-authors'

/** 市场条目与已安装插件都带作者 UID；旧数据缺失时回退 owner_uid */
export function pluginAuthorUid(item) {
  const direct = Number(item?.author_uid)
  if (Number.isFinite(direct) && direct > 0) return direct
  const owner = Number(item?.owner_uid)
  return Number.isFinite(owner) && owner > 0 ? owner : 0
}

function authorTrustKey(item) {
  const uid = pluginAuthorUid(item)
  if (uid > 0) return `uid:${uid}`
  const name = String(item?.author || '').trim()
  return name ? `name:${name}` : ''
}

function readTrustedAuthors() {
  if (import.meta.env.SSR) return {}
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : null
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const trusted = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (key && value === true) trusted[key] = true
    }
    return trusted
  } catch {
    return {}
  }
}

const trustedAuthors = ref(readTrustedAuthors())

function writeTrustedAuthors(next) {
  if (import.meta.env.SSR) return
  try {
    if (Object.keys(next).length) localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    // 存储不可用时仍在本次会话内生效
  }
}

export function isTrustedPluginAuthor(item) {
  const key = authorTrustKey(item)
  return Boolean(key && trustedAuthors.value[key])
}

export function trustPluginAuthor(item) {
  const key = authorTrustKey(item)
  if (!key || trustedAuthors.value[key]) return
  const next = { ...trustedAuthors.value, [key]: true }
  trustedAuthors.value = next
  writeTrustedAuthors(next)
}

export function untrustPluginAuthor(item) {
  const key = authorTrustKey(item)
  if (!key || !trustedAuthors.value[key]) return
  const next = { ...trustedAuthors.value }
  delete next[key]
  trustedAuthors.value = next
  writeTrustedAuthors(next)
}
