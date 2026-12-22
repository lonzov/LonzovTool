<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { NDropdown, NForm, NFormItem, NIcon, NInput, NSwitch, NTooltip, useMessage } from 'naive-ui'
import { avatarDataUri } from '../avatar.js'
import {
  Add24Regular,
  ArrowClockwise24Regular,
  Desktop24Regular,
  DoorArrowRight20Regular,
  Edit24Regular,
  Fingerprint24Regular,
  Key24Regular,
  Settings24Regular,
  PersonCircle24Regular,
  SignOut24Regular,
} from '@vicons/fluent'
import AppButton from '../../components/ui/AppButton.vue'
import AppModal from '../../components/ui/AppModal.vue'
import InputOtp from '../../components/ui/InputOtp.vue'
import VerifyIdentityModal from '../components/VerifyIdentityModal.vue'
import { accountApi } from '../accountApi.js'
import { AccountApiError, accountFetch, useAccountAuth } from '../accountAuth.js'
import { ensureTrust, requireProof, useAccountVerification } from '../useAccountVerification.js'
import { useResendCountdown } from '../../composables/useResendCountdown.js'
import { confirmDialog } from '../../composables/useConfirm.js'
import { copyText } from '../../utils/clipboard.js'
import { describeDevice } from '../../utils/deviceLabel.js'
import { prepareCreationOptions, registrationCredentialJSON } from '../../utils/webauthn.js'

/**
 * 账号中心。
 *
 * 页面只负责编排：身份与会话状态来自 accountAuth，接口集中在 accountApi，
 * 凭据类动作先过一次身份确认换取一次性凭证。管理员与访客共用这一页——
 * 两者在账号层面的能力一致，差异只体现在「是否显示进入控制台」与两步验证能否关闭。
 */

const route = useRoute()
const router = useRouter()
const message = useMessage()
const { account, ensureLoaded, refresh, logout } = useAccountAuth()
const { modalOpen: verifyOpen, modalDesc, refreshTrust, resolveVerified, cancelVerification } =
  useAccountVerification()

const NICKNAME_MAX_CHARS = 8
const NICKNAME_COOLDOWN_DAYS = 7

/* ===== 账号摘要 ===== */

const emailLocal = computed(() => {
  const email = String(account.value?.email || '')
  return email.includes('@') ? email.slice(0, email.lastIndexOf('@')) : email
})

/** 服务端在未设置昵称时用邮箱顶替 name，这里按"是否等于邮箱"判断是否已设置 */
const hasNickname = computed(() => {
  const name = String(account.value?.name || '')
  return !!name && name !== String(account.value?.email || '')
})

const displayNameText = computed(() => (hasNickname.value ? account.value.name : '未设置'))

/** 头像由 uid 派生：Identicon 只取决于 seed，服务端无需存图；不用邮箱，避免从头像反推邮箱 */
const avatarSrc = computed(() => avatarDataUri(account.value?.uid, 96))

/** 等级只展示档位，不在这里解释每一档的获得条件 */
const tierLevel = computed(() => Math.min(2, Math.max(0, Number(account.value?.tier) || 0)))

const tierText = computed(() => (account.value ? `Lv.${tierLevel.value}` : ''))

/** 等级由服务端派生，这里只做剩余时间的展示；真正的等级以服务端返回为准 */
const tierCountdown = computed(() => {
  // 只有 Lv.1 有明确的升级时间；Lv.0 要先验证邮箱，Lv.2 已是最高等级
  if (tierLevel.value !== 1) return ''
  const nextAt = account.value?.tierNextAt || 0
  if (!nextAt) return ''
  const seconds = nextAt - Math.floor(Date.now() / 1000)
  if (seconds <= 0) return '即将升级'
  const hours = Math.ceil(seconds / 3600)
  return hours >= 24 ? `约 ${Math.ceil(hours / 24)} 天后升级` : `约 ${hours} 小时后升级`
})

/** Lv.0 用邮箱验证引导替代倒计时，Lv.2 没有下一级 */
const tierHint = computed(() => {
  if (!account.value) return ''
  return tierLevel.value === 0 ? '完成邮箱验证后激活账号' : tierCountdown.value
})

const loggingOut = ref(false)

async function copyUid() {
  if (!account.value?.uid) return
  const ok = await copyText(String(account.value.uid))
  if (ok) message.success('UID 已复制')
  else message.warning('复制失败，请手动选择复制')
}

async function handleLogout() {
  const confirmed = await confirmDialog({
    title: '退出登录',
    message: '退出后需要重新登录才能使用账号功能。确定退出登录吗？',
  })
  if (!confirmed) return
  loggingOut.value = true
  try {
    await logout()
  } catch {
    /* 本地会话已清，服务端失败不影响退出结果 */
  } finally {
    loggingOut.value = false
    router.replace('/')
  }
}

/* ===== 昵称 ===== */

const nicknameModal = ref(false)
const nicknameInput = ref('')
const nicknameError = ref('')
const savingNickname = ref(false)

function openNicknameModal() {
  nicknameInput.value = hasNickname.value ? account.value.name : ''
  nicknameError.value = ''
  nicknameModal.value = true
}

/** 默认昵称前缀由服务端生成，用户不能自行使用，否则可伪装成系统编号昵称 */
const NICKNAME_RESERVED_WORD = '执令'
const NICKNAME_RESERVED_TEXT = `昵称不能包含「${NICKNAME_RESERVED_WORD}」`

const NICKNAME_ERROR_TEXT = {
  nickname_tier_required: '注册满 72 小时后才能修改昵称',
  nickname_length: `昵称长度需为 1 到 ${NICKNAME_MAX_CHARS} 个字符`,
  nickname_cooldown: `昵称每 ${NICKNAME_COOLDOWN_DAYS} 天只能修改一次`,
  nickname_rejected: '昵称未通过内容审核，已恢复默认昵称',
  nickname_invalid: '昵称包含不支持的字符',
  nickname_reserved: NICKNAME_RESERVED_TEXT,
  moderation_unavailable: '审核服务暂不可用，请稍后再试',
}

