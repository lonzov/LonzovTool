<script setup>
import { onBeforeUnmount, ref, watch } from 'vue'
import { NDatePicker, NInput, NSelect } from 'naive-ui'
import { Add24Regular, Dismiss24Regular } from '@vicons/fluent'
import AppButton from '../../components/ui/AppButton.vue'
import AppModal from '../../components/ui/AppModal.vue'
import { consoleFetch } from '../consoleRequest.js'
import { AUDIT_ACTION_OPTIONS, auditActionLabel } from '../auditActions.js'

/**
 * 审计日志筛选规则编辑器。
 *
 * 交互与反馈页的筛选器一致：一行一条「字段 + 匹配方式 + 值」，彼此 AND。
 * 时间也是一种规则：等于 / 在这之后 / 在这之前，三种条件各最多一条，
 * 同时用「之后」和「之前」就等于一个时间区间。
 * 用户字段的候选值按关键词远程搜索（历史名字快照、昵称、邮箱、UID 都可命中），
 * 所以输入即搜索，不需要翻完整名单。
 */

const FACETS_URL = '/api/v1/console/logs/facets'
const FACET_LIMIT = 7
const SEARCH_DEBOUNCE_MS = 200

const FIELD_OPTIONS = [
  { label: '时间', value: 'time' },
  { label: '用户', value: 'user' },
  { label: 'IP', value: 'ip' },
  { label: '动作', value: 'action' },
  { label: '级别', value: 'level' },
  { label: '来源', value: 'scope' },
]

const OP_OPTIONS = {
  time: [
    { label: '等于', value: 'eq' },
    { label: '在这之后', value: 'after' },
    { label: '在这之前', value: 'before' },
  ],
  user: [
    { label: '包含', value: 'contains' },
    { label: '等于', value: 'eq' },
    { label: '开头是', value: 'prefix' },
  ],
  ip: [{ label: '匹配', value: 'eq' }],
  action: [
    { label: '包含', value: 'contains' },
    { label: '等于', value: 'eq' },
    { label: '开头是', value: 'prefix' },
  ],
  level: [{ label: '等于', value: 'eq' }],
  scope: [{ label: '等于', value: 'eq' }],
}

const LEVEL_OPTIONS = [
  { label: '信息', value: 'info' },
  { label: '警告', value: 'warn' },
  { label: '错误', value: 'error' },
]

const SCOPE_OPTIONS = [
  { label: '管理日志', value: 'admin' },
  { label: '系统日志', value: 'system' },
]

const FIXED_OPTIONS = {
  level: LEVEL_OPTIONS,
  scope: SCOPE_OPTIONS,
}

const props = defineProps({
  show: { type: Boolean, default: false },
  /** 已应用的筛选：{ rules }，规则值统一为字符串，时间规则的值是 unix 秒 */
  filters: { type: Object, default: () => ({}) },
})

const emit = defineEmits(['update:show', 'apply'])

const draft = ref([])
const facets = ref([])
const timers = []

function blankRule() {
  // 值用 null 而不是空串：NSelect 把空串当成已选值，会吞掉 placeholder
  return { field: 'user', op: 'contains', value: null }
}

function resetFacets(size) {
  facets.value = Array.from({ length: size }, () => ({ options: [], loading: false }))
}

/** 已选值不在候选里时补一条，否则重新打开弹窗会看到空白的已选状态 */
function ensureOption(index, value) {
  if (!value) return
  const state = facets.value[index]
  if (!state || state.options.some((option) => option.value === value)) return
  const label = draft.value[index]?.field === 'action' ? auditActionLabel(value) : value
  state.options = [{ label, value }, ...state.options]
}

const ACTION_OPTIONS = AUDIT_ACTION_OPTIONS

/** 已登记动作 + 当前规则里未登记的代码，保证已选值能正常显示 */
function actionOptions(index) {
  const state = facets.value[index]
  if (!state?.options.length) return ACTION_OPTIONS
  const known = new Set(ACTION_OPTIONS.map((option) => option.value))
  return [...ACTION_OPTIONS, ...state.options.filter((option) => !known.has(option.value))]
}

