<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import {
  NAvatar,
  NCard,
  NCascader,
  NCheckbox,
  NDatePicker,
  NDivider,
  NDrawer,
  NDrawerContent,
  NDropdown,
  NInput,
  NLayout,
  NLayoutContent,
  NLayoutSider,
  NPopover,
  NPopconfirm,
  NScrollbar,
  NSelect,
  NSwitch,
  NTabPane,
  NTabs,
  NTooltip,
  useMessage,
} from 'naive-ui'
import AppButton from '../../components/ui/AppButton.vue'
import PreviewCard from './PreviewCard.vue'

const message = useMessage()

/* ===== 输入框 ===== */

const announcementTitle = ref('十二月更新说明')
const consolePassword = ref('')
const announcementBody = ref('')

/* ===== 选择器 ===== */

const announcementTypeOptions = [
  { label: '版本更新', value: 'version' },
  { label: '维护通知', value: 'maintenance' },
  { label: '活动公告', value: 'event' },
]
const announcementScopeOptions = [
  { label: '控制台首页', value: 'console-home' },
  { label: '通知中心', value: 'notification' },
  { label: '登录页', value: 'login' },
]
const reviewStatusOptions = [
  { label: '审核中', value: 'pending' },
  { label: '已通过', value: 'approved' },
  { label: '已驳回', value: 'rejected' },
]
const announcementType = ref('version')
const announcementScopes = ref(['console-home', 'notification'])
const reviewStatus = ref('pending')

/* ===== 级联选择 ===== */

const announcementCategoryOptions = [
  {
    label: '版本更新',
    value: 'version',
    children: [
      { label: '基岩版', value: 'bedrock' },
      { label: '工具站', value: 'site' },
    ],
  },
  {
    label: '维护通知',
    value: 'maintenance',
    children: [
      { label: '计划维护', value: 'planned' },
      { label: '紧急修复', value: 'emergency' },
    ],
  },
]
const announcementCategory = ref(['version', 'bedrock'])

/* ===== 日期时间 ===== */

// 默认取三天后的 10:00：既能展示已选态与清除按钮，也不会像固定日期那样过期
function createDefaultPublishTime() {
  const target = new Date()
  target.setDate(target.getDate() + 3)
  target.setHours(10, 0, 0, 0)
  return target.getTime()
}
const publishTime = ref(createDefaultPublishTime())

/* ===== 复选框 ===== */

const notifyAudit = ref(true)
const notifyReply = ref(false)
// 系统维护通知锁定开启，全选只覆盖上面两项可选通知
const notifyAll = computed({
  get: () => notifyAudit.value && notifyReply.value,
  set: (value) => {
    notifyAudit.value = value
    notifyReply.value = value
  },
})
const notifyIndeterminate = computed(
  () => !notifyAll.value && (notifyAudit.value || notifyReply.value),
)

/* ===== 开关 ===== */

const maintenanceMode = ref(true)
const switchSmall = ref(true)
const switchMedium = ref(false)
const switchLarge = ref(true)

/* ===== 下拉菜单 ===== */

const draftMenuOpen = ref(false)
const draftAction = ref('')
const draftMenuOptions = [
  { label: '复制链接', key: 'copy' },
  { label: '重命名草稿', key: 'rename' },
  { label: '发布草稿（审核中）', key: 'publish', disabled: true },
  { type: 'divider', key: 'draft-divider' },
  { label: '在控制台打开', key: 'console' },
]

function handleDraftMenuSelect(key) {
  draftMenuOpen.value = false
  if (key === 'copy') {
    draftAction.value = '复制链接'
    message.success('草稿链接已复制')
  } else if (key === 'rename') {
    draftAction.value = '重命名草稿'
  } else if (key === 'console') {
    draftAction.value = '在控制台打开'
    message.info('已在控制台打开草稿')
  }
}

/* ===== 气泡确认 ===== */

function handleDeleteDraft() {
  message.success('草稿已删除')
}

/* ===== 全局消息 ===== */

function showInfoMessage() {
  message.info('公告草稿已保存')
}

function showSuccessMessage() {
  message.success('公告已发布到控制台首页')
}

