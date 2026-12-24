<script>
import { computed, ref, provide, watch, nextTick, onMounted, onBeforeUnmount, defineAsyncComponent } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useHead } from '@unhead/vue'
import { getGlobalHead } from './main.js'
import { NMessageProvider, NIcon, NTooltip, darkTheme, lightTheme, zhCN, dateZhCN } from 'naive-ui'
import { lightThemeOverrides, darkThemeOverrides } from './theme'
import { ShareAndroid20Regular, Open16Filled } from '@vicons/fluent'
import AppMenu from './components/AppMenu.vue'
import AppButton from './components/ui/AppButton.vue'
import ThemeToggle from './components/ThemeToggle.vue'
import AccountCard from './account/components/AccountCard.vue'
import NotificationsDrawer from './account/components/NotificationsDrawer.vue'
import PrivacyBanner from './components/PrivacyBanner.vue'
import AnnouncementHost from './components/AnnouncementHost.vue'
import ConfirmDialog from './components/ConfirmDialog.vue'
import FeedbackDrawer from './components/FeedbackDrawer.vue'
import FrameBlocked from './components/FrameBlocked.vue'
import { confirmDialog } from './composables/useConfirm'
import { useFeedbackDrawer } from './composables/useFeedbackDrawer.js'
import { useTheme } from './composables/useTheme'
import { useMotion } from './composables/useMotion'
import { useWorkspace, isExternalPath, getExternalUrl, getExternalToolMeta } from './composables/useWorkspace.js'
import { startSiteDataSync } from './composables/useSiteData.js'
import { useSWUpdate } from './composables/useSWUpdate'
import { useOfficialDomainCheck } from './composables/useOfficialDomainCheck'
import { isFrameRestrictedPath, isInIframe } from './utils/framePolicy.js'
import { useHonorGuard } from './composables/useHonorGuard'
import { useMenuSwipe } from './composables/useMenuSwipe.js'
import { markSidebarPageMounted } from './composables/useSidebarSection.js'
import { scrollToTop, cancelScrollToTop } from './utils/scrollToTop.js'
import { scrollToElement } from './utils/scrollToElement.js'
import { resolveToolMeta, resolveDocsMeta, resolveDownloadMeta } from './router'

/* 懒加载：UpdateDialog → markdown-it、ShareModal → html2canvas 体积大且极少打开，
   不静态 import，避免拖入入口 JS。ShareModal 需常驻挂载以响应 show 变化触发海报生成，
   故不能 v-if；其内部 html2canvas 已改为生成时才动态 import。 */
const UpdateDialog = defineAsyncComponent(() => import('./components/UpdateDialog.vue'))
const ShareModal = defineAsyncComponent(() => import('./components/ShareModal.vue'))

