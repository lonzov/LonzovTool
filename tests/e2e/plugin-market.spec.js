import { Buffer } from 'node:buffer'
import { expect, test } from '@playwright/test'
import {
  addPlugin,
  createMarketState,
  gotoPluginTool,
  installFromDiscover,
  makePlugin,
  mockPluginMarket,
  openCardMenu,
  openInstalledTab,
  openPluginDrawer,
  setOfferVersion,
} from './helpers/pluginMarket.js'

const PLUGIN_A = '7/demo.text'
const PLUGIN_B = '7/demo.other'

function storageKey(uid, key) {
  return `plugins-v2-${uid.length}-${uid}-${key}`
}

async function openDetail(page, name) {
  await openCardMenu(page, name, '查看详情')
  const modal = page.locator('.n-modal').filter({ hasText: '插件详情' })
  await expect(modal).toBeVisible()
  return modal
}

test('首次打开插件抽屉展示测试版提示，关闭后记录已读且不再弹', async ({ page }) => {
  const state = createMarketState([{ item: makePlugin({ id: 'demo.text', name: '示例插件' }) }])
  await mockPluginMarket(page, state)
  await gotoPluginTool(page, { betaSeen: false })
  await openPluginDrawer(page)

  const beta = page.locator('.n-modal').filter({ hasText: '插件系统测试版' })
  await expect(beta).toBeVisible()
  await expect(beta).toContainText('建议反馈')
  await expect(beta.getByRole('button', { name: '去反馈' })).toBeVisible()
  await expect(beta.getByRole('button', { name: '知道了' })).toBeVisible()
  await expect(page.locator('.n-drawer').filter({ has: page.locator('.plugin-tabs') })).toContainText('插件 (beta)')

  await beta.getByRole('button', { name: '知道了' }).click()
  await expect(beta).toBeHidden()
  expect(await page.evaluate(() => localStorage.getItem('lonzovtool-plugin-beta-notice'))).toBe('1')

  const drawer = page.locator('.n-drawer').filter({ has: page.locator('.plugin-tabs') })
  await drawer.locator('.n-base-close').click()
  await expect(drawer).toBeHidden()

  await openPluginDrawer(page)
  await expect(page.locator('.n-modal').filter({ hasText: '插件系统测试版' })).toBeHidden()
  await expect(drawer).toContainText('插件 (beta)')
})

test('插件详情展示插件 ID、复制按钮、行首图标与默认折叠的更新日志', async ({ page }) => {
  const previewRaw = '{"rawtext":[{"text":"§6预览演示\\n第二行"}]}'
  const state = createMarketState([
    {
      item: makePlugin({ id: 'demo.text', name: '示例插件', preview: previewRaw }),
      changelog: '# 1.0.0\n\n- 首次发布\n- 支持参数输出',
    },
  ])
  await mockPluginMarket(page, state)
  await gotoPluginTool(page)
  await openPluginDrawer(page)

  const actions = page.locator('.plugin-card-actions')
  await expect(actions).toHaveCSS('gap', '8px')
  await expect(actions.getByRole('button', { name: '插件操作' })).toHaveClass(/app-btn--outline/)
  const actionSizes = await actions.locator('button').evaluateAll(buttons => buttons.map((button) => {
    const rect = button.getBoundingClientRect()
    return { width: Math.round(rect.width), height: Math.round(rect.height) }
  }))
  expect(actionSizes).toEqual([{ width: 25, height: 25 }, { width: 25, height: 25 }])

  const modal = await openDetail(page, '示例插件')
  await expect(modal.locator('.pd-id-text')).toHaveText(PLUGIN_A)
  const labels = await modal.locator('.pd-fact-label').allTextContents()
  expect(labels.map(text => text.trim())).toEqual(['插件 ID', '分类', '标签', '开源声明', '体积', '下载'])
  expect(await modal.locator('.pd-fact-label .n-icon').count()).toBe(labels.length)
  const copy = modal.getByRole('button', { name: '复制插件 ID' })
  await expect(copy).toHaveClass(/app-btn--outline/)
  await expect(copy).toHaveClass(/app-btn--icon-only/)
  await copy.click()
  await expect(page.locator('.n-message').filter({ hasText: '已复制插件 ID' })).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(PLUGIN_A)

  const toggle = modal.locator('.pd-collapse-toggle')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(modal.locator('.pd-changelog-panel')).toBeHidden()
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(modal.locator('.pd-changelog-panel')).toBeVisible()
  await expect(modal.locator('.pd-changelog-panel')).toContainText('首次发布')
  await expect(modal.locator('.pd-changelog-panel')).toContainText('支持参数输出')
  await expect(modal.locator('.pd-changelog-panel')).not.toContainText('这个版本没有填写更新日志')
  const preview = modal.locator('.pd-preview-section')
  await expect(preview).toBeVisible()
  await expect(preview).toContainText('预览演示')
  await expect(preview).toContainText('第二行')
})

