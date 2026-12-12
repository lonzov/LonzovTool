/**
 * 插件审核编辑草稿：审核员改到一半关闭抽屉/刷新页面后恢复。
 *
 * 草稿可能包含完整源码（单份最大 2 MB），localStorage 的 5 MB 配额不够稳定，
 * 因此走 localforage（IndexedDB），写入失败时静默放弃——草稿只是便利功能，
 * 不能反过来挡住审核。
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

function draftKey(submissionId) {
  return `submission:${submissionId}`
}

export async function loadReviewDraft(submissionId) {
  if (!submissionId) return null
  const store = await getStore()
  if (!store) return null
  try {
    const draft = await store.getItem(draftKey(submissionId))
    return draft && typeof draft === 'object' ? draft : null
  } catch {
    return null
  }
}

export async function saveReviewDraft(submissionId, draft) {
  if (!submissionId) return
  const store = await getStore()
  if (!store) return
  try {
    await store.setItem(draftKey(submissionId), draft)
  } catch {
    // 配额不足或浏览器禁用存储时放弃本次保存
  }
}

export async function clearReviewDraft(submissionId) {
  if (!submissionId) return
  const store = await getStore()
  if (!store) return
  try {
    await store.removeItem(draftKey(submissionId))
  } catch {
    // 清不掉也不影响审核主流程
  }
}
