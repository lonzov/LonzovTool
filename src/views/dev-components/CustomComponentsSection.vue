<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { NInput } from 'naive-ui'
import {
  Add24Regular,
  ArrowClockwise24Regular,
  ArrowDownload24Regular,
  Checkmark24Filled,
  Copy24Regular,
  Delete24Regular,
  Edit24Regular,
  Search24Regular,
  Send16Regular,
  Settings24Regular,
} from '@vicons/fluent'
import PreviewCard from './PreviewCard.vue'
import AppButton from '../../components/ui/AppButton.vue'
import AppModal from '../../components/ui/AppModal.vue'
import AppDrawer from '../../components/ui/AppDrawer.vue'
import AppScrollbar from '../../components/ui/AppScrollbar.vue'
import InputOtp from '../../components/ui/InputOtp.vue'
import SheetHandle from '../../components/ui/SheetHandle.vue'

/* ===== 按钮倒计时演示 ===== */

const ACK_SECONDS = 5
const ACK_MS = ACK_SECONDS * 1000
const ackCountdown = ref(ACK_SECONDS)
const ackProgress = ref(0)
const acknowledged = ref(false)
let ackTimer = null
let ackStartedAt = 0

function stopAckTimer() {
  if (ackTimer) clearInterval(ackTimer)
  ackTimer = null
}

function tickAckTimer() {
  const elapsed = performance.now() - ackStartedAt
  const remaining = Math.max(0, ACK_MS - elapsed)
  const countdown = Math.ceil(remaining / 1000)
  if (ackCountdown.value !== countdown) ackCountdown.value = countdown
  ackProgress.value = Math.min(1, elapsed / ACK_MS)
  if (ackProgress.value >= 1) stopAckTimer()
}

function startAckCountdown() {
  stopAckTimer()
  acknowledged.value = false
  ackStartedAt = performance.now()
  ackCountdown.value = ACK_SECONDS
  ackProgress.value = 0
  // 100ms 采样，帧间进度由按钮自身的 CSS transition 补齐
  ackTimer = setInterval(tickAckTimer, 100)
}

function acknowledge() {
  if (ackProgress.value < 1) return
  acknowledged.value = true
}

onMounted(startAckCountdown)
onBeforeUnmount(stopAckTimer)

/* ===== 弹窗演示 ===== */

const saveModalOpen = ref(false)
const editModalOpen = ref(false)
const deleteModalOpen = ref(false)
const pluginName = ref('渐变文字')
const pluginNameError = ref('')

function openEditModal() {
  pluginNameError.value = ''
  editModalOpen.value = true
}

function closeEditModal() {
  editModalOpen.value = false
}

function savePluginName() {
  const name = pluginName.value.trim()
  if (!name) {
    pluginNameError.value = '插件名称不能为空'
    return
  }
  pluginName.value = name
  pluginNameError.value = ''
  editModalOpen.value = false
}

const saveActions = [
  { text: '取消', variant: 'outline', onClick: () => (saveModalOpen.value = false) },
  { text: '保存', variant: 'fill', onClick: () => (saveModalOpen.value = false) },
]

const editActions = [
  { text: '取消', variant: 'outline', onClick: closeEditModal },
  { text: '保存', variant: 'fill', onClick: savePluginName },
]

const deleteActions = [
  { text: '取消', variant: 'outline', onClick: () => (deleteModalOpen.value = false) },
  { text: '删除草稿', variant: 'danger', onClick: () => (deleteModalOpen.value = false) },
]

watch(pluginName, () => {
  if (pluginNameError.value) pluginNameError.value = ''
})

/* ===== 抽屉演示 ===== */

const drawerOpen = ref(false)

/* ===== 浮层滚动条演示 ===== */

const scroller = ref(null)
const recentTools = [
  { name: '渐变文字', time: '2 分钟前' },
  { name: '语法转换', time: '18 分钟前' },
  { name: '特殊符号', time: '1 小时前' },
  { name: 'T显编辑器', time: '昨天 21:40' },
  { name: '下载工具', time: '昨天 16:05' },
  { name: '艺术字转换', time: '2 天前' },
  { name: '指令模拟器', time: '3 天前' },
  { name: '计分板生成', time: '5 天前' },
  { name: '语言包管理', time: '1 周前' },
  { name: '插件市场', time: '1 周前' },
]

/* ===== 分格验证码演示 ===== */

const otpValue = ref('')
const otpCompleted = ref('')
const otpErrorValue = ref('123')
const otpDisabledValue = ref('246810')

