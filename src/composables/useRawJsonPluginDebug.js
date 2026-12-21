import { ref, watch } from 'vue'
import {
  PLUGIN_MAX_ENTRY_BYTES, PLUGIN_MAX_MANIFEST_BYTES, iconDataUrlFromBytes, parsePluginFile,
  parsePluginSource,
} from '../utils/pluginPackage.js'
import { PLUGIN_CHANGELOG_MAX_BYTES, normalizeManifest } from '../utils/pluginRuntime.js'
import {
  clearDebugBindingRecord, installPlugin, loadDebugBindingRecord, localUid, pluginList, pluginUid,
  saveDebugBindingRecord,
} from './useRawJsonPlugins.js'

/**
 * 插件本地调试：通过 File System Access API 绑定本地文件或目录，轮询读取最新源码并覆盖已安装插件。
 * 普通导入不依赖这里；只有显式绑定后才启动轮询。
 */

const POLL_INTERVAL_MS = 800
const MAX_DIR_JS_FILES = 40
const MAX_DEBUG_PACKAGE_BYTES = 8 * 1024 * 1024
const MAX_ICON_BYTES = 512 * 1024
const ICON_CANDIDATES = [
  { name: 'icon.png', type: 'image/png' },
  { name: 'icon.jpg', type: 'image/jpeg' },
  { name: 'icon.jpeg', type: 'image/jpeg' },
  { name: 'icon.webp', type: 'image/webp' },
]
const PERSIST_FAILED_NOTICE = '当前浏览器无法记住调试绑定，刷新页面后需要重新选择来源。'
const RESTORE_INVALID_NOTICE = '上次的本地调试绑定已失效，请重新选择来源。'
const UNINSTALLED_NOTICE = '关联插件已卸载，本地调试已断开。'

export const debugFileSupported = ref(false)
export const debugDirSupported = ref(false)
export const debugSupported = ref(false)
/**
 * 调试绑定的展示状态。FileSystemHandle 单独放在模块变量里：
 * 响应式代理会破坏浏览器句柄的私有槽调用，也会让结构化克隆写库失败。
 */
export const debugBinding = ref(null)
export const debugBusy = ref(false)
/** 调试绑定相关的非阻断提示：持久化失败、旧绑定失效、关联插件被卸载等 */
export const debugNotice = ref('')
/** 每次成功写入已安装插件后递增，运行弹窗据此重跑预览 */
export const pluginDebugRevision = ref(0)
export const pluginDebugUid = ref('')

let activeHandle = null
let activeKind = ''
let activeName = ''
let boundUid = ''
let lastAttemptKey = ''
let dirSingleFile = ''
let pollTimer = null
let pollBusy = false
let initPromise = null
let disposed = false

export function refreshPluginDebugSupport() {
  if (typeof window === 'undefined') {
    debugFileSupported.value = false
    debugDirSupported.value = false
  } else {
    debugFileSupported.value = typeof window.showOpenFilePicker === 'function'
    debugDirSupported.value = typeof window.showDirectoryPicker === 'function'
  }
  debugSupported.value = debugFileSupported.value || debugDirSupported.value
}

function isPermissionError(error) {
  return error?.name === 'NotAllowedError' || error?.name === 'SecurityError'
}

function isMissingError(error) {
  return error?.name === 'NotFoundError' || error?.name === 'TypeMismatchError'
}

function describeReadError(error) {
  if (error?.name === 'NotFoundError') return '找不到本地文件或目录，可能已被移动或删除'
  if (error?.name === 'TypeMismatchError') return '本地来源类型不匹配，请重新选择'
  return error?.message || '读取本地插件失败'
}

function patchBinding(patch) {
  if (!debugBinding.value) return
  debugBinding.value = { ...debugBinding.value, ...patch }
}

function setBindingError(message) {
  if (!debugBinding.value) return
  if (debugBinding.value.status === 'error' && debugBinding.value.error === message) return
  patchBinding({ status: 'error', error: message })
}

