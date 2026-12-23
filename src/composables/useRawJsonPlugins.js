import { computed, ref, shallowRef } from 'vue'
import { parsePluginFile } from '../utils/pluginPackage.js'
import {
  buildDefaultOptions, compareVersions, normalizeGeneratedResult, runPlugin,
} from '../utils/pluginRuntime.js'
import { applyPluginStorageWrites, clearPluginStorage, loadPluginStorage } from '../utils/pluginPersistence.js'
import {
  colorsMaterial, colorsStandard, data, lastAddedEl, pushUndo, stopInlineEdit, triggerSave,
  validateElement,
} from './useRawJsonEditor.js'

/**
 * T显编辑器 · 插件（模块级单例）
 *
 * 插件包存在 IndexedDB：meta:<uid> 是列表用的清单，data:<uid> 是入口源码。
 * uid 是已安装插件的唯一身份：本地导入为 local:<插件id>，市场安装为 <作者uid>/<插件id>。
 * 列表只读 meta:*，运行时才按 uid 取源码 —— 源码体积远大于清单，不能随列表一起反序列化。
 *
 * 插件不会碰编辑器状态：宿主只把输入文本、参数与调色板交给它，
 * 它返回 { text } 或 { elements }，由宿主校验后写入元素条 —— 这是 T显编辑器
 * 这一侧的解释方式，插件本身只管产出数据。
 */

const DB_NAME = 'lonzovtool-rawjson-plugins'
const STORE_NAME = 'plugins'
const PREFIX_META = 'meta:'
const PREFIX_DATA = 'data:'
const PREFIX_DEBUG = 'debug:'
const PLUGIN_LIST_CHANNEL = 'lonzovtool-rawjson-plugins'
const PLUGIN_RUN_TARGET_MISSING = '目标元素已不存在，请重新打开插件运行窗口'
export const LOCAL_UID_PREFIX = 'local:'
/** 上限防止本地存储被无限插件占满；正常使用远达不到 */
export const MAX_INSTALLED_PLUGINS = 100

/** 本地插件没有作者 uid，由宿主分配 local:<插件id>，与市场标识 <作者uid>/<插件id> 分属同一套 uid 体系 */
export function localUid(pluginId) {
  return `${LOCAL_UID_PREFIX}${String(pluginId ?? '')}`
}

export function pluginUid(plugin) {
  return String(plugin?.uid || '')
}

export function isLocalUid(uid) {
  return String(uid || '').startsWith(LOCAL_UID_PREFIX)
}

export function isMarketUid(uid) {
  return /^\d+\//.test(String(uid || ''))
}

/** 市场安装的插件 uid 就是后端 plugin_key（作者uid/插件id） */
export function isMarketInstalledPlugin(plugin) {
  return isMarketUid(pluginUid(plugin))
}

// ========== 状态 ==========
export const pluginList = ref([])
export const pluginLoading = ref(false)
/** 最近一次读取失败的原因；成功后清空。失败时保留已有列表，避免把「读不到」显示成「没有插件」 */
export const pluginLoadError = ref('')
/** 是否至少成功读取过一次：加载中/失败且列表为空时，界面据此区分骨架、错误与真正的空列表 */
export const pluginLoaded = ref(false)
export const pluginStorageFallback = ref(false)

// 插件抽屉
export const showPluginDrawer = ref(false)
/** discover：发现（市场接入前为空）；import：导入；installed：已安装 */
export const pluginTab = ref('discover')
export const pluginDraft = ref(null)
export const pluginImportError = ref('')
export const pluginInstalling = ref(false)

// 运行弹窗
export const showPluginRun = ref(false)
export const pluginRunId = ref('')
/** 打开运行窗口时的目标下标（用于提示与判断追加）；实际替换按 pluginRunTargetEl 的对象身份定位 */
export const pluginRunTargetIdx = ref(null)
/** 打开运行窗口时记录的目标元素对象：按身份定位，运行期间增删/排序后下标不再可靠 */
export const pluginRunTargetEl = shallowRef(null)
export const pluginRunText = ref('')
/**
 * 草稿模式：从紧凑布局的编辑弹窗进入时，文本结果先填回表单而不是直接写元素条，
 * 用户仍可继续手改再保存；多元素结果没有表单可放，仍按元素条落点处理。
 */
