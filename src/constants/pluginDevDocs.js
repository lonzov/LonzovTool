import {
  Bug24Regular,
  CloudArrowUp24Regular,
  Code24Regular,
  Database24Regular,
  DocumentBulletList24Regular,
  Rocket24Regular,
  TextFont24Regular,
} from '@vicons/fluent'

/**
 * 插件开发文档的页面清单。
 *
 * 路由、侧边栏、上一页/下一页共用这一份：新增一页只需在这里加一项，
 * 同时在 router 的 DOCS_META_MAP / KNOWN_DOCS 补上 SEO 与预渲染配置。
 *
 * navTitle 是侧边栏里的短标题，不写时用 title；title 同时用于上一篇/下一篇。
 */
export const PLUGIN_DEV_DOCS = [
  {
    docName: 'plugin-dev',
    path: '/docs/plugin-dev',
    title: '快速开始',
    navTitle: '第一个插件',
    icon: Rocket24Regular,
    file: '../docs/plugin-dev.md',
  },
  {
    docName: 'plugin-dev/parameters',
    path: '/docs/plugin-dev/parameters',
    title: '参数',
    icon: TextFont24Regular,
    file: '../docs/plugin-dev/parameters.md',
  },
  {
    docName: 'plugin-dev/rawtext',
    path: '/docs/plugin-dev/rawtext',
    title: '元素',
    icon: Code24Regular,
    file: '../docs/plugin-dev/rawtext.md',
  },
  {
    docName: 'plugin-dev/display',
    path: '/docs/plugin-dev/display',
    title: '展示',
    icon: DocumentBulletList24Regular,
    file: '../docs/plugin-dev/display.md',
  },
  {
    docName: 'plugin-dev/storage',
    path: '/docs/plugin-dev/storage',
    title: '存储',
    icon: Database24Regular,
    file: '../docs/plugin-dev/storage.md',
  },
  {
    docName: 'plugin-dev/debug',
    path: '/docs/plugin-dev/debug',
    title: '调试',
    icon: Bug24Regular,
    file: '../docs/plugin-dev/debug.md',
  },
  {
    docName: 'plugin-dev/publish',
    path: '/docs/plugin-dev/publish',
    title: '上架',
    icon: CloudArrowUp24Regular,
    file: '../docs/plugin-dev/publish.md',
  },
]

/** 接口列表是查表页，不参与上一篇/下一篇的教程顺序 */
export const PLUGIN_DEV_API_DOC = {
  docName: 'plugin-dev/api',
  path: '/docs/plugin-dev/api',
  title: '接口列表',
  icon: Code24Regular,
  file: '../docs/plugin-dev/api.md',
}


export function normalizeDocPath(value) {
  const path = String(value ?? '').trim()
  return path.replace(/\/+$/, '') || '/'
}

/** 按文档名找教程页；docName 可能是动态路由透传的带斜杠路径 */
export function findPluginDevDoc(docName) {
  const name = normalizeDocPath(docName)
  return PLUGIN_DEV_DOCS.find(page => normalizeDocPath(page.docName) === name) || null
}

/** 按文档名找接口列表页 */
export function findPluginDevApiDoc(docName) {
  return normalizeDocPath(docName) === normalizeDocPath(PLUGIN_DEV_API_DOC.docName)
    ? PLUGIN_DEV_API_DOC
    : null
}


/** 按当前路由路径找页面，用于侧边栏高亮 */
export function findPluginDevDocByPath(path) {
  const current = normalizeDocPath(path)
  return PLUGIN_DEV_DOCS.find(page => normalizeDocPath(page.path) === current) || null
}
