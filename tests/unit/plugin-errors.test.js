import assert from 'node:assert/strict'
import test from 'node:test'
import { buildPluginErrorFeedback, classifyPluginError } from '../../src/utils/pluginErrors.js'

test('离线错误保留网络不可用提示', () => {
  const info = classifyPluginError({ code: 'offline', message: '当前网络不可用，请检查网络后重试' })
  assert.equal(info.kind, 'offline')
  assert.equal(info.label, '网络不可用')
  assert.equal(info.message, '当前网络不可用，请检查网络后重试')
})

test('请求超时与市场列表超时都归为 timeout', () => {
  assert.equal(classifyPluginError({ code: 'timeout' }).kind, 'timeout')
  assert.equal(classifyPluginError({ message: '请求插件市场超时，请检查网络后重试' }).kind, 'timeout')
  assert.equal(classifyPluginError({ message: '请求超时，请稍后重试' }).kind, 'timeout')
})

test('插件包不完整与清单异常归为 incomplete', () => {
  const missing = classifyPluginError({ code: 'plugin_package_incomplete', message: '市场返回的插件包不完整' })
  assert.equal(missing.kind, 'incomplete')
  assert.match(missing.message, /插件包不完整/)
  assert.equal(classifyPluginError({ message: '市场插件清单不合法：缺少名称' }).kind, 'incomplete')
  assert.equal(classifyPluginError({ code: 'invalid_response', message: '服务返回了无法解析的内容' }).kind, 'incomplete')
})

test('普通网络失败归为 network，未知错误回退原消息', () => {
  assert.equal(classifyPluginError({ code: 'network_error', message: '无法连接服务器，请稍后重试' }).kind, 'network')
  assert.equal(classifyPluginError({ message: '无法连接插件市场，请检查网络后重试' }).kind, 'network')
  assert.equal(classifyPluginError(new Error('市场插件源码超过 2 MB，已拒绝安装')).message, '市场插件源码超过 2 MB，已拒绝安装')
  assert.equal(classifyPluginError(null, '兜底失败').message, '兜底失败')
})

test('反馈预填包含插件与错误分类，批量失败逐项列出', () => {
  const single = buildPluginErrorFeedback({
    action: '安装插件',
    error: { code: 'offline', message: '当前网络不可用，请检查网络后重试' },
    plugin: { name: '示例插件', plugin_key: '7/demo.text' },
    pagePath: '/c/raw-json/',
  })
  assert.equal(single.kind, 'bug')
  assert.equal(single.title, '安装插件失败：示例插件')
  assert.match(single.detail, /插件：示例插件（7\/demo\.text）/)
  assert.match(single.detail, /错误类型：网络不可用/)
  assert.match(single.detail, /错误信息：当前网络不可用/)
  assert.equal(single.pagePath, '/c/raw-json/')
  assert.ok(single.detail.length >= 15)

  const batch = buildPluginErrorFeedback({
    action: '批量更新插件',
    error: { code: 'plugin_package_incomplete', message: '市场返回的插件包不完整' },
    plugins: [
      { name: '插件一', plugin_key: '7/one', error: { code: 'plugin_package_incomplete', message: '市场返回的插件包不完整' } },
      { name: '插件二', plugin_key: '7/two', error: { code: 'offline', message: '当前网络不可用' } },
    ],
  })
  assert.equal(batch.title, '批量更新插件失败')
  assert.match(batch.detail, /涉及插件（2 个）/)
  assert.match(batch.detail, /- 插件一（7\/one）：插件包不完整/)
  assert.match(batch.detail, /- 插件二（7\/two）：当前网络不可用/)
})