test('导入页对非法清单预览给出单行警告，提交弹窗自动带入并校验后才能提交', async ({ page }) => {
  const state = createMarketState([])
  state.account = { uid: 48, name: '测试账号', email: 'test@example.com' }
  await mockPluginMarket(page, state)
  await gotoPluginTool(page)
  await openPluginDrawer(page, { tab: 'import' })

  const invalidPreview = '{"rawtext":['
  const source = [
    '/* @plugin',
    JSON.stringify({
      id: 'local.preview',
      name: '本地预览插件',
      version: '1.0.0',
      apiVersion: 1,
      author: '本地作者',
      description: '测试本地导入预览',
      category: '示例',
      preview: invalidPreview,
    }),
    '*/',
    "export default { generate() { return { text: 'ok' } } }",
  ].join('\n')
  await page.locator('.plugin-file-input').setInputFiles({
    name: 'local-preview.js',
    mimeType: 'text/javascript',
    buffer: Buffer.from(source, 'utf8'),
  })

  const warning = page.locator('.plugin-preview-warning')
  await expect(warning).toBeVisible()
  await expect(warning).toContainText('预览不符合规范')
  await expect(page.locator('.plugin-draft-meta')).toBeVisible()
  const order = await page.evaluate(() => {
    const warn = document.querySelector('.plugin-preview-warning')
    const meta = document.querySelector('.plugin-draft-meta')
    if (!warn || !meta) return 0
    return warn.compareDocumentPosition(meta) & Node.DOCUMENT_POSITION_FOLLOWING ? 1 : -1
  })
  expect(order).toBe(1)

  await page.locator('.plugin-card').filter({ hasText: '本地预览插件' })
    .getByRole('button', { name: '安装「本地预览插件」' }).click()
  await expect(page.locator('.n-message').filter({ hasText: '已安装「本地预览插件」' })).toBeVisible()
  await openInstalledTab(page)
  await openCardMenu(page, '本地预览插件', '提交到市场', { installed: true })

  const submitModal = page.locator('.n-modal').filter({ hasText: '提交到市场' })
  await expect(submitModal).toBeVisible()
  const previewInput = submitModal.locator('.ps-form .n-form-item')
    .filter({ hasText: '预览（Raw JSON）' }).locator('input')
  await expect(previewInput).toHaveValue(invalidPreview)
  await submitModal.getByRole('button', { name: '提交审核', exact: true }).click()
  await expect(submitModal.locator('.n-form-item-feedback--error')).toContainText('预览不符合要求')
  expect(state.submitted).toBeNull()

  await previewInput.fill('tellraw @a {"rawtext":[{"text":"§6修正后的预览"}]}')
  await submitModal.getByRole('button', { name: '提交审核', exact: true }).click()
  await expect(page.locator('.n-message').filter({ hasText: '已提交审核' })).toBeVisible()
  await expect(submitModal).toBeHidden()
  expect(state.submitted.manifest.preview).toBe('{"rawtext":[{"text":"§6修正后的预览"}]}')
  expect(state.submitted.manifest.preview).not.toContain('\n')
})

