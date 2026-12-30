<script setup>
import { ref, shallowRef, nextTick, onMounted, onUnmounted, watch } from 'vue'
import { useRouter } from 'vue-router'
import MarkdownIt from 'markdown-it'
import { createHeadingSlugger } from '../utils/headingSlug.js'
import { copyText } from '../utils/clipboard.js'
import { calloutPlugin } from '../utils/markdownCallout.js'
import { openImageLightbox } from '../composables/useImageLightbox.js'

const router = useRouter()

/**
 * 给标题生成锚点 id。文档目录按 id 定位，分享链接也可带锚点直达章节。
 * 走 core 规则而非渲染器钩子，SSR 与客户端产出同一份 HTML。
 */
function anchorPlugin(md) {
  md.core.ruler.push('heading_anchors', (state) => {
    const slug = createHeadingSlugger()
    state.tokens.forEach((token, index) => {
      if (token.type !== 'heading_open') return
      const inline = state.tokens[index + 1]
      token.attrSet('id', slug(inline ? inline.content : ''))
    })
  })
}

/** 外链一律新标签打开：必须同时声明 rel，否则新页面能通过 window.opener 反向操作本站 */
function linkRelPlugin(md) {
  const fallback = (tokens, idx, options, env, self) => self.renderToken(tokens, idx, options)
  const rule = md.renderer.rules.link_open || fallback
  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    if (tokens[idx].attrGet('target') === '_blank') {
      tokens[idx].attrSet('rel', 'noopener noreferrer')
    }
    return rule(tokens, idx, options, env, self)
  }
}

const COPY_ICON = `<svg class="md-code-copy-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 7m0 2.667a2.667 2.667 0 0 1 2.667 -2.667h8.666a2.667 2.667 0 0 1 2.667 2.667v8.666a2.667 2.667 0 0 1 -2.667 2.667h-8.666a2.667 2.667 0 0 1 -2.667 -2.667z"></path><path d="M4.012 16.737a2.005 2.005 0 0 1 -1.012 -1.737v-10c0 -1.1 .9 -2 2 -2h10c.75 0 1.158 .385 1.5 1"></path></svg>`
const CHECK_ICON = `<svg class="md-code-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5l10 -10"></path></svg>`

/** 代码块头的语言名。只做展示名映射，未登记的语言原样显示 */
const LANGUAGE_LABELS = {
  js: 'JavaScript',
  javascript: 'JavaScript',
  ts: 'TypeScript',
  typescript: 'TypeScript',
  jsx: 'JSX',
  tsx: 'TSX',
  json: 'JSON',
  jsonc: 'JSON',
  bash: 'Bash',
  sh: 'Shell',
  shell: 'Shell',
  zsh: 'Shell',
  text: 'Text',
  txt: 'Text',
  plaintext: 'Text',
  html: 'HTML',
  xml: 'XML',
  css: 'CSS',
  scss: 'SCSS',
  md: 'Markdown',
  markdown: 'Markdown',
  vue: 'Vue',
  py: 'Python',
  python: 'Python',
  java: 'Java',
  sql: 'SQL',
  yml: 'YAML',
  yaml: 'YAML',
}

const props = defineProps({
  raw: { type: String, default: '' },
  /** 插件更新日志等不可信内容必须关掉原始 HTML */
  allowHtml: { type: Boolean, default: true },
  /** 不可信内容还要关掉远程图片：渲染即外链会绕过插件沙箱的断网约束 */
  allowRemoteImages: { type: Boolean, default: true },
})

const emit = defineEmits(['rendered'])

const rootEl = ref(null)
const highlighter = shallowRef(null)
const html = ref('')

/** 未加载高亮器前把代码按纯文本输出，行拆分仍然生效 */
function highlightSource(engine, source, lang) {
  const escape = engine.utils.escapeHtml
  const isPlain = /^(text|txt|plaintext|plain)$/i.test(lang)
  const hl = highlighter.value
  const language = hl && lang && hl.getLanguage(lang) ? lang : ''
  if (!hl || isPlain || !language) return escape(source)
  try {
    return hl.highlight(source, { language, ignoreIllegals: true }).value
  } catch {
    return escape(source)
  }
}