async function saveNickname() {
  if (savingNickname.value) return
  const value = nicknameInput.value.trim()
  if (!value) {
    nicknameError.value = '请输入昵称'
    return
  }
  // 与后端 nickname_reserved 同一判据：命中即本地拦截，不提交、不占用冷却
  if (value.includes(NICKNAME_RESERVED_WORD)) {
    nicknameError.value = NICKNAME_RESERVED_TEXT
    return
  }
  if ([...value].length > NICKNAME_MAX_CHARS) {
    nicknameError.value = `昵称最多 ${NICKNAME_MAX_CHARS} 个字符`
    return
  }
  savingNickname.value = true
  nicknameError.value = ''
  try {
    await accountApi.updateNickname(value)
    await refresh()
    nicknameModal.value = false
    message.success('昵称已更新')
  } catch (e) {
    if (gotUnauthorized(e)) return
    if (e instanceof AccountApiError && e.code === 'nickname_rejected') {
      await refresh().catch(() => {})
    }
    nicknameError.value = (e instanceof AccountApiError && NICKNAME_ERROR_TEXT[e.code]) || e?.message || '保存失败，请稍后重试'
  } finally {
    savingNickname.value = false
  }
}

const nicknameActions = computed(() => [
  { text: '取消', variant: 'outline', onClick: () => (nicknameModal.value = false) },
  {
    text: savingNickname.value ? '保存中…' : '保存',
    variant: 'fill',
    disabled: savingNickname.value,
    onClick: saveNickname,
  },
])

/* ===== 邮箱两步验证 ===== */

const enableModal = ref(false)
const enableCode = ref('')
const enableError = ref('')
const enabling = ref(false)
const sendingEnable = ref(false)
const enableSent = ref(false)
const { remaining: enableRemaining, start: startEnableCountdown, reset: resetEnableCountdown } =
  useResendCountdown()

const emailTwoFactorEnabled = computed(() => !!account.value?.email2faEnabled)
const canManageTwoFactor = computed(() => account.value?.canEnterConsole !== true)

async function onTwoFactorSwitch(next) {
  if (next) {
    openEnableModal()
    return
  }
  await disableTwoFactor()
}

function openEnableModal() {
  // 关闭弹窗不取消已发出的 challenge：重开时保留已发送状态与倒计时，只清掉错误提示
  enableError.value = ''
  enableModal.value = true
}

/** 验证成功或关闭开关后才清空，下一次开启重新从「发送验证码」开始 */
function resetEnableState() {
  enableCode.value = ''
  enableError.value = ''
  sendingEnable.value = false
  enableSent.value = false
  resetEnableCountdown()
}

async function sendEnableCode() {
  if (sendingEnable.value || enableRemaining.value > 0) return
  sendingEnable.value = true
  try {
    await accountApi.sendEnableCode()
    enableSent.value = true
    startEnableCountdown()
  } catch (e) {
    if (gotUnauthorized(e)) return
    if (e?.code === 'resend_too_soon' || e?.code === 'rate_limited') {
      if (e.retryAfterSeconds > 0) startEnableCountdown(e.retryAfterSeconds)
    }
    enableError.value = e?.message || '验证码发送失败，请稍后重试'
  } finally {
    sendingEnable.value = false
  }
}

async function confirmEnable() {
  if (enabling.value || !/^\d{6}$/.test(enableCode.value)) return
  enabling.value = true
  enableError.value = ''
  try {
    await accountApi.confirmEnable(enableCode.value)
    enableModal.value = false
    resetEnableState()
    message.success('邮箱验证码已开启')
    await refresh()
  } catch (e) {
    if (gotUnauthorized(e)) return
    enableError.value = e?.message || '开启失败，请稍后重试'
  } finally {
    enabling.value = false
  }
}

async function disableTwoFactor() {
  const hasOtherFactor = totpEnabled.value || passkeyCount.value > 0
  const confirmed = await confirmDialog({
    title: '关闭邮箱验证码',
    message: hasOtherFactor
      ? '关闭后登录不再校验邮箱验证码，仍可由动态口令或通行密钥完成两步验证。确定关闭吗？'
      : '关闭后登录只需密码，账号安全性会降低。确定关闭吗？',
  })
  if (!confirmed) return
  try {
    const token = await requireProof('关闭邮箱验证码前需要确认是你本人')
    if (token == null) return
    await accountApi.disableTwoFactor(token)
    resetEnableState()
    message.success('邮箱验证码已关闭')
    await refreshAfterSecondFactorChange()
  } catch (e) {
    if (gotUnauthorized(e)) return
    message.error(e?.message || '关闭失败，请稍后重试')
  }
}

async function refreshAfterSecondFactorChange() {
  const current = await refresh()
  // 关闭或删除第二因素会推高 auth_version 并作废全部会话（含当前会话）；
  // 不主动跳登录会停在半登录的账号页，后续操作才逐个 401。
  if (!current) {
    router.replace({ path: '/login', query: { redirect: route.fullPath } })
  }
  return current
}

const enableActions = computed(() => [
  { text: '取消', variant: 'outline', onClick: () => (enableModal.value = false) },
  {
    text: enabling.value ? '确认中…' : '确认开启',
    variant: 'fill',
    disabled: enabling.value || !/^\d{6}$/.test(enableCode.value),
    onClick: confirmEnable,
  },
])

/* ===== 动态口令（TOTP） ===== */

const totpEnabled = computed(() => account.value?.totpEnabled === true)
const totpModal = ref(false)
const totpStep = ref('scan')
const totpSecret = ref('')
const totpQr = ref('')
const totpCode = ref('')
const totpCodes = ref([])
const totpBusy = ref(false)
const totpError = ref('')

