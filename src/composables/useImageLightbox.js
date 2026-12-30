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
  if (viewer) viewer.destroy()
  if (source) source.remove()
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
    transition: true,
    keyboard: true,
    hidden() {
      teardownViewer()
    },
  })
  viewerInstance = viewer
  viewer.view()
}
