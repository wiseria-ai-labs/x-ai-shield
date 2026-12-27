import type { DiagnosisRecord, ErrorCode, Lang } from './types';

/** key: [zh, en]. Copy source: docs/UI_COPY.md */
const STRINGS = {
  'ext.name': ['X AI Shield', 'X AI Shield'],
  'ext.description': ['识别并标记或过滤 X 上的 AI 生成内容', 'Detect, label, or filter AI slop on X'],
  'common.save': ['保存', 'Save'],
  'common.saved': ['已保存', 'Saved'],
  'common.cancel': ['取消', 'Cancel'],
  'common.add': ['添加', 'Add'],
  'common.remove': ['移除', 'Remove'],
  'common.clear': ['清空', 'Clear'],
  'common.close': ['关闭', 'Close'],
  'common.settings': ['设置', 'Settings'],
  'common.retry': ['重试', 'Retry'],
  'popup.enable': ['启用', 'Enabled'],
  'popup.autoScan': ['自动扫描', 'Auto-scan'],
  'popup.mode': ['处理模式', 'Display mode'],
  'mode.badge': ['仅标记', 'Badge'],
  'mode.fold': ['折叠', 'Fold'],
  'mode.hide': ['隐藏', 'Hide'],
  'popup.threshold': ['判定阈值', 'Threshold'],
  'stats.scannedToday': ['今日扫描', 'Scanned'],
  'stats.flaggedToday': ['已拦截', 'Flagged'],
  'stats.cacheHitsToday': ['缓存命中', 'Cache hits'],
  'popup.status.noApiKey': ['未配置 API Key', 'API key not set'],
  'popup.status.authError': ['API Key 无效', 'Invalid API key'],
  'popup.status.rateLimited': ['请求限流冷却中', 'Rate limited'],
  'popup.status.configure': ['去配置', 'Configure'],
  'options.title': ['X AI Shield 设置', 'X AI Shield Settings'],
  'options.section.provider': ['模型与接口', 'Provider'],
  'provider.group': ['模型与接口', 'Provider type'],
  'provider.select': ['服务商', 'Provider'],
  'provider.group.presets': ['预设厂商', 'Presets'],
  'provider.preset.openCodeGo': ['OpenCode Go', 'OpenCode Go'],
  'provider.preset.openai': ['OpenAI', 'OpenAI'],
  'provider.preset.gemini': ['Gemini', 'Gemini'],
  'provider.preset.anthropic': ['Anthropic', 'Anthropic'],
  'provider.preset.deepseek': ['DeepSeek', 'DeepSeek'],
  'provider.preset.xai': ['xAI', 'xAI'],
  'provider.preset.openRouter': ['OpenRouter', 'OpenRouter'],
  'provider.customApi': ['自定义 API', 'Custom API'],
  'provider.protocol': ['接口协议', 'Protocol'],
  'provider.protocol.openai': ['OpenAI', 'OpenAI'],
  'provider.protocol.anthropic': ['Anthropic', 'Anthropic'],
  'provider.protocol.gemini': ['Gemini', 'Gemini'],
  'provider.protocol.hosted': ['托管诊断', 'Hosted diagnosis'],
  'provider.baseUrl': ['Base URL', 'Base URL'],
  'provider.apiKey': ['API Key', 'API Key'],
  'provider.apiKeyPlaceholder': ['输入密钥（仅本地保存）', 'Enter key (stored locally)'],
  'provider.apiKeyShow': ['显示', 'Show'],
  'provider.apiKeyHide': ['隐藏', 'Hide'],
  'provider.model': ['模型', 'Model'],
  'provider.modelPlaceholder': ['选择或输入模型', 'Select or enter model'],
  'provider.modelPlaceholder.optional': ['可选', 'Optional'],
  'provider.models': ['模型列表', 'Model list'],
  'provider.refreshModels': ['刷新模型', 'Refresh models'],
  'provider.loadingModels': ['加载中…', 'Loading…'],
  'provider.modelCount': ['{count} 个模型', '{count} models'],
  'provider.loadModelsFail': ['模型加载失败：{error}', 'Model list failed: {error}'],
  'provider.headers': ['自定义请求头', 'Custom headers'],
  'provider.headers.name': ['名称', 'Name'],
  'provider.headers.value': ['值', 'Value'],
  'provider.headers.issue.name': ['请求头名称无效：{name}', 'Invalid header name: {name}'],
  'provider.headers.issue.value': ['请求头值无效：{name}', 'Invalid header value: {name}'],
  'provider.headers.issue.reserved': ['不可自定义：{name}', 'Header not allowed: {name}'],
  'provider.headers.issue.duplicate': ['请求头重复：{name}', 'Duplicate header: {name}'],
  'provider.testConnection': ['测试连接', 'Test connection'],
  'provider.testing': ['测试中…', 'Testing…'],
  'provider.testOk': ['连接成功 · {ms}ms', 'Connected · {ms}ms'],
  'provider.testFail': ['连接失败：{error}', 'Failed: {error}'],
  'options.section.detection': ['检测偏好', 'Detection'],
  'options.reasonLang': ['理由语言', 'Reason language'],
  'lang.zh': ['中文', '中文'],
  'lang.en': ['English', 'English'],
  'options.escalation': ['惯犯自动升级', 'Auto-escalate repeat accounts'],
  'options.escalationCount': ['触发次数', 'Trigger count'],
  'options.cache': ['本地缓存', 'Local cache'],
  'options.cacheCount': ['已缓存 {count} 条', '{count} cached'],
  'options.clearCache': ['清空缓存', 'Clear cache'],
  'options.cacheCleared': ['已清空', 'Cleared'],
  'options.section.lists': ['账号名单', 'Account lists'],
  'lists.tab.whitelist': ['白名单', 'Whitelist'],
  'lists.tab.blocklist': ['屏蔽列表', 'Blocklist'],
  'lists.tab.escalated': ['惯犯账号', 'Escalated'],
  'lists.handlePlaceholder': ['输入 @handle', 'Enter @handle'],
  'lists.empty': ['暂无账号', 'No accounts'],
  'lists.invalidHandle': ['账号格式无效', 'Invalid handle'],
  'lists.duplicateHandle': ['已在列表中', 'Already listed'],
  'lists.escalatedHits': ['命中 {count} 次', '{count} hits'],
  'lists.moveBlocklist': ['移至屏蔽', 'Block'],
  'lists.moveWhitelist': ['移至白名单', 'Whitelist'],
  'badge.verdict.ai': ['AI {score}%', 'AI {score}%'],
  'badge.verdict.uncertain': ['疑似 AI {score}%', 'Maybe AI {score}%'],
  'badge.verdict.human': ['真人 · AI {score}%', 'Human · AI {score}%'],
  'badge.scanning': ['诊断中…', 'Checking…'],
  'badge.error': ['诊断失败', 'Check failed'],
  'badge.errorNoKey': ['未配置 Key', 'No API key'],
  'badge.manualTrigger': ['手动诊断', 'Diagnose'],
  'fold.expand': ['展开原文', 'Show post'],
  'fold.collapse': ['收起', 'Collapse'],
  'fold.blockAccount': ['屏蔽账号', 'Block account'],
  'popover.source.nativeLabel': ['原生标签', 'Native label'],
  'popover.source.heuristic': ['本地规则', 'Local rule'],
  'popover.source.repeatOffender': ['惯犯升级', 'Repeat offender'],
  'popover.source.blocklist': ['屏蔽列表', 'Blocklist'],
  'popover.source.cache': ['缓存', 'Cached'],
  'popover.action.rediagnose': ['重新诊断', 'Re-diagnose'],
  'popover.action.blockAccount': ['屏蔽该账号', 'Block account'],
  'popover.action.unblockAccount': ['移出屏蔽', 'Unblock'],
  'popover.action.whitelistAccount': ['加入白名单', 'Whitelist'],
  'popover.action.unwhitelistAccount': ['移出白名单', 'Unwhitelist'],
  'popover.toast.blocked': ['已加入屏蔽列表', 'Added to blocklist'],
  'popover.toast.whitelisted': ['已加入白名单', 'Added to whitelist'],
  'reason.nativeAiLabel': ['X 原生 AI 内容标注', 'Native X AI label'],
  'reason.llmMetaLeak': ['包含模型回复提示词痕迹', 'Contains LLM prompt artifact'],
  'reason.spamTemplate': ['命中机器人引流模板', 'Matches bot spam template'],
  'reason.repeatOffender': ['惯犯账号（多次命中 AI）', 'Repeat AI-slop account'],
  'reason.userBlocklist': ['已在你的屏蔽列表中', 'Account in your blocklist'],
  'signal.native_ai_label': ['原生标注', 'Native label'],
  'signal.llm_meta_leak': ['话术泄露', 'Prompt leak'],
  'signal.spam_template': ['垃圾模板', 'Spam template'],
  'signal.repeat_offender': ['惯犯账号', 'Repeat account'],
  'signal.user_blocklist': ['手动屏蔽', 'Blocklisted'],
  'signal.zh_ai_cadence': ['中文 AI 腔', 'ZH AI cadence'],
  'signal.zh_empty_summary': ['空洞总结体', 'Empty summary'],
  'signal.zh_content_farm': ['洗稿搬运', 'Content farm'],
  'signal.zh_matrix_reply': ['矩阵互评', 'Matrix reply'],
  'signal.news_digest_template': ['资讯拆解模版', 'News digest'],
  'signal.en_antithesis_cliche': ['英文对仗套路', 'Antithesis cliché'],
  'signal.en_thread_boi': ['增长黑客模版', 'Thread cliché'],
  'signal.en_reply_bot': ['蹭流回复机', 'Reply bot'],
  'signal.emoji_list_template': ['表情列表模版', 'Emoji list'],
  'signal.emoji_punctuation': ['表情当标点', 'Emoji punctuation'],
  'signal.low_info_filler': ['低信息空话', 'Low-info filler'],
  'signal.synthetic_hook_cta': ['机械引流钩子', 'Synthetic CTA'],
  'signal.balanced_hedging': ['端水工整腔', 'Hedged tone'],
  'error.noApiKey': ['未配置 API Key', 'API key missing'],
  'error.authFailed': ['鉴权失败，请检查密钥', 'Auth failed'],
  'error.rateLimited': ['请求过于频繁，请稍后重试', 'Rate limited'],
  'error.timeout': ['请求超时', 'Request timeout'],
  'error.network': ['网络连接失败', 'Network error'],
  'error.invalidResponse': ['模型返回格式异常', 'Invalid response'],
  'error.customUrlRequired': ['请填写接口 URL', 'Endpoint URL required'],
  'error.server': ['服务暂时不可用', 'Service unavailable'],
  'error.http': ['请求被拒绝', 'Request rejected'],
  'error.modelRequired': ['请选择或输入模型', 'Model required'],
  'error.invalidHeader': ['自定义请求头无效', 'Invalid custom header'],
  'error.permission': ['未授权访问该域名', 'Host access not granted'],
} as const satisfies Record<string, readonly [string, string]>;

export type StringKey = keyof typeof STRINGS;

export function t(lang: Lang, key: StringKey, vars: Record<string, string | number> = {}): string {
  return STRINGS[key][lang === 'en' ? 1 : 0].replace(/\{(\w+)\}/g, (m, name: string) => String(vars[name] ?? m));
}

export function signalLabel(lang: Lang, code: string): string {
  const key = `signal.${code}`;
  return key in STRINGS ? t(lang, key as StringKey) : code;
}

export function errorText(lang: Lang, code: ErrorCode): string {
  return t(lang, `error.${code}`);
}

/** Stage 1 reasons are localized at render time; provider reasons come from the model. */
export function reasonText(lang: Lang, record: DiagnosisRecord): string {
  switch (record.source) {
    case 'native_label':
      return t(lang, 'reason.nativeAiLabel');
    case 'repeat_offender':
      return t(lang, 'reason.repeatOffender');
    case 'blocklist':
      return t(lang, 'reason.userBlocklist');
    case 'heuristic':
      return t(lang, record.signals.includes('spam_template') ? 'reason.spamTemplate' : 'reason.llmMetaLeak');
    default:
      return record.reason || record.signals.map((s) => signalLabel(lang, s)).join(' · ');
  }
}