function setBindingPermission() {
  stopPolling()
  patchBinding({ status: 'permission', error: '' })
}

async function queryReadPermission(handle) {
  if (!handle || typeof handle.queryPermission !== 'function') return 'granted'
  try {
    return await handle.queryPermission({ mode: 'read' })
  } catch {
    return 'prompt'
  }
}

/** 内容指纹：同一毫秒内同大小改写也能识别；不支持 subtle 时退回 FNV-1a + 长度 */
async function digestBytes(bytes) {
  try {
    if (globalThis.crypto?.subtle) {
      const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
      return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
    }
  } catch { /* 退化到同步哈希 */ }
  let hash = 2166136261
  for (let index = 0; index < bytes.length; index += 1) {
    hash ^= bytes[index]
    hash = Math.imul(hash, 16777619)
  }
  return `${bytes.length}:${hash >>> 0}`
}

async function digestText(text) {
  return digestBytes(new TextEncoder().encode(String(text ?? '')))
}

async function persistActiveBinding() {
  if (!activeHandle) return false
  const saved = await saveDebugBindingRecord({
    kind: activeKind,
    handle: activeHandle,
    name: activeName,
    uid: boundUid,
    pluginName: debugBinding.value?.pluginName || '',
    pluginVersion: debugBinding.value?.pluginVersion || '',
  })
  if (!saved) debugNotice.value = PERSIST_FAILED_NOTICE
  else if (debugNotice.value === PERSIST_FAILED_NOTICE) debugNotice.value = ''
  return saved
}