async function toQrDataUrl(uri) {
  try {
    const QRCode = (await import('qrcode')).default
    return await QRCode.toDataURL(uri, { margin: 1, width: 220 })
  } catch {
    return ''
  }
}

async function startTotpSetup() {
  const token = await requireProof('设置动态口令前需要确认是你本人')
  if (token == null) return
  totpBusy.value = true
  totpError.value = ''
  try {
    const payload = await accountApi.totpSetup(token)
    totpSecret.value = payload.secret
    totpQr.value = await toQrDataUrl(payload.uri)
    totpCode.value = ''
    totpCodes.value = []
    totpStep.value = 'scan'
    totpModal.value = true
  } catch (e) {
    if (gotUnauthorized(e)) return
    message.error(e?.message || '读取动态口令密钥失败，请稍后重试')
  } finally {
    totpBusy.value = false
  }
}

async function confirmTotp() {
  if (totpBusy.value || !/^\d{6}$/.test(totpCode.value)) return
  totpBusy.value = true
  totpError.value = ''
  try {
    const payload = await accountApi.totpConfirm(totpCode.value)
    totpCodes.value = Array.isArray(payload?.recovery_codes) ? payload.recovery_codes : []
    totpStep.value = 'codes'
    await refresh()
  } catch (e) {
    if (gotUnauthorized(e)) return
    totpError.value = e?.message || '动态码校验失败，请重试'
  } finally {
    totpBusy.value = false
  }
}

async function disableTotp() {
  const confirmed = await confirmDialog({
    title: '关闭动态口令',
    message: '关闭后登录与敏感操作将不再要求动态码。确定关闭吗？',
  })
  if (!confirmed) return
  try {
    const token = await requireProof('关闭动态口令前需要确认是你本人')
    if (token == null) return
    await accountApi.totpDisable(token)
    message.success('动态口令已关闭')
    await refreshAfterSecondFactorChange()
  } catch (e) {
    if (gotUnauthorized(e)) return
    message.error(e?.message || '关闭失败，请稍后重试')
  }
}

function closeTotpModal() {
  if (totpBusy.value) return
  totpModal.value = false
}

/**
 * 动态口令的入口收在一个「管理」菜单里：未开启只有开启项，
 * 已开启时重新绑定与关闭并列，避免页面上同时摆两个按钮。
 * 菜单只在点击时展开，不跟随鼠标悬浮。
 */
const totpMenuOpen = ref(false)

const totpMenuOptions = computed(() => [
  { label: totpEnabled.value ? '重新绑定' : '开启', key: 'setup' },
  ...(totpEnabled.value ? [{ label: '关闭', key: 'disable' }] : []),
])

function toggleTotpMenu() {
  totpMenuOpen.value = !totpMenuOpen.value
}

function onTotpMenuSelect(key) {
  totpMenuOpen.value = false
  if (key === 'setup') startTotpSetup()
  else if (key === 'disable') disableTotp()
}

// 未完成确认就关窗：服务端此时已把旧密钥置为待确认，状态需要重新对齐
watch(totpModal, (open) => {
  if (!open && totpStep.value === 'scan') refresh().catch(() => {})
})

async function copyTotpSecret() {
  const ok = await copyText(totpSecret.value)
  if (ok) message.success('密钥已复制')
  else message.warning('复制失败，请手动选择复制')
}

async function copyRecoveryCodes() {
  const ok = await copyText(totpCodes.value.join('\n'))
  if (ok) message.success('恢复码已复制')
  else message.warning('复制失败，请手动选择复制')
}

function downloadRecoveryCodes(codes) {
  const text = `小舟工具箱恢复码\n生成时间：${new Date().toLocaleString('zh-CN')}\n\n${codes.join('\n')}\n`
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = '小舟工具箱-恢复码.txt'
  link.click()
  URL.revokeObjectURL(url)
}

const totpActions = computed(() => {
  if (totpStep.value === 'codes') {
    return [{ text: '我已保存', variant: 'fill', onClick: closeTotpModal }]
  }
  return [
    { text: '取消', variant: 'outline', onClick: closeTotpModal },
    {
      text: totpBusy.value ? '校验中…' : '确认开启',
      variant: 'fill',
      disabled: totpBusy.value || !/^\d{6}$/.test(totpCode.value),
      onClick: confirmTotp,
    },
  ]
})

/* ===== 通行密钥 ===== */

const passkeys = ref([])
const passkeysLoading = ref(false)
const passkeyBusy = ref(false)
const passkeyModal = ref(false)
const passkeyCount = computed(() => Number(account.value?.passkeyCount) || 0)
const twoFactorEnabled = computed(() => (
  emailTwoFactorEnabled.value || totpEnabled.value || passkeyCount.value > 0
))
const passkeySupported = computed(
  () => typeof window !== 'undefined' && !!window.PublicKeyCredential && !!navigator.credentials,
)

function openPasskeyModal() {
  passkeyModal.value = true
  loadPasskeys()
}

async function loadPasskeys() {
  passkeysLoading.value = true
  try {
    const payload = await accountApi.passkeys()
    passkeys.value = Array.isArray(payload?.items) ? payload.items : []
  } catch (e) {
    if (gotUnauthorized(e)) return
    message.error(e?.message || '读取通行密钥失败，请稍后重试')
  } finally {
    passkeysLoading.value = false
  }
}