function showWarningMessage() {
  message.warning('控制台将于今晚 23:00 维护')
}

function showErrorMessage() {
  message.error('发布失败，请检查发布时间')
}

function showLoadingMessage() {
  message.loading('正在同步公告内容…', { duration: 1500 })
}

/* ===== 模态框与抽屉 ===== */

const auditDrawerShow = ref(false)

/* ===== 滚动区 ===== */

const auditFeed = [
  { time: '10:24', text: '插件「公告排版助手」通过审核' },
  { time: '10:18', text: '新反馈：插件市场筛选异常' },
  { time: '09:56', text: '公告《十二月更新说明》提交审核' },
  { time: '09:40', text: '成员 Lonzov 申请加入控制台' },
  { time: '09:12', text: '邀请码 UID 1024 已注册' },
  { time: '08:48', text: '插件「T显编译器」更新至 2.3.0' },
  { time: '08:30', text: '反馈「控制台加载缓慢」已回复' },
  { time: '昨 22:10', text: '系统备份完成' },
  { time: '昨 21:45', text: '公告《维护通知》已下线' },
]

onBeforeUnmount(() => {
  message.destroyAll()
})
</script>

<template>
  <div class="dc-cards">
    <PreviewCard id="naive-input">
      <div class="dc-example">
        <p class="dc-example__label">公告标题</p>
        <div class="dc-row">
          <NInput
            v-model:value="announcementTitle"
            placeholder="输入公告标题"
            clearable
            class="dc-control"
          />
        </div>
      </div>
      <div class="dc-example">
        <p class="dc-example__label">控制台密码</p>
        <div class="dc-row">
          <NInput
            v-model:value="consolePassword"
            type="password"
            show-password-on="click"
            placeholder="输入控制台密码"
            class="dc-control"
          />
        </div>
      </div>
      <div class="dc-example">
        <p class="dc-example__label">公告正文</p>
        <div class="dc-row">
          <NInput
            v-model:value="announcementBody"
            type="textarea"
            :rows="3"
            placeholder="填写公告正文，支持换行"
            class="dc-control dc-control--wide"
          />
        </div>
      </div>
      <div class="dc-example">
        <p class="dc-example__label">禁用状态</p>
        <div class="dc-row">
          <NInput value="公告标题由系统生成" disabled class="dc-control" />
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-select">
      <div class="dc-example">
        <p class="dc-example__label">公告类型</p>
        <div class="dc-row">
          <NSelect
            v-model:value="announcementType"
            :options="announcementTypeOptions"
            class="dc-control"
          />
        </div>
      </div>
      <div class="dc-example">
        <p class="dc-example__label">展示位置（多选）</p>
        <div class="dc-row">
          <NSelect
            v-model:value="announcementScopes"
            :options="announcementScopeOptions"
            multiple
            class="dc-control"
          />
        </div>
      </div>
      <div class="dc-example">
        <p class="dc-example__label">审核状态</p>
        <div class="dc-row">
          <NSelect
            v-model:value="reviewStatus"
            :options="reviewStatusOptions"
            disabled
            class="dc-control"
          />
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-cascader">
      <div class="dc-example">
        <p class="dc-example__label">公告分类</p>
        <div class="dc-row">
          <NCascader
            v-model:value="announcementCategory"
            :options="announcementCategoryOptions"
            clearable
            placeholder="选择公告分类"
            class="dc-control"
          />
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-date-picker">
      <div class="dc-example">
        <p class="dc-example__label">发布时间</p>
        <div class="dc-row">
          <NDatePicker
            v-model:value="publishTime"
            type="datetime"
            format="yyyy-MM-dd HH:mm"
            clearable
            placeholder="选择发布时间"
            class="dc-control"
          />
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-checkbox">
      <div class="dc-example">
        <p class="dc-example__label">通知偏好</p>
        <div class="dc-stack">
          <NCheckbox v-model:checked="notifyAll" :indeterminate="notifyIndeterminate">
            全选通知方式
          </NCheckbox>
          <div class="dc-row checkbox-children">
            <NCheckbox v-model:checked="notifyAudit">审核结果通知</NCheckbox>
            <NCheckbox v-model:checked="notifyReply">评论回复通知</NCheckbox>
            <NCheckbox :checked="true" disabled>系统维护通知</NCheckbox>
          </div>
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-switch">
      <div class="dc-example">
        <p class="dc-example__label">维护模式</p>
        <div class="dc-row">
          <NSwitch v-model:value="maintenanceMode" aria-label="维护模式" />
          <span class="dc-note">{{
            maintenanceMode ? '控制台展示维护公告' : '控制台正常开放'
          }}</span>
        </div>
      </div>
      <div class="dc-example">
        <p class="dc-example__label">尺寸</p>
        <div class="dc-row">
          <NSwitch v-model:value="switchSmall" size="small" aria-label="小型开关" />
          <NSwitch v-model:value="switchMedium" size="medium" aria-label="中型开关" />
          <NSwitch v-model:value="switchLarge" size="large" aria-label="大型开关" />
        </div>
      </div>
      <div class="dc-example">
        <p class="dc-example__label">禁用</p>
        <div class="dc-row">
          <NSwitch :value="true" disabled aria-label="自动发布" />
          <span class="dc-note">自动发布由管理员锁定</span>
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-dropdown">
      <div class="dc-example">
        <p class="dc-example__label">草稿菜单</p>
        <div class="dc-row">
          <NDropdown
            v-model:show="draftMenuOpen"
            trigger="click"
            placement="bottom-start"
            :options="draftMenuOptions"
            @select="handleDraftMenuSelect"
          >
            <AppButton variant="outline" size="sm">草稿操作</AppButton>
          </NDropdown>
        </div>
        <p v-if="draftAction" class="dc-note" role="status">已选择：{{ draftAction }}</p>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-popover">
      <div class="dc-example">
        <p class="dc-example__label">公告发布</p>
        <div class="dc-row">
          <NPopover trigger="click" placement="bottom-start">
            <template #trigger>
              <AppButton variant="outline" size="sm">发布说明</AppButton>
            </template>
            <div class="popover-panel">
              <p class="popover-panel__title">发布说明</p>
              <p class="popover-panel__desc">公告会同步到控制台首页与通知中心，发布后仍可撤回。</p>
              <p class="popover-panel__meta">审核通过后自动发布</p>
            </div>
          </NPopover>
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-popconfirm">
      <div class="dc-example">
        <p class="dc-example__label">删除确认</p>
        <div class="dc-row">
          <NPopconfirm
            placement="bottom-start"
            positive-text="删除"
            negative-text="取消"
            @positive-click="handleDeleteDraft"
          >
            <template #trigger>
              <AppButton variant="outline" size="sm">删除草稿</AppButton>
            </template>
            <div class="popconfirm-copy">
              <p class="popconfirm-copy__title">删除这条草稿？</p>
              <p class="popconfirm-copy__desc">删除后无法恢复，草稿会从控制台移除。</p>
            </div>
          </NPopconfirm>
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-tooltip">
      <div class="dc-example">
        <p class="dc-example__label">提示位置</p>
        <div class="dc-row">
          <NTooltip placement="top">
            <template #trigger>
              <AppButton variant="outline" size="sm">复制链接</AppButton>
            </template>
            复制草稿分享链接
          </NTooltip>
          <NTooltip placement="bottom">
            <template #trigger>
              <AppButton variant="outline" size="sm">草稿预览</AppButton>
            </template>
            仅在开发环境显示
          </NTooltip>
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-message">
      <div class="dc-example">
        <p class="dc-example__label">消息类型</p>
        <div class="dc-row">
          <AppButton variant="outline" size="sm" @click="showInfoMessage">提示</AppButton>
          <AppButton variant="outline" size="sm" @click="showSuccessMessage">成功</AppButton>
          <AppButton variant="outline" size="sm" @click="showWarningMessage">警告</AppButton>
          <AppButton variant="outline" size="sm" @click="showErrorMessage">错误</AppButton>
          <AppButton variant="outline" size="sm" @click="showLoadingMessage">加载中</AppButton>
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-drawer">
      <div class="dc-example">
        <p class="dc-example__label">审核详情</p>
        <div class="dc-row">
          <AppButton variant="outline" size="sm" @click="auditDrawerShow = true">
            审核记录
          </AppButton>
        </div>
      </div>
      <NDrawer v-model:show="auditDrawerShow" :width="360" :auto-focus="false">
        <NDrawerContent title="审核记录" closable>
          <div class="drawer-content">
            <p class="drawer-copy">《十二月更新说明》已提交内容审核，预计 10 分钟内完成。</p>
            <p class="drawer-meta">提交人：Lonzov · 今天 10:24</p>
          </div>
          <template #footer>
            <div class="drawer-actions">
              <AppButton variant="outline" @click="auditDrawerShow = false">关闭</AppButton>
            </div>
          </template>
        </NDrawerContent>
      </NDrawer>
    </PreviewCard>

    <PreviewCard id="naive-card">
      <div class="dc-example">
        <p class="dc-example__label">公告卡片</p>
        <div class="dc-stack dc-stack--stretch">
          <NCard title="十二月更新说明" size="small" hoverable>
            <template #header-extra>
              <span class="card-state">草稿</span>
            </template>
            <p class="card-copy">公告已保存为草稿，审核通过后按计划时间发布。</p>
            <template #footer>
              <div class="card-footer">
                <span class="card-meta">最近保存：今天 10:24</span>
                <AppButton variant="text" size="sm" @click="auditDrawerShow = true">
                  审核记录
                </AppButton>
              </div>
            </template>
          </NCard>
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-avatar">
      <div class="dc-example">
        <p class="dc-example__label">圆形</p>
        <div class="dc-row">
          <NAvatar round size="small" class="avatar-text corner-round">舟</NAvatar>
          <NAvatar round size="medium" class="avatar-text corner-round">舟</NAvatar>
          <NAvatar round size="large" class="avatar-text corner-round">舟</NAvatar>
        </div>
      </div>
      <div class="dc-example">
        <p class="dc-example__label">方形</p>
        <div class="dc-row">
          <NAvatar size="small" class="avatar-text">L</NAvatar>
          <NAvatar size="medium" class="avatar-text">L</NAvatar>
          <NAvatar size="large" class="avatar-text">L</NAvatar>
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-tabs">
      <div class="dc-example">
        <p class="dc-example__label">账号与通知</p>
        <div class="dc-stack">
          <div class="tabs-demo">
            <NTabs type="line" animated default-value="account">
              <NTabPane name="account" tab="账号">
                <div class="tabs-pane">
                  <p class="tabs-pane__title">Lonzov</p>
                  <p class="tabs-pane__meta">UID 10086 · 控制台管理员</p>
                </div>
              </NTabPane>
              <NTabPane name="notice" tab="通知">
                <div class="tabs-pane">
                  <p class="tabs-pane__title">审核结果</p>
                  <p class="tabs-pane__meta">公告与插件的审核结果会推送到通知中心。</p>
                </div>
              </NTabPane>
            </NTabs>
          </div>
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-scrollbar">
      <div class="dc-example">
        <p class="dc-example__label">审核动态</p>
        <div class="dc-row">
          <div class="dc-stage scroll-stage">
            <NScrollbar style="height: 100%">
              <ul class="scroll-list">
                <li v-for="item in auditFeed" :key="item.time" class="scroll-list__item">
                  <span class="scroll-list__time">{{ item.time }}</span>
                  <span class="scroll-list__text">{{ item.text }}</span>
                </li>
              </ul>
            </NScrollbar>
          </div>
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-divider">
      <div class="dc-example">
        <p class="dc-example__label">带标题</p>
        <div class="dc-row">
          <div class="divider-demo">
            <NDivider>账号与安全</NDivider>
          </div>
        </div>
      </div>
      <div class="dc-example">
        <p class="dc-example__label">纯线条</p>
        <div class="dc-row">
          <div class="divider-demo">
            <NDivider />
          </div>
        </div>
      </div>
    </PreviewCard>

    <PreviewCard id="naive-layout">
      <div class="dc-example">
        <p class="dc-example__label">控制台外壳</p>
        <div class="dc-row">
          <div class="dc-stage layout-stage">
            <NLayout has-sider class="layout-demo">
              <NLayoutSider :width="96" bordered content-style="padding: 10px 12px">
                <p class="layout-side-title">控制台</p>
                <p class="layout-side-item is-active">概览</p>
                <p class="layout-side-item">公告</p>
                <p class="layout-side-item">设置</p>
              </NLayoutSider>
              <NLayoutContent content-style="padding: 10px 12px">
                <p class="layout-main-title">公告管理</p>
                <p class="layout-main-copy">3 条草稿待发布，最近保存于 10:24。</p>
              </NLayoutContent>
            </NLayout>
          </div>
        </div>
      </div>
    </PreviewCard>
  </div>
