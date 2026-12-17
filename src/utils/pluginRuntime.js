/**
 * T显编辑器插件内核：清单校验、版本比较、沙箱执行与生成结果规整。
 *
 * 插件代码在 hidden sandbox iframe 内的 Worker 中执行。iframe 不带 allow-same-origin，
 * 处于 opaque origin：caches / indexedDB / localStorage / BroadcastChannel 一律不可达；
 * iframe 文档头的 CSP 再阻断网络出口。宿主与沙箱之间只交换可结构化克隆的纯数据。
 * 本文件不依赖 Vue，便于单独验证。
 */

export const PLUGIN_API_VERSION = 1
export const PLUGIN_TIMEOUT_MS = 5000
export const PLUGIN_MAX_TEXT = 20000
export const PLUGIN_MAX_ELEMENTS = 100
export const PLUGIN_MAX_DISPLAY_MARKDOWN = 20000
export const PLUGIN_MAX_OUTPUT_CHARS = 100000
export const PLUGIN_MAX_RESULT_BYTES = 1024 * 1024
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
const FIELD_TYPES = new Set(['text', 'textarea', 'number', 'color', 'select', 'switch', 'checkbox'])
const CHECKBOX_STYLES = new Set(['check', 'circle', 'rounded'])
const MAX_FIELDS = 50
const MAX_SELECT_OPTIONS = 100
const MAX_NAME_LENGTH = 80
const MAX_AUTHOR_LENGTH = 80
const MAX_DESCRIPTION_LENGTH = 4000
const MAX_CATEGORY_LENGTH = 40
const MAX_FIELD_LABEL_LENGTH = 80
const MAX_FIELD_PLACEHOLDER_LENGTH = 200
const MAX_OPTION_LABEL_LENGTH = 80
const MAX_ERROR_CHARS = 300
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
    const label = String(field.label ?? key)
    if (label.length > MAX_FIELD_LABEL_LENGTH) {
      throw new Error(`参数 ${key} 的 label 不能超过 ${MAX_FIELD_LABEL_LENGTH} 个字符`)
    }
    const normalized = { key, type, label }
    if (field.persist === true) normalized.persist = true
    if (field.placeholder) {
      const placeholder = String(field.placeholder)
      if (placeholder.length > MAX_FIELD_PLACEHOLDER_LENGTH) {
        throw new Error(`参数 ${key} 的 placeholder 不能超过 ${MAX_FIELD_PLACEHOLDER_LENGTH} 个字符`)
      }
      normalized.placeholder = placeholder
    }
    if (field.default !== undefined) normalized.default = field.default
    if (type === 'select') {
      const options = Array.isArray(field.options) ? field.options : []
      if (!options.length) throw new Error(`参数 ${key} 是下拉框但没有 options`)
      if (options.length > MAX_SELECT_OPTIONS) throw new Error(`参数 ${key} 的选项过多（上限 ${MAX_SELECT_OPTIONS} 个）`)
      normalized.options = options.map(option => {
        const label = option && typeof option === 'object'
          ? String(option.label ?? option.value ?? '')
          : String(option)
        if (label.length > MAX_OPTION_LABEL_LENGTH) {
          throw new Error(`参数 ${key} 的选项 label 不能超过 ${MAX_OPTION_LABEL_LENGTH} 个字符`)
        }
        return option && typeof option === 'object'
          ? { label, value: option.value }
          : { label, value: option }
      })
    }
    if (type === 'checkbox') {
      normalizeCheckboxField(field, key, normalized)
    }
    if (type === 'number') {
      if (field.min !== undefined && Number.isFinite(Number(field.min))) normalized.min = Number(field.min)
      if (field.max !== undefined && Number.isFinite(Number(field.max))) normalized.max = Number(field.max)
    }
    return normalized
  })
}

function isChoiceScalar(value) {
  return typeof value === 'string'
    || typeof value === 'boolean'
    || (typeof value === 'number' && Number.isFinite(value))
}

function readCheckboxBound(field, key, name) {
  if (field[name] === undefined || field[name] === null) return undefined
  if (typeof field[name] !== 'number' || !Number.isInteger(field[name])) {
    throw new Error(`参数 ${key} 的 ${name} 必须是整数`)
  }
  return field[name]
}