export const pluginRunDraft = ref(false)

export const installedCount = computed(() => pluginList.value.length)
/** 停用的插件不参与运行，但仍留在已安装列表里 */
export const enabledPlugins = computed(() => pluginList.value.filter(plugin => plugin.enabled !== false))

let _store = null
let _storePromise = null
let _lf = null
let storeLoadToken = 0
let draftRequestToken = 0

function getStore() {
  // vite-ssg 预渲染跑在 jsdom 里，typeof window 判断不可靠
  if (import.meta.env.SSR) return Promise.resolve(null)
  if (_storePromise) return _storePromise
  _storePromise = (async () => {
    if (!_lf) {
      const mod = await import('localforage')
      _lf = mod.default ?? mod
    }
    const store = _lf.createInstance({
      name: DB_NAME,
      storeName: STORE_NAME,
      driver: [_lf.INDEXEDDB, _lf.LOCALSTORAGE],
    })
    try {
      pluginStorageFallback.value = (await store.ready()).driver() !== _lf.INDEXEDDB
    } catch { /* 探测失败不影响使用 */ }
    _store = store
    return store
  })()
  _storePromise.catch(() => { _storePromise = null })
  return _storePromise
}

function describeStorageError(error) {
  const name = error?.name || ''
  if (name === 'QuotaExceededError' || /quota/i.test(error?.message || '')) {
    return '本地存储空间不足，无法安装插件。请先卸载不再使用的插件。'
  }
  return error?.message || '本地存储写入失败'
}

/**
 * IndexedDB 用结构化克隆落盘，Vue 的响应式代理克隆不了（DataCloneError）；
 * 清单本身是纯 JSON 数据，写入前统一转成普通对象。
 */
function toStorable(value) {
  return JSON.parse(JSON.stringify(value))
}

async function loadMetas(store) {
  const keys = await store.keys()
  const metaKeys = keys.filter(key => key.startsWith(PREFIX_META))
  const metas = await Promise.all(metaKeys.map(key => store.getItem(key)))
  return metas.filter(meta => meta && meta.uid)
}

// ========== 多标签页同步 ==========
let listChannel = null
let listListenerAttached = false

function getListChannel() {
  if (import.meta.env.SSR || typeof BroadcastChannel === 'undefined') return null
  if (!listChannel) listChannel = new BroadcastChannel(PLUGIN_LIST_CHANNEL)
  return listChannel
}

function broadcastPluginListChange() {
  try {
    getListChannel()?.postMessage({ type: 'changed' })
  } catch { /* 浏览器不支持时忽略 */ }
}

function watchPluginListChanges() {
  try {
    const channel = getListChannel()
    if (!channel || listListenerAttached) return
    listListenerAttached = true
    channel.addEventListener('message', event => {
      if (event.data?.type === 'changed') initPluginStore()
    })
  } catch { /* 浏览器不支持时忽略 */ }
}

// ========== 生命周期 ==========
export async function initPluginStore() {
  if (import.meta.env.SSR) return
  const token = ++storeLoadToken
  pluginLoading.value = true
  pluginLoadError.value = ''
  watchPluginListChanges()
  try {
    const store = await getStore()
    if (!store) throw new Error('当前环境不支持读取插件列表')
    const metas = await loadMetas(store)
    if (token !== storeLoadToken) return
    pluginList.value = metas.sort((a, b) => (b.installedAt || 0) - (a.installedAt || 0))
    pluginLoaded.value = true
  } catch (error) {
    if (token !== storeLoadToken) return
    // 刷新失败时保留已有列表，由调用方展示错误与重试
    // 丢掉这次创建的实例，重试时重新握手，避免一次瞬时失败把重试也锁死
    _storePromise = null
    _store = null
    pluginLoadError.value = describePluginLoadError(error)
  } finally {
    if (token === storeLoadToken) pluginLoading.value = false
  }
}

function describePluginLoadError(error) {
  const name = error?.name || ''
  if (name === 'QuotaExceededError' || /quota/i.test(error?.message || '')) {
    return '本地存储空间不足，无法读取插件列表'
  }
  return '读取已安装插件失败'
}

// ========== 查询 ==========
/**
 * 按统一 uid 精确查找；本地与市场可以共用同一个 manifest.id，绝不按 id 猜测归属。
 */
