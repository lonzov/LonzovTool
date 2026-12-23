<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { NForm, NFormItem, NIcon, NInput, useMessage } from 'naive-ui'
import { ArrowUpload24Regular, Dismiss24Regular, PuzzlePiece24Filled } from '@vicons/fluent'
import AppButton from '../ui/AppButton.vue'
import AppModal from '../ui/AppModal.vue'
import { prepareImage } from '../../utils/iconUpload.js'
import { parsePluginPreview } from '../../utils/pluginPreview.js'
import {
  closePluginSubmit, openPluginSubmit, showPluginSubmit, submitAccessState, submitAccount,
  submitBusy, submitError, submitPluginToMarket, submitRestriction, submitTarget, submitTierLimits,
} from '../../composables/useRawJsonPluginMarket.js'

const message = useMessage()
const route = useRoute()
const router = useRouter()
const fileInput = ref(null)
const formRef = ref(null)
const iconError = ref('')
const submitErrorEl = ref(null)
const form = ref({ name: '', summary: '', description: '', category: '', tagsText: '', icon: '', preview: '' })
/** 关闭时保留最后一次状态，避免弹窗退场动画里内容先变成别的状态 */
const viewState = ref(submitAccessState.value)

const MAX_TAGS = 6
const MAX_TAG_LENGTH = 7
const MAX_NAME_LENGTH = 80
const MAX_SUMMARY_LENGTH = 200
const MAX_CATEGORY_LENGTH = 40
const MAX_DESCRIPTION_LENGTH = 4000
const ICON_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp']
const ICON_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp']
const ICON_DATA_URL_RE = /^data:image\/(?:png|jpe?g|webp);base64,/i
/** 后端图标上限是「解码后 64 KB」；base64 字符数会膨胀 4/3，必须按真实字节判断 */
const ICON_MAX_DECODED_BYTES = 64 * 1024

const plugin = computed(() => submitTarget.value)

/** 当前等级对应的提交配额；服务端未返回等级目录时不展示，避免显示错数 */
const quotaText = computed(() => {
  const account = submitAccount.value
  const tiers = submitTierLimits.value
  if (!account || !Array.isArray(tiers)) return ''
  const tier = tiers.find((item) => Number(item.tier) === Number(account.tier))
  const quotas = tier?.quotas
  if (!quotas) return ''
  return `Lv.${account.tier}：最多 ${quotas.plugin_pending} 个插件同时待审，每天最多提交 ${quotas.plugin_daily} 个新插件`
})

const submitIdentity = computed(() => submitAccount.value?.name || submitAccount.value?.email || '当前账号')

/** 旧版后端对字段校验只回泛化提示；补一句可排查方向，具体字段原因由服务端给出时原样展示 */
const submitErrorText = computed(() => {
  const text = String(submitError.value || '')
  if (text === '请求参数不合法') {
    return '提交内容未通过校验，请检查名称、简介、分类、标签和图标后重试'
  }
  return text
})

/** 剩余时长只取最大的两级单位，避免「3 天 4 小时 12 分钟」后面继续堆秒数 */
function formatDuration(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0))
  if (!total) return ''
  const days = Math.floor(total / 86400)
  const hours = Math.floor((total % 86400) / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  if (days > 0) return hours > 0 ? `${days} 天 ${hours} 小时` : `${days} 天`
  if (hours > 0) return minutes > 0 ? `${hours} 小时 ${minutes} 分钟` : `${hours} 小时`
  return minutes > 0 ? `${minutes} 分钟` : '不足 1 分钟'
}

