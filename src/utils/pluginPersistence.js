/**
 * 插件字段/运行时的本机持久化。
 *
 * 插件代码不接触 localStorage：字段值由宿主自动保存，运行时的 input.storage
 * 也只能读写由宿主拼好的命名空间键。键格式：
 *   plugins:v2-<identity 长度>-<identity>-<字段id>
 * v2 标记与长度前缀共同消除歧义：旧格式 plugins-<identity>-<id> 在「插件 id 前缀
 * 构成关系」时会串号（a 与 a-b 互读），新键不会再发生，旧键也不会被误解析成新键。
 * 旧键只读兼容，写入统一走新格式；清理时两种格式一起删。
 */

import { normalizeCheckboxSelection } from './pluginRuntime.js'

export const PLUGIN_STORAGE_PREFIX = 'plugins-'
const PLUGIN_STORAGE_V2_PREFIX = `${PLUGIN_STORAGE_PREFIX}v2-`
export const PLUGIN_STORAGE_MAX_VALUE_BYTES = 32 * 1024
export const PLUGIN_STORAGE_MAX_KEYS = 100
const STORAGE_KEY_RE = /^[A-Za-z_][\w.-]{0,31}$/
const RESERVED_STORAGE_KEYS = new Set(['__proto__', 'prototype', 'constructor'])
const IDENTITY_LENGTH_RE = /^\d{1,4}$/

function available() {
  if (import.meta.env?.SSR) return false
  try {
    return typeof localStorage !== 'undefined'
  } catch {
    return false
  }
}

function keyFor(pluginId, key) {
  const identity = String(pluginId)
  return `${PLUGIN_STORAGE_V2_PREFIX}${identity.length}-${identity}-${key}`
}

function legacyPrefixOf(pluginId) {
  return `${PLUGIN_STORAGE_PREFIX}${String(pluginId)}-`
}

/** 解析启动即确认的旧身份：带完整市场标识（uid/plugin-id）时字段存储跟随它 */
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

/**
 * 拆解新格式键；旧格式（plugins-<identity>-<id>）与无关键返回 null。
 * identity 允许任意字符，所以只能用长度前缀定位它，不能用分隔符猜。
 */
function splitStoredKey(storedKey) {
  if (typeof storedKey !== 'string' || !storedKey.startsWith(PLUGIN_STORAGE_V2_PREFIX)) return null
  const rest = storedKey.slice(PLUGIN_STORAGE_V2_PREFIX.length)
  const dash = rest.indexOf('-')
  if (dash <= 0) return null
  const lengthText = rest.slice(0, dash)
  if (!IDENTITY_LENGTH_RE.test(lengthText)) return null
  const identityLength = Number(lengthText)
  const identityStart = dash + 1
  const identity = rest.slice(identityStart, identityStart + identityLength)
  if (identity.length !== identityLength) return null
  if (rest[identityStart + identityLength] !== '-') return null
  const key = rest.slice(identityStart + identityLength + 1)
  if (!isValidKey(key)) return null
  return { identity, key }
}

function normalizeFieldValue(field, value) {
  if (!field) return undefined
  if (field.type === 'switch') return typeof value === 'boolean' ? value : undefined
  if (field.type === 'checkbox') {
    if (field.multiple === true) {
      return Array.isArray(value) ? normalizeCheckboxSelection(field, value) : undefined
    }
    if (value === null) return null
    return (field.options || []).some(option => option.value === value) ? value : undefined
  }
  if (field.type === 'number') {
    if (value === null || value === undefined || value === '') return null
    const number = Number(value)
    return Number.isFinite(number) ? number : undefined
  }
  if (field.type === 'select') {
    return (field.options || []).some(option => option.value === value) ? value : undefined
  }
  if (field.type === 'color') return typeof value === 'string' && value ? value : undefined
  return typeof value === 'string' ? value : undefined
}

/** 读取某个插件可用的全部持久化值（供 input.storage 快照）；新键优先于旧键 */
export function loadPluginStorage(pluginId) {
  if (!available() || !pluginId) return {}
  const identity = String(pluginId)
  const current = Object.create(null)
  const legacy = Object.create(null)
  let count = 0
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const storedKey = localStorage.key(index)
      if (!storedKey) continue
      if (!storedKey.startsWith(PLUGIN_STORAGE_V2_PREFIX) && !storedKey.startsWith(PLUGIN_STORAGE_PREFIX)) continue
      if (count >= PLUGIN_STORAGE_MAX_KEYS) break
      const parsed = splitStoredKey(storedKey)
      if (parsed) {
        if (parsed.identity !== identity) continue
        try {
          current[parsed.key] = JSON.parse(localStorage.getItem(storedKey))
          count++
        } catch {
          // 损坏的值不影响其它字段
        }
        continue
      }
      const legacyPrefix = legacyPrefixOf(identity)
      if (!storedKey.startsWith(legacyPrefix)) continue
      const shortKey = storedKey.slice(legacyPrefix.length)
      if (!isValidKey(shortKey)) continue
      try {
        legacy[shortKey] = JSON.parse(localStorage.getItem(storedKey))
        count++
      } catch {
        // 损坏的值不影响其它字段
      }
    }
  } catch {
    return {}
  }
  for (const key of Object.keys(legacy)) {
    if (!(key in current)) current[key] = legacy[key]
  }
  return current
}

/** 只恢复声明了 persist 的字段 */
export function loadPersistedFieldOptions(plugin) {
  const pluginId = storageIdOf(plugin)
  if (!pluginId || !Array.isArray(plugin.fields)) return {}
  const stored = loadPluginStorage(pluginId)
  const options = {}
  for (const field of plugin.fields) {
    if (field.persist !== true) continue
    // 未保存过的字段不覆盖默认值；保存过 null（清空）的字段才会恢复成 null
    if (!Object.prototype.hasOwnProperty.call(stored, field.key)) continue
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

/** 卸载/清空：新旧两种键格式一起清理，避免旧数据在重装后复活 */
export function clearPluginStorage(pluginId) {
  if (!available() || !pluginId) return
  const identity = String(pluginId)
  const legacyPrefix = legacyPrefixOf(identity)
  try {
    const keys = []
    for (let index = 0; index < localStorage.length; index++) {
      const storedKey = localStorage.key(index)
      if (!storedKey) continue
      const parsed = splitStoredKey(storedKey)
      if (parsed) {
        if (parsed.identity === identity) keys.push(storedKey)
        continue
      }
      if (storedKey.startsWith(legacyPrefix)) keys.push(storedKey)
    }
    keys.forEach(key => localStorage.removeItem(key))
  } catch {
    // 清理失败不影响卸载
  }
}

export { STORAGE_KEY_RE }