/**
 * 选择控件（checkbox）：对号勾选、圆形（Radio 外观）、圆角矩形（Radio Button 外观）。
 * 三种样式都支持单选与多选，`multiple` 缺省为 false（单选）。
 */
function normalizeCheckboxField(field, key, normalized) {
  const rawStyle = field.style
  const style = rawStyle === undefined || rawStyle === null || rawStyle === '' ? 'check' : rawStyle
  if (!CHECKBOX_STYLES.has(style)) {
    throw new Error(`参数 ${key} 的 style 必须是 check、circle 或 rounded`)
  }
  if (field.multiple !== undefined && typeof field.multiple !== 'boolean') {
    throw new Error(`参数 ${key} 的 multiple 必须是布尔值`)
  }
  const multiple = field.multiple === undefined ? false : field.multiple
  const options = Array.isArray(field.options) ? field.options : []
  if (!options.length) throw new Error(`参数 ${key} 是选择控件但没有 options`)
  if (options.length > MAX_SELECT_OPTIONS) {
    throw new Error(`参数 ${key} 的选项过多（上限 ${MAX_SELECT_OPTIONS} 个）`)
  }
  const seenValues = new Set()
  normalized.options = options.map(option => {
    const isObject = option !== null && typeof option === 'object' && !Array.isArray(option)
    const value = isObject ? option.value : option
    if (!isChoiceScalar(value)) {
      throw new Error(`参数 ${key} 的选项 value 只能是字符串、数字或布尔值`)
    }
    if (seenValues.has(value)) {
      throw new Error(`参数 ${key} 的选项 value 不能重复：${String(value)}`)
    }
    seenValues.add(value)
    const labelSource = isObject ? (option.label ?? value) : option
    const optionLabel = String(labelSource ?? '').trim()
    if (optionLabel.length > MAX_OPTION_LABEL_LENGTH) {
      throw new Error(`参数 ${key} 的选项 label 不能超过 ${MAX_OPTION_LABEL_LENGTH} 个字符`)
    }
    const normalizedOption = { label: optionLabel, value }
    if (isObject && option.exclusive !== undefined) {
      if (typeof option.exclusive !== 'boolean') {
        throw new Error(`参数 ${key} 的选项 exclusive 必须是布尔值`)
      }
      if (option.exclusive) normalizedOption.exclusive = true
    }
    return normalizedOption
  })

  const minValue = readCheckboxBound(field, key, 'min')
  const maxValue = readCheckboxBound(field, key, 'max')
  let min
  let max
  if (multiple) {
    min = minValue === undefined ? 0 : minValue
    max = maxValue === undefined ? options.length : maxValue
    if (min < 0 || min > options.length) {
      throw new Error(`参数 ${key} 的 min 必须在 0 到 ${options.length} 之间`)
    }
    if (max < 1 || max > options.length) {
      throw new Error(`参数 ${key} 的 max 必须在 1 到 ${options.length} 之间`)
    }
    if (min > max) throw new Error(`参数 ${key} 的 min 不能大于 max`)
  } else {
    min = minValue === undefined ? 0 : minValue
    max = maxValue === undefined ? 1 : maxValue
    if (min !== 0 && min !== 1) throw new Error(`参数 ${key} 的 min 只能是 0 或 1`)
    if (max !== 1) throw new Error(`参数 ${key} 的 max 只能是 1`)
  }
  normalized.style = style
  normalized.multiple = multiple
  normalized.min = min
  normalized.max = max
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
  if (name.length > MAX_NAME_LENGTH) throw new Error(`插件名称不能超过 ${MAX_NAME_LENGTH} 个字符`)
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
  const author = String(raw.author ?? '').trim()
  if (author.length > MAX_AUTHOR_LENGTH) {
    throw new Error(`作者名不能超过 ${MAX_AUTHOR_LENGTH} 个字符`)
  }
  const description = String(raw.description ?? '').trim()
  if (description.length > MAX_DESCRIPTION_LENGTH) {
    throw new Error(`插件简介不能超过 ${MAX_DESCRIPTION_LENGTH} 个字符`)
  }
  const category = String(raw.category ?? '').trim()
  if (category.length > MAX_CATEGORY_LENGTH) {
    throw new Error(`插件分类不能超过 ${MAX_CATEGORY_LENGTH} 个字符`)
  }
  const manifest = {
    id,
    name,
    version,
    apiVersion,
    author,
    description,
    category,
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

/**
 * 保留导出仅为兼容既有调用点。插件执行边界由 sandbox iframe 的 opaque origin 与 CSP 承担，
 * 源码文本不做静态过滤：正则既会误杀 important 这类合法词，也挡不住注释插空的 import。
 */
export function assertPluginSourceSafe() {}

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
    } else if (field.type === 'checkbox') {
      options[field.key] = normalizeCheckboxSelection(field, field.default)
    } else {
      options[field.key] = field.default ?? ''
    }
  }
  return options
}