test('详情弹窗忽略不合法的清单预览', async ({ page }) => {
  const state = createMarketState([
    {
      item: makePlugin({ id: 'demo.bad-preview', name: '坏预览插件', preview: '{"rawtext":[' }),
      changelog: '# 1.0.0\n\n- 首次发布',
    },
  ])
  await mockPluginMarket(page, state)
  await gotoPluginTool(page)
  await openPluginDrawer(page)
  const modal = await openDetail(page, '坏预览插件')
  await expect(modal.locator('.pd-preview-section')).toHaveCount(0)
  await expect(modal).not.toContainText('预览不规范')
})

test('已安装页卡片同样支持点击预览', async ({ page }) => {
  const previewRaw = '{"rawtext":[{"text":"§6已安装卡片预览"}]}'
  const state = createMarketState([
    { item: makePlugin({ id: 'demo.installed-preview', name: '已安装预览插件', preview: previewRaw }) },
  ])
  await mockPluginMarket(page, state)
  await gotoPluginTool(page)
  await openPluginDrawer(page)
  await installFromDiscover(page, '已安装预览插件')
  await openInstalledTab(page)

  await page.locator('.plugin-card--installed').filter({ hasText: '已安装预览插件' })
    .locator('.plugin-desc:not(.plugin-desc--measure)').click()
  const overlay = page.locator('.plugin-preview-float')
  await expect(overlay).toBeVisible()
  await expect(overlay).toContainText('已安装卡片预览')
  await page.locator('.n-drawer-header').first().click({ position: { x: 120, y: 20 } })
  await expect(overlay).toBeHidden()
})

test('已安装页与发现页更新都直接执行，更新成功后自动打开更新日志', async ({ page }) => {
  const state = createMarketState([
    { item: makePlugin({ id: 'demo.text', name: '示例插件' }), changelog: '# 1.0.0\n\n- 首次发布' },
  ])
  await mockPluginMarket(page, state)
  await gotoPluginTool(page)
  await openPluginDrawer(page)
  await installFromDiscover(page, '示例插件')
  await expect(page.locator('.n-modal').filter({ hasText: '更新日志' })).toBeHidden()

  await openInstalledTab(page)
  await expect(page.getByRole('button', { name: '全部更新' })).toBeHidden()
  await setOfferVersion(state, PLUGIN_A, '1.1.0', { changelog: '# 1.1.0\n\n- 新增更新日志展示' })
  await page.getByRole('button', { name: '检查更新' }).click()
  await expect(page.locator('.n-message').filter({ hasText: '发现 1 个可更新插件' })).toBeVisible()
  await expect(page.getByRole('button', { name: '全部更新' })).toBeVisible()

  await openCardMenu(page, '示例插件', '更新到最新版', { installed: true })
  const changelog = page.locator('.n-modal').filter({ hasText: '更新日志' })
  await expect(changelog).toBeVisible()
  await expect(changelog).toContainText('v1.1.0')
  await expect(changelog).toContainText('新增更新日志展示')
  await changelog.locator('.n-base-close').click()
  await expect(changelog).toBeHidden()
  await expect(page.locator('.plugin-card--installed').filter({ hasText: '示例插件' })).toContainText('v1.1.0')

  await setOfferVersion(state, PLUGIN_A, '1.2.0', { changelog: '# 1.2.0\n\n- 再次更新' })
  await page.getByRole('button', { name: '检查更新' }).click()
  await expect(page.locator('.n-message').filter({ hasText: '发现 1 个可更新插件' }).last()).toBeVisible()
  await page.locator('.n-tabs-tab').filter({ hasText: '发现' }).click()
  await page.getByRole('button', { name: '刷新' }).click()
  const updateCard = page.locator('.plugin-card:not(.plugin-card--installed)').filter({ hasText: '示例插件' })
  await expect(updateCard.getByRole('button', { name: '更新「示例插件」到最新版' })).toBeVisible()
  await updateCard.getByRole('button', { name: '更新「示例插件」到最新版' }).click()
  await expect(changelog).toBeVisible()
  await expect(changelog).toContainText('v1.2.0')
  await changelog.locator('.n-base-close').click()
  await expect(changelog).toBeHidden()
  await openInstalledTab(page)
  await expect(page.locator('.plugin-card--installed').filter({ hasText: '示例插件' })).toContainText('v1.2.0')
  await expect(page.getByRole('button', { name: '全部更新' })).toBeHidden()
})

