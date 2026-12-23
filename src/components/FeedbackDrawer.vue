<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import {
  NForm,
  NFormItem,
  NIcon,
  NInput,
  NRadio,
  NRadioGroup,
  useMessage,
} from 'naive-ui'
import {
  CheckmarkCircle24Regular,
  Delete24Regular,
  Image24Regular,
  Send24Regular,
} from '@vicons/fluent'
import { useFeedbackDrawer } from '../composables/useFeedbackDrawer.js'
import { useAccountAuth } from '../account/accountAuth.js'
import AppButton from './ui/AppButton.vue'
import AppDrawer from './ui/AppDrawer.vue'
import { confirmDialog } from '../composables/useConfirm.js'
import { GEETEST_CAPTCHA_ID, GEETEST_SCRIPT_URL } from '../constants/geetest.js'
import TurnstileFallback from './TurnstileFallback.vue'
import { prepareFeedbackImage } from '../utils/iconUpload.js'
import {
  latestLocalError,
  trackFormError,
  trackFormStart,
  trackFormSubmit,
  trackFormSuccess,
} from '../utils/analytics.js'

const FEEDBACK_URL = '/api/v1/feedback'
const MAX_IMAGES = 3

/* 草稿只存文字字段：图片是浏览器不允许跨会话保留的对象，重新选即可；
   蜜罐不入草稿，否则恢复出非空值会让后端的脚本判定把正常提交丢掉。 */
const DRAFT_KEY = 'lt_feedback_draft_v1'
const DRAFT_FIELDS = ['kind', 'title', 'contact', 'pagePath', 'detail']
/* 判断「表单是否有内容」不含类型：kind 永远有默认值，拿它判断会让清空按键每次都弹确认 */
const CONTENT_FIELDS = ['title', 'contact', 'pagePath', 'detail']
const DRAFT_DELAY_MS = 400

const KIND_OPTIONS = [
  { value: 'bug', label: 'BUG' },
  { value: 'suggestion', label: '建议' },
  { value: 'reminder', label: '提醒' },
]

/* 示例只保留一组正反例：普通用户不靠结构说明，看到完整句子和“别这样写”
   就知道该说到什么程度；不用卡片，避免几条提示在视觉上变成一份表单。 */
const EXAMPLE_COPY = {
  bug: {
    good: '我以为会复制整段指令，实际只复制了第一行；我是在手机上点「复制指令」的。',
    bad: '复制坏了。',
  },
  suggestion: {
    good: '想把指令里的 10 批量换成 20；调参数时要一条条改，十几条太麻烦。',
    bad: '希望增加批量替换生成器。',
  },
  reminder: {
    good: '这条指令在新版本里不能用了；照着站里的说明填，进游戏提示语法错误。',
    bad: '指令过期了。',
  },
}

const DETAIL_PLACEHOLDER = {
  bug: '哪里没按预期工作？',
  suggestion: '想增加或改进什么？',
  reminder: '想提醒什么？',
}

