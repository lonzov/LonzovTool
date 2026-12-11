/**
 * T显编辑器插件内核：清单校验、版本比较、沙箱执行与生成结果规整。
 *
 * 插件代码只进入独立 Worker 执行，不接触页面 DOM、编辑器状态与本地存储；
 * 宿主与插件之间只交换可结构化克隆的纯数据。本文件不依赖 Vue 与 DOM，
 * 便于单独验证。
 */

export const PLUGIN_API_VERSION = 1
export const PLUGIN_TIMEOUT_MS = 5000
export const PLUGIN_MAX_TEXT = 20000
export const PLUGIN_MAX_ELEMENTS = 100
export const PLUGIN_MAX_DISPLAY_MARKDOWN = 20000
export const PLUGIN_TAGS_MAX = 6
export const PLUGIN_TAG_MAX_LENGTH = 20
export const PLUGIN_CHANGELOG_MAX_BYTES = 5 * 1024

/** 开源声明档位：从封闭到开放，只作为清单字段，不生成额外声明文件 */
export const PLUGIN_LICENSES = [
  {
    value: 'closed',
    label: '未开放',
    description: '仅允许安装使用，不可修改或再分发。',
  },
  {
    value: 'no-modify',
    label: '禁止修改',
    description: '可原样使用和分发，不可修改源码，需保留作者署名。',
  },
  {
    value: 'metadata-open',
    label: '元数据开放',
    description: '名称、简介、图标不可修改，其余源码可修改、再分发，需署名。',
  },
  {
    value: 'open-attribution',
    label: '开放署名',
    description: '可自由使用、修改、再分发，需保留作者署名。',
  },
  {
    value: 'open',
    label: '完全开放',
    description: '可自由使用、修改、再分发，无需署名。',
  },
]
export const PLUGIN_LICENSE_MAP = Object.fromEntries(
  PLUGIN_LICENSES.map(item => [item.value, item]),
)
const LICENSE_VALUES = new Set(PLUGIN_LICENSES.map(item => item.value))

const ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/i
const VERSION_RE = /^\d{1,4}(\.\d{1,4}){0,3}$/
const FIELD_KEY_RE = /^[A-Za-z_][\w.-]{0,31}$/
const FIELD_TYPES = new Set(['text', 'textarea', 'number', 'color', 'select', 'switch'])
const MAX_FIELDS = 50
const MAX_SELECT_OPTIONS = 100
/** 这些键会碰到对象原型，不能作为参数键 */
const RESERVED_FIELD_KEYS = new Set(['__proto__', 'prototype', 'constructor'])
const SELECTOR_PREFIX = '@'

/** 三段式比较；缺失段按 0 处理，非数字段直接按 0，避免脏版本号抛错 */
export function compareVersions(a, b) {
  const parse = value => String(value ?? '').split('.').map(part => parseInt(part, 10) || 0)
  const left = parse(a)
  const right = parse(b)
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] || 0) - (right[i] || 0)
    if (diff !== 0) return diff > 0 ? 1 : -1
  }
  return 0
}