/**
 * 把高亮结果按行拆开，每行补上被换行截断的闭合标签并重新打开。
 * 代码块的 sticky 行号依赖每行是独立元素，而 highlight.js 输出的是跨行 span，
 * 所以只能在这里重建行结构。
 */
function splitCodeLines(markup) {
  const lines = []
  const stack = []
  let line = ''
  let index = 0
  while (index < markup.length) {
    const char = markup[index]
    if (char === '<') {
      const close = markup.indexOf('>', index)
      if (close === -1) {
        line += markup.slice(index)
        break
      }
      const tag = markup.slice(index, close + 1)
      if (tag.startsWith('</')) {
        stack.pop()
      } else if (!tag.endsWith('/>')) {
        stack.push(tag)
      }
      line += tag
      index = close + 1
      continue
    }
    if (char === '\n') {
      lines.push(line + '</span>'.repeat(stack.length))
      line = stack.join('')
      index += 1
      continue
    }
    line += char
    index += 1
  }
  lines.push(line)
  return lines
}

/** 代码块外壳：语言标签 + 复制按钮 + 行号在 CSS 侧用计数器补 */
function renderCodeFigure(engine, raw, rawLang) {
  const lang = rawLang.replace(/[^\w-]/g, '')
  const source = raw.endsWith('\n') ? raw.slice(0, -1) : raw
  const label = LANGUAGE_LABELS[lang.toLowerCase()] || lang
  const lines = splitCodeLines(highlightSource(engine, source, lang))
  const codeLines = lines.map((line) => `<span class="md-code-line">${line}</span>`).join('\n')
  const labelHtml = label
    ? `<span class="md-code-lang">${engine.utils.escapeHtml(label)}</span>`
    : ''
  const languageClass = lang ? ` language-${lang}` : ''
  return `<figure class="md-code">
<figcaption class="md-code-head">${labelHtml}<button type="button" class="md-code-copy" aria-label="复制代码" title="复制代码">${COPY_ICON}${CHECK_ICON}</button></figcaption>
<pre class="md-code-pre"><code class="hljs${languageClass}">${codeLines}</code></pre>
</figure>
`
}

const HTML_IMAGE_TAG_RE = /<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi
const MD_IMAGE_SELECTOR = 'img[data-md-image], img[data-md-lightbox]'

/**
 * 原始 HTML 的 <img> 不走 image 规则，只补灯箱标记，不套正文图片样式：
 * 作者会用 height 控制这类图片的展示尺寸，max-width 等约束会把它压扁失真。
 */
function markHtmlImages(markup) {
  return markup.replace(HTML_IMAGE_TAG_RE, (tag) => {
    if (/\bdata-md-(?:image|lightbox)\b/i.test(tag)) return tag
    return tag.replace(/\s*(\/?)>$/, (_, slash) => ` data-md-lightbox${slash ? ' /' : ''}>`)
  })
}

function createEngine() {
  const engine = new MarkdownIt({
    html: props.allowHtml,
    linkTarget: '_blank',
  })
    .use(anchorPlugin)
    .use(linkRelPlugin)
    .use(calloutPlugin)

  const htmlImageRule = (tokens, idx) => markHtmlImages(tokens[idx].content)
  engine.renderer.rules.html_block = htmlImageRule
  engine.renderer.rules.html_inline = htmlImageRule

  engine.renderer.rules.fence = (tokens, idx) => {
    const info = tokens[idx].info ? engine.utils.unescapeAll(tokens[idx].info).trim() : ''
    return renderCodeFigure(engine, tokens[idx].content, info.split(/\s+/)[0] || '')
  }
  engine.renderer.rules.code_block = (tokens, idx) => renderCodeFigure(engine, tokens[idx].content, '')

  // 宽表格交给外层滚动容器，避免撑破正文栏
  engine.renderer.rules.table_open = () => '<div class="md-table-scroll">\n<table>\n'
  engine.renderer.rules.table_close = () => '</table>\n</div>\n'

  const fallbackImage = (tokens, idx, options, env, self) => self.renderToken(tokens, idx, options)
  const imageRule = engine.renderer.rules.image || fallbackImage
  engine.renderer.rules.image = (tokens, idx, options, env, self) => {
    const token = tokens[idx]
    if (!props.allowRemoteImages) {
      // 只放行内联位图，远程、相对路径与 SVG 等 data URL 降级为 alt 文本
      if (!ALLOWED_INLINE_IMAGE_RE.test(token.attrGet('src') || '')) {
        return engine.utils.escapeHtml(token.content || '')
      }
      token.attrSet('referrerpolicy', 'no-referrer')
    }
    token.attrSet('loading', 'lazy')
    token.attrSet('decoding', 'async')
    token.attrSet('data-md-image', '')
    return imageRule(tokens, idx, options, env, self)
  }

  return engine
}