export default {
  components: { AppMenu, AppButton, AccountCard, NotificationsDrawer, ThemeToggle, NMessageProvider, PrivacyBanner, AnnouncementHost, UpdateDialog, ShareModal, ConfirmDialog, FeedbackDrawer, FrameBlocked, NIcon, NTooltip },
  setup() {
    const router = useRouter()
    const route = useRoute()
    const { themeMode, setThemeMode, cycleTheme, isDark } = useTheme()
    const { reduceMotion } = useMotion()
    const { initSW } = useSWUpdate()
    const { isUnofficial } = useOfficialDomainCheck()
    // 服务端 XFO 只覆盖文档直出；SPA 内跳转、SW 旧缓存回退时由这里兜底。
    const frameBlocked = computed(() => isFrameRestrictedPath(route.path) && isInIframe())
    useHonorGuard()

    // SSR 期间在组件上下文中设置 SEO head（router.afterEach 中的 useHead 在 SSR 时
    // 不在 Vue 组件上下文中导致 inject 失败，必须在组件 setup 内调用）
    watch(
      () => [route.path, route.meta],
      () => {
        const meta = route.meta || {}
        let title = meta.title
        let description = meta.description
        let keywords = meta.keywords

        // 动态解析工具页 meta
        if (!title && !description && !keywords && route.path.startsWith('/c/')) {
          const toolMeta = resolveToolMeta(route.params.path)
          if (toolMeta) {
            title = toolMeta.title
            description = toolMeta.description
            keywords = toolMeta.keywords
          }
        }

        // 动态解析下载页 meta：快照里没有的 slug（构建后新增）在此兜底
        if (!title && !description && !keywords && route.path.startsWith('/down/')) {
          const downloadMeta = resolveDownloadMeta((route.params.path || '').replace(/\/+$/, ''))
          if (downloadMeta) {
            title = downloadMeta.title
            description = downloadMeta.description
            keywords = downloadMeta.keywords
          }
        }

        // 动态解析站外嵌入页 meta（标题/简介取自 tools.json 对应的站外卡片）
        if (!title && !description && !keywords && route.path.startsWith('/embed/')) {
          const extMeta = getExternalToolMeta(getExternalUrl(route.path))
          if (extMeta) {
            title = `${extMeta.title} - 外部网页 - 小舟工具箱`
            description = `外部网页：${extMeta.description}`
          }
        }

        // 动态解析文档页 meta
        if (!title && !description && !keywords && route.path.startsWith('/docs/') && route.params.docName) {
          const docsMeta = resolveDocsMeta(route.params.docName)
          if (docsMeta) {
            title = docsMeta.title
            description = docsMeta.description
            keywords = docsMeta.keywords
          }
        }

        if (title || description || keywords) {
          const seoTitle = title || '小舟工具箱'
          // 构建 canonical URL（统一带尾部斜杠，与 sitemap 一致）
          const pathname = route.path === '/' ? '/' : route.path.replace(/\/?$/, '/')
          const canonicalUrl = `https://tool.lonzov.top${pathname}`

          const headInput = {
            title: seoTitle,
            meta: [
              // Open Graph
              { property: 'og:title', content: seoTitle },
              ...(description ? [{ property: 'og:description', content: description }] : []),
              { property: 'og:url', content: canonicalUrl },
              { property: 'og:type', content: 'website' },
              { property: 'og:image', content: 'https://tool.lonzov.top/app-icon/ios/512.png' },
              { property: 'og:image:width', content: '512' },
              { property: 'og:image:height', content: '512' },
              // Twitter Card
              { name: 'twitter:card', content: 'summary' },
              { name: 'twitter:title', content: seoTitle },
              ...(description ? [{ name: 'twitter:description', content: description }] : []),
              { name: 'twitter:image', content: 'https://tool.lonzov.top/app-icon/ios/512.png' },
              // itemprop
              { itemprop: 'name', content: seoTitle },
              ...(description ? [{ itemprop: 'description', content: description }] : []),
              { itemprop: 'image', content: 'https://tool.lonzov.top/app-icon/ios/512.png' },
              // Standard SEO
              ...(description ? [{ name: 'description', content: description }] : []),
              ...(keywords ? [{ name: 'keywords', content: keywords }] : []),
            ],
            link: [
              { rel: 'canonical', href: canonicalUrl },
            ],
          }

          // 客户端侧通过全局 head 实例直接 push，绕过 @unhead/vue 的 inject(headSymbol)
          // （Vite Dev 预构建导致符号与 vite-ssg 内部的 /client 入口不一致）
          // SSR 使用 useHead() 确保 vite-ssg head 提取正常工作
          if (typeof window !== 'undefined') {
            // 客户端：使用捕获的全局 head 实例（若尚未初始化则跳过此帧，
            // 等 router.isReady() 触发 watcher 再次执行时 globalHead 已就绪）
            const head = getGlobalHead()
            if (head) {
              head.push(headInput)
            }
          } else {
            useHead(headInput)
          }
        }
      },
      { immediate: true, deep: true },
    )

    // 固定栏只高亮真正属于该路由的入口；未知路由与控制台（使用下半分类栏）返回 null，
    // 避免切页后残留上一页的焦点
    function activeKeyForPath(path) {
      if (path === '/') return 'home'
      if (path.startsWith('/docs')) return 'about'
      if (path.startsWith('/donate')) return 'donate'
      if (path.startsWith('/submit')) return 'submit'
      if (path.startsWith('/c/') || path.startsWith('/embed/')) return 'workspace'
      if (path.startsWith('/settings') || path.startsWith('/changelog')) return 'settings'
      return null
    }

    const activeKey = ref(activeKeyForPath(route.path))
    const showShareModal = ref(false)
    const mobileMenuOpen = ref(false)
    const isMobile = ref(typeof window !== 'undefined' ? window.innerWidth < 771 : false)

    // 触屏右滑开抽屉、左滑关抽屉。生效条件与起手限制都在触发时现取，窗口尺寸变化后无需重新绑定
    useMenuSwipe({
      enabled: () => isMobile.value,
      // 抽屉收起时限定在应用外壳内起手，免得弹层盖着时把抽屉开在它背后；
      // 展开时整屏已由抽屉遮罩接管，不必再限制
      canStart: (target) => mobileMenuOpen.value || !!target.closest('#app'),
      onSwipe: (direction) => {
        mobileMenuOpen.value = direction > 0
      },
    })

    const fakeTitleOpacity = ref(0)
    const fakeTitleTransition = ref('opacity 0.15s ease')
    let pendingCategoryIndex = null // 待处理的分类索引
    const desktopScrollbar = ref(null) // 桌面端 NScrollbar 实例引用
    const sidebarScrollbar = ref(null) // 桌面侧边栏 NScrollbar 实例引用
    const mobileSidebar = ref(null) // 移动端侧边栏 AppMenu 实例引用
    // 侧边栏滚动位置只保留在当前页面生命周期里：切页、开关抽屉都恢复，刷新网页才归零
    let sidebarScrollTop = 0

    function handleSidebarScroll(event) {
      const target = event?.target
      if (target) sidebarScrollTop = target.scrollTop || 0
    }

    function restoreSidebarScroll() {
      const desktop = sidebarScrollbar.value?.scrollbarInstRef?.containerRef
      if (desktop) desktop.scrollTop = sidebarScrollTop
      const mobile = mobileSidebar.value?.$el
      if (mobile) mobile.scrollTop = sidebarScrollTop
    }

    function scheduleSidebarRestore() {
      nextTick(() => {
        restoreSidebarScroll()
        // 抽屉内容可能在过渡动画开始后才挂载，再补一次
        setTimeout(restoreSidebarScroll, 60)
      })
    }

    // 两端都不是 window：桌面端是 NScrollbar 内部容器，移动端因 html/body/#app 均为 height:100%
    // 导致 html 不滚动，溢出全部落在 body 上。浏览器的原生滚动恢复只认 window，两端都碰不到
    function resolveScrollTarget() {
      if (isMobile.value) {
        const node = document.body
        return {
          node,
          getTop: () => node.scrollTop,
          setTop: (top) => {
            node.scrollTop = top
          },
        }
      }
      const node = desktopScrollbar.value?.scrollbarInstRef?.containerRef
      if (!node) return null
      return {
        node,
        getTop: () => node.scrollTop,
        setTop: (top) => {
          node.scrollTop = top
        },
      }
    }

    function smoothScrollToTop() {
      const target = resolveScrollTarget()
      if (target) scrollToTop(target)
    }

    // 用于存储首页 HomeView 的 triggerDimEffect 方法
    const homeViewMethods = ref(null)

    // 提供注册方法供 HomeView 调用
    function registerHomeView(methods) {
      homeViewMethods.value = methods
    }

    // 触发分类视线引导效果
    function triggerCategoryDimEffect(index) {
      if (homeViewMethods.value && homeViewMethods.value.triggerDimEffect) {
        homeViewMethods.value.triggerDimEffect(index)
      }
    }

    // 清空首页搜索
    function clearHomeSearch() {
      if (homeViewMethods.value && homeViewMethods.value.clearSearch) {
        homeViewMethods.value.clearSearch()
      }
    }

    provide('registerHomeView', registerHomeView)
    provide('triggerCategoryDimEffect', triggerCategoryDimEffect)
    provide('clearHomeSearch', clearHomeSearch)

    // 监听侧边栏打开状态，控制假标题透明度
    watch(mobileMenuOpen, (newVal) => {
      if (newVal) {
        // 打开时：延迟 0.109s 后从 0 变为 1
        fakeTitleOpacity.value = 0
        setTimeout(() => {
          fakeTitleOpacity.value = 1
        }, 109)
        scheduleSidebarRestore()
      } else {
        // 关闭时：立即从 1 变为 0
        fakeTitleOpacity.value = 0
      }
    })

    function handleResize() {
      isMobile.value = window.innerWidth < 771
      if (!isMobile.value) {
        mobileMenuOpen.value = false
      }
      scheduleSidebarRestore()
    }

    async function handleMenuNavigate(key) {
      // 清空首页搜索（当点击侧边栏任意内容时）
      clearHomeSearch()

      if (key === 'home') {
        if (router.currentRoute.value.path !== '/') {
          router.push('/')
        } else {
          // 已在首页，无路由变化，手动触发平滑滚动
          smoothScrollToTop()
        }
        activeKey.value = 'home'
        return
      }
      if (key === 'about') {
        router.push('/docs')
        activeKey.value = 'about'
        return
      }
      if (key === 'submit') {
        router.push('/submit')
        activeKey.value = 'submit'
        return
      }
      if (key === 'donate') {
        router.push('/donate')
        activeKey.value = 'donate'
        return
      }
      if (key === 'settings') {
        goSettings()
        activeKey.value = 'settings'
        return
      }
      if (key === 'workspace') {
        // 检查是否有已打开的标签页，并读取存储的活跃标签路径
        const { hasTabs, activeTab } = useWorkspace()
        if (!hasTabs()) {
          await confirmDialog({
            title: '无法进入工作站',
            message: '请至少先打开一个工具页面（从首页点击工具卡片）',
            confirmText: '知道了',
            showCancel: false,
          })
          return
        }
        // 以本地存储的活跃标签为准，前往对应路径（站外标签路径本身即完整路由）
        const targetPath = activeTab.value || '/c/qjzh'
        const fullPath = isExternalPath(targetPath)
          ? targetPath
          : '/c/' + (targetPath === '/c/' ? '' : targetPath.replace(/^\/c\//, ''))
        router.push(fullPath)
        activeKey.value = 'workspace'
        return
      }
      if (key && key.startsWith('category-')) {
        const index = parseInt(key.replace('category-', ''))

        // 如果不在首页，先导航到首页，等渲染完成后再触发效果
        if (router.currentRoute.value.path !== '/') {
          pendingCategoryIndex = index
          router.push('/')
          activeKey.value = 'home'
        } else {
          // 已经在首页，直接调用 HomeView 的方法触发效果
          triggerCategoryDimEffect(index)
          scrollToCategory(index)
        }
      }
      if (mobileMenuOpen.value) {
        mobileMenuOpen.value = false
      }
    }

    function scrollToCategory(index) {
      // 若回顶动画还没结束，先掐掉，避免两段滚动互相覆盖
      cancelScrollToTop()

      // 目标分类的 DOM 不保证此刻已就位：跨页跳转时新页要等换页挂载完才出现，
      // 而减少动态效果下外层延时是 0，写死一个固定时长会在慢机器上滚到空处。
      // 所以等元素真的出现再滚，最多重试约 1 秒。
      let retries = 20
      const scrollWhenReady = () => {
        const target = document.querySelectorAll('.tool-category')[index]
        if (!target) {
          if (retries-- > 0) setTimeout(scrollWhenReady, 50)
          return
        }
        // 移动端 Chrome 的 scrollIntoView({ behavior: 'smooth' }) 存在 Bug：
        // 第一次调用后浏览器内部会标记元素"已滚动到"，后续对同一/相邻元素的滚动会被忽略。
        // scrollToElement 内部以临时 tabindex + focus({ preventScroll: true }) 重置该状态机
        scrollToElement(target, {
          marginTop: isMobile.value ? 80 : 24,
          behavior: reduceMotion.value ? 'auto' : 'smooth',
          focusReset: isMobile.value,
        })
      }
      setTimeout(scrollWhenReady, 100)
    }

    function goSettings() {
      router.push('/settings')
      if (mobileMenuOpen.value) {
        mobileMenuOpen.value = false
      }
    }

    const { openFeedbackDrawer } = useFeedbackDrawer()

    // 反馈抽屉盖在移动端菜单抽屉之上，先把菜单收起，免得它留在抽屉背后
    function handleMenuFeedback() {
      openFeedbackDrawer()
      if (mobileMenuOpen.value) {
        mobileMenuOpen.value = false
      }
    }

    // 分类栏选中项（文档目录、工作站标签页等）由页面自己处理，此处只收起移动端抽屉
    function handleMenuSection() {
      if (mobileMenuOpen.value) {
        mobileMenuOpen.value = false
      }
    }

    // 页面挂载完成即换页过渡结束，侧边栏据此决定是否可以换掉沿用的分类栏（见 useSidebarSection）
    function handlePageMounted() {
      markSidebarPageMounted(router.currentRoute.value.path)
    }

    function handleRouteChange() {
      const path = router.currentRoute.value.path
      activeKey.value = activeKeyForPath(path)
      // 等新页面 DOM 更新完再回顶：立即滚会让用户看到"旧页面一边滚动一边被换掉"。
      // 侧边栏滚动位置不受路由影响，重绘后恢复原位置。
      nextTick(() => {
        smoothScrollToTop()
        restoreSidebarScroll()
      })

      if (path === '/' && pendingCategoryIndex !== null) {
        const index = pendingCategoryIndex
        pendingCategoryIndex = null
        // 等回顶动画走完再滚向目标分类，否则两段滚动互相打架。
        // 减少动态效果下回顶是瞬间到位的，不必再等
        setTimeout(() => {
          triggerCategoryDimEffect(index)
          scrollToCategory(index)
        }, reduceMotion.value ? 0 : 450)
      }
    }

    router.afterEach(handleRouteChange)
    onBeforeUnmount(cancelScrollToTop)
    // 站点动态数据的运行时刷新。必须挂载后发起，不能在 setup 顶层（见 useSiteData 的说明）
    onMounted(() => {
      startSiteDataSync()
      scheduleSidebarRestore()
    })

    const isHome = computed(() => router.currentRoute.value.path === '/')
    const isWorkspaceRoute = computed(() =>
      router.currentRoute.value.path.startsWith('/c/') || router.currentRoute.value.path.startsWith('/embed/'))
    // 追踪上一条路由是否为工作站，用于判断是否跳过页面切换动画
    let _prevIsWorkspace = false
    router.afterEach((to) => {
      _prevIsWorkspace = to.path.startsWith('/c/') || to.path.startsWith('/embed/')
    })
    // 跳过切页动画：工作站内部切换本来就跳（省一次整屏位移），
    // 开了减少动态效果则一律跳
    const skipPageTransition = computed(
      () => reduceMotion.value || (_prevIsWorkspace && isWorkspaceRoute.value),
    )
    // 账号相关页面在交互上属于同一条流程：登录与注册只是页签切换，
    // 流程内部不参与切页动画；但从其他页面进入/离开账号页时仍应保留切页动画，
    // 因此这里记录上一条路径，只在“上一条也是账号页”时跳过 Transition。
    const AUTH_ROUTE_PATHS = ['/login', '/forgot']
    const isAuthPath = (path) => AUTH_ROUTE_PATHS.includes(path)
    let _prevPath = router.currentRoute.value.path
    router.beforeEach(() => {
      _prevPath = router.currentRoute.value.path
    })
    const isAuthRoute = computed(() => isAuthPath(router.currentRoute.value.path))
    const skipAuthTransition = computed(
      () => isAuthRoute.value && isAuthPath(_prevPath),
    )
    const pageTransitionName = computed(() =>
      skipPageTransition.value || skipAuthTransition.value ? '' : 'page',
    )
    const pageViewKey = computed(() => {
      if (isAuthRoute.value) return router.currentRoute.value.path
      return isWorkspaceRoute.value ? 'workspace' : router.currentRoute.value.fullPath
    })

    return {
      themeMode,
      setThemeMode,
      cycleTheme,
      isDark,
      lightThemeOverrides,
      darkThemeOverrides,
      darkTheme,
      lightTheme,
      /* 日期面板的月份 / 星期 / 按钮文案取自这里，缺了就是英文 */
      zhCN,
      dateZhCN,
      activeKey,
      showShareModal,
      mobileMenuOpen,
      isMobile,
      fakeTitleOpacity,
      fakeTitleTransition,
      desktopScrollbar,
      sidebarScrollbar,
      mobileSidebar,
      handleSidebarScroll,
      isHome,
      isWorkspaceRoute,
      skipPageTransition,
      pageTransitionName,
      pageViewKey,
      isUnofficial,
      frameBlocked,
      handleResize,
      handleMenuNavigate,
      handleMenuFeedback,
      handleMenuSection,
      handlePageMounted,
      goSettings,
      ShareIcon: ShareAndroid20Regular,
      OfficialOpenIcon: Open16Filled,
      initSW,
    }
  },
  mounted() {
    window.addEventListener('resize', this.handleResize)
    this.observeTheme()
    this.initSW()
  },
  beforeUnmount() {
    window.removeEventListener('resize', this.handleResize)
    if (this.themeObserver) {
      this.themeObserver.disconnect()
    }
  },
  methods: {
    observeTheme() {
      this.themeObserver = new MutationObserver(() => {
        this.isDark = document.documentElement.getAttribute('data-theme') === 'dark'
      })
      this.themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme'],
      })
    },
  },
}
</script>

