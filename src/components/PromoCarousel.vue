<script>
import { NCarousel, NCarouselItem } from 'naive-ui'
import { ChevronLeft12Regular, ChevronRight12Regular } from '@vicons/fluent'
import { promoData } from '../composables/useSiteData.js'

// 滑片数据来自 promoData（构建期快照初始化，运行时由接口按版本戳整体替换），
// 按首屏位 / 付费位 / 免费位 / 公告位四档拼成轮播顺序，见下方 resolveSlides；
// image 已经是可直接使用的 URL（/uploads/promo/ 下的服务端图片或完整外链）
// 配置为空时用占位滑片顶位；只放一条，避免首屏闪现多条才有的指示点与切换按钮
const PLACEHOLDER_SLIDES = [{ id: 1, image: '' }]

// 付费位先后顺序的跨访问记录（'1' 表示本次反转）
const PAID_ORDER_KEY = 'ad_paid_order_reversed'

// 读取上次的付费位顺序。存储不可用（无痕模式等）时按首次处理
function readPaidReversed() {
  try {
    return localStorage.getItem(PAID_ORDER_KEY) === '1'
  } catch {
    return false
  }
}

function writePaidReversed(reversed) {
  try {
    localStorage.setItem(PAID_ORDER_KEY, reversed ? '1' : '0')
  } catch {
    /* 写不进去就本次不记，不影响展示 */
  }
}

// 有效条目：配置了且带了 image。只写个空壳（image 为空）视为没配，直接忽略不占位
function isConfigured(item) {
  return Boolean(item && typeof item === 'object' && item.image)
}

/**
 * 分档配置 → 本次轮播顺序：首屏位 → 付费位 → 免费位 → 公告位（固定压尾）
 * 没配的档位/条目忽略，后面的顺位顶上；付费位价格相同，配满 2 个时来回换先后
 * （本次 2,3 则下次 3,2），换完把记录翻转给下次；只配 1 个时不交替、也不翻转记录
 * @param {object} config 四档推广位数据
 * @returns {Array|null} 轮播滑片数组，配置非法时返回 null
 */
function resolveSlides(config, { alternate = true } = {}) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return null

  const list = []
  if (isConfigured(config.first)) list.push(config.first)

  const paid = (Array.isArray(config.paid) ? config.paid : []).filter(isConfigured)
  if (alternate && paid.length > 1) {
    const reversed = readPaidReversed()
    if (reversed) paid.reverse()
    writePaidReversed(!reversed)
  }
  list.push(...paid)

  if (isConfigured(config.free)) list.push(config.free)

  // 公告位：本站自己的公告，固定压尾，不参与付费位的交替
  if (isConfigured(config.notice)) list.push(config.notice)

  return list
}