const TITLE_PLACEHOLDER = {
  bug: '一句话说清出了什么问题',
  suggestion: '一句话说清想增加或改进什么',
  reminder: '一句话说明核心',
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const QQ_PATTERN = /^\d{5,12}$/

const route = useRoute()
const { showFeedbackDrawer, feedbackPrefill } = useFeedbackDrawer()

const formRef = ref(null)
const message = useMessage()
const imageInput = ref(null)
const images = ref([])
const { account, ensureLoaded } = useAccountAuth()
// 最近一次本地留存的报错：只在抽屉打开时读取，用于一键填入详情
const recentError = ref(null)

const accountLabel = computed(() => {
  const current = account.value
  if (!current) return ''
  const name = String(current.name || '')
  const email = String(current.email || '')
  if (name && name !== email) return name
  return email || `UID ${current.uid || ''}`
})

const recentErrorSummary = computed(() => {
  const row = recentError.value
  if (!row) return ''
  return row.uploaded && row.ref ? `${row.ref} · ${row.message}` : row.message
})

const contactPlaceholder = computed(() =>
  account.value
    ? '推荐留个邮箱或 QQ 更快联系你'
    : '选填：留个能联系到你的邮箱或 QQ',
)

const form = reactive({
  kind: 'bug',
  title: '',
  contact: '',
  pagePath: '',
  detail: '',
  fax: '',
})

/* form：填写中；success：提交成功后的结果页 */
const mode = ref('form')
const resultId = ref(0)
const submitting = ref(false)
const formError = ref('')

watch(formError, (text) => {
  if (!text) return
  if (text.includes('已取消')) message.info(text)
  else if (text.includes('正在加载')) message.warning(text)
  else message.error(text)
  formError.value = ''
})
const imageError = ref('')
const imageBusy = ref(false)
const dragActive = ref(false)

// form 是 reactive，不是 ref：写成 form.value.kind 会在渲染时抛错，整个抽屉都打不开
const exampleCopy = computed(() => EXAMPLE_COPY[form.kind] || EXAMPLE_COPY.bug)
const detailPlaceholder = computed(() => DETAIL_PLACEHOLDER[form.kind] || DETAIL_PLACEHOLDER.bug)
const titlePlaceholder = computed(() => TITLE_PLACEHOLDER[form.kind] || TITLE_PLACEHOLDER.bug)

/* 验证组件的生命周期状态：showCaptcha 在未 ready 时调用不会有任何反应，
   用户点提交看起来就会像"没响应"，所以必须自己跟踪并在按钮旁给出说明 */
const captchaState = ref('loading')

let captchaInstance = null
let validateResult = null
/* 极验不可用时服务端签发的降级票据；只用于换 Turnstile，不放行 */
let fallbackTicket = ''
const turnstileVisible = ref(false)
const turnstileRef = ref(null)
let draftTimer = null
let draftRestored = false
let captchaSetupStarted = false
let imageSeq = 0

const DESKTOP_STYLE = {
  background: 'var(--background)',
  borderLeft: '1px solid var(--border)',
  boxShadow: 'var(--shadow-drawer)',
}

const rules = {
  title: { required: true, message: '请用一句话说清哪里不对', trigger: ['input', 'blur'] },
  contact: [
    {
      validator(_rule, value) {
        const text = (value || '').trim()
        if (!text) return true
        if (EMAIL_PATTERN.test(text) || QQ_PATTERN.test(text)) return true
        return new Error('请填写有效的邮箱，或 5–12 位数字 QQ 号')
      },
      trigger: ['input', 'blur'],
    },
  ],
  detail: [
    { required: true, message: '请描述一下发生了什么', trigger: ['input', 'blur'] },
    { min: 15, message: '详细描述至少 15 个字', trigger: ['input', 'blur'] },
  ],
}

/* ===== 极验 =====
   脚本在抽屉首次打开时才加载：反馈不是首屏路径，没必要为它拖慢站点。 */
function loadScript(url) {
  return new Promise((resolve, reject) => {
    if (window.initGeetest4) {
      resolve()
      return
    }
    const existing = document.querySelector('script[data-geetest="gt4"]')
    if (existing) {
      existing.addEventListener('load', () => resolve())
      existing.addEventListener('error', () => reject(new Error('load failed')))
      return
    }
    const script = document.createElement('script')
    script.src = url
    script.async = true
    script.dataset.geetest = 'gt4'
    script.addEventListener('load', () => resolve())
    script.addEventListener('error', () => reject(new Error('load failed')))
    document.head.appendChild(script)
  })
}

async function setupCaptcha() {
  captchaState.value = 'loading'
  try {
    await loadScript(GEETEST_SCRIPT_URL)
  } catch (error) {
    captchaState.value = 'failed'
    console.warn('[geetest] 验证组件脚本加载失败', error)
    return
  }
  if (!window.initGeetest4) {
    captchaState.value = 'failed'
    console.warn('[geetest] 脚本已加载但没有 initGeetest4')
    return
  }

  // product 必须是 bind：要先用抽屉里的表单校验拦下缺项，再唤起验证。
  // popup / float 会把极验自己的按钮插进页面，与"提交按钮始终可见"冲突。
  window.initGeetest4(
    { captchaId: GEETEST_CAPTCHA_ID, product: 'bind', language: 'zho' },
    (captcha) => {
      captchaInstance = captcha
      captcha
        .onReady(() => {
          captchaState.value = 'ready'
        })
        .onSuccess(() => {
          // getValidate() 在非成功态会返回 false（官方行为），直接提交必然 403
          validateResult = captcha.getValidate() || null
          performSubmit()
        })
        .onClose(() => {
          validateResult = null
          formError.value = '需要完成人机验证才能提交'
        })
        .onError((error) => {
          captchaState.value = 'failed'
          console.warn('[geetest] 验证出错', error)
          formError.value = '人机验证出错了，请关闭抽屉后重试'
        })
    },
  )
}

function openCaptcha() {
  const captcha = captchaInstance
  if (!captcha || captchaState.value !== 'ready') return captchaState.value
  if (typeof captcha.showCaptcha !== 'function') {
    console.warn('[geetest] 实例上没有 showCaptcha，无法唤起验证')
    return 'failed'
  }
  captcha.showCaptcha()
  return 'ready'
}

/* ===== 草稿 ===== */

function saveDraft() {
  if (draftTimer) {
    clearTimeout(draftTimer)
    draftTimer = null
  }
  const draft = {}
  for (const key of DRAFT_FIELDS) draft[key] = form[key]
  try {
    // 清空或提交后表单归零，deep watch 仍会走这里：空草稿等于没有草稿，顺手把键删掉，
    // 免得 localStorage 里长期留一条无意义的记录
    if (CONTENT_FIELDS.every((key) => !(draft[key] || '').trim())) {
      localStorage.removeItem(DRAFT_KEY)
      return
    }
    localStorage.setItem(DRAFT_KEY, JSON.stringify(draft))
  } catch {
    // 隐私模式或配额用尽时静默放弃：草稿不该阻断填写
  }
}

function clearDraft() {
  if (draftTimer) {
    clearTimeout(draftTimer)
    draftTimer = null
  }
  try {
    localStorage.removeItem(DRAFT_KEY)
  } catch {
    /* 同上 */
  }
}

function scheduleSave() {
  if (draftTimer) clearTimeout(draftTimer)
  draftTimer = setTimeout(saveDraft, DRAFT_DELAY_MS)
}

function restoreDraft() {
  let draft
  try {
    draft = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null')
  } catch {
    return
  }
  if (!draft || typeof draft !== 'object') return

  for (const key of DRAFT_FIELDS) {
    const value = draft[key]
    if (typeof value === 'string') form[key] = value
  }
  if (!KIND_OPTIONS.some((option) => option.value === form.kind)) form.kind = 'bug'
}

/** 从插件错误条进入时带入操作与错误摘要；保留用户已有草稿正文并前置新信息 */
function applyPrefill() {
  const prefill = feedbackPrefill.value
  feedbackPrefill.value = null
  if (!prefill || typeof prefill !== 'object') return
  if (KIND_OPTIONS.some((option) => option.value === prefill.kind)) form.kind = prefill.kind
  if (typeof prefill.title === 'string' && prefill.title.trim()) {
    form.title = prefill.title.trim().slice(0, 100)
  }
  if (typeof prefill.pagePath === 'string' && prefill.pagePath.trim()) {
    form.pagePath = prefill.pagePath.trim().slice(0, 200)
  }
  if (typeof prefill.detail === 'string' && prefill.detail.trim()) {
    const incoming = prefill.detail.trim()
    const existing = form.detail.trim()
    form.detail = (existing && existing !== incoming ? `${incoming}\n\n${existing}` : incoming).slice(0, 2000)
  }
  nextTick(() => formRef.value?.restoreValidation())
}

watch(form, scheduleSave, { deep: true })

/* ===== 图片 ===== */

function pickImages() {
  imageInput.value?.click()
}

function onImagesPicked(event) {
  // 先把 FileList 拍成数组再清空 input：清空会把这个活引用一起清掉，
  // 留着原对象传下去等于传了个空列表，表现就是"选完图什么都没发生"
  const files = Array.from(event.target.files || [])
  event.target.value = ''
  addFiles(files)
}

function onDrop(event) {
  dragActive.value = false
  addFiles(event.dataTransfer?.files || [])
}

async function addFiles(list) {
  const files = Array.from(list || [])
  if (!files.length || submitting.value) return

  imageError.value = ''
  imageBusy.value = true
  try {
    for (const file of files) {
      if (images.value.length >= MAX_IMAGES) {
        imageError.value = `最多只能上传 ${MAX_IMAGES} 张截图，多余的请先删一张`
        break
      }
      const { file: prepared, error } = await prepareFeedbackImage(file)
      if (error || !prepared) {
        imageError.value = error || '这张图片无法处理，请换一张'
        continue
      }
      imageSeq += 1
      images.value.push({ id: imageSeq, file: prepared, url: URL.createObjectURL(prepared) })
    }
  } finally {
    imageBusy.value = false
  }
}

function removeImage(index) {
  const [removed] = images.value.splice(index, 1)
  if (removed) URL.revokeObjectURL(removed.url)
  imageError.value = ''
}

function releaseImages() {
  for (const image of images.value) URL.revokeObjectURL(image.url)
  images.value = []
  if (imageInput.value) imageInput.value.value = ''
}

function onPaste(event) {
  if (mode.value !== 'form' || submitting.value) return
  const files = [...(event.clipboardData?.items || [])]
    .filter((item) => item.type.startsWith('image/'))
    .map((item) => item.getAsFile())
    .filter(Boolean)
  if (!files.length) return
  event.preventDefault()
  addFiles(files)
}

/* ===== 提交 ===== */

function fillCurrentPage() {
  form.pagePath = route.fullPath
  formRef.value?.restoreValidation()
}

function buildPayload(turnstileToken = '') {
  const data = new FormData()
  data.append('kind', form.kind)
  data.append('title', form.title.trim())
  data.append('contact', form.contact.trim())
  data.append('page_path', form.pagePath.trim())
  data.append('detail', form.detail.trim())
  data.append('fax', form.fax)
  images.value.forEach((image, index) => {
    // 服务端按 image1 / image2 / image3 顺序落库，命名必须与选择顺序一致
    data.append(`image${index + 1}`, image.file, image.file.name)
  })
  if (turnstileToken) {
    data.append('turnstile_token', turnstileToken)
    data.append('fallback_token', fallbackTicket)
  } else {
    data.append('lot_number', validateResult?.lot_number || '')
    data.append('captcha_output', validateResult?.captcha_output || '')
    data.append('pass_token', validateResult?.pass_token || '')
    data.append('gen_time', validateResult?.gen_time || '')
  }
  return data
}

/** 服务端信封的 code 决定提示口径，状态码只作兜底 */
function readableError(error, response) {
  if (!error) return '提交失败，请稍后重试'

  if (error.code === 'rate_limited') {
    const seconds = Math.ceil(Number(response.headers.get('Retry-After')) || 0)
    const text = error.message || '提交过于频繁，请稍后再试'
    return seconds > 0 ? `${text}（请在 ${seconds} 秒后重试）` : text
  }
  if (error.code === 'ip_banned') {
    return '你已被封禁，如有疑问请联系站长'
  }
  if (error.code === 'captcha_failed') {
    return error.message || '人机验证未通过，请重新完成验证后再提交'
  }
  if (error.code === 'invalid_request') {
    return error.message || '提交内容有误，请检查后重试'
  }
  return error.message || '提交失败，请稍后重试'
}

const FORM_NAME = 'feedback'
let formStarted = false

// 表单漏斗：抽屉每次打开后重新计一次开始；只带表单名与失败码，不带填写内容
function onFormStart() {
  if (formStarted) return
  formStarted = true
  trackFormStart(FORM_NAME)
}

async function handleSubmit() {
  trackFormSubmit(FORM_NAME)
  formError.value = ''
  if (imageBusy.value) {
    formError.value = '截图还在处理中，请稍等再提交'
    return
  }
  try {
    await formRef.value?.validate()
  } catch (errors) {
    // Naive 只把字段标红、不会滚动，抽屉里的表单比页面更长，用户看不到哪里错了
    formError.value = errors?.[0]?.[0]?.message || '请检查表单中标红的必填项'
    await nextTick()
    document
      .querySelector('.n-form-item-feedback--error')
      ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    return
  }

  const state = openCaptcha()
  if (state === 'loading') {
    formError.value = '验证组件正在加载，请稍后再点一次'
    return
  }
  if (state === 'failed') {
    formError.value = '验证组件未能加载，请关闭抽屉后重试'
  }
}

async function performSubmit(turnstileToken = '') {
  if (submitting.value) return
  if (!validateResult && !turnstileToken) {
    // 没拿到验证结果就发请求，后端只会回 403；在这里拦住并说明原因
    formError.value = '请先完成人机验证再提交'
    return
  }

  submitting.value = true
  formError.value = ''
  try {
    const response = await fetch(FEEDBACK_URL, {
      method: 'POST',
      body: buildPayload(turnstileToken),
    })
    const payload = await response.json().catch(() => null)

    if (!response.ok) {
      const error = payload?.error
      trackFormError(FORM_NAME, error?.code)
      formError.value = readableError(error, response)
      if (error?.code === 'captcha_fallback_required') {
        const ticket = error.meta?.fallback_token || ''
        if (!ticket) {
          formError.value = '备用验证不可用，请稍后重试'
          return
        }
        fallbackTicket = ticket
        turnstileVisible.value = true
        formError.value = ''
        return
      }
      if (error?.code === 'captcha_fallback_invalid') {
        turnstileVisible.value = false
        fallbackTicket = ''
        validateResult = null
        captchaInstance?.reset?.()
        return
      }
      if (error?.code === 'captcha_failed' && error.meta?.provider === 'turnstile') {
        turnstileRef.value?.reset()
        turnstileVisible.value = true
        return
      }
      if (error?.code === 'captcha_unavailable') {
        turnstileVisible.value = false
        return
      }
      if (error?.code === 'captcha_failed') {
        validateResult = null
        fallbackTicket = ''
        captchaInstance?.reset?.()
      }
      return
    }

    validateResult = null
    fallbackTicket = ''
    turnstileVisible.value = false
    resultId.value = Number(payload?.id) || 0
    clearDraft()
    resetForm()
    mode.value = 'success'
    trackFormSuccess(FORM_NAME)
  } catch {
    trackFormError(FORM_NAME, 'network_error')
    formError.value = '网络异常，请检查网络后重试'
  } finally {
    submitting.value = false
  }
}

function onTurnstileSuccess(token) {
  turnstileVisible.value = false
  performSubmit(token)
}

function closeTurnstile() {
  turnstileVisible.value = false
  fallbackTicket = ''
}

watch(showFeedbackDrawer, (show) => {
  if (show) return
  turnstileVisible.value = false
  fallbackTicket = ''
})

function resetForm() {
  Object.assign(form, {
    kind: 'bug',
    title: '',
    contact: '',
    pagePath: '',
    detail: '',
    fax: '',
  })
  releaseImages()
  formError.value = ''
  imageError.value = ''
  validateResult = null
  formRef.value?.restoreValidation()
}

async function clearAll() {
  if (submitting.value) return
  const hasContent = CONTENT_FIELDS.some((key) => (form[key] || '').trim())
  if (hasContent || images.value.length) {
    const confirmed = await confirmDialog({
      title: '清空已填内容',
      message: '清空后草稿不会保留，确定继续吗？',
      confirmText: '清空',
      danger: true,
    })
    if (!confirmed) return
  }
  resetForm()
  clearDraft()
}

function startAnother() {
  mode.value = 'form'
  resetForm()
}

function closeDrawer() {
  showFeedbackDrawer.value = false
}

function refreshRecentError() {
  recentError.value = latestLocalError()
}

function insertRecentError() {
  const row = recentError.value
  if (!row) return
  const lines = ['【最近错误】']
  if (row.uploaded && row.ref) lines.push(`编号：${row.ref}`)
  lines.push(`时间：${new Date(row.time).toLocaleString('zh-CN', { hour12: false })}`)
  if (row.path) lines.push(`页面：${row.path}`)
  lines.push(`错误：${row.message}`)
  const appended = `${form.detail.trim()}\n\n${lines.join('\n')}`.trim()
  if (appended.length > 2000) {
    message.warning('详细描述已接近长度上限，先精简内容再插入')
    return
  }
  form.detail = appended
  recentError.value = null
  message.success('已插入最近错误')
}

function dismissRecentError() {
  recentError.value = null
}

function prepareOnOpen() {
  ensureLoaded?.()
  refreshRecentError()
  if (!draftRestored) {
    draftRestored = true
    restoreDraft()
  }
  applyPrefill()
  if (!captchaSetupStarted) {
    captchaSetupStarted = true
    setupCaptcha()
  }
}

watch(showFeedbackDrawer, (show) => {
  if (show) {
    prepareOnOpen()
    formStarted = false
    return
  }
  // 结果页只属于当次提交：抽屉关掉再打开应当是一张干净的空白表单
  if (mode.value === 'success') {
    mode.value = 'form'
    resetForm()
  }
})

/* 抽屉是盖在页面上的浮层，页面在它背后换掉（系统返回、外部跳转）就必须收起：
   否则会盖着新页面，还带着上一页的填写上下文 */
watch(
  () => route.fullPath,
  () => {
    if (showFeedbackDrawer.value) showFeedbackDrawer.value = false
  },
)

onMounted(() => {
  document.addEventListener('paste', onPaste)
})

onBeforeUnmount(() => {
  // 防抖未触发的最后一次输入也要落盘，否则关掉抽屉的瞬间会丢
  saveDraft()
  document.removeEventListener('paste', onPaste)
  captchaInstance?.destroy?.()
  captchaInstance = null
  releaseImages()
})
</script>

<template>
  <AppDrawer
    :show="showFeedbackDrawer"
    title="建议反馈"
    :width="640"
    :z-index="2400"
    :desktop-style="DESKTOP_STYLE"
    :body-content-style="{ padding: '0' }"
    @update:show="showFeedbackDrawer = $event"
  >
      <div class="fb-body">
      <div v-if="mode === 'success'" class="fb-done">
        <NIcon :component="CheckmarkCircle24Regular" :size="42" class="fb-done-icon" />
        <p class="fb-done-title">反馈已提交</p>
        <p class="fb-done-text">
          反馈编号 <strong>{{ resultId }}</strong>，处理结果会按你留下的联系方式通知，无需重复提交。
        </p>
        <div class="fb-done-actions">
          <button class="app-btn app-btn--outline app-btn--sm" type="button" @click="startAnother">
            再提一条
          </button>
          <button class="app-btn app-btn--fill app-btn--sm" type="button" @click="closeDrawer">
            关闭
          </button>
        </div>
      </div>

      <NForm
        v-else
        ref="formRef"
        :model="form"
        :rules="rules"
        label-placement="top"
        require-mark-placement="right-hanging"
        :disabled="submitting"
        class="fb-form"
        @focusin.once="onFormStart"
      >
        <NFormItem label="类型">
          <NRadioGroup v-model:value="form.kind" name="feedback-kind" class="fb-type">
            <NRadio v-for="option in KIND_OPTIONS" :key="option.value" :value="option.value">
              {{ option.label }}
            </NRadio>
          </NRadioGroup>
        </NFormItem>

        <NFormItem label="标题" path="title">
          <NInput
            v-model:value="form.title"
            maxlength="100"
            show-count
            :placeholder="titlePlaceholder"
          />
        </NFormItem>

        <NFormItem label="联系方式（选填）" path="contact">
          <div class="fb-contact">
            <NInput
              v-model:value="form.contact"
              maxlength="120"
              :placeholder="contactPlaceholder"
            />
            <p v-if="accountLabel" class="fb-contact-hint">
              已登录 {{ accountLabel }}，处理结果会通过站内信通知，可不填联系方式
            </p>
          </div>
        </NFormItem>

        <NFormItem label="相关页面（选填）">
          <div class="fb-page-row">
            <NInput
              v-model:value="form.pagePath"
              maxlength="200"
              placeholder="不确定就点右侧的按钮自动填"
            />
            <button
              class="app-btn app-btn--outline app-btn--sm fb-page-btn"
              type="button"
              @click="fillCurrentPage"
            >
              填入当前页面
            </button>
          </div>
        </NFormItem>

        <NFormItem label="详细描述" path="detail">
          <div class="fb-detail">
            <NInput
              v-model:value="form.detail"
              type="textarea"
              :autosize="{ minRows: 3, maxRows: 8 }"
              minlength="15"
              maxlength="2000"
              show-count
              :placeholder="detailPlaceholder"
            />
            <div class="fb-example">
              <p class="fb-example-line">
                <strong>好例子：</strong>{{ exampleCopy.good }}
              </p>
              <p class="fb-example-line">
                <strong>别这样写：</strong>{{ exampleCopy.bad }}
              </p>
            </div>
          </div>
        </NFormItem>

        <div v-if="recentError" class="fb-error-suggestion" role="status">
          <div class="fb-error-suggestion-main">
            <span class="fb-error-suggestion-title">检测到你最近遇到错误</span>
            <span class="fb-error-suggestion-text">{{ recentErrorSummary }}</span>
          </div>
          <div class="fb-error-suggestion-actions">
            <AppButton variant="outline" size="xs" @click="insertRecentError">
              插入到描述
            </AppButton>
            <AppButton variant="text" size="xs" @click="dismissRecentError">忽略</AppButton>
          </div>
        </div>

        <NFormItem label="图片上传（选填）">
          <div class="fb-images">
            <div class="fb-image-grid">
              <figure v-for="(image, index) in images" :key="image.id" class="fb-image-item">
                <img :src="image.url" :alt="`截图 ${index + 1}`" />
                <button
                  class="fb-image-remove"
                  type="button"
                  :aria-label="`删除第 ${index + 1} 张截图`"
                  @click="removeImage(index)"
                >
                  <NIcon :component="Delete24Regular" :size="12" />
                </button>
              </figure>

              <button
                v-if="images.length < MAX_IMAGES"
                class="fb-image-add"
                :class="{ 'is-dragging': dragActive }"
                type="button"
                @click="pickImages"
                @dragover.prevent="dragActive = true"
                @dragleave.prevent="dragActive = false"
                @drop.prevent="onDrop"
              >
                <NIcon :component="Image24Regular" :size="16" />
                <span>{{ imageBusy ? '处理中…' : '添加截图' }}</span>
              </button>
            </div>

            <input
              ref="imageInput"
              class="fb-image-input"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              multiple
              @change="onImagesPicked"
            />

            <p class="fb-hint">
              最多 3 张。可以点这里选图，也可以直接把截图粘贴进来。
            </p>
            <p v-if="imageError" class="fb-error">{{ imageError }}</p>
          </div>
        </NFormItem>

        <input
          v-model="form.fax"
          class="fb-honeypot"
          type="text"
          tabindex="-1"
          autocomplete="off"
          aria-hidden="true"
        />

        <div class="fb-actions">
          <AppButton variant="outline" :disabled="submitting" @click="clearAll">
            清空
          </AppButton>
          <AppButton
            variant="solid"
            :icon="Send24Regular"
            :disabled="submitting || imageBusy"
            @click="handleSubmit"
          >
            {{ submitting ? '提交中…' : '提交反馈' }}
          </AppButton>
        </div>
      </NForm>
      </div>
  </AppDrawer>

  <TurnstileFallback
    ref="turnstileRef"
    :show="turnstileVisible"
    action="feedback"
    description="极验服务暂时不可用，请完成下方备用验证后继续提交反馈。"
    @update:show="turnstileVisible = $event"
    @success="onTurnstileSuccess"
    @close="closeTurnstile"
  />
</template>

<style scoped>
/* 抽屉内容自己做内边距：NDrawerContent 的 body padding 在部分版本下不生效，
   表单会直接贴到抽屉左右边缘 */
.fb-body {
  padding: 20px;
}
/* 末项不留下 18px 的默认下边距，否则底部操作区与图片区之间会空一大块 */
.fb-form :deep(.n-form-item:last-of-type) {
  margin-bottom: 4px;
}

.fb-type :deep(.n-radio) {
  margin-right: 18px;
}

/* 输入框与「填入当前页面」同高，窄屏下按钮换到下一行也不挤扁输入框 */
.fb-page-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  width: 100%;
}