<template>
  <NConfigProvider
    :theme="isDark ? darkTheme : lightTheme"
    :theme-overrides="isDark ? darkThemeOverrides : lightThemeOverrides"
    :locale="zhCN"
    :date-locale="dateZhCN"
  >
    <NMessageProvider>
    <FrameBlocked v-if="frameBlocked" />
    <template v-else>
    <!-- 桌面端 -->
    <div v-if="!isMobile" class="app-shell app-shell--desktop" style="height: 100vh; display: flex">
      <NLayout has-sider style="flex: 1; height: 100%">
        <NLayoutSider
          :bordered="false"
          collapse-mode="width"
          :collapsed-width="64"
          :width="200"
          :style="{
            height: '100%',
            position: 'relative',
            display: 'flex',
            flexDirection: 'column',
            background: 'var(--background)',
            borderRight: '1px solid var(--border-strong)',
          }"
          :content-style="{
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          }"
        >
          <button
            type="button"
            class="app-title-home"
            :style="{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '28px 16px 16px 16px',
              fontWeight: 'bold',
              fontSize: '18px',
              color: 'var(--foreground)',
              gap: '8px',
            }"
            @click="handleMenuNavigate('home')"
          >
            <img src="/favicon.ico" alt="logo" :style="{ width: '20px', height: '20px', filter: isDark ? 'invert(1)' : '' }" />
            <span>小舟工具箱</span>
          </button>
          <div
            :style="{
              height: '1px',
              background: 'var(--border-strong)',
              width: '80%',
              margin: '0 auto 0px auto',
            }"
          ></div>
          <NScrollbar
            ref="sidebarScrollbar"
            class="app-scrollbar"
            :style="{ flex: 1, minHeight: 0 }"
            @scroll="handleSidebarScroll"
          >
            <AppMenu
              v-model:value="activeKey"
              @navigate="handleMenuNavigate"
              @feedback="handleMenuFeedback"
              @section="handleMenuSection"
            />
          </NScrollbar>
          <div
            :style="{
              flexShrink: 0,
              padding: '0 14px 16px 14px',
              background: 'var(--background)',
            }"
          >
            <div
              :style="{
                height: '1px',
                background: 'var(--border-strong)',
                width: '80%',
                margin: '0 auto 16px auto',
              }"
            ></div>
            <div class="sidebar-tools">
              <ThemeToggle
                class="sidebar-theme"
                fluid
                :mode="themeMode"
                @update:mode="setThemeMode"
              />
              <button
                type="button"
                class="sidebar-share"
                aria-label="分享"
                title="分享"
                @click="showShareModal = true"
              >
                <NIcon :component="ShareIcon" :size="18" />
              </button>
            </div>
            <AccountCard />
          </div>
        </NLayoutSider>

        <NLayoutContent style="height: 100%; background: var(--background)">
          <NScrollbar ref="desktopScrollbar" class="app-scrollbar" :style="{ height: '100%' }">
            <div style="padding: 12px 24px 24px; scrollMarginTop: 56px">
              <div style="max-width: 1200px; margin: 0 auto">
                <!-- 非官方站点红色横幅：置于主内容区域顶部，不可关闭（no-close） -->
                <div v-if="isUnofficial" class="unofficial-domain-banner">你正在访问的是非<a
      class="official-link"
      href="https://tool.lonzov.top"
      target="_blank"
      rel="noopener noreferrer"
    >官方站点<NIcon :component="OfficialOpenIcon" :size="14" /></a>，请留意信息安全</div>
                <RouterView v-slot="{ Component }">
                  <Transition :name="pageTransitionName" mode="out-in">
                    <KeepAlive :include="['HomeView']">
                      <component
                        :is="Component"
                        :key="pageViewKey"
                        @vue:mounted="handlePageMounted"
                      />
                    </KeepAlive>
                  </Transition>
                </RouterView>
              </div>
            </div>
          </NScrollbar>
        </NLayoutContent>
      </NLayout>
    </div>

    <!-- 移动端 -->
    <div
      v-else
      class="app-shell app-shell--mobile"
      :style="{ minHeight: '100vh', background: 'var(--background)', transition: 'background-color 0.3s cubic-bezier(.4, 0, .2, 1)' }"
    >
      <NLayoutHeader
        :style="{
          display: 'flex',
          alignItems: 'center',
          padding: '0 16px',
          height: '56px',
          background: 'var(--glass-background)',
          backdropFilter: 'blur(18px)',
          WebkitBackdropFilter: 'blur(18px)',
          borderBottom: '1px solid var(--glass-border)',
          position: 'sticky',
          top: 0,
          zIndex: 1000,
        }"
      >
        <div style="width: 53px; height: 40px; margin-right: 8px; flex-shrink: 0"></div>
        <button
          type="button"
          class="app-title-home"
          :style="{
            fontWeight: 'bold',
            fontSize: '18px',
            flex: 1,
            textAlign: 'center',
            color: 'var(--foreground)',
          }"
          @click="handleMenuNavigate('home')"
          >小舟工具箱</button
        >
          <NTooltip placement="bottom">
            <template #trigger>
              <button
                type="button"
                aria-label="分享"
                :style="{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: '40px',
                  height: '40px',
                  border: 'none',
                  background: 'transparent',
                  cursor: 'pointer',
                }"
                @click="showShareModal = true"
              >
                <NIcon :component="ShareIcon" :size="20" :color="'var(--muted-foreground)'" />
              </button>
            </template>
            分享
          </NTooltip>
          <ThemeToggle :mode="themeMode" variant="cycle" :size="32" @click="cycleTheme" />
      </NLayoutHeader>

      <button
        class="mobile-menu-button"
        :class="{ 'is-open': mobileMenuOpen }"
        @click="mobileMenuOpen = !mobileMenuOpen"
        type="button"
        aria-label="打开菜单"
      >
        <span class="burger">
          <span></span>
          <span></span>
          <span></span>
        </span>
      </button>

      <div style="padding: 12px 16px 24px">
        <!-- 非官方站点红色横幅：置于主内容区域顶部，不可关闭（no-close） -->
        <div v-if="isUnofficial" class="unofficial-domain-banner">你正在访问的是非<a
      class="official-link"
      href="https://tool.lonzov.top"
      target="_blank"
      rel="noopener noreferrer"
    >官方站点<NIcon :component="OfficialOpenIcon" :size="14" /></a>，请留意信息安全</div>
        <RouterView v-slot="{ Component }">
          <Transition :name="pageTransitionName" mode="out-in">
            <KeepAlive :include="['HomeView']">
              <component
                :is="Component"
                :key="pageViewKey"
                @vue:mounted="handlePageMounted"
              />
            </KeepAlive>
          </Transition>
        </RouterView>
      </div>

      <NDrawer
        v-model:show="mobileMenuOpen"
        placement="left"
        :width="220"
        :z-index="1900"
        :mask-closable="true"
        :style="{ background: 'var(--background)', boxShadow: 'var(--shadow-drawer)' }"
      >
        <NDrawerContent style="height: 100%; display: flex; flex-direction: column; padding: 0">
          <div
            style="
              height: 100%;
              box-sizing: border-box;
              display: flex;
              flex-direction: column;
              position: relative;
            "
          >
            <!-- 假标题（在下方，绝对定位） -->
            <div
              :style="{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100vw',
                height: '56px',
                overflow: 'hidden',
                zIndex: 0,
                transform: 'translateX(-18px)',
                opacity: fakeTitleOpacity,
                transition: fakeTitleTransition,
              }"
            >
              <div
                :style="{
                  width: '100vw',
                  height: '56px',
                  display: 'flex',
                  alignItems: 'center',
                  padding: '0 16px',
                  boxSizing: 'border-box',
                }"
              >
                <div style="width: 53px; height: 40px; margin-right: 8px; flex-shrink: 0"></div>
                <span
                  :style="{
                    fontWeight: 'bold',
                    fontSize: '18px',
                    flex: 1,
                    textAlign: 'center',
                    color: 'var(--foreground)',
                    whiteSpace: 'nowrap',
                  }"
                  >小舟工具箱</span
                >
              </div>
            </div>
            <!-- 假标题栏（在上方，半透明+毛玻璃，HTML后出现所以在上层） -->
            <div
              :style="{
                height: '56px',
                flexShrink: 0,
                position: 'relative',
                zIndex: 1,
                background: 'var(--glass-background)',
                backdropFilter: 'blur(8px)',
                WebkitBackdropFilter: 'blur(8px)',
                borderBottom: '1px solid var(--glass-border)',
              }"
            ></div>
            <AppMenu
              ref="mobileSidebar"
              v-model:value="activeKey"
              @update:value="mobileMenuOpen = false"
              @navigate="handleMenuNavigate"
              @feedback="handleMenuFeedback"
              @section="handleMenuSection"
              style="flex: 1; overflow-y: auto"
              @scroll="handleSidebarScroll"
            />
            <div :style="{ padding: '0 14px 16px 14px', background: 'var(--background)' }">
              <div
                :style="{
                  height: '1px',
                  background: 'var(--border-strong)',
                  width: '80%',
                  margin: '0 auto 16px auto',
                }"
              ></div>
              <div class="sidebar-tools">
                <ThemeToggle
                  class="sidebar-theme"
                  fluid
                  :mode="themeMode"
                  @update:mode="setThemeMode"
                />
                <button
                  type="button"
                  class="sidebar-share"
                  aria-label="分享"
                  title="分享"
                  @click="showShareModal = true"
                >
                  <NIcon :component="ShareIcon" :size="18" />
                </button>
              </div>
              <AccountCard :active="mobileMenuOpen" @select="mobileMenuOpen = false" />
            </div>
          </div>
        </NDrawerContent>
      </NDrawer>
    </div>
    <PrivacyBanner />
    <AnnouncementHost />
    <FeedbackDrawer />
    <NotificationsDrawer />
    <UpdateDialog />
    <ConfirmDialog />
    <ShareModal v-model:show="showShareModal" />
    </template>
    </NMessageProvider>
  </NConfigProvider>
