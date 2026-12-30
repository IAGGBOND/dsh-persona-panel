import type {
  EngineAdapterDef,
  GlassPreset,
  HomeSectionConfig,
  PluginSettings,
  RouteTabConfig,
} from '../shared/types'

export const NS = 'personaPanel'
export const PANEL_ID = 'persona'
export const HOME_PANEL_ID = 'home'
export const HOME_FALLBACK_PANEL_ID = 'persona-home'
export const LAUNCH_PATH = '/api/dsh-persona-panel/launch'
export const SESSIONS_PATH = '/api/dsh-persona-panel/sessions'
export const FILE_PATH = '/api/dsh-persona-panel/file'
export const TELEMETRY_PATH = '/api/dsh-persona-panel/telemetry'
export const ARCHIVE_PATH = '/api/dsh-persona-panel/archive'
export const ANALYTICS_PATH = '/api/dsh-persona-panel/analytics'
export const ATTENTION_PATH = '/api/dsh-persona-panel/attention'
export const PROMOTE_PATH = '/api/dsh-persona-panel/promote'
export const QUOTAS_PATH = '/api/dsh-persona-panel/quotas'
export const QUOTA_PROVIDERS_PATH = '/api/dsh-persona-panel/quotas/providers'
export const QUOTA_REFRESH_PATH = '/api/dsh-persona-panel/quotas/refresh'
export const TOKEN_PATH = '/api/dsh-persona-panel/token'
export const SETTINGS_PATH = '/api/dsh-persona-panel/settings'
export const DOCS_PATH = '/api/dsh-persona-panel/docs'
export const TODOS_PATH = '/api/dsh-persona-panel/todos'
export const ANALYTICS_ROUTE = '/__analytics__'
export const TODOS_ROUTE = '/__todos__'
export const DOCS_ROUTE = '/__docs__'
export const ROUTE_STORAGE_KEY = 'dsh-persona-panel:route'
export const SOURCE_STORAGE_KEY = 'dsh-persona-panel:source'
export const SIDEBAR_MODE_KEY = 'dsh-persona-panel:sidebar-mode'
export const PREVIEW_WIDTH_KEY = 'dsh-persona-panel:preview-width'
export const AUTO_LANDING_KEY = 'dsh-persona-panel:auto-landing'
export const SIDEBAR_PAGE_SIZE = 80
export const SIDEBAR_TASKS_DEFAULT_LIMIT = 6
export const HOME_TASKS_DEFAULT_LIMIT = 6
export const HOME_DELIVERIES_DEFAULT_LIMIT = 5
export const HOME_TODOS_DUE_DEFAULT_LIMIT = 6
export const HOME_TODOS_PROJECT_DEFAULT_LIMIT = 5
export const HOME_DOCS_DEFAULT_LIMIT = 5
export const QUOTAS_REFRESH_INTERVAL_MS = 120_000
export const HOME_QUOTAS_VISIBILITY_COOLDOWN_MS = 5 * 60 * 1000
export const DEFAULT_STALE_SESSION_ARCHIVE_DAYS = 3
export const DEFAULT_IFRAME_IDLE_HIBERNATE_MINUTES = 10
export const MAX_PREVIEW_TABS = 8
export const STYLE_ID = 'dsh-persona-panel-styles'

export const GLASS_PRESET_IDS: readonly GlassPreset[] = [
  'smoky',
  'clear',
  'solid',
  'midnight',
  'obsidian',
  'flat',
] as const

export interface GlassPresetOptionDef {
  id: GlassPreset
  enTag: string
  labelKey: string
  descKey: string
}

export const GLASS_PRESET_OPTIONS: readonly GlassPresetOptionDef[] = [
  { id: 'smoky', enTag: 'Smoky', labelKey: 'settings.glassSmoky', descKey: 'settings.glassSmokyDesc' },
  { id: 'clear', enTag: 'Clear', labelKey: 'settings.glassClear', descKey: 'settings.glassClearDesc' },
  { id: 'solid', enTag: 'Solid', labelKey: 'settings.glassSolid', descKey: 'settings.glassSolidDesc' },
  { id: 'midnight', enTag: 'Midnight', labelKey: 'settings.glassMidnight', descKey: 'settings.glassMidnightDesc' },
  { id: 'obsidian', enTag: 'Obsidian', labelKey: 'settings.glassObsidian', descKey: 'settings.glassObsidianDesc' },
  { id: 'flat', enTag: 'Flat', labelKey: 'settings.glassFlat', descKey: 'settings.glassFlatDesc' },
] as const

export interface BuiltinRouteDef extends RouteTabConfig {
  labelKey?: string
}

