import { expect } from '@playwright/test'

export const PLUGIN_ICON = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

export function makePlugin({ id, name, version = '1.0.0', changelog = '', preview = '' }) {
  return {
    plugin_key: `7/${id}`,
    plugin_id: id,
    owner_uid: 7,
    name,
    author: '测试作者',
    author_uid: 7,
    version,
    summary: `${name}的摘要`,
    description: `${name}的详细说明`,
    category: '文本生成',
    tags: ['示例'],
    license: 'open',
    bytes: 512,
    downloads: 0,
    has_changelog: Boolean(changelog),
    preview,
    icon: PLUGIN_ICON,
  }
}

export function addPlugin(state, item, { changelog = '', source = '' } = {}) {
  item.has_changelog = Boolean(changelog || item.has_changelog)
  state.items.push(item)
  state.details[item.plugin_key] = {
    manifest: {
      id: item.plugin_id,
      name: item.name,
      version: item.version,
      apiVersion: 1,
      author: item.author,
      description: item.description,
      category: item.category,
      tags: item.tags,
      license: item.license,
      fields: [],
      ...(item.preview ? { preview: item.preview } : {}),
    },
    source: source || 'export default { generate(input) { return { text: `生成：${input.text || \'\'}` } } }',
  }
  if (changelog) state.changelogs[`${item.plugin_key}@${item.version}`] = changelog
  return item
}

/** 模拟市场发布了新版本；下一次检查更新应发现升级 */
export function setOfferVersion(state, key, version, { changelog = '' } = {}) {
  const item = state.items.find(entry => entry.plugin_key === key)
  if (!item) throw new Error(`unknown plugin ${key}`)
  item.version = version
  item.has_changelog = Boolean(changelog)
  state.marketVersion = `m-${version}-${key}`
  const detail = state.details[key]
  detail.manifest = { ...detail.manifest, version }
  if (changelog) state.changelogs[`${key}@${version}`] = changelog
}

export function createMarketState(plugins = []) {
  const state = {
    marketVersion: 'm-1',
    items: [],
    details: {},
    changelogs: {},
    detailIncomplete: false,
    offline: false,
    changelogFail: false,
    account: null,
    submitted: null,
  }
  for (const plugin of plugins) {
    addPlugin(state, plugin.item, { changelog: plugin.changelog || '', source: plugin.source || '' })
  }
  return state
}

export async function mockPluginMarket(page, state) {
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    const json = (body, status = 200, headers = {}) => route.fulfill({
      status,
      contentType: 'application/json',
      headers,
      body: JSON.stringify(body),
    })

    if (state.offline) return route.abort('internetdisconnected').catch(() => {})

    if (path === '/api/v1/versions') return json({ plugins: state.marketVersion })
    if (path === '/api/v1/plugins') {
      const pageNo = Number(url.searchParams.get('page')) || 1
      return json(
        {
          items: pageNo === 1 ? state.items : [],
          total: state.items.length,
          page: pageNo,
          categories: ['文本生成'],
          tags: ['示例'],
        },
        200,
        { 'X-Plugins-Version': state.marketVersion },
      )
    }
    if (path === '/api/v1/account/me') {
      if (state.account) return json({ account: state.account })
      return json({ error: { code: 'unauthorized', message: '请先登录' } }, 401)
    }
    if (path === '/api/v1/tiers') {
      return json({
        tiers: [
          { tier: 0, name: 'Lv.0', quotas: { plugin_pending: 0, plugin_daily: 0 } },
          { tier: 1, name: 'Lv.1', quotas: { plugin_pending: 1, plugin_daily: 1 } },
          { tier: 2, name: 'Lv.2', quotas: { plugin_pending: 3, plugin_daily: 5 } },
        ],
      })
    }
    if (path === '/api/v1/plugins/submissions/restriction') {
      return json({ banned: false })
    }
    if (path === '/api/v1/plugins/submissions' && request.method() === 'POST') {
      state.submitted = JSON.parse(request.postData() || '{}')
      return json({
        id: 99,
        status: 'pending',
        plugin_key: `${state.account?.uid || 0}/${state.submitted.plugin_id}`,
      }, 201)
    }

    let match = path.match(/^\/api\/v1\/plugins\/([^/]+)\/([^/]+)\/download-challenge$/)
    if (match) return json({ error: { code: 'not_found', message: '跳过下载计数' } }, 404)

    match = path.match(/^\/api\/v1\/plugins\/([^/]+)\/([^/]+)\/changelog$/)
    if (match) {
      if (state.changelogFail) {
        return json({ error: { code: 'server_error', message: '更新日志服务暂时不可用' } }, 503)
      }
      const key = `${decodeURIComponent(match[1])}/${decodeURIComponent(match[2])}`
      const version = url.searchParams.get('v') || ''
      return json({ changelog: state.changelogs[`${key}@${version}`] || state.changelogs[key] || '' })
    }

    match = path.match(/^\/api\/v1\/plugins\/([^/]+)\/([^/]+)$/)
    if (match) {
      const key = `${decodeURIComponent(match[1])}/${decodeURIComponent(match[2])}`
      if (state.detailIncomplete) {
        return json({ name: state.items.find(item => item.plugin_key === key)?.name || '', manifest: null, source: '' })
      }
      const item = state.items.find(entry => entry.plugin_key === key)
      const detail = state.details[key]
      if (!item || !detail) return json({ error: { code: 'not_found', message: '插件不存在' } }, 404)
      return json({ ...item, ...detail, version: item.version, has_changelog: item.has_changelog })
    }

    return json({})
  })
}

