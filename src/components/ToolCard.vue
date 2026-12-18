<script>
import { h, ref, Transition } from 'vue'
import { useRouter } from 'vue-router'
import { NHighlight, NIcon } from 'naive-ui'
import { Star24Filled } from '@vicons/fluent'
import { getToolIcon } from '../config/categoryIcons'
import { useWorkspace, externalTabPath } from '../composables/useWorkspace.js'
import { useWorkspaceSettings } from '../composables/useWorkspaceSettings.js'
import { attachThemeParams } from '../composables/useUrlTheme.js'
import { useMouseGlow } from '../composables/useMouseGlow.js'
import { useLocalStats } from '../composables/useLocalStats.js'
import { favoriteKeyOf, useFavorites } from '../composables/useFavorites.js'
import { openCardContextMenu } from '../composables/useCardContextMenu.js'

// 站外嵌入开关（模块级共享 ref，render 的 onClick 闭包可直接读取）
const { embedEnabled } = useWorkspaceSettings()

const LONG_PRESS_MS = 500
// 手指轻微抖动不算滑动，超过这个距离才取消长按
const LONG_PRESS_CANCEL_DISTANCE = 8

export default {
  components: {
    NHighlight,
    NIcon,
  },
  props: {
    title: {
      type: String,
      required: true,
    },
    description: {
      type: String,
      required: true,
    },
    logo: {
      type: String,
      default: '',
    },
    link: {
      type: String,
      default: '',
    },
    toolId: {
      type: String,
      default: '',
    },
    openInNewTab: {
      type: Boolean,
      default: false,
    },
    searchPatterns: {
      type: Array,
      default: () => [],
    },
    // 仅首页网格开启；其它页面复用本组件时保留浏览器原生右键行为
    contextMenu: {
      type: Boolean,
      default: false,
    },
  },
  setup() {
    const router = useRouter()
    const { openTab } = useWorkspace()
    const { registerGlow } = useMouseGlow()
    const { countNavClick } = useLocalStats()
    const { isFavorite } = useFavorites()

    const imageError = ref(false)
    const imageLoaded = ref(false)
    const isLoading = ref(false)
    const isInViewport = ref(false)
    const retryCount = ref(0)
    const imgKey = ref(0)

    // 高光注册由 composable 统一批量刷新；KeepAlive 失活与卸载时都要注销，
    // 避免离开首页后仍每帧计算卡片位置。根节点会在 div / a 之间切换，换节点时也要迁移。
    let glowActive = false
    let glowCleanup = null
    let glowEl = null

    const detachGlow = () => {
      glowActive = false
      if (glowCleanup) glowCleanup()
      glowCleanup = null
      glowEl = null
    }

    const attachGlow = (el) => {
      glowActive = true
      if (!el || el === glowEl) return
      if (glowCleanup) glowCleanup()
      glowEl = el
      glowCleanup = registerGlow(el)
    }

    // 失活期间 IntersectionObserver 等仍会触发重渲染，updated 里不能把已注销的目标重新挂上
    const refreshGlow = (el) => {
      if (!glowActive || !el || el === glowEl) return
      if (glowCleanup) glowCleanup()
      glowEl = el
      glowCleanup = registerGlow(el)
    }

    return {
      imageError,
      imageLoaded,
      isLoading,
      isInViewport,
      retryCount,
      imgKey,
      openTab,
      router,
      attachGlow,
      refreshGlow,
      detachGlow,
      isFavorite,
      countNavClick,
    }
  },
  data() {
    return {
      containerId: `logo-${Math.random().toString(36).substr(2, 9)}`,
      observer: null,
      longPressTimer: null,
      longPressed: false,
      longPressStart: null,
      lastTouchAt: 0,
    }
  },
  computed: {
    favoriteKey() {
      return favoriteKeyOf({ toolId: this.toolId, link: this.link, title: this.title })
    },
    favoriteActive() {
      return this.isFavorite(this.favoriteKey)
    },
  },
  mounted() {
    this.initIntersectionObserver()
    this.checkViewport()
    this.attachGlow(this.$el)
  },
  activated() {
    this.attachGlow(this.$el)
  },
  deactivated() {
    this.detachGlow()
  },
  updated() {
    // link 在空 / 非空之间变化时根节点会在 <div> 与 <a> 之间切换，高光目标要跟到新节点
    this.refreshGlow(this.$el)
  },
  beforeUnmount() {
    if (this.observer) {
      this.observer.disconnect()
    }
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.detachGlow()
  },
  methods: {
    initIntersectionObserver() {
      // 视口 + 下方一行（约 86px）
      const rootMargin = '0px 0px 86px 0px'

      this.observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            this.isInViewport = entry.isIntersecting
          })
        },
        {
          rootMargin,
          threshold: 0,
        },
      )

      // 等待 DOM 渲染后观察元素
      this.$nextTick(() => {
        const el = document.getElementById(this.containerId)
        if (el && this.observer) {
          this.observer.observe(el)
        }
      })
    },
    checkViewport() {
      const el = document.getElementById(this.containerId)
      if (el) {
        const rect = el.getBoundingClientRect()
        const viewportHeight = window.innerHeight
        const threshold = viewportHeight + 86
        this.isInViewport = rect.top < threshold
      }
    },
    retryLoad() {
      if (this.retryTimer) clearTimeout(this.retryTimer)

      const delay = this.retryCount === 0 ? 0 : this.retryCount === 1 ? 1000 : -1
      if (delay < 0) {
        this.imageError = true
        this.isLoading = false
        return
      }

      this.retryTimer = setTimeout(() => {
        this.retryCount++
        this.isLoading = true
        this.imageError = false
        this.imageLoaded = false
        this.imgKey++
      }, delay)
    },
    handleImageLoad() {
      this.imageLoaded = true
      this.imageError = false
      this.isLoading = false
      this.retryCount = 0
      if (this.retryTimer) clearTimeout(this.retryTimer)
    },
    handleImageError() {
      if (this.retryCount < 2) {
        this.retryLoad()
      } else {
        this.imageError = true
        this.isLoading = false
        this.retryCount = 0
      }
    },
    openMenu(x, y) {
      const rect = this.$el.getBoundingClientRect()
      // 键盘唤起菜单（菜单键）时 event 坐标是 0，落到卡片左上角附近
      openCardContextMenu({
        x: x || rect.left + 12,
        y: y || rect.top + 12,
        card: {
          toolId: this.toolId,
          title: this.title,
          link: this.link,
          openInNewTab: this.openInNewTab,
        },
      })
    },
    clearLongPress() {
      if (this.longPressTimer) {
        clearTimeout(this.longPressTimer)
        this.longPressTimer = null
      }
    },
    handleContextMenu(e) {
      if (!this.contextMenu) return
      // 按住修饰键时交回浏览器，保留"图片另存为"这类原生菜单项
      if (e.shiftKey || e.ctrlKey || e.altKey) return
      e.preventDefault()
      // 触屏长按也可能原生抛出 contextmenu：停掉自己的定时器，避免重复弹出
      if (Date.now() - this.lastTouchAt < 1500) {
        this.clearLongPress()
        this.longPressed = true
      }
      this.openMenu(e.clientX, e.clientY)
    },
    handleTouchStart(e) {
      if (!this.contextMenu) return
      const touch = e.touches[0]
      if (!touch) return
      this.lastTouchAt = Date.now()
      this.longPressStart = { x: touch.clientX, y: touch.clientY }
      this.longPressed = false
      this.clearLongPress()
      this.longPressTimer = setTimeout(() => {
        this.longPressTimer = null
        this.longPressed = true
        this.openMenu(this.longPressStart.x, this.longPressStart.y)
      }, LONG_PRESS_MS)
    },
    handleTouchMove(e) {
      if (!this.longPressTimer) return
      const touch = e.touches[0]
      if (!touch) return
      const dx = touch.clientX - this.longPressStart.x
      const dy = touch.clientY - this.longPressStart.y
      if (dx * dx + dy * dy > LONG_PRESS_CANCEL_DISTANCE * LONG_PRESS_CANCEL_DISTANCE) {
        this.clearLongPress()
      }
    },
    handleTouchEnd() {
      this.clearLongPress()
      if (this.longPressed) {
        // 长按松手后浏览器会补一次 click，click 紧跟 touchend 触发，延后再清标记避免误吞
        setTimeout(() => {
          this.longPressed = false
        }, 350)
      }
    },
    getIconComponent(name) {
      return getToolIcon(name)
    },
  },
  watch: {
    logo() {
      // logo 变化时重置状态
      this.imageError = false
      this.imageLoaded = false
      this.isLoading = false
      this.retryCount = 0
      this.checkViewport()
    },
  },
  render() {
    // logo 以 / 、http 、blob: 或 data: 开头视为图片来源，否则视为图标名（图标统一白底黑 logo）。
    // blob: / data: 是本地预览用的临时地址，同样属于图片，不能落进图标名分支。
    const isIconLogo =
      !!this.logo &&
      !this.logo.startsWith('/') &&
      !/^(https?:|blob:|data:)/i.test(this.logo)
    // 外链 logo：不携带 Referer，且不带 crossorigin（避免触发 CORS 校验导致加载失败）
    const isExternalLogo = /^https?:/i.test(this.logo)
    const iconComp = isIconLogo ? this.getIconComponent(this.logo) : null
    const hasLogo = !!this.logo
    const shouldLoad = hasLogo && !isIconLogo && this.isInViewport && !this.imageError
    const showImage = hasLogo && !isIconLogo && this.imageLoaded && !this.imageError
    const showError = hasLogo && !isIconLogo && this.imageError
    const showSkeleton = hasLogo && !isIconLogo && !this.imageLoaded && !this.imageError

    // 渐变骨架屏：以 --muted 为底，向 --foreground 方向偏一点，两套主题自动反向
    const skeletonGradient =
      'linear-gradient(120deg, var(--muted) 0%, color-mix(in srgb, var(--muted) 88%, var(--foreground)) 100%)'

    const isInternal = this.link.startsWith('/') && this.link !== '/'
    // 由卡片数据标记为始终在浏览器新标签页打开
    const alwaysNewTab = this.openInNewTab

    // 其余静态样式都在 scoped 的 .tool-card 里，这里只留随数据变的部分
    const cardStyle = {
      cursor: this.link ? 'pointer' : 'default',
    }

    return h(
      this.link ? 'a' : 'div',
      {
        class: 'tool-card glow-border',
        style: cardStyle,
        onContextmenu: (e) => this.handleContextMenu(e),
        onTouchstart: (e) => this.handleTouchStart(e),
        onTouchend: () => this.handleTouchEnd(),
        onTouchmove: (e) => this.handleTouchMove(e),
        ...(this.link ? {
          href: isInternal ? this.link : attachThemeParams(this.link),
          target: alwaysNewTab || !isInternal ? '_blank' : '',
          rel: alwaysNewTab || !isInternal ? 'noopener' : '',
          referrerpolicy: alwaysNewTab || !isInternal ? 'origin' : '',
          onClick: (e) => {
            // 长按打开菜单后阻止导航
            if (this.longPressed) {
              e.preventDefault()
              this.longPressed = false
              return
            }
            // 本地统计：点击首页卡片计一次导航
            this.countNavClick()
            // Umami 事件上报
            if (this.toolId && window.umami) {
              window.umami.track(this.toolId)
            }
            // 标记为始终新标签页打开的卡片：不拦截
            if (alwaysNewTab) return
            // 站内链接：拦截默认行为，走 SPA 路由（预渲染时 JS 未执行则正常跳转 <a>）
            if (isInternal) {
              e.preventDefault()
              const toolPath = this.link.replace(/\/$/, '') || '/'
              if (toolPath && toolPath !== '/') {
                // 下载页不入工作站标签
                if (!toolPath.startsWith('/down/')) {
                  this.openTab(toolPath, this.title)
                }
                this.router.push(toolPath)
              }
            }
            // 外部链接：仅处理站外卡片；开启"站外嵌入工作站"时改在工作站标签页 iframe 打开，
            // 否则不拦截，<a> 自带 target="_blank" 正常新窗口打开
            else if (embedEnabled.value) {
              // 修饰键 / 中键点击视为用户主动要求新标签页，不拦截
              const forceNewTab = e.metaKey || e.ctrlKey || e.button === 1
              if (!forceNewTab) {
                e.preventDefault()
                const tabPath = externalTabPath(this.toolId)
                this.openTab(tabPath, this.title)
                this.router.push(tabPath)
              }
            }
          },
        } : {}),
      },
      [
        // 左侧 logo 区域
        h(
          'div',
          {
            id: this.containerId,
            class: 'tool-card-logo',
            style: {
              width: '40px',
              height: '40px',
              borderRadius: 'var(--radius-md)',
              background: isIconLogo ? '#ffffff' : 'var(--card)',
              marginRight: '12px',
              flexShrink: 0,
              overflow: 'hidden',
              position: 'relative',
              transition: 'background-color 0.3s ease',
            },
          },
          [
            // 图标 logo（白底黑图标，图片 logo 走下方图片逻辑）
            // 与图片分支共用 tool-card-logo-inner —— 尺寸、居中与 hover 放大都挂在那个类上
            isIconLogo
              ? h(
                  'div',
                  { class: 'tool-card-logo-inner' },
                  [h(NIcon, { component: iconComp, size: 24, color: '#000000' })],
                )
              : null,
            // Logo 图片容器
            h(
              'div',
              { class: 'tool-card-logo-inner' },
              [
                // 骨架屏扫光效果
                showSkeleton
                  ? h('div', {
                      class: 'skeleton-scan',
                      style: {
                        width: '100%',
                        height: '100%',
                        background: skeletonGradient,
                        backgroundSize: '200% 100%',
                        animation: 'skeleton-scan 3s infinite linear',
                      },
                    })
                  : null,
                // 图片
                shouldLoad
                  ? h('img', {
                      key: `logo-${this.imgKey}`,
                      src: this.logo,
                      alt: this.title,
                      crossorigin: isExternalLogo ? undefined : 'anonymous',
                      referrerpolicy: isExternalLogo ? 'no-referrer' : undefined,
                      style: {
                        width: '100%',
                        height: '100%',
                        objectFit: 'contain',
                        display: showImage ? '' : 'none',
                      },
                      onLoad: this.handleImageLoad,
                      onError: this.handleImageError,
                    })
                  : null,
              ],
            ),
            // 错误占位符
            showError
              ? h(
                  'div',
                  {
                    style: {
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      height: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    },
                  },
                  [
                    h(
                      'svg',
                      {
                        viewBox: '0 0 20 20',
                        style: {
                          width: '20px',
                          height: '20px',
                          fill: 'var(--subtle-foreground)',
                        },
                      },
                      [
                        h('path', {
                          d: 'M2.854 2.146a.5.5 0 1 0-.708.708l3.67 3.668a5.326 5.326 0 0 0-.463 1.724h-.07C3.468 8.246 2 9.758 2 11.623C2 13.488 3.47 15 5.282 15h9.01l2.854 2.854a.5.5 0 0 0 .708-.708l-15-15zM18 11.623a3.4 3.4 0 0 1-1.452 2.804l-9.49-9.49C7.808 4.353 8.792 4 10 4c2.817 0 4.415 1.923 4.647 4.246h.07c1.814 0 3.283 1.512 3.283 3.377z',
                        }),
                      ],
                    ),
                  ],
                )
              : null,
          ],
        ),
        // 右侧内容
        h(
          'div',
          {
            style: {
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'flex-start',
              minWidth: 0,
            },
          },
          [
            // 标题 - 使用 NHighlight 高亮
            h(
              'div',
              {
                style: {
                  fontSize: '14px',
                  fontWeight: 'bold',
                  color: 'var(--foreground)',
                  marginBottom: '6px',
                },
              },
              [
                h(NHighlight, {
                  text: this.title,
                  patterns: this.searchPatterns,
                  highlightStyle: {
                    backgroundColor: 'var(--highlight)',
                    color: 'var(--highlight-foreground)',
                    padding: '0 2px',
                    borderRadius: 'var(--radius-xs)',
                  },
                }),
              ],
            ),
            // 描述 - 使用 NHighlight 高亮
            h(
              'div',
              {
                style: {
                  fontSize: '14px',
                  color: 'var(--muted-foreground)',
                  lineHeight: '1.4',
                },
              },
              [
                h(NHighlight, {
                  text: this.description,
                  patterns: this.searchPatterns,
                  highlightStyle: {
                    backgroundColor: 'var(--highlight)',
                    color: 'var(--highlight-foreground)',
                    padding: '0 2px',
                    borderRadius: 'var(--radius-xs)',
                  },
                }),
              ],
            ),
          ],
        ),
        // 收藏三角形标签
        h(
          Transition,
          { name: 'fav' },
          {
            default: () =>
              this.favoriteActive
                ? h('div', { class: 'favorite-tag' }, [
                    h('div', { class: 'favorite-triangle' }),
                    h('div', { class: 'favorite-star' }, [
                      h(NIcon, { component: Star24Filled, size: 10, color: '#fff' }),
                    ]),
                  ])
                : null,
          },
        ),
      ],
    )
  },
}
</script>