async function addPasskey() {
  if (!passkeySupported.value) {
    message.error('当前浏览器不支持通行密钥')
    return
  }
  passkeyBusy.value = true
  try {
    const token = await requireProof('添加通行密钥前需要确认是你本人')
    if (token == null) return
    const options = await accountApi.passkeyOptions(token)
    const credential = await navigator.credentials.create({
      publicKey: prepareCreationOptions(options.public_key),
    })
    if (!credential) throw new Error('empty credential')
    const device = describeDevice(navigator.userAgent)
    const payload = await accountApi.addPasskey(
      options.token,
      registrationCredentialJSON(credential),
      device?.label || '通行密钥',
    )
    passkeys.value = Array.isArray(payload?.items) ? payload.items : passkeys.value
    message.success('通行密钥已添加')
    await refresh()
  } catch (e) {
    if (gotUnauthorized(e)) return
    if (e?.name === 'NotAllowedError') message.warning('已取消添加通行密钥')
    else if (e?.name === 'NotSupportedError') message.error('当前设备不支持通行密钥')
    else message.error(e?.message || '添加通行密钥失败，请稍后重试')
  } finally {
    passkeyBusy.value = false
  }
}

async function removePasskey(item) {
  const confirmed = await confirmDialog({
    title: '删除通行密钥',
    message: `删除后该设备不能再用于登录验证。确定删除「${item.name || '未命名设备'}」吗？`,
  })
  if (!confirmed) return
  passkeyBusy.value = true
  try {
    const token = await requireProof('删除通行密钥前需要确认是你本人')
    if (token == null) return
    const payload = await accountApi.removePasskey(item.id, token)
    passkeys.value = Array.isArray(payload?.items) ? payload.items : passkeys.value
    message.success('通行密钥已删除')
    await refreshAfterSecondFactorChange()
  } catch (e) {
    if (gotUnauthorized(e)) return
    message.error(e?.message || '删除失败，请稍后重试')
  } finally {
    passkeyBusy.value = false
  }
}

/* ===== 登录设备 ===== */

const sessions = ref([])
const sessionsLoading = ref(false)
const sessionBusy = ref(false)
const sessionError = ref('')

async function loadSessions() {
  sessionsLoading.value = true
  sessionError.value = ''
  try {
    const payload = await accountApi.sessions()
    sessions.value = Array.isArray(payload?.items) ? payload.items : []
  } catch (e) {
    if (gotUnauthorized(e)) return
    sessionError.value = e?.message || '读取登录设备失败，请稍后重试'
  } finally {
    sessionsLoading.value = false
  }
}