</template>

<style scoped>
/* Avatar 的文字色在 Naive 里固定为白色，主题映射没有对应的文字色变量；
   浅色主题下 --muted 圆底上的白字几乎不可读，演示里把根节点文字拉回前景色。 */
.avatar-text {
  color: var(--foreground);
  font-weight: 500;
}

.checkbox-children {
  padding-left: 24px;
}

.popover-panel {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 240px;
}

.popover-panel__title {
  color: var(--foreground);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.5;
}

.popover-panel__desc {
  color: var(--muted-foreground);
  font-size: 14px;
  line-height: 1.65;
}

.popover-panel__meta {
  margin-top: 2px;
  color: var(--muted-foreground);
  font-size: 12px;
  line-height: 1.5;
}

.popconfirm-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-width: 220px;
}

.popconfirm-copy__title {
  color: var(--foreground);
  font-size: 14px;
  font-weight: 500;
  line-height: 1.5;
}

.popconfirm-copy__desc {
  color: var(--muted-foreground);
  font-size: 13px;
  line-height: 1.6;
}

.drawer-content {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
}

.drawer-copy {
  color: var(--foreground);
  font-size: 14px;
  line-height: 1.7;
}

.drawer-meta {
  color: var(--muted-foreground);
  font-size: 12px;
  line-height: 1.5;
}