export async function gotoPluginTool(page, { betaSeen = true } = {}) {
  await page.addInitScript((seen) => {
    try {
      if (seen) localStorage.setItem('lonzovtool-plugin-beta-notice', '1')
      else localStorage.removeItem('lonzovtool-plugin-beta-notice')
    } catch {
      // 无存储环境下由测试自身兜底
    }
  }, betaSeen)
  await page.goto('/c/raw-json/')
  await page.waitForFunction(() => (
    [...document.querySelectorAll('button')].some(button => (
      button.getAttribute('aria-label') === '设置' || button.innerText.trim() === '设置'
    ))
  ), null, { timeout: 15_000 })
}

export async function openPluginDrawer(page, { tab = 'discover' } = {}) {
  await page.evaluate(() => {
    const button = [...document.querySelectorAll('button')].find(entry => (
      entry.getAttribute('aria-label') === '设置' || entry.innerText.trim() === '设置'
    ))
    button?.click()
  })
  await page.locator('.rj-nav-row').filter({ hasText: '插件' }).first().click()
  await page.locator('.plugin-tabs').waitFor({ state: 'visible' })
  const beta = page.locator('.n-modal').filter({ hasText: '插件系统测试版' })
  if (await beta.isVisible().catch(() => false)) return
  const label = tab === 'installed' ? '已安装' : tab === 'import' ? '导入' : '发现'
  await page.locator('.n-tabs-tab').filter({ hasText: label }).click()
  await page.locator('.plugin-tab-head').first().waitFor({ state: 'visible' })
}

export async function openInstalledTab(page) {
  await page.locator('.n-tabs-tab').filter({ hasText: '已安装' }).click()
  await page.locator('.plugin-tab-actions').waitFor({ state: 'visible' })
}

export async function installFromDiscover(page, name) {
  await page.locator('.plugin-card:not(.plugin-card--installed)').filter({ hasText: name }).getByRole('button', { name: `安装「${name}」` }).click()
  const risk = page.locator('.n-modal').filter({ hasText: '请谨慎安装插件' })
  await expect(risk).toBeVisible()
  await risk.getByRole('button', { name: '安装', exact: true }).click()
  await expect(page.locator('.n-message').filter({ hasText: `已安装「${name}」` })).toBeVisible()
  await expect(risk).toBeHidden()
}

export async function openCardMenu(page, name, optionText, { installed = false } = {}) {
  const card = installed
    ? page.locator('.plugin-card--installed').filter({ hasText: name })
    : page.locator('.plugin-card:not(.plugin-card--installed)').filter({ hasText: name })
  await card.getByRole('button', { name: '插件操作' }).click()
  await page.locator('.n-dropdown-option').filter({ hasText: optionText }).click()
}
