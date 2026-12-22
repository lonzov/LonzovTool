import {
  findZipEntry, findZipRelativeEntry, readZipEntries, zipEntryBytes, zipEntryText,
} from './zip.js'
import { normalizeManifest, PLUGIN_CHANGELOG_MAX_BYTES } from './pluginRuntime.js'

/**
 * 插件包解析。支持两种来源：
 *   - .zip：根目录（或任一层）放 manifest.json，入口脚本由 manifest.entry 指定（默认 index.js）；
 *   - .js：单文件插件，清单写在开头的 @plugin 注释块里（块内是一段 JSON），
 *     避免为了改一句话就打一次包。
 * 清单在静态阶段解析，不执行插件代码。
 */

const MANIFEST_BLOCK = /\/\*\s*@plugin\s*([\s\S]*?)\*\//i
const ICON_SIZE = 64
/** 入口源码上限：本地包与市场安装共用（市场接口异常返回时也要拦） */
export const PLUGIN_MAX_ENTRY_BYTES = 2 * 1024 * 1024
export const PLUGIN_MAX_MANIFEST_BYTES = 64 * 1024
const MAX_ENTRY_BYTES = PLUGIN_MAX_ENTRY_BYTES
const MAX_MANIFEST_BYTES = PLUGIN_MAX_MANIFEST_BYTES
const MAX_PACKAGE_BYTES = 8 * 1024 * 1024
const MAX_ZIP_ENTRIES = 200
const decoder = new TextDecoder('utf-8')
const DAMAGED_ZIP_MESSAGE = '插件压缩包已损坏或格式不受支持，请重新打包后再试'

function byteLength(text) {
  return new TextEncoder().encode(text).length
}

function isZip(buffer) {
  const head = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength))
  return head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b
}

/**
 * 把图标字节裁成正方形缩略图，避免把整张图塞进 IndexedDB 与卡片 DOM。
 * 尺寸超限时抛出可展示错误，其余解码失败返回空串，由调用方决定是否忽略。
 */
export async function iconDataUrlFromBytes(bytes, mimeType = 'image/png') {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return ''
  try {
    const bitmap = await createImageBitmap(new Blob([bytes], { type: mimeType }))
    if (bitmap.width > 2048 || bitmap.height > 2048) {
      bitmap.close?.()
      throw new Error('图标尺寸过大（上限 2048 × 2048）')
    }
    const side = ICON_SIZE
    const scale = Math.max(side / bitmap.width, side / bitmap.height)
    const width = bitmap.width * scale
    const height = bitmap.height * scale
    const canvas = document.createElement('canvas')
    canvas.width = side
    canvas.height = side
    canvas.getContext('2d').drawImage(bitmap, (side - width) / 2, (side - height) / 2, width, height)
    bitmap.close?.()
    return canvas.toDataURL('image/png')
  } catch (error) {
    if (error?.message?.includes('图标尺寸过大')) throw error
    // 图标缺失或解码失败不影响插件本身
    return ''
  }
}

async function toIconDataUrl(entry) {
  try {
    const bytes = await zipEntryBytes(entry, 512 * 1024)
    return await iconDataUrlFromBytes(bytes)
  } catch (error) {
    if (error?.message?.includes('图标尺寸过大')) throw error
    return ''
  }
}

function parseSingleFile(text, fileName) {
  const bytes = byteLength(text)
  if (bytes > MAX_ENTRY_BYTES) throw new Error('插件文件过大（上限 2 MB）')
  const match = text.match(MANIFEST_BLOCK)
  if (!match) {
    throw new Error('单文件插件需要在开头写清单块：/* @plugin { "id": "…" } */')
  }
  // 单文件插件没有独立的 manifest 文件，清单块同样受 64 KB 限制；
  // 否则 2 MB 文件可以塞进近 2 MB 的 name/description 直接落库
  if (byteLength(match[1]) > MAX_MANIFEST_BYTES) {
    throw new Error('插件清单过大（上限 64 KB）')
  }
  let raw
  try {
    raw = JSON.parse(match[1])
  } catch {
    throw new Error('插件清单不是合法的 JSON')
  }
  const manifest = normalizeManifest(raw)
  if (manifest.changelog) {
    throw new Error('单文件插件不能携带独立更新日志，请改用 zip 包并提供 changelog 文件')
  }
  return { manifest, source: text, iconUrl: '', fileName, bytes: byteLength(text), changelog: '' }
}