/**
 * 把任意来源（default / 持久化）的选择值收口为合法形态：
 * 单选返回选项 value 或 null，多选返回选项 value 数组。
 * 多选只保留存在于 options 的值并去重；选了互斥项时只留第一个互斥项；超过上限时截断。
 */
export function normalizeCheckboxSelection(field, raw) {
  const options = Array.isArray(field?.options) ? field.options : []
  const findOption = value => options.find(option => option.value === value)
  if (field?.multiple !== true) {
    if (raw === null || raw === undefined || typeof raw === 'object') return null
    return findOption(raw) ? raw : null
  }
  const picked = []
  for (const value of Array.isArray(raw) ? raw : []) {
    if (!findOption(value) || picked.includes(value)) continue
    picked.push(value)
  }
  const exclusive = picked.find(value => findOption(value)?.exclusive === true)
  if (exclusive !== undefined) return [exclusive]
  const limit = Number.isInteger(field.max) ? field.max : options.length
  return picked.slice(0, Math.max(0, limit))
}

/** 选择控件的数量校验；返回空串表示当前选择满足 min/max。 */
export function checkboxSelectionError(field, value) {
  if (!field || field.type !== 'checkbox') return ''
  let count
  if (field.multiple === true) {
    count = Array.isArray(value) ? value.length : 0
  } else {
    count = value === null || value === undefined ? 0 : 1
  }
  const min = Number.isInteger(field.min) ? field.min : 0
  const max = Number.isInteger(field.max)
    ? field.max
    : (field.multiple === true ? (Array.isArray(field.options) ? field.options.length : 0) : 1)
  if (count < min) return `至少选择 ${min} 项`
  if (count > max) return `最多选择 ${max} 项`
  return ''
}

/**
 * 沙箱 Worker 引导脚本。先摘掉网络、存储与跨标签页能力的全局入口，再导入插件源码。
 * 与插件同处一个 realm，这层只是提高门槛（opaque origin 与 iframe CSP 才是边界），
 * 目的只是让「读码层面」的误用先失败，避免插件把宿主当作能力代理。
 */