test('更新日志读取失败给出重试与反馈预填，恢复后可重新加载', async ({ page }) => {
  const state = createMarketState([
    {
      item: makePlugin({ id: 'demo.text', name: '示例插件' }),
      changelog: '# 1.0.0\n\n- 首次发布',
    },
  ])
  state.changelogFail = true
  await mockPluginMarket(page, state)
  await gotoPluginTool(page)
  await openPluginDrawer(page)
  const modal = await openDetail(page, '示例插件')
  await modal.locator('.pd-collapse-toggle').click()

  const notice = modal.locator('.plugin-error-notice')
  await expect(notice).toBeVisible()
  await expect(notice).toContainText('更新日志服务暂时不可用')
  await notice.getByRole('button', { name: '去反馈' }).click()
  const feedback = page.locator('.n-drawer').filter({ hasText: '建议反馈' })
  await expect(feedback).toBeVisible()
  await expect(feedback.locator('input[maxlength="100"]')).toHaveValue('读取更新日志失败：示例插件')
  await expect(feedback.locator('textarea[maxlength="2000"]')).toHaveValue(/7\/demo\.text/)
  await feedback.locator('.n-base-close').click()
  await expect(feedback).toBeHidden()

  state.changelogFail = false
  await notice.getByRole('button', { name: '重试' }).click()
  await expect(modal.locator('.pd-changelog-panel')).toContainText('首次发布')
  await expect(notice).toBeHidden()
})

test('插件市场加载失败给出网络提示，可去反馈并重试恢复列表', async ({ page }) => {
  const state = createMarketState([{ item: makePlugin({ id: 'demo.text', name: '示例插件' }) }])
  await mockPluginMarket(page, state)
  await gotoPluginTool(page)
  state.offline = true
  await page.context().setOffline(true)
  await openPluginDrawer(page)

  const notice = page.locator('.plugin-error-notice')
  await expect(notice).toBeVisible()
  await expect(notice).toContainText('当前网络不可用，请检查网络后重试')
  await notice.getByRole('button', { name: '去反馈' }).click()
  const feedback = page.locator('.n-drawer').filter({ hasText: '建议反馈' })
  await expect(feedback).toBeVisible()
  await expect(feedback.locator('input[maxlength="100"]')).toHaveValue('加载插件市场失败')
  await expect(feedback.locator('textarea[maxlength="2000"]')).toHaveValue(/错误类型：网络不可用/)
  await feedback.locator('.n-base-close').click()
  await expect(feedback).toBeHidden()

  state.offline = false
  await page.context().setOffline(false)
  await notice.getByRole('button', { name: '重试' }).click()
  await expect(page.locator('.plugin-card:not(.plugin-card--installed)').filter({ hasText: '示例插件' })).toBeVisible()
  await expect(notice).toBeHidden()
})

