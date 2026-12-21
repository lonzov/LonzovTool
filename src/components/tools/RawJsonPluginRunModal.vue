<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { NColorPicker, NInput, NInputNumber, NSelect, NSwitch, useMessage } from 'naive-ui'
import AppButton from '../ui/AppButton.vue'
import AppModal from '../ui/AppModal.vue'
import MarkdownRenderer from '../MarkdownRenderer.vue'
import RawJsonPreviewBox from './RawJsonPreviewBox.vue'
import RawJsonPluginCheckboxField from './RawJsonPluginCheckboxField.vue'
import {
  applyGeneration, buildDefaultOptions, buildPluginInput, closePluginRun, enabledPlugins,
  openPluginDrawer, pluginIdentity, pluginList, pluginRunDraft, pluginRunId, pluginRunTargetIdx,
  pluginRunText, runInstalledPlugin, showPluginRun,
} from '../../composables/useRawJsonPlugins.js'
import { closeEditModal, encodeEscapes, formText as editorFormText } from '../../composables/useRawJsonEditor.js'
import { loadPersistedFieldOptions, persistFieldOptions } from '../../utils/pluginPersistence.js'
import { renderMcText, renderRawtext } from '../../utils/mcTextRender.js'
import { checkboxSelectionError } from '../../utils/pluginRuntime.js'
import { lookupTranslate } from '../../composables/useRawJsonLang.js'
import { simulator } from '../../composables/useRawJsonSimulator.js'
import {
  debugBinding, pluginDebugIdentity, pluginDebugRevision,
} from '../../composables/useRawJsonPluginDebug.js'

const message = useMessage()

const formText = ref('')
const formOptions = ref({})
const previewHtml = ref('')
const previewMarkdown = ref('')
const previewKind = ref('')
const previewCount = ref(1)
const previewError = ref('')
const previewBusy = ref(false)
const generating = ref(false)

/** 预览只渲染这么多字符：mcfc 每个字符生成节点，超过阈值会拖垮主线程 */
const PREVIEW_MAX_CHARS = 20000
const ERROR_MAX_CHARS = 300

let previewController = null
let previewTimer = null
let generateController = null

const currentPlugin = computed(() => (
  enabledPlugins.value.find(plugin => pluginIdentity(plugin) === pluginRunId.value) || null
))
const debugError = computed(() => {
  const binding = debugBinding.value
  const plugin = currentPlugin.value
  if (!binding || binding.status !== 'error' || !plugin) return ''
  return binding.pluginId === pluginIdentity(plugin) ? binding.error : ''
})

/** 插件声明 textInput:false 时不显示输入文本框；input.text 依然从目标元素带入，插件可按需读取 */
const showTextInput = computed(() => currentPlugin.value?.textInput !== false)

const formErrors = computed(() => {
  const errors = {}
  for (const field of currentPlugin.value?.fields || []) {
    if (field.type !== 'checkbox') continue
    const error = checkboxSelectionError(field, formOptions.value[field.key])
    if (error) errors[field.key] = error
  }
  return errors
})
const hasFormError = computed(() => Object.keys(formErrors.value).length > 0)

function formErrorText(plugin) {
  for (const field of plugin?.fields || []) {
    if (formErrors.value[field.key]) return `${field.label}：${formErrors.value[field.key]}`
  }
  return ''
}

function formatPluginError(error) {
  const text = String(error?.message || error || '插件运行失败')
  return text.length > ERROR_MAX_CHARS ? `${text.slice(0, ERROR_MAX_CHARS)}…` : text
}

/** 估算结果渲染后的字符数，只用于决定预览是否省略 */
function countResultChars(result) {
  if (result?.kind === 'text') return result.text.length
  if (result?.kind !== 'elements') return 0
  let total = 0
  const visit = (element) => {
    if (!element || typeof element !== 'object') return
    if (typeof element.text === 'string') total += element.text.length
    if (typeof element.translate === 'string') total += element.translate.length
    if (Array.isArray(element.with)) {
      for (const value of element.with) total += String(value ?? '').length
    } else if (element.with?.rawtext) {
      element.with.rawtext.forEach(visit)
    }
  }
  result.elements.forEach(visit)
  return total
}