watch(
  () => props.show,
  (open) => {
    if (!open) return
    const applied = props.filters || {}
    draft.value = applied.rules?.length
      ? applied.rules.map((rule) =>
          rule.field === 'time' ? { ...rule, value: Number(rule.value) * 1000 } : { ...rule },
        )
      : [blankRule()]
    resetFacets(draft.value.length)
    draft.value.forEach((rule, index) => {
      if (rule.field === 'user') loadFacets(index, '')
      if (rule.field === 'level' || rule.field === 'scope') return
      if (rule.field !== 'time') ensureOption(index, rule.value)
    })
  },
)

/** 来源与级别是接口的独立参数，各只能有一条；时间则按操作符去重，每种条件最多一条 */
const SINGLE_FIELDS = new Set(['level', 'scope'])

function timeOpsUsed(index) {
  return new Set(
    draft.value
      .filter((rule, position) => position !== index && rule.field === 'time')
      .map((rule) => rule.op),
  )
}

function fieldOptions(index) {
  const usedSingle = new Set(
    draft.value
      .filter((rule, position) => position !== index && SINGLE_FIELDS.has(rule.field))
      .map((rule) => rule.field),
  )
  // 三种时间条件都被其他行占用时，不再允许添加时间规则
  const timeFull = timeOpsUsed(index).size >= OP_OPTIONS.time.length
  return FIELD_OPTIONS.map((option) => ({
    ...option,
    disabled: usedSingle.has(option.value) || (option.value === 'time' && timeFull),
  }))
}

/** 时间规则的匹配方式要排除其它时间规则已占用的条件 */
function opOptions(index) {
  const rule = draft.value[index]
  if (rule.field !== 'time') return OP_OPTIONS[rule.field]
  const used = timeOpsUsed(index)
  return OP_OPTIONS.time.map((option) => ({ ...option, disabled: used.has(option.value) }))
}

async function loadFacets(index, keyword) {
  const rule = draft.value[index]
  const state = facets.value[index]
  if (!rule || !state) return
  if (rule.field !== 'user') return

  state.loading = true
  try {
    const params = new URLSearchParams({
      field: 'user',
      q: keyword || '',
      limit: String(FACET_LIMIT),
    })
    const payload = await consoleFetch(`${FACETS_URL}?${params.toString()}`)
    const items = Array.isArray(payload?.items) ? payload.items : []
    state.options = items.map((item) => ({
      label: item.count > 0 ? `${item.label}（${item.count}）` : item.label,
      value: item.value,
    }))
    ensureOption(index, rule.value)
  } catch {
    state.options = rule.value ? [{ label: rule.value, value: rule.value }] : []
  } finally {
    state.loading = false
  }
}

function scheduleSearch(index, keyword) {
  const timer = timers[index]
  if (timer) window.clearTimeout(timer)
  timers[index] = window.setTimeout(() => loadFacets(index, keyword), SEARCH_DEBOUNCE_MS)
}

onBeforeUnmount(() => {
  for (const timer of timers) window.clearTimeout(timer)
})

function changeField(index, field) {
  const rule = draft.value[index]
  rule.field = field
  rule.value = null
  if (field === 'time') {
    const used = timeOpsUsed(index)
    rule.op = OP_OPTIONS.time.find((option) => !used.has(option.value))?.value || 'eq'
  } else if (!OP_OPTIONS[field].some((option) => option.value === rule.op)) {
    rule.op = OP_OPTIONS[field][0].value
  }
  // 换字段后旧候选不再适用：用户字段重新拉取，其余字段清空
  facets.value[index] = { options: [], loading: false }
  if (field === 'user') loadFacets(index, '')
}

function addRule() {
  if (draft.value.length >= 10) return
  draft.value.push(blankRule())
  facets.value.push({ options: [], loading: false })
  loadFacets(draft.value.length - 1, '')
}

function removeRule(index) {
  draft.value.splice(index, 1)
  facets.value.splice(index, 1)
}

function reset() {
  draft.value = [blankRule()]
  resetFacets(1)
  loadFacets(0, '')
}

function apply() {
  // 值为空的行视为没填完，直接丢弃：让用户看到"没生效"比悄悄过滤成空列表好
  const rules = draft.value
    .filter((rule) => rule.value !== '' && rule.value !== null && rule.value !== undefined)
    .map((rule) => ({
      field: rule.field,
      op: rule.op,
      // 时间规则在界面上用毫秒时间戳，接口按 unix 秒比较
      value:
        rule.field === 'time'
          ? String(Math.floor(Number(rule.value) / 1000))
          : String(rule.value).trim(),
    }))
    .filter((rule) => rule.value)

  emit('apply', { rules })
  emit('update:show', false)
}

