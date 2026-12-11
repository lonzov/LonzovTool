/**
 * 文档标注块（callout）。
 *
 * 同一套卡片支持两种写法，渲染结果完全一致：
 *
 *   :::tip[自定义标题]
 *   正文
 *   :::
 *
 *   > [!TIP]
 *   > 正文
 *
 * 类型固定为 note / tip / info / important / warning / caution；
 * info 与 note 共用蓝色档位，实际视觉只有五档。
 */

const CALLOUT_TYPES = new Set(['note', 'tip', 'info', 'important', 'warning', 'caution'])

// GitHub 风格没有标题语法，默认标题就是类型名；容器写法可用 [标题] 覆盖
const DEFAULT_TITLES = {
  note: 'NOTE',
  tip: 'TIP',
  info: 'INFO',
  important: 'IMPORTANT',
  warning: 'WARNING',
  caution: 'CAUTION',
}

const OPEN_RE = /^:::([a-z]+)\s*(?:\[([^\]]*)\])?\s*$/
const CLOSE_RE = /^:::\s*$/

function lineText(state, line) {
  return state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]).trim()
}

/** :::type[label] …… ::: 容器，内部继续按 Markdown 解析（可嵌套同类容器） */
function containerRule(state, startLine, endLine, silent) {
  // 缩进 4 格以上属于代码块，交给 code 规则
  if (state.sCount[startLine] - state.blkIndent >= 4) return false

  const match = OPEN_RE.exec(lineText(state, startLine))
  if (!match) return false
  const type = match[1].toLowerCase()
  if (!CALLOUT_TYPES.has(type)) return false
  if (silent) return true

  let depth = 0
  let closeLine = -1
  for (let line = startLine + 1; line < endLine; line += 1) {
    const text = lineText(state, line)
    if (CLOSE_RE.test(text)) {
      if (depth === 0) {
        closeLine = line
        break
      }
      depth -= 1
    } else if (OPEN_RE.test(text)) {
      depth += 1
    }
  }
  // 没有闭合的 ::: 按普通段落处理，避免把后面整篇文档吞进卡片
  if (closeLine === -1) return false

  const open = state.push('callout_open', 'div', 1)
  open.block = true
  open.map = [startLine, closeLine]
  open.meta = { type, label: (match[2] || '').trim() }

  const prevParentType = state.parentType
  const prevLineMax = state.lineMax
  state.parentType = 'callout'
  state.lineMax = closeLine
  state.md.block.tokenize(state, startLine + 1, closeLine)
  state.parentType = prevParentType
  state.lineMax = prevLineMax

  const close = state.push('callout_close', 'div', -1)
  close.block = true
  state.line = closeLine + 1
  return true
}

/**
 * > [!TYPE] 写法：在 block 解析完成后把外层 blockquote 换成同一种 token，
 * 并从首个段落里剥掉标记行。
 */
function alertRule(state) {
  const tokens = state.tokens
  for (let index = 0; index < tokens.length; index += 1) {
    const open = tokens[index]
    if (open.type !== 'blockquote_open') continue

    let depth = 0
    let closeIndex = -1
    for (let scan = index; scan < tokens.length; scan += 1) {
      if (tokens[scan].type === 'blockquote_open') depth += 1
      if (tokens[scan].type === 'blockquote_close') {
        depth -= 1
        if (depth === 0) {
          closeIndex = scan
          break
        }
      }
    }
    if (closeIndex === -1) continue

    const paragraph = tokens[index + 1]
    const inline = tokens[index + 2]
    if (paragraph?.type !== 'paragraph_open' || inline?.type !== 'inline') continue

    const match = /^\[!([a-zA-Z]+)\]\s*(?:\n|$)/.exec(inline.content)
    if (!match) continue
    const type = match[1].toLowerCase()
    if (!CALLOUT_TYPES.has(type)) continue

    // 标记行从 inline 子节点里一并剥掉，否则渲染出来会看到原文
    const children = inline.children || []
    if (children[0]?.type === 'text') {
      children[0].content = children[0].content.replace(/^\[![a-zA-Z]+\]\s*/, '')
    }
    while (
      children.length > 0
      && (children[0].type === 'softbreak' || (children[0].type === 'text' && !children[0].content))
    ) {
      children.shift()
    }
    inline.content = inline.content.replace(/^\[![a-zA-Z]+\]\s*\n?/, '')

    open.type = 'callout_open'
    open.meta = { type, label: '' }
    tokens[closeIndex].type = 'callout_close'
  }
}

export function calloutPlugin(md) {
  md.block.ruler.before('fence', 'callout', containerRule, {
    alt: ['paragraph', 'reference', 'blockquote', 'list'],
  })
  // 必须等 inline 规则跑完：children 是那一步才生成的，提前改会找不到文本节点
  md.core.ruler.after('inline', 'callout_alerts', alertRule)

  md.renderer.rules.callout_open = (tokens, idx) => {
    const { type, label } = tokens[idx].meta
    const title = label ? md.renderInline(label) : DEFAULT_TITLES[type]
    return `<div class="md-callout md-callout--${type}">\n`
      + '<p class="md-callout-title"><span class="md-callout-dot" aria-hidden="true"></span>'
      + `<span class="md-callout-label">${title}</span></p>\n`
      + '<div class="md-callout-body">\n'
  }

  md.renderer.rules.callout_close = () => '</div>\n</div>\n'
}
