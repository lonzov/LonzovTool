import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * 生成给 AI agent 直接抓取的 Markdown 文档集。
 *
 * 源文件与站点文档共用一份（src/docs/plugin-dev*.md），构建前重新生成，
 * 避免站点教程和 agent 文档各写一份后分叉。
 *
 * 输出：
 *   public/agent/plugin-dev/index.md        索引与阅读说明
 *   public/agent/plugin-dev/*.md            各篇正文
 *   public/llms.txt                         指向索引的发现入口
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DOCS_DIR = join(ROOT, 'src/docs')
const OUT_DIR = join(ROOT, 'public/agent/plugin-dev')
const SITE_URL = 'https://tool.lonzov.top'
const AGENT_UA = 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; plugin-agent)'

const PAGES = [
  {
    file: 'quickstart.md',
    sitePath: '/docs/plugin-dev',
    source: join(DOCS_DIR, 'plugin-dev.md'),
    title: '快速开始',
    description: '插件是什么、第一个可运行插件、导入与运行。',
    // 站点页面末尾的 AI 提示词是给人类读者的入口，agent 文档里不需要
    stripSections: ['AI开发'],
  },
  {
    file: 'parameters.md',
    sitePath: '/docs/plugin-dev/parameters',
    source: join(DOCS_DIR, 'plugin-dev/parameters.md'),
    title: '参数',
    description: '参数表单、七种控件与 input.options 的取值规则。',
  },
  {
    file: 'rawtext.md',
    sitePath: '/docs/plugin-dev/rawtext',
    source: join(DOCS_DIR, 'plugin-dev/rawtext.md'),
    title: '元素',
    description: '输出 rawtext 元素、四种元素类型与 § 样式。',
  },
  {
    file: 'display.md',
    sitePath: '/docs/plugin-dev/display',
    source: join(DOCS_DIR, 'plugin-dev/display.md'),
    title: '展示',
    description: '用 display.markdown 输出只展示、不写入元素条的内容。',
  },
  {
    file: 'storage.md',
    sitePath: '/docs/plugin-dev/storage',
    source: join(DOCS_DIR, 'plugin-dev/storage.md'),
    title: '存储',
    description: '字段持久化与 input.storage 的用法和限制。',
  },
  {
    file: 'debug.md',
    sitePath: '/docs/plugin-dev/debug',
    source: join(DOCS_DIR, 'plugin-dev/debug.md'),
    title: '调试',
    description: '预览机制、日志与常见报错对照。',
  },
  {
    file: 'publish.md',
    sitePath: '/docs/plugin-dev/publish',
    source: join(DOCS_DIR, 'plugin-dev/publish.md'),
    title: '上架',
    description: 'zip 打包、完整清单字段、author 含义与提交市场。',
  },
  {
    file: 'api.md',
    sitePath: '/docs/plugin-dev/api',
    source: join(DOCS_DIR, 'plugin-dev/api.md'),
    title: '接口列表',
    description: '包格式、清单与参数字段、generate 输入输出、元素、storage 与运行限制的速查表。',
  },
]

// 站点内链 → agent 文档相对链接；以后文档里新增 /docs/plugin-dev/... 链接也能被改写成可抓取路径
const SITE_LINK_MAP = Object.fromEntries(
  PAGES.map(page => [page.sitePath, `./${page.file}`]).sort((a, b) => b[0].length - a[0].length),
)

const CALLOUT_OPEN = /^(\s*):::([a-z]+)(?:\[([^\]]*)\])?\s*$/
const CALLOUT_CLOSE = /^\s*:::\s*$/
const CALLOUT_TITLES = {
  note: '说明',
  tip: '提示',
  info: '说明',
  important: '重点',
  warning: '注意',
  caution: '警告',
}

function toAgentMarkdown(text) {
  const lines = text.split('\n')
  const out = []
  for (const line of lines) {
    const open = line.match(CALLOUT_OPEN)
    if (open) {
      const indent = open[1]
      const title = (open[3] || '').trim() || CALLOUT_TITLES[open[2]] || open[2]
      // 标注块在纯 Markdown 里没有语法，降级为引用块标题；空行避免正文被当成引用续行
      out.push(`${indent}> **${title}**`, '')
      continue
    }
    if (CALLOUT_CLOSE.test(line)) continue
    out.push(line)
  }

  let result = out.join('\n')
  for (const [from, to] of Object.entries(SITE_LINK_MAP)) {
    result = result.split(`](${from})`).join(`](${to})`)
    result = result.split(`](${from}/)`).join(`](${to})`)
  }

  // 文档块之间可能因为移除 ::: 留下多余空行
  result = result.replace(/\n{3,}/g, '\n\n').trimEnd() + '\n'
  if (result.includes(':::')) {
    throw new Error('agent 文档里仍有未转换的标注块')
  }
  return result
}

function stripSections(markdown, titles) {
  const lines = markdown.split('\n')
  const out = []
  let skipping = false
  for (const line of lines) {
    if (line.startsWith('## ')) {
      skipping = titles.includes(line.trim().replace(/^##\s+/, ''))
    }
    if (!skipping) out.push(line)
  }
  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\n---\s*$/, '')
    .trimEnd() + '\n'
}

function withHeader(markdown) {
  const note = [
    '> 本文件是「T显编辑器插件开发」AI 文档集的一篇，索引见 [index.md](./index.md)。',
    `> 请求本文档及子文档时请使用 User-Agent: \`${AGENT_UA}\`。`,
    '',
  ].join('\n')
  return `${note}\n${markdown}`
}

function buildIndex() {
  const lines = [
    '# T显编辑器插件开发：AI 文档索引',
    '',
    '这是给 AI agent 阅读的插件开发文档入口。按需读取下面的文档，不要凭记忆猜字段。',
    '',
    '## 抓取要求',
    '',
    `- 请求本页和所有子文档时，请设置请求头 \`User-Agent: ${AGENT_UA}\`。`,
    '- 子文档链接是相对本文件所在目录的路径，按链接读取即可。',
    '- 文档对应宿主 `apiVersion: 1`；长度按 UTF-16 字符数计算。',
    '',
    '## 推荐阅读顺序',
    '',
    '1. 先读 [快速开始](./quickstart.md)，了解包格式、`@plugin` 清单与 `generate` 契约。',
    '2. 按任务读取 [参数](./parameters.md)、[元素](./rawtext.md)、[展示](./display.md)、[存储](./storage.md)。',
    '3. 遇到报错先查 [调试](./debug.md)。',
    '4. 需要上架或更新已上架插件时读 [上架](./publish.md)。',
    '5. 查具体字段、返回值与限制时读 [接口列表](./api.md)，它是全部接口的速查表。',
    '',
    '## 文档列表',
    '',
    ...PAGES.map(page => `- [${page.title}](./${page.file})：${page.description}`),
    '',
    '## 硬约束速览',
    '',
    '- 插件是单文件 ES module，文件里要有严格 JSON 的 `/* @plugin {…} */` 清单块；宿主取文件里第一个这样的块，建议写在开头。',
    '- 插件不能加载外部模块或文件，入口脚本必须自包含；`eval` / `new Function` 也被禁用。',
    '- 插件在独立沙箱 Worker 中运行，拿不到页面 DOM、Cookie、浏览器存储，也不能访问网络；单次运行限 5 秒。它会收到 `input.text`、`input.options`、`input.palette`、`input.plugin`、`input.storage`。',
    '- 清单字段按类型严格校验；`version` 为 1–4 段数字；`submissions`、`changelog`、`download`、`download-challenge` 是保留 id。',
    '- 展示区与更新日志禁用原始 HTML，也不加载外链图片，只支持 `data:image/(png|jpeg|webp);base64,` 内联位图。',
    '- `generate(input)` 返回 `{ text }`、`{ elements }` 或 `{ display: { markdown } }` 之一。',
    '- `text` 非空且 ≤20000 字；`elements` 为 1–100 个元素；`display.markdown` 非空且 ≤20000 字。',
    '- `selector` 字段只要求是以 `@` 开头的字符串，选择器参数由游戏解释，宿主不校验。',
    '',
    '## 相关站点页面',
    '',
    `- 人类阅读的教程：${SITE_URL}/docs/plugin-dev`,
    `- 接口列表：${SITE_URL}/docs/plugin-dev/api`,
    '',
  ]
  return lines.join('\n')
}

function main() {
  if (existsSync(OUT_DIR)) rmSync(OUT_DIR, { recursive: true, force: true })
  mkdirSync(OUT_DIR, { recursive: true })

  for (const page of PAGES) {
    if (!existsSync(page.source)) {
      throw new Error(`缺少文档源文件：${page.source}`)
    }
    const source = readFileSync(page.source, 'utf8')
    const stripped = page.stripSections?.length
      ? stripSections(source, page.stripSections)
      : source
    const markdown = withHeader(toAgentMarkdown(stripped))
    writeFileSync(join(OUT_DIR, page.file), markdown, 'utf8')
  }

  writeFileSync(join(OUT_DIR, 'index.md'), buildIndex(), 'utf8')

  const llms = [
    '# 小舟工具箱 - T显编辑器插件文档',
    '',
    `- AI 文档索引：${SITE_URL}/agent/plugin-dev/index.md`,
    `- 请求文档请使用 User-Agent: ${AGENT_UA}`,
    '',
  ].join('\n')
  writeFileSync(join(ROOT, 'public/llms.txt'), llms, 'utf8')

  console.log(`[agent-docs] 已生成 ${PAGES.length + 1} 篇文档到 public/agent/plugin-dev/`)
}

main()