function formatTime(timestamp) {
  const value = Number(timestamp) || 0
  if (!value) return '—'
  const date = new Date(value * 1000)
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function sessionDevice(item) {
  return describeDevice(item?.user_agent || '')?.label || '未知设备'
}

function sessionIp(item) {
  return item?.last_ip || item?.created_ip || '未知地址'
}

function sessionRegion(item) {
  return item?.last_region || item?.created_region || ''
}

async function revokeSession(item) {
  const confirmed = await confirmDialog({
    title: '下线设备',
    message: `下线后该设备需要重新登录。\n${sessionDevice(item)}`,
  })
  if (!confirmed) return
  sessionBusy.value = true
  try {
    const token = await ensureTrust('下线设备前需要确认是你本人')
    if (token == null) return
    await accountApi.revokeSession(item.id, token)
    message.success('已下线该设备')
    await loadSessions()
  } catch (e) {
    if (gotUnauthorized(e)) return
    message.error(e?.message || '下线失败，请稍后重试')
  } finally {
    sessionBusy.value = false
  }
}

async function revokeOthers() {
  const confirmed = await confirmDialog({
    title: '下线其他所有设备',
    message: '除当前设备外，其余设备都需要重新登录。确定继续吗？',
  })
  if (!confirmed) return
  sessionBusy.value = true
  try {
    const token = await ensureTrust('下线其他设备前需要确认是你本人')
    if (token == null) return
    const result = await accountApi.revokeOtherSessions(token)
    message.success(`已下线 ${Number(result?.revoked) || 0} 台设备`)
    await loadSessions()
  } catch (e) {
    if (gotUnauthorized(e)) return
    message.error(e?.message || '操作失败，请稍后重试')
  } finally {
    sessionBusy.value = false
  }
}

/* ===== 密码与注销 ===== */

const passwordModal = ref(false)
const newPassword = ref('')
const confirmPassword = ref('')
const passwordError = ref('')
const changingPassword = ref(false)

const passwordHint = computed(() => {
  if (!newPassword.value) return ''
  return newPassword.value.length < 8 ? '密码至少 8 位' : ''
})

function openPasswordModal() {
  newPassword.value = ''
  confirmPassword.value = ''
  passwordError.value = ''
  passwordModal.value = true
}

async function submitPasswordChange() {
  if (changingPassword.value) return
  if (newPassword.value.length < 8) {
    passwordError.value = '密码至少 8 位'
    return
  }
  if (newPassword.value !== confirmPassword.value) {
    passwordError.value = '两次输入的密码不一致'
    return
  }
  changingPassword.value = true
  passwordError.value = ''
  try {
    const token = await requireProof('修改密码前需要确认是你本人')
    if (token == null) return
    await accountApi.changePassword(newPassword.value, token)
    passwordModal.value = false
    message.success('密码已修改，其他设备需要重新登录')
    await refresh()
  } catch (e) {
    if (gotUnauthorized(e)) return
    passwordError.value = e?.message || '修改失败，请稍后重试'
  } finally {
    changingPassword.value = false
  }
}

const passwordActions = computed(() => [
  { text: '取消', variant: 'outline', onClick: () => (passwordModal.value = false) },
  {
    text: changingPassword.value ? '提交中…' : '确认修改',
    variant: 'fill',
    disabled: changingPassword.value,
    onClick: submitPasswordChange,
  },
])

const deleteModal = ref(false)
const deleteReason = ref('')
const deleteConfirmText = ref('')
const deleteError = ref('')
const deleting = ref(false)

const DELETE_KEYWORD = '注销'

async function submitDelete() {
  if (deleting.value) return
  if (deleteConfirmText.value.trim() !== DELETE_KEYWORD) {
    deleteError.value = `请输入「${DELETE_KEYWORD}」以确认`
    return
  }
  deleting.value = true
  deleteError.value = ''
  try {
    const token = await requireProof('注销账号前需要确认是你本人')
    if (token == null) return
    await accountApi.deleteAccount(deleteReason.value.trim(), token)
    deleteModal.value = false
    message.success('账号已注销')
    await logout().catch(() => {})
    router.replace('/')
  } catch (e) {
    if (gotUnauthorized(e)) return
    deleteError.value = e?.message || '注销失败，请稍后重试'
  } finally {
    deleting.value = false
  }
}

const deleteActions = computed(() => [
  { text: '取消', variant: 'outline', onClick: () => (deleteModal.value = false) },
  {
    text: deleting.value ? '注销中…' : '永久注销',
    variant: 'danger',
    disabled: deleting.value,
    onClick: submitDelete,
  },
])

/* ===== 公共 ===== */

function gotUnauthorized(e) {
  if (e instanceof AccountApiError && e.code === 'unauthorized') {
    router.replace({ path: '/login', query: { redirect: '/account' } })
    return true
  }
  return false
}

onMounted(async () => {
  await ensureLoaded()
  if (!account.value) {
    router.replace({ path: '/login', query: { redirect: '/account' } })
    return
  }
  refreshTrust()
  loadSessions()
})
</script>

<template>
  <div class="account-page">
    <section class="profile-card">
      <img class="profile-avatar" :src="avatarSrc" alt="" width="48" height="48" />
      <div class="profile-main">
        <div class="profile-title-row">
          <h2 class="profile-name">{{ hasNickname ? account?.name : emailLocal }}</h2>
          <span class="profile-badge">{{ tierText }}</span>
          <span v-if="twoFactorEnabled" class="profile-badge profile-badge--ok">两步验证已开启</span>
        </div>
        <p class="profile-meta">
          <span>{{ account?.email }}</span>
          <span class="profile-dot" aria-hidden="true">·</span>
          <button type="button" class="profile-uid" title="复制 UID" @click="copyUid">
            UID {{ account?.uid }}
          </button>
        </p>
      </div>
      <div class="profile-actions">
        <AppButton
          variant="text"
          size="sm"
          :icon="SignOut24Regular"
          :disabled="loggingOut"
          @click="handleLogout"
        >
          {{ loggingOut ? '退出中…' : '退出登录' }}
        </AppButton>
      </div>
    </section>

    <div class="account-grid">
      <section class="account-card">
        <header class="card-head">
          <div class="card-title-row">
            <NIcon :component="PersonCircle24Regular" :size="16" class="card-icon" />
            <h2 class="card-title">账号资料</h2>
          </div>
          <p class="card-desc">显示名与账号标识</p>
        </header>

        <div class="info-row">
          <span class="info-label">显示名</span>
          <div class="info-main">
            <span class="info-value">{{ displayNameText }}</span>
          </div>
          <AppButton
            variant="outline"
            size="sm"
            icon-only
            :icon="Edit24Regular"
            label="修改昵称"
            @click="openNicknameModal"
          />
        </div>

        <div class="info-row">
          <span class="info-label">邮箱</span>
          <div class="info-main">
            <span class="info-value">{{ account?.email }}</span>
          </div>
        </div>

        <div class="info-row">
          <span class="info-label">等级</span>
          <div class="info-main">
            <span class="info-value">{{ tierText }}</span>
            <span v-if="tierHint" class="info-hint">{{ tierHint }}</span>
          </div>
          <AppButton variant="text" size="sm" to="/docs/account">说明</AppButton>
        </div>

        <div v-if="account?.canEnterConsole" class="info-row">
          <span class="info-label">控制台</span>
          <div class="info-main">
            <span class="info-value">已授权</span>
          </div>
          <AppButton
            variant="outline"
            size="sm"
            icon-only
            :icon="DoorArrowRight20Regular"
            label="进入控制台"
            to="/console"
          />
        </div>
      </section>

      <section class="account-card">
        <header class="card-head">
          <div class="card-title-row">
            <NIcon :component="Key24Regular" :size="16" class="card-icon" />
            <h2 class="card-title">安全</h2>
          </div>
          <p class="card-desc">密码与两步验证</p>
        </header>

        <div class="info-row">
          <span class="info-label">登录密码</span>
          <div class="info-main">
            <span class="info-value">已设置</span>
          </div>
          <AppButton
            variant="outline"
            size="sm"
            icon-only
            :icon="Edit24Regular"
            label="修改密码"
            @click="openPasswordModal"
          />
        </div>

        <div class="info-row">
          <span class="info-label">邮箱验证码</span>
          <div class="info-main">
            <span class="info-value">{{ emailTwoFactorEnabled ? '已开启' : '未开启' }}</span>
          </div>
          <NSwitch
            v-if="canManageTwoFactor"
            :value="emailTwoFactorEnabled"
            @update:value="onTwoFactorSwitch"
          />
        </div>

        <div class="info-row">
          <span class="info-label">动态口令</span>
          <div class="info-main">
            <span class="info-value">{{ totpEnabled ? '已开启' : '未开启' }}</span>
          </div>
          <NDropdown
            :show="totpMenuOpen"
            :options="totpMenuOptions"
            trigger="manual"
            placement="bottom-end"
            @select="onTotpMenuSelect"
            @clickoutside="totpMenuOpen = false"
          >
            <span
              class="totp-menu-trigger"
              @click="toggleTotpMenu"
            >
              <AppButton
                variant="outline"
                size="sm"
                icon-only
                :icon="Settings24Regular"
                label="管理动态口令"
                :disabled="totpBusy"
              />
            </span>
          </NDropdown>
        </div>

        <div class="info-row">
          <span class="info-label">通行密钥</span>
          <div class="info-main">
            <span class="info-value">{{ passkeyCount ? `已添加 ${passkeyCount} 枚` : '未添加' }}</span>
          </div>
          <AppButton
            variant="outline"
            size="sm"
            icon-only
            :icon="Settings24Regular"
            label="管理通行密钥"
            :disabled="passkeyBusy"
            @click="openPasskeyModal"
          />
        </div>
      </section>
    </div>

    <section class="account-card account-card--wide">
      <header class="card-head card-head--row">
        <div class="card-head-main">
          <div class="card-title-row">
            <NIcon :component="Desktop24Regular" :size="16" class="card-icon" />
            <h2 class="card-title">登录设备</h2>
          </div>
          <p class="card-desc">当前账号的登录会话</p>
        </div>
        <div class="card-head-extra">
          <AppButton
            variant="outline"
            size="sm"
            icon-only
            :icon="ArrowClockwise24Regular"
            label="刷新"
            :disabled="sessionsLoading"
            @click="loadSessions"
          />
          <AppButton
            variant="outline"
            size="sm"
            :disabled="sessionBusy || sessions.length < 2"
            @click="revokeOthers"
          >
            下线其他设备
          </AppButton>
        </div>
      </header>

      <p v-if="sessionError" class="inline-hint inline-hint--error" role="alert">{{ sessionError }}</p>
      <p v-else-if="sessionsLoading && !sessions.length" class="inline-hint">正在读取登录设备…</p>
      <p v-else-if="!sessions.length" class="inline-hint">没有其他登录设备</p>

      <ul v-else class="device-list">
        <li v-for="item in sessions" :key="item.id" class="device-row">
          <span class="device-icon">
            <NIcon :component="Desktop24Regular" :size="18" />
          </span>
          <span class="device-main">
            <span class="device-line">
              <span class="device-name">{{ sessionDevice(item) }}</span>
              <span v-if="item.current" class="device-tag">当前设备</span>
            </span>
            <span class="device-meta">
              <span>{{ sessionIp(item) }}</span>
              <template v-if="sessionRegion(item)">
                <span class="meta-dot" aria-hidden="true">·</span>
                <span>{{ sessionRegion(item) }}</span>
              </template>
              <span class="meta-dot" aria-hidden="true">·</span>
              <span>最近活动 {{ formatTime(item.last_used_at || item.created_at) }}</span>
            </span>
          </span>
          <AppButton
            variant="text"
            size="sm"
            :disabled="item.current || sessionBusy"
            :title="item.current ? '当前设备请用右上角「退出登录」结束' : '撤销该设备的登录状态'"
            @click="revokeSession(item)"
          >
            下线
          </AppButton>
        </li>
      </ul>
    </section>

    <section class="account-card account-card--wide account-card--danger">
      <div class="danger-main">
        <div class="card-title-row">
          <h2 class="card-title">注销账号</h2>
        </div>
        <p class="danger-desc">
          注销后邮箱立即匿名化、登录凭据失效，且无法恢复；已提交的插件与历史记录为保持归属会保留。
        </p>
      </div>
      <AppButton variant="outline" size="sm" @click="deleteModal = true">注销账号</AppButton>
    </section>

    <AppModal
      v-model:show="nicknameModal"
      title="修改昵称"
      :max-width="420"
      :auto-focus="false"
      :actions="nicknameActions"
    >
      <NForm label-placement="top" @submit.prevent="saveNickname">
        <NFormItem label="昵称" :feedback="nicknameError || undefined" :validation-status="nicknameError ? 'error' : undefined">
          <NInput
            v-model:value="nicknameInput"
            :maxlength="NICKNAME_MAX_CHARS"
            show-count
            placeholder="请输入昵称"
            :disabled="savingNickname"
            @keydown.enter.prevent="saveNickname"
          />
        </NFormItem>
      </NForm>
    </AppModal>

    <AppModal
      v-model:show="passwordModal"
      title="修改密码"
      description="修改后其他设备的登录状态会失效"
      :max-width="420"
      :auto-focus="false"
      :actions="passwordActions"
    >
      <NForm label-placement="top" @submit.prevent="submitPasswordChange">
        <NFormItem
          label="新密码"
          :validation-status="passwordHint ? 'error' : undefined"
          :feedback="passwordHint || undefined"
        >
          <NInput
            v-model:value="newPassword"
            type="password"
            show-password-on="click"
            autocomplete="new-password"
            placeholder="至少 8 位"
            :disabled="changingPassword"
          />
        </NFormItem>
        <NFormItem label="确认新密码">
          <NInput
            v-model:value="confirmPassword"
            type="password"
            show-password-on="click"
            autocomplete="new-password"
            placeholder="再输入一次"
            :disabled="changingPassword"
            @keydown.enter.prevent="submitPasswordChange"
          />
        </NFormItem>
        <p v-if="passwordError" class="inline-hint inline-hint--error">{{ passwordError }}</p>
      </NForm>
    </AppModal>

    <AppModal
      v-model:show="enableModal"
      title="开启邮箱验证码"
      description="开启后登录可用邮箱验证码完成两步验证"
      :max-width="420"
      :auto-focus="false"
      :actions="enableActions"
    >
      <div class="modal-fields">
        <div class="field-row">
          <span class="field-label">邮箱验证码</span>
          <AppButton
            variant="outline"
            size="xs"
            shape="rect"
            :loading="sendingEnable"
            :disabled="sendingEnable || enableRemaining > 0"
            @click="sendEnableCode"
          >
            {{
              sendingEnable
                ? '发送中…'
                : enableRemaining > 0
                  ? `${enableRemaining}s 后可重发`
                  : enableSent
                    ? '重新发送'
                    : '发送验证码'
            }}
          </AppButton>
        </div>
        <InputOtp v-model:value="enableCode" :autofocus="false" :disabled="enabling" />
        <p class="inline-hint">验证码会发送到 {{ account?.email }}。</p>
        <p v-if="enableError" class="inline-hint inline-hint--error">{{ enableError }}</p>
      </div>
    </AppModal>

    <AppModal
      v-model:show="totpModal"
      :title="totpStep === 'codes' ? '保存恢复码' : totpEnabled ? '重新绑定动态口令' : '开启动态口令'"
      :description="
        totpStep === 'codes' ? '这些恢复码只显示这一次' : ''
      "
      :max-width="460"
      :auto-focus="false"
      :actions="totpActions"
    >
      <div v-if="totpStep === 'scan'" class="totp-body">
        <div class="totp-qr">
          <img v-if="totpQr" :src="totpQr" alt="动态口令二维码" width="180" height="180" />
          <code class="totp-secret">{{ totpSecret }}</code>
          <AppButton variant="text" size="sm" @click="copyTotpSecret">复制密钥</AppButton>
        </div>
        <NForm label-placement="top" @submit.prevent="confirmTotp">
          <NFormItem
            label="验证器显示的 6 位动态码"
            :validation-status="totpError ? 'error' : undefined"
            :feedback="totpError || undefined"
          >
            <InputOtp
              v-model:value="totpCode"
              :status="totpError ? 'error' : undefined"
              :autofocus="false"
              :disabled="totpBusy"
            />
          </NFormItem>
        </NForm>
      </div>

      <div v-else class="totp-body">
        <ul class="recovery-list">
          <li v-for="code in totpCodes" :key="code">{{ code }}</li>
        </ul>
        <div class="recovery-actions">
          <AppButton
            variant="outline"
            size="sm"
            @click="copyRecoveryCodes"
          >
            复制
          </AppButton>
          <AppButton variant="outline" size="sm" @click="downloadRecoveryCodes(totpCodes)">
            下载
          </AppButton>
        </div>
        <p class="inline-hint">每枚恢复码只能使用一次。</p>
      </div>
    </AppModal>

    <AppModal
      v-model:show="passkeyModal"
      title="通行密钥"
      :max-width="520"
      :auto-focus="false"
      :actions="[{ text: '关闭', variant: 'outline', onClick: () => (passkeyModal = false) }]"
    >
      <div class="passkey-manage">
        <div class="passkey-manage-head">
          <p class="passkey-count">
            {{ passkeysLoading ? '正在读取通行密钥…' : `已添加 ${passkeys.length} 枚` }}
          </p>
          <NTooltip :disabled="passkeySupported" placement="top">
            <template #trigger>
              <span class="passkey-add">
                <AppButton
                  variant="solid"
                  size="sm"
                  :icon="Add24Regular"
                  :disabled="!passkeySupported || passkeyBusy"
                  @click="addPasskey"
                >
                  添加
                </AppButton>
              </span>
            </template>
            当前浏览器不支持通行密钥
          </NTooltip>
        </div>

        <ul v-if="passkeys.length" class="passkey-list">
          <li v-for="item in passkeys" :key="item.id" class="passkey-item">
            <span class="passkey-icon">
              <NIcon :component="Fingerprint24Regular" :size="18" />
            </span>
            <span class="passkey-main">
              <span class="passkey-name">{{ item.name || '通行密钥' }}</span>
              <span class="passkey-meta">
                <span>添加于 {{ formatTime(item.created_at) }}</span>
                <span v-if="item.last_used_at">· 最近使用 {{ formatTime(item.last_used_at) }}</span>
              </span>
            </span>
            <AppButton variant="outline" size="sm" :disabled="passkeyBusy" @click="removePasskey(item)">
              移除
            </AppButton>
          </li>
        </ul>
        <p v-else-if="!passkeysLoading" class="inline-hint">还没有添加通行密钥</p>
      </div>
    </AppModal>

    <AppModal
      v-model:show="deleteModal"
      title="注销账号"
      description="此操作不可撤销，请确认后再继续"
      :max-width="420"
      :auto-focus="false"
      :actions="deleteActions"
    >
      <NForm label-placement="top" @submit.prevent="submitDelete">
        <NFormItem label="注销原因（选填）">
          <NInput
            v-model:value="deleteReason"
            type="textarea"
            :autosize="{ minRows: 2, maxRows: 4 }"
            maxlength="200"
            placeholder="方便我们改进，可以留空"
            :disabled="deleting"
          />
        </NFormItem>
        <NFormItem label="输入「注销」以确认">
          <NInput v-model:value="deleteConfirmText" placeholder="注销" :disabled="deleting" />
        </NFormItem>
        <p v-if="deleteError" class="inline-hint inline-hint--error">{{ deleteError }}</p>
      </NForm>
    </AppModal>

    <VerifyIdentityModal
      v-model:show="verifyOpen"
      :client="accountFetch"
      base-path="/api/v1/account/verify"
      :description="modalDesc"
      @verified="resolveVerified"
      @update:show="!$event && cancelVerification()"
    />
  </div>
</template>

<style scoped>
.account-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* ===== 账号摘要 ===== */
.profile-card {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 14px;
  padding: 16px 18px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--radius-xl);
  transition: background-color 0.4s ease, border-color 0.4s ease;
}