export function findInstalledPlugin(uid) {
  const key = String(uid ?? '')
  if (!key) return null
  return pluginList.value.find(plugin => pluginUid(plugin) === key) || null
}

// ========== 安装 / 卸载 ==========
/**
 * 安装或覆盖插件。
 * 同一 uid 已存在且未显式覆盖时返回 { needsConfirm: true }，由界面决定是否提示。
 * 市场安装传 plugin_key，本地导入默认 local:<manifest.id>；两者互不覆盖。
 * @param {{ manifest: object, source: string, iconUrl?: string, fileName?: string, bytes?: number, summary?: string }} draft
 * @param {{ overwrite?: boolean, uid?: string, preserveOrder?: boolean }} [options]
 */
export async function installPlugin(draft, { overwrite = false, uid = '', preserveOrder = false } = {}) {
  if (!draft?.manifest || !draft.source) throw new Error('插件数据不完整')
  const store = await getStore()
  if (!store) throw new Error('当前环境不支持本地存储，无法安装插件')
  const installedUid = String(uid || localUid(draft.manifest.id))
  const existing = findInstalledPlugin(installedUid)
  if (existing && !overwrite) return { needsConfirm: true, existing }
  if (!existing && pluginList.value.length >= MAX_INSTALLED_PLUGINS) {
    throw new Error(`已安装插件过多（上限 ${MAX_INSTALLED_PLUGINS} 个），请先卸载不再使用的插件`)
  }
  const previous = existing
  const keepPlace = preserveOrder && Boolean(previous)

  const meta = toStorable({
    ...draft.manifest,
    uid: installedUid,
    summary: String(draft.summary || '').trim(),
    author: draft.author || draft.manifest.author || '',
    author_uid: Number(draft.authorUid || 0) || 0,
    iconUrl: draft.iconUrl || '',
    fileName: draft.fileName || '',
    bytes: draft.bytes || 0,
    changelogPath: draft.manifest.changelog || '',
    changelog: draft.changelog || '',
    // 覆盖安装保留原来的启用状态，升级不应把用户停用的插件悄悄打开
    enabled: previous ? previous.enabled !== false : true,
    installedAt: keepPlace && previous.installedAt ? previous.installedAt : Date.now(),
  })
  let previousSource = null
  if (previous) {
    try {
      previousSource = await store.getItem(PREFIX_DATA + pluginUid(previous))
    } catch { /* 旧数据读不到就按无备份处理 */ }
  }
  try {
    // 先写源码再写清单：meta 出现在列表里就代表源码一定可读
    await store.setItem(PREFIX_DATA + installedUid, { source: draft.source })
    await store.setItem(PREFIX_META + installedUid, meta)
  } catch (error) {
    try {
      if (previous) {
        // 覆盖安装写 meta 失败时恢复旧版本，不能因为一次升级把原插件删掉
        if (previousSource) await store.setItem(PREFIX_DATA + installedUid, previousSource)
        await store.setItem(PREFIX_META + installedUid, toStorable(previous))
      } else {
        await store.removeItem(PREFIX_DATA + installedUid)
        await store.removeItem(PREFIX_META + installedUid)
      }
    } catch { /* ignore */ }
    throw new Error(describeStorageError(error), { cause: error })
  }
  if (keepPlace) {
    const index = pluginList.value.findIndex(item => pluginUid(item) === installedUid)
    if (index >= 0) {
      const next = pluginList.value.slice()
      next.splice(index, 1, meta)
      pluginList.value = next
    } else {
      pluginList.value = [meta, ...pluginList.value]
    }
  } else {
    pluginList.value = [meta, ...pluginList.value.filter(item => pluginUid(item) !== installedUid)]
  }
  broadcastPluginListChange()
  return { meta }
}