const ALLOWED_INLINE_IMAGE_RE = /^data:image\/(?:png|jpeg|webp);base64,/i

const engine = createEngine()

/**
 * 文档代码块按需加载 highlight.js；只注册站内文档实际使用的语言，
 * 避免把整套 common 语言打进文档页分包。
 */
async function loadHighlighter() {
  if (highlighter.value) return
  try {
    const [core, javascript, json] = await Promise.all([
      import('highlight.js/lib/core'),
      import('highlight.js/lib/languages/javascript'),
      import('highlight.js/lib/languages/json'),
    ])
    core.default.registerLanguage('javascript', javascript.default)
    core.default.registerLanguage('json', json.default)
    highlighter.value = core.default
    render()
  } catch {
    // 高亮加载失败时保持纯文本代码块
  }
}

/** 图片可点开灯箱，同时补上键盘可达性。v-html 内容没有组件层，只能在渲染后补属性 */
function enhanceImages() {
  const images = rootEl.value?.querySelectorAll(MD_IMAGE_SELECTOR)
  if (!images) return
  images.forEach((image) => {
    image.tabIndex = 0
    image.setAttribute('role', 'button')
    image.setAttribute('aria-label', image.alt ? `查看大图：${image.alt}` : '查看大图')
  })
}

function render() {
  html.value = engine.render(props.raw)
  nextTick(() => {
    enhanceImages()
    emit('rendered')
  })
}

watch(() => [props.raw, props.allowRemoteImages], render, { immediate: true })

// ===== 内容区事件委托：复制代码 / 图片灯箱 / 链接拦截 =====
let clickHandler = null
let keyHandler = null
const copyTimers = new WeakMap()

async function openLightbox(image) {
  const container = image.closest('.md-content')
  if (!container) return
  const images = Array.from(container.querySelectorAll(MD_IMAGE_SELECTOR))
  const index = images.indexOf(image)
  if (index < 0) return
  try {
    await openImageLightbox(
      images.map((item) => item.currentSrc || item.src),
      index,
      { labels: images.map((item) => item.alt || '') },
    )
  } catch {
    window.open(image.currentSrc || image.src, '_blank', 'noopener')
  }
}

async function copyCode(button) {
  const figure = button.closest('.md-code')
  const code = figure?.querySelector('code')
  if (!code) return
  const lines = code.querySelectorAll('.md-code-line')
  const text = lines.length
    ? Array.from(lines, (line) => line.textContent).join('\n')
    : code.textContent
  const ok = await copyText(text, { container: figure })
  button.classList.toggle('is-copied', ok)
  button.setAttribute('aria-label', ok ? '已复制' : '复制失败')
  const timer = copyTimers.get(button)
  if (timer) clearTimeout(timer)
  copyTimers.set(
    button,
    setTimeout(() => {
      button.classList.remove('is-copied')
      button.setAttribute('aria-label', '复制代码')
    }, 1600),
  )
}

/** 站内链接走 SPA 跳转，站外链接一律新标签并声明 noopener */
function handleLink(event, link) {
  const href = link.getAttribute('href')
  if (!href) return
  let targetURL
  try {
    targetURL = new URL(href, window.location.origin)
  } catch {
    return
  }
  if (targetURL.protocol !== 'http:' && targetURL.protocol !== 'https:') return
  if (targetURL.origin === window.location.origin) {
    event.preventDefault()
    router.push(targetURL.pathname + targetURL.search + targetURL.hash)
    return
  }
  if (!link.getAttribute('target')) {
    event.preventDefault()
    window.open(href, '_blank', 'noopener')
  }
}

