/**
 * 审计动作代码 → 展示用中文事件名。
 *
 * 动作代码由后端 `console.audit.record` 写入（如 console.login_failed），是审计数据的
 * 原始标识；这里只负责展示翻译，未登记的动作原样显示代码。后端新增审计动作后按需补表，
 * 漏补不影响记录与筛选，事件名只是回落成代码。
 */
const ACTION_LABELS = {
  // 账号与登录
  'account.register': '注册账号',
  'account.create': '新建账号',
  'account.update': '更新账号',
  'account.delete': '删除账号',
  'account.login': '登录',
  'account.logout': '退出登录',
  'account.login_failed': '登录失败',
  'account.login_blocked': '登录被拦截',
  'account.login_pre_limited': '登录预检受限',
  'account.login_2fa_failed': '两步验证失败',
  'account.login_2fa_limited': '两步验证受限',
  'account.login_captcha_failed': '登录验证码失败',
  'account.login_captcha_fallback': '登录验证码降级',
  'account.email_send_limited': '邮件发送受限',
  'account.email_verified': '邮箱验证通过',
  'account.email_verification_failed': '邮箱验证失败',
  'account.nickname_changed': '修改昵称',
  'account.nickname_rejected': '昵称被拒绝',
  'account.profile_updated': '修改资料',
  'account.password_changed': '修改密码',
  'account.password_reset': '重置密码',
  'account.session_revoked': '撤销登录设备',
  'account.sessions_revoked': '撤销其他登录设备',
  'account.totp_enabled': '开启验证器两步验证',
  'account.totp_disabled': '关闭验证器两步验证',
  'account.totp_recovery_regenerated': '重新生成恢复码',
  'account.passkey_added': '添加通行密钥',
  'account.passkey_removed': '移除通行密钥',
  'account.email_2fa_enabled': '开启邮箱两步验证',
  'account.email_2fa_disabled': '关闭邮箱两步验证',
  'account.trusted_device_created': '添加受信设备',
  'account.two_factor_unavailable': '两步验证不可用',
  'account.two_factor_unavailable_fallback': '两步验证降级',
  'account.identity_verified': '身份确认通过',
  'account.identity_failed': '身份确认失败',
  'account.identity_rate_limited': '身份确认受限',
  'account.unverified_pruned': '清理未验证账号',

  // 控制台会话与安全
  'console.login': '登录控制台',
  'console.logout': '退出控制台',
  'console.login_failed': '控制台登录失败',
  'console.login_blocked': '控制台登录被拦截',
  'console.login_pre_limited': '控制台登录预检受限',
  'console.login_2fa_failed': '控制台两步验证失败',
  'console.login_2fa_limited': '控制台两步验证受限',
  'console.login_captcha_failed': '控制台验证码失败',
  'console.login_captcha_fallback': '控制台验证码降级',
  'console.email_send_limited': '控制台邮件发送受限',
  'console.elevate': '提权',
  'console.lock': '锁定控制台会话',
  'console.password_changed': '修改控制台密码',
  'console.session_revoked': '撤销登录设备',
  'console.sessions_revoked_others': '撤销其他登录设备',
  'console.totp_enabled': '开启两步验证',
  'console.totp_disabled': '关闭两步验证',
  'console.passkey_added': '添加通行密钥',
  'console.passkey_removed': '移除通行密钥',
  'console.trusted_device_created': '添加受信设备',
  'console.identity_verified': '身份确认通过',
  'console.identity_failed': '身份确认失败',
  'console.sensitive_denied': '敏感操作未验证',
  'console.sensitive_rate_limited': '敏感操作受限',

  // 邀请码与访客账号
  'console.invite_create': '新建邀请码',
  'console.invite_update': '更新邀请码',
  'console.invite_delete': '删除邀请码',
  'console.member_update': '更新访客账号',
  'console.member_ban': '封禁访客能力',
  'console.member_unban': '解除访客能力封禁',
  'console.member_password_reset': '重置访客密码',
  'console.member_totp_reset': '重置访客两步验证',
  'console.member_sessions_revoked': '下线访客设备',

  // 首页内容
  'card.reorder': '调整卡片顺序',
  'card.hide': '隐藏卡片',
  'card.show': '显示卡片',
  'card.logo': '更新卡片图标',
  'notice.reorder': '调整公告顺序',
  'announcement.reorder': '调整弹窗公告顺序',
  'promo.update': '更新推广位',
  'promo.image': '更新推广位配图',
  'contributors.reorder': '调整共建者顺序',
  'contributors.auto_add': '自动加入共建者',
  'donations.reorder': '调整打赏顺序',

  // 表单与审核
  'submission.create': '提交网址',
  'submission.replace': '覆盖提交网址',
  'submission.review': '审核网址提交',
  'submission.delete': '删除网址提交',
  'submission.publish': '发布网址提交',
  'submission.honeypot': '网址提交蜜罐拦截',
  'feedback.create': '提交反馈',
  'feedback.update': '更新反馈',
  'feedback.handle': '处理反馈',
  'feedback.reopen': '重新打开反馈',
  'feedback.delete': '删除反馈',
  'feedback.honeypot': '反馈蜜罐拦截',
  'plugin.submit': '提交插件',
  'plugin.submit_update': '更新插件提交',
  'plugin.review': '审核插件',
  'plugin.withdraw': '撤回插件提交',
  'plugin.delete': '删除插件',
  'plugin.delete_own': '删除自己的插件',
  'plugin.analyze': '分析插件',
  'plugin.analyze_request': '请求插件分析',
  'plugin.analyze_failed': '插件分析失败',

  // 结果通知
  'notification.feedback.email': '发送反馈邮件通知',
  'notification.feedback.inbox': '发送反馈站内信',
  'notification.feedback.manual': '标记反馈人工通知',
  'notification.feedback.failed': '反馈通知失败',
  'notification.feedback.unavailable': '标记反馈无法通知',
  'notification.feedback.limited': '反馈通知限流',
  'notification.feedback.duplicate': '反馈通知重复',
  'notification.submission.email': '发送提交邮件通知',
  'notification.submission.manual': '标记提交人工通知',
  'notification.submission.failed': '提交通知失败',
  'notification.submission.limited': '提交通知限流',
  'notification.submission.duplicate': '提交通知重复',
  'notification.setting.update': '更新通知设置',
  'notification.template.update': '更新通知模板',

  // 下载页、媒体与系统设置
  'download.links_update': '更新下载链接',
  'media.upload': '上传媒体',
  'media.orphan_prune': '记录孤儿图片清理',
  'media.orphan_pruned': '清理孤儿图片',
  'media.cleanup_settings': '更新图片清理设置',
  'system.analytics_settings': '更新访问统计设置',
  'system.feishu_settings': '更新飞书通知设置',
  'system.feishu_test': '测试飞书通知',
  'system.feishu_test_limited': '飞书通知测试受限',
  'system.registration_settings': '更新注册设置',
  'scheduler.task_run': '手动执行定时任务',
  'scheduler.task_update': '更新定时任务',
  'scheduler.task_delete': '删除定时任务',
  'scheduler.task_restore': '恢复定时任务',
  'ip_ban.create': '新增 IP 封禁',
  'ip_ban.delete': '解除 IP 封禁',
  'audit.retention.update': '更新日志留存设置',
  'api.http_5xx': '接口 5xx 异常',
  'api.audit_prune': '审计日志裁剪',
  'privacy.personal_data_pruned': '清理个人数据',
}