.profile-actions {
  display: flex;
  align-items: center;
  justify-self: end;
  gap: 8px;
}

.profile-avatar {
  flex-shrink: 0;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  corner-shape: round;
  background: var(--muted);
  object-fit: cover;
}

.profile-uid {
  padding: 0;
  border: none;
  background: transparent;
  font: inherit;
  color: var(--muted-foreground);
  cursor: pointer;
  transition: color 0.2s ease;
}

.profile-uid:hover {
  color: var(--foreground);
}

.profile-uid:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
  border-radius: var(--radius-sm);
}

.profile-main {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1;
  min-width: 0;
}

.profile-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.profile-name {
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 22px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--foreground);
}

.profile-badge {
  padding: 1px 8px;
  white-space: nowrap;
  border-radius: var(--radius-full);
  corner-shape: round;
  background: var(--muted);
  color: var(--muted-foreground);
  font-size: 0.75rem;
  line-height: 1.6;
}

.profile-badge--ok {
  background: color-mix(in srgb, var(--success) 14%, transparent);
  color: var(--success);
}

.profile-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0;
  font-size: 0.875rem;
  color: var(--muted-foreground);
}

.profile-dot {
  color: var(--subtle-foreground);
}

/* ===== 卡片栅格 ===== */
.account-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
  gap: 16px;
}

