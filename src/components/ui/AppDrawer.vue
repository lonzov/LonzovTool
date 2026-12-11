<script setup>
import { NDrawer, NDrawerContent } from 'naive-ui'
import SheetHandle from './SheetHandle.vue'
import { useIsMobile } from '../../composables/useIsMobile.js'
import { useMobileSheet } from '../../composables/useMobileSheet.js'

/**
 * 全站统一抽屉外壳。
 *
 * 桌面端维持调用方传入的方向与宽度，移动端自动切到底部抽屉（上圆角 + 抓手 +
 * 顶部留白），避免每个抽屉各拼一遍 useMobileSheet / SheetHandle。
 * 内容区仍用 NDrawerContent 的原生 props 与插槽表达，标题、header-extra、
 * footer、内边距这些差异不需要另开 escape hatch。
 */
defineOptions({ inheritAttrs: false })

const props = defineProps({
  show: { type: Boolean, default: false },
  title: { type: String, default: undefined },
  /** 桌面端宽度；移动端固定占满屏宽 */
  width: { type: [String, Number], default: 420 },
  placement: { type: String, default: 'right' },
  /** 桌面端面板外观；不传则沿用 Naive 主题默认 */
  desktopStyle: { type: Object, default: null },
  zIndex: { type: [Number, String], default: 2100 },
  autoFocus: { type: Boolean, default: true },
  closable: { type: Boolean, default: true },
  bodyContentStyle: { type: Object, default: undefined },
  footerStyle: { type: Object, default: undefined },
  nativeScrollbar: { type: Boolean, default: true },
  /** 其余 NDrawerContent 属性统一从这里透传（如 headerStyle） */
  contentProps: { type: Object, default: () => ({}) },
})

const emit = defineEmits(['update:show'])

const { isMobile } = useIsMobile()
const { mobile, sheetPlacement, sheetWidth, sheetHeight, sheetHeaderStyle, sheetStyle } =
  useMobileSheet(isMobile, {
    width: props.width,
    placement: props.placement,
    desktopStyle: props.desktopStyle,
  })
</script>

<template>
  <NDrawer
    v-bind="$attrs"
    :show="show"
    :placement="sheetPlacement"
    :width="sheetWidth"
    :height="sheetHeight"
    :style="sheetStyle"
    :z-index="zIndex"
    :auto-focus="autoFocus"
    @update:show="emit('update:show', $event)"
  >
    <SheetHandle v-if="mobile" :show="show" @close="emit('update:show', false)" />
    <NDrawerContent
      v-bind="contentProps"
      :title="title"
      :closable="closable"
      :body-content-style="bodyContentStyle"
      :footer-style="footerStyle"
      :native-scrollbar="nativeScrollbar"
      :header-style="sheetHeaderStyle"
    >
      <template v-for="(_, name) in $slots" #[name]="slotProps">
        <slot :name="name" v-bind="slotProps || {}" />
      </template>
    </NDrawerContent>
  </NDrawer>
</template>
