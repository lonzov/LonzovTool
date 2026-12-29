<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { NIcon } from 'naive-ui'
import { ArrowUpload24Regular, Image24Regular } from '@vicons/fluent'
import AppButton from '../../components/ui/AppButton.vue'

/**
 * 图片选择与本地预览。选中后只留在本地，由调用方在保存时上传：
 * 上传是写操作，应该和数据一起过身份确认；取消编辑也不该在服务端留下孤儿文件。
 */
const props = defineProps({
  modelValue: { type: String, default: '' },
  pendingFile: { type: Object, default: null },
  label: { type: String, default: '上传图片' },
  /** 预览用的兜底文字（如昵称首字） */
  fallback: { type: String, default: '' },
})

const emit = defineEmits(['update:modelValue', 'update:pendingFile'])

const MAX_BYTES = 2 * 1024 * 1024
const ACCEPTED_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'ico']
const REQUIREMENT_MESSAGE = '仅支持 PNG / JPG / WebP / ICO，且不超过 2 MB'

const input = ref(null)
const localPreview = ref('')
const fileError = ref('')

function revokeLocal() {
  if (localPreview.value) {
    URL.revokeObjectURL(localPreview.value)
    localPreview.value = ''
  }
}

watch(
  () => props.pendingFile,
  (file) => {
    revokeLocal()
    if (file) localPreview.value = URL.createObjectURL(file)
  },
  { immediate: true },
)

watch(
  () => props.modelValue,
  () => {
    fileError.value = ''
  },
)

onBeforeUnmount(revokeLocal)

const preview = computed(() => {
  if (localPreview.value) return localPreview.value
  const value = (props.modelValue || '').trim()
  if (!value) return ''
  return value.startsWith('/') || /^https?:\/\//i.test(value) ? value : ''
})

function pick() {
  fileError.value = ''
  input.value?.click()
}

function onPick(event) {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (!file) return
  const extension = file.name.includes('.') ? file.name.split('.').pop().toLowerCase() : ''
  if (!ACCEPTED_EXTENSIONS.includes(extension) || file.size > MAX_BYTES) {
    fileError.value = REQUIREMENT_MESSAGE
    return
  }
  fileError.value = ''
  emit('update:modelValue', '')
  emit('update:pendingFile', file)
}

function clear() {
  fileError.value = ''
  emit('update:pendingFile', null)
  emit('update:modelValue', '')
}
</script>

<template>
  <div class="image-upload">
    <span class="image-upload__preview">
      <img v-if="preview" :src="preview" alt="" loading="lazy" />
      <NIcon v-else :component="Image24Regular" :size="18" />
      <span v-if="!preview && fallback" class="image-upload__fallback">{{ fallback }}</span>
    </span>
    <div class="image-upload__body">
      <div class="image-upload__actions">
        <AppButton variant="outline" size="sm" :icon="ArrowUpload24Regular" @click="pick">
          {{ label }}
        </AppButton>
        <AppButton
          v-if="modelValue || pendingFile"
          variant="text"
          size="sm"
          @click="clear"
        >
          移除
        </AppButton>
        <input
          ref="input"
          class="image-upload__input"
          type="file"
          accept="image/png,image/jpeg,image/webp,image/x-icon"
          @change="onPick"
        />
      </div>
    </div>
    <p v-if="fileError" class="image-upload__error" role="alert">{{ fileError }}</p>
  </div>
</template>

<style scoped>
.image-upload {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  width: 100%;
}

.image-upload__preview {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 52px;
  height: 52px;
  flex-shrink: 0;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--muted);
  color: var(--muted-foreground);
}

.image-upload__preview img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.image-upload__fallback {
  position: absolute;
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--muted-foreground);
}

.image-upload__body {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.image-upload__actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.image-upload__input {
  display: none;
}

.image-upload__error {
  flex-basis: 100%;
  margin: 0;
  color: var(--destructive);
  font-size: 0.78rem;
  line-height: 1.5;
}
</style>