test('全部更新先聚合展示风险提醒，批量完成后不逐个弹更新日志', async ({ page }) => {
  const state = createMarketState([
    { item: makePlugin({ id: 'demo.text', name: '示例插件 A' }) },
    { item: makePlugin({ id: 'demo.other', name: '示例插件 B' }) },
  ])
  await mockPluginMarket(page, state)
  await gotoPluginTool(page)
  await openPluginDrawer(page)
  await installFromDiscover(page, '示例插件 A')
  await installFromDiscover(page, '示例插件 B')
  await openInstalledTab(page)
  await expect(page.getByRole('button', { name: '全部更新' })).toBeHidden()

  await setOfferVersion(state, PLUGIN_A, '1.1.0', { changelog: '# 1.1.0\n\n- A 的更新' })
  await setOfferVersion(state, PLUGIN_B, '1.2.0', { changelog: '# 1.2.0\n\n- B 的更新' })
  await page.getByRole('button', { name: '检查更新' }).click()
  await expect(page.locator('.n-message').filter({ hasText: '发现 2 个可更新插件' })).toBeVisible()

  const toolbar = page.locator('.plugin-tab-actions')
  const labels = (await toolbar.getByRole('button').allTextContents()).map(text => text.trim())
  expect(labels).toEqual(['全部更新', '检查更新'])
  await expect(toolbar.getByRole('button', { name: '全部更新' })).toHaveClass(/app-btn--text/)
  const checkButton = toolbar.getByRole('button', { name: '检查更新' })
  await expect(checkButton).toHaveClass(/app-btn--outline/)
  expect(await checkButton.locator('.n-icon').count()).toBe(0)
  expect(await toolbar.getByRole('button', { name: '全部更新' }).locator('.n-icon').count()).toBe(0)
  const radii = await page.evaluate(() => {
    const button = [...document.querySelectorAll('.plugin-tab-actions button')]
      .find(entry => entry.innerText.trim() === '检查更新')
    const rootStyle = getComputedStyle(document.documentElement)
    return {
      token: rootStyle.getPropertyValue('--radius-md').trim(),
      button: getComputedStyle(button).borderTopLeftRadius,
    }
  })
  expect(radii.button).toBe(radii.token)

  await toolbar.getByRole('button', { name: '全部更新' }).click()
  const batch = page.locator('.n-modal').filter({ hasText: '更新 2 个插件' })
  await expect(batch).toBeVisible()
  await expect(batch).toContainText('请谨慎安装插件')
  await expect(batch).toContainText('我们尽力审查，但无法保证完全安全')
  const items = batch.locator('.batch-item')
  await expect(items).toHaveCount(2)
  const batchNames = (await items.locator('.batch-item-head').allTextContents()).map(text => text.trim())
  expect(batchNames.sort()).toEqual(['示例插件 A', '示例插件 B'])
  expect(await batch.locator('.batch-item-head .batch-item-icon').count()).toBe(2)
  expect(await batch.locator('.risk-facts').count()).toBe(2)
  const riskLabels = await batch.locator('.risk-fact-label').allTextContents()
  expect(riskLabels.every(text => text.trim() && !text.includes('：') && !text.includes(':'))).toBe(true)
  await expect(batch.getByRole('button', { name: '取消' })).toBeVisible()
  await expect(batch.getByRole('button', { name: '信任此作者' })).toHaveCount(0)

  await batch.getByRole('button', { name: '全部更新', exact: true }).click()
  await expect(page.locator('.n-message').filter({ hasText: '已更新 2 个插件' })).toBeVisible()
  await expect(page.locator('.n-modal').filter({ hasText: '更新日志' })).toBeHidden()
  await expect(page.locator('.plugin-card--installed').filter({ hasText: '示例插件 A' })).toContainText('v1.1.0')
  await expect(page.locator('.plugin-card--installed').filter({ hasText: '示例插件 B' })).toContainText('v1.2.0')
  await expect(page.getByRole('button', { name: '全部更新' })).toBeHidden()
  await expect(page.getByRole('button', { name: '检查更新' })).toBeVisible()
})