.drawer-actions {
  display: flex;
  justify-content: flex-end;
}

.card-state {
  color: var(--muted-foreground);
  font-size: 12px;
  line-height: 1.5;
}

.card-copy {
  color: var(--foreground);
  font-size: 14px;
  line-height: 1.7;
}

.card-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.card-meta {
  color: var(--muted-foreground);
  font-size: 12px;
  line-height: 1.5;
}

.tabs-demo {
  width: 100%;
  max-width: 360px;
}

.tabs-pane {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.tabs-pane__title {
  color: var(--foreground);
  font-size: 14px;
  font-weight: 500;
  line-height: 1.6;
}

.tabs-pane__meta {
  color: var(--muted-foreground);
  font-size: 13px;
  line-height: 1.6;
}

.scroll-stage {
  max-width: 320px;
  height: 140px;
}

.scroll-list {
  display: flex;
  flex-direction: column;
  padding: 8px 12px;
  list-style: none;
}

.scroll-list__item {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 3px 0;
}

.scroll-list__time {
  flex: none;
  width: 54px;
  color: var(--muted-foreground);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  line-height: 1.6;
}

.scroll-list__text {
  color: var(--foreground);
  font-size: 14px;
  line-height: 1.6;
}

.divider-demo {
  width: 100%;
  max-width: 420px;
}

.layout-stage {
  max-width: 360px;
  height: 140px;
}

.layout-demo {
  height: 100%;
}

.layout-side-title {
  margin-bottom: 6px;
  color: var(--foreground);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.5;
}

.layout-side-item {
  margin-top: 2px;
  padding: 2px 6px;
  border-radius: var(--radius-xs);
  color: var(--muted-foreground);
  font-size: 14px;
  line-height: 1.6;
}

.layout-side-item.is-active {
  background: var(--accent);
  color: var(--foreground);
  font-weight: 500;
}

.layout-main-title {
  color: var(--foreground);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.5;
}

.layout-main-copy {
  margin-top: 4px;
  color: var(--muted-foreground);
  font-size: 14px;
  line-height: 1.6;
}
</style>
