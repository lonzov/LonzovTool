<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { NDynamicTags, NInputNumber, NSelect, useMessage } from 'naive-ui'
import { Add24Regular } from '@vicons/fluent'
import AppButton from '../../components/ui/AppButton.vue'
import AppModal from '../../components/ui/AppModal.vue'
import ConsolePanel from './ConsolePanel.vue'
import { consoleFetch } from '../consoleRequest.js'
import { useSensitiveTrust } from '../useSensitiveTrust.js'

const message = useMessage()
const { ensureTrust } = useSensitiveTrust()

const SETTINGS_URL = '/api/v1/console/settings/registration'

const MODES = [
  { value: 'open', label: '开放注册' },
  { value: 'invite', label: '仅邀请码' },
  { value: 'closed', label: '关闭注册' },
]

const loading = ref(true)
const saving = ref(false)
const errorText = ref('')
const domainError = ref('')

const mode = ref('open')
const domains = ref([])
const domainsOpen = ref(false)
const queueCap = ref(200)
let active = true
const domainInputProps = {
  placeholder: '例如 163.com',
  inputProps: { 'aria-label': '邮箱域名', spellcheck: false, autocapitalize: 'none' },
}
const domainTagStyle = {
  height: 'auto',
  minHeight: '2em',
  lineHeight: '1.4',
  overflowWrap: 'anywhere',
  whiteSpace: 'normal',
}

function applySettings(payload) {
  mode.value = payload.mode
  domains.value = payload.allowed_domains
  queueCap.value = payload.plugin_review_queue_cap
}

function updateDomains(values) {
  domainError.value = ''
  const next = [...new Set(values.map((value) => value.trim().toLowerCase()).filter(Boolean))]
  if (!next.length) {
    domainError.value = '邮箱白名单至少需要保留一个域名'
    return
  }
  const invalid = next.find((domain) => !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain))
  if (invalid) {
    domainError.value = `「${invalid}」的域名格式不正确`
    return
  }
  if (next.length === domains.value.length && next.every((domain, index) => domain === domains.value[index])) return
  persist(domains, 'allowed_domains', next)
}

async function load() {
  loading.value = true
  errorText.value = ''
  try {
    applySettings(await consoleFetch(SETTINGS_URL))
  } catch (e) {
    errorText.value = e?.message || '读取注册设置失败，请稍后重试'
  } finally {
    loading.value = false
  }
}

async function persist(field, key, value) {
  if (saving.value || value === null || value === field.value) return
  const previous = field.value
  field.value = value
  saving.value = true
  let saved = false
  try {
    if (!(await ensureTrust()) || !active) return
    applySettings(
      await consoleFetch(SETTINGS_URL, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [key]: value }),
      }),
    )
    saved = true
    if (active) message.success('注册设置已生效')
  } catch (e) {
    if (active) message.error(e?.message || '注册设置保存失败，请稍后重试')
  } finally {
    if (!saved) field.value = previous
    saving.value = false
  }
}

const updateMode = (value) => persist(mode, 'mode', value)
const updateQueueCap = (value) => persist(queueCap, 'plugin_review_queue_cap', value)

onMounted(load)
onBeforeUnmount(() => {
  active = false
})
</script>

<template>
  <ConsolePanel title="注册设置">
    <p v-if="loading" class="inline-hint">正在读取…</p>

    <div v-else-if="errorText" class="load-error">
      <p class="inline-hint inline-hint--error" role="alert">{{ errorText }}</p>
      <AppButton variant="outline" size="sm" @click="load()">重新读取</AppButton>
    </div>

    <div v-else class="settings-form">
      <div class="setting-row">
        <div class="setting-info">
          <span class="setting-title">注册模式</span>
          <p class="setting-desc">
              开放注册时仅接受白名单域名。
          </p>
        </div>
        <div class="setting-control">
          <NSelect
            :value="mode"
            :options="MODES"
            :disabled="saving"
            class="mode-select"
            @update:value="updateMode"
          />
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <span class="setting-title">邮箱白名单</span>
          <p class="setting-desc">{{ domains.length }} 个域名</p>
        </div>
        <div class="setting-control">
          <AppButton size="sm" :disabled="saving" @click="domainError = ''; domainsOpen = true">
            管理域名
          </AppButton>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <span class="setting-title">全站待审插件上限</span>
          <p class="setting-desc">达到上限后暂停接受新投稿。</p>
        </div>
        <div class="setting-control">
          <NInputNumber
            :value="queueCap"
            :min="1"
            :max="2000"
            :precision="0"
            :update-value-on-input="false"
            :disabled="saving"
            class="cap-input"
            @update:value="updateQueueCap"
          />
          <span class="control-unit">个</span>
        </div>
      </div>
    </div>
  </ConsolePanel>

  <AppModal
    v-model:show="domainsOpen"
    title="邮箱白名单"
    description="带 + 的邮箱别名、Gmail 点号别名不能注册。"
    :auto-focus="false"
    content-scrollable
  >
    <NDynamicTags
      :value="domains"
      :input-props="domainInputProps"
      :tag-style="domainTagStyle"
      :disabled="saving"
      @update:value="updateDomains"
    >
      <template #trigger="{ activate, disabled }">
        <AppButton size="sm" :icon="Add24Regular" :disabled="disabled" @click="activate">
          添加域名
        </AppButton>
      </template>
    </NDynamicTags>
    <p v-if="domainError" class="field-error" role="alert">{{ domainError }}</p>
  </AppModal>
</template>

<style scoped>
.load-error {
  display: flex;
  align-items: center;
  gap: 12px;
}

.settings-form {
  display: flex;
  flex-direction: column;
}

.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 0;
}

.setting-row + .setting-row {
  border-top: 1px solid var(--border);
  transition: border-color 0.4s ease;
}

.setting-info {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.setting-title {
  color: var(--foreground);
  font-size: 0.9rem;
  font-weight: 500;
  transition: color 0.4s ease;
}

.setting-desc {
  margin: 0;
  color: var(--muted-foreground);
  font-size: 0.875rem;
  line-height: 1.5;
  transition: color 0.4s ease;
}

.setting-control {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
}

.mode-select {
  width: 160px;
}

.cap-input {
  width: 112px;
}

.control-unit {
  color: var(--muted-foreground);
  font-size: 0.875rem;
  transition: color 0.4s ease;
}

.field-error {
  margin: 8px 0 0;
  color: var(--destructive);
  font-size: 0.875rem;
  line-height: 1.5;
  transition: color 0.4s ease;
  overflow-wrap: anywhere;
}

@media (width <= 768px) {
  .mode-select {
    width: 132px;
  }
}
</style>