async function parseZipPackage(buffer, fileName) {
  const entries = readZipEntries(buffer, MAX_ZIP_ENTRIES)
  if (entries.size > MAX_ZIP_ENTRIES) throw new Error('压缩包文件数量过多（上限 200 个）')
  let uncompressedTotal = 0
  for (const entry of entries.values()) uncompressedTotal += entry.size
  if (uncompressedTotal > MAX_PACKAGE_BYTES) {
    throw new Error('压缩包解压后过大（上限 8 MB）')
  }
  const manifestEntry = findZipRelativeEntry(entries, 'manifest.json')
  if (!manifestEntry) throw new Error('压缩包里没有 manifest.json')
  const slash = manifestEntry.path.lastIndexOf('/')
  const manifestDir = slash < 0 ? '' : manifestEntry.path.slice(0, slash + 1)
  if (manifestEntry.entry.size > MAX_MANIFEST_BYTES) throw new Error('manifest.json 过大')
  let raw
  try {
    raw = JSON.parse(await zipEntryText(manifestEntry.entry, MAX_MANIFEST_BYTES))
  } catch {
    throw new Error('manifest.json 不是合法的 JSON')
  }
  const manifest = normalizeManifest(raw)
  const entryPath = manifest.entry || 'index.js'
  // 清单所在目录与根目录优先；导出工具常把包内容套一层同名目录，最后按目录边界找最浅的一层
  const entry = findZipRelativeEntry(entries, entryPath, manifestDir)
  if (!entry) throw new Error(`压缩包里找不到入口文件 ${entryPath}`)
  if (entry.entry.size > MAX_ENTRY_BYTES) throw new Error('入口文件过大（上限 2 MB）')
  const source = await zipEntryText(entry.entry, MAX_ENTRY_BYTES)
  if (!source.trim()) throw new Error('入口文件是空的')
  const iconEntry = findZipEntry(entries, path => /(^|\/)icon\.(png|jpe?g|webp)$/.test(path))
  if (iconEntry && iconEntry.entry.size > 512 * 1024) {
    throw new Error('图标文件过大（上限 512 KB）')
  }
  const iconUrl = iconEntry ? await toIconDataUrl(iconEntry.entry) : ''

  let changelog = ''
  if (manifest.changelog) {
    const changelogEntry = findZipRelativeEntry(entries, manifest.changelog, manifestDir)
    if (!changelogEntry) throw new Error(`清单指向的更新日志不存在：${manifest.changelog}`)
    if (changelogEntry.entry.size > PLUGIN_CHANGELOG_MAX_BYTES) {
      throw new Error('更新日志超过 5 KB，可只保留最近版本的日志')
    }
    changelog = (await zipEntryText(changelogEntry.entry, PLUGIN_CHANGELOG_MAX_BYTES)).trim()
    if (!changelog) throw new Error('更新日志是空的')
  }
  return {
    manifest,
    source,
    iconUrl,
    fileName,
    bytes: byteLength(source),
    changelog,
  }
}

/**
 * 读取用户选择的插件文件。
 * @param {File} file
 * @returns {Promise<{ manifest: object, source: string, iconUrl: string, fileName: string, bytes: number }>}
 */
export async function parsePluginFile(file) {
  if (!file) throw new Error('没有选择文件')
  const declaredSize = Number(file.size)
  if (Number.isFinite(declaredSize)) {
    if (declaredSize <= 0) throw new Error('文件是空的')
    if (declaredSize > MAX_PACKAGE_BYTES) throw new Error('插件包过大（上限 8 MB）')
  }
  let buffer
  try {
    buffer = await file.arrayBuffer()
  } catch (error) {
    throw new Error('读取插件文件失败，请重新选择文件', { cause: error })
  }
  if (!buffer?.byteLength) throw new Error('文件是空的')
  if (buffer.byteLength > MAX_PACKAGE_BYTES) throw new Error('插件包过大（上限 8 MB）')
  if (isZip(buffer)) {
    try {
      return await parseZipPackage(buffer, file.name)
    } catch (error) {
      if (error instanceof RangeError || error instanceof TypeError) {
        throw new Error(DAMAGED_ZIP_MESSAGE, { cause: error })
      }
      throw error
    }
  }

  const text = decoder.decode(buffer)
  if (!text.trim()) throw new Error('文件是空的')
  return parseSingleFile(text, file.name)
}

/** 直接解析一段插件源码（内置示例、粘贴导入等不经过文件的来源） */
export function parsePluginSource(text, fileName = 'plugin.js') {
  return parseSingleFile(String(text ?? ''), fileName)
}