function stopPolling() {
  if (pollTimer !== null) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

function startPolling() {
  if (pollTimer !== null || !activeHandle || disposed) return
  pollTimer = setInterval(() => {
    if (typeof document !== 'undefined' && document.hidden) return
    pollOnce(false).catch(() => {})
  }, POLL_INTERVAL_MS)
}

/** 读取目录内的文件对象，支持入口写成子路径 */
async function getDirectoryFile(dir, path) {
  const parts = String(path || '').replace(/\\/g, '/').split('/').filter(part => part && part !== '.')
  if (!parts.length || parts.some(part => part === '..')) throw new Error('入口路径不合法')
  let current = dir
  for (let index = 0; index < parts.length - 1; index += 1) {
    current = await current.getDirectoryHandle(parts[index])
  }
  const handle = await current.getFileHandle(parts[parts.length - 1])
  return handle.getFile()
}

async function* listDirectoryEntries(dir) {
  if (typeof dir.values === 'function') {
    for await (const entry of dir.values()) yield entry
    return
  }
  if (typeof dir.entries === 'function') {
    for await (const [, entry] of dir.entries()) yield entry
  }
}

/** 目录模式的更新日志：与 zip 包同一套规则（不存在、超 5 KB、空内容都报错） */
async function readDirectoryChangelog(dir, manifest) {
  const path = manifest.changelog
  if (!path) return { state: '-', text: '', error: '' }
  let file
  try {
    file = await getDirectoryFile(dir, path)
  } catch (error) {
    if (isPermissionError(error)) throw error
    if (isMissingError(error)) {
      return { state: `c:${path}:missing`, text: '', error: `清单指向的更新日志不存在：${path}` }
    }
    return { state: `c:${path}:error`, text: '', error: describeReadError(error) }
  }
  if (file.size > PLUGIN_CHANGELOG_MAX_BYTES) {
    return {
      state: `c:${path}:size:${file.size}:big`,
      text: '',
      error: '更新日志超过 5 KB，可只保留最近版本的日志',
    }
  }
  const text = (await file.text()).trim()
  if (!text) return { state: `c:${path}:empty`, text: '', error: '更新日志是空的' }
  return { state: `c:${path}:${await digestText(text)}`, text, error: '' }
}

/** 目录模式根目录图标：与 zip 包同样限 512 KB，解码失败忽略、尺寸超限报错 */
async function readDirectoryIcon(dir) {
  for (const candidate of ICON_CANDIDATES) {
    let file
    try {
      file = await getDirectoryFile(dir, candidate.name)
    } catch (error) {
      if (isPermissionError(error)) throw error
      if (isMissingError(error)) continue
      return {
        state: `i:${candidate.name}:error`,
        bytes: null,
        type: candidate.type,
        error: describeReadError(error),
      }
    }
    if (file.size > MAX_ICON_BYTES) {
      return {
        state: `i:${candidate.name}:size:${file.size}:big`,
        bytes: null,
        type: candidate.type,
        error: '图标文件过大（上限 512 KB）',
      }
    }
    const bytes = new Uint8Array(await file.arrayBuffer())
    return { state: `i:${candidate.name}:${await digestBytes(bytes)}`, bytes, type: candidate.type, error: '' }
  }
  return { state: '-', bytes: null, type: '', error: '' }
}

async function readPackageDirectorySnapshot(dir, manifestFile, force) {
  if (manifestFile.size > PLUGIN_MAX_MANIFEST_BYTES) {
    return { key: `m:size:${manifestFile.size}:big`, error: 'manifest.json 过大（上限 64 KB）' }
  }
  const manifestText = await manifestFile.text()
  const manifestDigest = await digestText(manifestText)
  let raw
  try {
    raw = JSON.parse(manifestText)
  } catch {
    return { key: `m:${manifestDigest}:badjson`, error: 'manifest.json 不是合法的 JSON' }
  }
  let manifest
  try {
    manifest = normalizeManifest(raw)
  } catch (error) {
    return { key: `m:${manifestDigest}:invalid`, error: error?.message || 'manifest.json 不合规' }
  }
  const entryPath = manifest.entry || 'index.js'
  let entryFile
  try {
    entryFile = await getDirectoryFile(dir, entryPath)
  } catch (error) {
    if (isPermissionError(error)) throw error
    const missing = isMissingError(error)
    return {
      key: `m:${manifestDigest}|e:${entryPath}:${missing ? 'missing' : 'error'}`,
      error: missing ? `目录里找不到入口文件 ${entryPath}` : describeReadError(error),
    }
  }
  if (entryFile.size > PLUGIN_MAX_ENTRY_BYTES) {
    return { key: `m:${manifestDigest}|e:${entryPath}:size:${entryFile.size}:big`, error: '入口文件过大（上限 2 MB）' }
  }
  const source = await entryFile.text()
  const changelogRead = await readDirectoryChangelog(dir, manifest)
  const iconRead = await readDirectoryIcon(dir)
  // 图标与日志状态一并进入指纹：只改这两个文件时也能触发重新解析与安装
  const key = `m:${manifestDigest}|e:${entryPath}:${await digestText(source)}|${changelogRead.state}|${iconRead.state}`
  if (!force && key === lastAttemptKey) return { key, unchanged: true }
  if (!source.trim()) return { key, error: '入口文件是空的' }
  if (changelogRead.error) return { key, error: changelogRead.error }
  if (iconRead.error) return { key, error: iconRead.error }
  let iconUrl = ''
  if (iconRead.bytes) {
    try {
      iconUrl = await iconDataUrlFromBytes(iconRead.bytes, iconRead.type)
    } catch (error) {
      if (error?.message?.includes('图标尺寸过大')) return { key, error: error.message }
    }
  }
  return {
    key,
    draft: {
      manifest,
      source,
      iconUrl,
      fileName: dir.name || entryPath,
      bytes: entryFile.size,
      changelog: changelogRead.text,
    },
  }
}

/** 没有 manifest.json 的目录：找根目录里唯一的单文件插件（带 @plugin 清单的 .js） */
async function findSingleFilePlugin(dir) {
  const names = []
  for await (const entry of listDirectoryEntries(dir)) {
    if (entry.kind !== 'file' || !/\.js$/i.test(entry.name)) continue
    names.push(entry.name)
    if (names.length > MAX_DIR_JS_FILES) {
      throw new Error('目录里的 .js 文件过多，请直接选择具体的插件文件')
    }
  }
  if (!names.length) throw new Error('目录里没有 manifest.json，也没有插件 .js 文件')
  names.sort()
  const candidates = []
  let firstError = null
  for (const name of names) {
    let file
    try {
      file = await getDirectoryFile(dir, name)
    } catch (error) {
      if (isPermissionError(error)) throw error
      continue
    }
    if (file.size > PLUGIN_MAX_ENTRY_BYTES) {
      firstError ||= new Error(`插件文件过大（上限 2 MB）：${name}`)
      continue
    }
    const text = await file.text()
    try {
      parsePluginSource(text, dir.name ? `${dir.name}/${name}` : name)
      candidates.push({ name, file })
    } catch (error) {
      if (!firstError) firstError = error
    }
  }
  if (!candidates.length) throw firstError || new Error('目录里没有可用的单文件插件')
  if (candidates.length > 1) {
    throw new Error(`目录里有多个插件文件（${candidates.map(item => item.name).join('、')}），请直接选择具体文件`)
  }
  return candidates[0]
}

async function readSingleDirectorySnapshot(dir, force) {
  let name = dirSingleFile
  let file = null
  if (name) {
    try {
      file = await getDirectoryFile(dir, name)
    } catch (error) {
      if (!isMissingError(error)) throw error
      dirSingleFile = ''
      name = ''
    }
  }
  const cached = Boolean(file)
  if (!file) {
    const found = await findSingleFilePlugin(dir)
    name = found.name
    file = found.file
    dirSingleFile = name
  }
  if (file.size > PLUGIN_MAX_ENTRY_BYTES) {
    return { key: `s:${name}:size:${file.size}:big`, error: '插件文件过大（上限 2 MB）' }
  }
  const text = await file.text()
  const key = `s:${name}:${await digestText(text)}`
  if (!force && cached && key === lastAttemptKey) return { key, unchanged: true }
  try {
    const draft = parsePluginSource(text, dir.name ? `${dir.name}/${name}` : name)
    return { key, draft }
  } catch (error) {
    return { key, error: error?.message || '插件文件解析失败' }
  }
}

async function readDirectorySnapshot(dir, force) {
  let manifestFile = null
  try {
    manifestFile = await getDirectoryFile(dir, 'manifest.json')
  } catch (error) {
    if (isPermissionError(error)) throw error
    if (!isMissingError(error)) {
      return { key: null, error: describeReadError(error) }
    }
  }
  if (manifestFile) return readPackageDirectorySnapshot(dir, manifestFile, force)
  try {
    return await readSingleDirectorySnapshot(dir, force)
  } catch (error) {
    if (isPermissionError(error)) throw error
    return { key: null, error: error?.message || '读取目录失败' }
  }
}

async function readFileSnapshot(file, force) {
  if (file.size > MAX_DEBUG_PACKAGE_BYTES) {
    return { key: `f:size:${file.size}:big`, error: '插件包过大（上限 8 MB）' }
  }
  const bytes = new Uint8Array(await file.arrayBuffer())
  const key = `f:${await digestBytes(bytes)}`
  if (!force && key === lastAttemptKey) return { key, unchanged: true }
  try {
    const nextFile = new File([bytes], file.name || activeName || 'plugin.js', {
      type: file.type || 'application/octet-stream',
      lastModified: file.lastModified || Date.now(),
    })
    return { key, draft: await parsePluginFile(nextFile) }
  } catch (error) {
    return { key, error: error?.message || '插件文件解析失败' }
  }
}

async function applyDraft(draft) {
  if (!draft?.manifest?.id) throw new Error('插件清单缺少 id')
  if (boundUid && localUid(draft.manifest.id) !== boundUid) {
    const currentId = boundUid.startsWith('local:') ? boundUid.slice('local:'.length) : boundUid
    throw new Error(`调试期间不能修改插件 id（当前 ${currentId}，文件里是 ${draft.manifest.id}）；请断开后重新连接`)
  }
  const handleAtStart = activeHandle
  const { meta } = await installPlugin(draft, { overwrite: true, preserveOrder: true })
  if (!handleAtStart || handleAtStart !== activeHandle) return false
  boundUid = pluginUid(meta)
  patchBinding({
    uid: boundUid,
    pluginName: meta.name || '',
    pluginVersion: meta.version || '',
    status: 'connected',
    error: '',
    syncedAt: Date.now(),
  })
  await persistActiveBinding()
  pluginDebugUid.value = boundUid
  pluginDebugRevision.value += 1
  return true
}

async function pollOnce(force = false) {
  if (!activeHandle || pollBusy) return
  const handleAtStart = activeHandle
  const kindAtStart = activeKind
  pollBusy = true
  try {
    let snapshot
    if (kindAtStart === 'file') {
      const file = await handleAtStart.getFile()
      snapshot = await readFileSnapshot(file, force)
    } else if (kindAtStart === 'directory') {
      snapshot = await readDirectorySnapshot(handleAtStart, force)
    } else {
      return
    }
    if (activeHandle !== handleAtStart || activeKind !== kindAtStart) return
    if (!snapshot || snapshot.unchanged) return
    if (snapshot.error) {
      // 解析错误记录指纹，文件改好前不反复解析（改文件后指纹变化再重试）
      if (snapshot.key != null) lastAttemptKey = snapshot.key
      setBindingError(snapshot.error)
      return
    }
    if (snapshot.draft) {
      // 安装成功才记录指纹：写入失败（如存储配额、清单冲突）时下一轮自动重试
      const applied = await applyDraft(snapshot.draft)
      lastAttemptKey = applied && snapshot.key != null ? snapshot.key : ''
    }
  } catch (error) {
    // 失败时清掉旧指纹：读取或写入故障恢复后，即使文件与上次成功版本相同也能重新同步
    lastAttemptKey = ''
    if (isPermissionError(error)) setBindingPermission()
    else setBindingError(describeReadError(error))
  } finally {
    pollBusy = false
  }
}

async function bindDebugHandle(kind, handle) {
  stopPolling()
  activeHandle = handle
  activeKind = kind
  activeName = handle?.name || (kind === 'directory' ? '插件目录' : '插件文件')
  boundUid = ''
  lastAttemptKey = ''
  dirSingleFile = ''
  debugNotice.value = ''
  debugBinding.value = {
    kind,
    name: activeName,
    uid: '',
    pluginName: '',
    pluginVersion: '',
    status: 'connecting',
    error: '',
    syncedAt: 0,
  }
  await persistActiveBinding()
  await pollOnce(true)
  if (activeHandle && debugBinding.value?.status !== 'permission') startPolling()
  return true
}

/** 弹出系统文件/目录选择器；用户取消返回 false */
export async function connectDebugSource(kind) {
  refreshPluginDebugSupport()
  if (kind === 'file') {
    if (typeof window.showOpenFilePicker !== 'function') {
      throw new Error('当前浏览器不支持读取本地文件，请使用Chrome或Edge桌面版')
    }
    let handles
    try {
      handles = await window.showOpenFilePicker({
        multiple: false,
        types: [
          { description: '插件文件', accept: { 'text/javascript': ['.js'], 'application/zip': ['.zip'] } },
        ],
      })
    } catch (error) {
      if (error?.name === 'AbortError') return false
      throw error
    }
    const handle = handles?.[0]
    if (!handle) return false
    debugBusy.value = true
    try {
      await bindDebugHandle('file', handle)
      return true
    } finally {
      debugBusy.value = false
    }
  }
  if (kind === 'directory') {
    if (typeof window.showDirectoryPicker !== 'function') {
      throw new Error('当前浏览器不支持读取本地目录，请使用Chrome或Edge桌面版')
    }
    let handle
    try {
      handle = await window.showDirectoryPicker({ mode: 'read' })
    } catch (error) {
      if (error?.name === 'AbortError') return false
      throw error
    }
    if (!handle) return false
    debugBusy.value = true
    try {
      await bindDebugHandle('directory', handle)
      return true
    } finally {
      debugBusy.value = false
    }
  }
  throw new Error('不支持的本地来源类型')
}

export async function reauthorizeDebug() {
  if (!activeHandle) return false
  debugBusy.value = true
  try {
    let state = 'granted'
    if (typeof activeHandle.requestPermission === 'function') {
      state = await activeHandle.requestPermission({ mode: 'read' })
    }
    if (state !== 'granted') {
      patchBinding({ status: 'permission', error: '' })
      return false
    }
    patchBinding({ status: 'connecting', error: '' })
    lastAttemptKey = ''
    await pollOnce(true)
    if (activeHandle && debugBinding.value?.status !== 'permission') startPolling()
    return debugBinding.value?.status === 'connected'
  } catch (error) {
    if (isPermissionError(error)) patchBinding({ status: 'permission', error: '' })
    else setBindingError(describeReadError(error))
    return false
  } finally {
    debugBusy.value = false
  }
}

export async function disconnectDebug() {
  stopPolling()
  activeHandle = null
  activeKind = ''
  activeName = ''
  boundUid = ''
  lastAttemptKey = ''
  dirSingleFile = ''
  debugBinding.value = null
  debugNotice.value = ''
  const cleared = await clearDebugBindingRecord().catch(() => false)
  if (!cleared) debugNotice.value = '未能清除本地调试记录，刷新页面后可能需要重新断开。'
}

export async function initPluginDebug() {
  refreshPluginDebugSupport()
  disposed = false
  if (initPromise) return initPromise
  initPromise = (async () => {
    try {
      if (!activeHandle) {
        const record = await loadDebugBindingRecord()
        if (record == null) return
        const validKind = record.kind === 'file' || record.kind === 'directory'
        const validHandle = Boolean(record.handle) && (record.kind === 'file'
          ? typeof record.handle.getFile === 'function'
          : typeof record.handle.getFileHandle === 'function')
        if (!validKind || !validHandle) {
          await clearDebugBindingRecord().catch(() => {})
          debugNotice.value = RESTORE_INVALID_NOTICE
          return
        }
        activeHandle = record.handle
        activeKind = record.kind
        activeName = record.name || record.handle.name || ''
        boundUid = String(record.uid || '')
        dirSingleFile = ''
        lastAttemptKey = ''
        debugBinding.value = {
          kind: activeKind,
          name: activeName,
          uid: boundUid,
          pluginName: record.pluginName || '',
          pluginVersion: record.pluginVersion || '',
          status: 'connecting',
          error: '',
          syncedAt: 0,
        }
      }
      if (disposed || !activeHandle || !debugBinding.value) return
      const permission = await queryReadPermission(activeHandle)
      if (permission !== 'granted') {
        patchBinding({ status: 'permission', error: '' })
        return
      }
      patchBinding({ status: 'connecting', error: '' })
      lastAttemptKey = ''
      await pollOnce(true)
      if (!disposed && activeHandle && debugBinding.value?.status !== 'permission') startPolling()
    } catch (error) {
      if (isPermissionError(error)) patchBinding({ status: 'permission', error: '' })
      else if (debugBinding.value) setBindingError(describeReadError(error))
    }
  })()
  return initPromise
}

export function disposePluginDebug() {
  disposed = true
  stopPolling()
  initPromise = null
}

// 关联插件被卸载后自动停止轮询并清掉绑定，避免界面继续显示「调试中」但插件已不存在
watch(pluginList, list => {
  const binding = debugBinding.value
  if (!activeHandle || !binding?.uid) return
  if (list.some(plugin => pluginUid(plugin) === binding.uid)) return
  disconnectDebug().then(() => {
    debugNotice.value = UNINSTALLED_NOTICE
  })
}, { flush: 'post' })
