import assert from 'node:assert/strict'
import test from 'node:test'
import { parseRawJsonInput } from '../../src/utils/rawJsonInput.js'
import {
  normalizePluginPreview,
  parsePluginPreview,
  validatePluginPreviewForManifest,
} from '../../src/utils/pluginPreview.js'

const RAW_JSON = '{"rawtext":[{"text":"§6预览\\n第二行"}]}'

test('T显导入解析支持 tellraw / titleraw / 裸 JSON，并可选元素校验', () => {
  for (const input of [
    RAW_JSON,
    `tellraw @a ${RAW_JSON}`,
    `/tellraw @a ${RAW_JSON}`,
    `titleraw @a actionbar ${RAW_JSON}`,
  ]) {
    const parsed = parseRawJsonInput(input, { validate: true })
    assert.equal(parsed.elements.length, 1)
    assert.equal(parsed.elements[0].text, '§6预览\n第二行')
  }
  assert.throws(() => parseRawJsonInput('不是 JSON'), /格式错误/)
  assert.throws(() => parseRawJsonInput('{"rawtext":[]}'), /未找到有效元素/)
  assert.throws(() => parseRawJsonInput('{"rawtext":[{"text":123}]}', { validate: true }), /第 1 个元素/)
  assert.throws(
    () => parseRawJsonInput(`tellraw @a ${RAW_JSON}`, { validate: true, allowCommand: false }),
    /JSON 对象/,
  )
})

test('预览解析：单行、rawtext 结构与元素合法性', () => {
  assert.equal(parsePluginPreview('').empty, true)
  assert.equal(parsePluginPreview(RAW_JSON).ok, true)
  assert.equal(parsePluginPreview(`tellraw @a ${RAW_JSON}`).ok, true)
  assert.match(parsePluginPreview(`${RAW_JSON}\n`).error, /单行/)
  assert.match(parsePluginPreview('{"rawtext":[{"text":"a"}]}\r').error, /单行/)
  assert.match(parsePluginPreview('{"rawtext":[').error, /JSON|格式|内容/)
  assert.match(parsePluginPreview('{"rawtext":[]}').error, /未找到有效元素/)
  assert.match(parsePluginPreview('{"rawtext":[{"text":""}]}').error, /第 1 个元素/)
  assert.match(parsePluginPreview('{"rawtext":[{"selector":"a"}]}').error, /@/)
})

test('提交归一：纯 JSON、tellraw 都归一成单行纯 JSON', () => {
  const normalized = normalizePluginPreview(`tellraw @a ${RAW_JSON}`)
  assert.equal(normalized, RAW_JSON)
  assert.equal(normalizePluginPreview('   '), '')
  assert.throws(() => normalizePluginPreview('{"rawtext":[{"text":"a"}]}\n'), /单行/)
})

test('清单预览校验：要求单行纯 JSON 且可渲染，空值放行', () => {
  assert.equal(validatePluginPreviewForManifest(''), '')
  assert.equal(validatePluginPreviewForManifest('   '), '')
  assert.equal(validatePluginPreviewForManifest(RAW_JSON), '')
  assert.match(validatePluginPreviewForManifest(`tellraw @a ${RAW_JSON}`), /JSON 对象|JSON/)
  assert.match(validatePluginPreviewForManifest(`${RAW_JSON}\n`), /单行/)
  assert.match(validatePluginPreviewForManifest('{"rawtext":[{"text":1}]}'), /JSON|元素|预览/)
  assert.match(validatePluginPreviewForManifest('{"rawtext":[]}'), /未找到有效元素|预览/)
})
