<script setup>
import { computed, h, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import {
  NCascader, NCollapseTransition, NDrawer, NDrawerContent, NDropdown, NIcon, NInput,
  NPagination, NSkeleton, NTabPane, NTabs, NTooltip, useMessage,
} from 'naive-ui'
import {
  ArrowClockwise24Regular, ArrowImport24Regular, ArrowSync16Regular, ChevronDown16Regular,
  ChevronUp16Regular, Dismiss16Regular, Document16Regular,
  ErrorCircle16Regular, Filter24Regular, FolderOpen16Regular, Info16Regular,
  QuestionCircle16Regular, Sparkle24Regular, Warning16Regular,
} from '@vicons/fluent'
import AppButton from '../ui/AppButton.vue'
import RawJsonPluginBatchUpdateModal from './RawJsonPluginBatchUpdateModal.vue'
import RawJsonPluginCard from './RawJsonPluginCard.vue'
import RawJsonPluginBetaModal from './RawJsonPluginBetaModal.vue'
import RawJsonPluginChangelogModal from './RawJsonPluginChangelogModal.vue'
import RawJsonPluginDetailModal from './RawJsonPluginDetailModal.vue'
import RawJsonPluginErrorNotice from './RawJsonPluginErrorNotice.vue'
import RawJsonPluginInstallModal from './RawJsonPluginInstallModal.vue'
import RawJsonPluginPreviewOverlay from './RawJsonPluginPreviewOverlay.vue'
import { confirmDialog } from '../../composables/useConfirm.js'
import { useFeedbackDrawer } from '../../composables/useFeedbackDrawer.js'
import { useMobileSheet } from '../../composables/useMobileSheet.js'
import { compareVersions } from '../../utils/pluginRuntime.js'
import { buildPluginZip, downloadBlob } from '../../utils/pluginZip.js'
import { isTrustedPluginAuthor, trustPluginAuthor } from '../../utils/pluginTrust.js'
import { buildPluginErrorFeedback, classifyPluginError } from '../../utils/pluginErrors.js'
import { parsePluginPreview } from '../../utils/pluginPreview.js'
import {
  pluginList, pluginLoadError, pluginLoaded, pluginLoading, pluginTab, pluginDraft, pluginImportError,
  pluginInstalling, showPluginDrawer, pluginStorageFallback, clearPluginDraft, closePluginDrawer,
  getPluginSource,
  initPluginStore, installPlugin, isLocalUid, isMarketInstalledPlugin, localUid, openPluginRun,
  pluginUid, setPluginDraftFromFile, setPluginEnabled, uninstallPlugin,
} from '../../composables/useRawJsonPlugins.js'
import {
  checkMarketUpdates, clampPluginChangelog, fetchMarket, installMarketPlugin, invalidateMarketRequests,
  loadMarketPage,
  MARKET_PAGE_SIZE, marketActionFor,
  marketCategories, marketCategory, marketEntryForInstalled, marketError, marketItems, marketLoaded,
  marketErrorCode, marketLoading, marketPage, marketQuery, marketTag, marketTags, marketTotal,
  marketUpdates, openPluginSubmit, refreshMarket as refreshMarketVersion,
} from '../../composables/useRawJsonPluginMarket.js'
import { accountFetch } from '../../account/accountRequest.js'
import {
  connectDebugSource, debugBinding, debugBusy, debugDirSupported, debugFileSupported,
  debugNotice, debugSupported, disconnectDebug, reauthorizeDebug, refreshPluginDebugSupport,
} from '../../composables/useRawJsonPluginDebug.js'

const props = defineProps({
  /** 编辑器切成紧凑布局时，抽屉改为底部面板 */
  compact: { type: Boolean, default: false },
})

const message = useMessage()
const route = useRoute()
const { openFeedbackDrawer } = useFeedbackDrawer()
const fileInput = ref(null)
const dragActive = ref(false)
const installingId = ref('')
const checkingUpdates = ref(false)
const batchUpdating = ref(false)
const batchProgress = ref({ done: 0, total: 0 })
const showBatchUpdateModal = ref(false)
const batchUpdateTargets = ref([])
const actionError = ref(null)
const debugExpanded = ref(false)
const installTarget = ref(null)
const showInstallModal = ref(false)
const showPluginBetaNotice = ref(false)
const BETA_NOTICE_KEY = 'lonzovtool-plugin-beta-notice'
let dragDepth = 0

function hasSeenPluginBetaNotice() {
  if (import.meta.env.SSR) return true
  try {
    return localStorage.getItem(BETA_NOTICE_KEY) === '1'
  } catch {
    return false
  }
}

function markPluginBetaNoticeSeen() {
  if (import.meta.env.SSR) return
  try {
    localStorage.setItem(BETA_NOTICE_KEY, '1')
  } catch {
    // 存储不可用时无法持久化已读标记，下次打开会重新提示
  }
}

const INSTALLED_SKELETON_COUNT = 4
const installedTabLabel = computed(() => (
  pluginLoaded.value || pluginList.value.length ? `已安装（${pluginList.value.length}）` : '已安装'
))
const installedCountLabel = computed(() => {
  if (pluginLoading.value && !pluginList.value.length) return '正在加载…'
  if (pluginList.value.length) return `共 ${pluginList.value.length} 个插件`
  return pluginLoaded.value ? '尚未安装插件' : ''
})
const marketErrorInfo = computed(() => classifyPluginError(
  { code: marketErrorCode.value, message: marketError.value },
  '暂时无法访问插件市场',
))
const updateAllLabel = computed(() => {
  if (!batchUpdating.value) return '全部更新'
  const { done, total } = batchProgress.value
  return total ? `更新中 ${Math.min(done + 1, total)}/${total}` : '更新中…'
})

function clearActionError() {
  actionError.value = null
}

/** 市场操作失败的统一出口：错误条同时保存重试动作与反馈预填 */
function setMarketActionError(error, { action, plugin = null, plugins = [], retry = null, summary = '' } = {}) {
  const info = classifyPluginError(error, `${action || '操作'}失败，请稍后重试`)
  actionError.value = {
    message: summary ? `${summary}：${info.message}` : info.message,
    retry,
    feedback: buildPluginErrorFeedback({
      action: action || '插件市场操作',
      error,
      plugin,
      plugins,
      pagePath: route.fullPath,
    }),
  }
}

function retryActionError() {
  const retry = actionError.value?.retry
  if (!retry) return
  clearActionError()
  retry()
}

function feedbackActionError() {
  const prefill = actionError.value?.feedback
  if (!prefill) return
  openFeedbackDrawer(prefill)
}

function retryMarketError() {
  loadMarketPage({ page: marketPage.value || 1, writeCache: false }).catch(() => {})
}

function feedbackMarketError() {
  openFeedbackDrawer(buildPluginErrorFeedback({
    action: '加载插件市场',
    error: { code: marketErrorCode.value, message: marketError.value },
    pagePath: route.fullPath,
  }))
}

const debugStatusLabel = computed(() => {
  const status = debugBinding.value?.status
  if (status === 'connected') return '调试中'
  if (status === 'permission') return '需授权'
  if (status === 'connecting') return '连接中'
  if (status === 'error') return '同步失败'
  return ''
})
const debugKindLabel = computed(() => (debugBinding.value?.kind === 'directory' ? '目录' : '单文件'))
const debugSyncedAt = computed(() => {
  const time = debugBinding.value?.syncedAt
  if (!time) return ''
  try {
    return new Date(time).toLocaleTimeString('zh-CN', {
      hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit',
    })
  } catch {
    return ''
  }
})
const debugMenuIcon = component => () => h(NIcon, { component, size: 16 })
const debugMenuOptions = computed(() => {
  const binding = debugBinding.value
  const options = []
  if (binding?.status === 'permission') {
    options.push({ label: '恢复读取权限', key: 'reauth', icon: debugMenuIcon(ArrowSync16Regular) })
  }
  options.push(
    { label: '单个文件', key: 'file', icon: debugMenuIcon(Document16Regular), disabled: !debugFileSupported.value },
    { label: '完整目录', key: 'directory', icon: debugMenuIcon(FolderOpen16Regular), disabled: !debugDirSupported.value },
  )
  if (binding) {
    options.push({ type: 'divider', key: 'divider' })
    options.push({ label: '断开调试', key: 'disconnect', icon: debugMenuIcon(Dismiss16Regular) })
  }
  return options
})

const { sheetPlacement, sheetWidth, sheetHeight, sheetHeaderStyle, sheetStyle } = useMobileSheet(
  () => props.compact,
  {
    width: 760,
    placement: 'right',
    desktopStyle: {
      background: 'var(--background)',
      border: '1px solid var(--border)',
      boxShadow: 'var(--shadow-drawer)',
      borderTopLeftRadius: 'var(--radius-2xl)',
      borderBottomLeftRadius: 'var(--radius-2xl)',
      overflow: 'hidden',
    },
  },
)

/** 草稿卡片和已安装卡片共用一套展示，补上包解析出的图标与体积 */
const draftCard = computed(() => {
  if (!pluginDraft.value) return null
  return {
    ...pluginDraft.value.manifest,
    iconUrl: pluginDraft.value.iconUrl,
    bytes: pluginDraft.value.bytes,
  }
})

const draftPreviewWarning = computed(() => {
  const raw = pluginDraft.value?.manifest?.preview
  if (typeof raw !== 'string' || !raw.trim()) return ''
  return parsePluginPreview(raw).ok ? '' : '预览不符合规范，提交到市场前需要修正；当前不会展示预览。'
})

/** 发现页与已安装页卡片的预览来源；两处同一插件可各自展示自己版本的预览 */
const previewSources = computed(() => {
  const sources = []
  for (const item of marketItems.value) {
    if (item?.plugin_key) sources.push({ id: `market:${item.plugin_key}`, preview: item.preview || '' })
  }
  for (const plugin of pluginList.value) {
    const uid = pluginUid(plugin)
    if (uid) sources.push({ id: `installed:${uid}`, preview: plugin.preview || '' })
  }
  return sources
})

const marketCount = computed(() => marketTotal.value || marketItems.value.length)
const hasActiveFilter = computed(() => Boolean(marketCategory.value || marketTag.value))
const filterValue = computed(() => {
  const values = []
  if (marketCategory.value) values.push(`category:${marketCategory.value}`)
  if (marketTag.value) values.push(`tag:${marketTag.value}`)
  return values
})

const filterOptions = computed(() => [
  {
    label: '分类',
    value: 'group-category',
    children: [
      { label: '全部分类', value: 'category:__all__' },
      ...marketCategories.value.map(value => ({ label: value, value: `category:${value}` })),
    ],
  },
  {
    label: '标签',
    value: 'group-tag',
    children: [
      { label: '全部标签', value: 'tag:__all__' },
      ...marketTags.value.map(value => ({ label: value, value: `tag:${value}` })),
    ],
  },
])
let searchTimer = null

/** 取消尚未发出的防抖搜索；它占用的加载态也一并释放，避免骨架屏卡住 */
function cancelSearchTimer() {
  if (searchTimer === null) return
  clearTimeout(searchTimer)
  searchTimer = null
  marketLoading.value = false
}

function onSearchInput() {
  clearTimeout(searchTimer)
  searchTimer = null
  invalidateMarketRequests()
  marketPage.value = 1
  marketLoading.value = true
  searchTimer = setTimeout(() => {
    searchTimer = null
    loadMarketPage({ page: 1 }).catch(() => {})
  }, 300)
}

function onFilterChange() {
  cancelSearchTimer()
  marketPage.value = 1
  loadMarketPage({ page: 1 }).catch(() => {})
}

function onFilterSelect(value) {
  const values = Array.isArray(value) ? value.map(String) : []
  const categoryAll = values.includes('category:__all__')
  const tagAll = values.includes('tag:__all__')
  const category = categoryAll
    ? ''
    : [...values].reverse().find(item => item.startsWith('category:'))?.slice('category:'.length) || ''
  const tag = tagAll
    ? ''
    : [...values].reverse().find(item => item.startsWith('tag:'))?.slice('tag:'.length) || ''
  const changed = marketCategory.value !== category || marketTag.value !== tag
  marketCategory.value = category
  marketTag.value = tag
  if (changed) onFilterChange()
}

function onPageChange(page) {
  cancelSearchTimer()
  marketPage.value = page
  loadMarketPage({ page }).catch(() => {})
}

/** 来源只看统一 uid 的命名空间：local:<插件id> 为本地，<作者uid>/<插件id> 为市场 */
function isLocalImport(plugin) {
  return isLocalUid(pluginUid(plugin))
}

function isMarketInstalled(plugin) {
  return isMarketInstalledPlugin(plugin)
}

/** 市场安装的插件补全市场作者与标签；本地导入不借用同名市场条目 */
function installedCard(plugin) {
  if (!isMarketInstalledPlugin(plugin)) return plugin
  const remote = marketEntryForInstalled(plugin)
  if (!remote) return plugin
  return {
    ...plugin,
    author: remote.author || plugin.author,
    author_uid: remote.author_uid || plugin.author_uid,
    tags: Array.isArray(plugin.tags) && plugin.tags.length ? plugin.tags : remote.tags,
  }
}

function onShowChange(visible) {
  if (!visible) {
    cancelSearchTimer()
    closePluginDrawer()
    return
  }
  // 打开时顺手刷一次市场：已安装卡片的新版本提示与发现页共用同一份数据
  fetchMarket().catch(() => {})
}

function retryLoadPlugins() {
  initPluginStore().catch(() => {})
}

// 程序化打开抽屉不会触发 update:show，这里补拉一次市场；每次打开都按版本号校验是否需要回源
watch(showPluginDrawer, (visible) => {
  if (visible) {
    fetchMarket().catch(() => {})
    if (!hasSeenPluginBetaNotice()) showPluginBetaNotice.value = true
    return
  }
  if (showPluginBetaNotice.value) {
    showPluginBetaNotice.value = false
    markPluginBetaNoticeSeen()
  }
  cancelSearchTimer()
  closeDetail()
})

function onPluginBetaShowChange(visible) {
  showPluginBetaNotice.value = visible
  if (!visible) markPluginBetaNoticeSeen()
}

function onPluginBetaFeedback() {
  showPluginBetaNotice.value = false
  markPluginBetaNoticeSeen()
  openFeedbackDrawer()
}

watch(pluginTab, (tab) => {
  if (tab === 'discover') fetchMarket().catch(() => {})
})

const showDetailModal = ref(false)
const detailTarget = ref(null)

function openDetail(plugin) {
  detailTarget.value = plugin
  showDetailModal.value = true
}

function closeDetail() {
  showDetailModal.value = false
  detailTarget.value = null
}

function onDetailShowChange(visible) {
  showDetailModal.value = visible
}

onMounted(() => refreshPluginDebugSupport())
onBeforeUnmount(() => cancelSearchTimer())

function pickFile() {
  const input = fileInput.value
  if (!input) return
  input.value = ''
  input.click()
}

async function onFileChange(event) {
  const file = event.target.files?.[0]
  if (file) await setPluginDraftFromFile(file)
}

/** 拖拽期间 dragenter/dragleave 会在子元素间交替触发，用深度计数避免高亮闪烁 */
function hasFilePayload(event) {
  return Array.from(event.dataTransfer?.types || []).includes('Files')
}

function onDragEnter(event) {
  if (!hasFilePayload(event)) return
  dragDepth += 1
  dragActive.value = true
}

function onDragLeave(event) {
  if (!hasFilePayload(event)) return
  dragDepth = Math.max(0, dragDepth - 1)
  if (dragDepth === 0) dragActive.value = false
}

async function onDrop(event) {
  dragDepth = 0
  dragActive.value = false
  const file = event.dataTransfer?.files?.[0]
  if (file) await setPluginDraftFromFile(file)
}

async function doInstall() {
  const draft = pluginDraft.value
  if (!draft) return
  // 本地导入只对应 local:<manifest.id>；市场安装的同 id 记录是另一份插件，不能被这里当成旧版覆盖
  const existing = pluginList.value.find(plugin => pluginUid(plugin) === localUid(draft.manifest.id)) || null
  if (existing) {
    const order = compareVersions(draft.manifest.version, existing.version)
    const verb = order > 0 ? '升级' : order < 0 ? '降级' : '覆盖'
    const confirmed = await confirmDialog({
      title: `${verb}插件`,
      message: `已安装「${existing.name}」v${existing.version}，将${verb}为 v${draft.manifest.version}。`,
      confirmText: `${verb}安装`,
      danger: true,
    })
    if (!confirmed) return
  }
  pluginInstalling.value = true
  pluginImportError.value = ''
  try {
    const { meta } = await installPlugin(draft, { overwrite: true })
    message.success(`已安装「${meta.name}」v${meta.version}`)
    clearPluginDraft()
    pluginTab.value = 'installed'
  } catch (error) {
    pluginImportError.value = error?.message || '安装失败'
  } finally {
    pluginInstalling.value = false
  }
}

async function onChooseDebugSource(kind) {
  try {
    const picked = await connectDebugSource(kind)
    if (!picked) return
    const binding = debugBinding.value
    if (binding?.status === 'connected') {
      message.success(`已连接「${binding.pluginName || binding.name}」，保存后将自动更新`)
    } else if (binding?.error) {
      message.warning(`已连接，但暂时无法读取：${binding.error}`)
    }
  } catch (error) {
    message.error(error?.message || '无法读取本地来源')
  }
}

async function onReauthorizeDebug() {
  try {
    const ok = await reauthorizeDebug()
    if (ok) message.success('已恢复本地读取')
    else if (debugBinding.value?.error) message.error(debugBinding.value.error)
    else message.warning('未获得读取权限')
  } catch (error) {
    message.error(error?.message || '重新授权失败')
  }
}

async function onDisconnectDebug() {
  await disconnectDebug()
  message.success('已断开本地调试，已安装插件保留当前版本')
}

function onDebugMenuSelect(key) {
  if (key === 'file') onChooseDebugSource('file')
  else if (key === 'directory') onChooseDebugSource('directory')
  else if (key === 'reauth') onReauthorizeDebug()
  else if (key === 'disconnect') onDisconnectDebug()
}

function isDebuggingPlugin(plugin) {
  const uid = debugBinding.value?.uid
  return Boolean(uid) && uid === pluginUid(plugin)
}

async function doRemove(plugin) {
  const confirmed = await confirmDialog({
    title: '卸载插件',
    message: `卸载「${plugin.name}」？卸载后已生成的内容不受影响，插件的本地数据（参数与存储）会一并清除。`,
    confirmText: '卸载',
    danger: true,
  })
  if (!confirmed) return
  const persisted = await uninstallPlugin(pluginUid(plugin))
  // 落盘失败时调用方已先改了内存列表，用存储重载把界面拉回真实状态
  if (persisted === false) {
    await initPluginStore().catch(() => {})
    message.error('卸载未写入本地存储，请稍后重试')
    return
  }
  message.success(`已卸载「${plugin.name}」`)
}

function runPlugin(plugin) {
  // 运行弹窗是独立浮层，抽屉留在下面只会挡住结果；先收起再打开
  closePluginDrawer()
  openPluginRun({ uid: pluginUid(plugin) })
}

async function togglePlugin(plugin, enabled) {
  const persisted = await setPluginEnabled(pluginUid(plugin), enabled)
  if (persisted === false) {
    // 内存已先切到新状态，重载存储让开关回到真实值
    await initPluginStore().catch(() => {})
    message.error('启用状态保存失败，请稍后重试')
  }
}

async function runMarketInstall(item) {
  const isUpdate = marketActionFor(item) === 'update'
  installingId.value = item.plugin_key
  clearActionError()
  try {
    const { meta } = await installMarketPlugin(item)
    message.success(isUpdate ? `已更新「${meta.name}」到 v${meta.version}` : `已安装「${meta.name}」v${meta.version}`)
    if (isUpdate && item.has_changelog) openChangelog(item)
  } catch (error) {
    setMarketActionError(error, {
      action: isUpdate ? '更新插件' : '安装插件',
      plugin: item,
      retry: () => { runMarketInstall(item) },
    })
  } finally {
    installingId.value = ''
  }
}

function installFromMarket(item) {
  // 信任提示只拦首次安装；更新已有插件沿用原流程，避免把更新弹窗写成「安装」
  if (marketActionFor(item) !== 'install' || isTrustedPluginAuthor(item)) {
    runMarketInstall(item)
    return
  }
  installTarget.value = item
  showInstallModal.value = true
}

function onInstallModalShow(value) {
  showInstallModal.value = value
}

async function onInstallConfirm({ trust } = {}) {
  const item = installTarget.value
  if (!item || installingId.value) return
  if (trust) trustPluginAuthor(item)
  showInstallModal.value = false
  await runMarketInstall(item)
}

async function updateInstalledPlugin(plugin) {
  const uid = pluginUid(plugin)
  const remote = marketUpdates.value.get(uid)
  if (!remote) return
  await runMarketInstall(remote)
}

function collectUpdatablePlugins() {
  return pluginList.value
    .map(plugin => marketUpdates.value.get(pluginUid(plugin)))
    .filter(Boolean)
}

function openBatchUpdateModal() {
  if (batchUpdating.value || checkingUpdates.value) return
  const targets = collectUpdatablePlugins()
  if (!targets.length) return
  batchUpdateTargets.value = targets
  showBatchUpdateModal.value = true
}

function onBatchUpdateShowChange(visible) {
  showBatchUpdateModal.value = visible
}

async function onBatchUpdateConfirm() {
  const targets = batchUpdateTargets.value.slice()
  showBatchUpdateModal.value = false
  await runUpdateBatch(targets)
}

async function runUpdateBatch(targets) {
  if (batchUpdating.value || !targets.length) return
  batchUpdating.value = true
  clearActionError()
  let updated = 0
  const failures = []
  try {
    for (let index = 0; index < targets.length; index++) {
      const item = targets[index]
      batchProgress.value = { done: index, total: targets.length }
      installingId.value = item.plugin_key
      try {
        await installMarketPlugin(item)
        updated += 1
      } catch (error) {
        failures.push({ ...item, error })
      } finally {
        installingId.value = ''
      }
    }
  } finally {
    batchUpdating.value = false
    batchProgress.value = { done: 0, total: 0 }
  }
  if (updated) message.success(`已更新 ${updated} 个插件`)
  if (failures.length) {
    const summary = `${failures.length} 个插件更新失败${updated ? `（已更新 ${updated} 个）` : ''}`
    setMarketActionError(failures[0].error, {
      action: '批量更新插件',
      plugins: failures,
      summary,
      retry: () => {
        const retryTargets = failures.map((item) => {
          const target = { ...item }
          delete target.error
          return target
        })
        runUpdateBatch(retryTargets)
      },
    })
    return
  }
  if (targets.length === 1 && targets[0].has_changelog) openChangelog(targets[0])
}

async function refreshMarket() {
  cancelSearchTimer()
  clearActionError()
  try {
    const result = await refreshMarketVersion()
    if (!result.changed && !result.stale) message.success('已是最新版本')
  } catch (error) {
    // 列表请求失败已写入 marketError；只有它没拿到错误时才落到通用操作错误条
    if (!marketError.value) {
      setMarketActionError(error, { action: '刷新插件市场', retry: refreshMarket })
    }
  }
}

const showChangelogModal = ref(false)
const changelogTarget = ref(null)

function openChangelog(plugin) {
  const remote = plugin.plugin_key ? plugin : marketUpdates.value.get(pluginUid(plugin))
  if (!remote?.plugin_key) return
  changelogTarget.value = {
    pluginKey: remote.plugin_key,
    version: remote.version,
  }
  showChangelogModal.value = true
}

async function downloadPlugin(plugin) {
  try {
    const uid = pluginUid(plugin)
    const source = await getPluginSource(uid)
    let changelog = plugin.changelog || ''
    const changelogPath = plugin.changelogPath || ''
    if (!changelog && changelogPath && isMarketInstalledPlugin(plugin)) {
      const [ownerUid, ...rest] = uid.split('/')
      const localId = rest.join('/')
      try {
        // 公开只读接口，匿名可用；版本号进入 URL 避免 CDN/浏览器缓存给出旧版日志，正文同样受 5 KB 上限约束
        const payload = await accountFetch(
          `/api/v1/plugins/${encodeURIComponent(ownerUid)}/${encodeURIComponent(localId)}/changelog?v=${encodeURIComponent(plugin.version || '')}`,
          { timeoutMs: 10_000 },
        )
        changelog = clampPluginChangelog(payload?.changelog)
      } catch {
        // 远端没有更新日志时下载包不包含它
      }
    }
    const manifest = { ...plugin }
    for (const key of [
      'uid', 'iconUrl', 'fileName', 'bytes', 'enabled', 'installedAt',
      'changelog', 'changelogPath', 'summary',
    ]) {
      delete manifest[key]
    }
    if (changelogPath && changelog) manifest.changelog = changelogPath
    else delete manifest.changelog
    const blob = buildPluginZip({ manifest, source, iconUrl: plugin.iconUrl, changelog })
    downloadBlob(blob, `${plugin.id}-${plugin.version}.zip`)
    message.success(`已下载「${plugin.name}」插件包`)
  } catch (error) {
    setMarketActionError(error, {
      action: '下载插件包',
      plugin,
      retry: () => { downloadPlugin(plugin) },
    })
  }
}

async function checkUpdates() {
  if (checkingUpdates.value || batchUpdating.value) return
  checkingUpdates.value = true
  clearActionError()
  try {
    const count = await checkMarketUpdates()
    message.success(count ? `发现 ${count} 个可更新插件` : '所有插件都是最新版本')
  } catch (error) {
    setMarketActionError(error, { action: '检查插件更新', retry: checkUpdates })
  } finally {
    checkingUpdates.value = false
  }
}

async function submitPlugin(plugin) {
  try {
    await openPluginSubmit(plugin)
  } catch (error) {
    message.error(error?.message || '无法打开提交窗口')
  }
}
</script>

<template>
  <NDrawer
    :show="showPluginDrawer"
    :placement="sheetPlacement"
    :width="sheetWidth"
    :height="sheetHeight"
    :style="sheetStyle"
    @update:show="onShowChange"
  >
    <NDrawerContent :native-scrollbar="false" closable title="插件 (beta)" :header-style="sheetHeaderStyle">
      <div v-if="actionError" class="plugin-action-error">
        <RawJsonPluginErrorNotice
          :message="actionError.message"
          @retry="retryActionError"
          @feedback="feedbackActionError"
        />
      </div>
      <NTabs v-model:value="pluginTab" type="line" animated class="plugin-tabs">
        <NTabPane name="discover" tab="发现">
          <div class="plugin-section">
            <div class="plugin-tab-head">
              <span class="plugin-tab-count">
                {{ marketLoading ? '正在加载…' : `${marketCount} 个已上架插件` }}
              </span>
              <AppButton
                variant="outline"
                size="xs"
                :icon="ArrowClockwise24Regular"
                icon-only
                label="刷新"
                :loading="marketLoading"
                @click="refreshMarket"
              />
            </div>

            <div class="plugin-filters">
              <NInput
                v-model:value="marketQuery"
                class="plugin-search"
                size="small"
                clearable
                placeholder="搜索插件名称、简介或作者"
                aria-label="搜索插件"
                @update:value="onSearchInput"
              />
              <div class="plugin-filter-control">
                <AppButton
                  class="plugin-filter-button"
                  :class="{ 'plugin-filter-button--active': hasActiveFilter }"
                  variant="outline"
                  size="sm"
                  icon-only
                  :icon="Filter24Regular"
                  label="筛选插件"
                  aria-hidden="true"
                  tabindex="-1"
                />
                <NCascader
                  class="plugin-filter-cascader"
                  :value="filterValue"
                  :options="filterOptions"
                  :menu-props="{ class: 'plugin-filter-menu' }"
                  placement="bottom-end"
                  multiple
                  check-strategy="child"
                  size="small"
                  aria-label="筛选插件"
                  @update:value="onFilterSelect"
                />
              </div>
            </div>

            <RawJsonPluginErrorNotice
              v-if="marketError"
              :message="marketErrorInfo.message"
              @retry="retryMarketError"
              @feedback="feedbackMarketError"
            />

            <div v-if="marketLoading" class="plugin-grid" aria-busy="true" aria-label="正在加载插件">
              <article v-for="n in MARKET_PAGE_SIZE" :key="n" class="plugin-skeleton" aria-hidden="true">
                <div class="plugin-skeleton-head">
                  <NSkeleton width="34px" height="34px" :style="{ borderRadius: 'var(--radius-md)' }" />
                  <div class="plugin-skeleton-ident">
                    <NSkeleton text width="62%" />
                    <NSkeleton text width="84%" />
                  </div>
                  <NSkeleton width="25px" height="25px" :style="{ borderRadius: 'var(--radius-sm)' }" />
                </div>
                <div class="plugin-skeleton-desc">
                  <NSkeleton text width="92%" />
                </div>
                <div class="plugin-skeleton-tags">
                  <NSkeleton text width="52px" />
                  <NSkeleton text width="42px" />
                  <NSkeleton text width="48px" />
                </div>
              </article>
            </div>
            <div v-else-if="!marketLoaded || marketCount === 0" class="plugin-empty">
              <span class="plugin-empty-icon">
                <NIcon :component="Sparkle24Regular" :size="22" />
              </span>
              <p class="plugin-empty-title">
                {{ marketLoaded ? (marketQuery || marketCategory || marketTag ? '没有符合条件的插件' : '市场上还没有插件') : '暂时无法加载插件市场' }}
              </p>
              <p class="plugin-empty-desc">
                {{ marketQuery || marketCategory || marketTag
                  ? '换个关键词或筛选条件再试。'
                  : '市场内容由登录账号提交、经审核后上架。可以在已安装插件的卡片菜单里「提交到市场」。' }}
              </p>
            </div>
            <div v-else class="plugin-grid">
              <RawJsonPluginCard
                v-for="item in marketItems"
                :key="item.plugin_key"
                :plugin="item"
                mode="market"
                :market-action="marketActionFor(item)"
                :busy="installingId === item.plugin_key"
                :show-changelog="marketActionFor(item) === 'update' && item.has_changelog"
                @primary="installFromMarket(item)"
                @changelog="openChangelog(item)"
                @detail="openDetail(item)"
              />
            </div>

            <NPagination
              v-if="marketTotal > MARKET_PAGE_SIZE"
              class="plugin-pagination"
              :page="marketPage"
              :page-size="MARKET_PAGE_SIZE"
              :item-count="marketTotal"
              :page-slot="5"
              :disabled="marketLoading"
              size="small"
              @update:page="onPageChange"
            />
          </div>
        </NTabPane>

        <NTabPane name="import" tab="导入">
          <div class="plugin-section" @dragover.prevent @drop.prevent>
            <input
              ref="fileInput"
              class="plugin-file-input"
              type="file"
              accept=".zip,.js,application/zip,text/javascript"
              @change="onFileChange"
            />

            <div
              class="plugin-import-drop"
              :class="{ 'plugin-import-drop--active': dragActive }"
              @dragenter.prevent="onDragEnter"
              @dragover.prevent
              @dragleave.prevent="onDragLeave"
              @drop.prevent="onDrop"
            >
              <RawJsonPluginCard
                v-if="draftCard"
                :plugin="draftCard"
                mode="draft"
                :busy="pluginInstalling"
                @primary="doInstall"
              />
              <button v-else type="button" class="plugin-drop" @click="pickFile">
                <NIcon :component="ArrowImport24Regular" :size="18" />
                <span class="plugin-drop-title">选择插件文件</span>
                <span class="plugin-drop-hint">支持 .zip（manifest.json + 入口脚本）或单文件 .js</span>
              </button>
              <div v-if="dragActive" class="plugin-drop-overlay" aria-hidden="true">
                <NIcon :component="ArrowImport24Regular" :size="18" />
                <span class="plugin-drop-title">松开以导入插件文件</span>
                <span class="plugin-drop-hint">支持 .zip 或单文件 .js</span>
              </div>
            </div>

            <p v-if="draftCard && draftPreviewWarning" class="plugin-preview-warning" role="status">
              <span class="plugin-preview-warning-dot" aria-hidden="true" />
              <span>{{ draftPreviewWarning }}</span>
            </p>

            <div v-if="draftCard" class="plugin-draft-meta">
              <span class="plugin-draft-file">{{ pluginDraft?.fileName }}</span>
              <span v-if="pluginDraft?.manifest.fields.length" class="plugin-draft-count">
                {{ pluginDraft.manifest.fields.length }} 个参数
              </span>
              <button type="button" class="plugin-link" @click="clearPluginDraft">移除</button>
            </div>

            <p v-if="pluginImportError" class="plugin-error">{{ pluginImportError }}</p>

            <div class="plugin-notice">
              <NIcon :component="Info16Regular" :size="14" class="plugin-notice-icon" />
              <span>插件在隔离沙箱中运行，无法访问页面 DOM、登录凭证或本地存储，但仍会收到你传入的文本与参数；请只安装可信来源的插件。</span>
            </div>

            <p class="plugin-hint">
              第一次写插件？先看
              <a class="plugin-link" href="/docs/plugin-dev" target="_blank" rel="noopener">插件开发文档</a>
            </p>

            <div class="plugin-advanced">
              <button
                type="button"
                class="plugin-advanced-toggle"
                :aria-expanded="debugExpanded"
                @click="debugExpanded = !debugExpanded"
              >
                <span class="plugin-advanced-label">高级配置</span>
                <span class="plugin-advanced-right">
                  <template v-if="debugBinding">
                    <span class="plugin-advanced-status">
                      <span class="plugin-debug-state" :class="`plugin-debug-state--${debugBinding.status}`">
                        {{ debugStatusLabel }}
                      </span>
                      <span class="plugin-advanced-source">{{ debugBinding.name }}</span>
                    </span>
                  </template>
                  <span
                    v-else-if="debugNotice"
                    class="plugin-debug-state plugin-debug-state--warning"
                  >
                    调试已断开
                  </span>
                  <NIcon :component="debugExpanded ? ChevronUp16Regular : ChevronDown16Regular" :size="14" />
                </span>
              </button>

              <NCollapseTransition :show="debugExpanded">
                <div class="plugin-advanced-panel-wrap">
                  <div class="plugin-advanced-panel">
                    <div class="plugin-debug-setting">
                      <div class="plugin-debug-info">
                        <div class="plugin-debug-title-row">
                          <span class="plugin-debug-title">本地调试</span>
                          <NTooltip
                            trigger="hover"
                            placement="top-start"
                            :to="true"
                            :content-style="{ maxWidth: 'min(240px, calc(100vw - 140px))' }"
                          >
                            <template #trigger>
                              <NIcon :component="QuestionCircle16Regular" class="plugin-debug-help" />
                            </template>
                            <span class="plugin-debug-tip">
                              绑定本地插件文件或目录，保存后自动更新已安装插件并刷新运行预览；只读取所选内容。
                            </span>
                          </NTooltip>
                          <span
                            v-if="debugBinding"
                            class="plugin-debug-state"
                            :class="`plugin-debug-state--${debugBinding.status}`"
                          >
                            {{ debugStatusLabel }}
                          </span>
                        </div>
                        <p v-if="debugBinding" class="plugin-debug-meta">
                          <span class="plugin-debug-source-name">{{ debugBinding.name }}</span>
                          <span class="plugin-debug-meta-text">
                            · {{ debugKindLabel }}<template v-if="debugBinding.pluginName"> · {{ debugBinding.pluginName }}<template v-if="debugBinding.pluginVersion"> v{{ debugBinding.pluginVersion }}</template></template>
                          </span>
                        </p>
                        <p v-if="debugBinding?.error" class="plugin-debug-error" role="alert">
                          <NIcon :component="ErrorCircle16Regular" :size="14" class="plugin-debug-error-icon" />
                          <span>{{ debugBinding.error }}</span>
                        </p>
                        <p v-if="debugBinding?.error" class="plugin-debug-hint">
                          保存修复后会自动重试，也可从右侧菜单断开调试。
                        </p>
                        <p v-else-if="debugBinding?.status === 'permission'" class="plugin-debug-hint">
                          浏览器需要重新确认读取权限，请从右侧菜单选择「恢复读取权限」。
                        </p>
                        <p v-else-if="debugBinding?.status === 'connected'" class="plugin-debug-hint">
                          保存后自动更新已安装插件<template v-if="debugSyncedAt">，上次同步 {{ debugSyncedAt }}</template>；可在右侧菜单断开调试（保留当前版本）。
                        </p>
                        <p v-else-if="!debugSupported" class="plugin-debug-hint">
                          当前浏览器不支持读取本地文件或目录：本地调试需要Chrome/Edge桌面版，并通过HTTPS访问。
                        </p>
                        <p v-else class="plugin-debug-hint">
                          单个文件支持.js/.zip；完整目录支持包含manifest.json的插件包，或只放一个插件.js的目录。
                        </p>
                        <p v-if="debugNotice" class="plugin-debug-notice" role="status">
                          <NIcon :component="Warning16Regular" :size="14" class="plugin-debug-notice-icon" />
                          <span>{{ debugNotice }}</span>
                        </p>
                      </div>

                      <div class="plugin-debug-control">
                        <NDropdown
                          trigger="click"
                          placement="bottom-end"
                          :options="debugMenuOptions"
                          :disabled="debugBusy || (!debugSupported && !debugBinding)"
                          @select="onDebugMenuSelect"
                        >
                          <AppButton
                            variant="outline"
                            size="sm"
                            :loading="debugBusy"
                            :disabled="!debugSupported && !debugBinding"
                          >
                            <span class="plugin-debug-select-label">
                              {{ debugBinding ? '更换来源' : '选择来源' }}
                              <NIcon :component="ChevronDown16Regular" :size="13" />
                            </span>
                          </AppButton>
                        </NDropdown>
                      </div>
                    </div>
                  </div>
                </div>
              </NCollapseTransition>
            </div>
          </div>
        </NTabPane>

        <NTabPane name="installed" :tab="installedTabLabel">
          <div class="plugin-section">
            <div class="plugin-tab-head">
              <span class="plugin-tab-count">{{ installedCountLabel }}</span>
              <div class="plugin-tab-actions">
                <AppButton
                  v-if="marketUpdates.size || batchUpdating"
                  variant="text"
                  size="sm"
                  :disabled="batchUpdating || checkingUpdates"
                  @click="openBatchUpdateModal"
                >
                  {{ updateAllLabel }}
                </AppButton>
                <AppButton
                  class="plugin-check-update-btn"
                  variant="outline"
                  size="sm"
                  :disabled="checkingUpdates || batchUpdating"
                  @click="checkUpdates"
                >
                  {{ checkingUpdates ? '检查中…' : '检查更新' }}
                </AppButton>
              </div>
            </div>

            <p v-if="pluginLoadError && pluginList.length" class="plugin-note plugin-note--error" role="status">
              {{ pluginLoadError }}，当前显示上次加载结果。
              <button type="button" class="plugin-link" @click="retryLoadPlugins">重试</button>
            </p>

            <div
              v-if="!pluginList.length && !pluginLoadError && (!pluginLoaded || pluginLoading)"
              class="plugin-grid"
              aria-busy="true"
              aria-label="正在加载已安装插件"
            >
              <article v-for="n in INSTALLED_SKELETON_COUNT" :key="n" class="plugin-skeleton" aria-hidden="true">
                <div class="plugin-skeleton-head">
                  <NSkeleton width="34px" height="34px" :style="{ borderRadius: 'var(--radius-md)' }" />
                  <div class="plugin-skeleton-ident">
                    <NSkeleton text width="62%" />
                    <NSkeleton text width="84%" />
                  </div>
                  <NSkeleton width="25px" height="25px" :style="{ borderRadius: 'var(--radius-sm)' }" />
                </div>
                <div class="plugin-skeleton-desc">
                  <NSkeleton text width="92%" />
                </div>
                <div class="plugin-skeleton-tags">
                  <NSkeleton text width="52px" />
                  <NSkeleton text width="42px" />
                  <NSkeleton text width="48px" />
                </div>
              </article>
            </div>

            <div v-else-if="pluginLoadError && !pluginList.length" class="plugin-empty" role="alert">
              <span class="plugin-empty-icon plugin-empty-icon--error">
                <NIcon :component="ErrorCircle16Regular" :size="22" />
              </span>
              <p class="plugin-empty-title">无法读取已安装插件</p>
              <p class="plugin-empty-desc">{{ pluginLoadError }}，请重试。</p>
              <AppButton variant="outline" size="sm" @click="retryLoadPlugins">重试</AppButton>
            </div>

            <div v-else-if="!pluginList.length" class="plugin-empty">
              <span class="plugin-empty-icon">
                <NIcon :component="ArrowImport24Regular" :size="22" />
              </span>
              <p class="plugin-empty-title">还没有安装插件</p>
              <p class="plugin-empty-desc">从发现页或本地插件包安装，之后就能在文本元素编辑器里调用。</p>
              <AppButton variant="outline" size="sm" @click="pluginTab = 'import'">
                导入插件包
              </AppButton>
            </div>

            <div v-else class="plugin-grid">
              <RawJsonPluginCard
                v-for="plugin in pluginList"
                :key="pluginUid(plugin)"
                :plugin="installedCard(plugin)"
                :enabled="plugin.enabled !== false"
                :has-update="marketUpdates.has(pluginUid(plugin))"
                :local-import="isLocalImport(plugin)"
                :debugging="isDebuggingPlugin(plugin)"
                :market-installed="isMarketInstalled(plugin)"
                :show-changelog="marketUpdates.has(pluginUid(plugin)) && Boolean(marketUpdates.get(pluginUid(plugin))?.has_changelog)"
                :busy="installingId === pluginUid(plugin)"
                @run="runPlugin(plugin)"
                @update="updateInstalledPlugin(plugin)"
                @download="downloadPlugin(plugin)"
                @changelog="openChangelog(plugin)"
                @submit="submitPlugin(plugin)"
                @remove="doRemove(plugin)"
                @toggle="value => togglePlugin(plugin, value)"
                @detail="openDetail(installedCard(plugin))"
              />
            </div>

            <p v-if="pluginStorageFallback" class="plugin-note">
              当前浏览器不支持复杂存储，插件已降级到小容量的普通存储，建议更换为标准浏览器
            </p>
          </div>
        </NTabPane>
      </NTabs>
    </NDrawerContent>
  </NDrawer>

  <RawJsonPluginChangelogModal
    v-model:show="showChangelogModal"
    :plugin-key="changelogTarget?.pluginKey || ''"
    :version="changelogTarget?.version || ''"
  />

  <RawJsonPluginDetailModal
    :show="showDetailModal"
    :plugin="detailTarget"
    @update:show="onDetailShowChange"
  />

  <RawJsonPluginInstallModal
    :show="showInstallModal"
    :plugin="installTarget"
    @update:show="onInstallModalShow"
    @confirm="onInstallConfirm"
  />

  <RawJsonPluginBatchUpdateModal
    :show="showBatchUpdateModal"
    :plugins="batchUpdateTargets"
    @update:show="onBatchUpdateShowChange"
    @confirm="onBatchUpdateConfirm"
  />

  <RawJsonPluginBetaModal
    :show="showPluginBetaNotice"
    @update:show="onPluginBetaShowChange"
    @feedback="onPluginBetaFeedback"
  />

  <RawJsonPluginPreviewOverlay
    :sources="previewSources"
    :enabled="showPluginDrawer && (pluginTab === 'discover' || pluginTab === 'installed')"
    :tab="pluginTab"
  />
</template>

<style scoped>
.plugin-tabs :deep(.n-tab-pane) { padding-top: 18px; }
.plugin-tabs :deep(.n-tabs-nav) { margin: 0 24px; }
.plugin-file-input { display: none; }

.plugin-section {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 0 24px 24px;
}

.plugin-filters {
  display: flex;
  align-items: center;
  gap: 8px;
}
.plugin-search {
  flex: 1;
  min-width: 0;
  border-radius: var(--radius-sm);
}
.plugin-search :deep(.n-input__border),
.plugin-search :deep(.n-input__state-border) {
  border-radius: var(--radius-sm);
}
.plugin-filter-control {
  position: relative;
  display: inline-flex;
  flex-shrink: 0;
}
.plugin-filter-cascader {
  position: absolute;
  inset: 0;
  z-index: 1;
  opacity: 0;
}
.plugin-filter-cascader :deep(.n-base-selection) {
  width: 100%;
  height: 100%;
  overflow: hidden;
}
/* NCascader 的列宽由组件内部固定变量提供，主题层没有对应 token；覆盖列宽让菜单跟随文本长度 */
:global(.plugin-filter-menu .n-cascader-submenu),
:global(.plugin-filter-menu .n-cascader-submenu--virtual) {
  width: max-content !important;
  min-width: 0 !important;
}
:global(.plugin-filter-menu .n-cascader-option) {
  width: max-content !important;
  min-width: 0 !important;
}
.plugin-filter-button {
  flex-shrink: 0;
  border-radius: var(--radius-sm);
  pointer-events: none;
}
.plugin-filter-button.plugin-filter-button--active {
  color: var(--foreground);
  border-color: var(--border-strong);
  background: var(--accent);
}
.plugin-pagination { justify-content: center; margin-top: 4px; }

/* 拖入区：虚线框 + 两行文案，和语言包导入同一套观感 */
.plugin-drop {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  min-height: 168px;
  padding: 20px;
  border: 1px dashed var(--border);
  border-radius: var(--radius-lg);
  background: transparent;
  color: var(--muted-foreground);
  font-family: inherit;
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease;
}
.plugin-drop:hover {
  border-color: var(--muted-foreground);
  background: var(--muted);
  color: var(--foreground);
}
.plugin-drop-title { font-size: 13px; font-weight: 500; color: var(--foreground); transition: color 0.4s ease; }
.plugin-drop-hint { font-size: 12px; }

.plugin-import-drop { position: relative; }
/* 覆盖在拖入区或草稿卡片上的投放提示，拖拽时尺寸不变 */
.plugin-drop-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1px dashed var(--muted-foreground);
  border-radius: var(--radius-lg);
  background: var(--card);
  color: var(--muted-foreground);
  pointer-events: none;
  transition: background-color 0.4s ease, border-color 0.4s ease, color 0.4s ease;
}

