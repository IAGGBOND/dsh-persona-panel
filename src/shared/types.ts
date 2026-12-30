export type GlassPreset = 'smoky' | 'clear' | 'solid' | 'midnight' | 'obsidian' | 'flat'

export type HomeSectionId = 'needsYou' | 'quotas' | 'todos' | 'tasks' | 'docs' | 'deliveries' | 'analytics'

export interface HomeSectionConfig {
  id: HomeSectionId
  enabled: boolean
}

export interface RouteTabConfig {
  id: string
  path: string
  labelZh: string
  labelEn: string
  enabled: boolean
  builtin?: boolean
}

export interface EngineAdapterDef {
  id: string
  label: string
  color: string
  matchPatterns: string[]
  builtin?: boolean
  custom?: boolean
}

export interface EngineMeta {
  id: string
  label: string
  color: string
  builtin: boolean
  custom: boolean
  discovered: boolean
}

export interface EngineAdaptersListing {
  activeEngines: EngineAdapterDef[]
  customEngines: EngineAdapterDef[]
  erasedBuiltins: EngineAdapterDef[]
  erasedIds: string[]
}

export type TokenSource = 'env' | 'file' | 'hub.json' | 'none'

export interface PluginSettings {
  personaUrl: string
  allowRemote: boolean
  proxyPort: number
  proxyPortMax: number
  allowedRoots: string[]
  extraBlockedPatterns: string[]
  maxTextBytes: number
  maxImageBytes: number
  autoLanding: boolean
  autoHidePersonaSectionsWhenOffline: boolean
  hidePersonaPixel: boolean
  iframeIdleHibernateMinutes: number
  quotasRefreshIntervalMs: number
  staleSessionArchiveDays: number
  homeSections: HomeSectionConfig[]
  routes: RouteTabConfig[]
  glassPreset: GlassPreset
  customEngines: EngineAdapterDef[]
  erasedEngineIds: string[]
}

export interface DocFavoriteItem {
  path: string
  name: string
  title: string
  exists: boolean
  size?: number
  mtimeMs?: number
}

export type SettingKey = keyof PluginSettings
export type SettingSource = 'env' | 'pluginConfig' | 'file' | 'default'

export interface EffectiveSettingsState {
  ok: true
  version: string
  settings: PluginSettings
  persisted: Partial<PluginSettings>
  sources: Record<SettingKey, SettingSource>
  lockedByEnv: SettingKey[]
  defaults: PluginSettings
  engines: EngineAdaptersListing
}

export type QuotaDisplayMode = 'money' | 'percent' | 'metric'

export interface CustomHttpQuotaProviderConfig {
  id: string
  label: string
  accentColor: string
  displayMode: QuotaDisplayMode
  url: string
  method: 'GET' | 'POST'
  apiKeyEnv?: string
  authHeader: string
  valuePath: string
  secondaryValuePath?: string
  currency?: string
  unit?: string
  order?: number
}

export interface QuotaProviderDef {
  id: string
  label: string
  accentColor: string
  kind: string
  order: number
  builtin: boolean
  custom?: boolean
  displayMode?: QuotaDisplayMode
  url?: string
  method?: 'GET' | 'POST'
  apiKeyEnv?: string
  authHeader?: string
  valuePath?: string
  secondaryValuePath?: string
  currency?: string
  unit?: string
}

export interface QuotaWindowItem {
  id: string
  group?: string
  usedPercent?: number
  remainingPercent: number
  windowDurationMins?: number
  resetsAt?: number | string
}

export interface ProviderQuotaResult {
  available: boolean
  provider: string
  id?: string
  label?: string
  accentColor?: string
  builtin?: boolean
  kind?: string
  reason?: string
  erased?: boolean
  plan?: string
  source?: string
  updatedAt?: number
  cached?: boolean
  refreshing?: boolean
  stale?: boolean
  lastError?: string
  currency?: string
  total?: number
  granted?: number | null
  toppedUp?: number | null
  remainingPercent?: number
  value?: number
  secondaryValue?: number
  unit?: string
  windows?: QuotaWindowItem[]
}

export interface ProviderQuotaRefreshResult {
  ok: boolean
  status: number
  providerId: string
  quota?: ProviderQuotaResult
  updatedAt?: number
  cached?: boolean
  refreshFailed?: boolean
  reason?: string
  error?: string
}