onMounted(() => {
  loadHighlighter()
  clickHandler = (event) => {
    const target = event.target
    if (!(target instanceof Element)) return
    // 同一页面可能有多个渲染器实例（正文 + 弹窗），只处理落在自己根节点内的点击
    if (!rootEl.value?.contains(target)) return

    const copyButton = target.closest('.md-code-copy')
    if (copyButton) {
      event.preventDefault()
      copyCode(copyButton)
      return
    }

    const image = target.closest(MD_IMAGE_SELECTOR)
    if (image) {
      event.preventDefault()
      openLightbox(image)
      return
    }

    const link = target.closest('a')
    if (link) handleLink(event, link)
  }
  keyHandler = (event) => {
    const target = event.target
    if (!(target instanceof Element)) return
    if (event.key !== 'Enter' && event.key !== ' ') return
    if (!rootEl.value?.contains(target)) return
    const image = target.closest(MD_IMAGE_SELECTOR)
    if (!image) return
    event.preventDefault()
    openLightbox(image)
  }
  document.addEventListener('click', clickHandler)
  document.addEventListener('keydown', keyHandler)
})

onUnmounted(() => {
  if (clickHandler) document.removeEventListener('click', clickHandler)
  if (keyHandler) document.removeEventListener('keydown', keyHandler)
})
</script>

<template>
  <div ref="rootEl" class="md-content" v-html="html" />
</template>

<style>
/* ===== Markdown 排版 =====
   移植 shadcn/typeset（https://ui.shadcn.com/docs/typeset）：正文节奏由三个旋钮决定 ——
   基准字号 --typeset-size、行高 --typeset-leading、块间距 --typeset-flow。
   字号与间距全部用 em 相对基准推导，页面只要在容器上改基准即可换挡，不用逐元素覆盖。

   元素选择器一律包在 :where() 里，把特异性压到零：正文里带 class 的片段（流光文字、
   代码块外壳、表格滚动容器）不必用 !important 就能覆盖回自己的样式。
   宽度不在这里定，由使用方决定（文档页在 DocsView 收窄）。 */
.md-content {
  --typeset-font-mono: 'Cascadia Code', 'Fira Code', 'SF Mono', Consolas, monospace;
  --typeset-muted: var(--muted-foreground);
  --typeset-rule: var(--border);
  color: var(--foreground);
  font-size: var(--typeset-size, 1em);
  line-height: var(--typeset-leading, 1.75);
  overflow-wrap: break-word;
  /* 盘古之白：只在 Markdown 正文里让中英文与数字之间自动留白 */
  text-autospace: normal;
}

/* ===== 阅读页外壳 =====
   文档页、更新日志页、排版预览页共用的正文栏：宽度与排版三旋钮收在这里，
   页面只要挂上 class 就得到同一套阅读节奏，不再各写一份 max-width 与字号。 */
.md-reading {
  --typeset-size: 15px;
  --typeset-leading: 1.75;
  --typeset-flow: 1.25em;
  width: 100%;
  max-width: 720px;
  margin-inline: auto;
  padding-block: 16px 56px;
}

/* 手机上 16px 页面留白会让正文贴边，再收进一点换取呼吸感 */
@media (max-width: 767px) {
  .md-reading {
    padding-inline: 5px;
  }
}

/* ===== 块级元素 ===== */
.md-content :where(p) {
  margin-block: var(--typeset-flow, 1.25em) 0;
}

.md-content :where(h1, h2, h3, h4, h5, h6) {
  color: var(--foreground);
  font-weight: 600;
  margin-block-end: 0;
}

.md-content :where(h1) {
  font-size: 1.75em;
  line-height: 1.3;
}

.md-content :where(h2) {
  font-size: 1.25em;
  line-height: 1.4;
}

.md-content :where(h3) {
  font-size: 1.125em;
  line-height: 1.45;
}

.md-content :where(h4) {
  font-size: 1em;
  line-height: 1.5;
}

.md-content :where(h5) {
  color: var(--typeset-muted);
  font-size: 0.875em;
  font-weight: 500;
  line-height: 1.5;
}

.md-content :where(h6) {
  color: var(--typeset-muted);
  font-size: 0.8125em;
  font-weight: 500;
  line-height: 1.5;
  letter-spacing: 0.08em;
}

/* 锚点落位要给固定头部留出空隙 */
.md-content :where([id]) {
  scroll-margin-block-start: var(--typeset-flow, 1.25em);
}

/* 标题接管下方的间距：紧跟在标题后的块用固定 1em，不再叠加 flow */
.md-content :where(h1 + *, h2 + *, h3 + *, h4 + *, h5 + *, h6 + *) {
  margin-block-start: 1em;
}

