/**
 * 插件清单 preview 字段（T显 rawjson）的解析、校验与渲染。
 *
 * 提交弹窗/源码清单可直接粘贴 T显导入支持的命令或 JSON；展示前与审核时统一走这里，
 * 无法解析或元素不合法的内容不渲染。后端只约束单行与 JSON 语法，语义校验在宿主完成。
 */
import { parseRawJsonInput } from './rawJsonInput.js'

/**
 * @param {string} raw
 * @param {{ allowCommand?: boolean }} [options]
 */
export function parsePluginPreview(raw, { allowCommand = true } = {}) {
  const source = String(raw ?? '')
  if (!source.trim()) return { ok: false, empty: true, error: '', elements: [] }
  if (/[\r\n]/.test(source)) {
    return { ok: false, empty: false, error: '预览只允许单行，换行请写成 \\n', elements: [] }
  }
  try {
    const parsed = parseRawJsonInput(source, { validate: true, allowCommand })
    return {
      ok: true,
      empty: false,
      error: '',
      elements: parsed.elements,
      json: parsed.json,
      itype: parsed.itype,
      target: parsed.target,
      pos: parsed.pos,
    }
  } catch (error) {
    return { ok: false, empty: false, error: error?.message || '预览不规范', elements: [] }
  }
}

/** 提交市场时把命令或带空白的 JSON 归一成单行纯 JSON；空值返回空串 */
export function normalizePluginPreview(raw) {
  const parsed = parsePluginPreview(raw, { allowCommand: true })
  if (parsed.empty) return ''
  if (!parsed.ok) throw new Error(parsed.error || '预览不规范')
  return JSON.stringify({ rawtext: parsed.elements })
}

/** 清单/审核侧的预览格式检查：单行 + 纯 JSON 语法 + 可渲染语义 */
export function validatePluginPreviewForManifest(raw) {
  const source = String(raw ?? '')
  if (!source.trim()) return ''
  if (/[\r\n]/.test(source)) return '预览只允许单行，换行请写成 \\n'
  try {
    JSON.parse(source)
  } catch {
    return '预览不是合法的 JSON'
  }
  const parsed = parsePluginPreview(source, { allowCommand: false })
  if (!parsed.ok) return `预览不符合要求：${parsed.error}`
  return ''
}