const pluginOptions = computed(() => enabledPlugins.value.map(plugin => ({
  label: plugin.name,
  value: pluginIdentity(plugin),
})))

const targetHint = computed(() => {
  if (previewKind.value === 'display') return '纯展示插件只生成预览，不会修改编辑器内容'
  if (pluginRunDraft.value) return '生成的文本会填回编辑弹窗，仍可继续修改后再保存'
  return pluginRunTargetIdx.value === null
    ? '生成结果会追加到元素列表末尾'
    : '生成结果会替换当前文本元素'
})

function initOptions() {
  const plugin = currentPlugin.value
  formOptions.value = plugin
    ? { ...buildDefaultOptions(plugin.fields), ...loadPersistedFieldOptions(plugin) }
    : {}
}

function cancelPreview() {
  clearTimeout(previewTimer)
  previewTimer = null
  previewController?.abort()
  previewController = null
  previewBusy.value = false
}

function cancelGenerate() {
  generateController?.abort()
  generateController = null
  generating.value = false
}

/** 关闭弹窗时两个运行都要中止：生成结果不能在用户取消后继续写回编辑器 */
function closeRun() {
  cancelGenerate()
  closePluginRun()
}

async function refreshPreview({ immediate = false } = {}) {
  const plugin = currentPlugin.value
  if (!plugin) return
  clearTimeout(previewTimer)
  const run = async () => {
    const errorText = formErrorText(plugin)
    if (errorText) {
      previewController?.abort()
      previewController = null
      previewBusy.value = false
      previewHtml.value = ''
      previewMarkdown.value = ''
      previewKind.value = ''
      previewCount.value = 1
      previewError.value = errorText
      return
    }
    const controller = new AbortController()
    previewController?.abort()
    previewController = controller
    previewBusy.value = true
    previewError.value = ''
    try {
      const result = await runInstalledPlugin(
        pluginIdentity(plugin),
        buildPluginInput(plugin, formText.value, formOptions.value),
        { signal: controller.signal, commitStorage: false },
      )
      if (previewController !== controller) return
      previewKind.value = result.kind
      previewMarkdown.value = result.kind === 'display' ? result.markdown : ''
      previewCount.value = result.kind === 'elements' ? result.elements.length : 1
      if (countResultChars(result) > PREVIEW_MAX_CHARS) {
        previewHtml.value = ''
        previewMarkdown.value = ''
        previewError.value = '结果较长，已省略预览（不影响生成）'
        return
      }
      previewHtml.value = result.kind === 'text'
        ? renderMcText(result.text)
        : result.kind === 'elements'
          ? renderRawtext(result.elements, { lookup: lookupTranslate, simulator: simulator.value })
          : ''
    } catch (error) {
      if (previewController !== controller || error?.message === '已取消') return
      previewHtml.value = ''
      previewMarkdown.value = ''
      previewKind.value = ''
      previewError.value = formatPluginError(error)
    } finally {
      if (previewController === controller) previewBusy.value = false
    }
  }
  if (immediate) await run()
  else previewTimer = setTimeout(run, 350)
}

function onOptionChange() {
  const plugin = currentPlugin.value
  if (plugin) persistFieldOptions(plugin, formOptions.value)
  refreshPreview()
}

function onCheckboxChange(field, value) {
  formOptions.value[field.key] = value
  onOptionChange()
}

function onTextInput() {
  refreshPreview()
}

function resetForm() {
  cancelGenerate()
  formText.value = pluginRunText.value
  initOptions()
  previewHtml.value = ''
  previewMarkdown.value = ''
  previewKind.value = ''
  previewError.value = ''
  previewCount.value = 1
  refreshPreview({ immediate: true })
}