function handleOtpComplete(value) {
  otpCompleted.value = value
}

watch(otpValue, (value) => {
  if (value.length < 6) otpCompleted.value = ''
})
</script>

<template>
  <div class="dc-cards">
    <PreviewCard id="app-button">
      <div class="dc-example">
        <p class="dc-example__label">变体</p>
        <div class="dc-row">
          <AppButton variant="solid">保存配置</AppButton>
          <AppButton variant="outline">预览效果</AppButton>
          <AppButton variant="text">查看日志</AppButton>
        </div>
      </div>

      <div class="dc-example">
        <p class="dc-example__label">危险操作</p>
        <div class="dc-row">
          <AppButton variant="solid" tone="danger" :icon="Delete24Regular">删除草稿</AppButton>
          <AppButton variant="outline" tone="danger">清空记录</AppButton>
          <AppButton variant="text" tone="danger">移出列表</AppButton>
        </div>
      </div>

      <div class="dc-example">
        <p class="dc-example__label">尺寸</p>
        <div class="dc-row dc-specimens">
          <div class="dc-specimen">
            <AppButton variant="outline" size="2xs">复制</AppButton>
            <span class="dc-specimen__name">2xs</span>
          </div>
          <div class="dc-specimen">
            <AppButton variant="outline" size="xs">编辑</AppButton>
            <span class="dc-specimen__name">xs</span>
          </div>
          <div class="dc-specimen">
            <AppButton variant="outline" size="sm">导出</AppButton>
            <span class="dc-specimen__name">sm</span>
          </div>
          <div class="dc-specimen">
            <AppButton variant="outline" size="md">保存配置</AppButton>
            <span class="dc-specimen__name">md</span>
          </div>
          <div class="dc-specimen">
            <AppButton variant="outline" size="lg">开始生成</AppButton>
            <span class="dc-specimen__name">lg</span>
          </div>
        </div>
      </div>

      <div class="dc-example">
        <p class="dc-example__label">图标与形状</p>
        <div class="dc-row dc-specimens">
          <div class="dc-specimen">
            <AppButton variant="outline" icon-only label="复制" :icon="Copy24Regular" />
            <span class="dc-specimen__name">仅图标 · rect</span>
          </div>
          <div class="dc-specimen">
            <AppButton
              variant="outline"
              shape="circle"
              icon-only
              label="搜索"
              :icon="Search24Regular"
            />
            <span class="dc-specimen__name">仅图标 · circle</span>
          </div>
          <div class="dc-specimen">
            <AppButton variant="outline" :icon="Add24Regular">添加插件</AppButton>
            <span class="dc-specimen__name">图标在前</span>
          </div>
          <div class="dc-specimen">
            <AppButton variant="outline" icon-position="end" :icon="Send16Regular">
              提交审核
            </AppButton>
            <span class="dc-specimen__name">图标在后</span>
          </div>
        </div>
      </div>

      <div class="dc-example">
        <p class="dc-example__label">状态与链接</p>
        <div class="dc-row">
          <AppButton variant="solid" disabled>保存配置</AppButton>
          <AppButton variant="outline" disabled>预览效果</AppButton>
          <AppButton variant="text" disabled>查看日志</AppButton>
        </div>
        <div class="dc-row">
          <AppButton variant="solid" loading>发布插件</AppButton>
          <AppButton variant="outline" to="/dev/palette">查看设计规范</AppButton>
        </div>
      </div>

      <div class="dc-example">
        <p class="dc-example__label">倒计时与进度</p>
        <div class="dc-row">
          <AppButton
            variant="solid"
            :icon="Checkmark24Filled"
            :progress="ackProgress"
            :countdown="ackCountdown"
            :disabled="acknowledged"
            @click="acknowledge"
          >
            我已知晓
          </AppButton>
          <AppButton
            variant="outline"
            size="sm"
            :icon="ArrowClockwise24Regular"
            @click="startAckCountdown"
          >
            重播倒计时
          </AppButton>
          <span v-if="acknowledged" class="dc-status" role="status">已确认</span>
        </div>
        <div class="dc-row">
          <AppButton variant="outline" :progress="0.5">同步账号数据</AppButton>
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="app-modal">
      <div class="dc-example">
        <p class="dc-example__label">弹窗示例</p>
        <div class="dc-row">
          <AppButton variant="solid" :icon="Settings24Regular" @click="saveModalOpen = true">
            保存插件配置
          </AppButton>
          <AppButton variant="outline" :icon="Edit24Regular" @click="openEditModal">
            编辑插件信息
          </AppButton>
          <AppButton
            variant="outline"
            tone="danger"
            :icon="Delete24Regular"
            @click="deleteModalOpen = true"
          >
            删除草稿
          </AppButton>
        </div>
      </div>

      <AppModal
        v-model:show="saveModalOpen"
        title="保存插件配置"
        description="配置会写入当前工作站，下次打开工具时生效。"
        :max-width="440"
        :auto-focus="false"
        :actions="saveActions"
      >
        <p class="dc-modal-text">本次修改：自动更新设为开启，日志级别设为「警告」。</p>
      </AppModal>

      <AppModal
        v-model:show="editModalOpen"
        title="编辑插件信息"
        description="名称会展示在插件市场与已安装列表中。"
        :max-width="440"
        :auto-focus="false"
        :actions="editActions"
        animated
      >
        <div class="dc-modal-field">
          <label class="dc-field-label" for="dc-plugin-name">插件名称</label>
          <NInput
            v-model:value="pluginName"
            :input-props="{ id: 'dc-plugin-name' }"
            maxlength="24"
            placeholder="例如：渐变文字"
            :status="pluginNameError ? 'error' : undefined"
          />
          <p v-if="pluginNameError" class="dc-field-error" role="alert">{{ pluginNameError }}</p>
        </div>
      </AppModal>

      <AppModal
        v-model:show="deleteModalOpen"
        title="删除草稿"
        description="删除后无法恢复，草稿中的 3 条规则会一并清除。"
        :max-width="420"
        :auto-focus="false"
        :actions="deleteActions"
      >
        <p class="dc-modal-text">草稿「渐变文字」将从当前工作站移除。</p>
      </AppModal>
    </PreviewCard>

    <PreviewCard id="app-drawer">
      <div class="dc-example">
        <p class="dc-example__label">抽屉示例</p>
        <div class="dc-row">
          <AppButton
            variant="outline"
            :icon="ArrowDownload24Regular"
            @click="drawerOpen = true"
          >
            导出插件配置
          </AppButton>
        </div>
      </div>

      <AppDrawer v-model:show="drawerOpen" title="导出插件配置" :width="380">
        <div class="dc-drawer-body">
          <p class="dc-drawer-intro">
            导出内容会打包为 ZIP，包含插件清单、入口脚本与图标文件。
          </p>
          <dl class="dc-drawer-list">
            <div class="dc-drawer-row">
              <dt>清单版本</dt>
              <dd>v1.4.0</dd>
            </div>
            <div class="dc-drawer-row">
              <dt>入口脚本</dt>
              <dd>main.js</dd>
            </div>
            <div class="dc-drawer-row">
              <dt>预计大小</dt>
              <dd>18.6 KB</dd>
            </div>
          </dl>
        </div>

        <template #footer>
          <div class="dc-drawer-footer">
            <AppButton variant="outline" size="sm" @click="drawerOpen = false">关闭</AppButton>
          </div>
        </template>
      </AppDrawer>
    </PreviewCard>

    <PreviewCard id="app-scrollbar">
      <div class="dc-example">
        <p class="dc-example__label">浮层滚动条</p>
        <div class="dc-stage dc-scroll-stage">
          <div
            ref="scroller"
            class="dc-scroller"
            tabindex="0"
            role="region"
            aria-label="最近使用的工具"
          >
            <ul class="dc-scroll-list">
              <li v-for="item in recentTools" :key="item.name" class="dc-scroll-row">
                <span class="dc-scroll-name">{{ item.name }}</span>
                <span class="dc-scroll-time">{{ item.time }}</span>
              </li>
            </ul>
          </div>
          <AppScrollbar :target="scroller" />
        </div>
        <p class="dc-note">仅悬停或滚动时出现，不占内容宽度。</p>
      </div>
    </PreviewCard>

    <PreviewCard id="input-otp">
      <div class="dc-example">
        <p class="dc-example__label">基础输入</p>
        <div class="dc-otp-field">
          <InputOtp v-model:value="otpValue" @complete="handleOtpComplete" />
          <p class="dc-otp-status" role="status">
            <template v-if="otpCompleted">
              验证码已填满：<code class="dc-mono">{{ otpCompleted }}</code>
            </template>
            <template v-else>
              已输入 {{ otpValue.length }} / 6
              <template v-if="otpValue">
                · 当前值 <code class="dc-mono">{{ otpValue }}</code>
              </template>
            </template>
          </p>
        </div>
      </div>

      <div class="dc-example">
        <p class="dc-example__label">错误态</p>
        <div class="dc-otp-field">
          <InputOtp v-model:value="otpErrorValue" status="error" />
          <p class="dc-otp-error" role="alert">验证码不正确</p>
        </div>
      </div>

      <div class="dc-example">
        <p class="dc-example__label">禁用态</p>
        <div class="dc-otp-field">
          <InputOtp v-model:value="otpDisabledValue" disabled />
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="sheet-handle">
      <div class="dc-example">
        <p class="dc-example__label">底部抽屉</p>
        <div class="dc-sheet-preview">
          <div class="dc-sheet-panel">
            <SheetHandle :show="true" />
            <p class="dc-sheet-content">抽屉内容区</p>
          </div>
        </div>
        <p class="dc-note">窄屏下由 AppDrawer 自动挂载；此处为外观预览。</p>
      </div>
    </PreviewCard>
  </div>