export default {
  name: 'PromoCarousel',
  components: { NCarousel, NCarouselItem, ChevronLeft12Regular, ChevronRight12Regular },
  props: {
    // 自动轮播间隔(ms)
    interval: { type: Number, default: 4200 },
  },
  data() {
    return {
      // 由四档配置拼成的滑片数组
      loadedSlides: [],
      // 加载失败的滑片，键为滑片位置（不用配置里的 id：id 手写，重复会误伤其他滑片）
      failedSlides: {},
      // 是否已经按当前数据拼过一次：决定付费位还要不要做本次的先后交替
      rebuiltOnce: false,
      // 当前展示的下标（0 起），与 NCarousel 的双向绑定保持同步
      currentIndex: 0,
      // 指针与焦点停留在整个轮播上时暂停自动播放，覆盖位于图片外部的控制条
      pointerInside: false,
      focusWithin: false,
    }
  },
  computed: {
    items() {
      return this.loadedSlides.length ? this.loadedSlides : PLACEHOLDER_SLIDES
    },
    // 轮播属于"持续运动才有意义"的一类，减少动态效果下照常自动播放
    canAutoplay() {
      return this.items.length > 1
    },
    autoplayEnabled() {
      return this.canAutoplay && !this.pointerInside && !this.focusWithin
    },
  },
  created() {
    // 接口刷新会整体替换 promoData，轮播顺序要跟着重建；付费位交替只在首次拼装时决定，
    // 否则每次刷新都会翻转一次，反而看不出交替效果
    this.$watch(
      () => promoData.value,
      (value) => {
        const list = resolveSlides(value, { alternate: !this.rebuiltOnce })
        if (Array.isArray(list)) {
          this.loadedSlides = list
          this.currentIndex = Math.min(this.currentIndex, Math.max(list.length - 1, 0))
        }
        this.rebuiltOnce = true
      },
      { immediate: true },
    )
  },
  methods: {
    // 站内路由判定：以 "/" 开头（排除 "//" 协议相对地址）视为站内，走 SPA
    isInternalLink(link) {
      return typeof link === 'string' && link.charAt(0) === '/' && !link.startsWith('//')
    },
    // 点击上报：配了 eventId 才报，前缀 Promo+ 便于在 Umami 里与工具点击区分。
    // 上报失败一律吞掉：它跑在 preventDefault 之前，抛出去会把站内点击降级成整页跳转
    trackSlideClick(slide) {
      if (!slide || !slide.eventId || !window.umami) return
      try {
        window.umami.track(`Promo+${slide.eventId}`)
      } catch {
        /* 统计失败不影响滑片打开 */
      }
    },
    // 点击滑片：站内阻止默认整页跳转、改走 vue-router；站外放行，由 target="_blank" 新标签页打开
    handleSlideClick(e, slide) {
      this.trackSlideClick(slide)
      const link = slide && slide.link
      if (!link || !this.isInternalLink(link)) return
      e.preventDefault()
      if (this.$router) this.$router.push(link)
    },
    // 图片加载失败（断网/404/外链被防盗链拦截）→ 标记该滑片，改渲染灰底图标占位
    handleImageError(i) {
      this.failedSlides[i] = true
    },
    // 非当前滑片带 aria-hidden，其内链接仍可 Tab 聚焦会被 Lighthouse 判为 aria-hidden-focus；
    // 只加 tabindex="-1" 移出 Tab 顺序（不影响鼠标点击），别用 inert，它会连点击一起挡掉
    inactiveSlideLinkAttrs(slide, isActive) {
      if (!slide.link || isActive) return {}
      return { tabindex: '-1' }
    },
    goTo(index) {
      this.currentIndex = index
    },
    showPrev() {
      this.$refs.carousel?.prev()
    },
    showNext() {
      this.$refs.carousel?.next()
    },
    // tab 列表的方向键导航：切换后把焦点同步到目标圆点，与 roving tabindex 保持一致
    handleDotKeydown(event, currentIndex, total) {
      let targetIndex
      if (event.key === 'ArrowLeft') targetIndex = (currentIndex - 1 + total) % total
      else if (event.key === 'ArrowRight') targetIndex = (currentIndex + 1) % total
      else if (event.key === 'Home') targetIndex = 0
      else if (event.key === 'End') targetIndex = total - 1
      else return

      event.preventDefault()
      this.goTo(targetIndex)
      const dotButtons = event.currentTarget.parentElement.querySelectorAll('.promo-carousel__dot')
      this.$nextTick(() => dotButtons[targetIndex]?.focus())
    },
    handleFocusOut(event) {
      if (!this.$el.contains(event.relatedTarget)) this.focusWithin = false
    },
  },
  mounted() {
    // NCarousel 的滑片容器只有 role="listbox" 没有可访问名称（未开放该属性），直接补在容器上。
    // 按 ARIA role 定位而不是内部类名 —— role 是规范语义，不会随 Naive 版本变化
    this.$nextTick(() => {
      const slidesEl = this.$el && this.$el.querySelector('[role="listbox"]')
      if (slidesEl) slidesEl.setAttribute('aria-label', '推广位轮播')
    })
  },
}
</script>