watch(showPluginRun, (visible) => {
  if (visible) {
    resetForm()
  } else {
    cancelGenerate()
    cancelPreview()
  }
})

watch(pluginRunId, () => {
  cancelGenerate()
  if (!showPluginRun.value) return
  initOptions()
  refreshPreview({ immediate: true })
})

/** 插件在弹窗打开期间被停用或卸载时，退到下一个可用插件 */
watch(enabledPlugins, () => {
  if (!showPluginRun.value) return
  if (!currentPlugin.value && enabledPlugins.value.length) {
    pluginRunId.value = pluginIdentity(enabledPlugins.value[0])
  }
})

// 本地调试写回新源码后，弹窗开着时立即重跑预览；已有输入保留，只补上清单新增字段的默认值。
watch(pluginDebugRevision, () => {
  if (!showPluginRun.value) return
  const plugin = currentPlugin.value
  if (!plugin || pluginIdentity(plugin) !== pluginDebugIdentity.value) return
  const defaults = buildDefaultOptions(plugin.fields)
  for (const [key, value] of Object.entries(defaults)) {
    if (!(key in formOptions.value)) formOptions.value[key] = value
  }
  refreshPreview({ immediate: true })
})

function onShowChange(visible) {
  if (!visible) closeRun()
  else showPluginRun.value = true
}

async function doGenerate() {
  const plugin = currentPlugin.value
  if (!plugin || generating.value) return
  const errorText = formErrorText(plugin)
  if (errorText) {
    message.warning(errorText)
    return
  }
  const controller = new AbortController()
  generateController?.abort()
  generateController = controller
  generating.value = true
  previewError.value = ''
  try {
    const result = await runInstalledPlugin(
      pluginIdentity(plugin),
      buildPluginInput(plugin, formText.value, formOptions.value),
      { signal: controller.signal },
    )
    // 用户在等待期间关闭弹窗/切换插件：结果作废，不能偷偷写回编辑器
    if (generateController !== controller || !showPluginRun.value || pluginRunId.value !== pluginIdentity(plugin)) return
    if (result.kind === 'display') {
      previewKind.value = 'display'
      previewMarkdown.value = result.markdown
      previewHtml.value = ''
      previewCount.value = 1
      message.info('展示已更新，不会修改编辑器内容')
      return
    }
    if (pluginRunDraft.value && result.kind === 'text') {
      editorFormText.value = encodeEscapes(result.text)
      message.success('已填入文本')
      closeRun()
      return
    }
    // 多元素结果放不进单个文本草稿：先收起编辑弹窗，再按元素条落点写入
    if (pluginRunDraft.value) closeEditModal()
    const count = applyGeneration(result)
    message.success(count > 1 ? `已生成 ${count} 个元素` : '已生成文本')
    closeRun()
  } catch (error) {
    if (generateController !== controller || error?.message === '已取消') return
    previewHtml.value = ''
    previewMarkdown.value = ''
    previewKind.value = ''
    previewError.value = formatPluginError(error)
  } finally {
    if (generateController === controller) {
      generateController = null
      generating.value = false
    }
  }
}

function goInstall() {
  closeRun()
  // 装过但全停用的情况，直接落到已安装列表去开开关
  openPluginDrawer(pluginList.value.length ? 'installed' : 'import')
}

onBeforeUnmount(() => {
  cancelGenerate()
  cancelPreview()
})
</script>