</template>

<style scoped>
/* ===== 按钮示例 ===== */

.dc-specimens {
  align-items: flex-end;
}

.dc-specimen {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
}

.dc-specimen__name {
  color: var(--muted-foreground);
  font-size: 12px;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
}

.dc-status {
  color: var(--foreground);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.5;
}

/* ===== 弹窗内容 ===== */

.dc-modal-text {
  color: var(--foreground);
  font-size: 14px;
  line-height: 1.7;
}

.dc-modal-field {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dc-field-label {
  color: var(--foreground);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.5;
}

.dc-field-error {
  color: var(--destructive);
  font-size: 14px;
  line-height: 1.5;
}

/* ===== 抽屉内容 ===== */

.dc-drawer-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 8px 24px 20px;
}

.dc-drawer-intro {
  color: var(--muted-foreground);
  font-size: 14px;
  line-height: 1.7;
}

.dc-drawer-list {
  margin: 0;
  border-top: 1px solid var(--border);
}

.dc-drawer-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  padding: 11px 0;
  border-bottom: 1px solid var(--border);
}

.dc-drawer-row dt {
  color: var(--muted-foreground);
  font-size: 14px;
  line-height: 1.5;
}

.dc-drawer-row dd {
  color: var(--foreground);
  font-size: 14px;
  font-weight: 500;
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.dc-drawer-footer {
  display: flex;
  justify-content: flex-end;
  width: 100%;
}

/* ===== 浮层滚动条 ===== */

.dc-scroll-stage {
  position: relative;
  max-width: 360px;
  height: 160px;
}

.dc-scroller {
  height: 100%;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: none;
}

.dc-scroller::-webkit-scrollbar {
  display: none;
}

.dc-scroller:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: -2px;
}