function formatLocalDateTime(seconds) {
  const value = Number(seconds)
  if (!Number.isFinite(value) || value <= 0) return ''
  const date = new Date(value * 1000)
  const pad = number => String(number).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** 暂停信息只用于展示，恢复时刻由服务端下发的时间戳换算成本地时间 */
const restriction = computed(() => submitRestriction.value)
const restrictionCapability = computed(() => restriction.value?.capabilityLabel || '提交插件到市场')
const restrictionRemaining = computed(() => formatDuration(restriction.value?.remainingSeconds))
const restrictionRecoverAt = computed(() => formatLocalDateTime(restriction.value?.expiresAt))

function goLogin() {
  const redirect = route.fullPath
  closePluginSubmit()
  router.push({ path: '/login', query: { redirect } })
}

const sourceSize = computed(() => {
  const bytes = Number(plugin.value?.bytes) || 0
  if (!bytes) return ''
  return bytes < 1024 ? `${bytes} B` : `${Math.max(1, Math.round(bytes / 1024))} KB`
})

const canSubmit = computed(() => submitAccessState.value === 'ready' && !submitBusy.value)

watch(showPluginSubmit, (visible) => {
  if (!visible) return
  viewState.value = submitAccessState.value
  iconError.value = ''
  const target = plugin.value
  form.value = {
    name: (target?.name || '').slice(0, MAX_NAME_LENGTH),
    summary: (target?.description || '').slice(0, MAX_SUMMARY_LENGTH),
    description: target?.description || '',
    category: (target?.category || '生成器').slice(0, MAX_CATEGORY_LENGTH),
    tagsText: Array.isArray(target?.tags) ? target.tags.join('，') : '',
    icon: target?.iconUrl || '',
    preview: target?.preview || '',
  }
  nextTick(() => formRef.value?.restoreValidation())
}, { immediate: true })

watch(submitAccessState, (state) => {
  if (state !== 'idle') viewState.value = state
})

/** 错误提示在滚动内容区底部，出现时滚到可见位置；输入框聚焦则由各字段校验负责 */
watch(submitError, async (value) => {
  if (!value || viewState.value !== 'ready') return
  await nextTick()
  submitErrorEl.value?.scrollIntoView?.({ block: 'nearest' })
})

function pickIcon() {
  const input = fileInput.value
  if (!input) return
  input.value = ''
  input.click()
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('读取图标失败，请重新选择'))
    reader.readAsDataURL(file)
  })
}

function dataUrlByteLength(dataUrl) {
  const match = /^data:[^;,]+;base64,(.*)$/.exec(String(dataUrl || ''))
  if (!match) return Infinity
  try {
    return atob(match[1]).length
  } catch {
    return Infinity
  }
}

function isAllowedIconFile(file) {
  const extension = (file.name.split('.').pop() || '').toLowerCase()
  if (ICON_EXTENSIONS.includes(extension)) return true
  // 少数来源的文件名没有扩展名，退回 MIME 判断
  return !file.name.includes('.') && ICON_MIME_TYPES.includes(file.type)
}

async function onIconChange(event) {
  const file = event.target.files?.[0]
  if (!file) return
  iconError.value = ''
  if (submitError.value) submitError.value = ''
  if (!isAllowedIconFile(file)) {
    iconError.value = '图标仅支持 PNG、JPEG 或 WEBP 图片'
    return
  }
  const prepared = await prepareImage(
    file,
    { maxWidth: 128, maxHeight: 128, quality: 0.82 },
    '图标',
  )
  if (prepared.error) {
    // 通用图片工具的文案面向「图床链接」等场景，插件图标只走本地上传，换成这里的说法
    if (prepared.error.includes('仅支持')) {
      iconError.value = '图标仅支持 PNG、JPEG 或 WEBP 图片'
    } else if (prepared.error.includes('无法在本机压缩')) {
      iconError.value = '图标过大，请换一张更简单的图片'
    } else {
      iconError.value = prepared.error
    }
    return
  }
  try {
    const dataUrl = await readAsDataUrl(prepared.file)
    if (!ICON_DATA_URL_RE.test(dataUrl)) {
      iconError.value = '图标仅支持 PNG、JPEG 或 WEBP 图片'
      return
    }
    if (dataUrlByteLength(dataUrl) > ICON_MAX_DECODED_BYTES) {
      iconError.value = '图标压缩后仍超过 64 KB，请换一张更简单的图片'
      return
    }
    form.value.icon = dataUrl
  } catch (error) {
    iconError.value = error?.message || '读取图标失败，请重新选择'
  }
}

function clearIcon() {
  form.value.icon = ''
  iconError.value = ''
  if (submitError.value) submitError.value = ''
}

function retryAccess() {
  if (plugin.value) openPluginSubmit(plugin.value)
}

/** 标签按中英文逗号切分；长度按 UTF-16 码元计（与后端 String.length 口径一致），先去重再计数量 */
function parseTags(text) {
  const rawTags = String(text || '')
    .split(/[,，]/)
    .map(tag => tag.trim())
    .filter(Boolean)
  const tooLong = rawTags.find(tag => tag.length > MAX_TAG_LENGTH)
  if (tooLong) {
    const chars = [...tooLong]
    const shown = chars.length > 12 ? `${chars.slice(0, 12).join('')}…` : tooLong
    return { error: `标签「${shown}」不能超过 ${MAX_TAG_LENGTH} 个字符`, tags: [] }
  }
  const seen = new Set()
  const tags = []
  for (const tag of rawTags) {
    if (seen.has(tag)) continue
    seen.add(tag)
    tags.push(tag)
  }
  if (tags.length > MAX_TAGS) return { error: `最多添加 ${MAX_TAGS} 个标签`, tags: [] }
  return { error: '', tags }
}