.fb-page-row :deep(.n-input) {
  flex: 1 1 160px;
  min-width: 0;
}

.fb-page-btn {
  flex-shrink: 0;
  white-space: nowrap;
}

.fb-detail {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
}

/* 正反例用纯文本：卡片会把提示变成第二份表单；重点只靠加粗和层级 */
.fb-example {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin-top: 2px;
}

.fb-example-line {
  margin: 0;
  color: var(--muted-foreground);
  font-size: 0.76rem;
  line-height: 1.7;
  overflow-wrap: anywhere;
}

.fb-example-line strong {
  color: var(--foreground);
  font-weight: 600;
}

.fb-images {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
}

.fb-image-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.fb-image-item {
  position: relative;
  aspect-ratio: 1 / 1;
  margin: 0;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--muted);
  transition: border-color 0.3s ease, background-color 0.4s ease;
}

.fb-image-item img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

/* 缩略图上的删除键压在图片上：底色用固定的深色遮罩，浅深色下图标都看得清 */
.fb-image-remove {
  position: absolute;
  top: 4px;
  right: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 50%;
  corner-shape: round;
  background: var(--mask);
  color: var(--on-solid);
  cursor: pointer;
  transition: opacity 0.2s ease;
}

.fb-image-remove:hover {
  opacity: 0.75;
}