</template>

<style>
/* ===== 外壳可用高度 =====
   内容区上下留白之外的视口高度，供需要整屏不滚动的页面直接取用，
   免得各处再按外壳自己的边距算一遍。桌面壳是 12 + 24，移动壳还要多扣顶部 56px 的站点头 */
.app-shell--desktop {
  --shell-content-height: calc(100vh - 36px);
}
.app-shell--mobile {
  --shell-content-height: calc(100dvh - 92px);
}

/* NScrollbar 的滚动内容层原本是透明的，页面底色只铺在外层 NLayoutContent 上。
   Chromium 的 LCD 文字合成策略不会为这种透明滚动内容建立独立滚动层，悬停滑轨每次滚动
   更新 top/height 时会带动整块内容重绘。把底色铺到内容层，让主内容与侧栏各自进入
   合成滚动层，视觉不变，滚动时只重绘滑轨自身。 */
.app-scrollbar .n-scrollbar-content {
  background-color: var(--background);
}

/* ===== 非官方站点横幅（样式参考 index.html 中的 .loading-timeout-banner）===== */
.unofficial-domain-banner {
  background: var(--destructive);
  color: var(--destructive-foreground);
  padding: 10px 16px;
  text-align: center;
  font-size: 13px;
  font-weight: 500;
  letter-spacing: 0.5px;
  border-radius: var(--radius-sm);
  margin-bottom: 16px;
}

