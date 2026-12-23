<script setup>
import AppButton from '../ui/AppButton.vue'
import AppModal from '../ui/AppModal.vue'

defineProps({
  show: { type: Boolean, default: false },
})
const emit = defineEmits(['update:show', 'feedback'])

function close() {
  emit('update:show', false)
}

function goFeedback() {
  emit('feedback')
}
</script>

<template>
  <AppModal
    :show="show"
    title="插件系统测试版"
    :max-width="500"
    :auto-focus="false"
    :z-index="2300"
    @update:show="value => emit('update:show', value)"
  >
    <div class="plugin-beta-body">
      <p>插件系统目前仍处于测试阶段，功能与接口还在持续完善，后续可能会进行调整。</p>
      <p>
        使用过程中如果遇到问题、发现缺少的功能，或希望增加新的接口，欢迎随时通过侧边栏的「建议反馈」提交表单；你的反馈会帮助我们更好地完善插件系统。
      </p>
    </div>

    <template #footer>
      <div class="app-modal-actions">
        <AppButton variant="outline" @click="goFeedback">去反馈</AppButton>
        <AppButton variant="solid" @click="close">知道了</AppButton>
      </div>
    </template>
  </AppModal>
</template>

<style scoped>
.plugin-beta-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: 0.875rem;
  line-height: 1.75;
  color: var(--foreground);
  transition: color 0.4s ease;
}
.plugin-beta-body p { margin: 0; }
</style>