function normalizeFields(raw) {
  if (raw == null) return []
  if (!Array.isArray(raw)) throw new Error('fields 必须是数组')
  if (raw.length > MAX_FIELDS) throw new Error(`参数数量过多（上限 ${MAX_FIELDS} 个）`)
  const seen = new Set()
  return raw.map((field, index) => {
    const key = String(field?.key ?? '').trim()
    if (!FIELD_KEY_RE.test(key)) {
      throw new Error(`第 ${index + 1} 个参数缺少合法的 key`)
    }
    if (seen.has(key)) throw new Error(`参数 key 重复：${key}`)
    if (RESERVED_FIELD_KEYS.has(key)) throw new Error(`参数 key 不能使用保留字：${key}`)
    seen.add(key)
    if (field.type !== undefined && !FIELD_TYPES.has(field.type)) {
      throw new Error(`参数 ${key} 的类型 ${field.type} 不受支持`)
    }
    const type = field.type ?? 'text'
    const normalized = { key, type, label: String(field.label ?? key) }
    if (field.persist === true) normalized.persist = true
    if (field.placeholder) normalized.placeholder = String(field.placeholder)
    if (field.default !== undefined) normalized.default = field.default
    if (type === 'select') {
      const options = Array.isArray(field.options) ? field.options : []
      if (!options.length) throw new Error(`参数 ${key} 是下拉框但没有 options`)
      if (options.length > MAX_SELECT_OPTIONS) throw new Error(`参数 ${key} 的选项过多（上限 ${MAX_SELECT_OPTIONS} 个）`)
      normalized.options = options.map(option => (
        option && typeof option === 'object'
          ? { label: String(option.label ?? option.value ?? ''), value: option.value }
          : { label: String(option), value: option }
      ))
    }
    if (type === 'number') {
      if (field.min !== undefined && Number.isFinite(Number(field.min))) normalized.min = Number(field.min)
      if (field.max !== undefined && Number.isFinite(Number(field.max))) normalized.max = Number(field.max)
    }
    return normalized
  })
}

function normalizeArchivePath(value, label) {
  if (value === undefined || value === null || value === '') return ''
  if (typeof value !== 'string') throw new Error(`${label} 必须是相对路径`)
  const path = value.trim().replace(/^(?:\.\/)+/, '')
  if (
    !path
    || path.length > 200
    || path.startsWith('/')
    || path.includes('\\')
    || path.split('/').includes('..')
  ) {
    throw new Error(`${label} 必须是不含 .. 的相对路径`)
  }
  return path
}

function normalizeManifestChangelog(value) {
  const path = normalizeArchivePath(value, 'changelog')
  if (path && !path.endsWith('.md')) throw new Error('changelog 必须是 .md 文件')
  return path
}

function normalizeTags(raw) {
  if (raw == null) return []
  if (!Array.isArray(raw)) throw new Error('tags 必须是数组')
  const tags = []
  const seen = new Set()
  for (const value of raw) {
    const tag = String(value ?? '').trim()
    if (!tag) continue
    if (tag.length > PLUGIN_TAG_MAX_LENGTH) {
      throw new Error(`标签不能超过 ${PLUGIN_TAG_MAX_LENGTH} 个字符`)
    }
    if (!seen.has(tag)) {
      seen.add(tag)
      tags.push(tag)
    }
    if (tags.length > PLUGIN_TAGS_MAX) throw new Error(`标签最多 ${PLUGIN_TAGS_MAX} 个`)
  }
  return tags
}

/**
 * 校验并收口插件清单。只保留宿主认识的能力，不把未知字段带进存储。
 * @param {object} raw
 * @returns {{ id: string, name: string, version: string, apiVersion: number,
 *   author: string, description: string, category: string, tags: string[],
 *   fields: object[], entry?: string, license?: string, changelog?: string }}
 */
