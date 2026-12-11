<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import { ArrowLeft24Regular, ArrowReset24Regular } from '@vicons/fluent'
import AppButton from '../ui/AppButton.vue'
import {
  SHORTCUTS, comboFromEvent, formatBinding, resetShortcutBindings, setShortcutBinding,
  setShortcutCapture, shortcutBindings,
} from '../../composables/useShortcuts.js'

const emit = defineEmits(['back'])

/** 正在录制的快捷键 id；空串表示没有在录制 */
const editingId = ref('')
/** 录制中按下的组合键，松开（失焦）时才写入 */
const pendingCombo = ref('')

function comboText(shortcut) {
  if (shortcut.id === editingId.value) {
    return pendingCombo.value ? formatBinding([pendingCombo.value]) : ''
  }
  return formatBinding(shortcutBindings[shortcut.id] || [])
}

function endEdit() {
  editingId.value = ''
  pendingCombo.value = ''
  setShortcutCapture(false)
}

function commitEdit() {
  if (!editingId.value) return
  const id = editingId.value
  const combo = pendingCombo.value
  endEdit()
  // 没按键就失焦视为放弃修改，保持原绑定；关闭快捷键走 Esc
  if (combo) setShortcutBinding(id, [combo])
}

function startEdit(shortcut, event) {
  if (!shortcut.editable || editingId.value === shortcut.id) return
  // 点到另一行时先保存上一行，再开始录制
  if (editingId.value) commitEdit()
  editingId.value = shortcut.id
  pendingCombo.value = ''
  setShortcutCapture(true)
  event.currentTarget?.focus?.()
}

function onKeydown(event) {
  if (!editingId.value) return
  if (event.key === 'Escape') {
    // 录制中按 Esc 表示关闭该快捷键：写空绑定并结束录制
    event.preventDefault()
    event.stopPropagation()
    const id = editingId.value
    endEdit()
    setShortcutBinding(id, [])
    event.currentTarget.blur?.()
    return
  }
  const combo = comboFromEvent(event)
  if (!combo) {
    // 只按修饰键时停在录制态，等真正的按键
    event.preventDefault()
    return
  }
  event.preventDefault()
  event.stopPropagation()
  pendingCombo.value = combo
}

/** 当前是否全为默认组合：没有改动时重置按钮没有意义 */
const atDefaults = computed(() => SHORTCUTS.every((shortcut) => (
  !shortcut.editable
  || (shortcutBindings[shortcut.id] || []).join('|') === shortcut.defaults.join('|')
)))

/** 重置会覆盖全部自定义绑定，第一次点击只进入确认态，再点一次才执行 */
const armed = ref(false)

function onResetClick() {
  if (!armed.value) {
    armed.value = true
    return
  }
  armed.value = false
  if (editingId.value) endEdit()
  resetShortcutBindings()
}

function onBlur() {
  // 点击空白处失焦即保存；Esc 结束录制时 editingId 已清空，这里不会重复写
  if (editingId.value) commitEdit()
}

onBeforeUnmount(() => {
  if (editingId.value) endEdit()
})
</script>

<template>
  <div class="rj-shortcut-panel">
    <div class="rj-shortcut-head">
      <AppButton variant="text" size="xs" :icon="ArrowLeft24Regular" @click="emit('back')">
        返回
      </AppButton>
      <AppButton
        :variant="armed ? 'solid' : 'text'"
        :tone="armed ? 'danger' : 'default'"
        size="xs"
        :icon="ArrowReset24Regular"
        :disabled="atDefaults"
        @click="onResetClick"
        @blur="armed = false"
      >
        {{ armed ? '确认重置' : '重置' }}
      </AppButton>
    </div>

    <p class="rj-shortcut-hint">
      点击组合键后按下新按键，点空白处保存；录制时按 Esc 关闭该快捷键。
    </p>

    <div class="rj-shortcut-list">
      <div v-for="shortcut in SHORTCUTS" :key="shortcut.id" class="rj-shortcut-row">
        <div class="rj-shortcut-meta">
          <span class="rj-shortcut-label">{{ shortcut.label }}</span>
          <span v-if="shortcut.description" class="rj-shortcut-desc">{{ shortcut.description }}</span>
        </div>

        <button
          v-if="shortcut.editable"
          type="button"
          class="rj-combo"
          :class="{
            'rj-combo--editing': editingId === shortcut.id,
            'rj-combo--empty': !comboText(shortcut),
          }"
          :aria-label="`修改「${shortcut.label}」快捷键`"
          @click="startEdit(shortcut, $event)"
          @keydown="onKeydown"
          @blur="onBlur"
        >
          <span v-if="comboText(shortcut)">{{ comboText(shortcut) }}</span>
          <span v-else class="rj-combo-placeholder">
            {{ editingId === shortcut.id ? '按下组合键' : '未指定' }}
          </span>
        </button>
        <span
          v-else
          class="rj-combo rj-combo--locked"
          aria-disabled="true"
          title="该快捷键固定，不可修改"
        >{{ shortcut.display }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.rj-shortcut-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
/* 返回与重置同一行、同高，左右各贴一边；文字按钮自带的水平内边距向左补偿 */
.rj-shortcut-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: -6px -10px -4px;
}
.rj-shortcut-hint {
  margin: 0;
  font-size: 12px;
  line-height: 1.7;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
.rj-shortcut-list { display: flex; flex-direction: column; }
.rj-shortcut-row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 46px;
  padding: 8px 0;
  border-bottom: 1px dashed var(--border);
  transition: border-color 0.4s ease;
}
.rj-shortcut-row:last-child { border-bottom: none; }
.rj-shortcut-meta {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.rj-shortcut-label {
  font-size: 13px;
  color: var(--foreground);
  transition: color 0.4s ease;
}
.rj-shortcut-desc {
  font-size: 11px;
  line-height: 1.5;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
/* 组合键展示做成输入框样式，点击即可录制 */
.rj-combo {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  min-width: 92px;
  height: 30px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--muted);
  color: var(--foreground);
  font-family: 'Cascadia Code', 'Fira Code', 'SF Mono', Consolas, monospace;
  font-size: 12px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: border-color 0.2s ease, background-color 0.4s ease, color 0.4s ease;
}
.rj-combo:hover { border-color: var(--muted-foreground); }
.rj-combo:focus-visible { outline: 2px solid var(--ring); outline-offset: 1px; }
.rj-combo--editing {
  border-color: var(--foreground);
  background: var(--background);
}
.rj-combo--empty { color: var(--muted-foreground); }
.rj-combo-placeholder { color: var(--muted-foreground); }
/* 固定绑定的滚轮手势：只展示，不可编辑 */
.rj-combo--locked {
  color: var(--muted-foreground);
  opacity: 0.55;
  cursor: default;
}
.rj-combo--locked:hover { border-color: var(--border); }
</style>