.account-card {
  padding: 16px 18px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--radius-xl);
  transition: background-color 0.4s ease, border-color 0.4s ease;
}

.account-card--wide {
  width: 100%;
}

.card-head {
  padding-bottom: 10px;
  border-bottom: 1px solid var(--border);
}

.card-head--row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.card-head-main {
  min-width: 0;
}

.card-head-extra {
  display: flex;
  align-items: center;
  gap: 8px;
}

.card-title-row {
  display: flex;
  align-items: center;
  gap: 7px;
}

.card-icon {
  flex-shrink: 0;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}

.card-title {
  margin: 0;
  font-size: 0.95rem;
  font-weight: 600;
  color: var(--foreground);
  transition: color 0.4s ease;
}

.card-desc {
  margin: 2px 0 0;
  font-size: 0.8125rem;
  line-height: 1.5;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}

/* ===== 信息行 ===== */
.info-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 0;
}

.info-row + .info-row {
  border-top: 1px solid var(--border);
}

.info-label {
  flex-shrink: 0;
  width: 5em;
  font-size: 0.875rem;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}

.info-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-width: 0;
}

.info-value {
  font-size: 0.875rem;
  line-height: 1.5;
  color: var(--foreground);
  overflow-wrap: anywhere;
  transition: color 0.4s ease;
}

