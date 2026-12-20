import { computed, ref } from 'vue'
import { parsePluginFile, parsePluginSource } from '../utils/pluginPackage.js'
import {
  buildDefaultOptions, compareVersions, normalizeGeneratedResult, runPlugin,
} from '../utils/pluginRuntime.js'
import { SAMPLE_PLUGIN_SOURCE } from '../utils/samplePlugin.js'
import { applyPluginStorageWrites, loadPluginStorage } from '../utils/pluginPersistence.js'
import {
  colorsMaterial, colorsStandard, data, lastAddedEl, pushUndo, stopInlineEdit, triggerSave,
  validateElement,
} from './useRawJsonEditor.js'

/**
 * T显编辑器 · 插件（模块级单例）
 *
 * 插件包存在 IndexedDB：meta:<id> 是列表用的清单，data:<id> 是入口源码。
 * 列表只读 meta:*，运行时才按 id 取源码 —— 源码体积远大于清单，不能随列表一起反序列化。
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
/** 上限防止本地存储被无限插件占满；正常使用远达不到 */
export const MAX_INSTALLED_PLUGINS = 100

/** 本地导入用 manifest.id；市场安装用 uid/plugin-id，避免不同作者的插件同名覆盖 */
export function pluginIdentity(plugin) {
  return plugin?.identity || plugin?.id || ''
}

/** 市场安装的插件带完整 plugin_key（marketKey），本地导入为空 */
export function isMarketInstalledPlugin(plugin) {
  return Boolean(plugin?.marketKey)
}

// ========== 状态 ==========
export const pluginList = ref([])
export const pluginLoading = ref(false)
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
/** 运行结果的落点：数字表示替换该下标的元素，null 表示追加到末尾 */
export const pluginRunTargetIdx = ref(null)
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
  return metas.filter(Boolean)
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
  const channel = getListChannel()
  if (!channel || listListenerAttached) return
  listListenerAttached = true
  channel.addEventListener('message', event => {
    if (event.data?.type === 'changed') initPluginStore()
  })
}

// ========== 生命周期 ==========
export async function initPluginStore() {
  if (import.meta.env.SSR) return
  pluginLoading.value = true
  try {
    const store = await getStore()
    if (!store) return
    pluginList.value = (await loadMetas(store))
      .map(meta => ({ ...meta, identity: meta.identity || meta.id }))
      .sort((a, b) => (b.installedAt || 0) - (a.installedAt || 0))
    watchPluginListChanges()
  } catch { /* 读取失败按「未安装任何插件」处理 */ } finally {
    pluginLoading.value = false
  }
}

// ========== 查询 ==========
export function findInstalledPlugin(idOrIdentity) {
  const key = String(idOrIdentity ?? '')
  if (!key) return null
  const byIdentity = pluginList.value.find(plugin => pluginIdentity(plugin) === key)
  if (byIdentity) return byIdentity
  // 只有 id 唯一命中时才回退：本地与市场插件可能共用 plugin_id，不能靠顺序猜
  const byId = pluginList.value.filter(plugin => plugin.id === key)
  return byId.length === 1 ? byId[0] : null
}

// ========== 安装 / 卸载 ==========
/**
 * 安装或覆盖插件。
 * 同 id 已存在且未显式覆盖时返回 { needsConfirm: true }，由界面决定是否提示。
 * @param {{ manifest: object, source: string, iconUrl?: string, fileName?: string, bytes?: number }} draft
 * @param {{ overwrite?: boolean, identity?: string, marketKey?: string, preserveOrder?: boolean }} [options]
 */
export async function installPlugin(draft, { overwrite = false, identity = '', marketKey = '', preserveOrder = false } = {}) {
  if (!draft?.manifest || !draft.source) throw new Error('插件数据不完整')
  const store = await getStore()
  if (!store) throw new Error('当前环境不支持本地存储，无法安装插件')
  const localId = draft.manifest.id
  const installedIdentity = identity || localId
  const existing = findInstalledPlugin(installedIdentity)
  if (existing && !overwrite) return { needsConfirm: true, existing }
  if (!existing && pluginList.value.length >= MAX_INSTALLED_PLUGINS) {
    throw new Error(`已安装插件过多（上限 ${MAX_INSTALLED_PLUGINS} 个），请先卸载不再使用的插件`)
  }
  // 旧版市场插件没有完整身份：首次从市场更新时把旧记录替换掉，避免同 id 出现两份
  const legacy = installedIdentity !== localId
    ? pluginList.value.find(item => item.id === localId && !item.marketKey && pluginIdentity(item) === localId)
    : null
  const previous = existing || legacy
  const keepPlace = preserveOrder && Boolean(previous) && pluginIdentity(previous) === installedIdentity

  const meta = toStorable({
    ...draft.manifest,
    identity: installedIdentity,
    marketKey: marketKey || '',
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
      previousSource = await store.getItem(PREFIX_DATA + pluginIdentity(previous))
    } catch { /* 旧数据读不到就按无备份处理 */ }
  }
  try {
    // 先写源码再写清单：meta 出现在列表里就代表源码一定可读
    await store.setItem(PREFIX_DATA + installedIdentity, { source: draft.source })
    await store.setItem(PREFIX_META + installedIdentity, meta)
  } catch (error) {
    try {
      if (previous) {
        // 覆盖安装写 meta 失败时恢复旧版本，不能因为一次升级把原插件删掉
        if (previousSource) await store.setItem(PREFIX_DATA + installedIdentity, previousSource)
        await store.setItem(PREFIX_META + installedIdentity, toStorable(previous))
      } else {
        await store.removeItem(PREFIX_DATA + installedIdentity)
        await store.removeItem(PREFIX_META + installedIdentity)
      }
    } catch { /* ignore */ }
    throw new Error(describeStorageError(error), { cause: error })
  }
  if (keepPlace) {
    const index = pluginList.value.findIndex(item => pluginIdentity(item) === installedIdentity)
    if (index >= 0) {
      const next = pluginList.value.slice()
      next.splice(index, 1, meta)
      pluginList.value = next
    } else {
      pluginList.value = [meta, ...pluginList.value]
    }
  } else {
    pluginList.value = [meta, ...pluginList.value.filter(item => (
      pluginIdentity(item) !== installedIdentity
      && (!legacy || pluginIdentity(item) !== pluginIdentity(legacy))
    ))]
  }
  if (legacy) {
    try {
      await store.removeItem(PREFIX_DATA + pluginIdentity(legacy))
      await store.removeItem(PREFIX_META + pluginIdentity(legacy))
    } catch { /* 新记录已落盘，旧键清理失败不影响运行 */ }
  }
  broadcastPluginListChange()
  return { meta }
}