/* 标题段前距只分两档：H3 及以上 32px、H4 及以下 21px。
   不按标题自身字号用 em 推导（大字标题会得到更大的段前距），也不写成 flow 倍数，
   保证各档标题的段前节奏固定。放在 h*+* 之后：连续两个标题时仍按标题自己的档位。 */
.md-content :where(h1, h2, h3) {
  margin-block-start: 32px;
}

.md-content :where(h4, h5, h6) {
  margin-block-start: 21px;
}

/* ===== 链接下划线 =====
   常显虚线，hover 换成实线。只作用于无 class 的正文链接，带 class 的组件内部链接
   （如打赏页的爱发电按钮）保持自己的外观。 */
.md-content a:not([class]) {
  position: relative;
  display: inline-block;
  vertical-align: baseline;
  padding-bottom: 2px;
  color: var(--foreground);
  background: none;
  text-decoration: none;
  cursor: pointer;
}

.md-content a:not([class])::before {
  content: '';
  display: block;
  position: absolute;
  left: 0;
  right: 0;
  bottom: 5px;
  height: 1px;
  background-image: repeating-linear-gradient(
    to right,
    color-mix(in srgb, var(--foreground), transparent 30%) 0 4px,
    transparent 4px 8px
  );
  background-repeat: repeat-x;
  background-size: 8px 1px;
  opacity: 1;
  transition: opacity 0.3s;
  pointer-events: none;
  z-index: 2;
}

.md-content a:not([class])::after {
  content: '';
  display: block;
  position: absolute;
  left: 0;
  right: 0;
  bottom: 5px;
  height: 1px;
  background-color: var(--foreground);
  opacity: 0;
  transition: opacity 0.3s;
  pointer-events: none;
  z-index: 3;
}

.md-content a:not([class]):hover::before {
  opacity: 0;
}

.md-content a:not([class]):hover::after {
  opacity: 1;
}

.md-content :where(a:focus-visible) {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
  border-radius: 0.125em;
}

.md-content :where(:is(h1, h2, h3, h4, h5, h6) :is(a)) {
  color: inherit;
}

.md-content :where(strong, b) {
  font-weight: 600;
}

.md-content :where(del, s) {
  color: var(--typeset-muted);
  text-decoration-line: line-through;
}

.md-content :where(sup, sub) {
  position: relative;
  font-size: 0.75em;
  line-height: 0;
  vertical-align: baseline;
}

.md-content :where(sup) {
  top: -0.5em;
}

.md-content :where(sub) {
  bottom: -0.25em;
}

/* ===== 列表 ===== */
.md-content :where(ul) {
  list-style-type: disc;
}

.md-content :where(ol) {
  list-style-type: decimal;
}

.md-content :where(ul ul) {
  list-style-type: circle;
}

.md-content :where(ul ul ul) {
  list-style-type: square;
}

.md-content :where(ul, ol) {
  margin-block: var(--typeset-flow, 1.25em) 0;
  padding-inline-start: 1.5em;
}

.md-content :where(li) {
  margin-block-start: 0.5em;
  padding-inline-start: 0.4em;
}

.md-content :where(li > p, li > ul, li > ol) {
  margin-block-start: 0.5em;
}

.md-content :where(ul > li)::marker,
.md-content :where(ol > li)::marker {
  color: var(--typeset-muted);
}

/* ===== 行内代码 ===== */
.md-content :where(:not(pre) > code) {
  background: var(--muted);
  border-radius: min(calc(var(--radius-sm) * 0.6), 0.35em);
  padding: 0.125em 0.3em;
  font-family: var(--typeset-font-mono);
  font-size: 0.85em;
  transition: background-color 0.4s ease;
}

/* 标题里的行内代码不跟着标题放大 */
.md-content :where(:is(h1, h2, h3, h4) :is(code)) {
  font-size: 0.9em;
}

/* ===== 引用与分割线 ===== */
.md-content :where(blockquote) {
  margin-block: var(--typeset-flow, 1.25em) 0;
  margin-inline: 0;
  padding-inline-start: 1em;
  color: var(--muted-foreground);
  border-inline-start: 2px solid var(--typeset-rule);
  transition: border-color 0.4s ease, color 0.4s ease;
}

