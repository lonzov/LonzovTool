/**
 * T显 rawtext 元素的字段校验。独立成纯函数，供编辑器验证与插件预览解析复用。
 * 校验顺序与游戏一致：translate > text > score > selector。
 */
export function validateElement(el) {
  const errors = []

  if (!el || typeof el !== 'object' || Array.isArray(el)) {
    return [{ field: 'element', msg: '元素必须是对象' }]
  }

  if (el.translate !== undefined) {
    if (typeof el.translate !== 'string') errors.push({ field: 'translate', msg: '键名必须是字符串' })
    else if (el.translate === '') errors.push({ field: 'translate', msg: '键名不能为空' })
    if (el.with !== undefined) {
      if (Array.isArray(el.with)) {
        for (let wi = 0; wi < el.with.length; wi++) {
          if (typeof el.with[wi] !== 'string') {
            errors.push({ field: 'with', msg: `参数 ${wi + 1} 必须是字符串` })
          }
        }
      } else if (!el.with.rawtext || !Array.isArray(el.with.rawtext)) {
        errors.push({ field: 'with', msg: 'with 必须是参数数组或 rawtext 对象' })
      }
    }
  } else if (el.text !== undefined) {
    if (typeof el.text !== 'string') errors.push({ field: 'text', msg: '文本必须是字符串' })
    else if (el.text === '') errors.push({ field: 'text', msg: '文本不能为空' })
  } else if (el.selector !== undefined) {
    if (typeof el.selector !== 'string') errors.push({ field: 'selector', msg: '选择器必须是字符串' })
    else if (!el.selector.startsWith('@')) errors.push({ field: 'selector', msg: '选择器需要以 @ 开头' })
  } else if (el.score !== undefined) {
    if (!el.score || typeof el.score !== 'object') {
      errors.push({ field: 'score', msg: '记分板必须是对象' })
    } else {
      if (!el.score.name) errors.push({ field: 'score.name', msg: '记分项缺少 name' })
      if (!el.score.objective) errors.push({ field: 'score.objective', msg: '记分项缺少 objective' })
    }
  } else {
    errors.push({ field: 'type', msg: '未知的元素类型' })
  }

  return errors
}