.unofficial-domain-banner .official-link {
  color: var(--destructive-foreground);
  text-decoration: underline;
  text-decoration-color: color-mix(in srgb, currentColor 75%, transparent);
  display: inline-flex;
  align-items: center;
  gap: 2px;
  vertical-align: middle;
}

.unofficial-domain-banner .official-link:hover {
  opacity: 0.85;
}
/* ===== 站点标题：桌面侧边栏与移动端顶栏，点击返回首页 ===== */
.app-title-home {
  border: none;
  background: transparent;
  font: inherit;
  padding: 0;
  cursor: pointer;
}

/* ===== 侧边栏底部：主题与分享一行，账号卡片常驻最下 =====
   两者都在滚动区之外，菜单再长也不会把账号入口挤出视口 */
.sidebar-tools {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}

/* 三段开关占满分享按钮之外的空间，三段等宽 */
.sidebar-theme {
  flex: 1;
  min-width: 0;
}

/* 分享按钮与分段开关同高同底，仅宽度不同 */
.sidebar-share {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-full);
  corner-shape: round;
  background: transparent;
  color: var(--muted-foreground);
  cursor: pointer;
  transition: background-color 0.4s ease, border-color 0.4s ease, color 0.2s ease;
}

.sidebar-share:hover {
  color: var(--foreground);
}