.md-content :where(hr) {
  border: 0;
  border-block-start: 1px solid var(--typeset-rule);
  margin-block: calc(var(--typeset-flow, 1.25em) * 2.4) 0;
  transition: border-color 0.4s ease;
}

/* ===== 标注块 =====
   :::tip[标题] 与 > [!TIP] 两种写法输出同一种卡片。
   色相只承担类型区分，标题文字另有类型名/自定义文案，不靠颜色单独传达状态。 */
.md-content .md-callout {
  --callout-color: var(--info);
  margin-block: var(--typeset-flow, 1.25em) 0;
  padding: 0.875em 1em;
  border: 1px solid color-mix(in srgb, var(--callout-color) 30%, var(--border));
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--callout-color) 8%, var(--background));
  transition: background-color 0.4s ease, border-color 0.4s ease;
}

.md-content .md-callout--note,
.md-content .md-callout--info {
  --callout-color: var(--info);
}

.md-content .md-callout--tip {
  --callout-color: var(--success);
}

.md-content .md-callout--important {
  --callout-color: var(--important);
}

.md-content .md-callout--warning {
  --callout-color: var(--warning);
}

.md-content .md-callout--caution {
  --callout-color: var(--destructive);
}

.md-content .md-callout-title {
  display: flex;
  align-items: center;
  gap: 0.5em;
  margin: 0;
  /* 纯色相直接做小字会偏浅，混入前景色保证深浅两套主题下都够读 */
  color: color-mix(in srgb, var(--callout-color) 72%, var(--foreground));
  /* 标题不得比正文小：与正文同字号，靠字重与颜色分层 */
  font-size: 1em;
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: 0.02em;
}

.md-content .md-callout-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: var(--radius-full);
  corner-shape: round;
  background: currentColor;
}

.md-content .md-callout-body {
  color: var(--foreground);
}

.md-content .md-callout-body > :first-child {
  margin-block-start: 0;
}

/* GitHub 写法里标记单独占一行时，会留下一个空段落 */
.md-content .md-callout-body > p:empty {
  display: none;
}

/* ===== 图片 =====
   只作用于 Markdown 生成的图片（渲染时打 data-md-image）。文档页里还挂着
   打赏卡这类组件，它们的装饰图片不该吃到正文图片的外边距与圆角。 */
.md-content img[data-md-image] {
  display: block;
  max-width: 100%;
  height: auto;
  margin-block: var(--typeset-flow, 1.25em) 0;
  margin-inline: auto;
  border-radius: var(--radius-lg);
  cursor: zoom-in;
  transition: opacity 0.2s ease;
}

/* 原始 HTML 图片保持作者给定的尺寸与行内排版，只接入灯箱 */
.md-content img[data-md-lightbox] {
  cursor: zoom-in;
  transition: opacity 0.2s ease;
}

/* ===== 表格：只有横线，不画外框与表头底色 ===== */
.md-content :where(table) {
  max-width: 100%;
  margin-block: var(--typeset-flow, 1.25em) 0;
  border-collapse: separate;
  border-spacing: 0;
  border-block-end: 1px solid var(--typeset-rule);
  font-size: 1em;
  font-variant-numeric: tabular-nums;
  line-height: 1.5;
  transition: border-color 0.4s ease;
}

.md-content :where(thead th) {
  padding: 0.65em 1em;
  text-align: start;
  white-space: nowrap;
  font-weight: 500;
}

.md-content :where(:is(tbody, tfoot) :is(td, th)) {
  padding: 0.75em 1em;
  text-align: start;
  vertical-align: top;
  border-block-start: 1px solid var(--typeset-rule);
  transition: border-color 0.4s ease;
}

.md-content :where(tbody th, tfoot th) {
  font-weight: 500;
}

.md-content :where(th:first-child, td:first-child) {
  padding-inline-start: 0;
}

.md-content .md-table-scroll {
  margin-block-start: var(--typeset-flow, 1.25em);
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior-x: contain;
  -webkit-overflow-scrolling: touch;
}

.md-content .md-table-scroll > table {
  width: max-content;
  min-width: 100%;
  margin-block-start: 0;
}

/* 窄屏不换行、整表横滚：多列表格在手机上一换行就会被拉成很高的竖井。
   桌面保留换行，长文本列按正文栏折行。 */
