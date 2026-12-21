<script setup>
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { NIcon, NInput, useMessage } from 'naive-ui'
import { ArrowUpload24Regular, Dismiss24Regular, PuzzlePiece24Filled } from '@vicons/fluent'
import AppButton from '../ui/AppButton.vue'
import AppModal from '../ui/AppModal.vue'
import { prepareImage } from '../../utils/iconUpload.js'
import {
  closePluginSubmit, openPluginSubmit, showPluginSubmit, submitAccessState, submitAccount,
  submitBusy, submitError, submitPluginToMarket, submitRestriction, submitTarget, submitTierLimits,
} from '../../composables/useRawJsonPluginMarket.js'

const message = useMessage()
const route = useRoute()
const router = useRouter()
const fileInput = ref(null)
const iconError = ref('')
const form = ref({ name: '', summary: '', description: '', category: '', tags: [], icon: '' })
const tagsText = ref('')

const plugin = computed(() => submitTarget.value)

/** 当前等级对应的提交配额；服务端未返回等级目录时不展示，避免显示错数 */
const quotaText = computed(() => {
  const account = submitAccount.value
  const tiers = submitTierLimits.value
  if (!account || !Array.isArray(tiers)) return ''
  const tier = tiers.find((item) => Number(item.tier) === Number(account.tier))
  const quotas = tier?.quotas
  if (!quotas) return ''
  return `Lv.${account.tier}：待审上限 ${quotas.plugin_pending} 个，每日可新建 ${quotas.plugin_daily} 个`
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

const canSubmit = computed(() => (
  submitAccessState.value === 'ready'
  && !submitBusy.value
  && form.value.name.trim()
  && form.value.summary.trim()
))

watch(showPluginSubmit, (visible) => {
  if (!visible) return
  iconError.value = ''
  const target = plugin.value
  form.value = {
    name: (target?.name || '').slice(0, 80),
    summary: (target?.description || '').slice(0, 200),
    description: target?.description || '',
    category: (target?.category || '生成器').slice(0, 40),
    tags: Array.isArray(target?.tags) ? [...target.tags] : [],
    icon: target?.iconUrl || '',
  }
  tagsText.value = form.value.tags.join('，')
}, { immediate: true })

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
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
}

/** 后端图标上限是「解码后 64 KB」；base64 字符数会膨胀 4/3，必须按真实字节判断 */
function dataUrlByteLength(dataUrl) {
  const match = /^data:[^;,]+;base64,(.*)$/.exec(String(dataUrl || ''))
  if (!match) return Infinity
  try {
    return atob(match[1]).length
  } catch {
    return Infinity
  }
}

async function onIconChange(event) {
  const file = event.target.files?.[0]
  if (!file) return
  iconError.value = ''
  const prepared = await prepareImage(
    file,
    { maxWidth: 128, maxHeight: 128, quality: 0.82 },
    '图标',
  )
  if (prepared.error) {
    iconError.value = prepared.error
    return
  }
  try {
    const dataUrl = await readAsDataUrl(prepared.file)
    if (dataUrlByteLength(dataUrl) > 64 * 1024) {
      iconError.value = '图标过大，请换一张更简单的图片'
      return
    }
    form.value.icon = dataUrl
  } catch (error) {
    iconError.value = error?.message || '读取图片失败'
  }
}

function clearIcon() {
  form.value.icon = ''
  iconError.value = ''
}

function retryAccess() {
  if (plugin.value) openPluginSubmit(plugin.value)
}

async function doSubmit() {
  if (!canSubmit.value) return
  const tags = tagsText.value
    .split(/[,，]/)
    .map(tag => tag.trim())
    .filter(Boolean)
    .slice(0, 6)
  try {
    await submitPluginToMarket({ ...form.value, tags })
    message.success('已提交审核，通过后会出现在插件市场的发现页')
  } catch {
    // 错误已经写进 submitError，由弹窗就地展示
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
    <div v-if="submitAccessState === 'checking'" class="ps-state">
      <p class="ps-state-text">正在确认账号状态…</p>
    </div>

    <div v-else-if="submitAccessState === 'visitor'" class="ps-state">
      <p class="ps-state-title">登录后才能提交插件</p>
      <p class="ps-state-desc">插件市场只接收登录账号提交的内容；注册需要邮箱验证，免费。</p>
      <div class="ps-state-actions">
        <AppButton variant="solid" size="sm" @click="goLogin">去登录</AppButton>
        <AppButton variant="text" size="sm" @click="closePluginSubmit">稍后再说</AppButton>
      </div>
    </div>

    <div v-else-if="submitAccessState === 'error'" class="ps-state">
      <p class="ps-state-title">无法打开提交窗口</p>
      <p class="ps-state-desc">{{ submitError || '请稍后重试' }}</p>
      <AppButton variant="outline" size="sm" @click="retryAccess">重试</AppButton>
    </div>

    <div v-else-if="submitAccessState === 'banned'" class="ps-state">
      <p class="ps-state-title">提交权限已被暂停</p>
      <p class="ps-state-desc">
        当前账号的「{{ restrictionCapability }}」权限已被暂停，恢复前无法提交新的插件。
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

    <div v-else class="ps-body">
      <p v-if="quotaText" class="ps-quota">{{ quotaText }}</p>
      <div class="ps-field">
        <label class="ps-label" for="ps-name">名称</label>
        <NInput id="ps-name" v-model:value="form.name" size="small" :maxlength="80" />
      </div>

      <div class="ps-field">
        <label class="ps-label" for="ps-summary">简介</label>
        <NInput
          id="ps-summary"
          v-model:value="form.summary"
          size="small"
          :maxlength="200"
          placeholder="一句话说明这个插件做什么"
        />
      </div>

      <div class="ps-field">
        <label class="ps-label" for="ps-category">分类</label>
        <NInput id="ps-category" v-model:value="form.category" size="small" :maxlength="40" />
      </div>

      <div class="ps-field">
        <label class="ps-label" for="ps-tags">标签</label>
        <NInput
          id="ps-tags"
          v-model:value="tagsText"
          size="small"
          placeholder="可选，用逗号分隔，最多 6 个"
        />
      </div>

      <div class="ps-field">
        <span class="ps-label">图标</span>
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
          <AppButton variant="outline" size="xs" :icon="ArrowUpload24Regular" @click="pickIcon">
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
        <p v-if="iconError" class="ps-error" role="alert">{{ iconError }}</p>
      </div>

      <div class="ps-field">
        <label class="ps-label" for="ps-description">详细说明</label>
        <NInput
          id="ps-description"
          v-model:value="form.description"
          type="textarea"
          size="small"
          :autosize="{ minRows: 3, maxRows: 6 }"
          :maxlength="4000"
          placeholder="可选：用法、参数说明、注意事项"
        />
      </div>

      <div class="ps-meta">
        <span class="ps-meta-item">插件 id：{{ plugin?.id }}</span>
        <span class="ps-meta-item">版本：v{{ plugin?.version }}</span>
        <span v-if="sourceSize" class="ps-meta-item">源码：{{ sourceSize }}</span>
      </div>

      <p class="ps-identity">
        提交身份：{{ submitAccount?.name || submitAccount?.email }}
      </p>
      <p class="ps-notice">
        通过审核后所有访客可见；管理员可能会调整名称、简介或分类等内容。
      </p>

      <p v-if="submitError" class="ps-error" role="alert">{{ submitError }}</p>
    </div>

    <template #footer>
      <div v-if="submitAccessState === 'banned'" class="app-modal-actions">
        <AppButton variant="solid" size="sm" @click="closePluginSubmit">知道了</AppButton>
      </div>
      <div v-else class="app-modal-actions">
        <AppButton variant="outline" size="sm" @click="closePluginSubmit">取消</AppButton>
        <AppButton
          variant="solid"
          size="sm"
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
.ps-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.ps-label {
  font-size: 0.8125rem;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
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
