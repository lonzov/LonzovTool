<script setup>
import { computed } from 'vue'
import { NCheckbox, NRadio, NRadioGroup } from 'naive-ui'

const props = defineProps({
  id: { type: String, default: '' },
  field: { type: Object, required: true },
  modelValue: { type: [Array, String, Number, Boolean, null], default: null },
  invalid: { type: Boolean, default: false },
})
const emit = defineEmits(['update:modelValue'])

const options = computed(() => (Array.isArray(props.field.options) ? props.field.options : []))
const multiple = computed(() => props.field.multiple === true)
const choiceStyle = computed(() => (
  props.field.style === 'circle' || props.field.style === 'rounded' ? props.field.style : 'check'
))
/** 圆形/圆角矩形单选使用 Radio 外观，保留 radiogroup 语义；多选仍是成组开关 */
const isRadioGroup = computed(() => !multiple.value && choiceStyle.value !== 'check')
/** 单一 name 让浏览器原生方向键能在同组 Radio 间移动 */
const radioGroupName = computed(() => `plugin-checkbox-${props.field.key || props.id || 'choice'}`)
const canClearSingle = computed(() => !multiple.value && Number(props.field.min ?? 0) === 0)

const selectedValues = computed(() => {
  if (!multiple.value) return []
  return Array.isArray(props.modelValue) ? props.modelValue : []
})
const singleValue = computed(() => {
  if (multiple.value) return null
  return props.modelValue === undefined ? null : props.modelValue
})
const exclusiveSelected = computed(() => (
  multiple.value && options.value.some(option => (
    option.exclusive === true && selectedValues.value.includes(option.value)
  ))
))
const atMax = computed(() => {
  if (!multiple.value) return false
  const max = Number.isInteger(props.field.max) ? props.field.max : options.value.length
  return selectedValues.value.length >= max
})

function isSelected(option) {
  return multiple.value
    ? selectedValues.value.includes(option.value)
    : singleValue.value === option.value
}

function isDisabled(option) {
  if (!multiple.value) return false
  if (isSelected(option)) return false
  // 互斥项选中后只保留它自己；达到上限时也不允许再勾额外项（可先取消再换）
  return exclusiveSelected.value || atMax.value
}

function toggleCheck(option, checked) {
  if (!multiple.value) {
    if (checked) {
      emit('update:modelValue', option.value)
    } else if (Number(props.field.min ?? 0) === 0) {
      emit('update:modelValue', null)
    }
    return
  }
  const current = selectedValues.value
  if (checked) {
    if (option.exclusive === true) {
      emit('update:modelValue', [option.value])
      return
    }
    if (exclusiveSelected.value) return
    if (current.includes(option.value)) return
    emit('update:modelValue', [...current, option.value])
    return
  }
  emit('update:modelValue', current.filter(value => value !== option.value))
}

function updateSingle(value) {
  if (!multiple.value) emit('update:modelValue', value)
}

function focusRadioInput(event) {
  event.currentTarget?.querySelector?.('input[type="radio"]')?.focus?.({ preventScroll: true })
}

/**
 * 多选时 NRadio 不放进 NRadioGroup（那会强制单选），改为单独受控并拦截点击自行切换；
 * 单选仍交给 NRadioGroup 维持原生单选与方向键行为。
 * 单选在 min=0 时点击已选项回到 null，与方形 checkbox 的可取消行为一致。
 */
function onRadioClick(option, event) {
  if (!multiple.value) {
    if (!canClearSingle.value || !isSelected(option)) return
    event.preventDefault()
    event.stopPropagation()
    emit('update:modelValue', null)
    focusRadioInput(event)
    return
  }
  if (isDisabled(option)) return
  event.preventDefault()
  event.stopPropagation()
  toggleCheck(option, !isSelected(option))
  focusRadioInput(event)
}

/**
 * 浏览器不会为「已选中」的 Radio 派发 Space 点击，键盘清空需要单独处理；
 * 多选 Radio 也靠这里让 Space 成为稳定的切换键。
 */
function onRadioKeydown(option, event) {
  if (event.key !== ' ' && event.key !== 'Spacebar') return
  if (multiple.value) {
    if (isDisabled(option)) return
    event.preventDefault()
    event.stopPropagation()
    toggleCheck(option, !isSelected(option))
    focusRadioInput(event)
    return
  }
  if (!canClearSingle.value || !isSelected(option)) return
  event.preventDefault()
  event.stopPropagation()
  emit('update:modelValue', null)
  focusRadioInput(event)
}
</script>

<template>
  <div
    :id="id"
    class="plugin-checkbox"
    :class="[`plugin-checkbox--${choiceStyle}`, { 'plugin-checkbox--invalid': invalid }]"
    :role="isRadioGroup ? 'radiogroup' : 'group'"
    :aria-label="field.label"
  >
    <!-- 对号勾选：单/多选都是 NCheckbox -->
    <div v-if="choiceStyle === 'check'" class="plugin-checkbox-options plugin-checkbox-options--check">
      <NCheckbox
        v-for="(option, index) in options"
        :key="index"
        size="small"
        :checked="isSelected(option)"
        :disabled="isDisabled(option)"
        @update:checked="checked => toggleCheck(option, checked)"
      >
        {{ option.label }}
      </NCheckbox>
    </div>

    <!-- 圆形/圆角矩形：单/多选都用同一套 Radio 选择框外观，多选时单独受控 -->
    <template v-else-if="multiple">
      <div :class="`plugin-checkbox-options plugin-checkbox-options--${choiceStyle}`">
        <NRadio
          v-for="(option, index) in options"
          :key="index"
          size="small"
          :value="option.value"
          :checked="isSelected(option)"
          :disabled="isDisabled(option)"
          @click.capture="event => onRadioClick(option, event)"
          @keydown.capture="event => onRadioKeydown(option, event)"
        >
          {{ option.label }}
        </NRadio>
      </div>
    </template>
    <NRadioGroup
      v-else
      :value="singleValue"
      :name="radioGroupName"
      :class="`plugin-checkbox-options plugin-checkbox-options--${choiceStyle}`"
      @update:value="updateSingle"
    >
      <NRadio
        v-for="(option, index) in options"
        :key="index"
        size="small"
        :value="option.value"
        :disabled="isDisabled(option)"
        @click.capture="event => onRadioClick(option, event)"
        @keydown.capture="event => onRadioKeydown(option, event)"
      >
        {{ option.label }}
      </NRadio>
    </NRadioGroup>
  </div>
</template>

<style scoped>
.plugin-checkbox { min-width: 0; }
.plugin-checkbox-options {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 16px;
}
/* Naive 的 Radio 圆点默认 border-radius: 50%，而项目全局 corner-shape: squircle 会把达到短边一半的圆角压方；
   按圆角规范改用 --radius-full + corner-shape: round，显式回退成真正的圆形 */
.plugin-checkbox--circle :deep(.n-radio__dot),
.plugin-checkbox--circle :deep(.n-radio__dot::before) {
  border-radius: var(--radius-full);
  corner-shape: round;
}
/* 圆角矩形沿用同一 Radio 选择框结构，仅把外框与内部选中点的圆角调小。
   Radio 圆点只有 14px，主题的 --radius-xs 经平滑曲率放大后正好等于半径，取半值才能看出圆角差异 */
.plugin-checkbox--rounded :deep(.n-radio__dot) { border-radius: calc(var(--radius-xs) / 2); }
.plugin-checkbox--rounded :deep(.n-radio__dot::before) { border-radius: calc(var(--radius-xs) / 4); }
</style>