const WORKER_SOURCE = `
const BLOCKED_GLOBALS = [
  'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts',
  'Worker', 'SharedWorker', 'RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport',
  'Notification', 'navigator', 'caches', 'indexedDB', 'BroadcastChannel', 'close',
]
let proto = self
while (proto && proto !== Object.prototype) {
  for (const key of BLOCKED_GLOBALS) {
    try {
      Object.defineProperty(proto, key, { value: undefined, configurable: false, writable: false })
    } catch { /* 个别实现不允许重定义，忽略 */ }
  }
  proto = Object.getPrototypeOf(proto)
}

// 插件代码在 generate 前后可能改写全局函数，宿主侧逻辑一律用引导阶段捕获的原生引用
const stringify = JSON.stringify
const parse = JSON.parse
const assign = Object.assign
const stringSlice = String.prototype.slice
const encodeBytes = TextEncoder.prototype.encode.bind(new TextEncoder())
const post = self.postMessage.bind(self)
const createUrl = URL.createObjectURL.bind(URL)
const revokeUrl = URL.revokeObjectURL.bind(URL)
const MAX_RESULT_BYTES = ${PLUGIN_MAX_RESULT_BYTES}
const MAX_ERROR_CHARS = ${MAX_ERROR_CHARS}
const STORAGE_MAX_BYTES = 32 * 1024
const STORAGE_MAX_WRITES = 100
const STORAGE_KEY_RE = /^[A-Za-z_][\\w.-]{0,31}$/
const STORAGE_RESERVED = new Set(['__proto__', 'prototype', 'constructor'])

function describeError(error) {
  let message = ''
  try {
    message = error && typeof error.message === 'string' ? error.message : String(error)
  } catch {
    message = '插件运行出错'
  }
  if (!message) message = '插件运行失败'
  return stringSlice.call(message, 0, MAX_ERROR_CHARS)
}

function storageKey(key) {
  if (typeof key !== 'string' || !STORAGE_KEY_RE.test(key) || STORAGE_RESERVED.has(key)) {
    throw new Error('storage key 不合法')
  }
  return key
}

function storageValue(value) {
  let encoded = ''
  try { encoded = stringify(value) } catch { throw new Error('storage 值不能序列化') }
  if (typeof encoded !== 'string' || encodeBytes(encoded).length > STORAGE_MAX_BYTES) {
    throw new Error('storage 值超过 32 KB')
  }
  return value
}

self.onmessage = async (event) => {
  const message = event.data || {}
  const source = message.source
  const rawInput = message.input
  const stored = message.storage
  let url = ''
  const writes = []
  try {
    const values = assign(Object.create(null), stored || {})
    const input = assign({}, rawInput && typeof rawInput === 'object' ? rawInput : {})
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
    url = createUrl(new Blob([String(source ?? '')], { type: 'text/javascript' }))
    const mod = await import(url)
    const plugin = mod && mod.default ? mod.default : mod
    const generate = plugin && typeof plugin.generate === 'function'
      ? plugin.generate.bind(plugin)
      : (mod && typeof mod.generate === 'function' ? mod.generate : null)
    if (!generate) throw new Error('插件没有导出 generate 函数')
    const result = await generate(input)
    // 先按 JSON 往返收口：既保证可结构化克隆，也丢掉 getter/原型，宿主只拿到纯数据
    const serialized = stringify(result)
    if (typeof serialized !== 'string') throw new Error('插件返回值不是可序列化的纯数据')
    if (encodeBytes(serialized).length > MAX_RESULT_BYTES) {
      throw new Error('插件返回值超过 1 MB')
    }
    post({ ok: true, result: parse(serialized), storageWrites: writes.slice(0, STORAGE_MAX_WRITES) })
  } catch (error) {
    post({ ok: false, error: describeError(error) })
  } finally {
    if (url) { try { revokeUrl(url) } catch { /* ignore */ } }
  }
}
`

const SANDBOX_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' blob:",
  "worker-src blob:",
  "connect-src 'none'",
  "img-src 'none'",
  "style-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

/**
 * 把值嵌进内联脚本的字符串字面量。JSON 不转义 `<`，而源码里一旦出现 </script>
 * 会提前闭合脚本块，因此统一改用 \\u003c。
 * @param {string} value
 * @returns {string}
 */
function toScriptLiteral(value) {
  return JSON.stringify(String(value ?? '')).replace(/</g, '\\u003c')
}

function createToken() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID()
    }
  } catch { /* 非安全上下文可能没有 randomUUID */ }
  return `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`
}

/**
 * 构造 opaque origin 沙箱文档：CSP 断网，bootstrap 只做一次 run 的收发转发，
 * 插件 worker 在 iframe 内创建，父页面永远拿不到它的直接引用。
 * @param {string} token 本次运行的随机标识，bootstrap 用它过滤 host 消息并回传
 * @returns {string} iframe 的 srcdoc
 */