@media (max-width: 767px) {
  .md-content .md-table-scroll :is(th, td) {
    white-space: nowrap;
  }
}

/* ===== 代码块 ===== */
.md-content .md-code {
  --md-code-bg: var(--muted);
  margin-block: var(--typeset-flow, 1.25em) 0;
  margin-inline: 0;
  background: var(--md-code-bg);
  border-radius: var(--radius-lg);
  overflow: hidden;
  transition: background-color 0.4s ease;
}

.md-content .md-code-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 32px;
  padding-inline: 12px 6px;
  border-block-end: 1px solid var(--border);
  background: color-mix(in srgb, var(--foreground) 4%, var(--md-code-bg));
  font-family: var(--typeset-font-mono);
  transition: background-color 0.4s ease, border-color 0.4s ease;
}

.md-content .md-code-lang {
  font-size: 12px;
  line-height: 1;
  letter-spacing: 0.02em;
  color: var(--typeset-muted);
}

.md-content .md-code-copy {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  margin-inline-start: auto;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--typeset-muted);
  cursor: pointer;
  transition: background-color 0.2s ease, color 0.2s ease;
}

.md-content .md-code-copy:hover {
  background: var(--accent);
  color: var(--foreground);
}

.md-content .md-code-copy:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
}

.md-content .md-code-copy svg {
  width: 14px;
  height: 14px;
}

.md-content .md-code-copy .md-code-check {
  display: none;
}

.md-content .md-code-copy.is-copied .md-code-copy-icon {
  display: none;
}

.md-content .md-code-copy.is-copied .md-code-check {
  display: block;
  color: var(--success);
}

.md-content .md-code-pre {
  margin: 0;
  padding: 0;
  background: transparent;
  border-radius: 0;
  font-family: var(--typeset-font-mono);
  font-size: 0.875em;
  line-height: 1.5;
  tab-size: 2;
  overflow-x: auto;
  overscroll-behavior-x: contain;
}

.md-content .md-code-pre code {
  display: grid;
  min-width: 100%;
  padding-block: 0.875em;
  counter-reset: md-code-line;
  background: transparent;
  border: 0;
  font: inherit;
}

.md-content .md-code-line {
  position: relative;
  display: block;
  padding-inline-end: 1em;
  white-space: pre;
}

/* 行号随代码横向滚动时钉在左侧，底色必须与代码块一致才能盖住滑过的代码 */
.md-content .md-code-line::before {
  content: counter(md-code-line);
  counter-increment: md-code-line;
  position: sticky;
  left: 0;
  z-index: 1;
  display: inline-block;
  width: 2.5em;
  margin-inline-end: 0.75em;
  padding-inline-end: 0.75em;
  text-align: end;
  color: var(--subtle-foreground);
  background: var(--md-code-bg);
  font-variant-numeric: tabular-nums;
  user-select: none;
  transition: background-color 0.4s ease;
}

/* 滚动条统一细样式，避免默认滚动条破坏圆角与留白 */
.md-content .md-code-pre,
.md-content .md-table-scroll {
  scrollbar-width: thin;
  scrollbar-color: var(--scrollbar) transparent;
}

.md-content .md-code-pre::-webkit-scrollbar,
.md-content .md-table-scroll::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}

.md-content .md-code-pre::-webkit-scrollbar-track,
.md-content .md-table-scroll::-webkit-scrollbar-track {
  background: transparent;
}

.md-content .md-code-pre::-webkit-scrollbar-thumb,
.md-content .md-table-scroll::-webkit-scrollbar-thumb {
  background: var(--scrollbar);
  border-radius: var(--radius-full);
  corner-shape: round;
}

.md-content .md-code-pre::-webkit-scrollbar-thumb:hover,
.md-content .md-table-scroll::-webkit-scrollbar-thumb:hover {
  background: var(--scrollbar-hover);
}

/* 列表项里的块级内容紧跟上一行文字，沿用正文的 flow 段前距会把行与引用/代码拆开。
   引用、表格、代码块、标注块统一收成半行；首个子块仍由下面的首尾收敛归零。 */
.md-content :where(li) > :is(blockquote, table, figure, pre, .md-table-scroll, .md-code, .md-callout):not(:first-child) {
  margin-block-start: 0.5em;
}