<style scoped>
/* 卡片的静态样式集中在这里（原先写在渲染函数的 cardStyle 行内对象里，
   那样 hover 就只能靠 !important 去压行内 style）。
   以前这块是非 scoped 的，`.tool-card:hover` 会泄漏到全局 —— 四个工具页
   也复用了 .tool-card 这个类名，被动继承了这里的抬升效果，只能各自再写
   !important 把它取消掉。改成 scoped 后这条链就断了。 */
.tool-card {
  display: flex;
  align-items: flex-start;
  padding: 12px 16px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  transition: transform 0.3s ease;
  transform: translateY(-1px);
  min-height: 86px;
  -webkit-tap-highlight-color: transparent;
  -webkit-touch-callout: none;
  user-select: none;
  position: relative;
  /* 悬停叠层用负 z-index 垫在内容下方，隔离后不会落到页面背景后面 */
  isolation: isolate;
  text-decoration: none;
  color: inherit;
}

/* 悬停底色与阴影放在伪元素上只过渡 opacity：hover 时只动画化 transform，避免每帧重绘背景与阴影。
   伪元素与卡片同尺寸、同描边、同圆角，保证观感与原先把 background / box-shadow 直接写在卡片上一致。 */
.tool-card::after {
  content: '';
  position: absolute;
  inset: -1px;
  border: 1px solid var(--border);
  border-radius: inherit;
  background: var(--muted);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.15);
  opacity: 0;
  pointer-events: none;
  z-index: -1;
  transition: opacity 0.3s ease;
}