<template>
  <AppModal
    :show="showPluginRun"
    title="插件生成"
    :max-width="560"
    :max-height-offset="110"
    content-scrollable
    :auto-focus="false"
    @update:show="onShowChange"
  >
    <div v-if="!enabledPlugins.length" class="run-empty">
      <p class="run-empty-title">{{ pluginList.length ? '没有已启用的插件' : '还没有安装插件' }}</p>
      <p class="run-empty-desc">
        {{ pluginList.length ? '在插件抽屉的已安装列表里启用一个插件，再回来生成。' : '导入插件包后，就能在这里配置参数并生成内容。' }}
      </p>
      <AppButton variant="outline" size="sm" @click="goInstall">
        {{ pluginList.length ? '去启用' : '前往安装' }}
      </AppButton>
    </div>

    <div v-else class="run-body">
      <div class="run-field">
        <label class="run-label" for="plugin-select">插件</label>
        <NSelect
          id="plugin-select"
          v-model:value="pluginRunId"
          :options="pluginOptions"
          size="small"
        />
      </div>

      <div v-for="field in currentPlugin?.fields || []" :key="field.key" class="run-field">
        <label class="run-label" :for="`plugin-field-${field.key}`">{{ field.label }}</label>

        <NInput
          v-if="field.type === 'text'"
          :id="`plugin-field-${field.key}`"
          v-model:value="formOptions[field.key]"
          size="small"
          :placeholder="field.placeholder"
          @update:value="onOptionChange"
        />
        <NInput
          v-else-if="field.type === 'textarea'"
          :id="`plugin-field-${field.key}`"
          v-model:value="formOptions[field.key]"
          type="textarea"
          size="small"
          :autosize="{ minRows: 2, maxRows: 5 }"
          :placeholder="field.placeholder"
          @update:value="onOptionChange"
        />
        <NInputNumber
          v-else-if="field.type === 'number'"
          :id="`plugin-field-${field.key}`"
          v-model:value="formOptions[field.key]"
          size="small"
          :min="field.min"
          :max="field.max"
          @update:value="onOptionChange"
        />
        <NColorPicker
          v-else-if="field.type === 'color'"
          :id="`plugin-field-${field.key}`"
          v-model:value="formOptions[field.key]"
          size="small"
          :modes="['hex']"
          :show-alpha="false"
          @update:value="onOptionChange"
        />
        <NSelect
          v-else-if="field.type === 'select'"
          :id="`plugin-field-${field.key}`"
          v-model:value="formOptions[field.key]"
          :options="field.options"
          size="small"
          @update:value="onOptionChange"
        />
        <NSwitch
          v-else-if="field.type === 'switch'"
          :id="`plugin-field-${field.key}`"
          v-model:value="formOptions[field.key]"
          size="small"
          class="run-switch"
          @update:value="onOptionChange"
        />
        <RawJsonPluginCheckboxField
          v-else-if="field.type === 'checkbox'"
          :id="`plugin-field-${field.key}`"
          :field="field"
          :model-value="formOptions[field.key]"
          :invalid="Boolean(formErrors[field.key])"
          @update:model-value="value => onCheckboxChange(field, value)"
        />
        <p v-if="formErrors[field.key]" class="run-field-error">{{ formErrors[field.key] }}</p>
      </div>

      <div v-if="showTextInput" class="run-field">
        <label class="run-label" for="plugin-input-text">输入文本</label>
        <NInput
          id="plugin-input-text"
          v-model:value="formText"
          type="textarea"
          class="run-input-mono"
          :autosize="{ minRows: 2, maxRows: 5 }"
          placeholder="插件接收这段文本；留空时由插件自己决定"
          spellcheck="false"
          @update:value="onTextInput"
        />
        <p class="run-hint">{{ targetHint }}</p>
      </div>

      <p v-if="debugError" class="run-debug-error" role="status">
        本地调试更新失败：{{ debugError }}（当前仍使用上一版）
      </p>

      <div class="run-preview">
        <div class="run-preview-head">
          <span class="run-label">{{ previewKind === 'display' ? '展示' : '预览' }}</span>
          <span v-if="previewBusy" class="run-preview-state">生成中…</span>
          <span v-else-if="previewCount > 1" class="run-preview-state">{{ previewCount }} 个元素</span>
        </div>
        <!-- 固定高度：生成中、错误与结果之间切换不跳变，和主预览区同一套游戏渲染 -->
        <div class="run-preview-stage" :class="{ 'run-preview-stage--display': previewKind === 'display' }">
          <div v-if="previewKind === 'display'" class="run-display">
            <MarkdownRenderer :raw="previewMarkdown" :allow-html="false" :allow-remote-images="false" />
          </div>
          <RawJsonPreviewBox v-else-if="previewHtml" :html="previewHtml" :zoomable="false" fill />
          <p
            v-else
            class="run-preview-empty"
            :class="{ 'run-preview-empty--error': previewError }"
          >
            {{ previewError || '暂无预览' }}
          </p>
        </div>
      </div>
    </div>

    <template #footer>
      <div class="app-modal-actions">
        <AppButton variant="outline" size="sm" @click="closeRun">
          {{ previewKind === 'display' ? '关闭' : '取消' }}
        </AppButton>
        <AppButton
          v-if="previewKind !== 'display'"
          variant="solid"
          size="sm"
          :disabled="!currentPlugin || hasFormError"
          :loading="generating"
          @click="doGenerate"
        >
          生成
        </AppButton>
      </div>
    </template>
  </AppModal>
