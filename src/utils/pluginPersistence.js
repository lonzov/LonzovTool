/**
 * 插件字段/运行时的本机持久化。
 *
 * 插件代码不接触 localStorage：字段值由宿主自动保存，运行时的 input.storage
 * 也只能读写由宿主拼好的命名空间键。键格式：
 *   plugins:v2-<uid 长度>-<uid>-<字段id>
 * uid 是已安装插件的统一身份：本地导入为 local:<插件id>，市场安装为 <作者uid>/<插件id>。
 * 长度前缀消除分隔符歧义：插件 id 前缀构成关系（a 与 a-b）不会串号。
 * 单次运行最多写入 100 次（set 与 remove 都计入）由插件运行时约束；读取时按 uid 取全部键。
 */

import { normalizeCheckboxSelection, PLUGIN_STORAGE_MAX_WRITES } from './pluginRuntime.js'

export const PLUGIN_STORAGE_PREFIX = 'plugins-'
const PLUGIN_STORAGE_V2_PREFIX = `${PLUGIN_STORAGE_PREFIX}v2-`
export const PLUGIN_STORAGE_MAX_VALUE_BYTES = 32 * 1024
const STORAGE_KEY_RE = /^[A-Za-z_][\w.-]{0,31}$/
const RESERVED_STORAGE_KEYS = new Set(['__proto__', 'prototype', 'constructor'])
const UID_LENGTH_RE = /^\d{1,4}$/

function available() {
  if (import.meta.env?.SSR) return false
  try {
    return typeof localStorage !== 'undefined'
  } catch {
    return false
  }
}

function keyFor(uid, key) {
  const normalized = String(uid)
  return `${PLUGIN_STORAGE_V2_PREFIX}${normalized.length}-${normalized}-${key}`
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
 * 拆解存储键；无关键返回 null。uid 允许任意字符，只能用长度前缀定位它。
 */
function splitStoredKey(storedKey) {
  if (typeof storedKey !== 'string' || !storedKey.startsWith(PLUGIN_STORAGE_V2_PREFIX)) return null
  const rest = storedKey.slice(PLUGIN_STORAGE_V2_PREFIX.length)
  const dash = rest.indexOf('-')
  if (dash <= 0) return null
  const lengthText = rest.slice(0, dash)
  if (!UID_LENGTH_RE.test(lengthText)) return null
  const uidLength = Number(lengthText)
  const uidStart = dash + 1
  const uid = rest.slice(uidStart, uidStart + uidLength)
  if (uid.length !== uidLength) return null
  if (rest[uidStart + uidLength] !== '-') return null
  const key = rest.slice(uidStart + uidLength + 1)
  if (!isValidKey(key)) return null
  return { uid, key }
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

/** 读取某个插件可用的全部持久化值（供 input.storage 快照）；写入次数由运行上限约束，读取不截断 */
export function loadPluginStorage(uid) {
  if (!available() || !uid) return {}
  const normalizedUid = String(uid)
  const current = Object.create(null)
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const storedKey = localStorage.key(index)
      if (!storedKey) continue
      if (!storedKey.startsWith(PLUGIN_STORAGE_V2_PREFIX)) continue
      const parsed = splitStoredKey(storedKey)
      if (parsed) {
        if (parsed.uid !== normalizedUid) continue
        try {
          current[parsed.key] = JSON.parse(localStorage.getItem(storedKey))
        } catch {
          // 损坏的值不影响其它字段
        }
        continue
      }
    }
  } catch {
    return {}
  }
  return current
}

/** 只恢复声明了 persist 的字段 */
export function loadPersistedFieldOptions(plugin) {
  const uid = plugin?.uid || ''
  if (!uid || !Array.isArray(plugin.fields)) return {}
  const stored = loadPluginStorage(uid)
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
  const uid = plugin?.uid || ''
  if (!available() || !uid || !Array.isArray(plugin.fields)) return
  for (const field of plugin.fields) {
    if (field.persist !== true) continue
    const value = normalizeFieldValue(field, options?.[field.key])
    if (value === undefined) continue
    const encoded = encodeValue(value)
    if (!encoded) continue
    try {
      localStorage.setItem(keyFor(uid, field.key), encoded)
    } catch {
      // 存储配额满时放弃本次持久化，不影响插件运行
    }
  }
}

/**
 * 应用插件通过 input.storage 提交的写入。沙箱已按单次运行上限校验并抛错，
 * 这里再按同一上限兜底，只校验键与值并忽略单条落盘失败，不把存储异常暴露给生成结果。
 */
export function applyPluginStorageWrites(uid, writes) {
  if (!available() || !uid || !Array.isArray(writes)) return
  for (const write of writes.slice(0, PLUGIN_STORAGE_MAX_WRITES)) {
    if (!write || !isValidKey(write.key)) continue
    const key = keyFor(uid, write.key)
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

/** 卸载/清空：只清理当前 uid 命名空间 */
export function clearPluginStorage(uid) {
  if (!available() || !uid) return
  const normalizedUid = String(uid)
  try {
    const keys = []
    for (let index = 0; index < localStorage.length; index++) {
      const storedKey = localStorage.key(index)
      if (!storedKey) continue
      const parsed = splitStoredKey(storedKey)
      if (parsed?.uid === normalizedUid) keys.push(storedKey)
    }
    keys.forEach(key => localStorage.removeItem(key))
  } catch {
    // 清理失败不影响卸载
  }
}

export { STORAGE_KEY_RE }