export function normalizeManifest(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('插件清单缺失或不是对象')
  }
  const id = String(raw.id ?? '').trim()
  if (!ID_RE.test(id)) throw new Error('插件 id 不合法（字母、数字、点、下划线、短横线）')
  const name = String(raw.name ?? '').trim()
  if (!name) throw new Error('插件缺少名称')
  const version = String(raw.version ?? '').trim()
  if (!VERSION_RE.test(version)) throw new Error('插件版本号不合法（例如 1.0.0）')
  const apiVersion = Number(raw.apiVersion ?? PLUGIN_API_VERSION)
  if (apiVersion !== PLUGIN_API_VERSION) {
    throw new Error(`插件要求 apiVersion ${raw.apiVersion ?? '?'}，当前仅支持 ${PLUGIN_API_VERSION}`)
  }
  let license = ''
  if (raw.license !== undefined && raw.license !== null && raw.license !== '') {
    license = String(raw.license)
    if (!LICENSE_VALUES.has(license)) throw new Error('license 不是支持的开源声明档位')
  }
  const manifest = {
    id,
    name,
    version,
    apiVersion,
    author: String(raw.author ?? '').trim(),
    description: String(raw.description ?? '').trim(),
    category: String(raw.category ?? '').trim(),
    tags: normalizeTags(raw.tags),
    fields: normalizeFields(raw.fields),
  }
  if (raw.textInput === false) manifest.textInput = false
  if (raw.entry) manifest.entry = normalizeArchivePath(raw.entry, 'entry')
  if (manifest.entry === 'manifest.json') throw new Error('entry 不能指向 manifest.json')
  if (license) manifest.license = license
  const changelog = normalizeManifestChangelog(raw.changelog)
  if (changelog) manifest.changelog = changelog
  return manifest
}