function textLengthRule(label, max) {
  return {
    validator: (_, value) => {
      if (String(value ?? '').trim().length > max) {
        return new Error(`${label}不能超过 ${max} 个字符`)
      }
      return true
    },
    trigger: ['input', 'blur'],
  }
}

function requiredTextRule(label, max) {
  return {
    validator: (_, value) => {
      const text = String(value ?? '').trim()
      if (!text) return new Error(`请填写${label}`)
      if (text.length > max) return new Error(`${label}不能超过 ${max} 个字符`)
      return true
    },
    trigger: ['input', 'blur'],
  }
}

// 必填标记交给 Naive 的 NFormItem required（星号与配色由 Naive 主题统一处理），
// 这里只提供与后端一致的具体中文校验原因。
const rules = {
  name: [requiredTextRule('名称', MAX_NAME_LENGTH)],
  summary: [requiredTextRule('简介', MAX_SUMMARY_LENGTH)],
  category: [textLengthRule('分类', MAX_CATEGORY_LENGTH)],
  tagsText: [{
    validator: (_, value) => {
      const { error } = parseTags(value)
      return error ? new Error(error) : true
    },
    trigger: ['input', 'blur'],
  }],
  description: [textLengthRule('详细说明', MAX_DESCRIPTION_LENGTH)],
  preview: [{
    validator: (_, value) => {
      const text = String(value ?? '').trim()
      if (!text) return true
      const parsed = parsePluginPreview(text)
      return parsed.ok ? true : new Error(`预览不符合要求：${parsed.error}`)
    },
    trigger: ['input', 'blur'],
  }],
}

function clearSubmitError() {
  if (submitError.value) submitError.value = ''
}

async function doSubmit() {
  if (!canSubmit.value) return
  iconError.value = ''
  submitError.value = ''
  try {
    await formRef.value?.validate()
  } catch {
    // Naive 只标红字段，不负责把滚动区定位到第一个错误；从底部点提交时补上定位与聚焦
    await nextTick()
    const feedback = document.querySelector('.ps-form .n-form-item-feedback--error')
    feedback?.scrollIntoView?.({ block: 'center' })
    feedback?.closest('.n-form-item')?.querySelector('input, textarea')?.focus({ preventScroll: true })
    return
  }
  const { tags } = parseTags(form.value.tagsText)
  try {
    await submitPluginToMarket({
      name: form.value.name,
      summary: form.value.summary,
      description: form.value.description,
      category: form.value.category,
      tags,
      icon: form.value.icon,
      preview: form.value.preview,
    })
    message.success('已提交审核，通过后会出现在插件市场的发现页')
  } catch {
    // 失败原因已由 submitPluginToMarket 写入 submitError；权限暂停会切到 banned 状态
  }
}
</script>