export function buildSandboxDocument(token) {
  const bootstrap = `(function () {
  'use strict'
  var TOKEN = ${toScriptLiteral(token)};
  var WORKER_SOURCE = ${toScriptLiteral(WORKER_SOURCE)};
  var MAX_RESULT_BYTES = ${PLUGIN_MAX_RESULT_BYTES};
  var MAX_ERROR_CHARS = ${MAX_ERROR_CHARS};
  var workers = Object.create(null);

  function send(message) {
    try { window.parent.postMessage(message, '*') } catch (error) { /* 宿主已销毁 */ }
  }
  function sendError(token, message) {
    var text = typeof message === 'string' && message ? message : '插件运行失败'
    send({ type: 'error', token: token, error: text.slice(0, MAX_ERROR_CHARS) })
  }
  function stop(token) {
    var entry = workers[token]
    if (!entry) return
    delete workers[token]
    try { entry.worker.terminate() } catch (error) { /* ignore */ }
    try { URL.revokeObjectURL(entry.url) } catch (error) { /* ignore */ }
  }
  // worker 与宿主之间的唯一通道：先做尺寸与形状检查，再原样转发，避免直传克隆炸弹
  function forward(token, data) {
    if (!data || typeof data !== 'object') return
    if (typeof data.ok !== 'boolean') return
    var serialized
    try { serialized = JSON.stringify(data) } catch (error) {
      stop(token)
      sendError(token, '插件返回值不是可序列化的纯数据')
      return
    }
    if (typeof serialized !== 'string' || serialized.length > MAX_RESULT_BYTES) {
      stop(token)
      sendError(token, '插件返回值超过 1 MB')
      return
    }
    var payload
    try { payload = JSON.parse(serialized) } catch (error) {
      stop(token)
      sendError(token, '插件返回值不是可序列化的纯数据')
      return
    }
    stop(token)
    send({
      type: 'result',
      token: token,
      ok: payload.ok,
      result: payload.result,
      error: typeof payload.error === 'string' ? payload.error.slice(0, MAX_ERROR_CHARS) : '',
      storageWrites: Array.isArray(payload.storageWrites) ? payload.storageWrites : [],
    })
  }

  window.addEventListener('message', function (event) {
    if (event.source !== window.parent) return
    var data = event.data
    if (!data || typeof data !== 'object' || data.token !== TOKEN) return
    if (data.type === 'cancel') {
      stop(TOKEN)
      return
    }
    if (data.type !== 'run' || workers[TOKEN]) return
    var url = ''
    try {
      url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' }))
      // 用经典 Worker：opaque origin 的 sandbox iframe 里 module worker 的脚本加载会被拒绝；
      // 插件源码仍按 ES module 在 worker 内动态 import
      var worker = new Worker(url)
      workers[TOKEN] = { worker: worker, url: url }
      worker.onmessage = function (messageEvent) { forward(TOKEN, messageEvent.data) }
      worker.onerror = function (errorEvent) {
        stop(TOKEN)
        sendError(TOKEN, (errorEvent && errorEvent.message) || '插件运行出错')
      }
      worker.postMessage({
        source: typeof data.source === 'string' ? data.source : '',
        input: data.input,
        storage: data.storage,
      })
    } catch (error) {
      stop(TOKEN)
      sendError(TOKEN, '插件沙箱启动失败：' + ((error && error.message) || error))
    }
  })
  send({ type: 'ready', token: TOKEN })
})();`
  return '<!DOCTYPE html><html><head><meta charset="utf-8">'
    + `<meta http-equiv="Content-Security-Policy" content="${SANDBOX_CSP}">`
    + `</head><body><script>${bootstrap}</script></body></html>`
}

function environmentSupportsSandbox() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false
  // jsdom 有 document 但没有真正的 Worker/Blob URL；预渲染阶段必须显式失败而不是静默等待
  return typeof window.Worker === 'function'
    && typeof window.URL?.createObjectURL === 'function'
    && typeof document.createElement === 'function'
}

function truncateMessage(value, fallback) {
  if (typeof value !== 'string' || !value) return fallback
  return value.length > MAX_ERROR_CHARS ? value.slice(0, MAX_ERROR_CHARS) : value
}

/**
 * 在 opaque origin 的 sandbox iframe 内运行插件：每次调用新建一个 iframe 和 Worker，
 * 结束、超时或取消都销毁 iframe（其 worker 随文档一起终结）。
 * @param {string} source 插件入口源码
 * @param {object} input 传给 generate 的纯数据
 * @param {{ timeoutMs?: number, signal?: AbortSignal, storage?: object,
 *   onStorageWrites?: (writes: object[]) => void }} [options]
 * @returns {Promise<object>} 插件原始返回值，需再经 normalizeGeneratedResult 收口
 */
