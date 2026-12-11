<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { NForm, NFormItem, NIcon, NInput, NInputNumber, NSelect, useMessage } from 'naive-ui'
import { LockClosed24Regular } from '@vicons/fluent'
import AppButton from '../../components/ui/AppButton.vue'
import AppModal from '../../components/ui/AppModal.vue'
import ConsoleSpin from './ConsoleSpin.vue'
import { confirmDialog } from '../../composables/useConfirm.js'
import { consoleFetch } from '../consoleRequest.js'
import { useSensitiveTrust } from '../useSensitiveTrust.js'

const props = defineProps({
  show: { type: Boolean, default: false },
  uid: { type: Number, default: 0 },
  accountLabel: { type: String, default: '' },
})
const emit = defineEmits(['update:show', 'updated'])

const message = useMessage()
const { ensureTrust } = useSensitiveTrust()

const MAX_REASON = 200
/** 层级夹在插件详情抽屉（2100）与身份确认弹窗（2200）之间：从抽屉打开时盖住抽屉，ensureTrust 的确认弹窗又能盖住本弹窗 */
const MODAL_Z_INDEX = 2150
const PRESET_DURATIONS = [
  { label: '1 小时', value: 3600 },
  { label: '1 天', value: 86400 },
  { label: '7 天', value: 604800 },
  { label: '30 天', value: 2592000 },
  { label: '自定义', value: 0 },
]
const UNIT_SECONDS = { hour: 3600, day: 86400 }

const bans = ref([])
const capabilities = ref([])
const loading = ref(false)
const errorText = ref('')
const removingId = ref(0)
const submitting = ref(false)
const submitted = ref(false)
const form = ref({ capability: '', duration: 86400, amount: 1, unit: 'day', reason: '' })

const baseUrl = computed(() => `/api/v1/console/members/${props.uid}/bans`)
const bannedCapabilities = computed(() => new Set(bans.value.map((ban) => ban.capability)))
const capabilityOptions = computed(() => (
  capabilities.value
    .filter((item) => item?.code && !bannedCapabilities.value.has(item.code))
    .map((item) => ({ label: item.label || item.code, value: item.code }))
))
const durationOptions = PRESET_DURATIONS.map((item) => ({ ...item }))
const isCustomDuration = computed(() => form.value.duration === 0)
const customSeconds = computed(() => {
  const amount = Math.max(0, Math.floor(Number(form.value.amount) || 0))
  return amount * (UNIT_SECONDS[form.value.unit] || UNIT_SECONDS.day)
})
const durationSeconds = computed(() => (
  isCustomDuration.value ? customSeconds.value : Number(form.value.duration) || 0
))
const errors = computed(() => ({
  capability: form.value.capability
    ? ''
    : (capabilityOptions.value.length ? '请选择要封禁的能力' : '没有可封禁的能力'),
  duration: durationSeconds.value > 0 ? '' : '请输入大于 0 的时长',
  reason: form.value.reason.trim() ? '' : '请填写封禁原因，提交者能看到这段说明',
}))

const description = computed(() => {
  const who = props.accountLabel ? `${props.accountLabel} ` : ''
  return `${who}在封禁期间无法执行对应操作，到期自动解除`
})

const actions = computed(() => [
  { text: '关闭', variant: 'outline', onClick: () => emit('update:show', false) },
  {
    text: '添加封禁',
    variant: 'fill',
    loading: submitting.value,
    disabled: submitting.value,
    onClick: submitBan,
  },
])

/** 剩余时长按 expires_at 现算，弹窗开着时也能跟着时间走 */
const nowSeconds = ref(Math.floor(Date.now() / 1000))
let tickTimer = null

function startTick() {
  stopTick()
  nowSeconds.value = Math.floor(Date.now() / 1000)
  tickTimer = setInterval(() => {
    nowSeconds.value = Math.floor(Date.now() / 1000)
  }, 30000)
}

function stopTick() {
  if (!tickTimer) return
  clearInterval(tickTimer)
  tickTimer = null
}

/** 时间字段兼容 Unix 秒与 ISO 字符串：两者换算成秒都可用于剩余时长与展示 */
function toSeconds(value) {
  if (typeof value === 'number') return value
  const text = String(value || '').trim()
  if (!text) return 0
  if (/^\d+(\.\d+)?$/.test(text)) return Number(text)
  const parsed = Date.parse(text)
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : 0
}

function remainingOf(ban) {
  const expiresAt = toSeconds(ban?.expires_at)
  if (expiresAt > 0) return Math.max(0, expiresAt - nowSeconds.value)
  return Math.max(0, Number(ban?.remaining_seconds) || 0)
}

