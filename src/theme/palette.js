/**
 * 基础色阶（Primitive）—— 整站唯一的事实来源。
 * 只放纯色值，不带语义；语义映射一律写在 tokens.js。
 * 组件里禁止直接引用本文件，只能使用 tokens.js 导出的语义变量。
 */

/**
 * 层级不靠"列举灰阶"，而是靠基色 + 透明度派生（见 tokens.js）。
 * 本色阶只承担两件事：底色的实色锚点、以及调色板页的展示与未来主题系统的取色来源。
 */
export const neutral = {
  0: '#FFFFFF',
  50: '#F5F7F9',
  100: '#F0F2F5',
  150: '#E8EAED',
  175: '#E8E8E8',
  200: '#E0E0E0',
  300: '#D0D0D0',
  400: '#A0A0A0',
  500: '#808080',
  600: '#525252',
  700: '#333333',
  800: '#242424',
  825: '#1E1E1E',
  850: '#1A1A1A',
  950: '#111111',
  1000: '#0A0A0A',
}

// 强调色：高亮（搜索命中、标记）
export const highlight = {
  light: '#FADB14',
  dark: '#D4B106',
}

// 强调色：危险操作，所有红色归并到这一组。
// 深色下用更低饱和、更深的一档 —— 纯 #DC2626 在深底上过艳且刺眼
export const destructive = {
  light: '#DC2626',
  dark: '#C7383B',
}

// 强调色：警告（琥珀）。深色下用更亮的一档，否则在深底上会糊掉
export const warning = {
  light: '#D48806',
  dark: '#F0A020',
}

// 强调色：成功（绿）。浅色取 Naive 的 successColor，深色下换更亮的一档
export const success = {
  light: '#18A058',
  dark: '#63E469',
}

/**
 * 代码语法色：与 Naive Code（Atom One）同一套色相，
 * 供文档 Markdown 代码块和审核详情保持一致的高亮观感。
 */
export const syntax = {
  light: {
    comment: '#a0a1a7',
    keyword: '#a626a4',
    tag: '#e45649',
    literal: '#0184bb',
    string: '#50a14f',
    builtin: '#c18401',
    attr: '#986801',
    title: '#4078f2',
  },
  dark: {
    comment: '#5c6370',
    keyword: '#c678dd',
    tag: '#e06c75',
    literal: '#56b6c2',
    string: '#98c379',
    builtin: '#e6c07b',
    attr: '#d19a66',
    title: '#61aeee',
  },
}

/**
 * 把 hex 与 alpha 合成 rgba 字符串。
 * 不用 color-mix() 是为了兼容性 —— 老浏览器会让整条声明失效，而 rgba 不会。
 * @param {string} hex 形如 #RRGGBB 或 #RGB
 * @param {number} alpha 0~1
 */
export function alpha(hex, a) {
  let h = hex.replace('#', '')
  if (h.length === 3) h = h.replace(/./g, (c) => c + c)
  const r = parseInt(h.slice(0, 2), 16)
  const g = parseInt(h.slice(2, 4), 16)
  const b = parseInt(h.slice(4, 6), 16)
  return `rgba(${r}, ${g}, ${b}, ${a})`
}