<template>
  <div
    class="promo-carousel"
    @mouseenter="pointerInside = true"
    @mouseleave="pointerInside = false"
    @focusin="focusWithin = true"
    @focusout="handleFocusOut"
  >
    <div class="promo-carousel__viewport">
      <!-- 只有 1 张时关掉 loop：naive 的首尾克隆仅在 ≥2 张时才补，但 realIndex 恒按已补克隆算
           （displayIndex + 1），单张时下标对不上，会把正在显示的那张误判成“非当前” -->
      <n-carousel
        v-if="items.length"
        ref="carousel"
        class="promo-carousel__inner"
        direction="horizontal"
        :current-index="currentIndex"
        :loop="items.length > 1"
        :autoplay="autoplayEnabled"
        :interval="interval"
        :show-dots="false"
        :show-arrow="false"
        @update:current-index="currentIndex = $event"
      >
        <!-- isActive 由 NCarouselItem 提供，即该滑片是否被标为 aria-hidden；
             key 同样用位置：配置里的 id 手写，重复会让 Vue 复用错元素 -->
        <n-carousel-item v-for="(slide, i) in items" :key="i" v-slot="{ isActive }">
          <!-- 配了 link 才包 <a>（未配则纯 div，不留空链接）：站内 / 开头走 SPA 切换、站外新标签页打开；
               图片加载失败只换里面的内容，外层链接照旧可点 -->
          <component
            :is="slide.link ? 'a' : 'div'"
            class="promo-carousel__media"
            v-bind="inactiveSlideLinkAttrs(slide, isActive)"
            :href="slide.link ? slide.link : undefined"
            :target="slide.link && !isInternalLink(slide.link) ? '_blank' : undefined"
            :rel="slide.link && !isInternalLink(slide.link) ? 'noopener noreferrer' : undefined"
            :aria-label="slide.link ? slide.title || '推广' : undefined"
            @click="handleSlideClick($event, slide)"
          >
            <img
              v-if="slide.image && !failedSlides[i]"
              class="promo-carousel__img"
              :src="slide.image"
              :alt="slide.title || '推广'"
              loading="lazy"
              draggable="false"
              @error="handleImageError(i)"
            />
            <!-- 无图 / 加载失败占位：灰底 + 居中图标（与工具卡片 logo 错误占位同款图标） -->
            <div v-else class="promo-carousel__ph">
              <svg class="promo-carousel__ph-icon" viewBox="0 0 20 20" aria-hidden="true">
                <path
                  d="M2.854 2.146a.5.5 0 1 0-.708.708l3.67 3.668a5.326 5.326 0 0 0-.463 1.724h-.07C3.468 8.246 2 9.758 2 11.623C2 13.488 3.47 15 5.282 15h9.01l2.854 2.854a.5.5 0 0 0 .708-.708l-15-15zM18 11.623a3.4 3.4 0 0 1-1.452 2.804l-9.49-9.49C7.808 4.353 8.792 4 10 4c2.817 0 4.415 1.923 4.647 4.246h.07c1.814 0 3.283 1.512 3.283 3.377z"
                />
              </svg>
            </div>
          </component>
        </n-carousel-item>
      </n-carousel>
    </div>

    <div v-if="items.length > 1" class="promo-carousel__controls">
      <div class="promo-carousel__dots" role="tablist" aria-label="推广位切换">
        <button
          v-for="index in items.length"
          :key="index"
          type="button"
          role="tab"
          class="promo-carousel__dot"
          :aria-label="`第 ${index} 张，共 ${items.length} 张`"
          :aria-selected="index - 1 === currentIndex"
          :tabindex="index - 1 === currentIndex ? 0 : -1"
          @click="goTo(index - 1)"
          @keydown="handleDotKeydown($event, index - 1, items.length)"
        ></button>
      </div>

      <div class="promo-carousel__arrows">
        <button
          type="button"
          class="promo-carousel__arrow"
          aria-label="上一张推广"
          @click="showPrev"
        >
          <ChevronLeft12Regular class="promo-carousel__arrow-icon" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="promo-carousel__arrow"
          aria-label="下一张推广"
          @click="showNext"
        >
          <ChevronRight12Regular class="promo-carousel__arrow-icon" aria-hidden="true" />
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 容器：固定 3:1 比例，控制组叠在海报右下角，不额外占高。窄屏通栏，桌面由 HomeView 双栏侧贴、宽 324 */
.promo-carousel {
  position: relative;
  width: 100%;
  aspect-ratio: 3 / 1;
  border-radius: var(--radius-md);
  overflow: hidden;
  border: 1px solid var(--border);
  background: var(--card);
  transition: border-color 0.4s ease;
}

.promo-carousel__viewport {
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: var(--muted);
}

.promo-carousel__inner {
  width: 100%;
  height: 100%;
}

/* 圆点与切换按钮分居左下、右下两个独立胶囊。平时只留带阴影的图标，尽量不遮挡海报；
   指针进入整个海报或键盘焦点落在轮播内时，再渐显中性灰毛玻璃与白色描边 */
.promo-carousel__controls {
  position: absolute;
  right: 6px;
  bottom: 6px;
  left: 6px;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  pointer-events: none;
}