export async function uninstallPlugin(id) {
  const target = findInstalledPlugin(id)
  if (!target) return false
  const identity = pluginIdentity(target)
  pluginList.value = pluginList.value.filter(plugin => pluginIdentity(plugin) !== identity)
  if (pluginRunId.value === identity) pluginRunId.value = pluginIdentity(enabledPlugins.value[0])
  let persisted = true
  try {
    const store = await getStore()
    if (store) {
      await store.removeItem(PREFIX_META + identity)
      await store.removeItem(PREFIX_DATA + identity)
    }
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
    if (store) await store.setItem(PREFIX_META + pluginIdentity(target), meta)
  } catch { persisted = false }
  if (!persisted) pluginList.value.splice(index, 1, previous)
  broadcastPluginListChange()
  return persisted
}

/** 内置示例插件：让没有现成包的用户也能立刻试跑一次 */
export async function installSamplePlugin() {
  const draft = parsePluginSource(SAMPLE_PLUGIN_SOURCE, 'sample-gradient.js')
  return installPlugin(draft, { overwrite: true })
}

// ========== 导入草稿 ==========
export async function setPluginDraftFromFile(file) {
  pluginImportError.value = ''
  try {
    pluginDraft.value = await parsePluginFile(file)
    return pluginDraft.value
  } catch (error) {
    pluginDraft.value = null
    pluginImportError.value = error?.message || '读取插件文件失败'
    return null
  }
}

export function clearPluginDraft() {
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
 * @param {{ pluginId?: string, targetIdx?: number|null, text?: string, draft?: boolean }} [options]
 */
export function openPluginRun({ pluginId = '', targetIdx = null, text = '', draft = false } = {}) {
  const candidate = pluginId ? findInstalledPlugin(pluginId) : null
  const requested = candidate && candidate.enabled !== false ? candidate : null
  pluginRunId.value = pluginIdentity(requested) || pluginIdentity(enabledPlugins.value[0]) || ''
  pluginRunTargetIdx.value = targetIdx === null || targetIdx === undefined ? null : Number(targetIdx)
  pluginRunText.value = String(text ?? '')
  pluginRunDraft.value = Boolean(draft)
  showPluginRun.value = true
}

export function closePluginRun() {
  showPluginRun.value = false
}

// ========== 运行 ==========
async function readPluginSource(identity) {
  const store = await getStore()
  if (!store) throw new Error('当前环境无法读取插件')
  const record = await store.getItem(PREFIX_DATA + identity)
  if (!record?.source) throw new Error('插件数据读取失败，请重新安装')
  return record.source
}

/** 读入口源码（提交市场等需要把本地包交给后端的地方） */
export function getPluginSource(id) {
  return readPluginSource(id)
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
 * @param {string} id
 * @param {object} input
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function runInstalledPlugin(id, input, options = {}) {
  const plugin = findInstalledPlugin(id)
  if (!plugin) throw new Error('插件不存在，可能已被卸载')
  const identity = pluginIdentity(plugin)
  const source = await readPluginSource(identity)
  const { commitStorage = true, ...runOptions } = options
  // 存储写入先挂起：结果没通过收口校验时不能留下副作用
  let pendingWrites = null
  const raw = await runPlugin(source, input, {
    ...runOptions,
    storage: loadPluginStorage(identity),
    onStorageWrites: writes => { pendingWrites = writes },
  })
  const result = normalizeGeneratedResult(raw)
  if (commitStorage && pendingWrites) applyPluginStorageWrites(identity, pendingWrites)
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
  const target = pluginRunTargetIdx.value
  pushUndo()
  stopInlineEdit()
  let count = 1
  if (target !== null && target >= 0 && target < data.value.length) {
    if (result.kind === 'text') {
      // 保留元素对象本身，列表的稳定 key 与展开状态才不丢
      const element = data.value[target]
      for (const key of Object.keys(element)) delete element[key]
      element.text = result.text
      lastAddedEl.value = null
    } else {
      data.value.splice(target, 1, ...result.elements)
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