export const ROUTES: BuiltinRouteDef[] = [
  { id: 'home', path: '/', labelKey: 'tab.home', labelZh: '主会话', labelEn: 'Main', enabled: true, builtin: true },
  { id: 'terminals', path: '/terminal?view=terminals', labelKey: 'tab.terminals', labelZh: '终端', labelEn: 'Terminals', enabled: true, builtin: true },
  { id: 'main', path: '/a', labelKey: 'tab.main', labelZh: '助手', labelEn: 'Assistant', enabled: true, builtin: true },
  { id: 'inbox', path: '/inbox', labelKey: 'tab.inbox', labelZh: '收件箱', labelEn: 'Inbox', enabled: true, builtin: true },
  { id: 'new', path: '/j/new', labelKey: 'tab.new', labelZh: '新对话', labelEn: 'New chat', enabled: true, builtin: true },
  { id: 'analytics', path: ANALYTICS_ROUTE, labelKey: 'tab.analytics', labelZh: '统计', labelEn: 'Stats', enabled: true, builtin: true },
  { id: 'todos', path: TODOS_ROUTE, labelKey: 'tab.todos', labelZh: '待办', labelEn: 'Todos', enabled: true, builtin: true },
  { id: 'docs', path: DOCS_ROUTE, labelKey: 'tab.docs', labelZh: '文档', labelEn: 'Docs', enabled: true, builtin: true },
]

export const DEFAULT_HOME_SECTIONS: HomeSectionConfig[] = [
  { id: 'needsYou', enabled: true },
  { id: 'quotas', enabled: true },
  { id: 'todos', enabled: true },
  { id: 'tasks', enabled: true },
  { id: 'docs', enabled: true },
  { id: 'deliveries', enabled: true },
  { id: 'analytics', enabled: true },
]

export type ClientPluginSettings = PluginSettings & {
  customEngines: EngineAdapterDef[]
}

export const DEFAULT_CLIENT_SETTINGS: ClientPluginSettings = {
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
  hidePersonaPixel: false,
  iframeIdleHibernateMinutes: DEFAULT_IFRAME_IDLE_HIBERNATE_MINUTES,
  quotasRefreshIntervalMs: QUOTAS_REFRESH_INTERVAL_MS,
  staleSessionArchiveDays: DEFAULT_STALE_SESSION_ARCHIVE_DAYS,
  homeSections: DEFAULT_HOME_SECTIONS,
  routes: ROUTES.map((r) => ({
    id: r.id,
    path: r.path,
    labelZh: r.labelZh,
    labelEn: r.labelEn,
    enabled: true,
    builtin: true,
  })),
  glassPreset: 'smoky',
  customEngines: [],
  erasedEngineIds: [],
}

export interface BuiltinEngineMeta {
  id: string
  label: string
  color: string
  builtin: boolean
}

export const BUILTIN_ENGINE_META: Record<string, BuiltinEngineMeta> = {
  dsh: { id: 'dsh', label: 'DSH', color: '#60a5fa', builtin: true },
  persona: { id: 'persona', label: 'Persona', color: '#fbbf24', builtin: true },
  agy: { id: 'agy', label: 'AGY', color: '#5eead4', builtin: true },
  codex: { id: 'codex', label: 'Codex', color: '#a78bfa', builtin: true },
  pi: { id: 'pi', label: 'Pi', color: '#34d399', builtin: true },
  omp: { id: 'omp', label: 'OMP', color: '#38bdf8', builtin: true },
  cursor: { id: 'cursor', label: 'Cursor', color: '#818cf8', builtin: true },
  kiro: { id: 'kiro', label: 'Kiro CLI', color: '#c084fc', builtin: true },
  opencode: { id: 'opencode', label: 'OpenCode', color: '#94a3b8', builtin: true },
  gemini: { id: 'gemini', label: 'Gemini', color: '#60a5fa', builtin: true },
  trae: { id: 'trae', label: 'TRAE', color: '#f472b6', builtin: true },
}

export const SOFT_ENGINE_PALETTE: string[] = [
  '#6ee7b7', '#93c5fd', '#c4b5fd', '#f9a8d4', '#fcd34d', '#67e8f9',
  '#fdba74', '#a5b4fc', '#86efac', '#fda4af', '#7dd3fc', '#d8b4fe',
]

export const SOURCES = [
  { id: 'all', labelKey: 'source.all' },
  { id: 'dsh', labelKey: 'source.dsh' },
  { id: 'agy', labelKey: 'source.agy' },
  { id: 'codex', labelKey: 'source.codex' },
] as const

export const ANALYTICS_RANGES = [
  { id: 'today', labelKey: 'an.today' },
  { id: '7d', labelKey: 'an.7d' },
  { id: '30d', labelKey: 'an.30d' },
  { id: 'all', labelKey: 'an.all' },
] as const

export const PREVIEW_CHUNK_LINES = 2000