.promo-carousel__dots,
.promo-carousel__arrows {
  position: relative;
  display: flex;
  align-items: center;
  border: 1px solid transparent;
  border-radius: var(--radius-full);
  corner-shape: round;
  pointer-events: auto;
}

.promo-carousel__dots {
  padding: 2px 6px;
}

.promo-carousel__arrows {
  gap: 2px;
  padding: 2px;
}

.promo-carousel__dots::before,
.promo-carousel__arrows::before {
  content: '';
  position: absolute;
  inset: -1px;
  z-index: -1;
  border: 1px solid var(--media-glass-border);
  border-radius: inherit;
  corner-shape: round;
  background-color: var(--media-glass);
  box-shadow: var(--media-glass-shadow);
  -webkit-backdrop-filter: blur(24px) saturate(1.6);
  backdrop-filter: blur(24px) saturate(1.6);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.24s var(--ease-theme);
}

.promo-carousel:hover .promo-carousel__dots::before,
.promo-carousel:hover .promo-carousel__arrows::before {
  opacity: 1;
}

.promo-carousel:has(:focus-visible) .promo-carousel__dots::before,
.promo-carousel:has(:focus-visible) .promo-carousel__arrows::before {
  opacity: 1;
}

.promo-carousel__dot {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-full);
  corner-shape: round;
  background-color: transparent;
  color: var(--on-solid);
  cursor: pointer;
  transition: background-color 0.2s var(--ease-theme);
}

.promo-carousel__dot::before {
  content: '';
  display: block;
  width: 6px;
  height: 6px;
  border-radius: var(--radius-full);
  corner-shape: round;
  background-color: currentColor;
  opacity: 0.62;
  filter: drop-shadow(0 1px 1.5px var(--media-icon-shadow))
    drop-shadow(0 2px 4px var(--media-icon-shadow));
  transition: opacity 0.2s var(--ease-theme);
}

.promo-carousel__dot[aria-selected='true']::before {
  opacity: 1;
}

.promo-carousel__dot:focus-visible {
  outline: 2px solid var(--on-solid);
  outline-offset: -3px;
}

.promo-carousel__arrow {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-full);
  corner-shape: round;
  background-color: transparent;
  color: var(--on-solid);
  cursor: pointer;
  transition: background-color 0.2s var(--ease-theme);
}

.promo-carousel__arrow-icon {
  display: block;
  width: 14px;
  height: 14px;
  fill: currentColor;
  filter: drop-shadow(0 1px 1.5px var(--media-icon-shadow))
    drop-shadow(0 2px 4px var(--media-icon-shadow));
}

.promo-carousel__arrow:focus-visible {
  outline: 2px solid var(--on-solid);
  outline-offset: -3px;
}

@media (hover: hover) {
  .promo-carousel__dot:hover::before {
    opacity: 0.82;
  }

  .promo-carousel__dot:hover,
  .promo-carousel__arrow:hover {
    background-color: color-mix(in srgb, var(--on-solid) 14%, transparent);
  }
}

.promo-carousel__arrow:active {
  background-color: color-mix(in srgb, var(--on-solid) 20%, transparent);
}

:global(html[data-motion='reduced'] .promo-carousel__dots::before) {
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
}

:global(html[data-motion='reduced'] .promo-carousel__arrows::before) {
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
}

/* 滑片：图片撑满（非 3:1 素材拉伸变形，不裁切不留边）；
   有 link 时该层为 <a>，否则为 <div> */
.promo-carousel__media {
  display: block;
  width: 100%;
  height: 100%;
  text-decoration: none;
}

.promo-carousel__img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: fill;
  user-select: none;
  -webkit-user-select: none;
  -webkit-user-drag: none;
}

/* 无图 / 加载失败占位：灰底 + 居中图标 */
.promo-carousel__ph {
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  background: var(--muted);
  transition: background-color 0.4s ease;
}

.promo-carousel__ph-icon {
  width: 28px;
  height: 28px;
  fill: var(--subtle-foreground);
  transition: fill 0.4s ease;
}

/* 双栏侧贴：固定宽 324 → 高 108（3:1）。与 HomeView 双栏区间一致：
   639–770（移动布局）与 ≥889（桌面）双栏；771–888 中间退回整行通栏 */
@media (min-width: 639px) and (max-width: 770px), (min-width: 889px) {
  .promo-carousel {
    width: 324px;
  }
}
</style>