/* ===== 首尾间距收敛 ===== */
.md-content > :where(:first-child),
.md-content > :where(:first-child) > :where(:first-child),
.md-content :where(li > :first-child, blockquote > :first-child, td > :first-child, th > :first-child, figure > :first-child) {
  margin-block-start: 0;
}

/* ===== 代码高亮配色 =====
   与 Naive Code（Atom One）同色相，只是改成项目的语义变量 */
.md-content .hljs-comment,
.md-content .hljs-quote {
  color: var(--syntax-comment);
  font-style: italic;
}
.md-content .hljs-keyword,
.md-content .hljs-doctag,
.md-content .hljs-formula {
  color: var(--syntax-keyword);
  font-weight: 600;
}
.md-content .hljs-section,
.md-content .hljs-name,
.md-content .hljs-selector-tag,
.md-content .hljs-deletion,
.md-content .hljs-subst {
  color: var(--syntax-tag);
}
.md-content .hljs-literal {
  color: var(--syntax-literal);
}
.md-content .hljs-string,
.md-content .hljs-regexp,
.md-content .hljs-addition,
.md-content .hljs-attribute,
.md-content .hljs-meta-string {
  color: var(--syntax-string);
}
.md-content .hljs-built_in,
.md-content .hljs-class .hljs-title {
  color: var(--syntax-builtin);
}
.md-content .hljs-attr,
.md-content .hljs-variable,
.md-content .hljs-template-variable,
.md-content .hljs-type,
.md-content .hljs-selector-class,
.md-content .hljs-selector-attr,
.md-content .hljs-selector-pseudo,
.md-content .hljs-number {
  color: var(--syntax-attr);
}
.md-content .hljs-symbol,
.md-content .hljs-bullet,
.md-content .hljs-link,
.md-content .hljs-meta,
.md-content .hljs-selector-id,
.md-content .hljs-title {
  color: var(--syntax-title);
}
.md-content .hljs-emphasis {
  font-style: italic;
}
.md-content .hljs-strong {
  font-weight: 600;
}

/* ===== 图片可放大 ===== */
.md-content img[data-md-image]:hover,
.md-content img[data-md-lightbox]:hover {
  opacity: 0.92;
}

.md-content img[data-md-image]:focus-visible,
.md-content img[data-md-lightbox]:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 3px;
}

/* ===== 流光渐变文字 ===== */
.md-content :where(.shimmer),
.md-content :where(.shimmer *),
.md-content :where(.shimmer-bluered),
.md-content :where(.shimmer-bluered *),
.md-content :where(.shimmer-redgreen),
.md-content :where(.shimmer-redgreen *) {
  display: inline-block;
  font-weight: 700;
  color: transparent;
  background-size: 200% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  animation: shimmer-flow 2.8s linear infinite;
}

/* 蓝紫科技（默认） */
.md-content :where(.shimmer),
.md-content :where(.shimmer *) {
  background-image: linear-gradient(
    105deg,
    #3B5EF5 0%,
    #6D5AF6 18%,
    #9B6CFA 36%,
    #C0A0FC 50%,
    #9B6CFA 64%,
    #6D5AF6 82%,
    #3B5EF5 100%
  );
}

/* 蓝红光谱 */
.md-content :where(.shimmer-bluered),
.md-content :where(.shimmer-bluered *) {
  background-image: linear-gradient(
    105deg,
    #2563EB 0%,
    #7C3AED 18%,
    #DC2626 38%,
    #F87171 50%,
    #DC2626 62%,
    #7C3AED 82%,
    #2563EB 100%
  );
}

/* 红绿跃迁 */
.md-content :where(.shimmer-redgreen),
.md-content :where(.shimmer-redgreen *) {
  background-image: linear-gradient(
    105deg,
    #E04040 0%,
    #F59E0B 18%,
    #10B981 38%,
    #6EE7B7 50%,
    #10B981 62%,
    #F59E0B 82%,
    #E04040 100%
  );
}

@keyframes shimmer-flow {
  from { background-position: 200% 0; }
  to   { background-position: -200% 0; }
}

/* ===== iframe ===== */
.md-content iframe {
  max-width: 100%;
  margin-inline: auto;
  border-radius: var(--radius-xl);
}

/* 深色模式下给 iframe 添加滤镜 */
[data-theme='dark'] .md-content iframe {
  filter: brightness(0.6);
}
</style>
