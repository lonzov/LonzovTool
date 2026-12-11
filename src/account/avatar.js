import { createAvatar } from '@dicebear/core'
import { identicon } from '@dicebear/collection'

function svgToDataUri(svg) {
  const bytes = new TextEncoder().encode(svg)
  let binary = ''
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  }
  const encode = globalThis.btoa
  return typeof encode === 'function'
    ? `data:image/svg+xml;base64,${encode(binary)}`
    : `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}

/**
 * 账号头像由 uid 派生 Identicon：同一账号跨设备一致，服务端不存图。
 * 只用 uid 作 seed，不用邮箱，避免从头像反推联系方式。
 */
export function avatarDataUri(uid, size = 28) {
  const seed = String(uid || '').trim()
  if (!seed) return ''
  return svgToDataUri(createAvatar(identicon, { seed, size }).toString())
}