function formatRemaining(seconds) {
  const total = Math.floor(Number(seconds) || 0)
  if (total <= 0) return '已到期'
  const days = Math.floor(total / 86400)
  const hours = Math.floor((total % 86400) / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  if (days) return hours ? `${days} 天 ${hours} 小时` : `${days} 天`
  if (hours) return minutes ? `${hours} 小时 ${minutes} 分` : `${hours} 小时`
  if (minutes) return `${minutes} 分钟`
  return '不到 1 分钟'
}

function formatTime(timestamp) {
  const value = toSeconds(timestamp)
  if (!value) return ''
  return new Date(value * 1000).toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  })
}

function expiryTitle(ban) {
  const time = formatTime(ban?.expires_at)
  return time ? `解除时间 ${time}` : undefined
}

function capabilityLabelOf(code) {
  return capabilities.value.find((item) => item.code === code)?.label
    || bans.value.find((ban) => ban.capability === code)?.capability_label
    || code
}

function applyPayload(payload) {
  bans.value = Array.isArray(payload?.items) ? payload.items : []
  const list = Array.isArray(payload?.capabilities) ? payload.capabilities : []
  if (list.length) capabilities.value = list
  emit('updated', bans.value)
}

function resetForm() {
  form.value = { capability: '', duration: 86400, amount: 1, unit: 'day', reason: '' }
  submitted.value = false
}

async function load() {
  if (!props.uid) return
  loading.value = true
  errorText.value = ''
  try {
    applyPayload(await consoleFetch(baseUrl.value))
  } catch (error) {
    errorText.value = error?.message || '读取封禁记录失败，请稍后重试'
  } finally {
    loading.value = false
  }
}

async function submitBan() {
  if (submitting.value) return
  submitted.value = true
  if (Object.values(errors.value).some(Boolean)) return
  if (!(await ensureTrust())) return
  submitting.value = true
  const capability = form.value.capability
  try {
    const payload = await consoleFetch(baseUrl.value, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        capability,
        duration_seconds: durationSeconds.value,
        reason: form.value.reason.trim(),
      }),
    })
    applyPayload(payload)
    message.success(`已封禁「${capabilityLabelOf(capability)}」`)
    resetForm()
  } catch (error) {
    message.error(error?.message || '封禁失败，请稍后重试')
  } finally {
    submitting.value = false
  }
}

async function removeBan(ban) {
  if (removingId.value) return
  const label = ban.capability_label || capabilityLabelOf(ban.capability)
  const confirmed = await confirmDialog({
    title: '解除封禁',
    message: `解除「${label}」的封禁？解除后该访客可立即恢复对应操作。`,
    confirmText: '解除',
  })
  if (!confirmed) return
  if (!(await ensureTrust())) return
  removingId.value = ban.id
  try {
    applyPayload(await consoleFetch(`${baseUrl.value}/${encodeURIComponent(ban.id)}`, { method: 'DELETE' }))
    message.success('已解除封禁')
  } catch (error) {
    message.error(error?.message || '解除失败，请稍后重试')
  } finally {
    removingId.value = 0
  }
}

watch(
  () => [props.show, props.uid],
  ([visible]) => {
    if (!visible) {
      stopTick()
      return
    }
    startTick()
    resetForm()
    bans.value = []
    errorText.value = ''
    load()
  },
  { immediate: true },
)

// 能力列表随封禁变化，已选中的能力被封禁后改选下一个可用项
watch(capabilityOptions, (options) => {
  if (options.some((item) => item.value === form.value.capability)) return
  form.value.capability = options[0]?.value || ''
}, { immediate: true })

onBeforeUnmount(stopTick)
</script>