.dc-scroll-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.dc-scroll-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 16px 9px 12px;
}

.dc-scroll-row + .dc-scroll-row {
  border-top: 1px solid var(--border);
}

.dc-scroll-name {
  color: var(--foreground);
  font-size: 14px;
  line-height: 1.5;
  white-space: nowrap;
}

.dc-scroll-time {
  flex: none;
  color: var(--muted-foreground);
  font-size: 13px;
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* ===== 分格验证码 ===== */

.dc-otp-field {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  max-width: 340px;
}

.dc-otp-status {
  color: var(--muted-foreground);
  font-size: 13px;
  line-height: 1.6;
}

.dc-otp-error {
  color: var(--destructive);
  font-size: 14px;
  font-weight: 500;
  line-height: 1.6;
}

.dc-mono {
  font-family: 'Cascadia Code', 'Fira Code', Consolas, monospace;
  font-variant-numeric: tabular-nums;
}

/* ===== 底部抽屉抓手预览 ===== */

.dc-sheet-preview {
  display: flex;
  width: 100%;
  max-width: 360px;
  padding: 8px 12px 24px;
}

.dc-sheet-panel {
  position: relative;
  width: 100%;
  max-width: 320px;
  height: 112px;
  overflow: hidden;
  border-top: 1px solid var(--border);
  border-top-left-radius: var(--radius-2xl);
  border-top-right-radius: var(--radius-2xl);
  background: var(--background);
  box-shadow: var(--shadow-drawer);
}

.dc-sheet-content {
  margin: 0;
  padding: 42px 20px 0;
  color: var(--foreground);
  font-size: 14px;
  line-height: 1.5;
}
</style>
