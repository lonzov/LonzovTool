<script setup>
import { computed } from 'vue'
import { NIcon, NTooltip } from 'naive-ui'
import { Desktop16Regular, WeatherMoon28Regular, WeatherSunny16Regular } from '@vicons/fluent'

/**
 * 主题模式开关。
 *
 * 侧边栏用分段式：三种模式并排、各占三等分，点哪个就是哪个，可选值一眼看全；
 * 移动端顶栏空间只够一个按钮，用循环式：点一下切到下一档。
 * 选中态用底色与前景色区分，不依赖色相。
 */
const props = defineProps({
  mode: {
    type: String,
    default: 'auto',
    validator: (value) => ['auto', 'light', 'dark'].includes(value),
  },
  /** segment：三段分段；cycle：单按钮循环 */
  variant: {
    type: String,
    default: 'segment',
    validator: (value) => ['segment', 'cycle'].includes(value),
  },
  /** 分段开关是否撑满父容器宽度 */
  fluid: {
    type: Boolean,
    default: false,
  },
  size: {
    type: Number,
    default: 28,
  },
})

const emit = defineEmits(['update:mode', 'click'])

const OPTIONS = [
  { value: 'auto', label: '跟随系统', icon: Desktop16Regular },
  { value: 'light', label: '亮色', icon: WeatherSunny16Regular },
  { value: 'dark', label: '深色', icon: WeatherMoon28Regular },
]

const current = computed(() => OPTIONS.find((item) => item.value === props.mode) || OPTIONS[0])
const iconSize = computed(() => Math.round(props.size * 0.55))
const cycleIconSize = computed(() => Math.round(props.size * 0.62))

const buttonStyle = computed(() => ({
  height: `${props.size}px`,
  ...(props.fluid ? {} : { width: `${props.size}px` }),
}))
</script>

<template>
  <div
    v-if="variant === 'segment'"
    class="theme-switch"
    :class="{ 'theme-switch--fluid': fluid }"
    role="group"
    aria-label="主题模式"
  >
    <NTooltip v-for="item in OPTIONS" :key="item.value" placement="top">
      <template #trigger>
        <button
          type="button"
          class="theme-switch-btn"
          :class="{ 'is-active': mode === item.value }"
          :style="buttonStyle"
          :aria-label="item.label"
          :aria-pressed="mode === item.value"
          @click="emit('update:mode', item.value)"
        >
          <NIcon :component="item.icon" :size="iconSize" />
        </button>
      </template>
      {{ item.label }}
    </NTooltip>
  </div>

  <NTooltip v-else placement="bottom">
    <template #trigger>
      <button
        type="button"
        class="theme-cycle"
        :style="{ width: `${size}px`, height: `${size}px` }"
        :aria-label="current.label"
        @click="emit('click')"
      >
        <NIcon :component="current.icon" :size="cycleIconSize" />
      </button>
    </template>
    {{ current.label }}
  </NTooltip>
</template>

<style scoped>
.theme-switch {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  background: transparent;
  border: 1px solid var(--border);
  border-radius: var(--radius-full);
  corner-shape: round;
  transition: background-color 0.4s ease, border-color 0.4s ease;
}

.theme-switch--fluid {
  display: flex;
  width: 100%;
}

.theme-switch--fluid .theme-switch-btn {
  flex: 1;
}

.theme-switch-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--muted-foreground);
  border-radius: var(--radius-full);
  corner-shape: round;
  cursor: pointer;
  transition: background-color 0.2s ease, color 0.2s ease, transform 0.2s ease;
}

.theme-switch-btn:hover {
  color: var(--foreground);
}

.theme-switch-btn:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 1px;
}

.theme-switch-btn:active {
  transform: scale(0.94);
}

.theme-switch-btn.is-active {
  background: var(--card);
  color: var(--foreground);
}

.theme-cycle {
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 50%;
  corner-shape: round;
  background: transparent;
  color: var(--muted-foreground);
  cursor: pointer;
  transition: transform 0.3s ease, color 0.2s ease;
}

.theme-cycle:hover {
  color: var(--foreground);
}

.theme-cycle:active {
  transform: scale(0.85);
}
</style>