</template>

<style scoped>
.run-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.run-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
/* 开关不要被拉伸成整行，靠左对齐 */
.run-switch { align-self: flex-start; }
.run-label {
  font-size: 12px;
  font-weight: 400;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
.run-hint { margin: 0; font-size: 11px; color: var(--muted-foreground); transition: color 0.4s ease; }
.run-field-error { margin: 0; font-size: 11px; color: var(--destructive); transition: color 0.4s ease; }
.run-debug-error {
  margin: 0;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--muted);
  color: var(--destructive);
  font-size: 12px;
  line-height: 1.55;
  word-break: break-word;
  transition: background-color 0.4s ease, border-color 0.4s ease, color 0.4s ease;
}

.run-input-mono :deep(.n-input__textarea-el),
.run-input-mono :deep(.n-input__input-el) {
  font-family: 'Cascadia Code', 'Fira Code', 'SF Mono', Consolas, monospace;
  font-size: 13px;
  line-height: 1.7;
}

.run-preview {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 4px;
  border-top: 1px dashed var(--border);
  transition: border-color 0.4s ease;
}
.run-preview-head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.run-preview-state { margin-left: auto; font-size: 11px; color: var(--muted-foreground); transition: color 0.4s ease; }
/* 预览容器固定高度：加载态、错误态与结果之间切换不会把弹窗顶来顶去 */
.run-preview-stage {
  display: flex;
  height: 150px;
}
.run-preview-stage :deep(.preview-stage) { flex: 1; min-width: 0; }
.run-preview-stage--display { height: min(300px, 38vh); overflow: auto; }
.run-display {
  width: 100%;
  overflow: auto;
  padding: 12px 14px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
}
.run-display :deep(.md-content) { font-size: 13px; line-height: 1.65; }
.run-display :deep(.md-content > :first-child) { margin-top: 0; }
.run-display :deep(.md-content > :last-child) { margin-bottom: 0; }
.run-preview-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  margin: 0;
  padding: 0 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--muted);
  font-size: 12px;
  line-height: 1.6;
  text-align: center;
  color: var(--muted-foreground);
  transition: background-color 0.4s ease, border-color 0.4s ease, color 0.4s ease;
}
.run-preview-empty--error {
  padding: 8px 16px;
  color: var(--destructive);
  white-space: pre-line;
  word-break: break-all;
}

.run-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 28px 12px;
  text-align: center;
}
.run-empty-title { margin: 0; font-size: 14px; font-weight: 600; color: var(--foreground); transition: color 0.4s ease; }
.run-empty-desc {
  margin: 0 0 6px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
</style>
