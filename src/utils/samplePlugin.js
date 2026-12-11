/**
 * 内置示例插件源码：一个覆盖全部参数控件与两种返回形态的测试插件。
 * 它的产出只是样例数据，重点在于让新用户一次看到表单渲染、输入数据与
 * 文本 / 元素两种结果长什么样；写自己的插件时可以从这份骨架往外改。
 */
export const SAMPLE_PLUGIN_SOURCE = `/* @plugin
{
  "id": "lonzov.sample-all",
  "name": "示例 · 全能力",
  "version": "2.0.0",
  "author": "小舟工具箱",
  "apiVersion": 1,
  "category": "示例",
  "description": "覆盖全部参数控件与两种返回形态的测试插件：改参数可看表单刷新，切换输出方式可得纯文本或元素组。",
  "fields": [
    { "key": "title", "type": "text", "label": "标题", "default": "小舟", "placeholder": "显示在结果最前面" },
    { "key": "note", "type": "textarea", "label": "说明", "default": "这是一段用于测试多行输入的说明。", "placeholder": "支持多行" },
    { "key": "count", "type": "number", "label": "重复次数", "default": 3, "min": 1, "max": 12 },
    { "key": "accent", "type": "color", "label": "强调色", "default": "#55FFFF" },
    {
      "key": "style",
      "type": "select",
      "label": "样式",
      "default": "none",
      "options": [
        { "label": "无", "value": "none" },
        { "label": "粗体", "value": "bold" },
        { "label": "斜体", "value": "italic" },
        { "label": "下划线", "value": "underline" }
      ]
    },
    {
      "key": "mode",
      "type": "select",
      "label": "输出方式",
      "default": "elements",
      "options": [
        { "label": "元素组", "value": "elements" },
        { "label": "纯文本", "value": "text" }
      ]
    },
    { "key": "repeat", "type": "switch", "label": "追加重复标记", "default": true }
  ]
}
*/
function toRgb(hex) {
  const value = String(hex || '').replace('#', '')
  const full = value.length === 3
    ? value.split('').map(function (char) { return char + char }).join('')
    : value
  const number = parseInt(full, 16)
  if (isNaN(number)) return [255, 255, 255]
  return [(number >> 16) & 255, (number >> 8) & 255, number & 255]
}

function nearestColor(palette, hex) {
  const rgb = toRgb(hex)
  let best = palette[0]
  let bestDistance = Infinity
  for (let index = 0; index < palette.length; index++) {
    const candidate = palette[index]
    const target = toRgb(candidate.hex)
    const dr = target[0] - rgb[0]
    const dg = target[1] - rgb[1]
    const db = target[2] - rgb[2]
    const distance = dr * dr + dg * dg + db * db
    if (distance < bestDistance) {
      bestDistance = distance
      best = candidate
    }
  }
  return best
}

function styleCode(style) {
  if (style === 'bold') return '§l'
  if (style === 'italic') return '§o'
  // 小写 §n 是材料铜色，下划线要用大写 §N；宿主预览与插件产出保持同一约定
  if (style === 'underline') return '§N'
  return ''
}

export default {
  generate: function (input) {
    const options = input.options || {}
    const count = Math.floor(Number(options.count))
    if (!(count >= 1 && count <= 12)) throw new Error('重复次数需要在 1 到 12 之间')
    const accent = nearestColor(input.palette, options.accent)
    const style = styleCode(options.style)
    const title = String(options.title || '示例')
    const note = String(options.note || '')
    const body = String(input.text || '')

    if (options.mode === 'text') {
      const parts = ['§' + accent.code + style + title + '§r']
      if (body) parts.push(body)
      if (note) parts.push('§7' + note + '§r')
      parts.push('§8[' + input.plugin.id + '@' + input.plugin.version + ']')
      return { text: parts.join(' ') }
    }

    const elements = [{ text: '§' + accent.code + style + title + '§r' }]
    if (body) elements.push({ text: ' ' + body })
    elements.push(
      { text: ' §7金币 ' },
      { score: { name: '@s', objective: 'demo_score' } },
      { text: ' §7| ' },
      { selector: '@p' },
    )
    if (options.repeat) {
      for (let index = 0; index < count; index++) {
        elements.push({ text: ' §' + accent.code + '·' + (index + 1) })
      }
    }
    if (note) {
      elements.push(
        { text: ' ' },
        { translate: '%%2', with: { rawtext: [{ selector: '@s' }, { text: note }] } },
      )
    }
    elements.push({ text: ' §8' + input.plugin.version })
    return { elements: elements }
  },
}
`
