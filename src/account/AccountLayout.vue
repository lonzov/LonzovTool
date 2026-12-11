<script setup>
import { computed, ref } from 'vue'
import { RouterView, useRoute, useRouter } from 'vue-router'
import { Add24Regular, DocumentText24Regular, PersonCircle24Regular } from '@vicons/fluent'
import AppButton from '../components/ui/AppButton.vue'
import AppModal from '../components/ui/AppModal.vue'
import ConsolePageHeader from '../console/components/ConsolePageHeader.vue'
import { useSidebarSectionProvider } from '../composables/useSidebarSection.js'

const route = useRoute()
const router = useRouter()
const showCreateGuide = ref(false)

const createGuideActions = [
  {
    text: '打开',
    variant: 'outline',
    onClick: () => {
      showCreateGuide.value = false
      router.push('/c/raw-json')
    },
  },
  {
    text: '知道了',
    variant: 'fill',
    onClick: () => {
      showCreateGuide.value = false
    },
  },
]

const PAGES = {
  account: {
    key: '/account',
    title: '账号中心',
    description: '管理账号资料、安全设置与登录设备',
    icon: PersonCircle24Regular,
  },
  'account-submissions': {
    key: '/account/submissions',
    title: '我的提交',
    description: '跟踪插件审核进度，管理上架版本与历史记录',
    icon: DocumentText24Regular,
  },
}

const current = computed(() => PAGES[route.name] || PAGES.account)

useSidebarSectionProvider('account', () => ({
  key: 'account',
  items: Object.values(PAGES).map(page => ({
    key: page.key,
    label: page.title,
    icon: page.icon,
  })),
  selectedKey: current.value.key,
  onSelect: (key) => {
    if (key !== route.path) router.push(key)
  },
}))
</script>

<template>
  <div class="account-layout">
    <ConsolePageHeader
      :icon="current.icon"
      :title="current.title"
      :description="current.description"
    >
      <template #extra>
        <AppButton
          v-if="current.key === '/account/submissions'"
          class="account-create-button"
          variant="solid"
          size="sm"
          label="新建提交"
          :icon="Add24Regular"
          @click="showCreateGuide = true"
        >
          新建提交
        </AppButton>
      </template>
    </ConsolePageHeader>
    <RouterView />

    <!-- 浮层挂到 body，但必须留在根节点内：组件多根节点时 App 层的切页 Transition 无法接管 -->
    <AppModal
      v-model:show="showCreateGuide"
      title="新建插件提交"
      :max-width="480"
      :auto-focus="false"
      :actions="createGuideActions"
    >
      <p class="guide-lead">插件提交在 T 显编辑器内完成，不需要在账号中心填写插件源码。</p>
      <ol class="guide-steps">
        <li>打开 T 显编辑器，导入或安装要提交的插件。</li>
        <li>在已安装插件卡片的更多菜单里选择「提交到市场」。</li>
        <li>确认名称、简介、分类与标签后提交审核。</li>
      </ol>
      <p class="guide-note">审核状态和拒绝原因都可以在「我的提交」查看。</p>
    </AppModal>
  </div>
</template>

<style scoped>
.account-layout {
  display: flex;
  flex-direction: column;
  gap: 16px;
  max-width: 1200px;
  padding-top: 24px;
}

@media (max-width: 640px) {
  .account-layout {
    gap: 12px;
    padding-top: 16px;
  }
}

.guide-lead {
  margin: 0 0 10px;
  color: var(--muted-foreground);
  font-size: 0.84rem;
  line-height: 1.7;
}

.guide-steps {
  margin: 0;
  padding-left: 1.2em;
  color: var(--muted-foreground);
  font-size: 0.84rem;
  line-height: 1.8;
}

.guide-note {
  margin: 10px 0 0;
  color: var(--subtle-foreground);
  font-size: 0.78rem;
  line-height: 1.6;
}

@media (max-width: 420px) {
  .account-create-button {
    width: 34px;
    min-width: 34px;
    padding: 0;
  }

  .account-create-button :deep(.app-btn__label) {
    display: none;
  }
}
</style>