/** 插件包是单文件模块，不允许 import/export-from；同时挡住最常见的动态 import 联网入口 */
const IMPORT_RE = /(^|[^\w$])import\s*(?:\(|[\w*{])/m
const EXPORT_FROM_RE = /\bexport\s+[^;\n]*\bfrom\s*['"]/m

export function assertPluginSourceSafe(source) {
  const text = String(source ?? '')
  if (IMPORT_RE.test(text)) {
    throw new Error('插件源码不能使用 import（包括动态 import）；请把所有代码打进单个入口文件')
  }
  if (EXPORT_FROM_RE.test(text)) {
    throw new Error('插件源码不能使用 export ... from；请把所有代码打进单个入口文件')
  }
}

/** 参数默认值表，供表单初始化。缺省值按控件类型各自兜底，保证 input.options 始终有全部 key */
export function buildDefaultOptions(fields) {
  const options = {}
  for (const field of fields || []) {
    if (field.type === 'switch') {
      options[field.key] = field.default === true
    } else if (field.type === 'number') {
      options[field.key] = Number.isFinite(Number(field.default)) ? Number(field.default) : 0
    } else if (field.type === 'color') {
      options[field.key] = typeof field.default === 'string' && field.default ? field.default : '#FFFFFF'
    } else if (field.type === 'select') {
      const hasDefault = field.options.some(option => option.value === field.default)
      options[field.key] = hasDefault ? field.default : field.options[0].value
    } else {
      options[field.key] = field.default ?? ''
    }
  }
  return options
}

/**
 * 沙箱引导脚本。先摘掉与外部通信有关的全局能力，再导入插件源码。
 * 插件与引导脚本同处一个 Worker realm，因此这层只是提高门槛，不是安全边界 ——
 * 真正兜底的是「插件碰不到页面状态」与「超时即终止」。
 */
const WORKER_SOURCE = `
const BLOCKED_GLOBALS = [
  'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts',
  'Worker', 'SharedWorker', 'RTCPeerConnection', 'WebTransport', 'Notification',
]
// 遮蔽全局对象及原型链上的通信入口，至少让普通插件无法直接取回
let proto = self
while (proto && proto !== Object.prototype) {
  for (const key of BLOCKED_GLOBALS) {
    try {
      Object.defineProperty(proto, key, { value: undefined, configurable: false, writable: false })
    } catch { /* 个别实现不允许重定义，忽略 */ }
  }
  proto = Object.getPrototypeOf(proto)
}
const STORAGE_MAX_BYTES = 32 * 1024
const STORAGE_MAX_WRITES = 100
const STORAGE_KEY_RE = /^[A-Za-z_][\\w.-]{0,31}$/
const STORAGE_RESERVED = new Set(['__proto__', 'prototype', 'constructor'])

function storageKey(key) {
  if (typeof key !== 'string' || !STORAGE_KEY_RE.test(key) || STORAGE_RESERVED.has(key)) {
    throw new Error('storage key 不合法')
  }
  return key
}

function storageValue(value) {
  let encoded = ''
  try { encoded = JSON.stringify(value) } catch { throw new Error('storage 值不能序列化') }
  if (typeof encoded !== 'string' || new TextEncoder().encode(encoded).length > STORAGE_MAX_BYTES) {
    throw new Error('storage 值超过 32 KB')
  }
  return value
}

self.onmessage = async (event) => {
  const { source, input, storage: stored } = event.data || {}
  let url = ''
  const writes = []
  try {
    const values = Object.assign(Object.create(null), stored || {})
    input.storage = {
      get(key) {
        return values[storageKey(key)]
      },
      set(key, value) {
        const safeKey = storageKey(key)
        const safeValue = storageValue(value)
        if (writes.length >= STORAGE_MAX_WRITES) throw new Error('storage 写入次数过多')
        values[safeKey] = safeValue
        writes.push({ op: 'set', key: safeKey, value: safeValue })
      },
      remove(key) {
        const safeKey = storageKey(key)
        delete values[safeKey]
        if (writes.length < STORAGE_MAX_WRITES) writes.push({ op: 'remove', key: safeKey })
      },
    }
    url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
    const mod = await import(url)
    const plugin = mod && mod.default ? mod.default : mod
    const generate = plugin && typeof plugin.generate === 'function'
      ? plugin.generate.bind(plugin)
      : (mod && typeof mod.generate === 'function' ? mod.generate : null)
    if (!generate) throw new Error('插件没有导出 generate 函数')
    const result = await generate(input)
    self.postMessage({ ok: true, result, storageWrites: writes })
  } catch (error) {
    self.postMessage({ ok: false, error: (error && error.message) || String(error) })
  } finally {
    if (url) { try { URL.revokeObjectURL(url) } catch { /* ignore */ } }
  }
}
`

/**
 * 在独立 Worker 中运行插件。每次调用新建一个 Worker，结束即销毁。
 * @param {string} source 插件入口源码
 * @param {object} input 传给 generate 的纯数据
 * @param {{ timeoutMs?: number, signal?: AbortSignal }} [options]
 * @returns {Promise<object>} 插件原始返回值，需再经 normalizeGeneratedResult 收口
 */
export function runPlugin(source, input, { timeoutMs = PLUGIN_TIMEOUT_MS, signal, storage = {}, onStorageWrites } = {}) {
  try {
    assertPluginSourceSafe(source)
  } catch (error) {
    return Promise.reject(error)
  }
  return new Promise((resolve, reject) => {
    if (typeof Worker === 'undefined' || typeof Blob === 'undefined') {
      reject(new Error('当前环境不支持运行插件'))
      return
    }
    let worker = null
    let bootUrl = ''
    let timer = null
    let settled = false

    const finish = (settle, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener?.('abort', onAbort)
      try { worker?.terminate() } catch { /* ignore */ }
      worker = null
      if (bootUrl) {
        try { URL.revokeObjectURL(bootUrl) } catch { /* ignore */ }
      }
      settle(value)
    }
    const onAbort = () => finish(reject, new Error('已取消'))

    if (signal?.aborted) {
      finish(reject, new Error('已取消'))
      return
    }
    try {
      bootUrl = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' }))
      worker = new Worker(bootUrl, { type: 'module' })
    } catch (error) {
      finish(reject, new Error(`插件沙箱启动失败：${error?.message ?? error}`))
      return
    }
    worker.onmessage = (event) => {
      const data = event.data || {}
      if (data.ok) {
        try { onStorageWrites?.(data.storageWrites) } catch { /* 持久化失败不影响结果 */ }
        finish(resolve, data.result)
      } else {
        finish(reject, new Error(data.error || '插件运行失败'))
      }
    }
    worker.onerror = (event) => {
      finish(reject, new Error(event?.message || '插件运行出错'))
    }
    timer = setTimeout(() => {
      finish(reject, new Error(`插件运行超时（超过 ${Math.round(timeoutMs / 1000)} 秒）`))
    }, timeoutMs)
    signal?.addEventListener?.('abort', onAbort, { once: true })
    worker.postMessage({ source, input, storage })
  })
}

/** 与游戏一致的优先级：translate > text > score > selector */
function normalizeElement(raw, depth) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('生成结果里含有非对象元素')
  }
  if (depth > 3) throw new Error('生成结果嵌套过深（with.rawtext 最多 3 层）')
  if (typeof raw.translate === 'string') {
    if (!raw.translate) throw new Error('translate 不能为空')
    const element = { translate: raw.translate }
    if (Array.isArray(raw.with)) {
      element.with = raw.with.map(value => String(value ?? ''))
    } else if (raw.with && Array.isArray(raw.with.rawtext)) {
      element.with = { rawtext: raw.with.rawtext.map(child => normalizeElement(child, depth + 1)) }
    }
    return element
  }
  if (typeof raw.text === 'string') {
    if (!raw.text) throw new Error('文本元素不能是空串')
    if (raw.text.length > PLUGIN_MAX_TEXT) throw new Error(`单个文本元素超过 ${PLUGIN_MAX_TEXT} 字`)
    return { text: raw.text }
  }
  if (raw.score && typeof raw.score === 'object' && !Array.isArray(raw.score)) {
    const objective = String(raw.score.objective ?? '')
    if (!objective) throw new Error('score 缺少 objective')
    return { score: { name: String(raw.score.name ?? '@s'), objective } }
  }
  if (typeof raw.selector === 'string') {
    if (!raw.selector.startsWith(SELECTOR_PREFIX)) throw new Error(`选择器需要以 @ 开头：${raw.selector}`)
    return { selector: raw.selector }
  }
  throw new Error('生成的元素缺少 text / translate / score / selector 之一')
}

/**
 * 收口插件返回值：接受 { text }、{ elements }，以及纯展示插件的
 * { display: { markdown } }。Markdown 由宿主渲染，插件不直接产出 HTML。
 * @param {object} raw
 * @returns {{ kind: 'text', text: string }
 *   | { kind: 'elements', elements: object[] }
 *   | { kind: 'display', markdown: string }}
 */
export function normalizeGeneratedResult(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('插件没有返回结果')
  }
  if (raw.text !== undefined) {
    const text = String(raw.text ?? '')
    if (!text) throw new Error('插件返回了空文本')
    if (text.length > PLUGIN_MAX_TEXT) {
      throw new Error(`插件输出的文本过长（上限 ${PLUGIN_MAX_TEXT} 字）`)
    }
    return { kind: 'text', text }
  }
  if (raw.elements !== undefined) {
    if (!Array.isArray(raw.elements)) throw new Error('elements 必须是数组')
    if (raw.elements.length === 0) throw new Error('插件没有生成任何元素')
    if (raw.elements.length > PLUGIN_MAX_ELEMENTS) {
      throw new Error(`一次最多生成 ${PLUGIN_MAX_ELEMENTS} 个元素`)
    }
    return { kind: 'elements', elements: raw.elements.map(element => normalizeElement(element, 0)) }
  }
  if (raw.display !== undefined) {
    if (!raw.display || typeof raw.display !== 'object' || Array.isArray(raw.display)) {
      throw new Error('display 必须是对象')
    }
    const markdown = String(raw.display.markdown ?? '')
    if (!markdown.trim()) throw new Error('展示内容不能为空')
    if (markdown.length > PLUGIN_MAX_DISPLAY_MARKDOWN) {
      throw new Error(`展示内容过长（上限 ${PLUGIN_MAX_DISPLAY_MARKDOWN} 字）`)
    }
    return { kind: 'display', markdown }
  }
  throw new Error('插件需返回 { text }、{ elements } 或 { display: { markdown } }')
}