.info-hint {
  margin: 0;
  font-size: 0.75rem;
  line-height: 1.5;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}

.totp-menu-trigger {
  display: inline-flex;
}

.passkey-manage {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.passkey-manage-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.passkey-count {
  margin: 0;
  font-size: 0.875rem;
  color: var(--muted-foreground);
}

.passkey-add {
  display: inline-flex;
}

.passkey-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

/* 每枚通行密钥单独成卡：弹出层底色 + 描边，与平铺的设备列表区分 */
.passkey-item {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  background: var(--popover);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
}

.passkey-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: var(--radius-md);
  background: var(--muted);
  color: var(--muted-foreground);
}

.passkey-main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.passkey-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.875rem;
  font-weight: 500;
  color: var(--foreground);
}

.passkey-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 6px;
  font-size: 0.75rem;
  color: var(--muted-foreground);
}

/* ===== 登录设备 ===== */
.device-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.device-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  padding: 12px 0;
  border-top: 1px solid var(--border);
}

.device-row:first-child {
  border-top: none;
}

.device-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: var(--radius-md);
  background: var(--muted);
  color: var(--muted-foreground);
}

.device-main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.device-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 8px;
}

.device-name {
  font-size: 0.875rem;
  font-weight: 500;
  color: var(--foreground);
}

.device-tag {
  padding: 0 7px;
  border-radius: var(--radius-full);
  corner-shape: round;
  background: color-mix(in srgb, var(--success) 14%, transparent);
  color: var(--success);
  font-size: 0.75rem;
}

.device-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 6px;
  font-size: 0.75rem;
  color: var(--muted-foreground);
}

.meta-dot {
  color: var(--subtle-foreground);
}

/* ===== 危险区域 ===== */
.account-card--danger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  border-color: color-mix(in srgb, var(--destructive) 35%, transparent);
  background: color-mix(in srgb, var(--destructive) 5%, var(--card));
}

.account-card--danger .card-title {
  color: var(--destructive);
}

.danger-main {
  flex: 1;
  min-width: 240px;
}

.danger-desc {
  margin: 4px 0 0;
  font-size: 0.8125rem;
  line-height: 1.5;
  color: var(--muted-foreground);
}

/* ===== 弹窗 ===== */
.inline-hint {
  margin: 0;
  padding: 8px 0;
  font-size: 0.8125rem;
  color: var(--muted-foreground);
}

.inline-hint--error {
  color: var(--destructive);
}

.modal-fields {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.field-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.field-label {
  font-size: 0.875rem;
  font-weight: 500;
  color: var(--foreground);
}

.totp-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.totp-qr {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.totp-qr img {
  border-radius: var(--radius-md);
  background: var(--card);
}

.totp-secret {
  padding: 4px 8px;
  border-radius: var(--radius-sm);
  background: var(--muted);
  color: var(--muted-foreground);
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 0.8125rem;
  letter-spacing: 0.08em;
  overflow-wrap: anywhere;
}

.recovery-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px 12px;
  margin: 0;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  list-style: none;
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 0.875rem;
  color: var(--foreground);
}

.recovery-actions {
  display: flex;
  gap: 8px;
}

@media (max-width: 640px) {
  .profile-card {
    grid-template-columns: minmax(0, 1fr);
    justify-items: center;
    gap: 12px;
    padding: 20px 16px 16px;
    text-align: center;
  }

  .profile-avatar {
    width: 64px;
    height: 64px;
  }

  .profile-main {
    align-items: center;
    width: 100%;
    gap: 6px;
    min-width: 0;
  }

  .profile-title-row {
    justify-content: center;
  }

  .profile-name {
    max-width: 100%;
    font-size: 1.25rem;
  }

  .profile-meta {
    justify-content: center;
  }

  .profile-actions {
    grid-column: 1;
    justify-self: center;
  }

  .info-label {
    width: 5em;
  }

  .info-main {
    min-width: 0;
  }

  .card-head--row {
    align-items: flex-start;
  }

  .danger-main {
    min-width: 0;
  }

  .device-row {
    grid-template-columns: auto minmax(0, 1fr) auto;
  }

  .passkey-item {
    gap: 10px;
    padding: 10px;
  }
}
</style>