.plugin-draft-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 12px;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
.plugin-preview-warning {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 0;
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--warning) 30%, var(--border));
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--warning) 8%, var(--background));
  font-size: 0.8125rem;
  line-height: 1.55;
  color: var(--foreground);
  transition: background-color 0.4s ease, border-color 0.4s ease, color 0.4s ease;
}
.plugin-preview-warning-dot {
  flex: none;
  width: 6px;
  height: 6px;
  margin-top: 6px;
  border-radius: var(--radius-full);
  corner-shape: round;
  background: var(--warning);
}
.plugin-draft-file { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.plugin-draft-count { flex-shrink: 0; }

.plugin-link {
  border: none;
  background: transparent;
  padding: 0;
  font-family: inherit;
  font-size: inherit;
  color: var(--foreground);
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
  transition: color 0.2s ease;
}
.plugin-link:hover { color: var(--muted-foreground); }

.plugin-notice {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 9px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--muted);
  font-size: 12px;
  line-height: 1.55;
  color: var(--muted-foreground);
  transition: background-color 0.4s ease, border-color 0.4s ease, color 0.4s ease;
}
.plugin-notice-icon { flex-shrink: 0; margin-top: 1px; }

.plugin-hint { margin: 0; font-size: 12px; color: var(--muted-foreground); transition: color 0.4s ease; }