.sidebar-share:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
}

.mobile-menu-button {
  position: fixed !important;
  top: 12px !important;
  left: 17px !important;
  /* 层级：高于移动端菜单抽屉(1900)，低于 Naive 弹层(2000 起自动递增)，
     保证模态框遮罩能盖住汉堡，而打开菜单时 X 仍悬浮可见 */
  z-index: 1950 !important;
  width: 32px;
  height: 32px;
  border: none;
  background: transparent;
  cursor: pointer;
  padding: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}

.burger {
  position: relative;
  width: 64px;
  height: 27px;
  transform: scale(0.5);
  transform-origin: center center;
}

.burger span {
  display: block;
  position: absolute;
  height: 4px;
  width: 100%;
  background: var(--muted-foreground);
  border-radius: var(--radius-full);
  corner-shape: round;
  opacity: 1;
  left: 0;
  transform: rotate(0deg);
  transition: .25s ease-in-out;
}

.burger span:nth-of-type(1) {
  top: 0px;
  transform-origin: left center;
}

.burger span:nth-of-type(2) {
  top: 50%;
  transform: translateY(-50%);
  transform-origin: left center;
  width: 120%;
}

.burger span:nth-of-type(3) {
  top: 100%;
  transform-origin: left center;
  transform: translateY(-100%);
  width: 80%;
}