.tool-card:hover {
  transform: translateY(-4px);
}

.tool-card:hover::after {
  opacity: 1;
}

/* 图标 logo 与图片 logo 共用这个容器。
   样式集中在这里而不是各写一份行内 style —— 之前两份是手工同步的，
   图标那份漏了 transition，导致它 hover 时是"啪"地跳变而不是放大。 */
.tool-card-logo-inner {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
  transition: transform 0.3s ease;
}

.tool-card:hover .tool-card-logo-inner {
  transform: scale(1.13);
}

.tool-card-logo {
  transition: background-color 0.3s ease;
}

@keyframes skeleton-scan {
  0% {
    background-position: 200% 0;
  }
  100% {
    background-position: -200% 0;
  }
}

/* 收藏三角形标签 */
.favorite-tag {
  position: absolute;
  top: 0;
  right: 0;
  width: 20px;
  height: 20px;
  z-index: 5;
  pointer-events: none;
  overflow: hidden;
  border-radius: 0 var(--radius-lg) 0 0;
}

.favorite-triangle {
  position: absolute;
  top: 0;
  right: 0;
  width: 100%;
  height: 100%;
  /* stylelint-disable-next-line declaration-property-value-disallowed-list -- 收藏角标：装饰性金色徽标，与 --highlight（黑字配色）不同源 */
  background: #f5c842;
  clip-path: polygon(0 0, 100% 0, 100% 100%);
}

.favorite-star {
  position: absolute;
  top: 1px;
  right: 1px;
  transform: rotate(45deg);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1;
}

/* 收藏标签过渡动画 */
.fav-enter-active,
.fav-leave-active {
  transition: opacity 0.3s ease;
}

.fav-enter-from,
.fav-leave-to {
  opacity: 0;
}
</style>