export function runPlugin(source, input, { timeoutMs = PLUGIN_TIMEOUT_MS, signal, storage = {}, onStorageWrites } = {}) {
  if (!environmentSupportsSandbox()) {
    return Promise.reject(new Error('当前环境不支持运行插件'))
  }
  const limit = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : PLUGIN_TIMEOUT_MS
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('已取消'))
      return
    }
    const token = createToken()
    const frame = document.createElement('iframe')
    frame.setAttribute('sandbox', 'allow-scripts')
    frame.setAttribute('aria-hidden', 'true')
    frame.setAttribute('tabindex', '-1')
    frame.style.cssText = 'position:fixed;left:-9999px;top:0;width:0;height:0;border:0;opacity:0;pointer-events:none;'
    frame.srcdoc = buildSandboxDocument(token)

    let frameWindow = null
    let runTimer = null
    let readyTimer = null
    let settled = false
    let ready = false

    const detach = () => {
      window.removeEventListener('message', onMessage)
      clearTimeout(runTimer)
      clearTimeout(readyTimer)
      signal?.removeEventListener?.('abort', onAbort)
      try { frameWindow?.postMessage({ type: 'cancel', token }, '*') } catch { /* 沙箱可能已销毁 */ }
      try { frame.parentNode?.removeChild(frame) } catch { /* ignore */ }
      frameWindow = null
    }
    const finish = (settle, value) => {
      if (settled) return
      settled = true
      detach()
      settle(value)
    }
    const onAbort = () => finish(reject, new Error('已取消'))
    const startRun = () => {
      if (ready || settled) return
      ready = true
      clearTimeout(readyTimer)
      readyTimer = null
      try {
        frameWindow?.postMessage({ type: 'run', token, source, input, storage }, '*')
      } catch (error) {
        finish(reject, new Error(`插件输入无法序列化：${error?.message ?? error}`))
      }
    }
    const onMessage = (event) => {
      if (settled || !frameWindow || event.source !== frameWindow) return
      const data = event.data
      if (!data || typeof data !== 'object' || data.token !== token) return
      if (data.type === 'ready') {
        startRun()
        return
      }
      if (data.type === 'result') {
        if (typeof data.ok !== 'boolean') return
        if (!data.ok) {
          finish(reject, new Error(truncateMessage(data.error, '插件运行失败')))
          return
        }
        try { onStorageWrites?.(data.storageWrites) } catch { /* 持久化失败不影响结果 */ }
        finish(resolve, data.result)
        return
      }
      if (data.type === 'error') {
        finish(reject, new Error(truncateMessage(data.error, '插件运行失败')))
      }
    }

    window.addEventListener('message', onMessage)
    runTimer = setTimeout(() => {
      finish(reject, new Error(`插件运行超时（超过 ${Math.round(limit / 1000)} 秒）`))
    }, limit)
    readyTimer = setTimeout(() => {
      finish(reject, new Error('插件沙箱启动失败'))
    }, Math.min(limit, 2000))
    signal?.addEventListener?.('abort', onAbort, { once: true })

    try {
      const container = document.body || document.documentElement
      if (!container) throw new Error('页面尚未就绪')
      container.appendChild(frame)
      frameWindow = frame.contentWindow
      if (!frameWindow) throw new Error('沙箱窗口不可用')
    } catch (error) {
      finish(reject, new Error(`插件沙箱启动失败：${error?.message ?? error}`))
    }
  })
}

const PLUGIN_MAX_NESTED_ELEMENTS = 1000
const PLUGIN_MAX_WITH_ARGS = 100

function assertOutputChars(ctx) {
  if (ctx.chars > PLUGIN_MAX_OUTPUT_CHARS) {
    throw new Error(`插件输出总长度超过 ${PLUGIN_MAX_OUTPUT_CHARS} 字`)
  }
}