export async function uninstallPlugin(id) {
  const target = findInstalledPlugin(id)
  if (!target) return false
  const uid = pluginUid(target)
  pluginList.value = pluginList.value.filter(plugin => pluginUid(plugin) !== uid)
  if (pluginRunId.value === uid) pluginRunId.value = pluginUid(enabledPlugins.value[0])
  let persisted = true
  try {
    const store = await getStore()
    if (store) {
      await store.removeItem(PREFIX_META + uid)
      try {
        await store.removeItem(PREFIX_DATA + uid)
      } catch (error) {
        // 源码删除失败时恢复元信息，保持插件仍可运行，避免半卸载留下孤儿数据
        await store.setItem(PREFIX_META + uid, toStorable(target)).catch(() => {})
        throw error
      }
    }
    // IndexedDB 清理成功后再清字段值与 input.storage；失败时保留数据并重新读取存储
    clearPluginStorage(uid)
  } catch { persisted = false }
  // 落盘失败时内存已先删：回读存储，别让界面与磁盘状态长期不一致
  if (!persisted) await initPluginStore()
  broadcastPluginListChange()
  return persisted
}

/** 启用/停用：只影响运行入口，不动插件本体；返回落盘是否成功 */
export async function setPluginEnabled(id, enabled) {
  const target = findInstalledPlugin(id)
  if (!target) return false
  const index = pluginList.value.indexOf(target)
  if (index < 0) return false
  const previous = pluginList.value[index]
  const meta = toStorable({ ...target, enabled: Boolean(enabled) })
  pluginList.value.splice(index, 1, meta)
  let persisted = true
  try {
    const store = await getStore()
    if (store) await store.setItem(PREFIX_META + pluginUid(target), meta)
  } catch { persisted = false }
  if (!persisted) pluginList.value.splice(index, 1, previous)
  broadcastPluginListChange()
  return persisted
}

// ========== 导入草稿 ==========
export async function setPluginDraftFromFile(file) {
  const token = ++draftRequestToken
  pluginImportError.value = ''
  try {
    const draft = await parsePluginFile(file)
    if (token !== draftRequestToken) return null
    pluginDraft.value = draft
    return pluginDraft.value
  } catch (error) {
    if (token !== draftRequestToken) return null
    pluginDraft.value = null
    pluginImportError.value = error?.message || '读取插件文件失败'
    return null
  }
}

export function clearPluginDraft() {
  draftRequestToken += 1
  pluginDraft.value = null
  pluginImportError.value = ''
}

// ========== 抽屉 / 运行弹窗 ==========
export function openPluginDrawer(tab = 'installed') {
  pluginTab.value = tab
  pluginImportError.value = ''
  showPluginDrawer.value = true
}

export function closePluginDrawer() {
  showPluginDrawer.value = false
  clearPluginDraft()
}

/**
 * 打开运行弹窗。
 * @param {{ uid?: string, targetIdx?: number|null, targetEl?: object|null, text?: string,
 *   draft?: boolean }} [options]
 */
export function openPluginRun({
  uid = '', targetIdx = null, targetEl = null, text = '', draft = false,
} = {}) {
  const candidate = uid ? findInstalledPlugin(uid) : null
  const requested = candidate && candidate.enabled !== false ? candidate : null
  pluginRunId.value = pluginUid(requested) || pluginUid(enabledPlugins.value[0]) || ''
  let index = targetIdx === null || targetIdx === undefined ? null : Number(targetIdx)
  if (!Number.isInteger(index) || index < 0) index = null
  let target = targetEl && typeof targetEl === 'object' ? targetEl : null
  if (!target && index !== null) target = data.value[index] ?? null
  if (index === null && target) {
    const found = data.value.indexOf(target)
    if (found >= 0) index = found
  }
  pluginRunTargetIdx.value = index
  pluginRunTargetEl.value = target
  pluginRunText.value = String(text ?? '')
  pluginRunDraft.value = Boolean(draft)
  showPluginRun.value = true
}

export function closePluginRun() {
  showPluginRun.value = false
  pluginRunTargetIdx.value = null
  pluginRunTargetEl.value = null
}

// ========== 运行 ==========
async function readPluginSource(uid) {
  const store = await getStore()
  if (!store) throw new Error('当前环境无法读取插件')
  const record = await store.getItem(PREFIX_DATA + uid)
  if (!record?.source) throw new Error('插件数据读取失败，请重新安装')
  return record.source
}

/** 读入口源码（提交市场等需要把本地包交给后端的地方） */
export function getPluginSource(uid) {
  return readPluginSource(uid)
}

// ========== 本地调试绑定 ==========
// FileSystemHandle 只能走结构化克隆进 IndexedDB；这里绕开 toStorable，不经过 JSON。

