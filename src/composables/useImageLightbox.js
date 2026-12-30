/**
 * 图片灯箱：按需加载 Viewer.js。
 *
 * 不在首屏包里：第一次点开图片时才拉 JS 与 CSS，不点大图的访客永远不会为它付出下载成本。
 * 控制台截图与文档图片共用这一份，避免同一套 Viewer 的生命周期管理写两遍。
 */

let ViewerClass = null
let viewerInstance = null
let viewerSource = null
let openToken = 0
let teardownSlide = null

const SLIDE_DURATION = 320
const SLIDE_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)'

async function loadViewer() {
  if (ViewerClass) return ViewerClass
  const [module] = await Promise.all([
    import('viewerjs'),
    import('viewerjs/dist/viewer.css'),
  ])
  ViewerClass = module.default
  return ViewerClass
}

function teardownViewer() {
  const viewer = viewerInstance
  const source = viewerSource
  viewerInstance = null
  viewerSource = null
  if (teardownSlide) {
    teardownSlide()
    teardownSlide = null
  }
  if (viewer) viewer.destroy()
  if (source) source.remove()
}

function prefersReducedMotion() {
  return (
    document.documentElement.getAttribute('data-motion') === 'reduced' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/**
 * 打开一组图片。
 * @param {string[]} urls 图片地址
 * @param {number} startIndex 从第几张开始看
 * @param {{ labels?: string[] }} [options] labels 为每张图的说明，用作灯箱标题
 */
export async function openImageLightbox(urls, startIndex = 0, options = {}) {
  const list = (urls || []).filter(Boolean)
  if (!list.length) return

  const labels = Array.isArray(options.labels) ? options.labels : []
  const token = ++openToken
  teardownViewer()

  const Viewer = await loadViewer()
  // 加载期间又打开了另一组图，后发起的请求覆盖先发起的
  if (token !== openToken) return

  const source = document.createElement('div')
  source.className = 'image-viewer-source'
  source.style.display = 'none'
  list.forEach((src, index) => {
    const image = document.createElement('img')
    image.src = src
    image.alt = labels[index] || ''
    image.loading = 'eager'
    source.appendChild(image)
  })
  document.body.appendChild(source)
  viewerSource = source

  let lastIndex = null
  let pendingDirection = 0
  let pendingToken = 0
  let leaveClone = null
  let leaveAnimation = null
  let enterAnimation = null

  const cleanupSlide = () => {
    if (leaveAnimation) leaveAnimation.cancel()
    if (enterAnimation) enterAnimation.cancel()
    if (leaveClone) leaveClone.remove()
    leaveAnimation = null
    enterAnimation = null
    leaveClone = null
  }

  const viewer = new Viewer(source, {
    inline: false,
    initialViewIndex: Math.min(Math.max(startIndex, 0), list.length - 1),
    zIndex: 2300,
    navbar: false,
    title: labels.some(Boolean),
    toolbar: {
      zoomIn: true,
      zoomOut: true,
      oneToOne: true,
      reset: true,
      prev: true,
      next: true,
      rotateLeft: true,
      rotateRight: true,
      play: false,
    },
    loop: false,
    preload: false,
    // 首次入场保留 Viewer 的放大动画，后续切换改用下方自定义的左右平移
    transition: { view: true },
    keyboard: true,
    view(event) {
      const index = event.detail.index
      const previousIndex = lastIndex
      lastIndex = index
      if (previousIndex !== null && previousIndex !== index) {
        viewer.options.transition = { view: false }
      }
      pendingToken += 1
      const token = pendingToken
      pendingDirection = 0
      cleanupSlide()
      if (previousIndex === null || previousIndex === index || prefersReducedMotion()) return

      const direction = index > previousIndex ? 1 : -1
      pendingDirection = direction
      const oldImage = viewer.image
      if (!oldImage || !oldImage.complete || !oldImage.naturalWidth) return

      const clone = oldImage.cloneNode(false)
      clone.setAttribute('aria-hidden', 'true')
      clone.style.pointerEvents = 'none'
      // 脱离文档流，避免作为兄弟节点把新图往下挤
      const computed = getComputedStyle(oldImage)
      clone.style.position = 'absolute'
      clone.style.left = computed.marginLeft
      clone.style.top = computed.marginTop
      clone.style.margin = '0'
      leaveClone = clone
      const canvas = viewer.canvas
      const distance = Math.max(canvas.clientWidth, 1)
      queueMicrotask(() => {
        if (token !== pendingToken || !canvas.isConnected) {
          clone.remove()
          return
        }
        canvas.insertBefore(clone, canvas.firstChild)
        if (typeof clone.animate !== 'function') return
        leaveAnimation = clone.animate(
          [
            { translate: '0 0' },
            { translate: `${-direction * distance}px 0` },
          ],
          { duration: SLIDE_DURATION, easing: SLIDE_EASING, fill: 'forwards' },
        )
        leaveAnimation.onfinish = () => {
          if (leaveClone !== clone) return
          leaveClone = null
          leaveAnimation = null
          clone.remove()
        }
      })
    },
    viewed() {
      if (!pendingDirection) return
      const direction = pendingDirection
      pendingDirection = 0
      const image = viewer.image
      if (!image || typeof image.animate !== 'function') return
      enterAnimation?.cancel()
      const distance = Math.max(viewer.canvas.clientWidth, 1)
      enterAnimation = image.animate(
        [
          { translate: `${direction * distance}px 0` },
          { translate: '0 0' },
        ],
        { duration: SLIDE_DURATION, easing: SLIDE_EASING },
      )
      const animation = enterAnimation
      animation.onfinish = () => {
        if (enterAnimation === animation) enterAnimation = null
      }
    },
    hidden() {
      teardownViewer()
    },
  })
  viewerInstance = viewer
  teardownSlide = cleanupSlide
  viewer.view()
}