.fb-image-add {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  aspect-ratio: 1 / 1;
  padding: 0 6px;
  border: 1px dashed var(--border-strong);
  border-radius: var(--radius-md);
  background: var(--muted);
  color: var(--subtle-foreground);
  font-family: inherit;
  font-size: 0.72rem;
  cursor: pointer;
  transition: border-color 0.2s ease, background-color 0.4s ease, color 0.2s ease;
}

.fb-image-add:hover,
.fb-image-add.is-dragging {
  border-color: var(--foreground);
  background: var(--accent);
  color: var(--foreground);
}

.fb-image-input {
  display: none;
}

.fb-hint {
  margin: 0;
  color: var(--subtle-foreground);
  font-size: 0.72rem;
  line-height: 1.5;
}

.fb-honeypot {
  position: absolute;
  left: -9999px;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}

.fb-error {
  margin: 0;
  color: var(--destructive);
  font-size: 0.8rem;
  line-height: 1.5;
}

.fb-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  padding-top: 8px;
}

.fb-done {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 48px 8px 24px;
  text-align: center;
}

.fb-done-icon {
  color: var(--success);
  transition: color 0.4s ease;
}

.fb-done-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 600;
  color: var(--foreground);
  transition: color 0.4s ease;
}

.fb-done-text {
  margin: 0;
  max-width: 380px;
  color: var(--muted-foreground);
  font-size: 0.82rem;
  line-height: 1.7;
  transition: color 0.4s ease;
}

.fb-done-text strong {
  color: var(--foreground);
}

.fb-done-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 6px;
}

.fb-contact {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
}

.fb-contact-hint {
  margin: 0;
  font-size: 0.78rem;
  line-height: 1.5;
  color: var(--muted-foreground);
}

.fb-error-suggestion {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px 12px;
  margin: -2px 0 14px;
  padding: 10px 12px;
  border: 1px dashed var(--border);
  border-radius: var(--radius-md);
  background: var(--muted);
}

.fb-error-suggestion-main {
  display: flex;
  flex-direction: column;
  /* 文本列按 260px 起步吃满整行：宽度不够时让两个操作整体换行，而不是把报错信息挤成多行 */
  flex: 1 1 260px;
  gap: 3px;
  min-width: 0;
}

.fb-error-suggestion-title {
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--foreground);
}

.fb-error-suggestion-text {
  font-size: 0.78rem;
  line-height: 1.5;
  color: var(--muted-foreground);
  overflow-wrap: anywhere;
}

.fb-error-suggestion-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
</style>