test('安装失败区分网络不可用，可去反馈（自动预填）并重试成功', async ({ page }) => {
  const state = createMarketState([{ item: makePlugin({ id: 'demo.text', name: '示例插件' }) }])
  await mockPluginMarket(page, state)
  await gotoPluginTool(page)
  await openPluginDrawer(page)

  await page.locator('.plugin-card').filter({ hasText: '示例插件' }).getByRole('button', { name: '安装「示例插件」' }).click()
  const risk = page.locator('.n-modal').filter({ hasText: '请谨慎安装插件' })
  await expect(risk).toBeVisible()
  state.offline = true
  await page.context().setOffline(true)
  await risk.getByRole('button', { name: '安装', exact: true }).click()

  const notice = page.locator('.plugin-error-notice')
  await expect(notice).toBeVisible()
  await expect(notice).toContainText('当前网络不可用，请检查网络后重试')
  await notice.getByRole('button', { name: '去反馈' }).click()

  const feedback = page.locator('.n-drawer').filter({ hasText: '建议反馈' })
  await expect(feedback).toBeVisible()
  await expect(feedback.locator('input[maxlength="100"]')).toHaveValue('安装插件失败：示例插件')
  await expect(feedback.locator('textarea[maxlength="2000"]')).toHaveValue(/错误类型：网络不可用/)
  await expect(feedback.locator('textarea[maxlength="2000"]')).toHaveValue(/插件：示例插件（7\/demo\.text）/)
  await expect(feedback.locator('input[maxlength="200"]')).toHaveValue('/c/raw-json/')
  await feedback.locator('.n-base-close').click()
  await expect(feedback).toBeHidden()

  state.offline = false
  await page.context().setOffline(false)
  await notice.getByRole('button', { name: '重试' }).click()
  await expect(page.locator('.n-message').filter({ hasText: '已安装「示例插件」' })).toBeVisible()
  await expect(notice).toBeHidden()
  await openInstalledTab(page)
  await expect(page.locator('.plugin-card--installed').filter({ hasText: '示例插件' })).toContainText('v1.0.0')
})

test('安装返回不完整插件包时提示包异常，可去反馈并重试成功', async ({ page }) => {
  const state = createMarketState([{ item: makePlugin({ id: 'demo.text', name: '示例插件' }) }])
  state.detailIncomplete = true
  await mockPluginMarket(page, state)
  await gotoPluginTool(page)
  await openPluginDrawer(page)

  await page.locator('.plugin-card').filter({ hasText: '示例插件' }).getByRole('button', { name: '安装「示例插件」' }).click()
  const risk = page.locator('.n-modal').filter({ hasText: '请谨慎安装插件' })
  await risk.getByRole('button', { name: '安装', exact: true }).click()

  const notice = page.locator('.plugin-error-notice')
  await expect(notice).toBeVisible()
  await expect(notice).toContainText('插件包不完整或内容异常，请重试，或去反馈告诉我们')
  await notice.getByRole('button', { name: '去反馈' }).click()
  const feedback = page.locator('.n-drawer').filter({ hasText: '建议反馈' })
  await expect(feedback).toBeVisible()
  await expect(feedback.locator('textarea[maxlength="2000"]')).toHaveValue(/错误类型：插件包不完整/)
  await expect(feedback.locator('textarea[maxlength="2000"]')).toHaveValue(/市场返回的插件包不完整/)
  await feedback.locator('.n-base-close').click()
  await expect(feedback).toBeHidden()

  state.detailIncomplete = false
  await notice.getByRole('button', { name: '重试' }).click()
  await expect(page.locator('.n-message').filter({ hasText: '已安装「示例插件」' })).toBeVisible()
  await expect(notice).toBeHidden()
})

test('卸载插件同步清理该插件的字段与 storage 数据，不影响其他插件', async ({ page }) => {
  const state = createMarketState([{ item: makePlugin({ id: 'demo.text', name: '示例插件' }) }])
  await mockPluginMarket(page, state)
  await gotoPluginTool(page)
  await openPluginDrawer(page)
  await installFromDiscover(page, '示例插件')
  await openInstalledTab(page)

  const removedKey = storageKey(PLUGIN_A, 'foo')
  const removedFieldKey = storageKey(PLUGIN_A, 'prefix')
  const keptKey = storageKey('7/other', 'foo')
  await page.evaluate(({ removedKey, removedFieldKey, keptKey }) => {
    localStorage.setItem(removedKey, '"bar"')
    localStorage.setItem(removedFieldKey, '"prefix"')
    localStorage.setItem(keptKey, '"keep"')
  }, { removedKey, removedFieldKey, keptKey })

  await openCardMenu(page, '示例插件', '卸载', { installed: true })
  const confirm = page.locator('.n-modal').filter({ hasText: '卸载插件' })
  await expect(confirm).toBeVisible()
  await expect(confirm).toContainText('插件的本地数据（参数与存储）会一并清除')
  await confirm.getByRole('button', { name: '卸载', exact: true }).click()
  await expect(page.locator('.n-message').filter({ hasText: '已卸载「示例插件」' })).toBeVisible()

  await expect.poll(async () => page.evaluate(({ removedKey, removedFieldKey, keptKey }) => ({
    removed: localStorage.getItem(removedKey),
    removedField: localStorage.getItem(removedFieldKey),
    kept: localStorage.getItem(keptKey),
  }), { removedKey, removedFieldKey, keptKey })).toEqual({
    removed: null,
    removedField: null,
    kept: '"keep"',
  })

  await page.reload()
  await page.waitForFunction(() => (
    [...document.querySelectorAll('button')].some(button => (
      button.getAttribute('aria-label') === '设置' || button.innerText.trim() === '设置'
    ))
  ), null, { timeout: 15_000 })
  await openPluginDrawer(page, { tab: 'installed' })
  await expect(page.locator('.plugin-card--installed').filter({ hasText: '示例插件' })).toHaveCount(0)
})