.plugin-advanced {
  padding-top: 12px;
  border-top: 1px solid var(--border);
  transition: border-color 0.4s ease;
}
.plugin-advanced-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--muted-foreground);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: color 0.2s ease;
}
.plugin-advanced-toggle:hover { color: var(--foreground); }
.plugin-advanced-label { flex-shrink: 0; }
.plugin-advanced-right {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.plugin-advanced-status {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.plugin-advanced-source {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
.plugin-advanced-panel-wrap { padding-top: 14px; }
.plugin-advanced-panel { min-width: 0; }
.plugin-debug-setting {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}
.plugin-debug-info {
  flex: 1;
  min-width: 0;
}
.plugin-debug-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.plugin-debug-title {
  font-size: 13px;
  font-weight: 500;
  color: var(--foreground);
  transition: color 0.4s ease;
}
.plugin-debug-help {
  font-size: 13px;
  color: var(--muted-foreground);
  cursor: help;
  transition: color 0.2s ease;
}
.plugin-debug-help:hover { color: var(--foreground); }
.plugin-debug-tip {
  display: block;
  max-width: 240px;
  line-height: 1.55;
}
.plugin-debug-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  margin: 8px 0 0;
  font-size: 11px;
  line-height: 1.5;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
.plugin-debug-source-name {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
  color: var(--foreground);
  transition: color 0.4s ease;
}
.plugin-debug-meta-text { min-width: 0; }
.plugin-debug-hint {
  margin: 6px 0 0;
  font-size: 11px;
  line-height: 1.55;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}
.plugin-debug-error {
  display: flex;
  align-items: flex-start;
  gap: 5px;
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 1.55;
  color: var(--destructive);
  word-break: break-word;
  transition: color 0.4s ease;
}
.plugin-debug-error-icon { flex-shrink: 0; margin-top: 1px; }
.plugin-debug-notice {
  display: flex;
  align-items: flex-start;
  gap: 5px;
  margin: 6px 0 0;
  font-size: 11px;
  line-height: 1.55;
  color: var(--warning);
  transition: color 0.4s ease;
}
.plugin-debug-notice-icon { flex-shrink: 0; margin-top: 1px; }
.plugin-debug-control { flex-shrink: 0; }
.plugin-debug-select-label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.plugin-debug-state {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  padding: 2px 7px;
  border-radius: var(--radius-full);
  corner-shape: round;
  background: color-mix(in srgb, var(--muted-foreground) 12%, transparent);
  color: var(--muted-foreground);
  font-size: 11px;
  font-weight: 500;
  line-height: 1.35;
  white-space: nowrap;
  transition: color 0.4s ease, background-color 0.4s ease;
}
.plugin-debug-state--connected {
  color: var(--success);
  background: color-mix(in srgb, var(--success) 14%, transparent);
}
.plugin-debug-state--permission,
.plugin-debug-state--warning {
  color: var(--warning);
  background: color-mix(in srgb, var(--warning) 14%, transparent);
}
.plugin-debug-state--error {
  color: var(--destructive);
  background: color-mix(in srgb, var(--destructive) 14%, transparent);
}

.plugin-error {
  margin: 0;
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--muted);
  font-size: 12px;
  color: var(--destructive);
  white-space: pre-line;
  word-break: break-all;
  transition: background-color 0.4s ease, border-color 0.4s ease, color 0.4s ease;
}

.plugin-tab-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.plugin-tab-actions {
  display: flex;
  align-items: center;
  flex: none;
  gap: 6px;
}
.plugin-check-update-btn { border-radius: var(--radius-md); }
.plugin-action-error { padding: 12px 24px 0; }
.plugin-tab-count { font-size: 12px; color: var(--muted-foreground); transition: color 0.4s ease; }

.plugin-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.plugin-skeleton {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--card);
  pointer-events: none;
}
.plugin-skeleton-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-width: 0;
}
.plugin-skeleton-head > :last-child {
  margin-left: auto;
}
.plugin-skeleton-ident {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
  padding-top: 1px;
}
.plugin-skeleton-ident .n-skeleton { height: 16px; }
.plugin-skeleton-desc { min-height: 34px; }
.plugin-skeleton-tags {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 22px;
}
@media (width <= 640px) {
  .plugin-grid { grid-template-columns: minmax(0, 1fr); }
}

.plugin-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 42px 24px;
  text-align: center;
}
.plugin-empty-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  margin-bottom: 4px;
  border-radius: var(--radius-full);
  corner-shape: round;
  background: var(--muted);
  color: var(--muted-foreground);
  transition: background-color 0.4s ease, color 0.4s ease;
}
.plugin-empty-icon--error {
  color: var(--destructive);
  background: color-mix(in srgb, var(--destructive) 12%, transparent);
}
.plugin-empty-title { margin: 0; font-size: 14px; font-weight: 600; color: var(--foreground); transition: color 0.4s ease; }
.plugin-empty-desc {
  margin: 0 0 6px;
  max-width: 320px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--muted-foreground);
  transition: color 0.4s ease;
}

.plugin-note { margin: 0; font-size: 12px; line-height: 1.5; color: var(--muted-foreground); transition: color 0.4s ease; }
.plugin-note--error { color: var(--destructive); }
.plugin-note--error .plugin-link { color: var(--destructive); }
</style>
