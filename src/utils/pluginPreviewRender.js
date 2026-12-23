/**
 * 插件预览的 HTML 渲染入口。与纯解析模块分开，避免 Node 单测加载浏览器字体/渲染依赖。
 */
import { renderRawtext } from './mcTextRender.js'
import { parsePluginPreview } from './pluginPreview.js'

/** 解析并渲染为 HTML；渲染失败也归入不规范，调用方据此忽略或显示红色报错 */
export function buildPluginPreview(raw, { lookup, simulator, allowCommand = true } = {}) {
  const parsed = parsePluginPreview(raw, { allowCommand })
  if (!parsed.ok) return { ...parsed, html: '' }
  try {
    const html = renderRawtext(parsed.elements, { lookup, simulator })
    if (!html) {
      return { ...parsed, ok: false, error: '预览无法渲染', html: '' }
    }
    return { ...parsed, html }
  } catch (error) {
    return { ...parsed, ok: false, error: error?.message || '预览无法渲染', html: '' }
  }
}
