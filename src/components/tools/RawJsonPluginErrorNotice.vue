<script setup>
import { NIcon } from 'naive-ui'
import { ErrorCircle16Regular } from '@vicons/fluent'
import AppButton from '../ui/AppButton.vue'

defineProps({
  message: { type: String, default: '' },
})
const emit = defineEmits(['retry', 'feedback'])
</script>

<template>
  <div class="plugin-error-notice" role="alert">
    <NIcon :component="ErrorCircle16Regular" :size="16" class="plugin-error-notice-icon" />
    <p class="plugin-error-notice-text">{{ message }}</p>
    <div class="plugin-error-notice-actions">
      <AppButton variant="outline" size="xs" @click="emit('retry')">重试</AppButton>
      <AppButton variant="text" size="xs" @click="emit('feedback')">去反馈</AppButton>
    </div>
  </div>
</template>

<style scoped>
.plugin-error-notice {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  flex-wrap: wrap;
  padding: 9px 12px;
  border: 1px solid color-mix(in srgb, var(--destructive) 30%, var(--border));
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--destructive) 7%, var(--background));
}
.plugin-error-notice-icon {
  flex: none;
  margin-top: 3px;
  color: var(--destructive);
}
.plugin-error-notice-text {
  flex: 1 1 160px;
  min-width: 0;
  margin: 0;
  font-size: 0.875rem;
  line-height: 1.6;
  color: var(--foreground);
  overflow-wrap: anywhere;
}
.plugin-error-notice-actions {
  display: flex;
  align-items: center;
  flex: none;
  gap: 4px;
}
</style>