<template>
  <AppModal
    :show="showPluginSubmit"
    title="提交到市场"
    description="提交后进入审核队列，通过前不会出现在发现页。"
    :max-width="560"
    :max-height-offset="110"
    content-scrollable
    :auto-focus="false"
    :z-index="2300"
    @update:show="value => !value && closePluginSubmit()"
  >
    <div v-if="viewState === 'checking'" class="ps-state">
      <p class="ps-state-text" role="status">正在确认登录状态和提交权限…</p>
    </div>

    <div v-else-if="viewState === 'visitor'" class="ps-state">
      <p class="ps-state-title">登录后才能提交插件</p>
      <p class="ps-state-desc">提交需要登录账号；市场只展示账号昵称，不展示邮箱。没有账号可以注册，注册需要邮箱验证。</p>
      <div class="ps-state-actions">
        <AppButton variant="solid" @click="goLogin">去登录</AppButton>
        <AppButton variant="outline" @click="closePluginSubmit">稍后再说</AppButton>
      </div>
    </div>

    <div v-else-if="viewState === 'error'" class="ps-state">
      <p class="ps-state-title">暂时无法打开提交窗口</p>
      <p class="ps-state-desc">{{ submitErrorText || '请稍后重试' }}</p>
      <div class="ps-state-actions">
        <AppButton variant="outline" @click="retryAccess">重试</AppButton>
        <AppButton variant="text" @click="closePluginSubmit">关闭</AppButton>
      </div>
    </div>

    <div v-else-if="viewState === 'banned'" class="ps-state">
      <p class="ps-state-title">提交权限已被暂停</p>
      <p class="ps-state-desc">
        当前账号的「{{ restrictionCapability }}」权限已被暂停，恢复前不能提交新插件。
      </p>
      <dl class="ps-limit">
        <div v-if="restriction?.reason" class="ps-limit-row">
          <dt>原因</dt>
          <dd>{{ restriction.reason }}</dd>
        </div>
        <div v-if="restrictionRemaining" class="ps-limit-row">
          <dt>剩余时长</dt>
          <dd>{{ restrictionRemaining }}</dd>
        </div>
        <div v-if="restrictionRecoverAt" class="ps-limit-row">
          <dt>预计恢复</dt>
          <dd>{{ restrictionRecoverAt }}</dd>
        </div>
      </dl>
    </div>

    <div v-else-if="viewState === 'ready'" class="ps-body">
      <p v-if="quotaText" class="ps-quota">{{ quotaText }}</p>

      <NForm
        ref="formRef"
        class="ps-form"
        :model="form"
        :rules="rules"
        :disabled="submitBusy"
        label-placement="top"
        require-mark-placement="right-hanging"
        @submit.prevent
      >
        <NFormItem label="名称" path="name" required>
          <NInput
            v-model:value="form.name"
            size="small"
            :maxlength="MAX_NAME_LENGTH"
            @update:value="clearSubmitError"
          />
        </NFormItem>

        <NFormItem label="简介" path="summary" required>
          <NInput
            v-model:value="form.summary"
            size="small"
            :maxlength="MAX_SUMMARY_LENGTH"
            placeholder="一句话说明这个插件做什么"
            @update:value="clearSubmitError"
          />
        </NFormItem>

        <NFormItem label="分类" path="category">
          <NInput
            v-model:value="form.category"
            size="small"
            :maxlength="MAX_CATEGORY_LENGTH"
            @update:value="clearSubmitError"
          />
        </NFormItem>

        <NFormItem label="标签" path="tagsText">
          <NInput
            v-model:value="form.tagsText"
            size="small"
            placeholder="可选，用逗号分隔，最多 6 个"
            @update:value="clearSubmitError"
          />
        </NFormItem>

        <NFormItem
          label="图标"
          :validation-status="iconError ? 'error' : undefined"
          :feedback="iconError || undefined"
        >
          <div class="ps-icon-row">
            <span class="ps-icon">
              <img v-if="form.icon" :src="form.icon" alt="" />
              <NIcon v-else :component="PuzzlePiece24Filled" :size="18" />
            </span>
            <input
              ref="fileInput"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              class="ps-file"
              @change="onIconChange"
            />
            <AppButton
              variant="outline"
              size="xs"
              :icon="ArrowUpload24Regular"
              @click="pickIcon"
            >
              选择图片
            </AppButton>
            <AppButton
              v-if="form.icon"
              variant="text"
              size="xs"
              icon-only
              :icon="Dismiss24Regular"
              label="移除图标"
              @click="clearIcon"
            />
          </div>
        </NFormItem>

        <NFormItem label="详细说明" path="description">
          <NInput
            v-model:value="form.description"
            type="textarea"
            size="small"
            :autosize="{ minRows: 3, maxRows: 6 }"
            :maxlength="MAX_DESCRIPTION_LENGTH"
            placeholder="可选：用法、参数说明、注意事项"
            @update:value="clearSubmitError"
          />
        </NFormItem>

        <NFormItem label="预览（Raw JSON）" path="preview">
          <NInput
            v-model:value="form.preview"
            size="small"
            placeholder="可选，单行 Raw JSON；可粘贴 /tellraw 或 JSON"
            @update:value="clearSubmitError"
          />
        </NFormItem>
      </NForm>

      <div class="ps-meta">
        <span class="ps-meta-item">插件 id：{{ plugin?.id }}</span>
        <span class="ps-meta-item">版本：v{{ plugin?.version }}</span>
        <span v-if="sourceSize" class="ps-meta-item">源码：{{ sourceSize }}</span>
      </div>

      <p class="ps-identity">提交身份：{{ submitIdentity }}</p>
      <p class="ps-notice">
        通过审核后所有访客可见；管理员可能调整名称、简介、分类或标签，也可能直接修改源码。
      </p>

      <p v-if="submitError" ref="submitErrorEl" class="ps-error" role="alert">{{ submitErrorText }}</p>
    </div>

    <template #footer>
      <div v-if="viewState === 'banned'" class="app-modal-actions">
        <AppButton variant="solid" @click="closePluginSubmit">知道了</AppButton>
      </div>
      <div v-else-if="viewState === 'checking'" class="app-modal-actions">
        <AppButton variant="outline" @click="closePluginSubmit">取消</AppButton>
      </div>
      <div v-else-if="viewState === 'ready'" class="app-modal-actions">
        <AppButton variant="outline" @click="closePluginSubmit">取消</AppButton>
        <AppButton
          variant="solid"
          :disabled="!canSubmit"
          :loading="submitBusy"
          @click="doSubmit"
        >
          提交审核
        </AppButton>
      </div>
    </template>
  </AppModal>