export interface QuotasSnapshot {
  ok: true
  generatedAt: number
  hideUnavailable: boolean
  erasedIds: string[]
  providers: ProviderQuotaResult[]
  dsh: ProviderQuotaResult
  codex: ProviderQuotaResult
  antigravity: ProviderQuotaResult
  anyAvailable: boolean
}

export interface AttentionNeedsYouItem {
  id: string
  rawId: string
  kind: 'interaction' | 'todo' | 'inbox'
  subkind: string
  urgent: boolean
  title: string
  summary: string
  project: string
  source: string
  route: string
  updatedAt: number
}

export interface AttentionActiveTaskItem {
  id: string
  rawId: string
  kind: 'todo' | 'session'
  title: string
  project: string
  status: 'working' | 'waiting' | 'open'
  stage: string
  progress: number | null
  priority: string
  source: string
  cwd: string
  route: string
  sessionRoute: string
  updatedAt: number
}

export interface AttentionDeliveryItem {
  id: string
  rawId: string
  title: string
  project: string
  summary: string
  prUrl: string
  doneBy: string
  route: string
  doneAt: number
}

export interface AttentionHealthSummary {
  online: boolean
  authenticated: boolean
  status: 'online' | 'offline' | 'blocked' | 'unauthenticated'
  hubName: string
  hubVersion: string
  upgrade?: 'client' | 'hub'
  capabilities?: string[]
  latencyMs: number | null
  rttMs: number | null
  proxyOnline: boolean
  onlineMachines: number
  totalMachines: number
  detectedEngines: string[]
  activeEngines: Record<string, number>
  mainWorking: boolean
  baseUrl: string
  error?: string
}

export interface AttentionSnapshot {
  ok: true
  stale: boolean
  updatedAt: number
  cachedAt: number | null
  mainWorking: boolean
  counts: {
    needsYou: number
    activeTasks: number
    recentDeliveries: number
  }
  needsYou: AttentionNeedsYouItem[]
  activeTasks: AttentionActiveTaskItem[]
  recentDeliveries: AttentionDeliveryItem[]
  health: AttentionHealthSummary
}

export interface AnalyticsSourceBucket {
  turns: number
  outputTokens: number
  inputTokens: number
  cacheReadTokens: number
}

export interface AnalyticsModelRow {
  source: string
  model: string
  turns: number
  avgTtftMs: number | null
  p95TtftMs: number | null
  avgTokPerSec: number | null
  totalOutputTokens: number
  avgContextPercent: number | null
}

export interface AnalyticsDailyRow {
  date: string
  dshTokens: number
  agyTokens: number
  codexTokens: number
  personaTokens: number
  tokensBySource: Record<string, number>
  totalTokens: number
  totalTurns: number
}

export interface AnalyticsRecentTurn {
  ts: number
  source: string
  machineId?: string
  title: string
  model: string
  ttftMs: number | null
  tokPerSec: number | null
  totalMs: number
  deltaTokens: number
  contextPercent: number | null
}

export interface AnalyticsSnapshot {
  ok: true
  range: 'today' | '7d' | '30d' | 'all'
  generatedAt: number
  enginesMeta: Record<string, EngineMeta>
  summary: {
    totalTurns: number
    totalOutputTokens: number
    avgTtftMs: number | null
    p95TtftMs: number | null
    avgTokPerSec: number | null
    bySource: Record<string, AnalyticsSourceBucket>
  }
  models: AnalyticsModelRow[]
  daily: AnalyticsDailyRow[]
  recentTurns: AnalyticsRecentTurn[]
}

export interface ExternalSessionItem {
  parentRoute?: string
  id: string
  machineId: string
  source: string
  sourceLabel: string
  sourceColor: string
  assistant: boolean
  origin?: string
  isSubagent?: boolean
  foldedUnder?: string
  internalAssistant?: boolean
  title: string
  cwd: string
  workspace: string
  status: string
  updatedAt: number
  route: string
  archived: boolean
  canArchive: boolean
}

export interface ArchiveStaleSessionsResult {
  ok: boolean
  status: number
  days: number
  matchedCount: number
  archivedCount: number
  skippedCount: number
  failedCount: number
  remainingCount?: number
  timedOut?: boolean
  aborted?: boolean
  candidates?: Array<{
    id: string
    machineId: string
    title: string
    status: string
    updatedAt: number
    assistant: boolean
  }>
  remainingCandidates?: Array<{
    id: string
    machineId: string
    title: string
    status: string
    updatedAt: number
    assistant: boolean
  }>
  errors?: string[]
  error?: string
}