/** 内容模型的增删改由后端信号统一记成 `<模型>.<动词>`，组合生成，避免逐条维护 */
const MODEL_LABELS = {
  category: '卡片分类',
  tool: '卡片',
  parentmenu: '父级菜单',
  notice: '公告',
  announcement: '弹窗公告',
  donaterecord: '打赏记录',
  contributor: '共建者',
  promo: '推广位',
  downloadpage: '下载页',
  downloadlink: '下载链接',
}

const MODEL_VERBS = {
  create: '新建',
  update: '更新',
  delete: '删除',
}

/** 中间件给漏埋点的控制台写请求补的兜底动作：console.<method>.<资源段> */
const FALLBACK_PREFIX = 'console.post.'

/**
 * 把动作代码翻译成中文事件名；未登记的动作原样返回代码。
 * @param {string} action 动作代码
 */
export function auditActionLabel(action) {
  const code = String(action || '')
  if (!code) return '—'
  if (ACTION_LABELS[code]) return ACTION_LABELS[code]

  if (code.startsWith(FALLBACK_PREFIX)) {
    const segment = code.slice(FALLBACK_PREFIX.length)
    return segment ? `控制台写操作（${segment}）` : '控制台写操作'
  }

  const dot = code.indexOf('.')
  if (dot > 0) {
    const model = code.slice(0, dot)
    const verb = code.slice(dot + 1)
    const modelLabel = MODEL_LABELS[model]
    const verbLabel = MODEL_VERBS[verb]
    if (modelLabel && verbLabel) return `${verbLabel}${modelLabel}`
  }
  return code
}

/** 筛选「动作」下拉的候选项：已登记动作 + 内容模型的标准增删改 */
export const AUDIT_ACTION_OPTIONS = [
  ...Object.keys(ACTION_LABELS).map((value) => ({ value, label: ACTION_LABELS[value] })),
  ...Object.entries(MODEL_LABELS).flatMap(([model, modelLabel]) =>
    Object.entries(MODEL_VERBS).map(([verb, verbLabel]) => ({
      value: `${model}.${verb}`,
      label: `${verbLabel}${modelLabel}`,
    })),
  ),
]