.mobile-menu-button.is-open .burger span:nth-of-type(1) {
  transform: rotate(45deg);
  top: -1px;
  left: 5px;
}

.mobile-menu-button.is-open .burger span:nth-of-type(2) {
  width: 0%;
  opacity: 0;
  width: 100%;
}

.mobile-menu-button.is-open .burger span:nth-of-type(3) {
  transform: rotate(-45deg);
  top: 22px;
  left: 5px;
  width: 100%;
}

.n-drawer-mask {
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
  background-color: var(--mask) !important;
  transition: background-color 0.3s ease;
}

.n-drawer-body-content-wrapper {
  padding: 0 !important;
  overflow-x: hidden !important;
}

.n-layout-sider,
.n-drawer {
  user-select: none !important;
  -webkit-user-select: none !important;
  -moz-user-select: none !important;
  -ms-user-select: none !important;
}

/* ===== 页面切换动画 ===== */

@keyframes page-enter {
  from {
    opacity: 0;
    transform: translateY(100px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes page-leave {
  from {
    opacity: 1;
    transform: translateY(0);
  }
  to {
    opacity: 0;
    transform: translateY(100px);
  }
}

.page-enter-active {
  animation: page-enter 0.3s ease !important;
}

.page-leave-active {
  animation: page-leave 0.3s ease !important;
}
</style>