export async function loadDebugBindingRecord() {
  const store = await getStore()
  if (!store) return null
  try {
    return await store.getItem(PREFIX_DEBUG + 'binding')
  } catch {
    return null
  }
}

export async function saveDebugBindingRecord(record) {
  const store = await getStore()
  if (!store) return false
  try {
    await store.setItem(PREFIX_DEBUG + 'binding', record)
    return true
  } catch {
    return false
  }
}

export async function clearDebugBindingRecord() {
  const store = await getStore()
  if (!store) return false
  try {
    await store.removeItem(PREFIX_DEBUG + 'binding')
    return true
  } catch {
    return false
  }
}

/** 复选框等多选字段的值是数组；Vue 的深层响应式代理不能被 postMessage 结构化克隆，先转成纯数据 */
function clonePluginOptions(options) {
  if (!options || typeof options !== 'object') return {}
  try {
    return JSON.parse(JSON.stringify(options))
  } catch {
    return { ...options }
  }
}

/** 传给插件的纯数据；调色板让插件不必自己维护 § 颜色表 */
export function buildPluginInput(plugin, text, options) {
  return {
    text: String(text ?? ''),
    options: clonePluginOptions(options),
    palette: [...colorsStandard, ...colorsMaterial].map(color => ({
      code: color.code,
      hex: color.color,
      name: color.name,
    })),
    plugin: { id: plugin?.id || '', version: plugin?.version || '' },
  }
}

/**
 * 运行已安装插件并收口结果。
 * @param {string} uid
 * @param {object} input
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function runInstalledPlugin(uid, input, options = {}) {
  const plugin = findInstalledPlugin(uid)
  if (!plugin) throw new Error('插件不存在，可能已被卸载')
  const pluginUidValue = pluginUid(plugin)
  const source = await readPluginSource(pluginUidValue)
  const { commitStorage = true, ...runOptions } = options
  // 存储写入先挂起：结果没通过收口校验时不能留下副作用
  let pendingWrites = null
  const raw = await runPlugin(source, input, {
    ...runOptions,
    storage: loadPluginStorage(pluginUidValue),
    onStorageWrites: writes => { pendingWrites = writes },
  })
  const result = normalizeGeneratedResult(raw)
  if (commitStorage && pendingWrites) applyPluginStorageWrites(pluginUidValue, pendingWrites)
  return result
}

/**
 * 把生成结果写入元素条：有落点就替换该元素，否则追加。
 * 返回写入的元素数量。
 * @param {{ kind: 'text', text: string } | { kind: 'elements', elements: object[] }} result
 */
export function applyGeneration(result) {
  if (result.kind === 'elements') {
    for (const element of result.elements) {
      const issues = validateElement(element)
      if (issues.length) throw new Error(`生成的元素不合法：${issues[0].msg}`)
    }
  }
  const targetEl = pluginRunTargetEl.value
  const targetRequested = pluginRunTargetIdx.value !== null || targetEl !== null
  let targetIndex = -1
  if (targetRequested) {
    if (!targetEl) throw new Error(PLUGIN_RUN_TARGET_MISSING)
    targetIndex = data.value.indexOf(targetEl)
    if (targetIndex < 0) throw new Error(PLUGIN_RUN_TARGET_MISSING)
  }
  pushUndo()
  stopInlineEdit()
  let count = 1
  if (targetIndex >= 0) {
    if (result.kind === 'text') {
      // 保留元素对象本身，列表的稳定 key 与展开状态才不丢
      const element = data.value[targetIndex]
      for (const key of Object.keys(element)) delete element[key]
      element.text = result.text
      lastAddedEl.value = null
    } else {
      data.value.splice(targetIndex, 1, ...result.elements)
      lastAddedEl.value = result.elements[0] ?? null
      count = result.elements.length
    }
  } else if (result.kind === 'text') {
    const element = { text: result.text }
    data.value.push(element)
    lastAddedEl.value = element
  } else {
    data.value.push(...result.elements)
    lastAddedEl.value = result.elements[0] ?? null
    count = result.elements.length
  }
  triggerSave()
  return count
}

// ========== 更新 ==========
// 市场侧的检查更新在 useRawJsonPluginMarket.js：它要拿远端清单比对版本，
// 本模块只管本地插件，不引入任何网络请求。

export { compareVersions, buildDefaultOptions }
