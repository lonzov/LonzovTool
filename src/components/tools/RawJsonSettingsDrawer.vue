<script setup>
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { NDrawer, NDrawerContent, NIcon } from 'naive-ui'
import {
  BookOpen48Regular, ChevronRight24Regular, Delete24Regular, Keyboard24Regular, PuzzlePiece24Regular,
} from '@vicons/fluent'
import AppButton from '../ui/AppButton.vue'
import RawJsonConfigCard from './RawJsonConfigCard.vue'
import RawJsonShortcutPanel from './RawJsonShortcutPanel.vue'
import { clearAll, loadExample } from '../../composables/useRawJsonEditor.js'
import { openPluginDrawer } from '../../composables/useRawJsonPlugins.js'

const props = defineProps({
  show: { type: Boolean, default: false },
})
const emit = defineEmits(['update:show'])

/** main：常用设置；shortcuts：快捷键列表；两页在同一个抽屉里替换，不叠新抽屉 */
const view = ref('main')
/** 前进去快捷键页从左往右推入，返回时反向，过渡方向与操作方向一致 */
const swapName = ref('rj-swap-forward')
const drawerTitle = computed(() => (view.value === 'main' ? '设置' : '快捷键'))

function openShortcuts() {
  swapName.value = 'rj-swap-forward'
  view.value = 'shortcuts'
}

function closeShortcuts() {
  swapName.value = 'rj-swap-back'
  view.value = 'main'
}

// 收起抽屉后回到设置首页，下次打开不会停在上次的快捷键页
watch(() => props.show, (visible) => {
  if (visible) return
  view.value = 'main'
  swapName.value = 'rj-swap-forward'
})

/** 插件是独立抽屉，先收起设置再打开，避免两层抽屉叠在一起 */
function openPlugins() {
  emit('update:show', false)
  openPluginDrawer('installed')
}
</script>

<template>
  <NDrawer
    class="rj-settings-drawer"
    :show="show"
    placement="right"
    width="380"
    :style="{
      background: 'var(--background)',
      border: '1px solid var(--border)',
      boxShadow: 'var(--shadow-drawer)',
      borderTopLeftRadius: 'var(--radius-2xl)',
      borderBottomLeftRadius: 'var(--radius-2xl)',
      overflow: 'hidden',
    }"
    @update:show="emit('update:show', $event)"
  >
    <NDrawerContent :native-scrollbar="false" closable :title="drawerTitle">
      <Transition :name="swapName" mode="out-in">
        <div v-if="view === 'main'" key="main" class="rj-drawer-body">
          <section class="rj-section">
            <h2 class="rj-section-title">指令配置</h2>
            <RawJsonConfigCard flat />
          </section>

          <div class="rj-divider" aria-hidden="true" />

          <section class="rj-section">
            <h2 class="rj-section-title">数据</h2>
            <div class="rj-data-actions">
              <AppButton
                variant="outline"
                shape="rect"
                size="sm"
                block
                :icon="BookOpen48Regular"
                @click="loadExample"
              >
                载入示例
              </AppButton>
              <AppButton
                variant="outline"
                shape="rect"
                size="sm"
                block
                class="rj-danger-hover"
                :icon="Delete24Regular"
                @click="clearAll"
              >
                清空元素
              </AppButton>
            </div>
          </section>

          <div class="rj-divider" aria-hidden="true" />

          <section class="rj-section">
            <h2 class="rj-section-title">快捷键</h2>
            <button type="button" class="rj-nav-row" @click="openShortcuts">
              <NIcon :component="Keyboard24Regular" :size="16" />
              <span class="rj-nav-label">快捷键设置</span>
              <NIcon :component="ChevronRight24Regular" :size="14" class="rj-nav-arrow" />
            </button>
          </section>

          <div class="rj-divider" aria-hidden="true" />

          <section class="rj-section">
            <h2 class="rj-section-title">扩展</h2>
            <AppButton
              variant="outline"
              shape="rect"
              size="sm"
              block
              :icon="PuzzlePiece24Regular"
              @click="openPlugins"
            >
              插件
            </AppButton>
          </section>

          <p class="rj-about">
            可视化构建 rawtext JSON。编辑器参考矩阵方块 T显编译器，授权与许可声明见
            <RouterLink to="/docs/third-party" class="rj-about-link">第三方组件与许可</RouterLink>。
          </p>
        </div>

        <div v-else key="shortcuts" class="rj-drawer-body">
          <RawJsonShortcutPanel @back="closeShortcuts" />
        </div>
      </Transition>
    </NDrawerContent>
  </NDrawer>
</template>

<style scoped>
.rj-drawer-body {
  display: flex;
  flex-direction: column;
  gap: 20px;
  /* 内容包装器的内边距被全站样式清零了，这里自己补 */
  padding: 12px 24px 24px;
}
.rj-section { display: flex; flex-direction: column; gap: 10px; }
.rj-section-title {
  margin: 0;
  font-size: 13px;
  font-weight: 500;
  color: var(--foreground);
  transition: color 0.4s ease;
}
/* 配置与数据是两类东西：用虚线分隔，避免看成同一组设置 */
.rj-divider {
  height: 0;
  border-top: 1px dashed var(--border);
  transition: border-color 0.4s ease;
}
.rj-data-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
/* 危险操作平时与普通按钮同款，悬停时才提示后果 */
.rj-danger-hover:hover:not(:disabled) {
  border-color: var(--destructive);
  background: color-mix(in srgb, var(--destructive) 10%, transparent);
  color: var(--destructive);
}
/* 进入下一级设置的行：整行可点，右侧箭头提示会替换当前内容 */
.rj-nav-row {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  height: 38px;
  padding: 0 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--card);
  color: var(--foreground);
  font-family: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.2s ease, background-color 0.4s ease, color 0.4s ease;
}
.rj-nav-row:hover {
  border-color: var(--muted-foreground);
  background: var(--muted);
}
.rj-nav-row:focus-visible { outline: 2px solid var(--ring); outline-offset: 1px; }
.rj-nav-label { flex: 1; }
.rj-nav-arrow {
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
.rj-about {
  margin: 0;
  font-size: 12px;
  line-height: 1.75;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
.rj-about-link {
  color: var(--muted-foreground);
  text-decoration: underline;
  text-underline-offset: 2px;
  transition: color 0.4s ease;
}
.rj-about-link:hover { color: var(--foreground); }

/* 两个设置页的切换：内容横移淡出淡入，不叠新抽屉 */
.rj-swap-forward-enter-active,
.rj-swap-forward-leave-active,
.rj-swap-back-enter-active,
.rj-swap-back-leave-active {
  transition: opacity 0.16s ease, transform 0.22s cubic-bezier(0.2, 0, 0, 1);
}
.rj-swap-forward-enter-from { opacity: 0; transform: translateX(18px); }
.rj-swap-forward-leave-to { opacity: 0; transform: translateX(-18px); }
.rj-swap-back-enter-from { opacity: 0; transform: translateX(-18px); }
.rj-swap-back-leave-to { opacity: 0; transform: translateX(18px); }
@media (prefers-reduced-motion: reduce) {
  .rj-swap-forward-enter-active,
  .rj-swap-forward-leave-active,
  .rj-swap-back-enter-active,
  .rj-swap-back-leave-active {
    transition: opacity 0.1s ease;
  }
  .rj-swap-forward-enter-from,
  .rj-swap-forward-leave-to,
  .rj-swap-back-enter-from,
  .rj-swap-back-leave-to {
    transform: none;
  }
}
</style>