test('信任作者后安装并运行插件，生成结果写回并落盘 storage', async ({ page }) => {
  const source = [
    'export default {',
    '  generate(input) {',
    "    input.storage.set('last', input.text || 'none')",
    "    return { text: '生成结果' }",
    '  },',
    '}',
  ].join('\n')
  const state = createMarketState([
    { item: makePlugin({ id: 'demo.text', name: '示例插件' }), source },
  ])
  await mockPluginMarket(page, state)
  await gotoPluginTool(page)
  await openPluginDrawer(page)

  await page.locator('.plugin-card:not(.plugin-card--installed)').filter({ hasText: '示例插件' })
    .getByRole('button', { name: '安装「示例插件」' }).click()
  const risk = page.locator('.n-modal').filter({ hasText: '请谨慎安装插件' })
  await expect(risk).toBeVisible()
  const trust = risk.getByRole('button', { name: /信任此作者/ })
  await expect(trust).toBeDisabled()
  await expect(trust).toBeEnabled({ timeout: 5_000 })
  await trust.click()
  await expect(page.locator('.n-message').filter({ hasText: '已安装「示例插件」' })).toBeVisible()
  await expect(risk).toBeHidden()
  await expect.poll(async () => page.evaluate(() => {
    const raw = localStorage.getItem('lonzovtool-plugin-trusted-authors')
    return raw ? JSON.parse(raw)['uid:7'] === true : false
  })).toBe(true)

  await openInstalledTab(page)
  await page.locator('.plugin-card--installed').filter({ hasText: '示例插件' })
    .getByRole('button', { name: '运行「示例插件」' }).click()
  const runModal = page.locator('.n-modal').filter({ hasText: '插件生成' })
  await expect(runModal).toBeVisible()
  await runModal.getByRole('button', { name: '生成', exact: true }).click()
  await expect(page.locator('.n-message').filter({ hasText: '已生成文本' })).toBeVisible()
  await expect(runModal).toBeHidden()
  await expect(page.getByText('生成结果', { exact: true }).first()).toBeVisible()
  const lastStorageKey = storageKey(PLUGIN_A, 'last')
  await expect.poll(async () => page.evaluate(key => localStorage.getItem(key), lastStorageKey)).toBe('"none"')
})

test('请求层把超时 abort 归类为 timeout，而不是普通网络错误', async ({ page }) => {
  const state = createMarketState([])
  await mockPluginMarket(page, state)
  let probeReleased = false
  await page.route('**/api/v1/timeout-probe', async (route) => {
    await new Promise(resolve => setTimeout(resolve, 250))
    probeReleased = true
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }).catch(() => {})
  })
  await gotoPluginTool(page)
  const result = await page.evaluate(async () => {
    const { createApiClient } = await import('/src/utils/apiClient.js')
    const request = createApiClient({ timeoutMs: 40 })
    try {
      await request('/api/v1/timeout-probe')
      return { ok: true }
    } catch (error) {
      return { ok: false, code: error.code, message: error.message }
    }
  })
  expect(result).toEqual({ ok: false, code: 'timeout', message: '请求超时，请稍后重试' })
  await expect.poll(() => probeReleased).toBe(true)
})