</template>

<style scoped>
.ps-body { display: flex; flex-direction: column; gap: 14px; }
.ps-form { display: flex; flex-direction: column; }
.ps-form :deep(.n-form-item) { margin-bottom: 8px; }
.ps-form :deep(.n-form-item:last-of-type) { margin-bottom: 0; }
/* Naive 默认给反馈区预留 one-line 高度，没有错误时也会撑出 24px 空档；
   这里只去掉空反馈的占位，错误出现时仍按正常 feedback 高度展开。 */
.ps-form :deep(.n-form-item-feedback-wrapper) { min-height: 0; }
.ps-form :deep(.n-form-item-feedback-wrapper:empty) { display: none; }
.ps-file { display: none; }
.ps-icon-row { display: flex; align-items: center; gap: 8px; }
.ps-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  flex-shrink: 0;
  border-radius: var(--radius-md);
  border: 1px solid var(--border);
  background: var(--muted);
  color: var(--muted-foreground);
  overflow: hidden;
  transition: background-color 0.4s ease, border-color 0.4s ease, color 0.4s ease;
}
.ps-icon img { width: 100%; height: 100%; object-fit: cover; }

.ps-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
  padding-top: 4px;
  border-top: 1px dashed var(--border);
  font-size: 0.75rem;
  color: var(--muted-foreground);
  transition: color 0.4s ease, border-color 0.4s ease;
}
.ps-identity {
  margin: 0;
  font-size: 0.875rem;
  line-height: 1.6;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
.ps-notice {
  margin: 0;
  padding-top: 12px;
  border-top: 1px dashed var(--border);
  font-size: 0.875rem;
  line-height: 1.6;
  color: var(--muted-foreground);
  transition: color 0.4s ease, border-color 0.4s ease;
}
.ps-error {
  margin: 0;
  font-size: 0.875rem;
  line-height: 1.6;
  color: var(--destructive);
  white-space: pre-line;
  word-break: break-all;
  transition: color 0.4s ease;
}

.ps-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 26px 16px;
  text-align: center;
}
.ps-state-title { margin: 0; font-size: 0.9375rem; font-weight: 600; color: var(--foreground); transition: color 0.4s ease; }
.ps-state-desc {
  margin: 0 0 6px;
  max-width: 360px;
  font-size: 0.875rem;
  line-height: 1.6;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
.ps-state-text { margin: 0; font-size: 0.875rem; color: var(--muted-foreground); transition: color 0.4s ease; }
.ps-state-actions { display: flex; align-items: center; gap: 8px; }
/* 暂停原因与期限按「标签 + 值」成行，值用正文色，避免关键信息掉进辅助层级 */
.ps-limit {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
  max-width: 380px;
  margin: 2px 0 0;
  text-align: left;
}
.ps-limit-row { display: flex; gap: 10px; }
.ps-limit-row dt {
  flex: none;
  width: 4.5em;
  font-size: 0.875rem;
  line-height: 1.6;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
.ps-limit-row dd {
  margin: 0;
  min-width: 0;
  font-size: 0.875rem;
  line-height: 1.6;
  color: var(--foreground);
  word-break: break-word;
  transition: color 0.4s ease;
}
/* 配额是提交前的约束条件，按正文呈现，不单独包容器 */
.ps-quota {
  margin: 0;
  font-size: 0.875rem;
  line-height: 1.6;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
</style>
