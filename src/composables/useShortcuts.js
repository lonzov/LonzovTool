import { reactive } from 'vue'

/**
 * 站点快捷键注册表与可配置绑定（模块级单例）。
 *
 * 快捷键既要在各自组件里匹配，又要能被设置面板列出、改写和关闭，因此绑定值
 * 统一放在这里并持久化；组件只按 id 查询是否命中，不再写死按键组合。
 * Ctrl+滚轮是滚轮手势而不是键盘事件，只登记展示信息，不参与按键匹配。
 */

const STORAGE_KEY = 'lonzovtool-shortcuts'
const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta'])
const MODIFIER_LABELS = { ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', meta: 'Meta' }
const KEY_LABELS = {
  enter: 'Enter',
  space: 'Space',
  tab: 'Tab',
  escape: 'Esc',
  backspace: 'Backspace',
  delete: 'Delete',
  arrowup: '↑',
  arrowdown: '↓',
  arrowleft: '←',
  arrowright: '→',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  home: 'Home',
  end: 'End',
  plus: '+',
}

export const SHORTCUTS = [
  {
    id: 'insert-section',
    label: '插入 §',
    description: '在光标处插入格式化符号',
    defaults: ['ctrl+;'],
    editable: true,
  },
  { id: 'undo', label: '撤销', defaults: ['ctrl+z'], editable: true },
  { id: 'redo', label: '重做', defaults: ['ctrl+shift+z', 'ctrl+y'], editable: true },
  {
    id: 'finish-edit',
    label: '收起编辑中的元素',
    description: '结束就地编辑，收起展开的元素条',
    defaults: ['ctrl+enter', 'alt+enter'],
    editable: true,
  },
  { id: 'zoom-preview', label: '缩放预览', display: 'Ctrl + 滚轮', editable: false },
]

function defaultBindings() {
  const map = {}
  for (const shortcut of SHORTCUTS) {
    if (shortcut.editable) map[shortcut.id] = [...shortcut.defaults]
  }
  return map
}

function readStoredBindings() {
  if (typeof window === 'undefined') return null
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || 'null')
    return raw && typeof raw === 'object' ? raw : null
  } catch {
    return null
  }
}

export const shortcutBindings = reactive(defaultBindings())

const stored = readStoredBindings()
if (stored) {
  for (const shortcut of SHORTCUTS) {
    if (!shortcut.editable || !Array.isArray(stored[shortcut.id])) continue
    shortcutBindings[shortcut.id] = stored[shortcut.id].filter(item => typeof item === 'string' && item)
  }
}

function persist() {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(shortcutBindings))
  } catch {
    // 隐私模式下写不进去只影响下次打开，当前会话照常生效
  }
}

export function setShortcutBinding(id, combos) {
  shortcutBindings[id] = [...combos]
  persist()
}

/** 恢复全部快捷键的默认组合 */
export function resetShortcutBindings() {
  for (const shortcut of SHORTCUTS) {
    if (!shortcut.editable) continue
    shortcutBindings[shortcut.id] = [...shortcut.defaults]
  }
  persist()
}

function normalizeKey(key) {
  if (!key) return ''
  if (key === ' ') return 'space'
  if (key === '+') return 'plus'
  return key.toLowerCase()
}

/** 把一次按键规范化成绑定串；只按修饰键时返回空串（单按 Ctrl 不算组合键） */
export function comboFromEvent(event) {
  if (!event || event.isComposing || MODIFIER_KEYS.has(event.key)) return ''
  const parts = []
  // macOS 的 Cmd 与 Ctrl 视为同一个修饰键，绑定串只记 ctrl，两端行为一致
  if (event.ctrlKey || event.metaKey) parts.push('ctrl')
  if (event.altKey) parts.push('alt')
  if (event.shiftKey) parts.push('shift')
  const key = normalizeKey(event.key)
  if (!key) return ''
  parts.push(key)
  return parts.join('+')
}

function formatKey(key) {
  if (KEY_LABELS[key]) return KEY_LABELS[key]
  return key.length === 1 ? key.toUpperCase() : key.charAt(0).toUpperCase() + key.slice(1)
}

export function formatCombo(combo) {
  return combo.split('+').map(part => MODIFIER_LABELS[part] || formatKey(part)).join(' + ')
}

/** 一条快捷键可能绑多个组合（例如重做同时保留 Ctrl+Shift+Z 与 Ctrl+Y） */
export function formatBinding(combos) {
  return combos.map(formatCombo).join(' / ')
}

/** 捕获组合键期间，全站快捷键全部让路，避免刚按下的键又被旧绑定消费一次 */
let capturing = false

export function setShortcutCapture(value) {
  capturing = Boolean(value)
}

export function isShortcutCapturing() {
  return capturing
}

export function matchesShortcut(id, event) {
  if (capturing) return false
  const combo = comboFromEvent(event)
  if (!combo) return false
  return (shortcutBindings[id] || []).includes(combo)
}
