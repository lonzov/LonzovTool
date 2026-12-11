/**
 * 全站 § 插入快捷键（Ctrl+;）。
 *
 * § 在常见键盘上没有直接按键，MC 文本输入却高频使用；监听放在 document 捕获阶段，
 * 所有页面的输入框、文本域与可编辑区统一生效，不必在每个组件里重复注册。
 * 光标不在可编辑区时不处理，避免在按钮、列表或空页面上误吞按键。
 */

const TEXT_INPUT_TYPES = new Set(['text', 'search', 'url', 'tel', 'email', ''])

/** 只认能落文字的目标：密码/数字等控件收不下 §，内容也可能不是文本 */
function editableTarget(element) {
  if (!element || element.readOnly || element.disabled) return null
  if (element instanceof HTMLTextAreaElement) return element
  if (element instanceof HTMLInputElement) {
    return TEXT_INPUT_TYPES.has(element.type) ? element : null
  }
  return element.isContentEditable ? element : null
}

function insertIntoInput(input, text) {
  const start = input.selectionStart ?? input.value.length
  const end = input.selectionEnd ?? start
  input.setRangeText(text, start, end, 'end')
  // setRangeText 不触发 input，v-model 收不到新值
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

function insertIntoEditable(region, text) {
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) return
  const range = selection.getRangeAt(0)
  if (!region.contains(range.commonAncestorContainer)) return
  range.deleteContents()
  const node = document.createTextNode(text)
  range.insertNode(node)
  range.setStartAfter(node)
  range.collapse(true)
  selection.removeAllRanges()
  selection.addRange(range)
  region.dispatchEvent(new InputEvent('input', {
    bubbles: true,
    inputType: 'insertText',
    data: text,
  }))
}

/**
 * 注册快捷键，返回解绑函数。
 */
export function installSectionSignShortcut() {
  if (typeof document === 'undefined') return () => {}

  function onKeydown(event) {
    // 按物理键位识别分号，中文/其它键盘布局下 Ctrl+; 的 key 可能不是 ';'
    if (!event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return
    if (event.code !== 'Semicolon') return
    // 输入法组合键（选词、切候选）优先，不能在这里抢按键
    if (event.isComposing || event.keyCode === 229) return

    const target = editableTarget(document.activeElement)
    if (!target) return

    event.preventDefault()
    if (target.isContentEditable) insertIntoEditable(target, '§')
    else insertIntoInput(target, '§')
  }

  document.addEventListener('keydown', onKeydown, true)
  return () => document.removeEventListener('keydown', onKeydown, true)
}
