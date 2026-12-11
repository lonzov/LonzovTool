/**
 * 插件字段/运行时的本机持久化。
 *
 * 插件代码不接触 localStorage：字段值由宿主自动保存，运行时的 input.storage
 * 也只能读写由宿主拼好的命名空间键。键格式：plugins-<插件本地身份>-<字段id>。
 * 这里只存 JSON 标量/对象，浏览器禁用存储时静默降级。
 */

export const PLUGIN_STORAGE_PREFIX = 'plugins-'
export const PLUGIN_STORAGE_MAX_VALUE_BYTES = 32 * 1024
export const PLUGIN_STORAGE_MAX_KEYS = 100
const STORAGE_KEY_RE = /^[A-Za-z_][\w.-]{0,31}$/
const RESERVED_STORAGE_KEYS = new Set(['__proto__', 'prototype', 'constructor'])

function available() {
  if (import.meta.env?.SSR) return false
  try {
    return typeof localStorage !== 'undefined'
  } catch {
    return false
  }
}

function keyFor(pluginId, key) {
  return `${PLUGIN_STORAGE_PREFIX}${pluginId}-${key}`
}

/** 本地已安装插件可能带市场完整标识（uid/plugin-id）；字段存储跟随这个身份，避免同名插件互相串值 */
function storageIdOf(plugin) {
  return plugin?.identity || plugin?.id || ''
}

function isValidKey(key) {
  return typeof key === 'string' && STORAGE_KEY_RE.test(key) && !RESERVED_STORAGE_KEYS.has(key)
}

function byteLength(text) {
  return new TextEncoder().encode(text).length
}

function encodeValue(value) {
  const encoded = JSON.stringify(value)
  return typeof encoded === 'string' && byteLength(encoded) <= PLUGIN_STORAGE_MAX_VALUE_BYTES
    ? encoded
    : ''
}

function normalizeFieldValue(field, value) {
  if (!field) return undefined
  if (field.type === 'switch') return typeof value === 'boolean' ? value : undefined
  if (field.type === 'number') {
    const number = Number(value)
    return Number.isFinite(number) ? number : undefined
  }
  if (field.type === 'select') {
    return (field.options || []).some(option => option.value === value) ? value : undefined
  }
  if (field.type === 'color') return typeof value === 'string' && value ? value : undefined
  return typeof value === 'string' ? value : undefined
}

/** 读取某个插件可用的全部持久化值（供 input.storage 快照） */
export function loadPluginStorage(pluginId) {
  if (!available() || !pluginId) return {}
  const prefix = `${PLUGIN_STORAGE_PREFIX}${pluginId}-`
  const values = Object.create(null)
  let count = 0
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index)
      if (!key || !key.startsWith(prefix)) continue
      if (count >= PLUGIN_STORAGE_MAX_KEYS) break
      const shortKey = key.slice(prefix.length)
      if (!isValidKey(shortKey)) continue
      try {
        values[shortKey] = JSON.parse(localStorage.getItem(key))
        count++
      } catch {
        // 损坏的值不影响其它字段
      }
    }
  } catch {
    return {}
  }
  return values
}

/** 只恢复声明了 persist 的字段 */
export function loadPersistedFieldOptions(plugin) {
  const pluginId = storageIdOf(plugin)
  if (!pluginId || !Array.isArray(plugin.fields)) return {}
  const stored = loadPluginStorage(pluginId)
  const options = {}
  for (const field of plugin.fields) {
    if (field.persist !== true) continue
    const value = normalizeFieldValue(field, stored[field.key])
    if (value !== undefined) options[field.key] = value
  }
  return options
}

/** 表单变化时保存声明了 persist 的字段 */
export function persistFieldOptions(plugin, options) {
  const pluginId = storageIdOf(plugin)
  if (!available() || !pluginId || !Array.isArray(plugin.fields)) return
  for (const field of plugin.fields) {
    if (field.persist !== true) continue
    const value = normalizeFieldValue(field, options?.[field.key])
    if (value === undefined) continue
    const encoded = encodeValue(value)
    if (!encoded) continue
    try {
      localStorage.setItem(keyFor(pluginId, field.key), encoded)
    } catch {
      // 存储配额满时放弃本次持久化，不影响插件运行
    }
  }
}

/**
 * 应用插件通过 input.storage 提交的写入。返回值只用于宿主忽略错误，
 * 不把存储异常暴露给生成结果。
 */
export function applyPluginStorageWrites(pluginId, writes) {
  if (!available() || !pluginId || !Array.isArray(writes)) return
  for (const write of writes.slice(0, PLUGIN_STORAGE_MAX_KEYS)) {
    if (!write || !isValidKey(write.key)) continue
    const key = keyFor(pluginId, write.key)
    try {
      if (write.op === 'remove') {
        localStorage.removeItem(key)
        continue
      }
      if (write.op !== 'set') continue
      const encoded = encodeValue(write.value)
      if (!encoded) continue
      localStorage.setItem(key, encoded)
    } catch {
      // 忽略单条写入失败
    }
  }
}

/** 卸载时是否清理由调用方决定；默认保留，方便重装后继续使用 */
export function clearPluginStorage(pluginId) {
  if (!available() || !pluginId) return
  const prefix = `${PLUGIN_STORAGE_PREFIX}${pluginId}-`
  try {
    const keys = []
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index)
      if (key?.startsWith(prefix)) keys.push(key)
    }
    keys.forEach(key => localStorage.removeItem(key))
  } catch {
    // 清理失败不影响卸载
  }
}

export { STORAGE_KEY_RE }