/** 与游戏一致的优先级：translate > text > score > selector */
function normalizeElement(raw, depth, ctx) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('生成结果里含有非对象元素')
  }
  if (depth > 3) throw new Error('生成结果嵌套过深（with.rawtext 最多 3 层）')
  // 顶层元素由 PLUGIN_MAX_ELEMENTS 限制，这里只累计 rawtext 递归展开出的元素
  if (depth > 0) {
    ctx.count += 1
    if (ctx.count > PLUGIN_MAX_NESTED_ELEMENTS) {
      throw new Error(`with.rawtext 展开的元素总量超过 ${PLUGIN_MAX_NESTED_ELEMENTS} 个`)
    }
  }
  if (typeof raw.translate === 'string') {
    if (!raw.translate) throw new Error('translate 不能为空')
    ctx.chars += raw.translate.length
    const element = { translate: raw.translate }
    if (Array.isArray(raw.with)) {
      if (raw.with.length > PLUGIN_MAX_WITH_ARGS) {
        throw new Error(`translate 参数过多（上限 ${PLUGIN_MAX_WITH_ARGS} 个）`)
      }
      element.with = raw.with.map(value => {
        const text = String(value ?? '')
        ctx.chars += text.length
        return text
      })
    } else if (raw.with && Array.isArray(raw.with.rawtext)) {
      if (raw.with.rawtext.length > PLUGIN_MAX_WITH_ARGS) {
        throw new Error(`translate 的 rawtext 参数过多（上限 ${PLUGIN_MAX_WITH_ARGS} 个）`)
      }
      element.with = { rawtext: raw.with.rawtext.map(child => normalizeElement(child, depth + 1, ctx)) }
    }
    assertOutputChars(ctx)
    return element
  }
  if (typeof raw.text === 'string') {
    if (!raw.text) throw new Error('文本元素不能是空串')
    if (raw.text.length > PLUGIN_MAX_TEXT) throw new Error(`单个文本元素超过 ${PLUGIN_MAX_TEXT} 字`)
    ctx.chars += raw.text.length
    assertOutputChars(ctx)
    return { text: raw.text }
  }
  if (raw.score && typeof raw.score === 'object' && !Array.isArray(raw.score)) {
    const objective = String(raw.score.objective ?? '')
    if (!objective) throw new Error('score 缺少 objective')
    ctx.chars += objective.length
    assertOutputChars(ctx)
    return { score: { name: String(raw.score.name ?? '@s'), objective } }
  }
  if (typeof raw.selector === 'string') {
    if (!raw.selector.startsWith(SELECTOR_PREFIX)) throw new Error(`选择器需要以 @ 开头：${raw.selector}`)
    ctx.chars += raw.selector.length
    assertOutputChars(ctx)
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
    if (typeof raw.text !== 'string') throw new Error('插件返回的 text 必须是字符串')
    const text = raw.text
    if (!text) throw new Error('插件返回了空文本')
    if (text.length > PLUGIN_MAX_TEXT) {
      throw new Error(`插件输出的文本过长（上限 ${PLUGIN_MAX_TEXT} 字）`)
    }
    assertOutputChars({ chars: text.length })
    return { kind: 'text', text }
  }
  if (raw.elements !== undefined) {
    if (!Array.isArray(raw.elements)) throw new Error('elements 必须是数组')
    if (raw.elements.length === 0) throw new Error('插件没有生成任何元素')
    if (raw.elements.length > PLUGIN_MAX_ELEMENTS) {
      throw new Error(`一次最多生成 ${PLUGIN_MAX_ELEMENTS} 个元素`)
    }
    const ctx = { count: 0, chars: 0 }
    const elements = raw.elements.map(element => normalizeElement(element, 0, ctx))
    assertOutputChars(ctx)
    return { kind: 'elements', elements }
  }
  if (raw.display !== undefined) {
    if (!raw.display || typeof raw.display !== 'object' || Array.isArray(raw.display)) {
      throw new Error('display 必须是对象')
    }
    if (typeof raw.display.markdown !== 'string') throw new Error('display.markdown 必须是字符串')
    const markdown = raw.display.markdown
    if (!markdown.trim()) throw new Error('展示内容不能为空')
    if (markdown.length > PLUGIN_MAX_DISPLAY_MARKDOWN) {
      throw new Error(`展示内容过长（上限 ${PLUGIN_MAX_DISPLAY_MARKDOWN} 字）`)
    }
    assertOutputChars({ chars: markdown.length })
    return { kind: 'display', markdown }
  }
  throw new Error('插件需返回 { text }、{ elements } 或 { display: { markdown } }')
}
