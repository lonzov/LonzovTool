/**
 * 极简 ZIP 读取：只够读出资源包里的文件（store / deflate 两种压缩方式）。
 * 不支持 zip64 与加密条目 —— 资源包不会用到，遇到时给出明确错误而不是解析出半截数据。
 */

const SIG_EOCD = 0x06054b50
const SIG_CENTRAL = 0x02014b50
const SIG_LOCAL = 0x04034b50
const DAMAGED_ARCHIVE_MESSAGE = '压缩包已损坏或格式不受支持，请重新打包后再试'
const DAMAGED_ENTRY_MESSAGE = '压缩包内容损坏，无法解压'

const decoder = new TextDecoder('utf-8')

/** 截断、错位等畸形数据会让 DataView 抛 RangeError、解压流抛 TypeError，统一换成可展示的中文错误 */
function normalizeZipError(error, message) {
  if (error instanceof RangeError || error instanceof TypeError) {
    return new Error(message, { cause: error })
  }
  return error
}

function findEndOfCentralDirectory(view) {
  // EOCD 后面可能跟着任意长度的注释，从尾部向前找签名
  const min = Math.max(0, view.byteLength - 22 - 0xffff)
  for (let i = view.byteLength - 22; i >= min; i--) {
    if (view.getUint32(i, true) === SIG_EOCD) return i
  }
  return -1
}

/**
 * 读出压缩包中央目录。
 * @param {ArrayBuffer} buffer
 * @returns {Map<string, { method: number, raw: Uint8Array, size: number }>}
 */
export function readZipEntries(buffer, maxEntries = Infinity) {
  try {
    return readZipEntriesOrThrow(buffer, maxEntries)
  } catch (error) {
    throw normalizeZipError(error, DAMAGED_ARCHIVE_MESSAGE)
  }
}

function readZipEntriesOrThrow(buffer, maxEntries) {
  const bytes = new Uint8Array(buffer)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const eocd = findEndOfCentralDirectory(view)
  if (eocd < 0) throw new Error('不是有效的 ZIP 压缩包')

  const entryCount = view.getUint16(eocd + 10, true)
  if (entryCount === 0xFFFF) throw new Error('暂不支持 zip64 压缩包')
  if (entryCount > maxEntries) throw new Error(`压缩包文件数量过多（上限 ${maxEntries} 个）`)
  let offset = view.getUint32(eocd + 16, true)
  if (!entryCount) throw new Error('压缩包是空的')

  const entries = new Map()
  for (let i = 0; i < entryCount; i++) {
    if (offset + 46 > view.byteLength || view.getUint32(offset, true) !== SIG_CENTRAL) {
      throw new Error('压缩包目录损坏，无法读取')
    }
    const method = view.getUint16(offset + 10, true)
    const compressedSize = view.getUint32(offset + 20, true)
    const size = view.getUint32(offset + 24, true)
    const nameLen = view.getUint16(offset + 28, true)
    const extraLen = view.getUint16(offset + 30, true)
    const commentLen = view.getUint16(offset + 32, true)
    const localOffset = view.getUint32(offset + 42, true)
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLen))
    offset += 46 + nameLen + extraLen + commentLen

    if (name.endsWith('/')) continue
    if (compressedSize === 0xffffffff || size === 0xffffffff || localOffset === 0xffffffff) {
      throw new Error('暂不支持 zip64 压缩包')
    }
    if (view.getUint32(localOffset, true) !== SIG_LOCAL) {
      throw new Error('压缩包目录损坏，无法读取')
    }
    const localNameLen = view.getUint16(localOffset + 26, true)
    const localExtraLen = view.getUint16(localOffset + 28, true)
    const dataStart = localOffset + 30 + localNameLen + localExtraLen
    if (dataStart + compressedSize > bytes.byteLength) throw new Error('压缩包内容被截断')
    entries.set(name, { method, raw: bytes.subarray(dataStart, dataStart + compressedSize), size })
  }
  return entries
}

/** 解压单个条目（store 直接返回，deflate 交给浏览器原生解压流）；maxBytes 防止声明体积造假 */
export async function zipEntryBytes(entry, maxBytes = 0) {
  if (!entry) throw new Error('压缩包条目不存在')
  const limit = Number(maxBytes) > 0 ? Number(maxBytes) : Infinity
  if (entry.method === 0) {
    if (entry.raw.byteLength > limit) throw new Error('压缩包条目超过大小上限')
    return entry.raw
  }
  if (entry.method !== 8) throw new Error(`暂不支持这种压缩方式（method ${entry.method}）`)
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('当前浏览器不支持解压该压缩包，请解压后导入其中的文件')
  }
  try {
    const stream = new Blob([entry.raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
    const reader = stream.getReader()
    const chunks = []
    let total = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > limit) throw new Error('压缩包条目超过大小上限')
        chunks.push(value)
      }
    } finally {
      reader.releaseLock?.()
    }
    if (!chunks.length) return new Uint8Array(0)
    if (chunks.length === 1) return chunks[0]
    const output = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      output.set(chunk, offset)
      offset += chunk.byteLength
    }
    return output
  } catch (error) {
    throw normalizeZipError(error, DAMAGED_ENTRY_MESSAGE)
  }
}

/** 解压并解码为文本 */
export async function zipEntryText(entry, maxBytes = 0) {
  return decoder.decode(await zipEntryBytes(entry, maxBytes))
}

/** 按路径后缀查找条目，可限定目录前缀；返回最浅的一层，避免嵌套备份目录抢先 */
export function findZipEntry(entries, matcher) {
  let hit = null
  let hitDepth = Infinity
  for (const [path, entry] of entries) {
    if (!matcher(path.toLowerCase())) continue
    const depth = path.split('/').length
    if (depth < hitDepth) {
      hit = { path, entry }
      hitDepth = depth
    }
  }
  return hit
}

/**
 * 按相对路径精确查找条目：先看清单所在目录，再看根目录，最后才按目录边界匹配任意层级
 * （兼容导出工具在包外多套一层目录的情况）。`evilindex.js`、`notmanifest.json` 这类
 * 只有后缀相同的路径不会命中；路径大小写与清单不一致时按大小写不敏感兜底。
 * @param {Map<string, object>} entries
 * @param {string} relativePath 清单里声明的相对路径
 * @param {string} [baseDir] 清单所在目录，以 `/` 结尾
 */
export function findZipRelativeEntry(entries, relativePath, baseDir = '') {
  const target = String(relativePath ?? '').replace(/^(?:\.\/)+/, '')
  if (!target) return null
  const candidates = [baseDir ? `${baseDir}${target}` : '', target].filter(Boolean)
  for (const candidate of candidates) {
    const entry = entries.get(candidate)
    if (entry) return { path: candidate, entry }
    const lowerCandidate = candidate.toLowerCase()
    for (const [path, entry] of entries) {
      if (path.toLowerCase() === lowerCandidate) return { path, entry }
    }
  }
  const suffix = `/${target.toLowerCase()}`
  let hit = null
  let hitDepth = Infinity
  for (const [path, entry] of entries) {
    if (!path.toLowerCase().endsWith(suffix)) continue
    const depth = path.split('/').length
    if (depth < hitDepth) {
      hit = { path, entry }
      hitDepth = depth
    }
  }
  return hit
}
