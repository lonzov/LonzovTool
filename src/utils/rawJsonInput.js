/**
 * T显 rawjson 输入解析：编辑器导入与插件预览共用同一套命令提取/元素筛选规则。
 * 编辑器导入沿用原有宽松行为；插件预览额外传入 validate 做元素字段校验。
 */
import { parseJsonWithHint } from './jsonError.js'
import { validateElement } from './rawJsonValidate.js'

/**
 * @param {string} text 用户输入的原始文本
 * @param {{ validate?: boolean, allowCommand?: boolean }} [options]
 * @returns {{ elements: object[], json: object, itype: string, target: string, pos: string }}
 */
export function parseRawJsonInput(text, { validate = false, allowCommand = true } = {}) {
  const raw = String(text ?? '').trim()
  if (!raw) throw new Error('请输入指令')
  let jsonStr
  let itype = 'tellraw'
  let target = '@a'
  let pos = 'actionbar'
  if (allowCommand) {
    const t1 = raw.match(/\/?tellraw\s+(\S+)\s+(.+)/s)
    if (t1) {
      target = t1[1]
      jsonStr = t1[2]
      itype = 'tellraw'
    } else {
      const t2 = raw.match(/\/?titleraw\s+(\S+)\s+(\S+)\s+(.+)/s)
      if (t2) {
        target = t2[1]
        pos = t2[2]
        jsonStr = t2[3]
        itype = 'titleraw'
      } else if (raw.startsWith('{')) {
        jsonStr = raw
      } else {
        throw new Error('格式错误：需要 tellraw 或 titleraw 开头，或直接粘贴 JSON 对象')
      }
    }
  } else {
    if (!raw.startsWith('{')) throw new Error('需要使用 JSON 对象（以 { 开头）')
    jsonStr = raw
  }
  // 不用裸 JSON.parse：它的报错文案各浏览器不一致，用户看不懂
  const json = parseJsonWithHint(jsonStr)
  if (!json.rawtext || !Array.isArray(json.rawtext)) throw new Error('缺少 rawtext 数组')
  const valid = json.rawtext
    .filter(el => el && typeof el === 'object' && !Array.isArray(el))
    .filter(el => (
      el.text !== undefined
      || el.selector !== undefined
      || el.score !== undefined
      || el.translate !== undefined
    ))
  if (valid.length === 0) throw new Error('未找到有效元素')
  if (validate) {
    for (let index = 0; index < valid.length; index++) {
      const issue = validateElement(valid[index])[0]
      if (issue) throw new Error(`第 ${index + 1} 个元素：${issue.msg}`)
    }
  }
  return { elements: valid, json, itype, target, pos }
}
