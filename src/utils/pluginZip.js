/**
 * 最小 ZIP 写入器（仅 store，不压缩）。
 *
 * 插件包本身上限只有 2 MB，用 store 足够；避免为了“下载已安装插件”再引入一个压缩库。
 * 生成结构：本地文件头 + 文件内容 + 中央目录 + EOCD。
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index++) {
    let value = index
    for (let bit = 0; bit < 8; bit++) {
      value = (value & 1) ? (0xEDB88320 ^ (value >>> 1)) : (value >>> 1)
    }
    table[index] = value >>> 0
  }
  return table
})()

function crc32(bytes) {
  let crc = 0xFFFFFFFF
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xFF] ^ (crc >>> 8)
  return (crc ^ 0xFFFFFFFF) >>> 0
}

function dosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear())
  const time = ((date.getHours() & 0x1F) << 11) | ((date.getMinutes() & 0x3F) << 5) | (Math.floor(date.getSeconds() / 2) & 0x1F)
  const day = (((year - 1980) & 0x7F) << 9) | (((date.getMonth() + 1) & 0x0F) << 5) | (date.getDate() & 0x1F)
  return { time, day }
}

function writeU16(view, offset, value) {
  view.setUint16(offset, value, true)
}

function writeU32(view, offset, value) {
  view.setUint32(offset, value, true)
}

function utf8(text) {
  return new TextEncoder().encode(text)
}

/**
 * @param {{ path: string, bytes: Uint8Array }[]} files
 * @returns {Blob}
 */
export function buildZip(files) {
  const encoder = new TextEncoder()
  const { time, day } = dosDateTime()
  const localParts = []
  const centralParts = []
  let offset = 0

  for (const file of files) {
    const nameBytes = encoder.encode(file.path)
    const data = file.bytes
    const crc = crc32(data)
    const localHeader = new Uint8Array(30 + nameBytes.length)
    const localView = new DataView(localHeader.buffer)
    writeU32(localView, 0, 0x04034B50)
    writeU16(localView, 4, 20)
    writeU16(localView, 6, 0x0800)
    writeU16(localView, 8, 0)
    writeU16(localView, 10, time)
    writeU16(localView, 12, day)
    writeU32(localView, 14, crc)
    writeU32(localView, 18, data.length)
    writeU32(localView, 22, data.length)
    writeU16(localView, 26, nameBytes.length)
    writeU16(localView, 28, 0)
    localHeader.set(nameBytes, 30)
    localParts.push(localHeader, data)

    const centralHeader = new Uint8Array(46 + nameBytes.length)
    const centralView = new DataView(centralHeader.buffer)
    writeU32(centralView, 0, 0x02014B50)
    writeU16(centralView, 4, 20)
    writeU16(centralView, 6, 20)
    writeU16(centralView, 8, 0x0800)
    writeU16(centralView, 10, 0)
    writeU16(centralView, 12, time)
    writeU16(centralView, 14, day)
    writeU32(centralView, 16, crc)
    writeU32(centralView, 20, data.length)
    writeU32(centralView, 24, data.length)
    writeU16(centralView, 28, nameBytes.length)
    writeU16(centralView, 30, 0)
    writeU16(centralView, 32, 0)
    writeU16(centralView, 34, 0)
    writeU16(centralView, 36, 0)
    writeU32(centralView, 38, 0)
    writeU32(centralView, 42, offset)
    centralHeader.set(nameBytes, 46)
    centralParts.push(centralHeader)

    offset += localHeader.length + data.length
  }

  const centralSize = centralParts.reduce((total, part) => total + part.length, 0)
  const end = new Uint8Array(22)
  const endView = new DataView(end.buffer)
  writeU32(endView, 0, 0x06054B50)
  writeU16(endView, 4, 0)
  writeU16(endView, 6, 0)
  writeU16(endView, 8, files.length)
  writeU16(endView, 10, files.length)
  writeU32(endView, 12, centralSize)
  writeU32(endView, 16, offset)
  writeU16(endView, 20, 0)

  return new Blob([...localParts, ...centralParts, end], { type: 'application/zip' })
}

function dataUrlToBytes(dataUrl) {
  const match = /^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/i.exec(String(dataUrl || ''))
  if (!match) return null
  try {
    const binary = atob(match[2])
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
    const ext = match[1] === 'jpeg' || match[1] === 'jpg' ? 'jpg' : match[1]
    return { bytes, ext }
  } catch {
    return null
  }
}

function safeRelativePath(value) {
  if (typeof value !== 'string') return ''
  const path = value.trim()
  if (!path || path.length > 200 || path.startsWith('/') || path.includes('\\') || path.split('/').includes('..')) {
    return ''
  }
  return path
}

/**
 * 把已安装插件重新打包成 zip；manifest 就是本地清单，changelog 只在清单指向时写入。
 * @param {{ manifest: object, source: string, iconUrl?: string, changelog?: string }} plugin
 * @returns {Blob}
 */
export function buildPluginZip(plugin) {
  const manifest = { ...plugin.manifest }
  const entry = safeRelativePath(manifest.entry) || 'index.js'
  const safeEntry = entry === 'manifest.json' ? 'index.js' : entry
  if (manifest.entry !== undefined) manifest.entry = safeEntry
  const changelogPath = safeRelativePath(manifest.changelog)
  if (changelogPath) manifest.changelog = changelogPath
  else delete manifest.changelog
  const files = [
    { path: 'manifest.json', bytes: utf8(`${JSON.stringify(manifest, null, 2)}\n`) },
    { path: safeEntry, bytes: utf8(String(plugin.source || '')) },
  ]

  if (changelogPath && plugin.changelog) {
    files.push({ path: changelogPath, bytes: utf8(String(plugin.changelog)) })
  }

  const icon = dataUrlToBytes(plugin.iconUrl)
  if (icon) {
    files.push({ path: `icon.${icon.ext}`, bytes: icon.bytes })
  }
  return buildZip(files)
}

/** 触发浏览器下载；URL 在点击后释放，避免长驻内存 */
export function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  anchor.rel = 'noopener'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
