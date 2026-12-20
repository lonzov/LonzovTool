import glyphMap from '../data/glyph-map.json'

const shortcodes = glyphMap.shortcodes ?? {}

// nbsp 在字形表里是空格子，游戏里按不换行空格显示；直接映射到私有区码点会落到系统字体
const CHAR_OVERRIDES = { E0FF: '\u00A0' }

const charByShortcode = new Map(
  Object.entries(shortcodes).map(([name, hex]) => [
    name,
    CHAR_OVERRIDES[hex.toUpperCase()] ?? String.fromCodePoint(parseInt(hex, 16)),
  ]),
)

const shortcodeByHex = new Map()
for (const [name, hex] of Object.entries(shortcodes)) {
  const key = hex.toUpperCase()
  if (!shortcodeByHex.has(key)) shortcodeByHex.set(key, name)
}

const RE_SHORTCODE = /:([A-Za-z0-9_]+):/g

/**
 * 把文本中的已知表情短代码 :name: 替换为对应字符，未知短代码原样保留。
 * @param {string} text
 * @returns {string}
 */
export function resolveEmoticonShortcodes(text) {
  return String(text ?? '').replace(RE_SHORTCODE, (match, name) => charByShortcode.get(name) ?? match)
}

/**
 * 取码点对应的规范表情短代码；一码多名称时取 emoticons.json 中的首个名称。
 * @param {string} hex 码点十六进制串，大小写不敏感
 * @returns {string|null}
 */
export function getEmoticonShortcode(hex) {
  return shortcodeByHex.get(String(hex).toUpperCase()) ?? null
}
