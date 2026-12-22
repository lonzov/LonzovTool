import './assets/main.css'
import { ViteSSG } from 'vite-ssg'
import { setup } from '@css-render/vue3-ssr'
import {
  NConfigProvider,
  NLayout,
  NLayoutSider,
  NLayoutContent,
  NLayoutHeader,
  NIcon,
  NDrawer,
  NDrawerContent,
  NMenu,
  NScrollbar,
} from 'naive-ui'

import App from './App.vue'
import { routes, setupRouterGuards } from './router'
import { recordFirstOpen } from './composables/useLocalStats.js'
import { setClientUpdateCheck } from './composables/useClientOutdated.js'
import { startSiteDataSync, stopSiteDataSync } from './composables/useSiteData.js'
import { checkForAppUpdate } from './composables/useSWUpdate.js'
import { installSectionSignShortcut } from './composables/useSectionSignShortcut.js'
import { installAnalyticsBridge, reportRouteError, reportVueError } from './utils/analytics.js'
import { initSWVersionReport } from './utils/swVersionReport.js'

// 模块级变量：存储 vite-ssg 创建的 head 实例，供 App.vue 客户端侧绕过
// inject(headSymbol) 直接调用 head.push()（避免 Vite Dev 模式下 @unhead/vue
// 与 @unhead/vue/client 内部 headSymbol 因分包导致符号不一致）
let globalHead = null
export function getGlobalHead() {
  return globalHead
}

/**
 * Naive UI 的 CSS-in-JS 由 @css-render 收集，收集器与 app 实例一一对应。
 * vite-ssg 只从 vite.config.js 的 ssgOptions 读 onPageRendered（写在入口第四个参数里不生效），
 * 入口与配置之间无法直接传值，故在此按 app 登记收集器，由 ssgOptions 取出注入 HTML。
 * 用 WeakMap 而非单个变量：预渲染并发渲染多个路由，共用一份会串页。
 */
globalThis.__ssrCssCollectors = new WeakMap()

export const createApp = ViteSSG(
  App,
  { routes },
  ({ app, router, isClient, head }) => {
    // 捕获 head 实例供 App.vue 客户端侧使用
    if (head) globalHead = head
    // vite-ssg 内部无参 createHead()，unhead 服务端默认注入 htmlAttrs.lang="en"，
    // 预渲染时会把模板的 zh-CN 覆盖掉，这里显式声明语言以压回默认值
    head?.push({ htmlAttrs: { lang: 'zh-CN' } })
    // ---- Naive UI 全局组件注册 ----
    app.component('NConfigProvider', NConfigProvider)
    app.component('NLayout', NLayout)
    app.component('NLayoutSider', NLayoutSider)
    app.component('NLayoutContent', NLayoutContent)
    app.component('NLayoutHeader', NLayoutHeader)
    app.component('NIcon', NIcon)
    app.component('NDrawer', NDrawer)
    app.component('NDrawerContent', NDrawerContent)
    app.component('NMenu', NMenu)
    app.component('NScrollbar', NScrollbar)

    // ---- Naive UI CSS-in-JS 样式收集 ----
    // 只登记收集器，注入由 vite.config.js 的 ssgOptions.onPageRendered 完成
    globalThis.__ssrCssCollectors.set(app, setup(app).collect)

    // ---- 路由守卫 (顶部加载条 + SEO head) ----
    setupRouterGuards(router)

    // ===== 浏览器专属代码 =====
    if (isClient) {
      // 错误上报：Vue 会吞掉组件异常，路由懒加载失败也不会冒泡成未捕获异常，
      // 两者都要手动补；window 级未捕获异常由 Umami 的 data-errors 自动捕获
      installAnalyticsBridge()
      initSWVersionReport()
      app.config.errorHandler = (error, instance, info) => {
        if (import.meta.env.DEV) console.error(error)
        reportVueError(error, instance, info, router.currentRoute.value?.path || '')
      }
      router.onError((error, to) => {
        reportRouteError(error, (to?.fullPath || '').split('?')[0])
      })

      // 接口代次淘汰时复用已有的 SW 更新检查与弹窗链路，不在请求层自己刷新页面
      setClientUpdateCheck(checkForAppUpdate)

      // 站点数据轮询挂在根组件上：应用卸载（HMR/测试环境）与进入 bfcache 时停掉，
      // 从 bfcache 恢复时再启动（startSiteDataSync 可重复调用）
      app.onUnmount(stopSiteDataSync)
      window.addEventListener('pagehide', stopSiteDataSync)
      window.addEventListener('pageshow', (event) => {
        if (event.persisted) startSiteDataSync()
      })

      // 首次打开时间：只记一次，用于本地统计
      recordFirstOpen()

      // 全站 Ctrl+; 插入 §：MC 文本输入高频使用，统一挂在 document 上，换页后依然有效
      app.onUnmount(installSectionSignShortcut())

      // 禁用浏览器自动滚动恢复
      if ('scrollRestoration' in history) {
        history.scrollRestoration = 'manual'
      }

      // SW 离线诊断：若 SW 标记了离线状态，在 mount 前修改 URL 为 /offline
      if (window.__SW_OFFLINE) {
        window.history.replaceState(null, '', '/offline')
      }

      // 移除全屏加载动画
      router.isReady().then(() => {
        const loadingEl = document.getElementById('loading-overlay')
        if (loadingEl) {
          loadingEl.classList.add('hidden')
          setTimeout(() => loadingEl.remove(), 420)
        }
      })
    }
  },
)