const actions = [
  { text: '重置', variant: 'outline', onClick: reset },
  { text: '取消', variant: 'outline', onClick: () => emit('update:show', false) },
  { text: '应用', variant: 'fill', onClick: apply },
]
</script>

<template>
  <AppModal
    :show="show"
    title="筛选日志"
    :max-width="640"
    :auto-focus="false"
    :actions="actions"
    content-scrollable
    @update:show="emit('update:show', $event)"
  >
    <div class="rule-list">
      <div v-for="(rule, index) in draft" :key="index" class="rule-row">
        <NSelect
          class="rule-field"
          :value="rule.field"
          :options="fieldOptions(index)"
          size="small"
          @update:value="changeField(index, $event)"
        />
        <NSelect class="rule-op" v-model:value="rule.op" :options="opOptions(index)" size="small" />
        <NDatePicker
          v-if="rule.field === 'time'"
          v-model:value="rule.value"
          class="rule-value rule-time"
          type="datetime"
          format="yyyy-MM-dd HH:mm:ss"
          time-picker-format="HH:mm:ss"
          size="small"
          clearable
          placeholder="选择时间"
        />
        <NSelect
          v-else-if="rule.field === 'user'"
          class="rule-value"
          v-model:value="rule.value"
          :options="facets[index]?.options || []"
          :loading="facets[index]?.loading"
          filterable
          remote
          clearable
          size="small"
          placeholder="输入 UID、昵称或邮箱搜索"
          :show-arrow="false"
          @search="scheduleSearch(index, $event)"
        />
        <NSelect
          v-else-if="rule.field === 'action'"
          class="rule-value"
          v-model:value="rule.value"
          :options="actionOptions(index)"
          filterable
          clearable
          size="small"
          placeholder="输入中文事件名搜索"
          :show-arrow="false"
        />
        <NSelect
          v-else-if="FIXED_OPTIONS[rule.field]"
          class="rule-value"
          v-model:value="rule.value"
          :options="FIXED_OPTIONS[rule.field]"
          size="small"
          placeholder="选择..."
        />
        <NInput
          v-else
          v-model:value="rule.value"
          class="rule-value"
          size="small"
          maxlength="200"
          placeholder="IP、CIDR 或起止范围"
        />
        <AppButton
          class="rule-remove"
          variant="text"
          size="xs"
          shape="rect"
          icon-only
          label="删除这条规则"
          :icon="Dismiss24Regular"
          :disabled="draft.length === 1"
          @click="removeRule(index)"
        />
      </div>
    </div>

    <AppButton class="rule-add" variant="text" size="sm" :icon="Add24Regular" @click="addRule">
      添加规则
    </AppButton>

    <p class="rule-hint">
      多条规则同时生效；时间支持「等于 / 在这之后 / 在这之前」，每种条件最多一条； 用户支持
      UID、昵称或邮箱；IP 支持单地址、CIDR 和起止范围；动作下拉只列出已登记的动作。
    </p>
  </AppModal>
</template>

<style scoped>
.rule-time {
  width: 100%;
}

.rule-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.rule-row {
  display: grid;
  grid-template-columns: 118px 96px minmax(0, 1fr) 32px;
  align-items: center;
  gap: 8px;
}

.rule-remove:hover:not(:disabled) {
  color: var(--destructive);
}

.rule-add :deep(.app-btn__content) {
  gap: 4px;
}

.rule-add {
  height: auto;
  gap: 4px;
  margin-top: 12px;
  padding: 4px 10px;
  border: 1px dashed var(--border);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--muted-foreground);
  font-family: inherit;
  font-size: 0.78rem;
}

.rule-add:hover {
  border-color: var(--border-strong);
  background: var(--accent);
  color: var(--foreground);
}

.rule-hint {
  margin: 10px 0 0;
  color: var(--subtle-foreground);
  font-size: 0.75rem;
  line-height: 1.6;
}

@media (width <= 640px) {
  .rule-row {
    grid-template-columns: 1fr 1fr 32px;
  }

  .rule-value {
    grid-column: 1 / -2;
  }
}
</style>