<template>
  <AppModal
    :show="show"
    :title="`管理封禁${accountLabel ? ` · ${accountLabel}` : ''}`"
    :description="show ? description : ''"
    :max-width="560"
    :z-index="MODAL_Z_INDEX"
    :auto-focus="false"
    :actions="actions"
    animated
    content-scrollable
    @update:show="emit('update:show', $event)"
  >
    <div class="ban-body">
      <section class="ban-section">
        <h3 class="ban-section-title">生效中的封禁</h3>
        <p v-if="errorText" class="inline-hint inline-hint--error" role="alert">{{ errorText }}</p>
        <ConsoleSpin v-else-if="loading" :min-height="96" />
        <p v-else-if="!bans.length" class="ban-empty">当前没有生效中的封禁</p>
        <ul v-else class="ban-list">
          <li v-for="ban in bans" :key="ban.id" class="ban-row">
            <div class="ban-row-main">
              <span class="ban-row-head">
                <span class="ban-capability">{{ ban.capability_label || ban.capability }}</span>
                <span class="ban-remaining" :title="expiryTitle(ban)">
                  剩余 {{ formatRemaining(remainingOf(ban)) }}
                </span>
              </span>
              <span v-if="ban.reason" class="ban-reason">{{ ban.reason }}</span>
            </div>
            <AppButton
              variant="text"
              size="xs"
              :loading="removingId === ban.id"
              :disabled="removingId === ban.id"
              @click="removeBan(ban)"
            >
              解除封禁
            </AppButton>
          </li>
        </ul>
      </section>

      <section class="ban-section ban-section--form">
        <h3 class="ban-section-title">
          <NIcon :component="LockClosed24Regular" :size="15" />
          新增封禁
        </h3>
        <NForm label-placement="top">
          <NFormItem
            label="能力"
            :validation-status="submitted && errors.capability ? 'error' : undefined"
            :feedback="submitted && errors.capability ? errors.capability : undefined"
          >
            <NSelect
              v-model:value="form.capability"
              :options="capabilityOptions"
              :disabled="submitting || !capabilityOptions.length"
              :placeholder="capabilityOptions.length
                ? '选择要封禁的能力'
                : (errorText ? '能力列表读取失败' : '所有能力都已封禁')"
            />
          </NFormItem>

          <NFormItem
            label="时长"
            :validation-status="submitted && errors.duration ? 'error' : undefined"
            :feedback="submitted && errors.duration ? errors.duration : undefined"
          >
            <div class="ban-duration">
              <NSelect v-model:value="form.duration" class="ban-duration-preset" :options="durationOptions" :disabled="submitting" />
              <div v-if="isCustomDuration" class="ban-duration-custom">
                <NInputNumber
                  v-model:value="form.amount"
                  class="ban-duration-amount"
                  :min="1"
                  :precision="0"
                  :disabled="submitting"
                  placeholder="数量"
                />
                <NSelect
                  v-model:value="form.unit"
                  class="ban-duration-unit"
                  :options="[{ label: '小时', value: 'hour' }, { label: '天', value: 'day' }]"
                  :disabled="submitting"
                />
              </div>
            </div>
          </NFormItem>

          <NFormItem
            label="原因"
            :validation-status="submitted && errors.reason ? 'error' : undefined"
            :feedback="submitted && errors.reason ? errors.reason : undefined"
          >
            <NInput
              v-model:value="form.reason"
              type="textarea"
              :autosize="{ minRows: 2, maxRows: 4 }"
              :maxlength="MAX_REASON"
              show-count
              :disabled="submitting"
              placeholder="提交者会看到这段说明"
            />
          </NFormItem>
        </NForm>
      </section>
    </div>
  </AppModal>
</template>

<style scoped>
.ban-body {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.ban-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
  transition: border-color var(--duration-theme) var(--ease-theme);
}

.ban-section--form {
  padding-top: 16px;
  border-top: 1px solid var(--border);
}

.ban-section-title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--foreground);
  transition: color var(--duration-theme) var(--ease-theme);
}

.ban-empty {
  margin: 0;
  font-size: 0.8125rem;
  color: var(--muted-foreground);
  transition: color var(--duration-theme) var(--ease-theme);
}

.ban-list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.ban-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 0;
  border-bottom: 1px solid var(--border);
  transition: border-color var(--duration-theme) var(--ease-theme);
}

.ban-row:last-child {
  border-bottom: none;
  padding-bottom: 0;
}

.ban-row-main {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.ban-row-head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 10px;
}

.ban-capability {
  font-size: 0.8125rem;
  font-weight: 500;
  color: var(--foreground);
  transition: color var(--duration-theme) var(--ease-theme);
}

.ban-remaining {
  font-size: 0.75rem;
  color: var(--muted-foreground);
  transition: color var(--duration-theme) var(--ease-theme);
}

.ban-reason {
  font-size: 0.75rem;
  line-height: 1.55;
  color: var(--muted-foreground);
  overflow-wrap: anywhere;
  transition: color var(--duration-theme) var(--ease-theme);
}

.ban-duration {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  width: 100%;
}

.ban-duration-preset {
  flex: 0 0 160px;
}

.ban-duration-custom {
  display: flex;
  flex: 1 1 200px;
  gap: 8px;
  min-width: 0;
}

.ban-duration-amount {
  flex: 1 1 120px;
  min-width: 0;
}

.ban-duration-unit {
  flex: 0 0 88px;
}

@media (width <= 640px) {
  .ban-duration-preset,
  .ban-duration-custom {
    flex: 1 1 100%;
  }
}
</style>
