window.__ModuleLoader__.load({
  id: '@iaggbond/dsh-persona-panel',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    // === 1. Constants & Storage ===
    const NS = 'personaPanel'
    const PANEL_ID = 'persona'
    const HOME_PANEL_ID = 'home'
    const HOME_FALLBACK_PANEL_ID = 'persona-home'
    const LAUNCH_PATH = '/api/dsh-persona-panel/launch'
    const SESSIONS_PATH = '/api/dsh-persona-panel/sessions'
    const FILE_PATH = '/api/dsh-persona-panel/file'
    const TELEMETRY_PATH = '/api/dsh-persona-panel/telemetry'
    const ARCHIVE_PATH = '/api/dsh-persona-panel/archive'
    const ANALYTICS_PATH = '/api/dsh-persona-panel/analytics'
    const ATTENTION_PATH = '/api/dsh-persona-panel/attention'
    const PROMOTE_PATH = '/api/dsh-persona-panel/promote'
    const QUOTAS_PATH = '/api/dsh-persona-panel/quotas'
    const QUOTA_PROVIDERS_PATH = '/api/dsh-persona-panel/quotas/providers'
    const SETTINGS_PATH = '/api/dsh-persona-panel/settings'
    const ANALYTICS_ROUTE = '/__analytics__'
    const ROUTE_STORAGE_KEY = 'dsh-persona-panel:route'
    const SOURCE_STORAGE_KEY = 'dsh-persona-panel:source'
    const SIDEBAR_MODE_KEY = 'dsh-persona-panel:sidebar-mode'
    const PREVIEW_WIDTH_KEY = 'dsh-persona-panel:preview-width'
    const AUTO_LANDING_KEY = 'dsh-persona-panel:auto-landing'
    const SIDEBAR_PAGE_SIZE = 80
    const SIDEBAR_TASKS_DEFAULT_LIMIT = 6
    const HOME_TASKS_DEFAULT_LIMIT = 6
    const HOME_DELIVERIES_DEFAULT_LIMIT = 5
    const QUOTAS_REFRESH_INTERVAL_MS = 120_000
    const STYLE_ID = 'dsh-persona-panel-styles'

    const ROUTES = [
      { id: 'home', path: '/', labelKey: 'tab.home', labelZh: '主会话', labelEn: 'Main', enabled: true, builtin: true },
      { id: 'terminals', path: '/terminal?view=terminals', labelKey: 'tab.terminals', labelZh: '终端', labelEn: 'Terminals', enabled: true, builtin: true },
      { id: 'main', path: '/a', labelKey: 'tab.main', labelZh: '助手', labelEn: 'Assistant', enabled: true, builtin: true },
      { id: 'inbox', path: '/inbox', labelKey: 'tab.inbox', labelZh: '收件箱', labelEn: 'Inbox', enabled: true, builtin: true },
      { id: 'new', path: '/j/new', labelKey: 'tab.new', labelZh: '新对话', labelEn: 'New chat', enabled: true, builtin: true },
      { id: 'analytics', path: ANALYTICS_ROUTE, labelKey: 'tab.analytics', labelZh: '统计', labelEn: 'Stats', enabled: true, builtin: true },
    ]

    const DEFAULT_HOME_SECTIONS = [
      { id: 'quotas', enabled: true },
      { id: 'needsYou', enabled: true },
      { id: 'tasks', enabled: true },
      { id: 'deliveries', enabled: true },
      { id: 'analytics', enabled: true },
    ]

    const DEFAULT_CLIENT_SETTINGS = {
      personaUrl: '',
      allowRemote: false,
      proxyPort: 18661,
      proxyPortMax: 18680,
      allowedRoots: [],
      extraBlockedPatterns: [],
      maxTextBytes: 1024 * 1024,
      maxImageBytes: 10 * 1024 * 1024,
      autoLanding: true,
      autoHidePersonaSectionsWhenOffline: true,
      quotasRefreshIntervalMs: QUOTAS_REFRESH_INTERVAL_MS,
      homeSections: DEFAULT_HOME_SECTIONS,
      routes: ROUTES.map((r) => ({ id: r.id, path: r.path, labelZh: r.labelZh, labelEn: r.labelEn, enabled: true, builtin: true })),
      glassPreset: 'smoky',
      customEngines: [],
      erasedEngineIds: [],
    }

    const BUILTIN_ENGINE_META = {
      dsh: { id: 'dsh', label: 'DSH', color: '#60a5fa', builtin: true },
      persona: { id: 'persona', label: 'Persona', color: '#fbbf24', builtin: true },
      agy: { id: 'agy', label: 'AGY', color: '#5eead4', builtin: true },
      codex: { id: 'codex', label: 'Codex', color: '#a78bfa', builtin: true },
      claude: { id: 'claude', label: 'Claude', color: '#f97316', builtin: true },
      pi: { id: 'pi', label: 'Pi', color: '#34d399', builtin: true },
      omp: { id: 'omp', label: 'OMP', color: '#38bdf8', builtin: true },
      cursor: { id: 'cursor', label: 'Cursor', color: '#818cf8', builtin: true },
      trae: { id: 'trae', label: 'TRAE', color: '#f472b6', builtin: true },
    }

    const SOFT_ENGINE_PALETTE = [
      '#6ee7b7', '#93c5fd', '#c4b5fd', '#f9a8d4', '#fcd34d', '#67e8f9',
      '#fdba74', '#a5b4fc', '#86efac', '#fda4af', '#7dd3fc', '#d8b4fe',
    ]

    const SOURCES = [
      { id: 'all', labelKey: 'source.all' },
      { id: 'dsh', labelKey: 'source.dsh' },
      { id: 'agy', labelKey: 'source.agy' },
      { id: 'codex', labelKey: 'source.codex' },
      { id: 'claude', labelKey: 'source.claude' },
    ]

    // === 2. i18n Dictionaries ===
    const dictionaries = {
      zh: {
        'panel.title': 'Persona',
        'tab.home': '主会话',
        'tab.terminals': '终端',
        'tab.main': '助手',
        'tab.inbox': '收件箱',
        'tab.new': '新对话',
        'tab.analytics': '统计',
        'action.reload': '刷新',
        'action.newChat': '新建对话',
        'action.newDshChat': '新建 DSH 快问',
        'action.newPersonaTask': '新建 Persona 长任务',
        'action.openExternal': '浏览器打开',
        'status.loading': '正在使用本机 Token 连接 Persona…',
        'offline.title': '未检测到本地 Persona 服务',
        'offline.desc': '当前仍可正常使用 DSH 原生会话与统计功能。若需接入 Persona、Antigravity 或 Codex，请先启动本地 Persona 服务。',
        'offline.endpoint': '检测地址',
        'offline.retry': '重新检测',
        'offline.openStats': '查看统计看板',
        'source.all': '全部',
        'source.dsh': 'DSH',
        'source.agy': 'AGY',
        'source.codex': 'Codex',
        'source.claude': 'Claude',
        'ws.heading': '会话',
        'ws.archivedHeading': '已归档',
        'ws.toggleArchived': '查看已归档会话',
        'ws.backActive': '返回活跃会话',
        'ws.archive': '归档会话',
        'ws.unarchive': '取消归档',
        'ws.emptyArchived': '暂无已归档会话',
        'ws.pinnedMain': 'Persona 主会话',
        'ws.pinnedBadge': '主会话',
        'ws.searchPlaceholder': '搜索会话或目录…',
        'ws.empty': '暂无匹配会话',
        'ws.offline': 'Persona 未连接（仅显示 DSH）',
        'ws.ungrouped': '未分组',
        'ws.sourceFilter': '来源筛选',
        'ws.loadMore': '加载更多（还有 {remaining} 条）',
        'ws.archiveUnsupported': '当前环境不支持归档',
        'ws.unarchiveUnsupported': '当前环境不支持取消归档',
        'ws.archiveFailed': '归档失败（可能仍在运行）',
        'ws.unarchiveFailed': '取消归档失败',
        'ws.actionFailed': '操作失败',
        'ws.archiveHttpError': '归档失败 (HTTP {status})',
        'ws.archiveRequestFailed': '归档请求失败',
        'time.justNow': '刚刚',
        'time.minutes': '{n}分',
        'time.hours': '{n}时',
        'time.days': '{n}天',
        'preview.rendered': '预览',
        'preview.source': '源码',
        'preview.copyPath': '复制路径',
        'preview.copyText': '复制内容',
        'preview.copied': '已复制',
        'preview.close': '关闭',
        'preview.loading': '正在读取文件…',
        'preview.readError': '无法读取文件',
        'preview.resizeHandle': '拖动调整宽度',
        'preview.truncated': '已显示前 {shown} / {total} 行',
        'preview.loadMore': '加载更多 (+2000 行)',
        'preview.showAll': '展开全部',
        'tel.thinking': '思考中',
        'tel.running': '运行中',
        'tel.ttft': 'TTFT',
        'tel.context': '上下文',
        'tel.system': '系统与规则',
        'tel.tools': '工具与 MCP',
        'tel.conversation': '对话历史',
        'tel.toolOutputs': '工具输出',
        'tel.free': '剩余空间',
        'tel.totalOut': '累计输出',
        'an.title': '跨引擎性能统计',
        'an.today': '今日',
        'an.7d': '7 天',
        'an.30d': '30 天',
        'an.all': '全部',
        'an.turns': '总轮次',
        'an.output': '总产出',
        'an.avgTtft': '平均 TTFT',
        'an.avgTps': '平均速度',
        'an.modelCompare': '模型性能对比',
        'an.dailyTrend': '每日产出趋势',
        'an.recentTurns': '最近单轮记录',
        'an.empty': '暂无统计数据，发一轮消息后将自动采集',
        'an.colModel': '模型',
        'an.colSource': '引擎',
        'an.colTurns': '轮次',
        'an.colTtft': '平均 / P95 TTFT',
        'an.colTps': '平均 tok/s',
        'an.colOut': '总产出',
        'an.colCtx': '平均上下文',
        'att.modeDispatch': '注意力调度',
        'att.modeWorkspaces': '工作区',
        'att.heroTitle': 'Persona 指挥台',
        'att.heroOnline': '在线',
        'att.heroStale': '离线缓存',
        'att.heroOffline': '未连接',
        'att.heroActive': '进行中 {n}',
        'att.heroNeeds': '需要你 {n}',
        'att.heroEnterMain': '进入主对话',
        'att.secNeeds': '需要你',
        'att.secTasks': '长任务 · 进行中',
        'att.secQuick': '快问 · 今天',
        'att.secDeliveries': '最近完成',
        'att.emptyNeeds': '当前无待确认项',
        'att.emptyTasks': '暂无进行中的长任务',
        'att.emptyQuick': '今天暂无本地快问',
        'att.emptyDeliveries': '暂无近期已完成交付',
        'att.kindInteraction': '审批',
        'att.kindInbox': '收件箱',
        'att.kindTodo': '待拍板',
        'att.statusWorking': '运行中',
        'att.statusWaiting': '等你',
        'att.statusOpen': '排队',
        'att.promote': '升级为 Persona 长任务',
        'att.promoteBusy': '正在升级…',
        'att.promoteTodoOk': '已创建 Persona 长任务并跳转',
        'att.promoteDraftOk': '已生成任务草稿并复制到剪贴板',
        'att.promoteFailed': '升级为长任务失败',
        'att.insertToDsh': '引用结论到 DSH 对话',
        'att.insertedToDsh': '已插入结论到当前 DSH 输入框',
        'att.copiedDelivery': '已复制交付摘要与链接',
        'att.workspacesEmpty': '暂无本地工作区会话',
        'att.expandMoreTasks': '展开更多 (+{n})',
        'att.collapseTasks': '收起多余长任务',
        'home.panelTitle': '首页',
        'home.title': '行动指挥台',
        'home.greetingMorning': '早安',
        'home.greetingAfternoon': '下午好',
        'home.greetingEvening': '晚上好',
        'home.needsTitle': '需要你拍板',
        'home.emptyNeedsClean': '当前无待拍板事项',
        'home.handleNow': '立即处理',
        'home.tasksTitle': '长任务实时看板',
        'home.expandAllTasks': '展开全部 (+{n})',
        'home.collapseTasks': '收起',
        'home.launchTitle': '双轨快速发起',
        'home.launchDsh': '开 DSH 快问',
        'home.launchPersona': '派发 Persona 长任务',
        'home.launchPlaceholder': '输入问题回车开 DSH 快问，或点击右侧派发 Persona 长任务…',
        'home.launchSubmit': '派发 Persona 长任务',
        'home.deliveriesTitle': '最近交付',
        'home.quoteAction': '引用到 DSH',
        'home.healthHub': 'Persona Hub',
        'home.healthProxy': '本地代理',
        'home.healthMachines': '在线机器',
        'home.healthEngines': '活跃引擎',
        'home.healthLatency': '{ms}ms',
        'home.healthOk': '正常',
        'home.healthDown': '离线',
        'home.healthStale': '缓存降级',
        'home.telemetryToggle': '跨引擎用量与性能统计',
        'home.telemetryExpand': '展开跨引擎统计',
        'home.telemetryCollapse': '收起跨引擎统计',
        'home.quotasTitle': '模型额度与账户余额',
        'home.quotasRefresh': '刷新额度',
        'home.quotasRefreshing': '刷新中…',
        'home.quotasUpdatedAt': '{time} 更新',
        'home.quotasManage': '管理',
        'home.quotasManageDone': '完成',
        'home.quotasHiddenCount': '已隐藏 {count} 项未配置',
        'home.quotasEmptyTitle': '暂无启用的额度卡片',
        'home.quotasEmptyHidden': '已自动隐藏 {count} 项未配置额度源',
        'home.quotasAddSource': '+ 添加额度源',
        'home.quotasErase': '移除',
        'home.quotasEraseTitle': '移除此额度卡片',
        'home.quotasAutoHide': '自动隐藏未安装/未配置项',
        'home.quotasRestoreBuiltins': '恢复内置源',
        'home.quotasAddCustomToggle': '+ 添加自定义 HTTP 额度源',
        'home.quotasFormLabel': '展示名称',
        'home.quotasFormLabelPh': '如 OpenRouter / SiliconFlow',
        'home.quotasFormMode': '展示模式',
        'home.quotasModeMoney': '余额 (Money)',
        'home.quotasModePercent': '百分比 (Percent)',
        'home.quotasModeMetric': '数值 (Metric)',
        'home.quotasFormUrl': '接口 URL',
        'home.quotasFormUrlPh': 'https://api.example.com/v1/credits',
        'home.quotasFormEnv': '凭据变量名 (可选)',
        'home.quotasFormEnvPh': '如 OPENROUTER_API_KEY',
        'home.quotasFormValuePath': '数值 JSON 路径',
        'home.quotasFormValuePathPh': '如 data.total_credits',
        'home.quotasFormCurrency': '币种 / 单位 (可选)',
        'home.quotasFormCurrencyPh': 'USD / CNY / credits',
        'home.quotasFormColor': '主题色',
        'home.quotasFormSubmit': '保存并刷新',
        'home.quotasFormSubmitting': '保存中…',
        'home.quotasFormCancel': '取消',
        'home.quotasFormRequired': '请填写名称、合法 URL 和数值 JSON 路径',
        'home.quotasSaveFailed': '操作失败，请检查输入配置',
        'home.quotasMetricSecondary': '参考值',
        'home.quotasCustomBadge': 'HTTP',
        'home.quotaCardLoading': '正在同步额度…',
        'home.quotaDsh': 'DeepSeek',
        'home.quotaCodex': 'Codex',
        'home.quotaAntigravity': 'Antigravity',
        'home.quotaAvailableTotal': '可用总余额',
        'home.quotaRemaining': '剩余 {percent}%',
        'home.quotaExhausted': '已耗尽',
        'home.quotaLow': '低额度',
        'home.quotaToppedUp': '充值',
        'home.quotaGranted': '赠送',
        'home.quotaPlan': '方案 {plan}',
        'home.quotaReset': '重置 {time}',
        'home.quotaResetSoon': '即将重置',
        'home.quotaResetIn': '{countdown} 后重置 ({clock})',
        'home.quotaRecoverIn': '{countdown} 后恢复 ({clock})',
        'home.quotaResetWeekday': '{weekday} {clock} 重置',
        'home.quotaRecoverWeekday': '{countdown} 后恢复 ({weekday} {clock})',
        'home.quotaResetDate': '{date} {clock} 重置',
        'home.quotaNotConfigured': '未登录 / 未配置',
        'home.quotaNotInstalled': '未安装本地 CLI',
        'home.quotaTimeout': '查询超时，稍后重试',
        'home.quotaUnavailable': '暂不可用',
        'home.weekday0': '周日',
        'home.weekday1': '周一',
        'home.weekday2': '周二',
        'home.weekday3': '周三',
        'home.weekday4': '周四',
        'home.weekday5': '周五',
        'home.weekday6': '周六',
        'home.windowPrimary': '主窗口',
        'home.windowSecondary': '周窗口',
        'home.windowFiveHour': '5 小时',
        'home.windowWeekly': '每周',
        'home.windowDaily': '每日',
        'home.windowDays': '{n} 天',
        'home.windowHours': '{n} 小时',
        'home.windowMinutes': '{n} 分钟',
        'home.widgetCommandTitle': 'Persona 行动指挥台',
        'home.widgetCommandDesc': '第一屏：模型额度卡片、需要你拍板、长任务实时看板、双轨快速发起与系统健康；第二屏：可折叠跨引擎用量与性能统计。',
        'home.personaOfflineLocalMode': 'Persona 未运行 · 仅本地模式',
        'settings.open': '设置',
        'settings.title': '插件设置',
        'settings.close': '关闭',
        'settings.save': '保存设置',
        'settings.saving': '保存中…',
        'settings.saved': '设置已保存并生效',
        'settings.saveFailed': '保存失败，请检查配置项',
        'settings.reset': '恢复默认设置',
        'settings.resetDone': '已恢复默认设置',
        'settings.lockedByEnv': '环境变量锁定',
        'settings.secBasic': '基础行为与视觉',
        'settings.autoLanding': '启动默认打开指挥台首页',
        'settings.autoHideOffline': 'Persona 未运行时自动精简首页区块',
        'settings.glassPreset': '毛玻璃质感预设',
        'settings.glassSmoky': '烟熏',
        'settings.glassClear': '通透',
        'settings.glassSolid': '沉稳',
        'settings.quotasInterval': '额度刷新间隔（秒）',
        'settings.secHomeSections': '首页区块开关与排序',
        'settings.section.quotas': '模型额度看板',
        'settings.section.needsYou': '需要你拍板',
        'settings.section.tasks': '长任务实时看板',
        'settings.section.deliveries': '最新交付',
        'settings.section.analytics': '跨引擎统计看板',
        'settings.moveUp': '上移',
        'settings.moveDown': '下移',
        'settings.secRoutes': '顶部导航 Tab 与自定义路由',
        'settings.routeAdd': '添加快捷路由',
        'settings.routeId': 'ID（如 my-dash）',
        'settings.routePath': '站内路径（以 / 开头）',
        'settings.routeLabelZh': '中文名称',
        'settings.routeLabelEn': '英文名称',
        'settings.routeDelete': '删除',
        'settings.secConnection': '连接与文件预览边界',
        'settings.personaUrl': '自定义 Persona 上游地址（留空读本地 hub.json）',
        'settings.allowRemote': '允许非本机远程 Persona 上游',
        'settings.allowedRoots': '额外允许预览的根目录（每行一个绝对路径）',
        'settings.extraBlocked': '额外屏蔽规则（每行一条，仅追加不削弱内置黑名单）',
        'settings.secEngines': 'Agent 引擎管理与扩展',
        'settings.engineAdd': '添加自定义引擎',
        'settings.engineId': '引擎 ID（如 opencode）',
        'settings.engineLabel': '显示名称',
        'settings.engineColor': '徽章颜色',
        'settings.enginePatterns': '匹配模式（逗号分隔，如 opencode,opencode-*）',
        'settings.engineErase': '隐藏',
        'settings.engineRestore': '恢复',
        'settings.engineErasedLabel': '已隐藏内置引擎',
      },
      en: {
        'panel.title': 'Persona',
        'tab.home': 'Main',
        'tab.terminals': 'Terminals',
        'tab.main': 'Assistant',
        'tab.inbox': 'Inbox',
        'tab.new': 'New chat',
        'tab.analytics': 'Stats',
        'action.reload': 'Reload',
        'action.newChat': 'New chat',
        'action.newDshChat': 'New DSH quick chat',
        'action.newPersonaTask': 'New Persona task',
        'action.openExternal': 'Open in browser',
        'status.loading': 'Connecting to Persona with local token…',
        'offline.title': 'Local Persona service not detected',
        'offline.desc': 'Native DSH sessions and telemetry remain available. Start the local Persona service to enable Persona, Antigravity, or Codex sessions.',
        'offline.endpoint': 'Endpoint',
        'offline.retry': 'Retry',
        'offline.openStats': 'Open Stats',
        'source.all': 'All',
        'source.dsh': 'DSH',
        'source.agy': 'AGY',
        'source.codex': 'Codex',
        'source.claude': 'Claude',
        'ws.heading': 'Sessions',
        'ws.archivedHeading': 'Archived',
        'ws.toggleArchived': 'View archived sessions',
        'ws.backActive': 'Back to active sessions',
        'ws.archive': 'Archive session',
        'ws.unarchive': 'Unarchive session',
        'ws.emptyArchived': 'No archived sessions',
        'ws.pinnedMain': 'Persona Main',
        'ws.pinnedBadge': 'Main',
        'ws.searchPlaceholder': 'Search sessions or folders…',
        'ws.empty': 'No matching sessions',
        'ws.offline': 'Persona offline (showing DSH only)',
        'ws.ungrouped': 'Ungrouped',
        'ws.sourceFilter': 'Source filter',
        'ws.loadMore': 'Load more ({remaining} more)',
        'ws.archiveUnsupported': 'Archiving is not supported in this environment',
        'ws.unarchiveUnsupported': 'Unarchiving is not supported in this environment',
        'ws.archiveFailed': 'Archive failed (session may still be running)',
        'ws.unarchiveFailed': 'Unarchive failed',
        'ws.actionFailed': 'Operation failed',
        'ws.archiveHttpError': 'Archive failed (HTTP {status})',
        'ws.archiveRequestFailed': 'Archive request failed',
        'time.justNow': 'Just now',
        'time.minutes': '{n}m',
        'time.hours': '{n}h',
        'time.days': '{n}d',
        'preview.rendered': 'Preview',
        'preview.source': 'Source',
        'preview.copyPath': 'Copy path',
        'preview.copyText': 'Copy',
        'preview.copied': 'Copied',
        'preview.close': 'Close',
        'preview.loading': 'Loading file…',
        'preview.readError': 'Unable to read file',
        'preview.resizeHandle': 'Drag to resize preview width',
        'preview.truncated': 'Showing {shown} of {total} lines',
        'preview.loadMore': 'Load more (+2000 lines)',
        'preview.showAll': 'Show all',
        'tel.thinking': 'Thinking',
        'tel.running': 'Running',
        'tel.ttft': 'TTFT',
        'tel.context': 'Context',
        'tel.system': 'System & rules',
        'tel.tools': 'Tools & MCP',
        'tel.conversation': 'Conversation',
        'tel.toolOutputs': 'Tool outputs',
        'tel.free': 'Free',
        'tel.totalOut': 'Total output',
        'an.title': 'Cross-Engine Telemetry',
        'an.today': 'Today',
        'an.7d': '7d',
        'an.30d': '30d',
        'an.all': 'All',
        'an.turns': 'Turns',
        'an.output': 'Output',
        'an.avgTtft': 'Avg TTFT',
        'an.avgTps': 'Avg Speed',
        'an.modelCompare': 'Model Comparison',
        'an.dailyTrend': 'Daily Output Trend',
        'an.recentTurns': 'Recent Turns',
        'an.empty': 'No telemetry yet. Send a message to start collecting.',
        'an.colModel': 'Model',
        'an.colSource': 'Engine',
        'an.colTurns': 'Turns',
        'an.colTtft': 'Avg / P95 TTFT',
        'an.colTps': 'Avg tok/s',
        'an.colOut': 'Output',
        'an.colCtx': 'Avg Context',
        'att.modeDispatch': 'Attention',
        'att.modeWorkspaces': 'Workspaces',
        'att.heroTitle': 'Persona Command',
        'att.heroOnline': 'Online',
        'att.heroStale': 'Cached',
        'att.heroOffline': 'Offline',
        'att.heroActive': 'Active {n}',
        'att.heroNeeds': 'Needs you {n}',
        'att.heroEnterMain': 'Main Chat',
        'att.secNeeds': 'Needs You',
        'att.secTasks': 'Long Tasks · Active',
        'att.secQuick': 'Quick Chat · Today',
        'att.secDeliveries': 'Recent Deliveries',
        'att.emptyNeeds': 'No pending decisions',
        'att.emptyTasks': 'No active long tasks',
        'att.emptyQuick': 'No local quick chats yet',
        'att.emptyDeliveries': 'No recent completed deliveries',
        'att.kindInteraction': 'Approval',
        'att.kindInbox': 'Inbox',
        'att.kindTodo': 'Decision',
        'att.statusWorking': 'Running',
        'att.statusWaiting': 'Waiting',
        'att.statusOpen': 'Open',
        'att.promote': 'Promote to Persona long task',
        'att.promoteBusy': 'Promoting…',
        'att.promoteTodoOk': 'Created Persona long task',
        'att.promoteDraftOk': 'Task brief copied and opened in Persona',
        'att.promoteFailed': 'Failed to promote to long task',
        'att.insertToDsh': 'Quote delivery into DSH chat',
        'att.insertedToDsh': 'Inserted summary into DSH composer',
        'att.copiedDelivery': 'Copied delivery summary & link',
        'att.workspacesEmpty': 'No workspace sessions yet',
        'att.expandMoreTasks': 'Show more (+{n})',
        'att.collapseTasks': 'Show fewer',
        'home.panelTitle': 'Home',
        'home.title': 'Action Command Center',
        'home.greetingMorning': 'Good morning',
        'home.greetingAfternoon': 'Good afternoon',
        'home.greetingEvening': 'Good evening',
        'home.needsTitle': 'Needs Your Decision',
        'home.emptyNeedsClean': 'No pending decisions right now',
        'home.handleNow': 'Handle Now',
        'home.tasksTitle': 'Live Long-Task Board',
        'home.expandAllTasks': 'Expand all (+{n})',
        'home.collapseTasks': 'Collapse',
        'home.launchTitle': 'Dual-Track Quick Launch',
        'home.launchDsh': 'New DSH Quick Chat',
        'home.launchPersona': 'Dispatch Persona Task',
        'home.launchPlaceholder': 'Press Enter for DSH quick chat, or click to dispatch a Persona long task…',
        'home.launchSubmit': 'Dispatch Persona Task',
        'home.deliveriesTitle': 'Recent Deliveries',
        'home.quoteAction': 'Quote to DSH',
        'home.healthHub': 'Persona Hub',
        'home.healthProxy': 'Local Proxy',
        'home.healthMachines': 'Machines',
        'home.healthEngines': 'Engines',
        'home.healthLatency': '{ms}ms',
        'home.healthOk': 'OK',
        'home.healthDown': 'Offline',
        'home.healthStale': 'Stale Cache',
        'home.telemetryToggle': 'Cross-Engine Usage & Performance',
        'home.telemetryExpand': 'Show Cross-Engine Stats',
        'home.telemetryCollapse': 'Hide Cross-Engine Stats',
        'home.quotasTitle': 'Model Quotas & Balances',
        'home.quotasRefresh': 'Refresh',
        'home.quotasRefreshing': 'Refreshing…',
        'home.quotasUpdatedAt': 'Updated {time}',
        'home.quotasManage': 'Manage',
        'home.quotasManageDone': 'Done',
        'home.quotasHiddenCount': '{count} unconfigured hidden',
        'home.quotasEmptyTitle': 'No active quota cards',
        'home.quotasEmptyHidden': '{count} unconfigured quota sources auto-hidden',
        'home.quotasAddSource': '+ Add Source',
        'home.quotasErase': 'Erase',
        'home.quotasEraseTitle': 'Remove this quota card',
        'home.quotasAutoHide': 'Auto-hide unconfigured',
        'home.quotasRestoreBuiltins': 'Restore built-ins',
        'home.quotasAddCustomToggle': '+ Add Custom HTTP Quota Source',
        'home.quotasFormLabel': 'Display Name',
        'home.quotasFormLabelPh': 'e.g. OpenRouter / SiliconFlow',
        'home.quotasFormMode': 'Display Mode',
        'home.quotasModeMoney': 'Balance (Money)',
        'home.quotasModePercent': 'Percent',
        'home.quotasModeMetric': 'Metric',
        'home.quotasFormUrl': 'Endpoint URL',
        'home.quotasFormUrlPh': 'https://api.example.com/v1/credits',
        'home.quotasFormEnv': 'API Key Env Var (Optional)',
        'home.quotasFormEnvPh': 'e.g. OPENROUTER_API_KEY',
        'home.quotasFormValuePath': 'Value JSON Path',
        'home.quotasFormValuePathPh': 'e.g. data.total_credits',
        'home.quotasFormCurrency': 'Currency / Unit (Optional)',
        'home.quotasFormCurrencyPh': 'USD / CNY / credits',
        'home.quotasFormColor': 'Accent',
        'home.quotasFormSubmit': 'Save & Refresh',
        'home.quotasFormSubmitting': 'Saving…',
        'home.quotasFormCancel': 'Cancel',
        'home.quotasFormRequired': 'Please provide name, valid URL, and JSON path',
        'home.quotasSaveFailed': 'Operation failed, please check inputs',
        'home.quotasMetricSecondary': 'Secondary',
        'home.quotasCustomBadge': 'HTTP',
        'home.quotaCardLoading': 'Syncing quota…',
        'home.quotaDsh': 'DeepSeek',
        'home.quotaCodex': 'Codex',
        'home.quotaAntigravity': 'Antigravity',
        'home.quotaAvailableTotal': 'Available Balance',
        'home.quotaRemaining': '{percent}% left',
        'home.quotaExhausted': 'Exhausted',
        'home.quotaLow': 'Low',
        'home.quotaToppedUp': 'Topped up',
        'home.quotaGranted': 'Granted',
        'home.quotaPlan': 'Plan {plan}',
        'home.quotaReset': 'Resets {time}',
        'home.quotaResetSoon': 'Resetting soon',
        'home.quotaResetIn': 'Resets in {countdown} ({clock})',
        'home.quotaRecoverIn': 'Recovers in {countdown} ({clock})',
        'home.quotaResetWeekday': 'Resets {weekday} {clock}',
        'home.quotaRecoverWeekday': 'Recovers in {countdown} ({weekday} {clock})',
        'home.quotaResetDate': 'Resets {date} {clock}',
        'home.quotaNotConfigured': 'Not signed in / configured',
        'home.quotaNotInstalled': 'Local CLI not installed',
        'home.quotaTimeout': 'Timed out, retry shortly',
        'home.quotaUnavailable': 'Temporarily unavailable',
        'home.weekday0': 'Sun',
        'home.weekday1': 'Mon',
        'home.weekday2': 'Tue',
        'home.weekday3': 'Wed',
        'home.weekday4': 'Thu',
        'home.weekday5': 'Fri',
        'home.weekday6': 'Sat',
        'home.windowPrimary': 'Primary',
        'home.windowSecondary': 'Weekly',
        'home.windowFiveHour': '5-hour',
        'home.windowWeekly': 'Weekly',
        'home.windowDaily': 'Daily',
        'home.windowDays': '{n}d',
        'home.windowHours': '{n}h',
        'home.windowMinutes': '{n}m',
        'home.widgetCommandTitle': 'Persona Action Command',
        'home.widgetCommandDesc': 'First screen: model quota cards, decisions, live long tasks, dual-track launch & health; second screen: collapsible cross-engine telemetry.',
        'home.personaOfflineLocalMode': 'Persona offline · Local mode',
        'settings.open': 'Settings',
        'settings.title': 'Plugin Settings',
        'settings.close': 'Close',
        'settings.save': 'Save settings',
        'settings.saving': 'Saving…',
        'settings.saved': 'Settings saved',
        'settings.saveFailed': 'Failed to save settings',
        'settings.reset': 'Reset defaults',
        'settings.resetDone': 'Defaults restored',
        'settings.lockedByEnv': 'Locked by env',
        'settings.secBasic': 'Behavior & Appearance',
        'settings.autoLanding': 'Open Command Home on startup',
        'settings.autoHideOffline': 'Auto-hide Persona sections when offline',
        'settings.glassPreset': 'Glass surface preset',
        'settings.glassSmoky': 'Smoky',
        'settings.glassClear': 'Clear',
        'settings.glassSolid': 'Solid',
        'settings.quotasInterval': 'Quota refresh interval (sec)',
        'settings.secHomeSections': 'Home Sections Order & Visibility',
        'settings.section.quotas': 'Model Quotas',
        'settings.section.needsYou': 'Needs Your Decision',
        'settings.section.tasks': 'Live Long Tasks',
        'settings.section.deliveries': 'Recent Deliveries',
        'settings.section.analytics': 'Cross-Engine Analytics',
        'settings.moveUp': 'Up',
        'settings.moveDown': 'Down',
        'settings.secRoutes': 'Top Navigation Tabs & Routes',
        'settings.routeAdd': 'Add custom route',
        'settings.routeId': 'ID (e.g. my-dash)',
        'settings.routePath': 'Path (starts with /)',
        'settings.routeLabelZh': 'Chinese label',
        'settings.routeLabelEn': 'English label',
        'settings.routeDelete': 'Remove',
        'settings.secConnection': 'Upstream & File Preview Boundaries',
        'settings.personaUrl': 'Custom Persona URL (empty uses local hub.json)',
        'settings.allowRemote': 'Allow non-loopback remote Persona upstream',
        'settings.allowedRoots': 'Extra allowed preview roots (one absolute path per line)',
        'settings.extraBlocked': 'Extra blocked patterns (one per line, additive only)',
        'settings.secEngines': 'Agent Engine Registry',
        'settings.engineAdd': 'Add custom engine',
        'settings.engineId': 'Engine ID (e.g. opencode)',
        'settings.engineLabel': 'Display label',
        'settings.engineColor': 'Badge color',
        'settings.enginePatterns': 'Match patterns (comma-separated, e.g. opencode,opencode-*)',
        'settings.engineErase': 'Hide',
        'settings.engineRestore': 'Restore',
        'settings.engineErasedLabel': 'Hidden built-in engines',
      },
    }

    // === 3. Styles ===
    const CSS = `
.dsh-persona-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  padding: 10px 12px 12px;
  box-sizing: border-box;
  background: transparent;
}
.dsh-persona-panel-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex: none;
  height: 40px;
  padding: 0 10px;
  border-radius: 14px;
  background: rgba(18, 20, 26, 0.56);
  backdrop-filter: blur(18px) saturate(135%);
  -webkit-backdrop-filter: blur(18px) saturate(135%);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.12), 0 8px 24px rgba(0, 0, 0, 0.18);
}
.dsh-persona-panel-tabs,
.dsh-persona-panel-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.dsh-persona-panel-tab,
.dsh-persona-panel-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 10px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: rgba(224, 229, 238, 0.76);
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  text-decoration: none;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 140ms ease, color 140ms ease;
}
.dsh-persona-panel-tab:hover,
.dsh-persona-panel-btn:hover {
  background: rgba(255, 255, 255, 0.1);
  color: rgba(241, 243, 247, 0.94);
}
.dsh-persona-panel-tab[aria-pressed="true"] {
  background: rgba(255, 255, 255, 0.16);
  color: rgba(245, 247, 252, 0.98);
}
.dsh-persona-telemetry {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex: none;
  min-height: 28px;
  padding: 0 11px;
  border-radius: 11px;
  background: rgba(15, 17, 23, 0.62);
  backdrop-filter: blur(18px) saturate(140%);
  -webkit-backdrop-filter: blur(18px) saturate(140%);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.09);
  color: rgba(224, 229, 238, 0.8);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  overflow: hidden;
}
.dsh-persona-tel-group {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  white-space: nowrap;
}
.dsh-persona-tel-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: rgba(132, 224, 168, 0.78);
}
@keyframes dsh-persona-tel-pulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.45; transform: scale(0.82); }
}
.dsh-persona-tel-dot[data-live="true"] {
  background: rgba(114, 196, 255, 0.96);
  box-shadow: 0 0 8px rgba(114, 196, 255, 0.72);
  animation: dsh-persona-tel-pulse 1.2s ease-in-out infinite;
}
.dsh-persona-tel-model {
  font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  font-size: 11px;
  color: rgba(242, 245, 252, 0.94);
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 220px;
}
.dsh-persona-tel-sep {
  flex: none;
  width: 1px;
  height: 10px;
  background: rgba(255, 255, 255, 0.14);
}
.dsh-persona-tel-metric {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: rgba(214, 221, 234, 0.78);
}
.dsh-persona-tel-metric strong {
  font-weight: 600;
  color: rgba(244, 247, 252, 0.95);
}
.dsh-persona-tel-metric[data-accent="speed"] strong {
  color: rgba(138, 212, 255, 0.98);
}
.dsh-persona-tel-metric[data-accent="live"] strong {
  color: rgba(154, 218, 255, 0.98);
}
.dsh-persona-tel-ctx {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: default;
}
.dsh-persona-tel-bar {
  width: 44px;
  height: 4px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.12);
  overflow: hidden;
}
.dsh-persona-tel-bar-fill {
  height: 100%;
  border-radius: 999px;
  background: rgba(116, 198, 255, 0.9);
  transition: width 260ms ease;
}
.dsh-persona-tel-bar-fill[data-level="warn"] {
  background: rgba(247, 194, 92, 0.92);
}
.dsh-persona-tel-bar-fill[data-level="high"] {
  background: rgba(248, 128, 128, 0.94);
}
.dsh-persona-panel-split {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  gap: 0;
}
.dsh-persona-panel-stage {
  position: relative;
  flex: 1 1 auto;
  min-width: 240px;
  min-height: 0;
  border-radius: 16px;
  overflow: hidden;
  background: transparent;
}
.dsh-persona-panel-frame {
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
  background: transparent;
  color-scheme: dark;
}
.dsh-persona-panel-frame[data-dragging="true"] {
  pointer-events: none;
}
.dsh-persona-splitter {
  flex: none;
  width: 10px;
  cursor: col-resize;
  display: flex;
  align-items: center;
  justify-content: center;
  user-select: none;
}
.dsh-persona-splitter::after {
  content: '';
  width: 3px;
  height: 36px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.16);
  transition: background-color 140ms ease, height 140ms ease;
}
.dsh-persona-splitter:hover::after {
  background: rgba(126, 192, 255, 0.65);
  height: 54px;
}
.dsh-persona-preview {
  display: flex;
  flex-direction: column;
  flex: none;
  min-width: 260px;
  min-height: 0;
  border-radius: 16px;
  overflow: hidden;
  background: rgba(18, 20, 26, 0.62);
  backdrop-filter: blur(20px) saturate(140%);
  -webkit-backdrop-filter: blur(20px) saturate(140%);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.12), 0 10px 30px rgba(0, 0, 0, 0.24);
  color: rgba(241, 243, 247, 0.92);
}
.dsh-persona-preview-tabs {
  display: flex;
  align-items: center;
  gap: 3px;
  padding: 6px 8px 0;
  overflow-x: auto;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  flex: none;
}
.dsh-persona-preview-tab {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 170px;
  height: 26px;
  padding: 0 8px;
  border: 0;
  border-radius: 8px 8px 0 0;
  background: transparent;
  color: rgba(206, 213, 226, 0.65);
  font-size: 11px;
  cursor: pointer;
  white-space: nowrap;
}
.dsh-persona-preview-tab[data-active="true"] {
  background: rgba(255, 255, 255, 0.1);
  color: rgba(246, 248, 252, 0.96);
}
.dsh-persona-preview-tab-name {
  overflow: hidden;
  text-overflow: ellipsis;
}
.dsh-persona-preview-tab-x {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 15px;
  height: 15px;
  border-radius: 4px;
  opacity: 0.6;
}
.dsh-persona-preview-tab-x:hover {
  opacity: 1;
  background: rgba(255, 255, 255, 0.14);
}
.dsh-persona-preview-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  flex: none;
  min-width: 0;
}
.dsh-persona-preview-meta {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 1px;
}
.dsh-persona-preview-title {
  font-size: 13px;
  font-weight: 600;
  color: rgba(245, 247, 252, 0.96);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-persona-preview-path {
  font-size: 10px;
  color: rgba(206, 213, 226, 0.56);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-persona-preview-tools {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: none;
}
.dsh-persona-preview-btn {
  height: 24px;
  padding: 0 8px;
  border: 0;
  border-radius: 7px;
  background: rgba(255, 255, 255, 0.07);
  color: rgba(230, 235, 244, 0.82);
  font-size: 11px;
  cursor: pointer;
  white-space: nowrap;
}
.dsh-persona-preview-btn:hover {
  background: rgba(255, 255, 255, 0.14);
  color: rgba(248, 250, 255, 0.98);
}
.dsh-persona-preview-btn[aria-pressed="true"] {
  background: rgba(126, 192, 255, 0.22);
  color: rgba(176, 220, 255, 0.98);
}
.dsh-persona-preview-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 14px 16px;
  box-sizing: border-box;
}
.dsh-persona-preview-state {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: rgba(206, 213, 226, 0.65);
  font-size: 12px;
  text-align: center;
  padding: 16px;
}
.dsh-persona-preview-img {
  display: block;
  max-width: 100%;
  max-height: 100%;
  margin: auto;
  border-radius: 10px;
}
.dsh-persona-dir {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.dsh-persona-dir-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: rgba(236, 240, 248, 0.9);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.dsh-persona-dir-row:hover {
  background: rgba(255, 255, 255, 0.08);
}
.dsh-persona-dir-kind {
  flex: none;
  font-size: 11px;
  color: rgba(206, 213, 226, 0.55);
}
.dsh-persona-code {
  margin: 0;
  font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.55;
  color: rgba(236, 240, 248, 0.9);
  tab-size: 2;
}
.dsh-persona-code-line {
  display: flex;
  gap: 12px;
  padding: 0 6px;
  border-radius: 4px;
}
.dsh-persona-code-line[data-hl="true"] {
  background: rgba(126, 192, 255, 0.18);
  box-shadow: inset 2px 0 0 rgba(126, 192, 255, 0.9);
}
.dsh-persona-code-ln {
  flex: none;
  width: 36px;
  text-align: right;
  color: rgba(206, 213, 226, 0.4);
  user-select: none;
}
.dsh-persona-code-txt {
  flex: 1 1 auto;
  white-space: pre;
}
.dsh-persona-md {
  font-size: 13px;
  line-height: 1.68;
  color: rgba(236, 240, 248, 0.9);
  word-break: break-word;
}
.dsh-persona-md h1,.dsh-persona-md h2,.dsh-persona-md h3,.dsh-persona-md h4 {
  margin: 14px 0 8px;
  color: rgba(248, 250, 255, 0.97);
  font-weight: 600;
  line-height: 1.35;
}
.dsh-persona-md h1 { font-size: 20px; padding-bottom: 6px; border-bottom: 1px solid rgba(255,255,255,0.1); }
.dsh-persona-md h2 { font-size: 16px; }
.dsh-persona-md h3 { font-size: 14px; }
.dsh-persona-md p { margin: 8px 0; }
.dsh-persona-md ul,.dsh-persona-md ol { margin: 8px 0; padding-left: 20px; }
.dsh-persona-md li { margin: 3px 0; }
.dsh-persona-md blockquote {
  margin: 8px 0;
  padding: 4px 12px;
  border-left: 3px solid rgba(126, 192, 255, 0.55);
  background: rgba(255, 255, 255, 0.04);
  color: rgba(220, 226, 236, 0.82);
  border-radius: 0 6px 6px 0;
}
.dsh-persona-md pre {
  margin: 10px 0;
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(10, 12, 16, 0.56);
  overflow-x: auto;
  font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.5;
}
.dsh-persona-md code {
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.09);
  font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  font-size: 12px;
}
.dsh-persona-md pre code { padding: 0; background: transparent; }
.dsh-persona-md table { width: 100%; border-collapse: collapse; margin: 10px 0; font-size: 12px; }
.dsh-persona-md th,.dsh-persona-md td { padding: 6px 8px; border: 1px solid rgba(255,255,255,0.12); text-align: left; }
.dsh-persona-md th { background: rgba(255,255,255,0.06); font-weight: 600; }
.dsh-persona-md hr { border: 0; border-top: 1px solid rgba(255,255,255,0.12); margin: 14px 0; }
.dsh-persona-md a { color: rgba(140, 204, 255, 0.96); text-decoration: none; }
.dsh-persona-md a:hover { text-decoration: underline; }
.dsh-persona-panel-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  color: rgba(224, 229, 238, 0.72);
  font-size: 13px;
}
.dsh-persona-offline {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  padding: 24px;
  box-sizing: border-box;
}
.dsh-persona-offline-card {
  max-width: 440px;
  padding: 22px 24px;
  border-radius: 16px;
  background: rgba(18, 20, 26, 0.72);
  backdrop-filter: blur(22px) saturate(140%);
  -webkit-backdrop-filter: blur(22px) saturate(140%);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.12), 0 16px 40px rgba(0, 0, 0, 0.34);
  color: rgba(238, 242, 248, 0.92);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.dsh-persona-offline-title {
  font-size: 15px;
  font-weight: 600;
  color: rgba(246, 248, 252, 0.98);
}
.dsh-persona-offline-desc {
  font-size: 12px;
  line-height: 1.6;
  color: rgba(214, 221, 234, 0.74);
}
.dsh-persona-offline-meta {
  padding: 7px 10px;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.05);
  font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  font-size: 11px;
  color: rgba(196, 210, 232, 0.84);
}
.dsh-persona-offline-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
}
.dsh-persona-offline-btn {
  height: 30px;
  padding: 0 13px;
  border: 0;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.1);
  color: rgba(244, 247, 252, 0.94);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.dsh-persona-offline-btn[data-primary="true"] {
  background: rgba(126, 192, 255, 0.24);
  color: rgba(196, 230, 255, 0.98);
}
.dsh-persona-offline-btn:hover {
  background: rgba(255, 255, 255, 0.16);
}

/* Unified single-scroll multi-source workspace sidebar */
.dsh-unified-ws {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  flex: 1 1 auto;
  width: 100%;
  padding: 2px 8px 8px;
  box-sizing: border-box;
  gap: 6px;
}
.dsh-unified-ws-filter {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 2px;
  flex: none;
  padding: 2px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.06);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.08);
}
.dsh-unified-ws-pill {
  height: 24px;
  padding: 0 4px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: rgba(224, 229, 238, 0.68);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 120ms ease, color 120ms ease;
}
.dsh-unified-ws-pill:hover {
  color: rgba(241, 243, 247, 0.92);
}
.dsh-unified-ws-pill[aria-pressed="true"] {
  background: rgba(255, 255, 255, 0.15);
  color: rgba(245, 247, 252, 0.98);
}
.dsh-unified-ws-search {
  flex: none;
  width: 100%;
  box-sizing: border-box;
  height: 28px;
  padding: 0 9px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 8px;
  background: rgba(18, 20, 26, 0.42);
  color: rgba(241, 243, 247, 0.92);
  font-size: 12px;
  outline: none;
}
.dsh-unified-ws-search::placeholder {
  color: rgba(206, 213, 226, 0.48);
}
.dsh-unified-ws-search:focus {
  border-color: rgba(126, 192, 255, 0.55);
}
.dsh-unified-ws-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex: none;
  padding: 0 4px;
  color: rgba(206, 213, 226, 0.62);
  font-size: 11px;
  font-weight: 500;
}
.dsh-unified-ws-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
.dsh-unified-ws-iconbtn {
  border: 0;
  background: transparent;
  color: inherit;
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
  padding: 3px 6px;
  border-radius: 6px;
}
.dsh-unified-ws-iconbtn:hover {
  background: rgba(255, 255, 255, 0.1);
  color: rgba(241, 243, 247, 0.95);
}
.dsh-unified-ws-iconbtn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.dsh-unified-ws-persona-btn {
  color: rgba(164, 212, 255, 0.88);
}
.dsh-unified-ws-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-right: 2px;
}
.dsh-unified-ws-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-width: 0;
  padding: 6px 7px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: rgba(235, 239, 246, 0.88);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease, opacity 120ms ease;
}
.dsh-unified-ws-row[data-offline="true"] {
  opacity: 0.62;
}
.dsh-unified-ws-row:hover {
  opacity: 1;
  background: rgba(255, 255, 255, 0.08);
  color: rgba(248, 250, 255, 0.98);
}
.dsh-unified-ws-row[data-active="true"] {
  opacity: 1;
  background: rgba(255, 255, 255, 0.14);
  color: rgba(248, 250, 255, 0.98);
}
.dsh-unified-ws-pinned {
  flex: none;
  background: rgba(255, 255, 255, 0.06);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.09);
  margin-bottom: 2px;
}
.dsh-unified-ws-badge {
  flex: none;
  padding: 1px 5px;
  border-radius: 5px;
  font-size: 10px;
  font-weight: 600;
  line-height: 14px;
  letter-spacing: 0.01em;
  background: color-mix(in srgb, var(--engine-color, #94a3b8) 18%, transparent);
  color: var(--engine-color, rgba(226, 232, 240, 0.94));
}
.dsh-unified-ws-badge[data-source="persona"] {
  --engine-color: #fbbf24;
  background: rgba(251, 191, 36, 0.18);
  color: rgba(253, 224, 130, 0.96);
}
.dsh-unified-ws-badge[data-source="dsh"] {
  --engine-color: #60a5fa;
  background: rgba(103, 216, 148, 0.18);
  color: rgba(142, 232, 178, 0.96);
}
.dsh-unified-ws-badge[data-source="agy"] {
  --engine-color: #5eead4;
  background: rgba(100, 202, 217, 0.18);
  color: rgba(140, 224, 238, 0.96);
}
.dsh-unified-ws-badge[data-source="codex"] {
  --engine-color: #a78bfa;
  background: rgba(163, 154, 255, 0.2);
  color: rgba(196, 190, 255, 0.96);
}
.dsh-unified-ws-badge[data-source="claude"] {
  --engine-color: #f97316;
  background: rgba(242, 168, 114, 0.2);
  color: rgba(252, 200, 158, 0.96);
}
@keyframes dsh-unified-ws-spin {
  to {
    transform: rotate(360deg);
  }
}
.dsh-unified-ws-spinner {
  flex: none;
  width: 11px;
  height: 11px;
  box-sizing: border-box;
  border-radius: 999px;
  border: 1.5px solid rgba(126, 192, 255, 0.25);
  border-top-color: rgba(140, 210, 255, 0.96);
  animation: dsh-unified-ws-spin 0.8s linear infinite;
}
.dsh-unified-ws-row-main {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.dsh-unified-ws-row-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 16px;
}
.dsh-unified-ws-row-sub {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: rgba(206, 213, 226, 0.5);
  font-size: 10px;
  line-height: 13px;
}
.dsh-unified-ws-row-time {
  flex: none;
  color: rgba(206, 213, 226, 0.52);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  align-self: flex-start;
  margin-top: 2px;
}
.dsh-unified-ws-empty,
.dsh-unified-ws-notice {
  padding: 8px 6px;
  color: rgba(206, 213, 226, 0.52);
  font-size: 11px;
}
.dsh-unified-ws-toast {
  flex: none;
  padding: 5px 8px;
  border-radius: 8px;
  background: rgba(248, 128, 128, 0.16);
  box-shadow: inset 0 0 0 1px rgba(248, 128, 128, 0.34);
  color: rgba(255, 212, 212, 0.94);
  font-size: 11px;
  line-height: 1.4;
}
.dsh-unified-ws-iconbtn[aria-pressed="true"] {
  background: rgba(126, 192, 255, 0.2);
  color: rgba(176, 220, 255, 0.98);
}
.dsh-unified-ws-archcount {
  margin-left: 2px;
  font-size: 10px;
  opacity: 0.78;
}
.dsh-unified-ws-row-wrap {
  position: relative;
  display: flex;
  align-items: center;
  min-width: 0;
}
.dsh-unified-ws-row-wrap:hover .dsh-unified-ws-row-time {
  opacity: 0;
}
.dsh-unified-ws-row-arch {
  position: absolute;
  right: 5px;
  top: 50%;
  transform: translateY(-50%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: 0;
  border-radius: 6px;
  background: rgba(20, 22, 29, 0.86);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.14);
  color: rgba(226, 232, 242, 0.85);
  font-size: 11px;
  cursor: pointer;
  opacity: 0;
  pointer-events: none;
  transition: opacity 120ms ease, background-color 120ms ease, color 120ms ease;
}
.dsh-unified-ws-row-wrap:hover .dsh-unified-ws-row-arch,
.dsh-unified-ws-row-arch:focus-visible {
  opacity: 1;
  pointer-events: auto;
}
.dsh-unified-ws-row-arch:hover {
  background: rgba(126, 192, 255, 0.24);
  color: rgba(245, 248, 255, 0.98);
}
.dsh-unified-ws-row-actions {
  position: absolute;
  right: 5px;
  top: 50%;
  transform: translateY(-50%);
  display: inline-flex;
  align-items: center;
  gap: 3px;
  opacity: 0;
  pointer-events: none;
  transition: opacity 120ms ease;
}
.dsh-unified-ws-row-wrap:hover .dsh-unified-ws-row-actions,
.dsh-unified-ws-row-actions:focus-within {
  opacity: 1;
  pointer-events: auto;
}
.dsh-unified-ws-row-actbtn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: 0;
  border-radius: 6px;
  background: rgba(20, 22, 29, 0.88);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.14);
  color: rgba(226, 232, 242, 0.88);
  font-size: 11px;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}
.dsh-unified-ws-row-actbtn:hover {
  background: rgba(126, 192, 255, 0.26);
  color: rgba(245, 248, 255, 0.98);
}
.dsh-unified-ws-row-actbtn[data-tone="promote"]:hover {
  background: rgba(168, 130, 255, 0.28);
  color: rgba(235, 222, 255, 0.98);
}

/* Attention Dispatch Console (v0.10.0) */
.dsh-att-mode-tabs {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  padding: 3px;
  border-radius: 10px;
  background: rgba(16, 18, 24, 0.44);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.08);
  flex: none;
}
.dsh-att-mode-btn {
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: rgba(226, 232, 242, 0.72);
  font-size: 11px;
  font-weight: 500;
  padding: 4px 6px;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}
.dsh-att-mode-btn[aria-pressed="true"] {
  background: rgba(255, 255, 255, 0.12);
  color: rgba(246, 248, 252, 0.96);
}
.dsh-att-hero {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 9px 10px;
  border-radius: 12px;
  background: linear-gradient(135deg, rgba(126, 192, 255, 0.12), rgba(168, 130, 255, 0.1));
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.12);
  flex: none;
}
.dsh-att-hero-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.dsh-att-hero-brand {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  color: rgba(244, 247, 252, 0.95);
  min-width: 0;
}
.dsh-att-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  flex: none;
  background: rgba(154, 166, 184, 0.7);
}
.dsh-att-dot[data-state="online"] {
  background: #4ade80;
  box-shadow: 0 0 8px rgba(74, 222, 128, 0.55);
}
.dsh-att-dot[data-state="stale"] {
  background: #fbbf24;
  box-shadow: 0 0 8px rgba(251, 191, 36, 0.45);
}
.dsh-att-dot[data-state="offline"] {
  background: #f87171;
}
.dsh-att-hero-status {
  font-size: 10px;
  font-weight: 500;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  color: rgba(226, 232, 242, 0.8);
}
.dsh-att-hero-stats {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.dsh-att-hero-chips {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
}
.dsh-att-chip {
  font-size: 10px;
  padding: 2px 6px;
  border-radius: 999px;
  background: rgba(16, 18, 24, 0.48);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.1);
  color: rgba(226, 232, 242, 0.85);
}
.dsh-att-chip[data-alert="true"] {
  background: rgba(248, 113, 113, 0.2);
  box-shadow: inset 0 0 0 1px rgba(248, 113, 113, 0.45);
  color: #fecaca;
  font-weight: 600;
}
.dsh-att-hero-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 0;
  border-radius: 8px;
  padding: 4px 8px;
  background: rgba(255, 255, 255, 0.14);
  color: rgba(248, 250, 255, 0.96);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  flex: none;
  transition: background-color 120ms ease;
}
.dsh-att-hero-btn:hover {
  background: rgba(126, 192, 255, 0.28);
}
.dsh-att-section {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 8px;
}
.dsh-att-sec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 2px 4px;
  font-size: 11px;
  font-weight: 600;
  color: rgba(214, 222, 236, 0.78);
  letter-spacing: 0.01em;
}
.dsh-att-sec-head-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  border: 0;
  background: transparent;
  padding: 2px 4px;
  font-size: 11px;
  font-weight: 600;
  color: rgba(214, 222, 236, 0.78);
  cursor: pointer;
}
.dsh-att-sec-head-btn:hover {
  color: rgba(244, 247, 252, 0.96);
}
.dsh-att-sec-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 16px;
  height: 16px;
  padding: 0 5px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  background: rgba(255, 255, 255, 0.1);
  color: rgba(226, 232, 242, 0.85);
}
.dsh-att-sec-badge[data-alert="true"] {
  background: rgba(239, 68, 68, 0.88);
  color: #fff;
  box-shadow: 0 0 8px rgba(239, 68, 68, 0.45);
}
.dsh-att-needs-row {
  border-left: 2px solid rgba(248, 113, 113, 0.82);
  background: rgba(248, 113, 113, 0.08);
}
.dsh-att-needs-row:hover {
  background: rgba(248, 113, 113, 0.16);
}
.dsh-att-progress {
  width: 100%;
  height: 3px;
  margin-top: 3px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.09);
  overflow: hidden;
}
.dsh-att-progress-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, rgba(126, 192, 255, 0.9), rgba(168, 130, 255, 0.9));
}
.dsh-att-ws-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-bottom: 6px;
}
.dsh-att-ws-folder {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 3px 6px;
  font-size: 11px;
  font-weight: 600;
  color: rgba(196, 212, 236, 0.82);
}
.dsh-att-expand-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  margin-top: 2px;
  padding: 5px 8px;
  border: 0;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.055);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.08);
  color: rgba(204, 216, 236, 0.86);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}
.dsh-att-expand-btn:hover {
  background: rgba(126, 192, 255, 0.16);
  color: rgba(246, 249, 255, 0.98);
}

/* Native Glass Command Home (v0.11.0, Compact-first / Container-first) */
.dsh-home-shell {
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  background: transparent;
  box-sizing: border-box;
  container-type: inline-size;
  container-name: dsh-home;
  color: rgba(244, 247, 252, 0.94);
  font-variant-numeric: tabular-nums;
}
.dsh-home-shell[data-standalone="false"] {
  padding: 2px;
}
.dsh-home-inner {
  width: 100%;
  max-width: 1240px;
  margin: 0 auto;
  padding: 14px 14px 28px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}
.dsh-home-shell[data-standalone="false"] .dsh-home-inner {
  max-width: none;
  padding: 10px 10px 16px;
  gap: 10px;
}
.dsh-home-glass {
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.06);
  backdrop-filter: blur(22px) saturate(145%);
  -webkit-backdrop-filter: blur(22px) saturate(145%);
  border: 1px solid rgba(255, 255, 255, 0.13);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.12);
  min-width: 0;
  box-sizing: border-box;
}
.dsh-home-topbar {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
  padding: 12px 14px;
}
.dsh-home-topbar-left {
  display: flex;
  align-items: center;
  gap: 8px 10px;
  flex-wrap: wrap;
  min-width: 0;
}
.dsh-home-greeting {
  font-size: 15px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: rgba(250, 252, 255, 0.98);
  white-space: nowrap;
}
.dsh-home-health-pills {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  min-width: 0;
}
.dsh-home-health-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3.5px 9px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.07);
  border: 1px solid rgba(255, 255, 255, 0.1);
  color: rgba(232, 238, 248, 0.9);
  font-size: 11px;
  line-height: 1.2;
  max-width: 100%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dsh-home-topbar-right {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
}
.dsh-home-launch-form {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
}
.dsh-home-launch-input {
  flex: 1 1 0;
  min-width: 0;
  height: 35px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 10px;
  padding: 0 11px;
  background: rgba(255, 255, 255, 0.07);
  color: rgba(248, 250, 255, 0.96);
  font-size: 12.5px;
  outline: none;
  box-sizing: border-box;
  transition: border-color 140ms ease, background-color 140ms ease;
}
.dsh-home-launch-input::placeholder {
  color: rgba(214, 224, 240, 0.56);
}
.dsh-home-launch-input:focus {
  border-color: rgba(142, 198, 255, 0.55);
  background: rgba(255, 255, 255, 0.11);
}
.dsh-home-launch-btn {
  flex: 0 0 auto;
  height: 35px;
  padding: 0 13px;
  border: 1px solid rgba(186, 214, 255, 0.34);
  border-radius: 10px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  background: linear-gradient(135deg, rgba(126, 192, 255, 0.34), rgba(168, 130, 255, 0.36));
  color: rgba(250, 252, 255, 0.98);
  white-space: nowrap;
  transition: filter 120ms ease;
}
.dsh-home-launch-btn:hover:not(:disabled) {
  filter: brightness(1.12);
}
.dsh-home-launch-btn:disabled {
  opacity: 0.6;
  cursor: default;
}
.dsh-home-feedback {
  padding: 6px 12px;
  border-radius: 10px;
  background: rgba(126, 192, 255, 0.16);
  border: 1px solid rgba(154, 206, 255, 0.3);
  color: rgba(244, 248, 255, 0.96);
  font-size: 12px;
  align-self: flex-start;
  max-width: 100%;
  box-sizing: border-box;
}
.dsh-home-columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  align-items: start;
  min-width: 0;
}
.dsh-home-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 13px 14px;
  min-width: 0;
}
.dsh-home-panel[data-alert="true"] {
  background: linear-gradient(180deg, rgba(248, 113, 113, 0.11), rgba(255, 255, 255, 0.055));
  border-color: rgba(248, 113, 113, 0.32);
}
.dsh-home-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}
.dsh-home-panel-title {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 13.5px;
  font-weight: 600;
  color: rgba(248, 250, 255, 0.96);
  min-width: 0;
}
.dsh-home-panel-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  flex: none;
}
.dsh-home-panel-dot[data-tone="alert"] {
  background: #f87171;
  box-shadow: 0 0 10px rgba(248, 113, 113, 0.7);
}
.dsh-home-panel-dot[data-tone="active"] {
  background: #7ec0ff;
  box-shadow: 0 0 10px rgba(126, 192, 255, 0.65);
}
.dsh-home-panel-dot[data-tone="done"] {
  background: #6ee7b7;
  box-shadow: 0 0 10px rgba(110, 231, 183, 0.55);
}
.dsh-home-stack {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
}
.dsh-home-right-col {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}
.dsh-home-empty-clean {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 22px 14px;
  border-radius: 13px;
  background: rgba(255, 255, 255, 0.035);
  border: 1px dashed rgba(255, 255, 255, 0.12);
  color: rgba(214, 224, 240, 0.72);
  font-size: 12.5px;
  text-align: center;
}
.dsh-home-empty-check {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 999px;
  background: rgba(110, 231, 183, 0.16);
  border: 1px solid rgba(110, 231, 183, 0.34);
  color: #6ee7b7;
  font-size: 13px;
  font-weight: 700;
}
.dsh-home-needs-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-left: 3px solid rgba(248, 113, 113, 0.85);
  min-width: 0;
  transition: background-color 140ms ease, border-color 140ms ease;
}
.dsh-home-needs-card:hover {
  background: rgba(255, 255, 255, 0.1);
  border-color: rgba(248, 113, 113, 0.42);
}
.dsh-home-item-main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  flex: 1 1 0;
}
.dsh-home-item-top {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.dsh-home-item-title {
  font-size: 12.5px;
  font-weight: 600;
  color: rgba(246, 248, 253, 0.96);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}
.dsh-home-item-sub {
  font-size: 11.5px;
  color: rgba(206, 216, 232, 0.74);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}
.dsh-home-item-time {
  font-size: 11px;
  color: rgba(196, 206, 224, 0.62);
  flex: none;
}
.dsh-home-action-btn {
  flex: 0 0 auto;
  border: 1px solid rgba(248, 113, 113, 0.38);
  border-radius: 9px;
  padding: 5px 10px;
  background: rgba(248, 113, 113, 0.2);
  color: rgba(255, 246, 246, 0.98);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 120ms ease;
}
.dsh-home-action-btn:hover {
  background: rgba(248, 113, 113, 0.34);
}
.dsh-home-task-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  box-sizing: border-box;
  border: 1px solid rgba(255, 255, 255, 0.085);
  border-radius: 11px;
  padding: 9px 11px;
  text-align: left;
  background: rgba(255, 255, 255, 0.05);
  color: rgba(242, 246, 252, 0.94);
  cursor: pointer;
  min-width: 0;
  transition: background-color 130ms ease, border-color 130ms ease;
}
.dsh-home-task-row:hover {
  background: rgba(126, 192, 255, 0.14);
  border-color: rgba(126, 192, 255, 0.32);
}
.dsh-home-task-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
}
.dsh-home-delivery-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 11px;
  border-radius: 11px;
  background: rgba(255, 255, 255, 0.045);
  border: 1px solid rgba(255, 255, 255, 0.08);
  min-width: 0;
  transition: background-color 120ms ease;
}
.dsh-home-delivery-row:hover {
  background: rgba(255, 255, 255, 0.085);
}
.dsh-home-delivery-click {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1 1 0;
  border: 0;
  padding: 0;
  background: transparent;
  text-align: left;
  color: inherit;
  cursor: pointer;
}
.dsh-home-quote-btn {
  flex: 0 0 auto;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 8px;
  padding: 5px 9px;
  background: rgba(255, 255, 255, 0.07);
  color: rgba(238, 244, 252, 0.92);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 120ms ease;
}
.dsh-home-quote-btn:hover {
  background: rgba(126, 192, 255, 0.22);
}
.dsh-home-more-btn {
  align-self: center;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 999px;
  padding: 5px 14px;
  background: rgba(255, 255, 255, 0.06);
  color: rgba(226, 234, 248, 0.88);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 120ms ease;
}
.dsh-home-more-btn:hover {
  background: rgba(255, 255, 255, 0.12);
}

/* First Screen: Independent 3-Column Model Quota Cards (v0.12.0) */
.dsh-home-quotas-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  min-width: 0;
}
.dsh-home-quotas-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  min-width: 0;
}
.dsh-home-quotas-title {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 13px;
  font-weight: 600;
  color: rgba(246, 249, 255, 0.96);
  min-width: 0;
}
.dsh-home-panel-dot[data-tone="quota"] {
  background: #5eead4;
  box-shadow: 0 0 10px rgba(94, 234, 212, 0.6);
}
.dsh-home-panel-dot[data-tone="warn"] {
  background: #fbbf24;
  box-shadow: 0 0 10px rgba(251, 191, 36, 0.65);
}
.dsh-home-quotas-tools {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.dsh-home-quotas-updated {
  font-size: 11px;
  color: rgba(196, 208, 228, 0.64);
  white-space: nowrap;
}
.dsh-home-quotas-refresh-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 25px;
  padding: 0 9px;
  border: 1px solid rgba(255, 255, 255, 0.13);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.065);
  color: rgba(236, 242, 252, 0.9);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 120ms ease, border-color 120ms ease;
}
.dsh-home-quotas-refresh-btn:hover:not(:disabled) {
  background: rgba(126, 192, 255, 0.2);
  border-color: rgba(154, 206, 255, 0.34);
}
.dsh-home-quotas-refresh-btn:disabled {
  opacity: 0.68;
  cursor: default;
}
.dsh-home-quotas-refresh-icon {
  flex: none;
}
.dsh-home-quotas-refresh-icon[data-spinning="true"] {
  animation: dsh-unified-ws-spin 0.85s linear infinite;
}
.dsh-home-quotas-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  align-items: stretch;
  min-width: 0;
}
.dsh-home-quota-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 13px;
  border-radius: 13px;
  background: rgba(255, 255, 255, 0.048);
  border: 1px solid rgba(255, 255, 255, 0.105);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
  min-width: 0;
  box-sizing: border-box;
  transition: border-color 140ms ease, background-color 140ms ease;
}
.dsh-home-quota-card[data-tone="exhausted"] {
  background: linear-gradient(180deg, rgba(248, 113, 113, 0.1), rgba(255, 255, 255, 0.045));
  border-color: rgba(248, 113, 113, 0.32);
}
.dsh-home-quota-card[data-tone="low"] {
  background: linear-gradient(180deg, rgba(251, 191, 36, 0.08), rgba(255, 255, 255, 0.045));
  border-color: rgba(251, 191, 36, 0.26);
}
.dsh-home-quota-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}
.dsh-home-quota-brand {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}
.dsh-home-quota-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  flex: none;
}
.dsh-home-quota-dot[data-provider="antigravity"] {
  background: #5eead4;
  box-shadow: 0 0 8px rgba(94, 234, 212, 0.55);
}
.dsh-home-quota-dot[data-provider="codex"] {
  background: #a78bfa;
  box-shadow: 0 0 8px rgba(167, 139, 250, 0.55);
}
.dsh-home-quota-dot[data-provider="dsh"] {
  background: #60a5fa;
  box-shadow: 0 0 8px rgba(96, 165, 250, 0.55);
}
.dsh-home-quota-name {
  font-size: 12.5px;
  font-weight: 600;
  color: rgba(246, 249, 255, 0.96);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dsh-home-quota-badges {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
}
.dsh-home-quota-pill {
  display: inline-flex;
  align-items: center;
  padding: 1.5px 6.5px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.02em;
  line-height: 1.35;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.12);
  color: rgba(226, 234, 248, 0.88);
  white-space: nowrap;
}
.dsh-home-quota-pill[data-tone="plan"] {
  background: rgba(167, 139, 250, 0.18);
  border-color: rgba(167, 139, 250, 0.36);
  color: rgba(233, 224, 255, 0.98);
}
.dsh-home-quota-pill[data-tone="exhausted"] {
  background: rgba(239, 68, 68, 0.24);
  border-color: rgba(248, 113, 113, 0.5);
  color: #fecaca;
}
.dsh-home-quota-pill[data-tone="low"] {
  background: rgba(245, 158, 11, 0.2);
  border-color: rgba(251, 191, 36, 0.44);
  color: #fde68a;
}
.dsh-home-quota-body {
  display: flex;
  flex-direction: column;
  gap: 9px;
  min-width: 0;
  flex: 1 1 auto;
}
.dsh-home-quota-group {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}
.dsh-home-quota-group + .dsh-home-quota-group {
  padding-top: 7px;
  border-top: 1px solid rgba(255, 255, 255, 0.075);
}
.dsh-home-quota-group-title {
  font-size: 11px;
  font-weight: 600;
  color: rgba(202, 214, 234, 0.82);
  letter-spacing: 0.01em;
}
.dsh-home-quota-win {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.dsh-home-quota-win-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 11px;
  color: rgba(224, 232, 244, 0.88);
  min-width: 0;
}
.dsh-home-quota-win-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-weight: 500;
  color: rgba(238, 243, 252, 0.94);
  min-width: 0;
}
.dsh-home-quota-win-meta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  min-width: 0;
  flex-wrap: wrap;
  justify-content: flex-end;
}
.dsh-home-quota-reset {
  font-size: 10.5px;
  color: rgba(192, 204, 224, 0.72);
  white-space: nowrap;
}
.dsh-home-quota-win[data-tone="exhausted"] .dsh-home-quota-reset {
  color: #fca5a5;
  font-weight: 500;
}
.dsh-home-quota-win[data-tone="low"] .dsh-home-quota-reset {
  color: #fcd34d;
}
.dsh-home-quota-pct {
  font-size: 11px;
  font-weight: 600;
  color: rgba(244, 248, 255, 0.95);
  white-space: nowrap;
}
.dsh-home-quota-win[data-tone="exhausted"] .dsh-home-quota-pct {
  color: #fca5a5;
}
.dsh-home-quota-win[data-tone="low"] .dsh-home-quota-pct {
  color: #fde68a;
}
.dsh-home-quota-bar {
  position: relative;
  width: 100%;
  height: 5px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.1);
  overflow: hidden;
}
.dsh-home-quota-bar > span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, rgba(94, 234, 212, 0.92), rgba(126, 192, 255, 0.94));
  transition: width 220ms ease;
}
.dsh-home-quota-bar[data-tone="low"] {
  background: rgba(251, 191, 36, 0.14);
}
.dsh-home-quota-bar[data-tone="low"] > span,
.dsh-home-quota-bar[data-low="true"] > span {
  background: linear-gradient(90deg, rgba(251, 191, 36, 0.96), rgba(249, 115, 22, 0.94));
}
.dsh-home-quota-bar[data-tone="exhausted"],
.dsh-home-quota-bar[data-exhausted="true"] {
  height: 6px;
  background: repeating-linear-gradient(
    -45deg,
    rgba(239, 68, 68, 0.34),
    rgba(239, 68, 68, 0.34) 6px,
    rgba(239, 68, 68, 0.18) 6px,
    rgba(239, 68, 68, 0.18) 12px
  );
  box-shadow: inset 0 0 0 1px rgba(248, 113, 113, 0.52);
}
.dsh-home-quota-bar[data-exhausted="true"] > span {
  background: rgba(248, 113, 113, 0.95);
}
.dsh-home-quota-balance-hero {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 4px 0 2px;
}
.dsh-home-quota-balance-caption {
  font-size: 11px;
  color: rgba(196, 208, 228, 0.72);
}
.dsh-home-quota-amount {
  font-size: 22px;
  font-weight: 700;
  letter-spacing: -0.02em;
  line-height: 1.2;
  color: rgba(250, 252, 255, 0.98);
}
.dsh-home-quota-wallet-bar {
  display: flex;
  width: 100%;
  height: 5px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.09);
  overflow: hidden;
  gap: 1px;
}
.dsh-home-quota-wallet-seg-topup {
  height: 100%;
  background: rgba(96, 165, 250, 0.92);
}
.dsh-home-quota-wallet-seg-grant {
  height: 100%;
  background: rgba(110, 231, 183, 0.88);
}
.dsh-home-quota-sub {
  font-size: 11.5px;
  color: rgba(212, 222, 238, 0.82);
  word-break: break-word;
}
.dsh-home-quotas-hidden-pill {
  display: inline-flex;
  align-items: center;
  padding: 1.5px 7px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 500;
  color: rgba(206, 218, 238, 0.78);
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.1);
  white-space: nowrap;
}
.dsh-home-quotas-manage-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 25px;
  padding: 0 9px;
  border: 1px solid rgba(255, 255, 255, 0.13);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.055);
  color: rgba(232, 238, 250, 0.88);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 120ms ease, border-color 120ms ease;
}
.dsh-home-quotas-manage-btn:hover:not(:disabled),
.dsh-home-quotas-manage-btn[data-active="true"] {
  background: rgba(126, 192, 255, 0.22);
  border-color: rgba(154, 206, 255, 0.42);
  color: #fff;
}
.dsh-home-quotas-manage-btn:disabled {
  opacity: 0.55;
  cursor: default;
}
.dsh-home-quotas-manage-bar {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 10px 12px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.042);
  border: 1px solid rgba(255, 255, 255, 0.11);
}
.dsh-home-quotas-manage-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.dsh-home-quotas-switch {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 11.5px;
  color: rgba(232, 240, 252, 0.9);
  cursor: pointer;
  user-select: none;
}
.dsh-home-quotas-switch input {
  accent-color: #60a5fa;
  cursor: pointer;
}
.dsh-home-quotas-restore-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 11px;
  color: rgba(202, 214, 234, 0.78);
}
.dsh-home-quotas-restore-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 23px;
  padding: 0 9px;
  border-radius: 999px;
  border: 1px solid rgba(94, 234, 212, 0.34);
  background: rgba(94, 234, 212, 0.12);
  color: rgba(226, 252, 246, 0.96);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
}
.dsh-home-quotas-restore-chip:hover:not(:disabled) {
  background: rgba(94, 234, 212, 0.24);
}
.dsh-home-quota-erase-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 20px;
  padding: 0 7px;
  border-radius: 999px;
  border: 1px solid rgba(248, 113, 113, 0.42);
  background: rgba(239, 68, 68, 0.16);
  color: #fecaca;
  font-size: 10px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.dsh-home-quota-erase-btn:hover:not(:disabled) {
  background: rgba(239, 68, 68, 0.3);
}
.dsh-home-quotas-empty-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 10px 13px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.032);
  border: 1px dashed rgba(255, 255, 255, 0.13);
  color: rgba(208, 218, 236, 0.8);
  font-size: 12px;
}
.dsh-home-quotas-empty-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.dsh-home-quotas-form {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
  gap: 8px;
  padding-top: 8px;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}
.dsh-home-quotas-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.dsh-home-quotas-field[data-wide="true"] {
  grid-column: 1 / -1;
}
.dsh-home-quotas-field label {
  font-size: 10.5px;
  color: rgba(200, 212, 232, 0.78);
}
.dsh-home-quotas-input {
  width: 100%;
  height: 28px;
  padding: 0 9px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(12, 16, 24, 0.56);
  color: rgba(244, 248, 255, 0.96);
  font-size: 11.5px;
  box-sizing: border-box;
  outline: none;
}
.dsh-home-quotas-input:focus {
  border-color: rgba(126, 192, 255, 0.55);
}
.dsh-home-quotas-form-actions {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 2px;
}
.dsh-home-quotas-form-error {
  margin-right: auto;
  font-size: 11px;
  color: #fca5a5;
}
.dsh-home-quota-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 54px;
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.028);
  border: 1px dashed rgba(255, 255, 255, 0.1);
  color: rgba(198, 210, 228, 0.64);
  font-size: 11.5px;
  text-align: center;
}

/* Second Screen: Collapsible Cross-Engine Telemetry */
.dsh-home-telemetry-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 13px 14px;
}
.dsh-home-telemetry-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  border: 0;
  border-radius: 10px;
  padding: 4px 2px;
  background: transparent;
  color: rgba(242, 246, 252, 0.94);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  text-align: left;
}
.dsh-home-telemetry-toggle:hover {
  color: #fff;
}
.dsh-home-telemetry-toggle-hint {
  font-size: 11.5px;
  font-weight: 500;
  color: rgba(206, 218, 238, 0.78);
  flex: none;
}
@container dsh-home (max-width: 520px) {
  .dsh-home-launch-form {
    flex-wrap: wrap;
  }
  .dsh-home-launch-input {
    flex: 1 1 100%;
    width: 100%;
  }
  .dsh-home-launch-btn {
    width: 100%;
  }
  .dsh-home-needs-card,
  .dsh-home-delivery-row {
    flex-wrap: wrap;
  }
  .dsh-an-kpis {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@container dsh-home (min-width: 560px) and (max-width: 859px) {
  .dsh-home-quotas-grid[data-count="1"] {
    grid-template-columns: minmax(0, 1fr);
  }
  .dsh-home-quotas-grid[data-count="2"],
  .dsh-home-quotas-grid[data-count="3"],
  .dsh-home-quotas-grid[data-count="4"],
  .dsh-home-quotas-grid[data-count="many"] {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .dsh-home-quotas-grid[data-count="3"] .dsh-home-quota-card:last-child:nth-child(odd),
  .dsh-home-quotas-grid[data-count="many"] .dsh-home-quota-card:last-child:nth-child(odd) {
    grid-column: 1 / -1;
  }
}
@container dsh-home (min-width: 860px) {
  .dsh-home-inner {
    padding: 22px 26px 40px;
    gap: 18px;
  }
  .dsh-home-glass {
    border-radius: 18px;
  }
  .dsh-home-topbar {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    padding: 14px 18px;
  }
  .dsh-home-topbar-right {
    flex: 1 1 360px;
    max-width: 540px;
    width: auto;
  }
  .dsh-home-columns {
    grid-template-columns: minmax(0, 5fr) minmax(0, 7fr);
    gap: 18px;
  }
  .dsh-home-right-col {
    gap: 16px;
  }
  .dsh-home-panel {
    padding: 16px 18px;
    gap: 12px;
  }
  .dsh-home-telemetry-section {
    padding: 14px 18px;
    gap: 14px;
  }
  .dsh-home-quotas-section {
    padding: 14px 18px;
    gap: 12px;
  }
  .dsh-home-quotas-grid {
    gap: 12px;
  }
  .dsh-home-quotas-grid[data-count="1"] {
    grid-template-columns: minmax(0, 1fr);
  }
  .dsh-home-quotas-grid[data-count="2"] {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .dsh-home-quotas-grid[data-count="3"] {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .dsh-home-quotas-grid[data-count="4"],
  .dsh-home-quotas-grid[data-count="many"] {
    grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  }
}

/* Phase 2: Cross-engine analytics dashboard & dsh-home widget */
.dsh-an-root {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  padding: 14px 16px;
  box-sizing: border-box;
  border-radius: 16px;
  background: rgba(16, 18, 24, 0.62);
  backdrop-filter: blur(20px) saturate(140%);
  -webkit-backdrop-filter: blur(20px) saturate(140%);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.1);
  color: rgba(241, 243, 247, 0.92);
  font-variant-numeric: tabular-nums;
}
.dsh-an-root[data-compact="true"] {
  padding: 10px 12px;
  gap: 8px;
  border-radius: 12px;
  background: transparent;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  box-shadow: none;
}
.dsh-an-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.dsh-an-title {
  font-size: 14px;
  font-weight: 600;
  color: rgba(246, 248, 252, 0.96);
}
.dsh-an-ranges {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.06);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.08);
}
.dsh-an-range-btn {
  height: 22px;
  padding: 0 8px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: rgba(214, 221, 234, 0.72);
  font-size: 11px;
  cursor: pointer;
}
.dsh-an-range-btn[aria-pressed="true"] {
  background: rgba(255, 255, 255, 0.16);
  color: rgba(248, 250, 255, 0.98);
}
.dsh-an-kpis {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}
.dsh-an-kpi {
  padding: 9px 11px;
  border-radius: 11px;
  background: rgba(255, 255, 255, 0.045);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.08);
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.dsh-an-kpi-label {
  font-size: 11px;
  color: rgba(206, 213, 226, 0.62);
}
.dsh-an-kpi-val {
  font-size: 17px;
  font-weight: 600;
  color: rgba(246, 248, 252, 0.96);
}
.dsh-an-kpi-sub {
  font-size: 10px;
  color: rgba(176, 214, 255, 0.8);
}
.dsh-an-card {
  padding: 11px 13px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.04);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.08);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.dsh-an-card-title {
  font-size: 12px;
  font-weight: 600;
  color: rgba(236, 240, 248, 0.9);
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.dsh-an-legend {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  font-size: 10px;
  font-weight: 400;
  color: rgba(206, 213, 226, 0.72);
}
.dsh-an-legend-dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  border-radius: 2px;
  margin-right: 4px;
}
.dsh-an-bars {
  display: flex;
  align-items: flex-end;
  gap: 6px;
  height: 82px;
  padding-top: 6px;
  overflow-x: auto;
}
.dsh-an-bar-col {
  flex: 1 0 22px;
  min-width: 22px;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
}
.dsh-an-bar-stack {
  width: 100%;
  max-width: 26px;
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  border-radius: 5px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.04);
}
.dsh-an-bar-lbl {
  font-size: 9px;
  color: rgba(206, 213, 226, 0.56);
}
.dsh-an-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 11px;
}
.dsh-an-table th {
  text-align: left;
  padding: 5px 6px;
  color: rgba(206, 213, 226, 0.58);
  font-weight: 500;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}
.dsh-an-table td {
  padding: 6px 6px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.05);
  color: rgba(235, 239, 246, 0.9);
}
.dsh-an-speed-bar {
  display: inline-block;
  width: 48px;
  height: 4px;
  margin-left: 6px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.1);
  overflow: hidden;
  vertical-align: middle;
}
.dsh-an-speed-fill {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: rgba(126, 198, 255, 0.92);
}
.dsh-an-empty {
  padding: 20px 10px;
  text-align: center;
  font-size: 12px;
  color: rgba(206, 213, 226, 0.58);
}
.dsh-persona-preview-more {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  margin-top: 8px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.05);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.08);
  font-size: 11px;
  color: rgba(206, 213, 226, 0.78);
}
.dsh-persona-preview-more-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}
.dsh-unified-ws-loadmore {
  width: 100%;
  margin-top: 6px;
  padding: 6px 10px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.05);
  color: rgba(226, 232, 240, 0.85);
  font-size: 11px;
  cursor: pointer;
  text-align: center;
}
.dsh-unified-ws-loadmore:hover {
  background: rgba(255, 255, 255, 0.1);
}
.dsh-home-shell[data-glass-preset="clear"] .dsh-home-glass {
  background: rgba(18, 20, 26, 0.22);
  backdrop-filter: blur(10px) saturate(125%);
  -webkit-backdrop-filter: blur(10px) saturate(125%);
}
.dsh-home-shell[data-glass-preset="solid"] .dsh-home-glass {
  background: rgba(18, 20, 26, 0.78);
  backdrop-filter: blur(24px) saturate(145%);
  -webkit-backdrop-filter: blur(24px) saturate(145%);
}
.dsh-home-settings-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px 9px;
  border-radius: 9px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.05);
  color: rgba(226, 232, 240, 0.9);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}
.dsh-home-settings-btn:hover {
  background: rgba(255, 255, 255, 0.11);
  border-color: rgba(255, 255, 255, 0.22);
}
.dsh-home-local-pill {
  border-color: rgba(251, 191, 36, 0.26);
  background: rgba(251, 191, 36, 0.1);
  color: rgba(253, 230, 138, 0.94);
}
.dsh-settings-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgba(6, 8, 13, 0.56);
  backdrop-filter: blur(6px);
  display: flex;
  justify-content: flex-end;
  padding: 12px;
}
.dsh-settings-drawer {
  width: min(520px, 100%);
  max-height: 100%;
  display: flex;
  flex-direction: column;
  border-radius: 16px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(18, 21, 29, 0.94);
  box-shadow: 0 22px 64px rgba(0, 0, 0, 0.56);
  color: rgba(241, 243, 247, 0.94);
  overflow: hidden;
}
.dsh-settings-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
}
.dsh-settings-title {
  font-size: 14px;
  font-weight: 650;
}
.dsh-settings-body {
  flex: 1;
  overflow-y: auto;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.dsh-settings-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  background: rgba(255, 255, 255, 0.03);
}
.dsh-settings-section-title {
  font-size: 12px;
  font-weight: 600;
  color: rgba(224, 229, 238, 0.92);
}
.dsh-settings-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}
.dsh-settings-col {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
}
.dsh-settings-input,
.dsh-settings-textarea {
  width: 100%;
  box-sizing: border-box;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.13);
  background: rgba(12, 14, 20, 0.65);
  color: rgba(241, 243, 247, 0.94);
  font-size: 12px;
  padding: 6px 8px;
}
.dsh-settings-textarea {
  min-height: 54px;
  resize: vertical;
  font-family: ui-monospace, Menlo, monospace;
}
.dsh-settings-segmented {
  display: inline-flex;
  gap: 4px;
}
.dsh-settings-seg-btn {
  padding: 4px 10px;
  border-radius: 7px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.04);
  color: rgba(224, 229, 238, 0.85);
  font-size: 11px;
  cursor: pointer;
}
.dsh-settings-seg-btn[aria-pressed="true"] {
  background: rgba(96, 165, 250, 0.24);
  border-color: rgba(96, 165, 250, 0.55);
  color: #fff;
}
.dsh-settings-chip-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.dsh-settings-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.05);
  font-size: 11px;
}
.dsh-settings-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  display: inline-block;
}
.dsh-settings-env-badge {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(251, 191, 36, 0.16);
  color: rgba(253, 224, 130, 0.95);
}
.dsh-settings-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 16px;
  border-top: 1px solid rgba(255, 255, 255, 0.1);
}
.dsh-settings-inline-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}
.dsh-settings-mini-btn {
  padding: 2px 7px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.06);
  color: rgba(226, 232, 240, 0.9);
  font-size: 11px;
  cursor: pointer;
}
.dsh-settings-mini-btn:disabled {
  opacity: 0.4;
  cursor: default;
}
`

    // === 4. Pure Utilities ===
    function ensureStyles() {
      if (typeof document === 'undefined') return () => {}
      let el = document.getElementById(STYLE_ID)
      if (!el) {
        el = document.createElement('style')
        el.id = STYLE_ID
        el.textContent = CSS
        document.head.appendChild(el)
      }
      return () => {
        const node = document.getElementById(STYLE_ID)
        if (node) node.remove()
      }
    }

    function readSavedRoute() {
      try {
        const saved = window.localStorage.getItem(ROUTE_STORAGE_KEY)
        if (saved && saved.startsWith('/')) return saved
      } catch {}
      return ROUTES[0].path
    }

    function saveRoute(path) {
      try {
        window.localStorage.setItem(ROUTE_STORAGE_KEY, path)
      } catch {}
    }

    function readSavedSource() {
      try {
        const saved = window.localStorage.getItem(SOURCE_STORAGE_KEY)
        if (saved && /^[a-z0-9][a-z0-9_-]{0,23}$/.test(saved)) return saved
      } catch {}
      return 'all'
    }

    function saveSource(source) {
      try {
        window.localStorage.setItem(SOURCE_STORAGE_KEY, source)
      } catch {}
    }

    function readSavedSidebarMode() {
      try {
        const saved = window.localStorage.getItem(SIDEBAR_MODE_KEY)
        if (saved === 'dispatch' || saved === 'workspaces') return saved
      } catch {}
      return 'dispatch'
    }

    function saveSidebarMode(mode) {
      try {
        window.localStorage.setItem(SIDEBAR_MODE_KEY, mode)
      } catch {}
    }

    function formatDeliveryQuote(delivery, baseUrl = '') {
      const title = String(delivery?.title || '').trim()
      const summary = String(delivery?.summary || '').trim()
      const prUrl = String(delivery?.prUrl || '').trim()
      const route = String(delivery?.route || '').trim()
      const link = prUrl || (baseUrl && route ? `${baseUrl.replace(/\/+$/, '')}${route}` : route)
      const lines = []
      if (title) lines.push(`> **${title}**`)
      if (summary) lines.push(`> ${summary}`)
      if (link) lines.push(`> ${link}`)
      return lines.join('\n')
    }

    function insertTextIntoDshComposer(text) {
      if (typeof document === 'undefined' || !text) return false
      const candidates = Array.from(document.querySelectorAll('textarea'))
      const target = candidates.find((el) => {
        if (!el || el.disabled || el.readOnly) return false
        if (el.closest('.dsh-persona-panel') || el.closest('.dsh-home-cmd') || el.closest('.dsh-unified-ws')) return false
        const rect = el.getBoundingClientRect?.()
        return Boolean(rect && rect.width > 40 && rect.height > 16)
      })
      if (!target) return false
      try {
        const prev = target.value || ''
        const nextVal = prev ? `${prev.replace(/\s*$/, '')}\n\n${text}\n` : `${text}\n`
        const proto = window.HTMLTextAreaElement?.prototype
        const setter = proto && Object.getOwnPropertyDescriptor(proto, 'value')?.set
        if (setter) setter.call(target, nextVal)
        else target.value = nextVal
        target.dispatchEvent(new Event('input', { bubbles: true }))
        target.focus()
        return true
      } catch {
        return false
      }
    }

    function isAutoLandingEnabled() {
      try {
        const raw = window.localStorage.getItem(AUTO_LANDING_KEY)
        if (raw === '0' || raw === 'false') return false
      } catch {}
      return true
    }

    function pickDeterministicEngineColor(id) {
      const s = String(id || 'engine').toLowerCase()
      let hash = 2166136261
      for (let i = 0; i < s.length; i++) {
        hash ^= s.charCodeAt(i)
        hash = Math.imul(hash, 16777619)
      }
      return SOFT_ENGINE_PALETTE[(hash >>> 0) % SOFT_ENGINE_PALETTE.length]
    }

    function resolveEngineColor(src, enginesMeta = null) {
      const key = String(src || '').trim().toLowerCase()
      if (!key) return '#94a3b8'
      if (enginesMeta && enginesMeta[key]?.color) return enginesMeta[key].color
      if (BUILTIN_ENGINE_META[key]?.color) return BUILTIN_ENGINE_META[key].color
      return pickDeterministicEngineColor(key)
    }

    function resolveEngineStyle(src, enginesMeta = null) {
      return { '--engine-color': resolveEngineColor(src, enginesMeta) }
    }

    function formatSourceLabel(src) {
      const enginesMeta = arguments.length > 1 ? arguments[1] : null
      const key = String(src || '').trim().toLowerCase()
      if (!key) return 'Persona'
      if (enginesMeta && enginesMeta[key]?.label) return enginesMeta[key].label
      if (BUILTIN_ENGINE_META[key]?.label) return BUILTIN_ENGINE_META[key].label
      return key
        .split(/[-_]+/)
        .filter(Boolean)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' ') || 'Persona'
    }

    function parseFileUri(href) {
      if (typeof href !== 'string' || !/^file:\/\//i.test(href.trim())) return null
      try {
        const u = new URL(href.trim())
        let filePath = decodeURIComponent(u.pathname)
        if (/^\/[A-Za-z]:\//.test(filePath)) filePath = filePath.slice(1)
        const hm = (u.hash || '').match(/^#L(\d+)(?:-L?(\d+))?$/i)
        const line = hm ? Number(hm[1]) : null
        const endLine = hm ? (hm[2] ? Number(hm[2]) : line) : null
        return { path: filePath, line, endLine }
      } catch {
        return null
      }
    }

    function folderName(cwd, fallback = '') {
      if (typeof cwd !== 'string' || cwd.trim() === '') return fallback
      const parts = cwd.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean)
      return parts.length > 0 ? parts[parts.length - 1] : cwd
    }

    function formatRelative(ms, t) {
      if (!ms || !Number.isFinite(ms)) return ''
      const diff = Math.max(0, Date.now() - ms)
      const mins = Math.floor(diff / 60_000)
      if (mins < 1) return t('time.justNow')
      if (mins < 60) return t('time.minutes').replace('{n}', String(mins))
      const hours = Math.floor(mins / 60)
      if (hours < 24) return t('time.hours').replace('{n}', String(hours))
      const days = Math.floor(hours / 24)
      return t('time.days').replace('{n}', String(days))
    }

    function formatMs(ms) {
      if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return ''
      if (ms < 1000) return `${Math.round(ms)}ms`
      const sec = ms / 1000
      if (sec < 60) return `${sec.toFixed(1)}s`
      const mins = Math.floor(sec / 60)
      const rem = Math.round(sec % 60)
      return `${mins}m${rem}s`
    }

    function formatTokens(n) {
      if (!Number.isFinite(n) || n < 0) return '0'
      if (n >= 1_000_000) {
        const m = n / 1_000_000
        return Math.abs(n - 1_048_576) < 4096 ? '1M' : `${m >= 10 ? m.toFixed(1) : m.toFixed(2)}M`
      }
      if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 100_000 ? 0 : 1)}k`
      return String(Math.round(n))
    }

    function buildContextTooltip(t, tel) {
      if (!tel) return ''
      const lines = []
      if (tel.contextWindow > 0) {
        lines.push(`${t('tel.context')}: ${formatTokens(tel.contextTokens)} / ${formatTokens(tel.contextWindow)} (${tel.contextPercent ?? 0}%)`)
      }
      if (tel.outputTokens > 0) {
        lines.push(`${t('tel.totalOut')}: ${formatTokens(tel.outputTokens)}`)
      }
      const b = tel.contextBreakdown
      if (b) {
        if (b.systemAndRules > 0) lines.push(`${t('tel.system')}: ${formatTokens(b.systemAndRules)}`)
        if (b.toolsAndMcp > 0) lines.push(`${t('tel.tools')}: ${formatTokens(b.toolsAndMcp)}`)
        if (b.conversation > 0) lines.push(`${t('tel.conversation')}: ${formatTokens(b.conversation)}`)
        if (b.toolOutputs > 0) lines.push(`${t('tel.toolOutputs')}: ${formatTokens(b.toolOutputs)}`)
        if (b.free > 0) lines.push(`${t('tel.free')}: ${formatTokens(b.free)}`)
      }
      return lines.join('\n')
    }

    function readPreviewWidth() {
      try {
        const val = Number(window.localStorage.getItem(PREVIEW_WIDTH_KEY))
        if (Number.isFinite(val) && val >= 26 && val <= 72) return val
      } catch {}
      return 44
    }

    function savePreviewWidth(pct) {
      try {
        window.localStorage.setItem(PREVIEW_WIDTH_KEY, String(Math.round(pct)))
      } catch {}
    }

    // === 5. Markdown Renderer ===
    function renderInlineMd(text, onFileLink) {
      const nodes = []
      const re = /`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*|\[([^\]]+)\]\(([^)]+)\)/g
      let last = 0
      let m
      let idx = 0
      while ((m = re.exec(text)) !== null) {
        if (m.index > last) nodes.push(text.slice(last, m.index))
        if (m[1] !== undefined) {
          nodes.push(h('code', { key: `c${idx++}` }, m[1]))
        } else if (m[2] !== undefined) {
          nodes.push(h('strong', { key: `b${idx++}` }, m[2]))
        } else if (m[3] !== undefined) {
          nodes.push(h('em', { key: `i${idx++}` }, m[3]))
        } else if (m[4] !== undefined) {
          const href = m[5]
          const isExternal = /^https?:\/\//i.test(href)
          nodes.push(
            h(
              'a',
              {
                key: `a${idx++}`,
                href: isExternal ? href : '#',
                target: isExternal ? '_blank' : undefined,
                rel: isExternal ? 'noreferrer' : undefined,
                onClick: isExternal
                  ? undefined
                  : (ev) => {
                      ev.preventDefault()
                      if (onFileLink) onFileLink(href)
                    },
              },
              m[4],
            ),
          )
        }
        last = re.lastIndex
      }
      if (last < text.length) nodes.push(text.slice(last))
      return nodes
    }

    function renderMarkdown(md, onFileLink) {
      const lines = String(md || '').replace(/\r\n/g, '\n').split('\n')
      const out = []
      let i = 0
      let k = 0
      while (i < lines.length) {
        const line = lines[i]
        if (line.trim() === '') {
          i++
          continue
        }
        const fence = line.match(/^(`{3,}|~{3,})/)
        if (fence) {
          const marker = fence[1]
          const buf = []
          i++
          while (i < lines.length && !lines[i].startsWith(marker)) {
            buf.push(lines[i])
            i++
          }
          i++
          out.push(h('pre', { key: `pre${k++}` }, h('code', null, buf.join('\n'))))
          continue
        }
        const heading = line.match(/^(#{1,4})\s+(.+)$/)
        if (heading) {
          out.push(h(`h${heading[1].length}`, { key: `h${k++}` }, renderInlineMd(heading[2], onFileLink)))
          i++
          continue
        }
        if (/^(\*{3,}|-{3,}|_{3,})\s*$/.test(line)) {
          out.push(h('hr', { key: `hr${k++}` }))
          i++
          continue
        }
        if (line.startsWith('>')) {
          const buf = []
          while (i < lines.length && lines[i].startsWith('>')) {
            buf.push(lines[i].replace(/^>\s?/, ''))
            i++
          }
          out.push(h('blockquote', { key: `q${k++}` }, renderInlineMd(buf.join('\n'), onFileLink)))
          continue
        }
        if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
          const splitRow = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim())
          const headers = splitRow(line)
          i += 2
          const rows = []
          while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
            rows.push(splitRow(lines[i]))
            i++
          }
          out.push(
            h(
              'table',
              { key: `tb${k++}` },
              h('thead', null, h('tr', null, headers.map((c, ci) => h('th', { key: ci }, renderInlineMd(c, onFileLink))))),
              h('tbody', null, rows.map((r, ri) => h('tr', { key: ri }, r.map((c, ci) => h('td', { key: ci }, renderInlineMd(c, onFileLink)))))),
            ),
          )
          continue
        }
        if (/^\s*[-*+]\s+/.test(line)) {
          const items = []
          while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
            items.push(lines[i].replace(/^\s*[-*+]\s+/, ''))
            i++
          }
          out.push(h('ul', { key: `ul${k++}` }, items.map((it, idx) => h('li', { key: idx }, renderInlineMd(it, onFileLink)))))
          continue
        }
        if (/^\s*\d+\.\s+/.test(line)) {
          const items = []
          while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
            items.push(lines[i].replace(/^\s*\d+\.\s+/, ''))
            i++
          }
          out.push(h('ol', { key: `ol${k++}` }, items.map((it, idx) => h('li', { key: idx }, renderInlineMd(it, onFileLink)))))
          continue
        }
        const pBuf = [line]
        i++
        while (
          i < lines.length &&
          lines[i].trim() !== '' &&
          !/^(#{1,4}\s|`{3,}|~{3,}|>|\s*[-*+]\s+|\s*\d+\.\s+)/.test(lines[i])
        ) {
          pBuf.push(lines[i])
          i++
        }
        out.push(h('p', { key: `p${k++}` }, renderInlineMd(pBuf.join(' '), onFileLink)))
      }
      return out
    }

    function PersonaPanelIcon({ size = 16 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('circle', { cx: 8, cy: 8, r: 5.8, stroke: 'currentColor', strokeWidth: 1.3 }),
        h('path', {
          d: 'M8 4.8L9 7L11.2 8L9 9L8 11.2L7 9L4.8 8L7 7L8 4.8Z',
          fill: 'currentColor',
        }),
      )
    }

    function HomePanelIcon({ size = 16 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('rect', { x: 2.2, y: 2.6, width: 5, height: 4.6, rx: 1.5, fill: 'currentColor' }),
        h('rect', { x: 8.9, y: 2.6, width: 4.9, height: 2, rx: 1, fill: 'currentColor', opacity: 0.62 }),
        h('rect', { x: 8.9, y: 6.2, width: 4.9, height: 1.4, rx: 0.7, fill: 'currentColor', opacity: 0.62 }),
        h('rect', { x: 2.2, y: 9, width: 11.6, height: 4.2, rx: 1.6, fill: 'currentColor', opacity: 0.85 }),
      )
    }

    function installBrandHomeEntry(ctx, getPanelId) {
      if (typeof document === 'undefined') return () => {}
      const onClick = (event) => {
        if (event.defaultPrevented || event.button !== 0) return
        if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
        const target = event.target
        if (!(target instanceof Element)) return
        const button = target.closest('button')
        if (!button) return
        if (!button.querySelector('[class*="brandIdentity"]')) return
        event.preventDefault()
        event.stopPropagation()
        try {
          ctx.layout.selectPanel(getPanelId())
        } catch {}
      }
      document.addEventListener('click', onClick, true)
      return () => {
        document.removeEventListener('click', onClick, true)
      }
    }

    function getGreetingKey() {
      const hour = new Date().getHours()
      if (hour < 12) return 'home.greetingMorning'
      if (hour < 18) return 'home.greetingAfternoon'
      return 'home.greetingEvening'
    }

    function formatCurrencyAmount(currency, amount) {
      const num = Number(amount)
      if (!Number.isFinite(num)) return '-'
      const symbol = currency === 'CNY' ? '¥' : (currency === 'USD' ? '$' : `${currency || ''} `)
      return `${symbol}${num.toFixed(2)}`
    }

    function formatQuotaReset(value) {
      const ms = parseQuotaTimestampMs(value)
      if (ms === null) return ''
      const d = new Date(ms)
      return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${formatClockTime(ms)}`
    }

    function parseQuotaTimestampMs(value) {
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
        const ms = value > 1e12 ? value : value * 1000
        return Number.isNaN(new Date(ms).getTime()) ? null : ms
      }
      if (typeof value === 'string' && value.trim() !== '') {
        const ms = Date.parse(value.trim())
        return Number.isNaN(ms) ? null : ms
      }
      return null
    }

    function formatClockTime(ms) {
      const d = new Date(ms)
      if (Number.isNaN(d.getTime())) return ''
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    }

    function getQuotaTone(remainingPercent) {
      const pct = Number(remainingPercent)
      if (!Number.isFinite(pct) || pct <= 0) return 'exhausted'
      if (pct <= 20) return 'low'
      return 'normal'
    }

    function normalizeAgyGroupLabel(group) {
      const raw = typeof group === 'string' ? group.trim() : ''
      if (!raw) return 'Models'
      if (/claude\s+and\s+gpt/i.test(raw)) return 'Claude & GPT'
      return raw
    }

    function groupAntigravityWindows(windows) {
      const groups = []
      const map = new Map()
      for (const win of Array.isArray(windows) ? windows : []) {
        if (!win || typeof win !== 'object') continue
        const label = normalizeAgyGroupLabel(win.group)
        let bucket = map.get(label)
        if (!bucket) {
          bucket = { group: label, windows: [] }
          map.set(label, bucket)
          groups.push(bucket)
        }
        bucket.windows.push(win)
      }
      for (const bucket of groups) {
        bucket.windows.sort((a, b) => {
          const rank = (id) => (id === 'five-hour' ? 0 : (id === 'weekly' ? 1 : 2))
          return rank(a.id) - rank(b.id)
        })
      }
      return groups
    }

    function formatCodexWindowLabel(win, t) {
      const mins = Number(win?.windowDurationMins)
      if (Number.isFinite(mins) && mins > 0) {
        const rounded = Math.round(mins)
        if (rounded === 300) return t('home.windowFiveHour')
        if (rounded === 10080) return t('home.windowWeekly')
        if (rounded === 1440) return t('home.windowDaily')
        if (rounded % 1440 === 0) return t('home.windowDays').replace('{n}', String(rounded / 1440))
        if (rounded % 60 === 0) return t('home.windowHours').replace('{n}', String(rounded / 60))
        return t('home.windowMinutes').replace('{n}', String(rounded))
      }
      return win?.id === 'secondary' ? t('home.windowWeekly') : t('home.windowPrimary')
    }

    function formatQuotaResetDetail(value, t, options = {}) {
      const targetMs = parseQuotaTimestampMs(value)
      if (targetMs === null) return ''
      const nowMs = typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now()
      const exhausted = options.exhausted === true
      const diffMs = targetMs - nowMs
      if (diffMs <= 0) return t('home.quotaResetSoon')
      const d = new Date(targetMs)
      const clock = formatClockTime(targetMs)
      if (diffMs < 24 * 3600_000) {
        const totalMins = Math.max(1, Math.ceil(diffMs / 60_000))
        const hours = Math.floor(totalMins / 60)
        const mins = totalMins % 60
        const countdown = hours > 0
          ? (mins > 0 ? `${hours}h${mins}m` : `${hours}h`)
          : `${mins}m`
        return t(exhausted ? 'home.quotaRecoverIn' : 'home.quotaResetIn')
          .replace('{countdown}', countdown)
          .replace('{clock}', clock)
      }
      if (diffMs < 7 * 24 * 3600_000) {
        const weekday = t(`home.weekday${d.getDay()}`)
        if (exhausted) {
          const totalHours = Math.max(1, Math.round(diffMs / 3600_000))
          const days = Math.floor(totalHours / 24)
          const remHours = totalHours % 24
          const countdown = remHours > 0 ? `${days}d${remHours}h` : `${days}d`
          return t('home.quotaRecoverWeekday')
            .replace('{countdown}', countdown)
            .replace('{weekday}', weekday)
            .replace('{clock}', clock)
        }
        return t('home.quotaResetWeekday')
          .replace('{weekday}', weekday)
          .replace('{clock}', clock)
      }
      const mmdd = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      return t('home.quotaResetDate')
        .replace('{date}', mmdd)
        .replace('{clock}', clock)
    }

    function formatQuotaUnavailableReason(reason, t) {
      if (reason === 'not-configured' || reason === 'http-401' || reason === 'http-403') {
        return t('home.quotaNotConfigured')
      }
      if (reason === 'not-installed') {
        return t('home.quotaNotInstalled')
      }
      if (reason === 'timeout') {
        return t('home.quotaTimeout')
      }
      return t('home.quotaUnavailable')
    }

    // === 6. Plugin Registration & Components ===
    return {
      name: 'dsh-persona-panel',
      inject: ['slots', 'locale', 'layout'],
      apply(ctx) {
        ctx.effect(() => ensureStyles(), 'dsh-persona-panel: styles')
        ctx.effect(() => ctx.locale.register(NS, dictionaries), 'dsh-persona-panel: locale')
        const getT = () => ctx.locale.bind(NS)

        // Live DSH sessions, archive set & navigation wired via official optional injects
        let dshSessions = []
        let dshArchivedIds = new Set()
        let latestRawDshById = {}
        const dshListeners = new Set()
        const notifyDsh = () => {
          for (const fn of dshListeners) fn(dshSessions)
        }
        const rebuildDshSessions = () => {
          const next = []
          for (const [id, raw] of Object.entries(latestRawDshById)) {
            if (!raw || typeof raw !== 'object') continue
            if (raw.blank === true) continue
            if (raw.parentId || raw.parentSessionId) continue
            const title =
              typeof raw.displayTitle === 'string' && raw.displayTitle.trim()
                ? raw.displayTitle.trim()
                : typeof raw.title === 'string' && raw.title.trim()
                  ? raw.title.trim()
                  : id.slice(0, 18)
            const updatedAt =
              typeof raw.updatedAt === 'number'
                ? raw.updatedAt
                : typeof raw.lastMessageTime === 'number'
                  ? raw.lastMessageTime
                  : typeof raw.createdAt === 'number'
                    ? raw.createdAt
                    : 0
            const cwd = typeof raw.cwd === 'string' ? raw.cwd : ''
            next.push({
              key: `dsh:${id}`,
              id,
              source: 'dsh',
              title,
              cwd,
              workspace: folderName(cwd, getT()('ws.ungrouped')),
              status: raw.running === true ? 'working' : 'done',
              updatedAt,
              archived: raw.archived === true || dshArchivedIds.has(id),
              canArchive: true,
            })
          }
          next.sort((a, b) => b.updatedAt - a.updatedAt)
          dshSessions = next
          notifyDsh()
        }
        const nav = {
          openDshSession: () => {},
          startDshSession: () => {},
          archiveDshSession: async () => ({ ok: false, error: getT()('ws.archiveUnsupported') }),
          unarchiveDshSession: async () => ({ ok: false, error: getT()('ws.unarchiveUnsupported') }),
        }

        ctx.inject(['uiWorkspace'], (scoped) => {
          const ws = scoped.get('uiWorkspace')
          if (!ws) return
          nav.openDshSession = (id) => {
            userNavigated = true
            try {
              ws.openSession(id)
            } catch {}
          }
          nav.startDshSession = (promptText = '') => {
            userNavigated = true
            const cleanPrompt = typeof promptText === 'string' ? promptText.trim() : ''
            try {
              if (cleanPrompt) {
                ws.startSession(undefined, { prompt: cleanPrompt, whenDraftExists: 'append' })
                return
              }
            } catch {}
            try {
              ws.startSession()
              if (cleanPrompt) {
                window.setTimeout(() => {
                  insertTextIntoDshComposer(cleanPrompt)
                }, 120)
              }
            } catch {}
          }
          nav.archiveDshSession = async (id, stopActivity = false) => {
            if (typeof ws.archiveSession !== 'function') return { ok: false, error: getT()('ws.archiveUnsupported') }
            try {
              await ws.archiveSession(id, stopActivity ? { stopActivity: true } : {})
              dshArchivedIds.add(id)
              rebuildDshSessions()
              return { ok: true }
            } catch (err) {
              return { ok: false, error: err?.message || getT()('ws.archiveFailed') }
            }
          }
          nav.unarchiveDshSession = async (id) => {
            if (typeof ws.unarchiveSession !== 'function') return { ok: false, error: getT()('ws.unarchiveUnsupported') }
            try {
              await ws.unarchiveSession(id)
              dshArchivedIds.delete(id)
              rebuildDshSessions()
              return { ok: true }
            } catch (err) {
              return { ok: false, error: err?.message || getT()('ws.unarchiveFailed') }
            }
          }
          scoped.effect(() => () => {
            nav.openDshSession = () => {}
            nav.startDshSession = () => {}
            nav.archiveDshSession = async () => ({ ok: false, error: getT()('ws.archiveUnsupported') })
            nav.unarchiveDshSession = async () => ({ ok: false, error: getT()('ws.unarchiveUnsupported') })
          })
        })

        ctx.inject(['workspaces'], (scoped) => {
          const workspaces = scoped.get('workspaces')
          const list = workspaces?.list
          if (!list || typeof list.getSnapshot !== 'function') return
          const syncArchived = () => {
            const snap = list.getSnapshot()
            const ids = Array.isArray(snap?.archivedSessionIds) ? snap.archivedSessionIds : []
            dshArchivedIds = new Set(ids)
            rebuildDshSessions()
          }
          syncArchived()
          if (typeof list.subscribe === 'function') {
            scoped.effect(() => list.subscribe(syncArchived), 'dsh-persona-panel: dsh archived ids')
          }
        })

        ctx.inject(['sessions'], (scoped) => {
          const list = scoped.get('sessions')?.list
          if (!list || typeof list.getSnapshot !== 'function') return
          const sync = () => {
            const snap = list.getSnapshot()
            latestRawDshById = snap?.byId && typeof snap.byId === 'object' ? snap.byId : {}
            rebuildDshSessions()
          }
          sync()
          if (typeof list.subscribe === 'function') {
            scoped.effect(() => list.subscribe(sync), 'dsh-persona-panel: dsh sessions')
          }
        })

        // Shared reactive route, cwd & active item state
        let activeRoute = readSavedRoute()
        let activeKey = ''
        let activeCwd = ''
        let userNavigated = false
        const routeListeners = new Set()
        const observedRouteListeners = new Set()
        const setSharedRoute = (nextPath, nextKey = '', nextCwd = '', opts = {}) => {
          if (opts?.userInitiated !== false) userNavigated = true
          activeRoute = nextPath
          activeKey = nextKey
          activeCwd = typeof nextCwd === 'string' ? nextCwd.trim() : ''
          saveRoute(nextPath)
          for (const listener of routeListeners) listener(nextPath, nextKey)
        }
        const notifyObservedRoute = (nextPath) => {
          if (typeof nextPath !== 'string' || !nextPath.startsWith('/') || nextPath.startsWith('//')) return
          activeRoute = nextPath
          saveRoute(nextPath)
          for (const listener of observedRouteListeners) listener(nextPath)
        }
        const openExternalSession = (routePath, key = '', cwd = '', opts = {}) => {
          setSharedRoute(routePath, key, cwd, opts)
          try {
            ctx.layout.selectPanel(PANEL_ID)
          } catch {}
        }

        // Shared Attention Dispatch Store (/api/dsh-persona-panel/attention)
        let attentionSnapshot = null
        const attentionListeners = new Set()
        let attentionReqSeq = 0
        let attentionAbort = null
        const notifyAttention = () => {
          for (const fn of attentionListeners) fn(attentionSnapshot)
        }
        const refreshAttention = async (opts = {}) => {
          const seq = ++attentionReqSeq
          if (attentionAbort) {
            try {
              attentionAbort.abort()
            } catch {}
          }
          const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
          attentionAbort = controller
          try {
            const url = opts?.fresh ? `${ATTENTION_PATH}?fresh=1` : ATTENTION_PATH
            const res = await fetch(url, {
              credentials: 'same-origin',
              cache: 'no-store',
              signal: controller?.signal,
            })
            if (!res.ok) return attentionSnapshot
            const data = await res.json()
            if (seq !== attentionReqSeq || !data || typeof data !== 'object') return attentionSnapshot
            attentionSnapshot = data
            notifyAttention()
            return data
          } catch {
            return attentionSnapshot
          }
        }

        function useAttention(disabled = false) {
          const [snap, setSnap] = React.useState(() => attentionSnapshot)
          React.useEffect(() => {
            if (disabled) return () => {}
            const onUpdate = (next) => setSnap(next)
            attentionListeners.add(onUpdate)
            if (attentionSnapshot) setSnap(attentionSnapshot)
            let timer = null
            const startPolling = () => {
              if (timer !== null) return
              timer = window.setInterval(() => {
                if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
                void refreshAttention()
              }, 10_000)
            }
            const stopPolling = () => {
              if (timer !== null) {
                window.clearInterval(timer)
                timer = null
              }
            }
            const onVisibility = () => {
              if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
                stopPolling()
              } else {
                void refreshAttention()
                startPolling()
              }
            }
            const onOnline = () => {
              void refreshAttention({ fresh: true })
              startPolling()
            }
            if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
              void refreshAttention()
              startPolling()
            }
            window.addEventListener('online', onOnline)
            if (typeof document !== 'undefined') {
              document.addEventListener('visibilitychange', onVisibility)
            }
            return () => {
              attentionListeners.delete(onUpdate)
              stopPolling()
              window.removeEventListener('online', onOnline)
              if (typeof document !== 'undefined') {
                document.removeEventListener('visibilitychange', onVisibility)
              }
            }
          }, [disabled])
          return snap
        }

        const settingsListeners = new Set()
        let latestSettingsState = {
          settings: { ...DEFAULT_CLIENT_SETTINGS },
          persisted: {},
          sources: {},
          lockedByEnv: [],
          engines: {
            activeEngines: Object.values(BUILTIN_ENGINE_META),
            customEngines: [],
            erasedBuiltins: [],
            erasedIds: [],
          },
          loaded: false,
        }
        let settingsInFlight = null

        const syncAutoLandingStorage = (val) => {
          try {
            window.localStorage.setItem(AUTO_LANDING_KEY, val ? '1' : '0')
          } catch {}
        }

        const notifySettings = (nextState) => {
          latestSettingsState = nextState
          if (typeof nextState?.settings?.autoLanding === 'boolean') {
            syncAutoLandingStorage(nextState.settings.autoLanding)
          }
          for (const fn of settingsListeners) {
            try { fn(nextState) } catch {}
          }
        }

        const refreshPluginSettings = async () => {
          if (settingsInFlight) return settingsInFlight
          settingsInFlight = (async () => {
            try {
              const res = await fetch(SETTINGS_PATH, {
                credentials: 'same-origin',
                cache: 'no-store',
              })
              if (!res.ok) return latestSettingsState
              const data = await res.json()
              if (data && data.ok === true && data.settings) {
                const nextState = {
                  settings: { ...DEFAULT_CLIENT_SETTINGS, ...data.settings },
                  persisted: data.persisted || {},
                  sources: data.sources || {},
                  lockedByEnv: Array.isArray(data.lockedByEnv) ? data.lockedByEnv : [],
                  engines: data.engines || latestSettingsState.engines,
                  loaded: true,
                }
                notifySettings(nextState)
                return nextState
              }
            } catch {}
            return latestSettingsState
          })()
          try {
            return await settingsInFlight
          } finally {
            settingsInFlight = null
          }
        }

        const mutatePluginSettings = async (payload) => {
          try {
            const res = await fetch(SETTINGS_PATH, {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(payload || {}),
            })
            const data = await res.json().catch(() => ({}))
            if (!res.ok || !data?.ok) {
              return { ok: false, error: data?.error || `HTTP ${res.status}` }
            }
            if (data.settings) {
              notifySettings({
                settings: { ...DEFAULT_CLIENT_SETTINGS, ...data.settings },
                persisted: data.persisted || {},
                sources: data.sources || {},
                lockedByEnv: Array.isArray(data.lockedByEnv) ? data.lockedByEnv : [],
                engines: data.engines || latestSettingsState.engines,
                loaded: true,
              })
            }
            return { ok: true, data }
          } catch (err) {
            return { ok: false, error: err?.message || 'network-error' }
          }
        }

        const usePluginSettings = (disabled = false) => {
          const [state, setState] = React.useState(latestSettingsState)
          React.useEffect(() => {
            if (disabled) return () => {}
            const onUpdate = (next) => setState(next)
            settingsListeners.add(onUpdate)
            if (!latestSettingsState.loaded) {
              void refreshPluginSettings()
            } else {
              setState(latestSettingsState)
            }
            return () => {
              settingsListeners.delete(onUpdate)
            }
          }, [disabled])
          return state
        }

        const resolveRouteLabel = (item, t) => {
          const builtin = ROUTES.find((r) => r.id === item.id)
          if (builtin && builtin.labelKey && item.builtin) {
            return t(builtin.labelKey)
          }
          const isEn = t('settings.open') === 'Settings'
          return isEn ? (item.labelEn || item.labelZh || item.id) : (item.labelZh || item.labelEn || item.id)
        }

        function PluginSettingsModal({ open, onClose, settingsState, onMutate, t, isPreview = false }) {
          const current = settingsState?.settings || DEFAULT_CLIENT_SETTINGS
          const lockedSet = new Set(Array.isArray(settingsState?.lockedByEnv) ? settingsState.lockedByEnv : [])
          const enginesState = settingsState?.engines || { activeEngines: Object.values(BUILTIN_ENGINE_META), erasedBuiltins: [] }
          const [draft, setDraft] = React.useState(() => ({
            personaUrl: current.personaUrl || '',
            allowRemote: Boolean(current.allowRemote),
            allowedRootsText: Array.isArray(current.allowedRoots) ? current.allowedRoots.join('\n') : '',
            extraBlockedText: Array.isArray(current.extraBlockedPatterns) ? current.extraBlockedPatterns.join('\n') : '',
            autoLanding: current.autoLanding !== false,
            autoHidePersonaSectionsWhenOffline: current.autoHidePersonaSectionsWhenOffline !== false,
            quotasRefreshSec: Math.round((current.quotasRefreshIntervalMs || QUOTAS_REFRESH_INTERVAL_MS) / 1000),
            glassPreset: current.glassPreset || 'smoky',
            homeSections: Array.isArray(current.homeSections) && current.homeSections.length > 0
              ? current.homeSections.map((s) => ({ ...s }))
              : DEFAULT_HOME_SECTIONS.map((s) => ({ ...s })),
            routes: Array.isArray(current.routes) && current.routes.length > 0
              ? current.routes.map((r) => ({ ...r }))
              : DEFAULT_CLIENT_SETTINGS.routes.map((r) => ({ ...r })),
          }))
          const [newRoute, setNewRoute] = React.useState({ id: '', path: '', labelZh: '', labelEn: '' })
          const [newEngine, setNewEngine] = React.useState({ id: '', label: '', color: '#34d399', matchPatterns: '' })
          const [saving, setSaving] = React.useState(false)
          const [statusMsg, setStatusMsg] = React.useState('')

          React.useEffect(() => {
            if (!open) return
            setDraft({
              personaUrl: current.personaUrl || '',
              allowRemote: Boolean(current.allowRemote),
              allowedRootsText: Array.isArray(current.allowedRoots) ? current.allowedRoots.join('\n') : '',
              extraBlockedText: Array.isArray(current.extraBlockedPatterns) ? current.extraBlockedPatterns.join('\n') : '',
              autoLanding: current.autoLanding !== false,
              autoHidePersonaSectionsWhenOffline: current.autoHidePersonaSectionsWhenOffline !== false,
              quotasRefreshSec: Math.round((current.quotasRefreshIntervalMs || QUOTAS_REFRESH_INTERVAL_MS) / 1000),
              glassPreset: current.glassPreset || 'smoky',
              homeSections: Array.isArray(current.homeSections) && current.homeSections.length > 0
                ? current.homeSections.map((s) => ({ ...s }))
                : DEFAULT_HOME_SECTIONS.map((s) => ({ ...s })),
              routes: Array.isArray(current.routes) && current.routes.length > 0
                ? current.routes.map((r) => ({ ...r }))
                : DEFAULT_CLIENT_SETTINGS.routes.map((r) => ({ ...r })),
            })
            setStatusMsg('')
          }, [open, settingsState])

          if (!open) return null

          const moveSection = (index, delta) => {
            const target = index + delta
            if (target < 0 || target >= draft.homeSections.length) return
            const next = [...draft.homeSections]
            const tmp = next[index]
            next[index] = next[target]
            next[target] = tmp
            setDraft((prev) => ({ ...prev, homeSections: next }))
          }

          const toggleSection = (id) => {
            setDraft((prev) => ({
              ...prev,
              homeSections: prev.homeSections.map((s) => (s.id === id ? { ...s, enabled: !s.enabled } : s)),
            }))
          }

          const toggleRoute = (id) => {
            setDraft((prev) => ({
              ...prev,
              routes: prev.routes.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r)),
            }))
          }

          const removeRoute = (id) => {
            setDraft((prev) => ({
              ...prev,
              routes: prev.routes.filter((r) => r.id !== id),
            }))
          }

          const addRouteToDraft = () => {
            const id = newRoute.id.trim().toLowerCase()
            const p = newRoute.path.trim()
            if (!id || !p.startsWith('/') || p.startsWith('//')) {
              setStatusMsg(t('settings.saveFailed'))
              return
            }
            if (draft.routes.some((r) => r.id === id)) return
            setDraft((prev) => ({
              ...prev,
              routes: [
                ...prev.routes,
                {
                  id,
                  path: p,
                  labelZh: newRoute.labelZh.trim() || newRoute.labelEn.trim() || id,
                  labelEn: newRoute.labelEn.trim() || newRoute.labelZh.trim() || id,
                  enabled: true,
                  builtin: false,
                },
              ],
            }))
            setNewRoute({ id: '', path: '', labelZh: '', labelEn: '' })
          }

          const handleSave = async () => {
            if (isPreview || saving) return
            setSaving(true)
            setStatusMsg('')
            const allowedRoots = draft.allowedRootsText.split('\n').map((s) => s.trim()).filter(Boolean)
            const extraBlockedPatterns = draft.extraBlockedText.split('\n').map((s) => s.trim()).filter(Boolean)
            const intervalMs = Math.max(15_000, Math.min(3_600_000, Math.round(Number(draft.quotasRefreshSec) || 120) * 1000))
            const res = await onMutate({
              personaUrl: draft.personaUrl.trim(),
              allowRemote: Boolean(draft.allowRemote),
              allowedRoots,
              extraBlockedPatterns,
              autoLanding: Boolean(draft.autoLanding),
              autoHidePersonaSectionsWhenOffline: Boolean(draft.autoHidePersonaSectionsWhenOffline),
              quotasRefreshIntervalMs: intervalMs,
              glassPreset: draft.glassPreset,
              homeSections: draft.homeSections,
              routes: draft.routes,
            })
            setSaving(false)
            setStatusMsg(res?.ok ? t('settings.saved') : (res?.error || t('settings.saveFailed')))
          }

          const handleReset = async () => {
            if (isPreview || saving) return
            setSaving(true)
            const res = await onMutate({ action: 'reset' })
            setSaving(false)
            setStatusMsg(res?.ok ? t('settings.resetDone') : (res?.error || t('settings.saveFailed')))
          }

          const handleAddEngine = async () => {
            if (isPreview || saving) return
            const id = newEngine.id.trim().toLowerCase()
            if (!id) return
            setSaving(true)
            const res = await onMutate({
              action: 'addEngine',
              engine: {
                id,
                label: newEngine.label.trim() || id,
                color: newEngine.color.trim() || '#34d399',
                matchPatterns: newEngine.matchPatterns.split(',').map((s) => s.trim()).filter(Boolean),
              },
            })
            setSaving(false)
            if (res?.ok) {
              setNewEngine({ id: '', label: '', color: '#34d399', matchPatterns: '' })
              setStatusMsg(t('settings.saved'))
            } else {
              setStatusMsg(res?.error || t('settings.saveFailed'))
            }
          }

          const handleEraseEngine = async (id) => {
            if (isPreview || saving) return
            setSaving(true)
            const res = await onMutate({ action: 'eraseEngine', id })
            setSaving(false)
            setStatusMsg(res?.ok ? t('settings.saved') : (res?.error || t('settings.saveFailed')))
          }

          const handleRestoreEngine = async (id) => {
            if (isPreview || saving) return
            setSaving(true)
            const res = await onMutate({ action: 'restoreEngine', id })
            setSaving(false)
            setStatusMsg(res?.ok ? t('settings.saved') : (res?.error || t('settings.saveFailed')))
          }

          const envBadge = (key) => lockedSet.has(key)
            ? h('span', { className: 'dsh-settings-env-badge' }, t('settings.lockedByEnv'))
            : null

          return h(
            'div',
            { className: 'dsh-settings-backdrop', 'data-panel': 'plugin-settings', role: 'dialog', 'aria-label': t('settings.title') },
            h(
              'div',
              { className: 'dsh-settings-drawer' },
              h(
                'div',
                { className: 'dsh-settings-head' },
                h('span', { className: 'dsh-settings-title' }, `⚙ ${t('settings.title')}`),
                h(
                  'button',
                  { type: 'button', className: 'dsh-settings-mini-btn', onClick: onClose },
                  t('settings.close'),
                ),
              ),
              h(
                'div',
                { className: 'dsh-settings-body' },
                // 1. Basic & Glass
                h(
                  'section',
                  { className: 'dsh-settings-section', 'data-settings-section': 'basic' },
                  h('div', { className: 'dsh-settings-section-title' }, t('settings.secBasic')),
                  h(
                    'label',
                    { className: 'dsh-settings-row' },
                    h('span', null, t('settings.autoLanding'), ' ', envBadge('autoLanding')),
                    h('input', {
                      type: 'checkbox',
                      checked: draft.autoLanding,
                      disabled: lockedSet.has('autoLanding'),
                      onChange: (e) => setDraft((p) => ({ ...p, autoLanding: e.target.checked })),
                    }),
                  ),
                  h(
                    'label',
                    { className: 'dsh-settings-row' },
                    h('span', null, t('settings.autoHideOffline'), ' ', envBadge('autoHidePersonaSectionsWhenOffline')),
                    h('input', {
                      type: 'checkbox',
                      checked: draft.autoHidePersonaSectionsWhenOffline,
                      disabled: lockedSet.has('autoHidePersonaSectionsWhenOffline'),
                      onChange: (e) => setDraft((p) => ({ ...p, autoHidePersonaSectionsWhenOffline: e.target.checked })),
                    }),
                  ),
                  h(
                    'div',
                    { className: 'dsh-settings-row' },
                    h('span', null, t('settings.glassPreset'), ' ', envBadge('glassPreset')),
                    h(
                      'div',
                      { className: 'dsh-settings-segmented', role: 'group' },
                      [
                        { id: 'smoky', key: 'settings.glassSmoky' },
                        { id: 'clear', key: 'settings.glassClear' },
                        { id: 'solid', key: 'settings.glassSolid' },
                      ].map((opt) =>
                        h(
                          'button',
                          {
                            key: opt.id,
                            type: 'button',
                            className: 'dsh-settings-seg-btn',
                            'data-glass-option': opt.id,
                            'aria-pressed': draft.glassPreset === opt.id,
                            disabled: lockedSet.has('glassPreset'),
                            onClick: () => setDraft((p) => ({ ...p, glassPreset: opt.id })),
                          },
                          t(opt.key),
                        ),
                      ),
                    ),
                  ),
                  h(
                    'label',
                    { className: 'dsh-settings-row' },
                    h('span', null, t('settings.quotasInterval'), ' ', envBadge('quotasRefreshIntervalMs')),
                    h('input', {
                      type: 'number',
                      min: 15,
                      max: 3600,
                      className: 'dsh-settings-input',
                      style: { width: '90px' },
                      value: draft.quotasRefreshSec,
                      disabled: lockedSet.has('quotasRefreshIntervalMs'),
                      onChange: (e) => setDraft((p) => ({ ...p, quotasRefreshSec: Number(e.target.value) })),
                    }),
                  ),
                ),
                // 2. Home Sections
                h(
                  'section',
                  { className: 'dsh-settings-section', 'data-settings-section': 'homeSections' },
                  h('div', { className: 'dsh-settings-section-title' }, t('settings.secHomeSections')),
                  draft.homeSections.map((sec, idx) =>
                    h(
                      'div',
                      { key: sec.id, className: 'dsh-settings-row', 'data-home-section-row': sec.id },
                      h(
                        'label',
                        { style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } },
                        h('input', {
                          type: 'checkbox',
                          'data-action': 'toggle-home-section',
                          checked: sec.enabled !== false,
                          onChange: () => toggleSection(sec.id),
                        }),
                        t(`settings.section.${sec.id}`),
                      ),
                      h(
                        'div',
                        { style: { display: 'inline-flex', gap: '4px' } },
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'dsh-settings-mini-btn',
                            'data-action': 'move-section-up',
                            disabled: idx === 0,
                            onClick: () => moveSection(idx, -1),
                          },
                          `↑ ${t('settings.moveUp')}`,
                        ),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'dsh-settings-mini-btn',
                            'data-action': 'move-section-down',
                            disabled: idx === draft.homeSections.length - 1,
                            onClick: () => moveSection(idx, 1),
                          },
                          `↓ ${t('settings.moveDown')}`,
                        ),
                      ),
                    ),
                  ),
                ),
                // 3. Top Navigation Routes
                h(
                  'section',
                  { className: 'dsh-settings-section', 'data-settings-section': 'routes' },
                  h('div', { className: 'dsh-settings-section-title' }, t('settings.secRoutes')),
                  draft.routes.map((rt) =>
                    h(
                      'div',
                      { key: rt.id, className: 'dsh-settings-row', 'data-route-row': rt.id },
                      h(
                        'label',
                        { style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } },
                        h('input', {
                          type: 'checkbox',
                          checked: rt.enabled !== false,
                          onChange: () => toggleRoute(rt.id),
                        }),
                        h('span', null, `${resolveRouteLabel(rt, t)} (${rt.path})`),
                      ),
                      !rt.builtin &&
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'dsh-settings-mini-btn',
                            'data-action': 'remove-custom-route',
                            onClick: () => removeRoute(rt.id),
                          },
                          t('settings.routeDelete'),
                        ),
                    ),
                  ),
                  h(
                    'div',
                    { className: 'dsh-settings-inline-grid' },
                    h('input', {
                      type: 'text',
                      className: 'dsh-settings-input',
                      placeholder: t('settings.routeId'),
                      value: newRoute.id,
                      onChange: (e) => setNewRoute((p) => ({ ...p, id: e.target.value })),
                    }),
                    h('input', {
                      type: 'text',
                      className: 'dsh-settings-input',
                      placeholder: t('settings.routePath'),
                      value: newRoute.path,
                      onChange: (e) => setNewRoute((p) => ({ ...p, path: e.target.value })),
                    }),
                    h('input', {
                      type: 'text',
                      className: 'dsh-settings-input',
                      placeholder: t('settings.routeLabelZh'),
                      value: newRoute.labelZh,
                      onChange: (e) => setNewRoute((p) => ({ ...p, labelZh: e.target.value })),
                    }),
                    h('input', {
                      type: 'text',
                      className: 'dsh-settings-input',
                      placeholder: t('settings.routeLabelEn'),
                      value: newRoute.labelEn,
                      onChange: (e) => setNewRoute((p) => ({ ...p, labelEn: e.target.value })),
                    }),
                  ),
                  h(
                    'button',
                    { type: 'button', className: 'dsh-settings-mini-btn', 'data-action': 'add-custom-route', onClick: addRouteToDraft },
                    `+ ${t('settings.routeAdd')}`,
                  ),
                ),
                // 4. Connection & Preview
                h(
                  'section',
                  { className: 'dsh-settings-section', 'data-settings-section': 'connection' },
                  h('div', { className: 'dsh-settings-section-title' }, t('settings.secConnection')),
                  h(
                    'label',
                    { className: 'dsh-settings-col' },
                    h('span', null, t('settings.personaUrl'), ' ', envBadge('personaUrl')),
                    h('input', {
                      type: 'text',
                      className: 'dsh-settings-input',
                      value: draft.personaUrl,
                      disabled: lockedSet.has('personaUrl'),
                      onChange: (e) => setDraft((p) => ({ ...p, personaUrl: e.target.value })),
                    }),
                  ),
                  h(
                    'label',
                    { className: 'dsh-settings-row' },
                    h('span', null, t('settings.allowRemote'), ' ', envBadge('allowRemote')),
                    h('input', {
                      type: 'checkbox',
                      checked: draft.allowRemote,
                      disabled: lockedSet.has('allowRemote'),
                      onChange: (e) => setDraft((p) => ({ ...p, allowRemote: e.target.checked })),
                    }),
                  ),
                  h(
                    'label',
                    { className: 'dsh-settings-col' },
                    h('span', null, t('settings.allowedRoots'), ' ', envBadge('allowedRoots')),
                    h('textarea', {
                      className: 'dsh-settings-textarea',
                      value: draft.allowedRootsText,
                      disabled: lockedSet.has('allowedRoots'),
                      onChange: (e) => setDraft((p) => ({ ...p, allowedRootsText: e.target.value })),
                    }),
                  ),
                  h(
                    'label',
                    { className: 'dsh-settings-col' },
                    h('span', null, t('settings.extraBlocked'), ' ', envBadge('extraBlockedPatterns')),
                    h('textarea', {
                      className: 'dsh-settings-textarea',
                      value: draft.extraBlockedText,
                      disabled: lockedSet.has('extraBlockedPatterns'),
                      onChange: (e) => setDraft((p) => ({ ...p, extraBlockedText: e.target.value })),
                    }),
                  ),
                ),
                // 5. Engines Registry
                h(
                  'section',
                  { className: 'dsh-settings-section', 'data-settings-section': 'engines' },
                  h('div', { className: 'dsh-settings-section-title' }, t('settings.secEngines')),
                  h(
                    'div',
                    { className: 'dsh-settings-chip-list' },
                    (enginesState.activeEngines || []).map((eng) =>
                      h(
                        'span',
                        { key: eng.id, className: 'dsh-settings-chip', 'data-engine-chip': eng.id },
                        h('span', { className: 'dsh-settings-dot', style: { background: eng.color || '#94a3b8' } }),
                        h('span', null, eng.label || eng.id),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'dsh-settings-mini-btn',
                            'data-action': 'erase-engine',
                            'data-engine-id': eng.id,
                            onClick: () => void handleEraseEngine(eng.id),
                          },
                          '×',
                        ),
                      ),
                    ),
                  ),
                  Array.isArray(enginesState.erasedBuiltins) &&
                    enginesState.erasedBuiltins.length > 0 &&
                    h(
                      'div',
                      { className: 'dsh-settings-col' },
                      h('span', { style: { fontSize: '11px', opacity: 0.75 } }, t('settings.engineErasedLabel')),
                      h(
                        'div',
                        { className: 'dsh-settings-chip-list' },
                        enginesState.erasedBuiltins.map((eng) =>
                          h(
                            'button',
                            {
                              key: eng.id,
                              type: 'button',
                              className: 'dsh-settings-mini-btn',
                              'data-action': 'restore-engine',
                              'data-engine-id': eng.id,
                              onClick: () => void handleRestoreEngine(eng.id),
                            },
                            `+ ${eng.label || eng.id}`,
                          ),
                        ),
                      ),
                    ),
                  h(
                    'div',
                    { className: 'dsh-settings-inline-grid' },
                    h('input', {
                      type: 'text',
                      className: 'dsh-settings-input',
                      placeholder: t('settings.engineId'),
                      value: newEngine.id,
                      onChange: (e) => setNewEngine((p) => ({ ...p, id: e.target.value })),
                    }),
                    h('input', {
                      type: 'text',
                      className: 'dsh-settings-input',
                      placeholder: t('settings.engineLabel'),
                      value: newEngine.label,
                      onChange: (e) => setNewEngine((p) => ({ ...p, label: e.target.value })),
                    }),
                    h('input', {
                      type: 'text',
                      className: 'dsh-settings-input',
                      placeholder: t('settings.engineColor'),
                      value: newEngine.color,
                      onChange: (e) => setNewEngine((p) => ({ ...p, color: e.target.value })),
                    }),
                    h('input', {
                      type: 'text',
                      className: 'dsh-settings-input',
                      placeholder: t('settings.enginePatterns'),
                      value: newEngine.matchPatterns,
                      onChange: (e) => setNewEngine((p) => ({ ...p, matchPatterns: e.target.value })),
                    }),
                  ),
                  h(
                    'button',
                    { type: 'button', className: 'dsh-settings-mini-btn', 'data-action': 'add-engine', onClick: () => void handleAddEngine() },
                    `+ ${t('settings.engineAdd')}`,
                  ),
                ),
                statusMsg && h('div', { className: 'dsh-home-feedback', role: 'status' }, statusMsg),
              ),
              h(
                'div',
                { className: 'dsh-settings-foot' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-settings-mini-btn',
                    'data-action': 'reset-settings',
                    disabled: saving,
                    onClick: () => void handleReset(),
                  },
                  t('settings.reset'),
                ),
                h(
                  'div',
                  { style: { display: 'inline-flex', gap: '6px' } },
                  h(
                    'button',
                    { type: 'button', className: 'dsh-settings-mini-btn', onClick: onClose },
                    t('settings.close'),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-home-launch-btn',
                      'data-primary': 'true',
                      'data-action': 'save-settings',
                      disabled: saving,
                      onClick: () => void handleSave(),
                    },
                    saving ? t('settings.saving') : t('settings.save'),
                  ),
                ),
              ),
            ),
          )
        }

        const extractDshSessionSummary = (sessionId) => {
          const raw = sessionId ? latestRawDshById?.[sessionId] : null
          if (!raw || typeof raw !== 'object') return { summary: '', messages: [] }
          const summary = typeof raw.summary === 'string'
            ? raw.summary
            : (typeof raw.lastMessage === 'string' ? raw.lastMessage : (typeof raw.preview === 'string' ? raw.preview : ''))
          const rawMsgs = Array.isArray(raw.messages) ? raw.messages : (Array.isArray(raw.recentMessages) ? raw.recentMessages : [])
          const messages = rawMsgs.slice(-6).map((m) => ({
            role: typeof m?.role === 'string' ? m.role : 'user',
            text: typeof m?.text === 'string' ? m.text : (typeof m?.content === 'string' ? m.content : ''),
          })).filter(m => m.text)
          return { summary, messages }
        }

        const promoteToPersonaTask = async (payload, t) => {
          try {
            const extra = payload?.sessionId ? extractDshSessionSummary(payload.sessionId) : { summary: '', messages: [] }
            const res = await fetch(PROMOTE_PATH, {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                title: payload?.title || '',
                cwd: payload?.cwd || '',
                sessionId: payload?.sessionId || '',
                summary: payload?.summary || extra.summary || '',
                messages: Array.isArray(payload?.messages) && payload.messages.length > 0 ? payload.messages : extra.messages,
                mode: payload?.mode || 'todo',
              }),
            })
            const data = await res.json().catch(() => ({}))
            if (!res.ok || !data?.ok) {
              return { ok: false, message: data?.error || t('att.promoteFailed') }
            }
            if (data.draftPrompt && navigator?.clipboard?.writeText) {
              try {
                await navigator.clipboard.writeText(data.draftPrompt)
              } catch {}
            }
            const nextRoute = typeof data.route === 'string' && data.route.startsWith('/') ? data.route : '/persona/new'
            openExternalSession(nextRoute, data.todoId ? `todo:${data.todoId}` : 'persona:new', payload?.cwd || '')
            void refreshAttention({ fresh: true })
            return {
              ok: true,
              mode: data.mode,
              message: data.mode === 'todo' ? t('att.promoteTodoOk') : t('att.promoteDraftOk'),
            }
          } catch {
            return { ok: false, message: t('att.promoteFailed') }
          }
        }

        const quoteDeliveryToDsh = async (delivery, t) => {
          const baseUrl = attentionSnapshot?.health?.baseUrl || ''
          const text = formatDeliveryQuote(delivery, baseUrl)
          if (!text) return { ok: false, message: t('ws.actionFailed') }
          const inserted = insertTextIntoDshComposer(text)
          if (navigator?.clipboard?.writeText) {
            try {
              await navigator.clipboard.writeText(text)
            } catch {}
          }
          return {
            ok: true,
            inserted,
            message: inserted ? t('att.insertedToDsh') : t('att.copiedDelivery'),
          }
        }

        const ANALYTICS_RANGES = [
          { id: 'today', labelKey: 'an.today' },
          { id: '7d', labelKey: 'an.7d' },
          { id: '30d', labelKey: 'an.30d' },
          { id: 'all', labelKey: 'an.all' },
        ]

        const PREVIEW_CHUNK_LINES = 2000

        function AnalyticsDashboard({ t, compact = false }) {
          const [range, setRange] = React.useState('7d')
          const [data, setData] = React.useState(null)
          const [loading, setLoading] = React.useState(true)
          const reqSeqRef = React.useRef(0)
          const abortRef = React.useRef(null)
          const mountedRef = React.useRef(true)

          React.useEffect(() => {
            mountedRef.current = true
            return () => {
              mountedRef.current = false
              if (abortRef.current) {
                try {
                  abortRef.current.abort()
                } catch {}
                abortRef.current = null
              }
            }
          }, [])

          const load = React.useCallback(async (r) => {
            const seq = ++reqSeqRef.current
            if (abortRef.current) {
              try {
                abortRef.current.abort()
              } catch {}
            }
            const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
            abortRef.current = controller
            try {
              const res = await fetch(`${ANALYTICS_PATH}?range=${encodeURIComponent(r)}`, {
                credentials: 'same-origin',
                cache: 'no-store',
                signal: controller?.signal,
              })
              if (!res.ok) return
              const json = await res.json()
              if (mountedRef.current && seq === reqSeqRef.current && json?.ok) {
                setData(json)
              }
            } catch {} finally {
              if (mountedRef.current && seq === reqSeqRef.current) {
                setLoading(false)
              }
            }
          }, [])

          React.useEffect(() => {
            let timer = null
            const startPolling = () => {
              if (timer !== null) return
              timer = window.setInterval(() => {
                if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
                void load(range)
              }, 20_000)
            }
            const stopPolling = () => {
              if (timer !== null) {
                window.clearInterval(timer)
                timer = null
              }
            }
            const onVisibility = () => {
              if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
                stopPolling()
              } else {
                void load(range)
                startPolling()
              }
            }
            if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
              void load(range)
              startPolling()
            }
            if (typeof document !== 'undefined') {
              document.addEventListener('visibilitychange', onVisibility)
            }
            return () => {
              stopPolling()
              if (typeof document !== 'undefined') {
                document.removeEventListener('visibilitychange', onVisibility)
              }
            }
          }, [range, load])

          const summary = data?.summary || null
          const enginesMeta = data?.enginesMeta || null
          const models = Array.isArray(data?.models) ? data.models : []
          const daily = Array.isArray(data?.daily) ? data.daily : []
          const visibleDaily = compact ? daily.slice(-7) : daily
          const recent = Array.isArray(data?.recentTurns) ? data.recentTurns : []
          const maxDayTokens = Math.max(1, ...visibleDaily.map(d => d.totalTokens || 0))
          const maxTps = Math.max(1, ...models.map(m => m.avgTokPerSec || 0))
          const srcLabel = (s) => formatSourceLabel(s, enginesMeta)

          const activeTurnParts = []
          const activeOutParts = []
          const speedEngines = []
          if (summary) {
            const bs = summary.bySource || {}
            for (const [srcId, bucket] of Object.entries(bs)) {
              const lbl = srcLabel(srcId)
              if ((bucket?.turns || 0) > 0) {
                activeTurnParts.push(`${lbl} ${bucket.turns}`)
                if (srcId !== 'dsh') speedEngines.push(lbl)
              }
              if ((bucket?.outputTokens || 0) > 0) {
                activeOutParts.push(`${lbl} ${formatTokens(bucket.outputTokens)}`)
              }
            }
          }
          const getDaySourceTokens = (d, srcId) => {
            if (d?.tokensBySource && typeof d.tokensBySource[srcId] === 'number') {
              return d.tokensBySource[srcId]
            }
            if (!d) return 0
            if (srcId === 'dsh') return d.dshTokens || 0
            if (srcId === 'agy') return d.agyTokens || 0
            if (srcId === 'codex') return d.codexTokens || 0
            if (srcId === 'claude') return d.claudeTokens || 0
            if (srcId === 'persona') return d.personaTokens || 0
            return 0
          }
          const dailySourceIds = []
          const dailySourceSeen = new Set()
          for (const d of visibleDaily) {
            const keys = d?.tokensBySource
              ? Object.keys(d.tokensBySource)
              : ['dsh', 'agy', 'codex', 'claude', 'persona']
            for (const k of keys) {
              if (!dailySourceSeen.has(k) && getDaySourceTokens(d, k) > 0) {
                dailySourceSeen.add(k)
                dailySourceIds.push(k)
              }
            }
          }
          const speedLabel = speedEngines.length > 0 ? speedEngines.join(' / ') : 'Persona'

          return h(
            'div',
            { className: 'dsh-an-root', 'data-compact': compact ? 'true' : 'false' },
            h(
              'div',
              { className: 'dsh-an-head' },
              h('span', { className: 'dsh-an-title' }, t('an.title')),
              h(
                'div',
                { className: 'dsh-an-ranges', role: 'group' },
                ANALYTICS_RANGES.map((r) =>
                  h(
                    'button',
                    {
                      key: r.id,
                      type: 'button',
                      className: 'dsh-an-range-btn',
                      'aria-pressed': range === r.id,
                      onClick: () => setRange(r.id),
                    },
                    t(r.labelKey),
                  ),
                ),
              ),
            ),
            loading && !summary
              ? h('div', { className: 'dsh-an-empty' }, '…')
              : !summary || summary.totalTurns === 0
                ? h('div', { className: 'dsh-an-empty' }, t('an.empty'))
                : h(
                    React.Fragment,
                    null,
                    h(
                      'div',
                      { className: 'dsh-an-kpis' },
                      h(
                        'div',
                        { className: 'dsh-an-kpi' },
                        h('span', { className: 'dsh-an-kpi-label' }, t('an.turns')),
                        h('span', { className: 'dsh-an-kpi-val' }, String(summary.totalTurns)),
                        activeTurnParts.length > 0 && h('span', { className: 'dsh-an-kpi-sub' }, activeTurnParts.join(' | ')),
                      ),
                      h(
                        'div',
                        { className: 'dsh-an-kpi' },
                        h('span', { className: 'dsh-an-kpi-label' }, t('an.output')),
                        h('span', { className: 'dsh-an-kpi-val' }, `${formatTokens(summary.totalOutputTokens)} tok`),
                        activeOutParts.length > 0 && h('span', { className: 'dsh-an-kpi-sub' }, activeOutParts.join(' | ')),
                      ),
                      h(
                        'div',
                        { className: 'dsh-an-kpi' },
                        h('span', { className: 'dsh-an-kpi-label' }, t('an.avgTtft')),
                        h('span', { className: 'dsh-an-kpi-val' }, summary.avgTtftMs !== null ? formatMs(summary.avgTtftMs) : '--'),
                        h('span', { className: 'dsh-an-kpi-sub' }, summary.p95TtftMs !== null ? `P95 ${formatMs(summary.p95TtftMs)}` : speedLabel),
                      ),
                      h(
                        'div',
                        { className: 'dsh-an-kpi' },
                        h('span', { className: 'dsh-an-kpi-label' }, t('an.avgTps')),
                        h('span', { className: 'dsh-an-kpi-val' }, summary.avgTokPerSec !== null ? `${summary.avgTokPerSec.toFixed(1)} tok/s` : '--'),
                        h('span', { className: 'dsh-an-kpi-sub' }, speedLabel),
                      ),
                    ),
                    visibleDaily.length > 0 &&
                      h(
                        'div',
                        { className: 'dsh-an-card' },
                        h(
                          'div',
                          { className: 'dsh-an-card-title' },
                          h('span', null, t('an.dailyTrend')),
                          h(
                            'span',
                            { className: 'dsh-an-legend' },
                            dailySourceIds.map((srcId) =>
                              h(
                                'span',
                                { key: srcId },
                                h('span', { className: 'dsh-an-legend-dot', style: { background: resolveEngineColor(srcId, enginesMeta) } }),
                                srcLabel(srcId),
                              ),
                            ),
                          ),
                        ),
                        h(
                          'div',
                          { className: 'dsh-an-bars' },
                          visibleDaily.map((d) => {
                            const tipLines = [d.date]
                            const segments = []
                            for (const srcId of dailySourceIds) {
                              const tok = getDaySourceTokens(d, srcId)
                              tipLines.push(`${srcLabel(srcId)}: ${formatTokens(tok)}`)
                              const pct = Math.round((tok / maxDayTokens) * 100)
                              if (pct > 0) {
                                segments.push(
                                  h('div', {
                                    key: srcId,
                                    style: { height: `${Math.max(3, pct)}%`, background: resolveEngineColor(srcId, enginesMeta) },
                                  }),
                                )
                              }
                            }
                            return h(
                              'div',
                              { key: d.date, className: 'dsh-an-bar-col', title: tipLines.join('\n') },
                              h('div', { className: 'dsh-an-bar-stack' }, segments),
                              h('span', { className: 'dsh-an-bar-lbl' }, d.date.slice(5)),
                            )
                          }),
                        ),
                      ),
                    models.length > 0 &&
                      h(
                        'div',
                        { className: 'dsh-an-card' },
                        h('div', { className: 'dsh-an-card-title' }, t('an.modelCompare')),
                        h(
                          'table',
                          { className: 'dsh-an-table' },
                          h(
                            'thead',
                            null,
                            h(
                              'tr',
                              null,
                              h('th', null, t('an.colModel')),
                              h('th', null, t('an.colSource')),
                              h('th', null, t('an.colTurns')),
                              h('th', null, t('an.colTtft')),
                              h('th', null, t('an.colTps')),
                              h('th', null, t('an.colOut')),
                              !compact && h('th', null, t('an.colCtx')),
                            ),
                          ),
                          h(
                            'tbody',
                            null,
                            models.slice(0, compact ? 5 : 20).map((m) =>
                              h(
                                'tr',
                                { key: `${m.source}:${m.model}` },
                                h('td', { style: { fontFamily: 'ui-monospace, Menlo, monospace' } }, m.model),
                                h('td', null, h('span', { className: 'dsh-unified-ws-badge', 'data-source': m.source, style: resolveEngineStyle(m.source, enginesMeta) }, srcLabel(m.source))),
                                h('td', null, String(m.turns)),
                                h(
                                  'td',
                                  null,
                                  m.avgTtftMs !== null
                                    ? `${formatMs(m.avgTtftMs)}${m.p95TtftMs !== null ? ` / ${formatMs(m.p95TtftMs)}` : ''}`
                                    : '--',
                                ),
                                h(
                                  'td',
                                  null,
                                  m.avgTokPerSec !== null
                                    ? h(
                                        React.Fragment,
                                        null,
                                        `${m.avgTokPerSec.toFixed(1)}`,
                                        h(
                                          'span',
                                          { className: 'dsh-an-speed-bar' },
                                          h('span', {
                                            className: 'dsh-an-speed-fill',
                                            style: { width: `${Math.max(8, Math.round((m.avgTokPerSec / maxTps) * 100))}%` },
                                          }),
                                        ),
                                      )
                                    : '--',
                                ),
                                h('td', null, formatTokens(m.totalOutputTokens)),
                                !compact && h('td', null, m.avgContextPercent !== null ? `${m.avgContextPercent}%` : '--'),
                              ),
                            ),
                          ),
                        ),
                      ),
                    !compact &&
                      recent.length > 0 &&
                      h(
                        'div',
                        { className: 'dsh-an-card' },
                        h('div', { className: 'dsh-an-card-title' }, t('an.recentTurns')),
                        h(
                          'table',
                          { className: 'dsh-an-table' },
                          h(
                            'thead',
                            null,
                            h(
                              'tr',
                              null,
                              h('th', null, t('an.colSource')),
                              h('th', null, t('an.colModel')),
                              h('th', null, t('tel.ttft')),
                              h('th', null, 'tok/s'),
                              h('th', null, t('an.colOut')),
                              h('th', null, t('tel.context')),
                            ),
                          ),
                          h(
                            'tbody',
                            null,
                            recent.slice(0, 12).map((r, idx) =>
                              h(
                                'tr',
                                { key: `${r.ts}-${idx}`, title: r.title || '' },
                                h('td', null, h('span', { className: 'dsh-unified-ws-badge', 'data-source': r.source, style: resolveEngineStyle(r.source, enginesMeta) }, srcLabel(r.source))),
                                h('td', { style: { fontFamily: 'ui-monospace, Menlo, monospace' } }, r.model),
                                h('td', null, r.ttftMs !== null ? formatMs(r.ttftMs) : '--'),
                                h('td', null, r.tokPerSec !== null ? `${r.tokPerSec.toFixed(1)}` : '--'),
                                h('td', null, `+${formatTokens(r.deltaTokens)}`),
                                h('td', null, r.contextPercent !== null ? `${r.contextPercent}%` : '--'),
                              ),
                            ),
                          ),
                        ),
                      ),
                  ),
          )
        }

        const TelemetryBar = React.memo(function TelemetryBar({ telemetry, t }) {
          const turn = telemetry?.turn || null
          const live = Boolean(telemetry?.hasSession && (telemetry.status === 'working' || turn?.live))
          const [nowTick, setNowTick] = React.useState(() => Date.now())

          React.useEffect(() => {
            if (!live) return
            setNowTick(Date.now())
            const ticker = window.setInterval(() => {
              if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
              setNowTick(Date.now())
            }, 250)
            return () => window.clearInterval(ticker)
          }, [live, telemetry?.turn?.ts])

          if (!telemetry || !telemetry.hasSession) return null
          const src = ['agy', 'codex', 'claude', 'persona'].includes(telemetry.source) ? telemetry.source : 'persona'
          const srcLabel = formatSourceLabel(src)
          const liveElapsedMs = live && turn?.ts ? Math.max(turn.elapsedMs || 0, nowTick - turn.ts) : turn?.totalMs ?? null
          const ctxPct = typeof telemetry.contextPercent === 'number' ? telemetry.contextPercent : null
          const ctxLevel = ctxPct !== null && ctxPct >= 85 ? 'high' : ctxPct !== null && ctxPct >= 70 ? 'warn' : 'ok'
          const metricNodes = []
          const pushMetric = (key, label, value, accent) => {
            if (metricNodes.length > 0) metricNodes.push(h('span', { key: `sep-${key}`, className: 'dsh-persona-tel-sep', 'aria-hidden': 'true' }))
            metricNodes.push(
              h(
                'span',
                { key, className: 'dsh-persona-tel-metric', 'data-accent': accent || undefined },
                label ? h('span', null, label) : null,
                h('strong', null, value),
              ),
            )
          }

          if (turn) {
            if (turn.ttftMs !== null && turn.ttftMs !== undefined) {
              pushMetric('ttft', t('tel.ttft'), formatMs(turn.ttftMs))
            } else if (live && liveElapsedMs !== null) {
              pushMetric('thinking', t('tel.thinking'), formatMs(liveElapsedMs), 'live')
            }
            if (typeof turn.tokPerSec === 'number' && turn.tokPerSec > 0) {
              pushMetric('tps', null, `${turn.tokPerSec.toFixed(1)} tok/s`, 'speed')
            }
            if (live && turn.ttftMs !== null && liveElapsedMs !== null) {
              pushMetric('elapsed', t('tel.running'), formatMs(liveElapsedMs), 'live')
            } else if (!live && typeof turn.totalMs === 'number' && turn.totalMs > 0) {
              pushMetric('total', null, formatMs(turn.totalMs))
            }
            if (typeof turn.deltaTokens === 'number' && turn.deltaTokens > 0) {
              pushMetric('delta', null, `+${formatTokens(turn.deltaTokens)} tok`)
            }
          } else if (telemetry.outputTokens > 0) {
            pushMetric('totalOut', t('tel.totalOut'), formatTokens(telemetry.outputTokens))
          }

          return h(
            'div',
            { className: 'dsh-persona-telemetry', role: 'status', 'aria-live': 'polite' },
            h(
              'div',
              { className: 'dsh-persona-tel-group' },
              h('span', { className: 'dsh-persona-tel-dot', 'data-live': live ? 'true' : 'false', 'aria-hidden': 'true' }),
              h('span', { className: 'dsh-unified-ws-badge', 'data-source': src }, srcLabel),
              telemetry.model && h('span', { className: 'dsh-persona-tel-model', title: telemetry.model }, telemetry.model),
            ),
            h(
              'div',
              { className: 'dsh-persona-tel-group' },
              metricNodes,
              ctxPct !== null &&
                metricNodes.length > 0 &&
                h('span', { className: 'dsh-persona-tel-sep', 'aria-hidden': 'true' }),
              ctxPct !== null &&
                h(
                  'span',
                  { className: 'dsh-persona-tel-ctx', title: buildContextTooltip(t, telemetry) },
                  h('span', null, `${t('tel.context')} ${ctxPct}%`),
                  h(
                    'span',
                    { className: 'dsh-persona-tel-bar', 'aria-hidden': 'true' },
                    h('span', {
                      className: 'dsh-persona-tel-bar-fill',
                      'data-level': ctxLevel,
                      style: { width: `${Math.max(2, Math.min(100, ctxPct))}%` },
                    }),
                  ),
                  telemetry.contextWindow > 0 &&
                    h('span', null, `(${formatTokens(telemetry.contextTokens)} / ${formatTokens(telemetry.contextWindow)})`),
                ),
            ),
          )
        })

        const PreviewMarkdownView = React.memo(function PreviewMarkdownView({ tabId, content, onLink, t }) {
          const allLines = React.useMemo(
            () => String(content || '').replace(/\r\n/g, '\n').split('\n'),
            [content],
          )
          const [visibleLimit, setVisibleLimit] = React.useState(PREVIEW_CHUNK_LINES)

          React.useEffect(() => {
            setVisibleLimit(PREVIEW_CHUNK_LINES)
          }, [tabId])

          const isTruncated = allLines.length > visibleLimit
          const displayContent = React.useMemo(
            () => (isTruncated ? allLines.slice(0, visibleLimit).join('\n') : String(content || '')),
            [allLines, content, isTruncated, visibleLimit],
          )
          const renderedNodes = React.useMemo(
            () => renderMarkdown(displayContent, onLink),
            [displayContent, onLink],
          )

          return h(
            'div',
            { className: 'dsh-persona-md' },
            renderedNodes,
            isTruncated &&
              h(
                'div',
                { className: 'dsh-persona-preview-more' },
                h(
                  'span',
                  null,
                  t('preview.truncated')
                    .replace('{shown}', String(visibleLimit))
                    .replace('{total}', String(allLines.length)),
                ),
                h(
                  'div',
                  { className: 'dsh-persona-preview-more-actions' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-persona-preview-btn',
                      onClick: () => setVisibleLimit(v => Math.min(allLines.length, v + PREVIEW_CHUNK_LINES)),
                    },
                    t('preview.loadMore'),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-persona-preview-btn',
                      onClick: () => setVisibleLimit(allLines.length),
                    },
                    t('preview.showAll'),
                  ),
                ),
              ),
          )
        })

        const PreviewCodeView = React.memo(function PreviewCodeView({ tabId, content, line, endLine, codeBodyRef, t }) {
          const lines = React.useMemo(
            () => String(content || '').replace(/\r\n/g, '\n').split('\n'),
            [content],
          )
          const [visibleLimit, setVisibleLimit] = React.useState(() =>
            line && line > PREVIEW_CHUNK_LINES ? Math.min(lines.length, line + 200) : PREVIEW_CHUNK_LINES,
          )

          React.useEffect(() => {
            const targetLimit = line && line > PREVIEW_CHUNK_LINES ? Math.min(lines.length, line + 200) : PREVIEW_CHUNK_LINES
            setVisibleLimit(targetLimit)
          }, [tabId, line, lines.length])

          const isTruncated = lines.length > visibleLimit
          const shownLines = React.useMemo(
            () => (isTruncated ? lines.slice(0, visibleLimit) : lines),
            [lines, isTruncated, visibleLimit],
          )
          const hlStart = line || 0
          const hlEnd = endLine || hlStart

          return h(
            'div',
            { className: 'dsh-persona-code', ref: codeBodyRef },
            shownLines.map((ln, idx) => {
              const num = idx + 1
              const hl = hlStart > 0 && num >= hlStart && num <= hlEnd
              return h(
                'div',
                { key: num, className: 'dsh-persona-code-line', 'data-ln': num, 'data-hl': hl ? 'true' : 'false' },
                h('span', { className: 'dsh-persona-code-ln' }, String(num)),
                h('span', { className: 'dsh-persona-code-txt' }, ln || ' '),
              )
            }),
            isTruncated &&
              h(
                'div',
                { className: 'dsh-persona-preview-more' },
                h(
                  'span',
                  null,
                  t('preview.truncated')
                    .replace('{shown}', String(visibleLimit))
                    .replace('{total}', String(lines.length)),
                ),
                h(
                  'div',
                  { className: 'dsh-persona-preview-more-actions' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-persona-preview-btn',
                      onClick: () => setVisibleLimit(v => Math.min(lines.length, v + PREVIEW_CHUNK_LINES)),
                    },
                    t('preview.loadMore'),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-persona-preview-btn',
                      onClick: () => setVisibleLimit(lines.length),
                    },
                    t('preview.showAll'),
                  ),
                ),
              ),
          )
        })

        function PersonaPage({ t, preview = null }) {
          const isPreview = Boolean(preview)
          const pluginSettingsState = usePluginSettings(isPreview)
          const effectiveSettingsState = preview?.settings
            ? {
                ...pluginSettingsState,
                settings: { ...DEFAULT_CLIENT_SETTINGS, ...preview.settings },
              }
            : pluginSettingsState
          const effectiveSettings = effectiveSettingsState.settings || DEFAULT_CLIENT_SETTINGS
          const [settingsOpen, setSettingsOpen] = React.useState(Boolean(preview?.settingsOpen))
          const [route, setRoute] = React.useState(() => activeRoute)
          const [iframeRoute, setIframeRoute] = React.useState(() => (activeRoute === ANALYTICS_ROUTE ? '/' : activeRoute))
          const [observedRoute, setObservedRoute] = React.useState(() => activeRoute)
          const [telemetry, setTelemetry] = React.useState(null)
          const [nonce, setNonce] = React.useState(0)
          const [target, setTarget] = React.useState(null)
          const [tabs, setTabs] = React.useState([])
          const [activeTabId, setActiveTabId] = React.useState(null)
          const [copiedTag, setCopiedTag] = React.useState('')
          const [previewPct, setPreviewPct] = React.useState(readPreviewWidth)
          const [dragging, setDragging] = React.useState(false)
          const splitRef = React.useRef(null)
          const previewPanelRef = React.useRef(null)
          const codeBodyRef = React.useRef(null)
          const iframeRef = React.useRef(null)
          const mountedRef = React.useRef(true)
          const previewPctRef = React.useRef(previewPct)
          const dragCleanupRef = React.useRef(null)
          const copiedTimerRef = React.useRef(null)
          const previewReqSeqRef = React.useRef(0)
          const previewAbortRef = React.useRef(null)
          const frameReadyRef = React.useRef(false)
          const pendingNavPathRef = React.useRef('')
          const launchPathRef = React.useRef(iframeRoute)
          const targetRef = React.useRef(null)
          const iframeRouteRef = React.useRef(iframeRoute)
          const observedRouteRef = React.useRef(observedRoute)
          const routeRef = React.useRef(route)
          const wakeProbeTimerRef = React.useRef(null)
          const lastWakeProbeAtRef = React.useRef(0)
          const expectedProxyOrigin = React.useMemo(() => {
            if (!target?.url) return ''
            try {
              return new URL(target.url).origin
            } catch {
              return ''
            }
          }, [target?.url])
          const expectedProxyOriginRef = React.useRef(expectedProxyOrigin)

          targetRef.current = target
          iframeRouteRef.current = iframeRoute
          observedRouteRef.current = observedRoute
          routeRef.current = route
          expectedProxyOriginRef.current = expectedProxyOrigin

          const clearWakeProbeTimer = React.useCallback(() => {
            if (wakeProbeTimerRef.current !== null) {
              window.clearTimeout(wakeProbeTimerRef.current)
              wakeProbeTimerRef.current = null
            }
          }, [])

          React.useEffect(() => {
            mountedRef.current = true
            return () => {
              mountedRef.current = false
              clearWakeProbeTimer()
              if (dragCleanupRef.current) {
                dragCleanupRef.current()
                dragCleanupRef.current = null
              }
              if (copiedTimerRef.current !== null) {
                window.clearTimeout(copiedTimerRef.current)
                copiedTimerRef.current = null
              }
              if (previewAbortRef.current) {
                try {
                  previewAbortRef.current.abort()
                } catch {}
                previewAbortRef.current = null
              }
            }
          }, [clearWakeProbeTimer])

          const buildExternalUrlForPath = React.useCallback((externalBase, nextPath) => {
            if (!externalBase) return ''
            const cleanBase = externalBase.replace(/\/+$/, '')
            const suffix = !nextPath || nextPath === '/' ? '' : nextPath
            return `${cleanBase}${suffix}`
          }, [])

          const triggerFrameRebuild = React.useCallback((nextPath) => {
            const safePath = typeof nextPath === 'string' && nextPath.startsWith('/') && nextPath !== ANALYTICS_ROUTE
              ? nextPath
              : (observedRouteRef.current && observedRouteRef.current !== ANALYTICS_ROUTE ? observedRouteRef.current : '/')
            frameReadyRef.current = false
            pendingNavPathRef.current = ''
            launchPathRef.current = safePath
            setNonce(n => n + 1)
          }, [])

          const navigateIframe = React.useCallback((nextPath) => {
            if (!nextPath || !nextPath.startsWith('/') || nextPath === ANALYTICS_ROUTE) return
            const curTarget = targetRef.current
            if (curTarget?.externalBase) {
              const nextExtUrl = buildExternalUrlForPath(curTarget.externalBase, nextPath)
              setTarget((prev) => (prev && prev.externalUrl !== nextExtUrl ? { ...prev, externalUrl: nextExtUrl } : prev))
            }
            const origin = expectedProxyOriginRef.current
            const frameWin = iframeRef.current?.contentWindow
            if (curTarget && curTarget.online !== false && curTarget.url && origin) {
              if (frameWin && frameReadyRef.current) {
                try {
                  frameWin.postMessage({ type: 'dsh-persona-navigate', path: nextPath }, origin)
                  pendingNavPathRef.current = ''
                  return
                } catch {
                  triggerFrameRebuild(nextPath)
                  return
                }
              }
              pendingNavPathRef.current = nextPath
              return
            }
            if (curTarget && curTarget.online === false) {
              triggerFrameRebuild(nextPath)
              return
            }
            pendingNavPathRef.current = nextPath
          }, [buildExternalUrlForPath, triggerFrameRebuild])

          React.useEffect(() => {
            const onChange = (nextPath) => {
              setRoute(nextPath)
              if (nextPath !== ANALYTICS_ROUTE) {
                setIframeRoute(nextPath)
                setObservedRoute(nextPath)
                navigateIframe(nextPath)
              }
            }
            routeListeners.add(onChange)
            return () => {
              routeListeners.delete(onChange)
            }
          }, [navigateIframe])

          const openPreviewFile = React.useCallback(async (rawPath, line = null, endLine = null, baseCwd = '') => {
            const seq = ++previewReqSeqRef.current
            if (previewAbortRef.current) {
              try {
                previewAbortRef.current.abort()
              } catch {}
            }
            const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
            previewAbortRef.current = controller

            const cwd = baseCwd || activeCwd
            const tempKey = rawPath
            setTabs((prev) => {
              const exists = prev.find(x => x.id === tempKey || x.path === rawPath)
              if (exists) {
                return prev.map(x => (x.id === exists.id ? { ...x, loading: true, error: null, line, endLine } : x))
              }
              return [...prev, { id: tempKey, path: rawPath, name: rawPath.split(/[\\/]/).pop() || rawPath, loading: true, error: null, line, endLine }]
            })
            setActiveTabId(tempKey)
            try {
              const qs = new URLSearchParams({ path: rawPath })
              if (cwd) qs.set('cwd', cwd)
              const res = await fetch(`${FILE_PATH}?${qs.toString()}`, {
                credentials: 'same-origin',
                cache: 'no-store',
                signal: controller?.signal,
              })
              const data = await res.json()
              if (!mountedRef.current || seq !== previewReqSeqRef.current) return
              if (!res.ok || !data?.ok) {
                const msg = data?.error || `HTTP ${res.status}`
                setTabs((prev) => prev.map(x => (x.id === tempKey ? { ...x, loading: false, error: msg, path: data?.path || x.path } : x)))
                return
              }
              const realId = data.path
              setTabs((prev) => {
                const existing = prev.find(x => x.id === realId || x.id === tempKey)
                const nextMdMode = data.kind === 'markdown'
                  ? (line ? 'source' : (existing?.mdMode || 'rendered'))
                  : undefined
                const deduped = prev.filter(x => x.id !== realId && x.id !== tempKey)
                return [...deduped, { id: realId, ...data, loading: false, error: null, line, endLine, ...(nextMdMode ? { mdMode: nextMdMode } : {}) }]
              })
              setActiveTabId(realId)
            } catch (err) {
              if (err?.name === 'AbortError' || !mountedRef.current || seq !== previewReqSeqRef.current) return
              setTabs((prev) => prev.map(x => (x.id === tempKey ? { ...x, loading: false, error: t('preview.readError') } : x)))
            }
          }, [t])

          React.useEffect(() => {
            const isValidLine = (v) => v === null || v === undefined || (typeof v === 'number' && Number.isInteger(v) && v > 0)
            const onMessage = (ev) => {
              const frameWin = iframeRef.current?.contentWindow
              if (!frameWin || ev.source !== frameWin) return
              if (!expectedProxyOrigin || ev.origin !== expectedProxyOrigin) return
              const msg = ev?.data
              if (!msg || typeof msg !== 'object') return
              if (msg.type === 'dsh-persona-pong') {
                frameReadyRef.current = true
                clearWakeProbeTimer()
                return
              }
              if (msg.type === 'dsh-persona-ready') {
                frameReadyRef.current = true
                clearWakeProbeTimer()
                if (pendingNavPathRef.current) {
                  const queued = pendingNavPathRef.current
                  pendingNavPathRef.current = ''
                  try {
                    frameWin.postMessage({ type: 'dsh-persona-navigate', path: queued }, expectedProxyOrigin)
                  } catch {
                    triggerFrameRebuild(queued)
                  }
                }
                return
              }
              if (
                msg.type === 'dsh-persona-route' &&
                typeof msg.pathname === 'string' &&
                msg.pathname.startsWith('/') &&
                !msg.pathname.startsWith('//') &&
                msg.pathname.length <= 2048
              ) {
                frameReadyRef.current = true
                const fullPath =
                  typeof msg.path === 'string' &&
                  msg.path.startsWith('/') &&
                  !msg.path.startsWith('//') &&
                  msg.path.length <= 2048
                    ? msg.path
                    : msg.pathname
                setObservedRoute(fullPath)
                setIframeRoute(fullPath)
                if (routeRef.current !== ANALYTICS_ROUTE) {
                  setRoute(fullPath)
                }
                const curTarget = targetRef.current
                if (curTarget?.externalBase) {
                  const nextExtUrl = buildExternalUrlForPath(curTarget.externalBase, fullPath)
                  setTarget((prev) => (prev && prev.externalUrl !== nextExtUrl ? { ...prev, externalUrl: nextExtUrl } : prev))
                }
                notifyObservedRoute(fullPath)
                return
              }
              if (msg.type !== 'dsh-persona-preview') return
              if (typeof msg.path !== 'string' || !msg.path.trim() || msg.path.length > 2048) return
              if (!isValidLine(msg.line) || !isValidLine(msg.endLine)) return
              if (msg.cwd !== undefined && (typeof msg.cwd !== 'string' || msg.cwd.length > 2048)) return
              void openPreviewFile(msg.path, msg.line ?? null, msg.endLine ?? null, typeof msg.cwd === 'string' ? msg.cwd : '')
            }
            window.addEventListener('message', onMessage)
            return () => window.removeEventListener('message', onMessage)
          }, [openPreviewFile, expectedProxyOrigin, clearWakeProbeTimer, triggerFrameRebuild, buildExternalUrlForPath])

          const isAnalyticsRoute = route === ANALYTICS_ROUTE
          const isTelemetryLive = Boolean(!isAnalyticsRoute && telemetry?.hasSession && (telemetry.status === 'working' || telemetry.turn?.live))

          React.useEffect(() => {
            if (isAnalyticsRoute) return
            let cancelled = false
            let reqSeq = 0
            let controller = null
            let timer = null

            const pull = async () => {
              const seq = ++reqSeq
              if (controller) {
                try {
                  controller.abort()
                } catch {}
              }
              controller = typeof AbortController !== 'undefined' ? new AbortController() : null
              try {
                const qs = new URLSearchParams({ route: observedRoute || '/' })
                const res = await fetch(`${TELEMETRY_PATH}?${qs.toString()}`, {
                  credentials: 'same-origin',
                  cache: 'no-store',
                  signal: controller?.signal,
                })
                if (!res.ok) return
                const data = await res.json()
                if (!cancelled && seq === reqSeq && data && typeof data === 'object') {
                  setTelemetry(data)
                }
              } catch {}
            }

            const startPolling = () => {
              if (timer !== null) return
              timer = window.setInterval(() => {
                if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
                void pull()
              }, isTelemetryLive ? 1200 : 8000)
            }
            const stopPolling = () => {
              if (timer !== null) {
                window.clearInterval(timer)
                timer = null
              }
            }
            const onVisibility = () => {
              if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
                stopPolling()
              } else {
                void pull()
                startPolling()
              }
            }

            if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
              void pull()
              startPolling()
            }
            if (typeof document !== 'undefined') {
              document.addEventListener('visibilitychange', onVisibility)
            }
            return () => {
              cancelled = true
              stopPolling()
              if (typeof document !== 'undefined') {
                document.removeEventListener('visibilitychange', onVisibility)
              }
              if (controller) {
                try {
                  controller.abort()
                } catch {}
              }
            }
          }, [observedRoute, isTelemetryLive, isAnalyticsRoute])

          const activeTab = tabs.find(x => x.id === activeTabId) || tabs[tabs.length - 1] || null
          const activeMdMode = activeTab?.mdMode || 'rendered'

          const closeTab = React.useCallback((id) => {
            setTabs((prev) => {
              const next = prev.filter(x => x.id !== id)
              setActiveTabId((cur) => (cur === id ? (next.length > 0 ? next[next.length - 1].id : null) : cur))
              return next
            })
          }, [])

          const toggleActiveMdMode = React.useCallback(() => {
            if (!activeTab) return
            const targetId = activeTab.id
            setTabs((prev) =>
              prev.map((tab) =>
                tab.id === targetId
                  ? { ...tab, mdMode: (tab.mdMode || 'rendered') === 'rendered' ? 'source' : 'rendered' }
                  : tab,
              ),
            )
          }, [activeTab?.id])

          React.useEffect(() => {
            const onKeyDown = (ev) => {
              if (ev.key !== 'Escape' || ev.defaultPrevented || !activeTab) return
              const previewEl = previewPanelRef.current
              if (!previewEl) return
              const activeEl = typeof document !== 'undefined' ? document.activeElement : null
              const inPreview = Boolean(activeEl && previewEl.contains(activeEl))
              if (!inPreview) return
              if (typeof document !== 'undefined') {
                const modals = document.querySelectorAll('[role="dialog"], [aria-modal="true"]')
                for (const modal of modals) {
                  if (!previewEl.contains(modal)) return
                }
              }
              ev.preventDefault()
              closeTab(activeTab.id)
            }
            window.addEventListener('keydown', onKeyDown)
            return () => window.removeEventListener('keydown', onKeyDown)
          }, [activeTab?.id, closeTab])

          React.useEffect(() => {
            if (!activeTab || !activeTab.line || !codeBodyRef.current) return
            const targetRow = codeBodyRef.current.querySelector(`[data-ln="${activeTab.line}"]`)
            if (targetRow && typeof targetRow.scrollIntoView === 'function') {
              targetRow.scrollIntoView({ block: 'center' })
            }
          }, [activeTab?.id, activeTab?.line, activeTab?.loading, activeMdMode])

          const startDrag = (ev) => {
            ev.preventDefault()
            if (dragCleanupRef.current) {
              dragCleanupRef.current()
              dragCleanupRef.current = null
            }
            setDragging(true)
            const onMove = (moveEv) => {
              const rect = splitRef.current?.getBoundingClientRect()
              if (!rect || rect.width <= 0) return
              const rightPx = rect.right - moveEv.clientX
              const nextPct = Math.max(26, Math.min(72, (rightPx / rect.width) * 100))
              previewPctRef.current = nextPct
              setPreviewPct(nextPct)
            }
            const cleanup = () => {
              window.removeEventListener('mousemove', onMove)
              window.removeEventListener('mouseup', onUp)
            }
            const onUp = () => {
              cleanup()
              dragCleanupRef.current = null
              setDragging(false)
              savePreviewWidth(previewPctRef.current)
            }
            dragCleanupRef.current = cleanup
            window.addEventListener('mousemove', onMove)
            window.addEventListener('mouseup', onUp)
          }

          const copyText = (text, tag) => {
            try {
              void navigator.clipboard.writeText(text)
              setCopiedTag(tag)
              if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
              copiedTimerRef.current = window.setTimeout(() => {
                copiedTimerRef.current = null
                if (mountedRef.current) setCopiedTag('')
              }, 1400)
            } catch {}
          }

          React.useEffect(() => {
            let active = true
            const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
            const initialPath = launchPathRef.current || '/'
            frameReadyRef.current = false
            const load = async () => {
              try {
                const parentOrigin =
                  typeof window !== 'undefined' && window.location
                    ? (window.location.origin && window.location.origin !== 'null'
                        ? window.location.origin
                        : window.location.protocol || '')
                    : ''
                const res = await fetch(LAUNCH_PATH, {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ path: initialPath, parentOrigin }),
                  signal: controller?.signal,
                })
                if (!res.ok) throw new Error(`HTTP ${res.status}`)
                const data = await res.json()
                if (active && typeof data?.url === 'string') {
                  const extBase = data.upstreamBase || data.baseUrl || ''
                  setTarget({
                    url: data.url,
                    externalUrl: data.externalUrl || data.url,
                    externalBase: extBase,
                    online: data.online !== false,
                    upstreamBase: extBase,
                  })
                  return
                }
              } catch (err) {
                if (err?.name === 'AbortError') return
              }
              if (active) {
                setTarget({ url: '', externalUrl: '', externalBase: '', online: false, upstreamBase: '' })
              }
            }
            void load()
            return () => {
              active = false
              if (controller) {
                try {
                  controller.abort()
                } catch {}
              }
            }
          }, [nonce])

          React.useEffect(() => {
            let wakeController = null
            const probeAndReconnect = async () => {
              if (!mountedRef.current) return
              const now = Date.now()
              if (now - lastWakeProbeAtRef.current < 2000) return
              lastWakeProbeAtRef.current = now
              if (wakeController) {
                try {
                  wakeController.abort()
                } catch {}
              }
              wakeController = typeof AbortController !== 'undefined' ? new AbortController() : null
              const resumePath = observedRouteRef.current && observedRouteRef.current !== ANALYTICS_ROUTE
                ? observedRouteRef.current
                : (iframeRouteRef.current || '/')
              try {
                const res = await fetch(LAUNCH_PATH, {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ path: resumePath }),
                  signal: wakeController?.signal,
                })
                if (!res.ok) throw new Error(`HTTP ${res.status}`)
                const data = await res.json()
                if (!mountedRef.current) return
                if (data?.online === false || typeof data?.url !== 'string') {
                  setTarget((prev) => ({
                    url: prev?.url || '',
                    externalUrl: prev?.externalUrl || '',
                    externalBase: prev?.externalBase || data?.upstreamBase || data?.baseUrl || '',
                    online: false,
                    upstreamBase: data?.upstreamBase || data?.baseUrl || prev?.upstreamBase || '',
                  }))
                  return
                }
                let nextOrigin = ''
                try {
                  nextOrigin = new URL(data.url).origin
                } catch {}
                const curTarget = targetRef.current
                const curOrigin = expectedProxyOriginRef.current
                if (!curTarget || curTarget.online === false || !curTarget.url || (nextOrigin && nextOrigin !== curOrigin)) {
                  triggerFrameRebuild(resumePath)
                  return
                }
                const frameWin = iframeRef.current?.contentWindow
                if (!frameWin || !curOrigin || !frameReadyRef.current) {
                  triggerFrameRebuild(resumePath)
                  return
                }
                clearWakeProbeTimer()
                wakeProbeTimerRef.current = window.setTimeout(() => {
                  wakeProbeTimerRef.current = null
                  if (mountedRef.current) {
                    triggerFrameRebuild(resumePath)
                  }
                }, 2500)
                try {
                  frameWin.postMessage({ type: 'dsh-persona-ping' }, curOrigin)
                } catch {
                  clearWakeProbeTimer()
                  triggerFrameRebuild(resumePath)
                }
              } catch (err) {
                if (err?.name === 'AbortError' || !mountedRef.current) return
                setTarget((prev) => (prev ? { ...prev, online: false } : { url: '', externalUrl: '', externalBase: '', online: false, upstreamBase: '' }))
              }
            }
            const onOnline = () => {
              void probeAndReconnect()
            }
            const onVisibility = () => {
              if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
                void probeAndReconnect()
              }
            }
            window.addEventListener('online', onOnline)
            if (typeof document !== 'undefined') {
              document.addEventListener('visibilitychange', onVisibility)
            }
            return () => {
              clearWakeProbeTimer()
              window.removeEventListener('online', onOnline)
              if (typeof document !== 'undefined') {
                document.removeEventListener('visibilitychange', onVisibility)
              }
              if (wakeController) {
                try {
                  wakeController.abort()
                } catch {}
              }
            }
          }, [clearWakeProbeTimer, triggerFrameRebuild])

          const handleReload = () => {
            let reloadPath = iframeRoute
            if (
              !isAnalyticsRoute &&
              observedRoute &&
              observedRoute.startsWith('/') &&
              observedRoute !== ANALYTICS_ROUTE &&
              observedRoute !== iframeRoute
            ) {
              reloadPath = observedRoute
              setRoute(observedRoute)
              setIframeRoute(observedRoute)
              saveRoute(observedRoute)
            }
            triggerFrameRebuild(reloadPath)
          }

          const handleIframeLoad = React.useCallback(() => {
            if (!pendingNavPathRef.current) return
            const frameWin = iframeRef.current?.contentWindow
            const origin = expectedProxyOriginRef.current
            if (frameWin && origin) {
              const queued = pendingNavPathRef.current
              pendingNavPathRef.current = ''
              frameReadyRef.current = true
              try {
                frameWin.postMessage({ type: 'dsh-persona-navigate', path: queued }, origin)
              } catch {
                triggerFrameRebuild(queued)
              }
            }
          }, [triggerFrameRebuild])

          const activeTabPath = activeTab?.path || ''
          const handlePreviewMdLink = React.useCallback((href) => {
            if (!href) return
            let clean = href
            let line = null
            let endLine = null
            const parsedFile = parseFileUri(clean)
            if (parsedFile) {
              clean = parsedFile.path
              line = parsedFile.line
              endLine = parsedFile.endLine
            }
            const dir = activeTabPath ? activeTabPath.replace(/[\\/][^\\/]+$/, '') : activeCwd
            void openPreviewFile(clean, line, endLine, dir)
          }, [activeTabPath, openPreviewFile])

          const renderPreviewBody = () => {
            if (!activeTab) return null
            if (activeTab.loading) return h('div', { className: 'dsh-persona-preview-state' }, t('preview.loading'))
            if (activeTab.error) return h('div', { className: 'dsh-persona-preview-state' }, `${activeTab.error}\n${activeTab.path || ''}`)
            if (activeTab.kind === 'image') {
              return h('img', { className: 'dsh-persona-preview-img', src: activeTab.rawUrl, alt: activeTab.name })
            }
            if (activeTab.kind === 'dir') {
              const entries = Array.isArray(activeTab.entries) ? activeTab.entries : []
              return h(
                'div',
                { className: 'dsh-persona-dir' },
                entries.map((entry) =>
                  h(
                    'button',
                    {
                      key: entry.path,
                      type: 'button',
                      className: 'dsh-persona-dir-row',
                      onClick: () => void openPreviewFile(entry.path, null, null, activeTab.path),
                    },
                    h('span', { className: 'dsh-persona-dir-kind' }, entry.isDir ? '📁' : '📄'),
                    h('span', null, entry.name),
                  ),
                ),
              )
            }
            if (activeTab.kind === 'markdown' && activeMdMode === 'rendered') {
              return h(PreviewMarkdownView, {
                tabId: activeTab.id,
                content: activeTab.content || '',
                onLink: handlePreviewMdLink,
                t,
              })
            }
            return h(PreviewCodeView, {
              tabId: activeTab.id,
              content: activeTab.content || '',
              line: activeTab.line || 0,
              endLine: activeTab.endLine || 0,
              codeBodyRef,
              t,
            })
          }

          const visibleRoutes = React.useMemo(() => {
            const raw = Array.isArray(effectiveSettings.routes) && effectiveSettings.routes.length > 0
              ? effectiveSettings.routes
              : ROUTES
            return raw.filter((r) => r && r.enabled !== false && typeof r.path === 'string' && r.path.startsWith('/') && !r.path.startsWith('//'))
          }, [effectiveSettings.routes])

          return h(
            'div',
            { className: 'dsh-persona-panel', 'data-glass-preset': effectiveSettings.glassPreset || 'smoky' },
            h(
              'div',
              { className: 'dsh-persona-panel-bar' },
              h(
                'div',
                { className: 'dsh-persona-panel-tabs', role: 'group', 'aria-label': t('panel.title') },
                visibleRoutes.map(item =>
                  h(
                    'button',
                    {
                      key: item.id,
                      type: 'button',
                      className: 'dsh-persona-panel-tab',
                      'data-route-id': item.id,
                      'aria-pressed': route === item.path,
                      onClick: () => setSharedRoute(item.path, item.path === '/' ? 'persona:main' : ''),
                    },
                    resolveRouteLabel(item, t),
                  ),
                ),
              ),
              h(
                'div',
                { className: 'dsh-persona-panel-actions' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-persona-panel-btn',
                    'data-action': 'open-plugin-settings',
                    onClick: () => setSettingsOpen(true),
                  },
                  `⚙ ${t('settings.open')}`,
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-persona-panel-btn',
                    onClick: handleReload,
                  },
                  t('action.reload'),
                ),
                !isAnalyticsRoute &&
                  target?.externalUrl &&
                  h(
                    'a',
                    {
                      className: 'dsh-persona-panel-btn',
                      href: target.externalUrl,
                      target: '_blank',
                      rel: 'noreferrer',
                    },
                    `${t('action.openExternal')} ↗`,
                  ),
              ),
            ),
            !isAnalyticsRoute && h(TelemetryBar, { telemetry, t }),
            h(
              'div',
              { className: 'dsh-persona-panel-split', ref: splitRef },
              h(
                'div',
                { className: 'dsh-persona-panel-stage' },
                isAnalyticsRoute && h(AnalyticsDashboard, { key: `an-${nonce}`, t, compact: false }),
                !isAnalyticsRoute &&
                  target &&
                  target.online === false &&
                  h(
                    'div',
                    { className: 'dsh-persona-offline' },
                    h(
                      'div',
                      { className: 'dsh-persona-offline-card' },
                      h('div', { className: 'dsh-persona-offline-title' }, t('offline.title')),
                      h('div', { className: 'dsh-persona-offline-desc' }, t('offline.desc')),
                      target.upstreamBase &&
                        h('div', { className: 'dsh-persona-offline-meta' }, `${t('offline.endpoint')}: ${target.upstreamBase}`),
                      h(
                        'div',
                        { className: 'dsh-persona-offline-actions' },
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'dsh-persona-offline-btn',
                            'data-primary': 'true',
                            onClick: () => setNonce(n => n + 1),
                          },
                          t('offline.retry'),
                        ),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'dsh-persona-offline-btn',
                            onClick: () => setSharedRoute(ANALYTICS_ROUTE, 'persona:analytics'),
                          },
                          t('offline.openStats'),
                        ),
                      ),
                    ),
                  ),
                target &&
                  target.online !== false &&
                  target.url &&
                  h('iframe', {
                    ref: iframeRef,
                    key: `persona-frame-${nonce}`,
                    className: 'dsh-persona-panel-frame',
                    'data-dragging': dragging ? 'true' : 'false',
                    'aria-hidden': isAnalyticsRoute ? 'true' : undefined,
                    style: { display: isAnalyticsRoute ? 'none' : undefined },
                    src: target.url,
                    onLoad: handleIframeLoad,
                    title: t('panel.title'),
                    referrerPolicy: 'no-referrer',
                    allow: 'clipboard-read; clipboard-write; fullscreen',
                  }),
                !isAnalyticsRoute &&
                  (!target || (!target.url && target.online !== false)) &&
                  h('div', { className: 'dsh-persona-panel-loading', role: 'status' }, t('status.loading')),
              ),
              activeTab && h('div', { className: 'dsh-persona-splitter', onMouseDown: startDrag, title: t('preview.resizeHandle') }),
              activeTab &&
                h(
                  'div',
                  { className: 'dsh-persona-preview', ref: previewPanelRef, tabIndex: -1, style: { width: `${previewPct}%` } },
                  tabs.length > 1 &&
                    h(
                      'div',
                      { className: 'dsh-persona-preview-tabs' },
                      tabs.map((tab) =>
                        h(
                          'button',
                          {
                            key: tab.id,
                            type: 'button',
                            className: 'dsh-persona-preview-tab',
                            'data-active': tab.id === activeTab.id ? 'true' : 'false',
                            title: tab.path,
                            onClick: () => setActiveTabId(tab.id),
                          },
                          h('span', { className: 'dsh-persona-preview-tab-name' }, tab.name),
                          h(
                            'span',
                            {
                              className: 'dsh-persona-preview-tab-x',
                              onClick: (ev) => {
                                ev.stopPropagation()
                                closeTab(tab.id)
                              },
                            },
                            '×',
                          ),
                        ),
                      ),
                    ),
                  h(
                    'div',
                    { className: 'dsh-persona-preview-head' },
                    h(
                      'div',
                      { className: 'dsh-persona-preview-meta' },
                      h('span', { className: 'dsh-persona-preview-title', title: activeTab.name }, activeTab.name),
                      h('span', { className: 'dsh-persona-preview-path', title: activeTab.path }, activeTab.path),
                    ),
                    h(
                      'div',
                      { className: 'dsh-persona-preview-tools' },
                      activeTab.kind === 'markdown' &&
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'dsh-persona-preview-btn',
                            'aria-pressed': activeMdMode === 'rendered',
                            onClick: toggleActiveMdMode,
                          },
                          activeMdMode === 'rendered' ? t('preview.source') : t('preview.rendered'),
                        ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'dsh-persona-preview-btn',
                          onClick: () => copyText(activeTab.path || '', 'path'),
                        },
                        copiedTag === 'path' ? t('preview.copied') : t('preview.copyPath'),
                      ),
                      typeof activeTab.content === 'string' &&
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'dsh-persona-preview-btn',
                            onClick: () => copyText(activeTab.content, 'text'),
                          },
                          copiedTag === 'text' ? t('preview.copied') : t('preview.copyText'),
                        ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'dsh-persona-preview-btn',
                          onClick: () => closeTab(activeTab.id),
                          title: t('preview.close'),
                        },
                        '×',
                      ),
                    ),
                  ),
                  h('div', { className: 'dsh-persona-preview-body' }, renderPreviewBody()),
                ),
            ),
            h(PluginSettingsModal, {
              open: settingsOpen,
              onClose: () => setSettingsOpen(false),
              settingsState: effectiveSettingsState,
              onMutate: mutatePluginSettings,
              t,
              isPreview,
            }),
          )
        }

        function UnifiedWorkspaces() {
          const t = ctx.locale.bind(NS)
          const [sidebarMode, setSidebarMode] = React.useState(readSavedSidebarMode)
          const [source, setSource] = React.useState(readSavedSource)
          const [query, setQuery] = React.useState('')
          const [showArchived, setShowArchived] = React.useState(false)
          const [deliveriesOpen, setDeliveriesOpen] = React.useState(false)
          const [tasksExpanded, setTasksExpanded] = React.useState(false)
          const [dshList, setDshList] = React.useState(() => dshSessions)
          const [extList, setExtList] = React.useState([])
          const [extArchived, setExtArchived] = React.useState([])
          const [enginesMeta, setEnginesMeta] = React.useState(null)
          const [mainWorking, setMainWorking] = React.useState(false)
          const [offline, setOffline] = React.useState(false)
          const [selectedKey, setSelectedKey] = React.useState(() => activeKey)
          const [busyKey, setBusyKey] = React.useState('')
          const [toastMsg, setToastMsg] = React.useState('')
          const [visibleCount, setVisibleCount] = React.useState(SIDEBAR_PAGE_SIZE)
          const toastTimerRef = React.useRef(null)
          const mountedRef = React.useRef(true)
          const sessionsReqSeqRef = React.useRef(0)
          const sessionsAbortRef = React.useRef(null)
          const attention = useAttention(false)

          const changeSidebarMode = (next) => {
            setSidebarMode(next)
            saveSidebarMode(next)
          }

          React.useEffect(() => {
            mountedRef.current = true
            return () => {
              mountedRef.current = false
              if (toastTimerRef.current !== null) {
                window.clearTimeout(toastTimerRef.current)
                toastTimerRef.current = null
              }
              if (sessionsAbortRef.current) {
                try {
                  sessionsAbortRef.current.abort()
                } catch {}
                sessionsAbortRef.current = null
              }
            }
          }, [])

          const showToast = React.useCallback((msg) => {
            setToastMsg(msg)
            if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
            toastTimerRef.current = window.setTimeout(() => {
              toastTimerRef.current = null
              if (mountedRef.current) setToastMsg('')
            }, 3200)
          }, [])

          const changeSource = (next) => {
            setSource(next)
            saveSource(next)
          }

          React.useEffect(() => {
            const onDsh = (list) => setDshList(list)
            dshListeners.add(onDsh)
            setDshList(dshSessions)
            return () => {
              dshListeners.delete(onDsh)
            }
          }, [])

          React.useEffect(() => {
            const onRoute = (_path, key) => setSelectedKey(key)
            routeListeners.add(onRoute)
            return () => {
              routeListeners.delete(onRoute)
            }
          }, [])

          const extListRef = React.useRef(extList)
          const extArchivedRef = React.useRef(extArchived)
          extListRef.current = extList
          extArchivedRef.current = extArchived

          React.useEffect(() => {
            const onObserved = (nextPath) => {
              if (!nextPath || typeof nextPath !== 'string') return
              const pathnameOnly = nextPath.split('?')[0]
              if (pathnameOnly === '/') {
                activeKey = 'persona:main'
                setSelectedKey('persona:main')
                return
              }
              if (pathnameOnly === '/j/new' || pathnameOnly === '/persona/new') {
                activeKey = 'persona:new'
                setSelectedKey('persona:new')
                return
              }
              const pool = [...extListRef.current, ...extArchivedRef.current]
              const matched = pool.find(item => item.route === nextPath || item.route === pathnameOnly)
              if (matched) {
                activeKey = matched.key
                activeCwd = matched.cwd || ''
                setSelectedKey(matched.key)
              }
            }
            observedRouteListeners.add(onObserved)
            return () => {
              observedRouteListeners.delete(onObserved)
            }
          }, [])

          const [defaultMachineId, setDefaultMachineId] = React.useState('')

          const mapExt = (s, archived, fallbackMachineId = '') => {
            const machineId = s.machineId || fallbackMachineId || ''
            return {
              key: `${s.source}:${machineId}:${s.id}`,
              id: s.id,
              machineId,
              source: s.source,
              assistant: Boolean(s.assistant),
              title: s.title,
              cwd: s.cwd || '',
              workspace: s.workspace || folderName(s.cwd || '', t('ws.ungrouped')),
              status: s.status || 'done',
              updatedAt: Number(s.updatedAt) || 0,
              route: s.route,
              archived: Boolean(archived || s.archived),
              canArchive: s.canArchive !== false,
            }
          }

          const loadExternal = React.useCallback(async (opts = {}) => {
            const includeArchived = opts?.includeArchived === true
            const seq = ++sessionsReqSeqRef.current
            if (sessionsAbortRef.current) {
              try {
                sessionsAbortRef.current.abort()
              } catch {}
            }
            const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
            sessionsAbortRef.current = controller
            try {
              const url = includeArchived ? `${SESSIONS_PATH}?includeArchived=1` : SESSIONS_PATH
              const res = await fetch(url, {
                credentials: 'same-origin',
                cache: 'no-store',
                signal: controller?.signal,
              })
              if (!res.ok) throw new Error(`HTTP ${res.status}`)
              const data = await res.json()
              if (!mountedRef.current || seq !== sessionsReqSeqRef.current) return
              const serverMachineId = typeof data?.machineId === 'string' ? data.machineId : ''
              if (serverMachineId) setDefaultMachineId(serverMachineId)
              const items = Array.isArray(data?.sessions) ? data.sessions.map(s => mapExt(s, false, serverMachineId)) : []
              setExtList(items)
              if (data?.enginesMeta && typeof data.enginesMeta === 'object') {
                setEnginesMeta(data.enginesMeta)
              }
              if (includeArchived || data?.archivedLoaded === true) {
                const archItems = Array.isArray(data?.archivedSessions) ? data.archivedSessions.map(s => mapExt(s, true, serverMachineId)) : []
                setExtArchived(archItems)
              }
              setMainWorking(Boolean(data?.mainWorking))
              setOffline(Boolean(data?.error))
            } catch (err) {
              if (err?.name === 'AbortError' || !mountedRef.current || seq !== sessionsReqSeqRef.current) return
              setOffline(true)
            }
          }, [])

          const hasWorkingExternal = mainWorking || extList.some(item => item.status === 'working')

          React.useEffect(() => {
            const intervalMs = hasWorkingExternal ? 5_000 : 20_000
            let timer = null
            const startPolling = () => {
              if (timer !== null) return
              timer = window.setInterval(() => {
                if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
                void loadExternal({ includeArchived: showArchived })
              }, intervalMs)
            }
            const stopPolling = () => {
              if (timer !== null) {
                window.clearInterval(timer)
                timer = null
              }
            }
            const onVisibility = () => {
              if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
                stopPolling()
              } else {
                void loadExternal({ includeArchived: showArchived })
                startPolling()
              }
            }
            const onOnline = () => {
              void loadExternal({ includeArchived: showArchived })
              startPolling()
            }
            if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
              void loadExternal({ includeArchived: showArchived })
              startPolling()
            }
            window.addEventListener('online', onOnline)
            if (typeof document !== 'undefined') {
              document.addEventListener('visibilitychange', onVisibility)
            }
            return () => {
              stopPolling()
              window.removeEventListener('online', onOnline)
              if (typeof document !== 'undefined') {
                document.removeEventListener('visibilitychange', onVisibility)
              }
            }
          }, [loadExternal, hasWorkingExternal, showArchived])

          const visibleSources = React.useMemo(() => {
            const list = [SOURCES[0], SOURCES[1]]
            const seen = new Set(['all', 'dsh'])
            const presentIds = new Set()
            for (const item of extList) {
              if (item?.source) presentIds.add(item.source)
            }
            for (const item of extArchived) {
              if (item?.source) presentIds.add(item.source)
            }
            const preferredOrder = ['agy', 'codex', 'claude', 'pi', 'omp', 'cursor', 'trae']
            for (const id of preferredOrder) {
              if (presentIds.has(id) && !seen.has(id)) {
                seen.add(id)
                const staticEntry = SOURCES.find((s) => s.id === id)
                list.push(staticEntry || { id, label: formatSourceLabel(id, enginesMeta) })
              }
            }
            for (const id of presentIds) {
              if (!seen.has(id)) {
                seen.add(id)
                list.push({ id, label: formatSourceLabel(id, enginesMeta) })
              }
            }
            return list
          }, [extList, extArchived, enginesMeta])
          const effectiveSource = visibleSources.some(s => s.id === source) ? source : 'all'

          const archivedCount = React.useMemo(() => {
            const dshArchCount = dshList.filter(item => item.archived === true).length
            return dshArchCount + extArchived.length
          }, [dshList, extArchived])

          // Merge all sources into ONE clean reverse-chronological timeline (active or archived)
          const merged = React.useMemo(() => {
            const combined = []
            if (effectiveSource === 'all' || effectiveSource === 'dsh') {
              for (const item of dshList) {
                if (Boolean(item.archived) !== showArchived) continue
                combined.push(item)
              }
            }
            if (effectiveSource === 'all' || effectiveSource !== 'dsh') {
              const pool = showArchived ? extArchived : extList
              for (const item of pool) {
                if (effectiveSource !== 'all' && item.source !== effectiveSource) continue
                combined.push(item)
              }
            }
            const q = query.trim().toLowerCase()
            const filtered = q
              ? combined.filter(
                  (item) =>
                    item.title.toLowerCase().includes(q) ||
                    item.workspace.toLowerCase().includes(q) ||
                    item.source.includes(q),
                )
              : combined
            filtered.sort((a, b) => {
              if (!showArchived) {
                const aLive = a.status === 'working' ? 1 : 0
                const bLive = b.status === 'working' ? 1 : 0
                if (aLive !== bLive) return bLive - aLive
              }
              return (b.updatedAt || 0) - (a.updatedAt || 0)
            })
            return filtered
          }, [dshList, extList, extArchived, effectiveSource, query, showArchived])

          React.useEffect(() => {
            setVisibleCount(SIDEBAR_PAGE_SIZE)
          }, [effectiveSource, query, showArchived])

          const visibleItems = React.useMemo(
            () => merged.slice(0, visibleCount),
            [merged, visibleCount],
          )
          const remainingCount = Math.max(0, merged.length - visibleItems.length)

          const handleOpen = (item) => {
            if (item.source === 'dsh') {
              setSelectedKey(item.key)
              activeKey = item.key
              nav.openDshSession(item.id)
            } else {
              openExternalSession(item.route, item.key, item.cwd || '')
            }
          }

          const handleToggleArchive = async (ev, item) => {
            ev.stopPropagation()
            ev.preventDefault()
            if (busyKey) return
            const nextArchived = !item.archived
            setBusyKey(item.key)
            try {
              if (item.source === 'dsh') {
                const res = nextArchived
                  ? await nav.archiveDshSession(item.id, false)
                  : await nav.unarchiveDshSession(item.id)
                if (!res?.ok) showToast(res?.error || t('ws.actionFailed'))
              } else {
                const res = await fetch(ARCHIVE_PATH, {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({
                    machineId: item.machineId || defaultMachineId || '',
                    sessionId: item.id,
                    archived: nextArchived,
                    assistant: Boolean(item.assistant),
                  }),
                })
                const data = await res.json().catch(() => ({}))
                if (!res.ok || !data?.ok) {
                  showToast(data?.error || t('ws.archiveHttpError').replace('{status}', String(res.status)))
                } else {
                  await loadExternal({ includeArchived: true })
                }
              }
            } catch {
              showToast(t('ws.archiveRequestFailed'))
            } finally {
              setBusyKey('')
            }
          }

          const handleNewDsh = () => {
            nav.startDshSession()
          }

          const handleNewPersonaTask = () => {
            if (offline) return
            openExternalSession('/j/new', 'persona:new')
          }

          const handlePromoteDsh = async (ev, item) => {
            ev.stopPropagation()
            ev.preventDefault()
            if (busyKey) return
            setBusyKey(`promote:${item.key}`)
            try {
              const res = await promoteToPersonaTask({
                sessionId: item.id,
                title: item.title,
                cwd: item.cwd || '',
              }, t)
              showToast(res.message)
            } finally {
              setBusyKey('')
            }
          }

          const handleQuoteDelivery = async (ev, item) => {
            ev.stopPropagation()
            ev.preventDefault()
            const res = await quoteDeliveryToDsh(item, t)
            showToast(res.message)
          }

          const qLower = query.trim().toLowerCase()
          const matchesQuery = (titleStr, subStr = '') => {
            if (!qLower) return true
            return String(titleStr || '').toLowerCase().includes(qLower) || String(subStr || '').toLowerCase().includes(qLower)
          }

          const attHealth = attention?.health || null
          const attNeedsYou = React.useMemo(() => {
            const list = Array.isArray(attention?.needsYou) ? attention.needsYou : []
            return list.filter(it => matchesQuery(it.title, `${it.project || ''} ${it.summary || ''}`))
          }, [attention?.needsYou, qLower])

          const attActiveTasks = React.useMemo(() => {
            const seenRoutes = new Set()
            const list = []
            const fromAtt = Array.isArray(attention?.activeTasks) ? attention.activeTasks : []
            for (const item of fromAtt) {
              if (!matchesQuery(item.title, item.project || '')) continue
              if (item.route) seenRoutes.add(item.route)
              if (item.sessionRoute) seenRoutes.add(item.sessionRoute)
              list.push(item)
            }
            for (const s of extList) {
              if (seenRoutes.has(s.route)) continue
              if (!matchesQuery(s.title, s.workspace || '')) continue
              list.push({
                id: s.key,
                kind: 'session',
                title: s.title,
                project: s.workspace,
                status: s.status === 'working' ? 'working' : 'open',
                stage: '',
                progress: null,
                source: s.source,
                cwd: s.cwd,
                route: s.route,
                updatedAt: s.updatedAt,
              })
            }
            list.sort((a, b) => {
              const rank = (s) => (s === 'working' ? 0 : (s === 'waiting' ? 1 : 2))
              const dr = rank(a.status) - rank(b.status)
              if (dr !== 0) return dr
              return (b.updatedAt || 0) - (a.updatedAt || 0)
            })
            return list
          }, [attention?.activeTasks, extList, qLower])

          const visibleSidebarTasks = React.useMemo(
            () => (tasksExpanded ? attActiveTasks : attActiveTasks.slice(0, SIDEBAR_TASKS_DEFAULT_LIMIT)),
            [attActiveTasks, tasksExpanded],
          )
          const hiddenSidebarTasksCount = Math.max(0, attActiveTasks.length - SIDEBAR_TASKS_DEFAULT_LIMIT)

          const attDeliveries = React.useMemo(() => {
            const list = Array.isArray(attention?.recentDeliveries) ? attention.recentDeliveries : []
            return list.filter(it => matchesQuery(it.title, `${it.project || ''} ${it.summary || ''}`))
          }, [attention?.recentDeliveries, qLower])

          const activeDshQuick = React.useMemo(() => {
            return dshList.filter(item => item.archived !== true && matchesQuery(item.title, item.workspace))
          }, [dshList, qLower])

          const visibleQuickDsh = React.useMemo(
            () => activeDshQuick.slice(0, visibleCount),
            [activeDshQuick, visibleCount],
          )
          const remainingQuickCount = Math.max(0, activeDshQuick.length - visibleQuickDsh.length)

          const workspaceGroups = React.useMemo(() => {
            const map = new Map()
            for (const item of merged) {
              const folder = item.workspace || t('ws.ungrouped')
              if (!map.has(folder)) map.set(folder, [])
              map.get(folder).push(item)
            }
            return Array.from(map.entries())
          }, [merged, t])

          const heroState = attHealth?.online
            ? 'online'
            : (attention?.stale ? 'stale' : (offline ? 'offline' : 'online'))
          const heroStatusText = heroState === 'online'
            ? t('att.heroOnline')
            : (heroState === 'stale' ? t('att.heroStale') : t('att.heroOffline'))
          const effectiveMainWorking = Boolean(mainWorking || attention?.mainWorking)

          const kindLabel = (kind) => {
            if (kind === 'interaction') return t('att.kindInteraction')
            if (kind === 'inbox') return t('att.kindInbox')
            return t('att.kindTodo')
          }

          const taskStatusLabel = (st) => {
            if (st === 'working') return t('att.statusWorking')
            if (st === 'waiting') return t('att.statusWaiting')
            return t('att.statusOpen')
          }

          const renderSessionRow = (item, showPromote = false) =>
            h(
              'div',
              { key: item.key, className: 'dsh-unified-ws-row-wrap' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-unified-ws-row',
                  'data-active': selectedKey === item.key ? 'true' : 'false',
                  'data-offline': item.status === 'offline' ? 'true' : 'false',
                  title: `${item.title}\n${item.cwd || item.workspace}`,
                  onClick: () => handleOpen(item),
                },
                item.status === 'working' && h('span', { className: 'dsh-unified-ws-spinner', 'aria-hidden': 'true' }),
                h('span', { className: 'dsh-unified-ws-badge', 'data-source': item.source, style: resolveEngineStyle(item.source, enginesMeta) }, formatSourceLabel(item.source, enginesMeta)),
                h(
                  'div',
                  { className: 'dsh-unified-ws-row-main' },
                  h('span', { className: 'dsh-unified-ws-row-title' }, item.title),
                  h('span', { className: 'dsh-unified-ws-row-sub' }, item.workspace),
                ),
                h('span', { className: 'dsh-unified-ws-row-time' }, formatRelative(item.updatedAt, t)),
              ),
              (showPromote || item.canArchive) &&
                h(
                  'div',
                  { className: 'dsh-unified-ws-row-actions' },
                  showPromote &&
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'dsh-unified-ws-row-actbtn',
                        'data-tone': 'promote',
                        disabled: busyKey === `promote:${item.key}`,
                        title: t('att.promote'),
                        'aria-label': t('att.promote'),
                        onClick: (ev) => void handlePromoteDsh(ev, item),
                      },
                      '↗',
                    ),
                  item.canArchive &&
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'dsh-unified-ws-row-actbtn',
                        disabled: busyKey === item.key,
                        title: item.archived ? t('ws.unarchive') : t('ws.archive'),
                        'aria-label': item.archived ? t('ws.unarchive') : t('ws.archive'),
                        onClick: (ev) => void handleToggleArchive(ev, item),
                      },
                      item.archived ? '↩' : '▤',
                    ),
                ),
            )

          return h(
            'div',
            { className: 'dsh-unified-ws' },
            h(
              'div',
              { className: 'dsh-att-mode-tabs', role: 'tablist' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-att-mode-btn',
                  'aria-pressed': sidebarMode === 'dispatch',
                  onClick: () => changeSidebarMode('dispatch'),
                },
                t('att.modeDispatch'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-att-mode-btn',
                  'aria-pressed': sidebarMode === 'workspaces',
                  onClick: () => changeSidebarMode('workspaces'),
                },
                t('att.modeWorkspaces'),
              ),
            ),
            h('input', {
              type: 'search',
              className: 'dsh-unified-ws-search',
              value: query,
              placeholder: t('ws.searchPlaceholder'),
              onChange: (e) => setQuery(e.target.value),
            }),
            h(
              'div',
              { className: 'dsh-unified-ws-head' },
              h(
                'span',
                null,
                showArchived
                  ? `${t('ws.archivedHeading')} (${merged.length})`
                  : (sidebarMode === 'workspaces' ? `${t('att.modeWorkspaces')} (${merged.length})` : t('att.heroTitle')),
              ),
              h(
                'div',
                { className: 'dsh-unified-ws-actions' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-unified-ws-iconbtn',
                    'aria-pressed': showArchived,
                    onClick: () => setShowArchived(v => !v),
                    title: showArchived ? t('ws.backActive') : t('ws.toggleArchived'),
                  },
                  '▤',
                  archivedCount > 0 && h('span', { className: 'dsh-unified-ws-archcount' }, String(archivedCount)),
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-unified-ws-iconbtn',
                    onClick: handleNewDsh,
                    title: t('action.newDshChat'),
                    'aria-label': t('action.newDshChat'),
                  },
                  '+',
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-unified-ws-iconbtn dsh-unified-ws-persona-btn',
                    disabled: offline,
                    onClick: handleNewPersonaTask,
                    title: t('action.newPersonaTask'),
                    'aria-label': t('action.newPersonaTask'),
                  },
                  '✦',
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-unified-ws-iconbtn',
                    onClick: () => {
                      void loadExternal({ includeArchived: showArchived })
                      void refreshAttention({ fresh: true })
                    },
                    title: t('action.reload'),
                  },
                  '↻',
                ),
              ),
            ),
            toastMsg && h('div', { className: 'dsh-unified-ws-toast', role: 'alert' }, toastMsg),
            showArchived
              ? h(
                  React.Fragment,
                  null,
                  visibleSources.length > 2 &&
                    h(
                      'div',
                      {
                        className: 'dsh-unified-ws-filter',
                        role: 'group',
                        'aria-label': t('ws.sourceFilter'),
                        style: { gridTemplateColumns: `repeat(${visibleSources.length}, minmax(0, 1fr))` },
                      },
                      visibleSources.map(item =>
                        h(
                          'button',
                          {
                            key: item.id,
                            type: 'button',
                            className: 'dsh-unified-ws-pill',
                            'aria-pressed': effectiveSource === item.id,
                            onClick: () => changeSource(item.id),
                          },
                          item.label || t(item.labelKey),
                        ),
                      ),
                    ),
                  h(
                    'div',
                    { className: 'dsh-unified-ws-scroll' },
                    merged.length === 0
                      ? h('div', { className: 'dsh-unified-ws-empty' }, t('ws.emptyArchived'))
                      : h(
                          React.Fragment,
                          null,
                          visibleItems.map(item => renderSessionRow(item, false)),
                          remainingCount > 0 &&
                            h(
                              'button',
                              {
                                type: 'button',
                                className: 'dsh-unified-ws-loadmore',
                                onClick: () => setVisibleCount(c => c + SIDEBAR_PAGE_SIZE),
                              },
                              t('ws.loadMore').replace('{remaining}', String(remainingCount)),
                            ),
                        ),
                  ),
                )
              : sidebarMode === 'workspaces'
                ? h(
                    React.Fragment,
                    null,
                    visibleSources.length > 2 &&
                      h(
                        'div',
                        {
                          className: 'dsh-unified-ws-filter',
                          role: 'group',
                          'aria-label': t('ws.sourceFilter'),
                          style: { gridTemplateColumns: `repeat(${visibleSources.length}, minmax(0, 1fr))` },
                        },
                        visibleSources.map(item =>
                          h(
                            'button',
                            {
                              key: item.id,
                              type: 'button',
                              className: 'dsh-unified-ws-pill',
                              'aria-pressed': effectiveSource === item.id,
                              onClick: () => changeSource(item.id),
                            },
                            item.label || t(item.labelKey),
                          ),
                        ),
                      ),
                    h(
                      'div',
                      { className: 'dsh-unified-ws-scroll' },
                      workspaceGroups.length === 0
                        ? h('div', { className: 'dsh-unified-ws-empty' }, t('att.workspacesEmpty'))
                        : workspaceGroups.map(([folder, items]) =>
                            h(
                              'div',
                              { key: folder, className: 'dsh-att-ws-group' },
                              h(
                                'div',
                                { className: 'dsh-att-ws-folder' },
                                h('span', null, folder),
                                h('span', { className: 'dsh-att-sec-badge' }, String(items.length)),
                              ),
                              items.map(item => renderSessionRow(item, item.source === 'dsh')),
                            ),
                          ),
                    ),
                  )
                : h(
                    'div',
                    { className: 'dsh-unified-ws-scroll' },
                    // 1) Persona Command Header Card
                    h(
                      'div',
                      { className: 'dsh-att-hero', 'data-state': heroState },
                      h(
                        'div',
                        { className: 'dsh-att-hero-top' },
                        h(
                          'span',
                          { className: 'dsh-att-hero-brand' },
                          h('span', { className: 'dsh-att-dot', 'data-state': heroState }),
                          h('span', null, t('att.heroTitle')),
                        ),
                        h('span', { className: 'dsh-att-hero-status' }, heroStatusText),
                      ),
                      h(
                        'div',
                        { className: 'dsh-att-hero-stats' },
                        h(
                          'div',
                          { className: 'dsh-att-hero-chips' },
                          h(
                            'span',
                            { className: 'dsh-att-chip' },
                            t('att.heroActive').replace('{n}', String(attActiveTasks.length)),
                          ),
                          h(
                            'span',
                            { className: 'dsh-att-chip', 'data-alert': attNeedsYou.length > 0 ? 'true' : 'false' },
                            t('att.heroNeeds').replace('{n}', String(attNeedsYou.length)),
                          ),
                        ),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'dsh-att-hero-btn',
                            'data-active': selectedKey === 'persona:main' ? 'true' : 'false',
                            onClick: () => openExternalSession('/', 'persona:main'),
                          },
                          effectiveMainWorking && h('span', { className: 'dsh-unified-ws-spinner', 'aria-hidden': 'true' }),
                          t('att.heroEnterMain'),
                        ),
                      ),
                    ),
                    // 2) Needs You (pinned & highlighted when > 0)
                    attNeedsYou.length > 0 &&
                      h(
                        'div',
                        { className: 'dsh-att-section', 'data-section': 'needs-you' },
                        h(
                          'div',
                          { className: 'dsh-att-sec-head' },
                          h('span', null, t('att.secNeeds')),
                          h('span', { className: 'dsh-att-sec-badge', 'data-alert': 'true' }, String(attNeedsYou.length)),
                        ),
                        attNeedsYou.map((item) =>
                          h(
                            'button',
                            {
                              key: item.id,
                              type: 'button',
                              className: 'dsh-unified-ws-row dsh-att-needs-row',
                              'data-active': selectedKey === item.id ? 'true' : 'false',
                              title: `${item.title}\n${item.summary || ''}`,
                              onClick: () => openExternalSession(item.route, item.id),
                            },
                            h('span', { className: 'dsh-unified-ws-badge', 'data-source': 'persona' }, kindLabel(item.kind)),
                            h(
                              'div',
                              { className: 'dsh-unified-ws-row-main' },
                              h('span', { className: 'dsh-unified-ws-row-title' }, item.title),
                              (item.summary || item.project) &&
                                h('span', { className: 'dsh-unified-ws-row-sub' }, item.summary || item.project),
                            ),
                            item.updatedAt > 0 &&
                              h('span', { className: 'dsh-unified-ws-row-time' }, formatRelative(item.updatedAt, t)),
                          ),
                        ),
                      ),
                    // 3) Long Tasks · In Progress
                    h(
                      'div',
                      { className: 'dsh-att-section', 'data-section': 'active-tasks' },
                      h(
                        'div',
                        { className: 'dsh-att-sec-head' },
                        h('span', null, t('att.secTasks')),
                        h('span', { className: 'dsh-att-sec-badge' }, String(attActiveTasks.length)),
                      ),
                      offline && h('div', { className: 'dsh-unified-ws-notice' }, t('ws.offline')),
                      attActiveTasks.length === 0
                        ? h('div', { className: 'dsh-unified-ws-empty' }, t('att.emptyTasks'))
                        : h(
                            React.Fragment,
                            null,
                            visibleSidebarTasks.map((task) =>
                              h(
                                'button',
                                {
                                  key: task.id,
                                  type: 'button',
                                  className: 'dsh-unified-ws-row',
                                  'data-active': selectedKey === task.id ? 'true' : 'false',
                                  title: `${task.title}\n${task.project || task.cwd || ''}`,
                                  onClick: () => openExternalSession(task.route, task.id, task.cwd || ''),
                                },
                                task.status === 'working' &&
                                  h('span', { className: 'dsh-unified-ws-spinner', 'aria-hidden': 'true' }),
                                h('span', { className: 'dsh-unified-ws-badge', 'data-source': task.source || 'persona' }, formatSourceLabel(task.source || 'persona')),
                                h(
                                  'div',
                                  { className: 'dsh-unified-ws-row-main' },
                                  h('span', { className: 'dsh-unified-ws-row-title' }, task.title),
                                  h(
                                    'span',
                                    { className: 'dsh-unified-ws-row-sub' },
                                    [task.project, task.stage || taskStatusLabel(task.status)].filter(Boolean).join(' · '),
                                  ),
                                  typeof task.progress === 'number' &&
                                    h(
                                      'div',
                                      { className: 'dsh-att-progress' },
                                      h('div', { className: 'dsh-att-progress-fill', style: { width: `${task.progress}%` } }),
                                    ),
                                ),
                                task.updatedAt > 0 &&
                                  h('span', { className: 'dsh-unified-ws-row-time' }, formatRelative(task.updatedAt, t)),
                              ),
                            ),
                            hiddenSidebarTasksCount > 0 &&
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'dsh-att-expand-btn',
                                  'data-action': 'toggle-sidebar-tasks',
                                  'aria-expanded': tasksExpanded,
                                  onClick: () => setTasksExpanded(v => !v),
                                },
                                tasksExpanded
                                  ? t('att.collapseTasks')
                                  : t('att.expandMoreTasks').replace('{n}', String(hiddenSidebarTasksCount)),
                              ),
                          ),
                    ),
                    // 4) Quick Chat · Today (DSH Local Sessions)
                    h(
                      'div',
                      { className: 'dsh-att-section', 'data-section': 'quick-chat' },
                      h(
                        'div',
                        { className: 'dsh-att-sec-head' },
                        h('span', null, t('att.secQuick')),
                        h('span', { className: 'dsh-att-sec-badge' }, String(activeDshQuick.length)),
                      ),
                      activeDshQuick.length === 0
                        ? h('div', { className: 'dsh-unified-ws-empty' }, t('att.emptyQuick'))
                        : h(
                            React.Fragment,
                            null,
                            visibleQuickDsh.map(item => renderSessionRow(item, true)),
                            remainingQuickCount > 0 &&
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'dsh-unified-ws-loadmore',
                                  onClick: () => setVisibleCount(c => c + SIDEBAR_PAGE_SIZE),
                                },
                                t('ws.loadMore').replace('{remaining}', String(remainingQuickCount)),
                              ),
                          ),
                    ),
                    // 5) Recent Deliveries (Collapsible)
                    h(
                      'div',
                      { className: 'dsh-att-section', 'data-section': 'recent-deliveries' },
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'dsh-att-sec-head-btn',
                          'aria-expanded': deliveriesOpen,
                          onClick: () => setDeliveriesOpen(v => !v),
                        },
                        h('span', null, `${deliveriesOpen ? '▾' : '▸'} ${t('att.secDeliveries')}`),
                        h('span', { className: 'dsh-att-sec-badge' }, String(attDeliveries.length)),
                      ),
                      deliveriesOpen &&
                        (attDeliveries.length === 0
                          ? h('div', { className: 'dsh-unified-ws-empty' }, t('att.emptyDeliveries'))
                          : attDeliveries.map((deliv) =>
                              h(
                                'div',
                                { key: deliv.id, className: 'dsh-unified-ws-row-wrap' },
                                h(
                                  'button',
                                  {
                                    type: 'button',
                                    className: 'dsh-unified-ws-row',
                                    title: `${deliv.title}\n${deliv.summary || ''}`,
                                    onClick: () => openExternalSession(deliv.route, deliv.id),
                                  },
                                  h(
                                    'div',
                                    { className: 'dsh-unified-ws-row-main' },
                                    h('span', { className: 'dsh-unified-ws-row-title' }, deliv.title),
                                    (deliv.summary || deliv.project) &&
                                      h('span', { className: 'dsh-unified-ws-row-sub' }, deliv.summary || deliv.project),
                                  ),
                                  deliv.doneAt > 0 &&
                                    h('span', { className: 'dsh-unified-ws-row-time' }, formatRelative(deliv.doneAt, t)),
                                ),
                                h(
                                  'div',
                                  { className: 'dsh-unified-ws-row-actions' },
                                  h(
                                    'button',
                                    {
                                      type: 'button',
                                      className: 'dsh-unified-ws-row-actbtn',
                                      title: t('att.insertToDsh'),
                                      'aria-label': t('att.insertToDsh'),
                                      onClick: (ev) => void handleQuoteDelivery(ev, deliv),
                                    },
                                    '↩',
                                  ),
                                ),
                              ),
                            )),
                    ),
                  ),
          )
        }

        function QuotaRefreshIcon({ spinning = false }) {
          return h(
            'svg',
            {
              width: 12,
              height: 12,
              viewBox: '0 0 16 16',
              fill: 'none',
              'aria-hidden': 'true',
              className: 'dsh-home-quotas-refresh-icon',
              'data-spinning': spinning ? 'true' : 'false',
            },
            h('path', {
              d: 'M13.4 8a5.4 5.4 0 1 1-1.45-3.7M13.4 2.8v2.5h-2.5',
              stroke: 'currentColor',
              strokeWidth: 1.5,
              strokeLinecap: 'round',
              strokeLinejoin: 'round',
            }),
          )
        }

        function HomeCommandCenter({ t, preview = null, standalone = true }) {
          const isPreview = Boolean(preview)
          const liveAttention = useAttention(isPreview)
          const pluginSettingsState = usePluginSettings(isPreview)
          const effectiveSettingsState = preview?.settings || preview?.engines
            ? {
                ...pluginSettingsState,
                settings: { ...DEFAULT_CLIENT_SETTINGS, ...(preview?.settings || {}) },
                engines: preview?.engines || pluginSettingsState.engines,
              }
            : pluginSettingsState
          const effectiveSettings = effectiveSettingsState.settings || DEFAULT_CLIENT_SETTINGS
          const [settingsOpen, setSettingsOpen] = React.useState(Boolean(preview?.settingsOpen))
          const [telemetryOpen, setTelemetryOpen] = React.useState(false)
          const [tasksExpanded, setTasksExpanded] = React.useState(false)
          const [deliveriesExpanded, setDeliveriesExpanded] = React.useState(false)
          const [quickInput, setQuickInput] = React.useState('')
          const [dispatching, setDispatching] = React.useState(false)
          const [feedback, setFeedback] = React.useState('')
          const [quotas, setQuotas] = React.useState(null)
          const [quotasLoading, setQuotasLoading] = React.useState(false)
          const [quotaManageOpen, setQuotaManageOpen] = React.useState(Boolean(preview?.manageOpen))
          const [quotaAddFormOpen, setQuotaAddFormOpen] = React.useState(Boolean(preview?.addFormOpen))
          const [quotaMutating, setQuotaMutating] = React.useState(false)
          const [quotaFormError, setQuotaFormError] = React.useState('')
          const [customForm, setCustomForm] = React.useState({
            label: '',
            displayMode: 'money',
            url: '',
            apiKeyEnv: '',
            valuePath: '',
            currency: '',
            accentColor: '#f472b6',
          })
          const [nowTick, setNowTick] = React.useState(() => Date.now())
          const feedbackTimerRef = React.useRef(null)
          const mountedRef = React.useRef(true)
          const quotasReqSeqRef = React.useRef(0)

          React.useEffect(() => {
            mountedRef.current = true
            return () => {
              mountedRef.current = false
              if (feedbackTimerRef.current !== null) {
                window.clearTimeout(feedbackTimerRef.current)
                feedbackTimerRef.current = null
              }
            }
          }, [])

          const loadQuotas = React.useCallback(async (fresh = false) => {
            if (isPreview) return
            const seq = ++quotasReqSeqRef.current
            setQuotasLoading(true)
            try {
              const res = await fetch(fresh ? `${QUOTAS_PATH}?fresh=1` : QUOTAS_PATH, {
                credentials: 'same-origin',
                cache: 'no-store',
              })
              if (!res.ok) return
              const body = await res.json()
              if (mountedRef.current && seq === quotasReqSeqRef.current && body && body.ok === true) {
                setQuotas(body)
                setNowTick(Date.now())
              }
            } catch {
              // Gracefully ignore when quota endpoint is unavailable
            } finally {
              if (mountedRef.current && seq === quotasReqSeqRef.current) {
                setQuotasLoading(false)
              }
            }
          }, [isPreview])

          // Mount-immediate fetch + configurable silent refresh + 30s countdown tick
          const quotasIntervalMs = Math.max(15_000, Math.min(3_600_000, Number(effectiveSettings.quotasRefreshIntervalMs) || QUOTAS_REFRESH_INTERVAL_MS))
          React.useEffect(() => {
            if (isPreview) return () => {}
            void loadQuotas(false)
            const pollTimer = window.setInterval(() => {
              if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
              void loadQuotas(false)
            }, quotasIntervalMs)
            const tickTimer = window.setInterval(() => {
              if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
              setNowTick(Date.now())
            }, 30_000)
            const onVisibility = () => {
              if (typeof document !== 'undefined' && document.visibilityState !== 'hidden') {
                setNowTick(Date.now())
              }
            }
            if (typeof document !== 'undefined') {
              document.addEventListener('visibilitychange', onVisibility)
            }
            return () => {
              window.clearInterval(pollTimer)
              window.clearInterval(tickTimer)
              if (typeof document !== 'undefined') {
                document.removeEventListener('visibilitychange', onVisibility)
              }
            }
          }, [isPreview, loadQuotas, quotasIntervalMs])

          const showFeedback = (msg) => {
            setFeedback(msg)
            if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current)
            feedbackTimerRef.current = window.setTimeout(() => {
              feedbackTimerRef.current = null
              setFeedback('')
            }, 3200)
          }

          const data = isPreview
            ? (preview?.data || {
                stale: false,
                needsYou: [{ id: 'preview-1', kind: 'interaction', title: 'Approve PR merge', summary: 'dsh-persona-panel', route: '/inbox', updatedAt: Date.now() }],
                activeTasks: [{ id: 'preview-t1', title: 'v0.12.0 Home Quota Cards', project: 'dsh-persona-panel', status: 'working', stage: 'develop', progress: 65, source: 'persona', route: '/todos', updatedAt: Date.now() }],
                recentDeliveries: [{ id: 'preview-d1', title: 'v0.11.1 Native Command Home', summary: 'Glass home & Electron CSP', route: '/todos', doneAt: Date.now() }],
                health: { online: true, proxyOnline: true, latencyMs: 14, onlineMachines: 1, totalMachines: 1, activeEngines: { persona: 1, agy: 1, codex: 0, claude: 0 } },
              })
            : liveAttention

          const effectiveQuotas = React.useMemo(() => {
            if (!isPreview) return quotas
            if (preview?.quotas) return preview.quotas
            const baseNow = Date.now()
            return {
              ok: true,
              generatedAt: baseNow,
              anyAvailable: true,
              antigravity: {
                available: true,
                provider: 'antigravity',
                windows: [
                  { group: 'Gemini Models', id: 'five-hour', remainingPercent: 94, resetsAt: new Date(baseNow + 78 * 60_000).toISOString() },
                  { group: 'Gemini Models', id: 'weekly', remainingPercent: 91, resetsAt: new Date(baseNow + 4 * 86_400_000 + 6 * 3600_000).toISOString() },
                  { group: 'Claude and GPT models', id: 'five-hour', remainingPercent: 0, resetsAt: new Date(baseNow + 105 * 60_000).toISOString() },
                  { group: 'Claude and GPT models', id: 'weekly', remainingPercent: 27, resetsAt: new Date(baseNow + 4 * 86_400_000 + 10 * 3600_000).toISOString() },
                ],
              },
              codex: {
                available: true,
                provider: 'codex',
                plan: 'pro',
                windows: [
                  { id: 'primary', usedPercent: 18, remainingPercent: 82, windowDurationMins: 300, resetsAt: Math.floor((baseNow + 140 * 60_000) / 1000) },
                  { id: 'secondary', usedPercent: 36, remainingPercent: 64, windowDurationMins: 10080, resetsAt: Math.floor((baseNow + 5 * 86_400_000) / 1000) },
                ],
              },
              dsh: {
                available: true,
                provider: 'dsh',
                kind: 'money',
                currency: 'CNY',
                total: 68.5,
                toppedUp: 50,
                granted: 18.5,
              },
            }
          }, [isPreview, preview?.quotas, quotas])

          const needsYou = Array.isArray(data?.needsYou) ? data.needsYou : []
          const activeTasks = React.useMemo(() => {
            const raw = Array.isArray(data?.activeTasks) ? [...data.activeTasks] : []
            raw.sort((a, b) => {
              const rank = (s) => (s === 'working' ? 0 : (s === 'waiting' ? 1 : 2))
              const dr = rank(a.status) - rank(b.status)
              if (dr !== 0) return dr
              return (b.updatedAt || 0) - (a.updatedAt || 0)
            })
            return raw
          }, [data?.activeTasks])
          const recentDeliveries = Array.isArray(data?.recentDeliveries) ? data.recentDeliveries : []
          const visibleTasks = tasksExpanded ? activeTasks : activeTasks.slice(0, HOME_TASKS_DEFAULT_LIMIT)
          const hiddenTasksCount = Math.max(0, activeTasks.length - HOME_TASKS_DEFAULT_LIMIT)
          const visibleDeliveries = deliveriesExpanded
            ? recentDeliveries
            : recentDeliveries.slice(0, HOME_DELIVERIES_DEFAULT_LIMIT)
          const hiddenDeliveriesCount = Math.max(0, recentDeliveries.length - HOME_DELIVERIES_DEFAULT_LIMIT)

          const health = data?.health || null
          const hubState = health?.online ? 'online' : (data?.stale ? 'stale' : 'offline')
          const hubStatusLabel = hubState === 'online'
            ? t('home.healthOk')
            : (hubState === 'stale' ? t('home.healthStale') : t('home.healthDown'))

          const activeEngineNames = ['DSH']
          if (health?.activeEngines?.persona > 0 || health?.online) activeEngineNames.push('Persona')
          if (health?.activeEngines?.agy > 0) activeEngineNames.push('AGY')
          if (health?.activeEngines?.codex > 0) activeEngineNames.push('Codex')
          if (health?.activeEngines?.claude > 0) activeEngineNames.push('Claude')

          const kindBadgeLabel = (kind) => {
            if (kind === 'interaction') return t('att.kindInteraction')
            if (kind === 'inbox') return t('att.kindInbox')
            return t('att.kindTodo')
          }

          // Enter in quick input launches a DSH quick chat directly with the prompt
          const handleQuickDshSubmit = (ev) => {
            ev.preventDefault()
            if (isPreview) return
            const trimmed = quickInput.trim()
            setQuickInput('')
            nav.startDshSession(trimmed)
          }

          // Primary button dispatches a Persona long task via /promote (or opens Persona new/main chat when empty)
          const handleDispatchPersonaTask = async () => {
            if (isPreview || dispatching) return
            const trimmed = quickInput.trim()
            if (!trimmed) {
              openExternalSession('/j/new', 'persona:new')
              return
            }
            setDispatching(true)
            try {
              const res = await promoteToPersonaTask({ title: trimmed, cwd: activeCwd || '' }, t)
              showFeedback(res.message)
              if (res.ok) setQuickInput('')
            } finally {
              setDispatching(false)
            }
          }

          const renderQuotaWindowRow = (key, label, remainingPercent, resetsAt) => {
            const pct = Math.max(0, Math.min(100, Number.isFinite(Number(remainingPercent)) ? Number(remainingPercent) : 0))
            const tone = getQuotaTone(pct)
            const exhausted = tone === 'exhausted'
            const resetDetail = formatQuotaResetDetail(resetsAt, t, { now: nowTick, exhausted })
            const barWidth = exhausted ? 0 : (tone === 'low' ? Math.max(4, pct) : pct)
            return h(
              'div',
              { key, className: 'dsh-home-quota-win', 'data-tone': tone },
              h(
                'div',
                { className: 'dsh-home-quota-win-head' },
                h(
                  'span',
                  { className: 'dsh-home-quota-win-label' },
                  h('span', null, label),
                  exhausted &&
                    h('span', { className: 'dsh-home-quota-pill', 'data-tone': 'exhausted' }, t('home.quotaExhausted')),
                  tone === 'low' &&
                    h('span', { className: 'dsh-home-quota-pill', 'data-tone': 'low' }, t('home.quotaLow')),
                ),
                h(
                  'span',
                  { className: 'dsh-home-quota-win-meta' },
                  resetDetail && h('span', { className: 'dsh-home-quota-reset' }, resetDetail),
                  h('span', { className: 'dsh-home-quota-pct' }, t('home.quotaRemaining').replace('{percent}', String(pct))),
                ),
              ),
              h(
                'div',
                {
                  className: 'dsh-home-quota-bar',
                  'data-tone': tone,
                  'data-low': pct <= 20 ? 'true' : 'false',
                  'data-exhausted': exhausted ? 'true' : 'false',
                },
                h('span', { style: { width: `${barWidth}%` } }),
              ),
            )
          }

          const worstWindowsTone = (windows) => {
            let worst = 'normal'
            for (const win of Array.isArray(windows) ? windows : []) {
              const tone = getQuotaTone(win?.remainingPercent)
              if (tone === 'exhausted') return 'exhausted'
              if (tone === 'low') worst = 'low'
            }
            return worst
          }

          const mutateQuotaProviders = React.useCallback(async (payload) => {
            if (isPreview || quotaMutating) return { ok: false }
            setQuotaMutating(true)
            setQuotaFormError('')
            try {
              const res = await fetch(QUOTA_PROVIDERS_PATH, {
                method: 'POST',
                credentials: 'same-origin',
                cache: 'no-store',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(payload),
              })
              const body = await res.json().catch(() => null)
              if (!res.ok || !body?.ok) {
                const errMsg = body?.error || t('home.quotasSaveFailed')
                if (mountedRef.current) setQuotaFormError(errMsg)
                showFeedback(errMsg)
                return { ok: false, error: errMsg }
              }
              await loadQuotas(true)
              return { ok: true, data: body }
            } catch {
              const errMsg = t('home.quotasSaveFailed')
              if (mountedRef.current) setQuotaFormError(errMsg)
              showFeedback(errMsg)
              return { ok: false, error: errMsg }
            } finally {
              if (mountedRef.current) setQuotaMutating(false)
            }
          }, [isPreview, loadQuotas, quotaMutating, t])

          const handleSubmitCustomQuota = async (ev) => {
            ev.preventDefault()
            const label = customForm.label.trim()
            const url = customForm.url.trim()
            const valuePath = customForm.valuePath.trim()
            if (!label || !url || !valuePath) {
              setQuotaFormError(t('home.quotasFormRequired'))
              return
            }
            const isMoney = customForm.displayMode === 'money'
            const currencyOrUnit = customForm.currency.trim()
            const res = await mutateQuotaProviders({
              action: 'add',
              provider: {
                label,
                displayMode: customForm.displayMode,
                url,
                apiKeyEnv: customForm.apiKeyEnv.trim() || undefined,
                valuePath,
                currency: isMoney ? (currencyOrUnit || 'USD') : undefined,
                unit: !isMoney && currencyOrUnit ? currencyOrUnit : undefined,
                accentColor: customForm.accentColor.trim() || '#38bdf8',
              },
            })
            if (res.ok && mountedRef.current) {
              setQuotaAddFormOpen(false)
              setQuotaFormError('')
              setCustomForm({
                label: '',
                displayMode: 'money',
                url: '',
                apiKeyEnv: '',
                valuePath: '',
                currency: '',
                accentColor: '#f472b6',
              })
            }
          }

          const renderQuotaCards = () => {
            const initialLoading = !effectiveQuotas && quotasLoading
            const builtinMeta = {
              antigravity: { id: 'antigravity', label: t('home.quotaAntigravity'), accentColor: '#5eead4', builtin: true, kind: 'windows' },
              codex: { id: 'codex', label: t('home.quotaCodex'), accentColor: '#a78bfa', builtin: true, kind: 'windows' },
              dsh: { id: 'dsh', label: t('home.quotaDsh'), accentColor: '#60a5fa', builtin: true, kind: 'money' },
            }

            const rawProviders = Array.isArray(effectiveQuotas?.providers)
              ? effectiveQuotas.providers
              : [
                  { ...builtinMeta.antigravity, ...(effectiveQuotas?.antigravity || { available: false, provider: 'antigravity' }) },
                  { ...builtinMeta.codex, ...(effectiveQuotas?.codex || { available: false, provider: 'codex' }) },
                  { ...builtinMeta.dsh, ...(effectiveQuotas?.dsh || { available: false, provider: 'dsh' }) },
                ]

            const hideUnavailable = effectiveQuotas?.hideUnavailable === true
            const erasedIds = Array.isArray(effectiveQuotas?.erasedIds) ? effectiveQuotas.erasedIds : []
            const erasedBuiltins = ['antigravity', 'codex', 'dsh']
              .filter((id) => erasedIds.includes(id))
              .map((id) => builtinMeta[id])

            let hiddenUnconfiguredCount = 0
            const visibleProviders = initialLoading
              ? rawProviders
              : rawProviders.filter((item) => {
                  const isUnconfigured = !item?.available && (item?.reason === 'not-installed' || item?.reason === 'not-configured')
                  if (hideUnavailable && isUnconfigured) {
                    hiddenUnconfiguredCount += 1
                    return false
                  }
                  return true
                })

            const computeItemTone = (item) => {
              if (!item?.available) return 'normal'
              if (Array.isArray(item.windows) && item.windows.length > 0) {
                return worstWindowsTone(item.windows)
              }
              if (item.kind === 'money' && typeof item.total === 'number') {
                return item.total <= 0 ? 'exhausted' : (item.total < 5 ? 'low' : 'normal')
              }
              if (item.kind === 'percent' && typeof item.remainingPercent === 'number') {
                return getQuotaTone(item.remainingPercent)
              }
              return 'normal'
            }

            const itemTones = visibleProviders.map(computeItemTone)
            const sectionDotTone = itemTones.includes('exhausted')
              ? 'alert'
              : (itemTones.includes('low') ? 'warn' : 'quota')

            const renderDotStyle = (accentColor) => {
              if (typeof accentColor === 'string' && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/u.test(accentColor)) {
                return { background: accentColor, boxShadow: `0 0 8px ${accentColor}8c` }
              }
              return undefined
            }

            const renderProviderCard = (item, idx) => {
              const id = String(item?.id || item?.provider || `provider-${idx}`)
              const tone = computeItemTone(item)
              const displayLabel = builtinMeta[id]?.label || item?.label || id
              const kind = item?.kind || builtinMeta[id]?.kind || 'metric'
              const isAntigravity = id === 'antigravity'
              const isCodex = id === 'codex'
              const hasWindows = Boolean(item?.available && Array.isArray(item.windows) && item.windows.length > 0)
              const isMoney = Boolean(item?.available && kind === 'money' && typeof item.total === 'number')
              const isPercent = Boolean(item?.available && kind === 'percent' && typeof item.remainingPercent === 'number')
              const isMetric = Boolean(item?.available && !hasWindows && !isMoney && !isPercent && typeof item.value === 'number')

              let badgeNode = null
              if (isAntigravity) {
                badgeNode = tone === 'exhausted'
                  ? h('span', { className: 'dsh-home-quota-pill', 'data-tone': 'exhausted' }, t('home.quotaExhausted'))
                  : tone === 'low'
                    ? h('span', { className: 'dsh-home-quota-pill', 'data-tone': 'low' }, t('home.quotaLow'))
                    : h('span', { className: 'dsh-home-quota-pill' }, 'AGY')
              } else if (isCodex) {
                const codexPlanBadge = item?.plan ? String(item.plan).trim().toUpperCase() : ''
                badgeNode = h(
                  React.Fragment,
                  null,
                  tone === 'exhausted' &&
                    h('span', { className: 'dsh-home-quota-pill', 'data-tone': 'exhausted' }, t('home.quotaExhausted')),
                  codexPlanBadge
                    ? h('span', { className: 'dsh-home-quota-pill', 'data-tone': 'plan' }, codexPlanBadge)
                    : h('span', { className: 'dsh-home-quota-pill' }, 'CLI'),
                )
              } else if (kind === 'money') {
                badgeNode = h(
                  React.Fragment,
                  null,
                  tone === 'exhausted' &&
                    h('span', { className: 'dsh-home-quota-pill', 'data-tone': 'exhausted' }, t('home.quotaExhausted')),
                  h('span', { className: 'dsh-home-quota-pill' }, isMoney && item.currency ? item.currency : (id === 'dsh' ? 'API' : t('home.quotasCustomBadge'))),
                )
              } else {
                badgeNode = h(
                  React.Fragment,
                  null,
                  tone === 'exhausted' &&
                    h('span', { className: 'dsh-home-quota-pill', 'data-tone': 'exhausted' }, t('home.quotaExhausted')),
                  h('span', { className: 'dsh-home-quota-pill' }, item.unit || t('home.quotasCustomBadge')),
                )
              }

              let bodyContent = null
              if (initialLoading) {
                bodyContent = h('div', { className: 'dsh-home-quota-empty' }, t('home.quotaCardLoading'))
              } else if (!item?.available) {
                bodyContent = h('div', { className: 'dsh-home-quota-empty' }, formatQuotaUnavailableReason(item?.reason, t))
              } else if (isAntigravity && hasWindows) {
                const agyGroups = groupAntigravityWindows(item.windows)
                bodyContent = agyGroups.map((grp) =>
                  h(
                    'div',
                    { key: grp.group, className: 'dsh-home-quota-group' },
                    h('div', { className: 'dsh-home-quota-group-title' }, grp.group),
                    grp.windows.map((win, wIdx) =>
                      renderQuotaWindowRow(
                        `${grp.group}-${win.id}-${wIdx}`,
                        win.id === 'weekly' ? t('home.windowWeekly') : t('home.windowFiveHour'),
                        win.remainingPercent,
                        win.resetsAt,
                      ),
                    ),
                  ),
                )
              } else if (hasWindows) {
                bodyContent = item.windows.map((win, wIdx) =>
                  renderQuotaWindowRow(
                    `${win.id || wIdx}-${wIdx}`,
                    isCodex ? formatCodexWindowLabel(win, t) : (win.label || win.id || String(wIdx + 1)),
                    win.remainingPercent,
                    win.resetsAt,
                  ),
                )
              } else if (isMoney) {
                const toppedUp = typeof item.toppedUp === 'number' && Number.isFinite(item.toppedUp) ? item.toppedUp : null
                const granted = typeof item.granted === 'number' && Number.isFinite(item.granted) ? item.granted : null
                const hasWalletBreakdown = toppedUp !== null || granted !== null
                const walletSum = Math.max(0, (toppedUp ?? 0) + (granted ?? 0))
                const topupRatio = walletSum > 0 ? Math.round(((toppedUp ?? 0) / walletSum) * 100) : 0
                const grantRatio = walletSum > 0 ? Math.max(0, 100 - topupRatio) : 0
                bodyContent = h(
                  React.Fragment,
                  null,
                  h(
                    'div',
                    { className: 'dsh-home-quota-balance-hero' },
                    h('span', { className: 'dsh-home-quota-balance-caption' }, t('home.quotaAvailableTotal')),
                    h('span', { className: 'dsh-home-quota-amount' }, formatCurrencyAmount(item.currency, item.total)),
                  ),
                  hasWalletBreakdown && walletSum > 0 &&
                    h(
                      'div',
                      { className: 'dsh-home-quota-wallet-bar', 'aria-hidden': 'true' },
                      topupRatio > 0 && h('span', { className: 'dsh-home-quota-wallet-seg-topup', style: { width: `${topupRatio}%` } }),
                      grantRatio > 0 && h('span', { className: 'dsh-home-quota-wallet-seg-grant', style: { width: `${grantRatio}%` } }),
                    ),
                  hasWalletBreakdown &&
                    h(
                      'div',
                      { className: 'dsh-home-quota-sub' },
                      `${t('home.quotaToppedUp')} ${formatCurrencyAmount(item.currency, toppedUp ?? 0)} · ${t('home.quotaGranted')} ${formatCurrencyAmount(item.currency, granted ?? 0)}`,
                    ),
                  !hasWalletBreakdown && typeof item.secondaryValue === 'number' &&
                    h(
                      'div',
                      { className: 'dsh-home-quota-sub' },
                      `${t('home.quotasMetricSecondary')} ${formatCurrencyAmount(item.currency, item.secondaryValue)}`,
                    ),
                )
              } else if (isPercent) {
                const pct = Math.max(0, Math.min(100, Math.round(item.remainingPercent)))
                bodyContent = h(
                  React.Fragment,
                  null,
                  renderQuotaWindowRow(`${id}-pct`, item.unit || displayLabel, pct, item.resetsAt),
                  typeof item.secondaryValue === 'number' &&
                    h(
                      'div',
                      { className: 'dsh-home-quota-sub' },
                      `${t('home.quotasMetricSecondary')}: ${item.secondaryValue}${item.unit ? ` ${item.unit}` : ''}`,
                    ),
                )
              } else if (isMetric) {
                bodyContent = h(
                  React.Fragment,
                  null,
                  h(
                    'div',
                    { className: 'dsh-home-quota-balance-hero' },
                    item.unit && h('span', { className: 'dsh-home-quota-balance-caption' }, item.unit),
                    h('span', { className: 'dsh-home-quota-amount' }, `${item.value}${item.unit ? ` ${item.unit}` : ''}`),
                  ),
                  typeof item.secondaryValue === 'number' &&
                    h(
                      'div',
                      { className: 'dsh-home-quota-sub' },
                      `${t('home.quotasMetricSecondary')}: ${item.secondaryValue}${item.unit ? ` ${item.unit}` : ''}`,
                    ),
                )
              } else {
                bodyContent = h('div', { className: 'dsh-home-quota-empty' }, formatQuotaUnavailableReason(item?.reason, t))
              }

              return h(
                'article',
                {
                  key: id,
                  className: 'dsh-home-quota-card',
                  'data-provider': id,
                  'data-kind': kind,
                  'data-tone': tone,
                },
                h(
                  'div',
                  { className: 'dsh-home-quota-top' },
                  h(
                    'span',
                    { className: 'dsh-home-quota-brand' },
                    h('span', {
                      className: 'dsh-home-quota-dot',
                      'data-provider': id,
                      style: !builtinMeta[id] ? renderDotStyle(item?.accentColor) : undefined,
                    }),
                    h('span', { className: 'dsh-home-quota-name' }, displayLabel),
                  ),
                  h(
                    'span',
                    { className: 'dsh-home-quota-badges' },
                    badgeNode,
                    quotaManageOpen &&
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'dsh-home-quota-erase-btn',
                          'data-action': 'erase-quota-provider',
                          'data-provider-id': id,
                          title: t('home.quotasEraseTitle'),
                          disabled: isPreview || quotaMutating,
                          onClick: () => void mutateQuotaProviders({ action: 'erase', id }),
                        },
                        t('home.quotasErase'),
                      ),
                  ),
                ),
                h('div', { className: 'dsh-home-quota-body' }, bodyContent),
              )
            }

            const renderedCards = visibleProviders.map(renderProviderCard)
            const countAttr = renderedCards.length <= 4 ? String(renderedCards.length) : 'many'

            const updatedClock = effectiveQuotas?.generatedAt ? formatClockTime(effectiveQuotas.generatedAt) : ''
            const updatedLabel = quotasLoading
              ? t('home.quotasRefreshing')
              : (updatedClock ? t('home.quotasUpdatedAt').replace('{time}', updatedClock) : '')

            return h(
              'section',
              { key: 'quotas', className: 'dsh-home-glass dsh-home-quotas-section', 'data-module': 'provider-quotas', 'data-section-id': 'quotas' },
              h(
                'div',
                { className: 'dsh-home-quotas-head' },
                h(
                  'span',
                  { className: 'dsh-home-quotas-title' },
                  h('span', { className: 'dsh-home-panel-dot', 'data-tone': sectionDotTone }),
                  h('span', null, t('home.quotasTitle')),
                  hiddenUnconfiguredCount > 0 &&
                    h(
                      'span',
                      { className: 'dsh-home-quotas-hidden-pill', 'data-hidden-count': String(hiddenUnconfiguredCount) },
                      t('home.quotasHiddenCount').replace('{count}', String(hiddenUnconfiguredCount)),
                    ),
                ),
                h(
                  'div',
                  { className: 'dsh-home-quotas-tools' },
                  updatedLabel && h('span', { className: 'dsh-home-quotas-updated' }, updatedLabel),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-home-quotas-manage-btn',
                      'data-action': 'toggle-manage-quotas',
                      'data-active': quotaManageOpen ? 'true' : 'false',
                      onClick: () => {
                        setQuotaManageOpen((prev) => !prev)
                        setQuotaFormError('')
                      },
                    },
                    quotaManageOpen ? t('home.quotasManageDone') : t('home.quotasManage'),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-home-quotas-refresh-btn',
                      'data-action': 'refresh-quotas',
                      disabled: isPreview || quotasLoading,
                      onClick: () => void loadQuotas(true),
                    },
                    h(QuotaRefreshIcon, { spinning: quotasLoading }),
                    h('span', null, t('home.quotasRefresh')),
                  ),
                ),
              ),
              quotaManageOpen &&
                h(
                  'div',
                  { className: 'dsh-home-quotas-manage-bar', 'data-panel': 'quota-manage' },
                  h(
                    'div',
                    { className: 'dsh-home-quotas-manage-row' },
                    h(
                      'label',
                      { className: 'dsh-home-quotas-switch' },
                      h('input', {
                        type: 'checkbox',
                        'data-action': 'toggle-hide-unavailable',
                        checked: hideUnavailable,
                        disabled: isPreview || quotaMutating,
                        onChange: (ev) =>
                          void mutateQuotaProviders({
                            action: 'set-preferences',
                            hideUnavailable: Boolean(ev.target.checked),
                          }),
                      }),
                      h('span', null, t('home.quotasAutoHide')),
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'dsh-home-quotas-manage-btn',
                        'data-action': 'toggle-add-quota-form',
                        'data-active': quotaAddFormOpen ? 'true' : 'false',
                        onClick: () => {
                          setQuotaAddFormOpen((prev) => !prev)
                          setQuotaFormError('')
                        },
                      },
                      t('home.quotasAddCustomToggle'),
                    ),
                  ),
                  erasedBuiltins.length > 0 &&
                    h(
                      'div',
                      { className: 'dsh-home-quotas-restore-row', 'data-panel': 'quota-restore' },
                      h('span', null, `${t('home.quotasRestoreBuiltins')}:`),
                      erasedBuiltins.map((meta) =>
                        h(
                          'button',
                          {
                            key: meta.id,
                            type: 'button',
                            className: 'dsh-home-quotas-restore-chip',
                            'data-action': 'restore-quota-provider',
                            'data-provider-id': meta.id,
                            disabled: isPreview || quotaMutating,
                            onClick: () => void mutateQuotaProviders({ action: 'add', id: meta.id }),
                          },
                          `+ ${meta.label}`,
                        ),
                      ),
                    ),
                  quotaAddFormOpen &&
                    h(
                      'form',
                      {
                        className: 'dsh-home-quotas-form',
                        'data-panel': 'quota-add-form',
                        onSubmit: handleSubmitCustomQuota,
                      },
                      h(
                        'div',
                        { className: 'dsh-home-quotas-field' },
                        h('label', null, t('home.quotasFormLabel')),
                        h('input', {
                          type: 'text',
                          className: 'dsh-home-quotas-input',
                          value: customForm.label,
                          placeholder: t('home.quotasFormLabelPh'),
                          onChange: (ev) => setCustomForm((prev) => ({ ...prev, label: ev.target.value })),
                        }),
                      ),
                      h(
                        'div',
                        { className: 'dsh-home-quotas-field' },
                        h('label', null, t('home.quotasFormMode')),
                        h(
                          'select',
                          {
                            className: 'dsh-home-quotas-input',
                            value: customForm.displayMode,
                            onChange: (ev) => setCustomForm((prev) => ({ ...prev, displayMode: ev.target.value })),
                          },
                          h('option', { value: 'money' }, t('home.quotasModeMoney')),
                          h('option', { value: 'percent' }, t('home.quotasModePercent')),
                          h('option', { value: 'metric' }, t('home.quotasModeMetric')),
                        ),
                      ),
                      h(
                        'div',
                        { className: 'dsh-home-quotas-field', 'data-wide': 'true' },
                        h('label', null, t('home.quotasFormUrl')),
                        h('input', {
                          type: 'url',
                          className: 'dsh-home-quotas-input',
                          value: customForm.url,
                          placeholder: t('home.quotasFormUrlPh'),
                          onChange: (ev) => setCustomForm((prev) => ({ ...prev, url: ev.target.value })),
                        }),
                      ),
                      h(
                        'div',
                        { className: 'dsh-home-quotas-field' },
                        h('label', null, t('home.quotasFormEnv')),
                        h('input', {
                          type: 'text',
                          className: 'dsh-home-quotas-input',
                          value: customForm.apiKeyEnv,
                          placeholder: t('home.quotasFormEnvPh'),
                          onChange: (ev) => setCustomForm((prev) => ({ ...prev, apiKeyEnv: ev.target.value })),
                        }),
                      ),
                      h(
                        'div',
                        { className: 'dsh-home-quotas-field' },
                        h('label', null, t('home.quotasFormValuePath')),
                        h('input', {
                          type: 'text',
                          className: 'dsh-home-quotas-input',
                          value: customForm.valuePath,
                          placeholder: t('home.quotasFormValuePathPh'),
                          onChange: (ev) => setCustomForm((prev) => ({ ...prev, valuePath: ev.target.value })),
                        }),
                      ),
                      h(
                        'div',
                        { className: 'dsh-home-quotas-field' },
                        h('label', null, t('home.quotasFormCurrency')),
                        h('input', {
                          type: 'text',
                          className: 'dsh-home-quotas-input',
                          value: customForm.currency,
                          placeholder: t('home.quotasFormCurrencyPh'),
                          onChange: (ev) => setCustomForm((prev) => ({ ...prev, currency: ev.target.value })),
                        }),
                      ),
                      h(
                        'div',
                        { className: 'dsh-home-quotas-field' },
                        h('label', null, t('home.quotasFormColor')),
                        h('input', {
                          type: 'text',
                          className: 'dsh-home-quotas-input',
                          value: customForm.accentColor,
                          placeholder: '#f472b6',
                          onChange: (ev) => setCustomForm((prev) => ({ ...prev, accentColor: ev.target.value })),
                        }),
                      ),
                      h(
                        'div',
                        { className: 'dsh-home-quotas-form-actions' },
                        quotaFormError && h('span', { className: 'dsh-home-quotas-form-error' }, quotaFormError),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'dsh-home-quotas-manage-btn',
                            onClick: () => {
                              setQuotaAddFormOpen(false)
                              setQuotaFormError('')
                            },
                          },
                          t('home.quotasFormCancel'),
                        ),
                        h(
                          'button',
                          {
                            type: 'submit',
                            className: 'dsh-home-quotas-refresh-btn',
                            'data-action': 'submit-custom-quota',
                            disabled: isPreview || quotaMutating,
                          },
                          quotaMutating ? t('home.quotasFormSubmitting') : t('home.quotasFormSubmit'),
                        ),
                      ),
                    ),
                ),
              renderedCards.length === 0
                ? h(
                    'div',
                    { className: 'dsh-home-quotas-empty-bar', 'data-count': '0' },
                    h(
                      'span',
                      null,
                      hiddenUnconfiguredCount > 0
                        ? t('home.quotasEmptyHidden').replace('{count}', String(hiddenUnconfiguredCount))
                        : t('home.quotasEmptyTitle'),
                    ),
                    h(
                      'div',
                      { className: 'dsh-home-quotas-empty-actions' },
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'dsh-home-quotas-manage-btn',
                          'data-action': 'empty-manage-quotas',
                          onClick: () => setQuotaManageOpen(true),
                        },
                        t('home.quotasManage'),
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'dsh-home-quotas-refresh-btn',
                          'data-action': 'empty-add-quota',
                          onClick: () => {
                            setQuotaManageOpen(true)
                            setQuotaAddFormOpen(true)
                          },
                        },
                        t('home.quotasAddSource'),
                      ),
                    ),
                  )
                : h(
                    'div',
                    {
                      className: 'dsh-home-quotas-grid',
                      'data-count': countAttr,
                      'data-visible-count': String(renderedCards.length),
                    },
                    renderedCards,
                  ),
            )
          }

          const personaOffline = Boolean(
            preview?.attention
              ? preview.attention.online === false
              : (data && (data.online === false || data.health?.online === false)),
          )
          const hidePersonaSections = personaOffline && effectiveSettings.autoHidePersonaSectionsWhenOffline !== false
          const homeSectionsConfig = Array.isArray(effectiveSettings.homeSections) && effectiveSettings.homeSections.length > 0
            ? effectiveSettings.homeSections
            : DEFAULT_HOME_SECTIONS

          const personaOnlyIds = new Set(['needsYou', 'tasks', 'deliveries'])
          const activeHomeSectionIds = homeSectionsConfig
            .filter((s) => s && s.enabled !== false && (!hidePersonaSections || !personaOnlyIds.has(s.id)))
            .map((s) => s.id)

          return h(
            'div',
            {
              className: 'dsh-home-shell',
              'data-screen': 'command-center',
              'data-standalone': standalone ? 'true' : 'false',
              'data-glass-preset': effectiveSettings.glassPreset || 'smoky',
              'data-persona-offline-compact': hidePersonaSections ? 'true' : 'false',
            },
            h(
              'div',
              { className: 'dsh-home-inner' },
              // Top Command Bar: Greeting + Live Health Pills + Single-Row Dual-Track Launch + Settings
              h(
                'header',
                { className: 'dsh-home-glass dsh-home-topbar' },
                h(
                  'div',
                  { className: 'dsh-home-topbar-left', 'data-module': 'system-health' },
                  h('span', { className: 'dsh-home-greeting' }, `${t(getGreetingKey())} · ${t('home.title')}`),
                  h(
                    'div',
                    { className: 'dsh-home-health-pills' },
                    hidePersonaSections &&
                      h(
                        'span',
                        { className: 'dsh-home-health-pill dsh-home-local-pill', 'data-pill': 'persona-local-mode' },
                        h('span', { className: 'dsh-att-dot', 'data-state': 'offline' }),
                        t('home.personaOfflineLocalMode'),
                      ),
                    !hidePersonaSections &&
                      h(
                        'span',
                        { className: 'dsh-home-health-pill' },
                        h('span', { className: 'dsh-att-dot', 'data-state': hubState }),
                        `${t('home.healthHub')} ${hubStatusLabel}`,
                        typeof health?.latencyMs === 'number' && ` ${t('home.healthLatency').replace('{ms}', String(health.latencyMs))}`,
                      ),
                    !hidePersonaSections &&
                      h(
                        'span',
                        { className: 'dsh-home-health-pill' },
                        h('span', { className: 'dsh-att-dot', 'data-state': health?.proxyOnline !== false ? 'online' : 'offline' }),
                        `${t('home.healthProxy')} ${health?.proxyOnline !== false ? t('home.healthOk') : t('home.healthDown')}`,
                      ),
                    !hidePersonaSections &&
                      h(
                        'span',
                        { className: 'dsh-home-health-pill' },
                        `${t('home.healthMachines')} ${health?.onlineMachines ?? 0}/${health?.totalMachines ?? 0}`,
                      ),
                    h(
                      'span',
                      { className: 'dsh-home-health-pill' },
                      activeEngineNames.join(' · '),
                    ),
                  ),
                ),
                h(
                  'div',
                  { className: 'dsh-home-topbar-right', 'data-module': 'dual-track-launch' },
                  h(
                    'form',
                    { className: 'dsh-home-launch-form', onSubmit: handleQuickDshSubmit },
                    h('input', {
                      type: 'text',
                      className: 'dsh-home-launch-input',
                      value: quickInput,
                      placeholder: t('home.launchPlaceholder'),
                      disabled: isPreview || dispatching,
                      onChange: (e) => setQuickInput(e.target.value),
                    }),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'dsh-home-launch-btn',
                        'data-primary': 'true',
                        disabled: isPreview || dispatching,
                        onClick: () => void handleDispatchPersonaTask(),
                      },
                      t('home.launchSubmit'),
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'dsh-home-settings-btn',
                        'data-action': 'open-plugin-settings',
                        onClick: () => setSettingsOpen(true),
                      },
                      `⚙ ${t('settings.open')}`,
                    ),
                  ),
                ),
              ),
              feedback && h('div', { className: 'dsh-home-feedback', role: 'status' }, feedback),
              (() => {
                const renderSectionById = (id) => {
                  if (id === 'quotas') return renderQuotaCards()
                  if (id === 'needsYou') {
                    return h(
                      'section',
                      {
                        key: 'needsYou',
                        className: 'dsh-home-glass dsh-home-panel',
                        'data-module': 'needs-decision',
                        'data-section-id': 'needsYou',
                        'data-alert': needsYou.length > 0 ? 'true' : 'false',
                      },
                      h(
                        'div',
                        { className: 'dsh-home-panel-head' },
                        h(
                          'span',
                          { className: 'dsh-home-panel-title' },
                          h('span', { className: 'dsh-home-panel-dot', 'data-tone': 'alert' }),
                          t('home.needsTitle'),
                        ),
                        h(
                          'span',
                          { className: 'dsh-att-sec-badge', 'data-alert': needsYou.length > 0 ? 'true' : 'false' },
                          String(needsYou.length),
                        ),
                      ),
                      h(
                        'div',
                        { className: 'dsh-home-stack' },
                        needsYou.length === 0
                          ? h(
                              'div',
                              { className: 'dsh-home-empty-clean' },
                              h('span', { className: 'dsh-home-empty-check', 'aria-hidden': 'true' }, '✓'),
                              h('span', null, t('home.emptyNeedsClean')),
                            )
                          : needsYou.map((item) =>
                              h(
                                'div',
                                { key: item.id, className: 'dsh-home-needs-card' },
                                h(
                                  'div',
                                  { className: 'dsh-home-item-main' },
                                  h(
                                    'div',
                                    { className: 'dsh-home-item-top' },
                                    h('span', { className: 'dsh-unified-ws-badge', 'data-source': 'persona', style: resolveEngineStyle('persona') }, kindBadgeLabel(item.kind)),
                                    h('span', { className: 'dsh-home-item-title' }, item.title),
                                  ),
                                  (item.summary || item.project) &&
                                    h('span', { className: 'dsh-home-item-sub' }, item.summary || item.project),
                                ),
                                item.updatedAt > 0 &&
                                  h('span', { className: 'dsh-home-item-time' }, formatRelative(item.updatedAt, t)),
                                h(
                                  'button',
                                  {
                                    type: 'button',
                                    className: 'dsh-home-action-btn',
                                    onClick: () => !isPreview && openExternalSession(item.route, item.id),
                                  },
                                  t('home.handleNow'),
                                ),
                              ),
                            ),
                      ),
                    )
                  }
                  if (id === 'tasks') {
                    return h(
                      'section',
                      { key: 'tasks', className: 'dsh-home-glass dsh-home-panel', 'data-module': 'live-tasks', 'data-section-id': 'tasks' },
                      h(
                        'div',
                        { className: 'dsh-home-panel-head' },
                        h(
                          'span',
                          { className: 'dsh-home-panel-title' },
                          h('span', { className: 'dsh-home-panel-dot', 'data-tone': 'active' }),
                          t('home.tasksTitle'),
                        ),
                        h('span', { className: 'dsh-att-sec-badge' }, String(activeTasks.length)),
                      ),
                      h(
                        'div',
                        { className: 'dsh-home-stack' },
                        activeTasks.length === 0
                          ? h('div', { className: 'dsh-home-empty-clean' }, t('att.emptyTasks'))
                          : h(
                              React.Fragment,
                              null,
                              visibleTasks.map((task) =>
                                h(
                                  'button',
                                  {
                                    key: task.id,
                                    type: 'button',
                                    className: 'dsh-home-task-row',
                                    onClick: () => !isPreview && openExternalSession(task.route, task.id, task.cwd || ''),
                                  },
                                  task.status === 'working' &&
                                    h('span', { className: 'dsh-unified-ws-spinner', 'aria-hidden': 'true' }),
                                  h(
                                    'div',
                                    { className: 'dsh-home-item-main' },
                                    h('span', { className: 'dsh-home-item-title' }, task.title),
                                    h(
                                      'span',
                                      { className: 'dsh-home-item-sub' },
                                      [
                                        task.project,
                                        task.stage || (task.status === 'working' ? t('att.statusWorking') : t('att.statusWaiting')),
                                        typeof task.progress === 'number' ? `${task.progress}%` : '',
                                      ]
                                        .filter(Boolean)
                                        .join(' · '),
                                    ),
                                    typeof task.progress === 'number' &&
                                      h(
                                        'div',
                                        { className: 'dsh-att-progress' },
                                        h('div', { className: 'dsh-att-progress-fill', style: { width: `${task.progress}%` } }),
                                      ),
                                  ),
                                  h(
                                    'div',
                                    { className: 'dsh-home-task-meta' },
                                    task.updatedAt > 0 &&
                                      h('span', { className: 'dsh-home-item-time' }, formatRelative(task.updatedAt, t)),
                                    h('span', { className: 'dsh-unified-ws-badge', 'data-source': task.source || 'persona', style: resolveEngineStyle(task.source || 'persona') }, formatSourceLabel(task.source || 'persona')),
                                  ),
                                ),
                              ),
                              hiddenTasksCount > 0 &&
                                h(
                                  'button',
                                  {
                                    type: 'button',
                                    className: 'dsh-home-more-btn',
                                    'data-action': 'toggle-home-tasks',
                                    'aria-expanded': tasksExpanded,
                                    onClick: () => setTasksExpanded(v => !v),
                                  },
                                  tasksExpanded
                                    ? t('home.collapseTasks')
                                    : t('home.expandAllTasks').replace('{n}', String(hiddenTasksCount)),
                                ),
                            ),
                      ),
                    )
                  }
                  if (id === 'deliveries') {
                    return h(
                      'section',
                      { key: 'deliveries', className: 'dsh-home-glass dsh-home-panel', 'data-module': 'recent-deliveries', 'data-section-id': 'deliveries' },
                      h(
                        'div',
                        { className: 'dsh-home-panel-head' },
                        h(
                          'span',
                          { className: 'dsh-home-panel-title' },
                          h('span', { className: 'dsh-home-panel-dot', 'data-tone': 'done' }),
                          t('home.deliveriesTitle'),
                        ),
                        h('span', { className: 'dsh-att-sec-badge' }, String(recentDeliveries.length)),
                      ),
                      h(
                        'div',
                        { className: 'dsh-home-stack' },
                        recentDeliveries.length === 0
                          ? h('div', { className: 'dsh-home-empty-clean' }, t('att.emptyDeliveries'))
                          : h(
                              React.Fragment,
                              null,
                              visibleDeliveries.map((deliv) =>
                                h(
                                  'div',
                                  { key: deliv.id, className: 'dsh-home-delivery-row' },
                                  h(
                                    'button',
                                    {
                                      type: 'button',
                                      className: 'dsh-home-delivery-click',
                                      onClick: () => !isPreview && openExternalSession(deliv.route, deliv.id),
                                    },
                                    h('span', { className: 'dsh-home-item-title' }, deliv.title),
                                    (deliv.summary || deliv.project) &&
                                      h('span', { className: 'dsh-home-item-sub' }, deliv.summary || deliv.project),
                                  ),
                                  deliv.doneAt > 0 &&
                                    h('span', { className: 'dsh-home-item-time' }, formatRelative(deliv.doneAt, t)),
                                  h(
                                    'button',
                                    {
                                      type: 'button',
                                      className: 'dsh-home-quote-btn',
                                      title: t('att.insertToDsh'),
                                      onClick: async () => {
                                        if (isPreview) return
                                        const res = await quoteDeliveryToDsh(deliv, t)
                                        showFeedback(res.message)
                                      },
                                    },
                                    `↩ ${t('home.quoteAction')}`,
                                  ),
                                ),
                              ),
                              hiddenDeliveriesCount > 0 &&
                                h(
                                  'button',
                                  {
                                    type: 'button',
                                    className: 'dsh-home-more-btn',
                                    'aria-expanded': deliveriesExpanded,
                                    onClick: () => setDeliveriesExpanded(v => !v),
                                  },
                                  deliveriesExpanded
                                    ? t('home.collapseTasks')
                                    : t('home.expandAllTasks').replace('{n}', String(hiddenDeliveriesCount)),
                                ),
                            ),
                      ),
                    )
                  }
                  return null
                }

                const out = []
                for (let i = 0; i < activeHomeSectionIds.length; i++) {
                  const id = activeHomeSectionIds[i]
                  if (
                    id === 'needsYou' &&
                    activeHomeSectionIds[i + 1] === 'tasks' &&
                    activeHomeSectionIds[i + 2] === 'deliveries'
                  ) {
                    out.push(
                      h(
                        'div',
                        { key: 'persona-columns', className: 'dsh-home-columns' },
                        renderSectionById('needsYou'),
                        h(
                          'div',
                          { className: 'dsh-home-right-col' },
                          renderSectionById('tasks'),
                          renderSectionById('deliveries'),
                        ),
                      ),
                    )
                    i += 2
                    continue
                  }
                  if (id === 'analytics') {
                    out.push(
                      h(
                        'section',
                        {
                          key: 'analytics',
                          className: 'dsh-home-glass dsh-home-telemetry-section',
                          'data-screen': 'second-screen-telemetry',
                          'data-section-id': 'analytics',
                        },
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'dsh-home-telemetry-toggle',
                            'aria-expanded': telemetryOpen,
                            onClick: () => setTelemetryOpen(v => !v),
                          },
                          h('span', null, t('home.telemetryToggle')),
                          h(
                            'span',
                            { className: 'dsh-home-telemetry-toggle-hint' },
                            telemetryOpen ? `▴ ${t('home.telemetryCollapse')}` : `▾ ${t('home.telemetryExpand')}`,
                          ),
                        ),
                        telemetryOpen &&
                          !isPreview &&
                          h(AnalyticsDashboard, { t, compact: true }),
                      ),
                    )
                    continue
                  }
                  const node = renderSectionById(id)
                  if (node) out.push(node)
                }
                return out
              })(),
            ),
            h(PluginSettingsModal, {
              open: settingsOpen,
              onClose: () => setSettingsOpen(false),
              settingsState: effectiveSettingsState,
              onMutate: mutatePluginSettings,
              t,
              isPreview,
            }),
          )
        }

        function NativeHomePage() {
          const t = ctx.locale.bind(NS)
          return h(HomeCommandCenter, { t, standalone: true })
        }

        function HomeTelemetryWidget(props) {
          const t = ctx.locale.bind(NS)
          return h(HomeCommandCenter, { t, preview: props?.preview || null, standalone: false })
        }

        // Resolve native home panel id with backward compatibility when @vlln/dsh-home is also enabled
        let resolvedHomePanelId = HOME_PANEL_ID
        const hasExternalHomePanel = () => {
          try {
            if (typeof ctx.slots.entries === 'function') {
              return ctx.slots.entries('main').some((entry) => entry?.options?.key === HOME_PANEL_ID)
            }
          } catch {}
          return false
        }

        ctx.slots.inject('main', () => {
          const disposers = []
          disposers.push(
            ctx.slots.register(
              {
                name: 'main',
                key: PANEL_ID,
                locale: NS,
              },
              PersonaPage,
            ),
          )
          const preferredKey = hasExternalHomePanel() ? HOME_FALLBACK_PANEL_ID : HOME_PANEL_ID
          try {
            resolvedHomePanelId = preferredKey
            disposers.push(
              ctx.slots.register(
                {
                  name: 'main',
                  key: preferredKey,
                  locale: NS,
                },
                NativeHomePage,
              ),
            )
          } catch {
            try {
              resolvedHomePanelId = HOME_FALLBACK_PANEL_ID
              disposers.push(
                ctx.slots.register(
                  {
                    name: 'main',
                    key: HOME_FALLBACK_PANEL_ID,
                    locale: NS,
                  },
                  NativeHomePage,
                ),
              )
            } catch {}
          }
          return () => {
            for (const off of disposers) {
              try { if (typeof off === 'function') off() } catch {}
            }
          }
        })

        // Keep @vlln/dsh-home widget compatibility when user re-enables dsh-home in the future
        ctx.inject(['homeWidgets'], (scoped) => {
          const registry = scoped.get('homeWidgets')
          if (!registry || typeof registry.register !== 'function') return
          try {
            scoped.effect(
              () =>
                registry.register({
                  typeId: 'dsh-persona-panel:telemetry',
                  apiVersion: 1,
                  title: () => ctx.locale.bind(NS)('home.widgetCommandTitle'),
                  description: () => ctx.locale.bind(NS)('home.widgetCommandDesc'),
                  source: 'dsh-persona-panel',
                  configVersion: 1,
                  defaultConfig: () => ({}),
                  validateConfig: () => true,
                  defaults: {
                    size: 'l',
                    height: 10,
                    minWidth: 6,
                    maxWidth: 12,
                    minHeight: 6,
                    maxHeight: 20,
                  },
                  Content: HomeTelemetryWidget,
                }),
              'dsh-persona-panel: home widget',
            )
            scoped.effect(
              () =>
                registry.register({
                  typeId: 'dsh-persona-panel:command-center',
                  apiVersion: 1,
                  title: () => ctx.locale.bind(NS)('home.widgetCommandTitle'),
                  description: () => ctx.locale.bind(NS)('home.widgetCommandDesc'),
                  icon: PersonaPanelIcon,
                  source: 'dsh-persona-panel',
                  configVersion: 1,
                  defaultConfig: () => ({}),
                  validateConfig: () => true,
                  sizing: {
                    default: { w: 12, h: 10 },
                    supported: [
                      { w: 12, h: 10 },
                      { w: 12, h: 14 },
                      { w: 8, h: 10 },
                      { w: 8, h: 8 },
                    ],
                  },
                  Content: HomeTelemetryWidget,
                }),
              'dsh-persona-panel: command center widget',
            )
          } catch {}
        })

        ctx.slots.inject('sidebar.panellist', () => {
          const disposers = []
          try {
            disposers.push(
              ctx.slots.register(
                {
                  name: 'sidebar.panellist',
                  id: resolvedHomePanelId,
                  order: -10,
                  label: () => ctx.locale.bind(NS)('home.panelTitle'),
                  locale: NS,
                },
                HomePanelIcon,
              ),
            )
          } catch {}
          disposers.push(
            ctx.slots.register(
              {
                name: 'sidebar.panellist',
                id: PANEL_ID,
                order: -5,
                label: () => ctx.locale.bind(NS)('panel.title'),
                locale: NS,
              },
              PersonaPanelIcon,
            ),
          )
          return () => {
            for (const off of disposers) {
              try { if (typeof off === 'function') off() } catch {}
            }
          }
        })

        ctx.effect(
          () => installBrandHomeEntry(ctx, () => resolvedHomePanelId),
          'dsh-persona-panel: brand home entry',
        )

        ctx.slots.inject('sidebar.workspaces', () =>
          ctx.slots.register(
            {
              name: 'sidebar.workspaces',
              priority: -10,
              locale: NS,
            },
            UnifiedWorkspaces,
          ),
        )

        // Default landing on startup: open Native Command Home when enabled and user has not navigated
        ctx.effect(() => {
          if (!isAutoLandingEnabled() || userNavigated) return () => {}
          let cancelled = false
          const timer = window.setTimeout(() => {
            if (cancelled || userNavigated || !isAutoLandingEnabled()) return
            try {
              ctx.layout.selectPanel(resolvedHomePanelId)
            } catch {}
          }, 0)
          return () => {
            cancelled = true
            window.clearTimeout(timer)
          }
        }, 'dsh-persona-panel: default landing')
      },
    }
  },
})