export interface ExternalSessionsResponse {
  sessions: ExternalSessionItem[]
  archivedSessions: ExternalSessionItem[]
  archivedLoaded: boolean
  enginesMeta?: Record<string, EngineMeta>
  mainWorking?: boolean
  authenticated: boolean
  online: boolean
  error?: string
  baseUrl: string
  machineId: string
}

export interface TelemetryContextBreakdown {
  source: string
  systemAndRules: number
  toolsAndMcp: number
  conversation: number
  toolOutputs: number
  free: number
}

export interface TelemetryTurnInfo {
  live: boolean
  elapsedMs?: number | null
  ttftMs: number | null
  deltaTokens: number
  tokPerSec: number | null
  totalMs: number | null
  ts: number | null
}

export interface RouteTelemetryResponse {
  ok: true
  hasSession: boolean
  sessionId?: string
  machineId?: string
  source?: string
  title?: string
  model?: string
  status?: string
  outputTokens?: number
  contextTokens?: number
  contextWindow?: number
  contextPercent?: number | null
  contextBreakdown?: TelemetryContextBreakdown | null
  turn?: TelemetryTurnInfo | null
}

export interface HubOverview {
  tasksOpen?: number
  needsYou?: number
  personalOpen?: number
  profiles?: { signedIn: number; total: number }
  launchers: Array<{ engine: string; modelCount?: number; peakUsed?: number }>
}

export type TodoAgentStatusBadge =
  | 'needs_you'
  | 'working'
  | 'waiting_external'
  | 'paused'
  | 'idle'
  | 'done'

export type TodoDueKind = 'due_at' | 'due_date' | 'wait_until' | 'none'

export interface ProjectedTodoItem {
  id: string
  title: string
  done: boolean
  doneAt: number
  doneDateKey: string
  doneTimeLabel: string
  doneBy: 'ai' | 'user' | 'unknown'
  summary: string
  project: string
  dueAt: string
  dueDate: string
  effectiveDueMs: number
  dueDateKey: string
  dueTimeLabel: string
  dueKind: TodoDueKind
  isOverdue: boolean
  overdueDays: number
  priority: string
  itemType: string
  needsYou: boolean
  needsYouKind: string
  needsYouReason: string
  agentBadge: TodoAgentStatusBadge
  agentSource: string
  stage: string
  progress: number | null
  prUrl: string
  route: string
  sessionRoute: string
  cwd: string
  createdAt: number
  updatedAt: number
}

export interface TodoDueGroup {
  dateKey: string
  isToday: boolean
  isTomorrow: boolean
  isPastDay: boolean
  overdueCount: number
  items: ProjectedTodoItem[]
}

export interface TodoProjectGroup {
  project: string
  isUngrouped: boolean
  items: ProjectedTodoItem[]
}

export interface TodoCompletedGroup {
  dateKey: string
  isToday: boolean
  defaultExpanded: boolean
  items: ProjectedTodoItem[]
}

export interface TodoProjectionHealth {
  online: boolean
  authenticated: boolean
  status: 'online' | 'offline' | 'blocked' | 'unauthenticated'
  tasksKernel: boolean
  personalTodosModule: boolean
  baseUrl: string
  error?: string
}

export interface TodoProjectionSnapshot {
  ok: true
  stale: boolean
  degraded: boolean
  degradedReason?: string
  updatedAt: number
  cachedAt: number | null
  timeZone: string
  todayDateKey: string
  tomorrowDateKey: string
  counts: {
    totalOpen: number
    needsYou: number
    overdue: number
    dueScheduled: number
    unscheduled: number
    completedTotal: number
    completedToday: number
  }
  needsYouItems: ProjectedTodoItem[]
  dueGroups: TodoDueGroup[]
  projectGroups: TodoProjectGroup[]
  completedGroups: TodoCompletedGroup[]
  markdownSnapshot: string
  health: TodoProjectionHealth
}

export interface TodoMutationSuccessResult {
  ok: true
  status: number
  action: 'create' | 'toggle' | 'snooze' | 'setDue'
  todoId: string
  dueAt?: string
  dueDate?: string
  done?: boolean
  mode?: 'personal-todos' | 'todos'
  snapshot?: TodoProjectionSnapshot
}

export interface TodoMutationErrorResult {
  ok: false
  status: number
  error: string
  code?: string
}

export type TodoMutationResult = TodoMutationSuccessResult | TodoMutationErrorResult
