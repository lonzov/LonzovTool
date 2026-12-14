/**
 * 插件审核编辑草稿：审核员改到一半关闭抽屉/刷新页面后恢复。
 *
 * 草稿可能包含完整源码（单份最大 2 MB），localStorage 的 5 MB 配额不够稳定，
 * 因此走 localforage（IndexedDB），写入失败时静默放弃——草稿只是便利功能，
 * 不能反过来挡住审核。
 *
 * 草稿按控制台账号 uid 隔离：同一浏览器切换账号后，后一位审核员不能读到前一位
 * 未提交的编辑（其中可能含未公开源码）。旧版本键为 `submission:<id>`、不带账号，
 * 这里不再读取；取不到当前账号 uid 时一律不读写，宁可丢草稿也不跨账号泄漏。
 */

const DB_NAME = 'lonzovtool-console'
const STORE_NAME = 'plugin-review-drafts'

let storePromise = null

function getStore() {
  if (import.meta.env?.SSR) return Promise.resolve(null)
  if (storePromise) return storePromise
  storePromise = (async () => {
    const module = await import('localforage')
    const localforage = module.default ?? module
    return localforage.createInstance({
      name: DB_NAME,
      storeName: STORE_NAME,
      driver: [localforage.INDEXEDDB, localforage.LOCALSTORAGE],
    })
  })().catch(() => null)
  return storePromise
}

function draftKey(uid, submissionId) {
  return `draft:${uid}:${submissionId}`
}

function scoped(uid, submissionId) {
  return Number(uid) > 0 && Boolean(submissionId)
}

export async function loadReviewDraft(uid, submissionId) {
  if (!scoped(uid, submissionId)) return null
  const store = await getStore()
  if (!store) return null
  try {
    const draft = await store.getItem(draftKey(Number(uid), submissionId))
    return draft && typeof draft === 'object' ? draft : null
  } catch {
    return null
  }
}

export async function saveReviewDraft(uid, submissionId, draft) {
  if (!scoped(uid, submissionId)) return
  const store = await getStore()
  if (!store) return
  try {
    await store.setItem(draftKey(Number(uid), submissionId), draft)
  } catch {
    // 配额不足或浏览器禁用存储时放弃本次保存
  }
}

export async function clearReviewDraft(uid, submissionId) {
  if (!scoped(uid, submissionId)) return
  const store = await getStore()
  if (!store) return
  try {
    await store.removeItem(draftKey(Number(uid), submissionId))
  } catch {
    // 清不掉也不影响审核主流程
  }
}
