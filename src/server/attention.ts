import { createHash } from 'node:crypto'
import { buildTaskRoute, personaHeaders, protocolWarning, supportsTasksKernel } from './protocol'
import type {
  AttentionActiveTaskItem,
  AttentionDeliveryItem,
  AttentionNeedsYouItem,
  AttentionSnapshot,
} from '../shared/types'
import {
  DEFAULT_ATTENTION_CACHE_TTL_MS,
  DEFAULT_MACHINE_ID,
  MAX_PARSE_CACHE_ENTRIES,
  classifySource,
  folderName,
} from './constants'
import { readLocalPersonaConfig, type PersonaConfig } from './config'
import { sanitizeHttpUrl } from './security'
import { extractErrorCode, logWarn, type LogOptions } from './logger'
import {
  clearRawSessionsCache,
  fetchRawPersonaSessions,
  isNoiseExternalSession,
  type RawPersonaSession,
  type SessionTrackerLike,
} from './sessions'

const STAGE_PROGRESS: Record<string, number> = {
  plan: 15,
  develop: 45,
  review: 70,
  merge: 82,
  deploy: 92,
  verify: 96,
}

interface FetchJsonResult {
  ok: boolean
  status: number
  latencyMs: number
  data: Record<string, unknown> | null
  error?: string
}

export interface GetAttentionSnapshotOptions extends LogOptions {
  config?: PersonaConfig
  now?: number
  cacheTtlMs?: number
  bypassCache?: boolean
  proxyOnline?: boolean
  fetchImpl?: typeof fetch
  timeoutMs?: number
  tracker?: SessionTrackerLike | null
}

export interface PromoteMessage {
  role?: string
  text?: string
  content?: string
}

export interface PromotePayload {
  title?: string
  cwd?: string
  sessionId?: string
  summary?: string
  messages?: PromoteMessage[]
  mode?: 'todo' | 'chat' | string
}

export interface PromoteDraft {
  title: string
  cwd: string
  sessionId: string
  draftPrompt: string
}

export interface PromoteResult {
  ok: boolean
  status: number
  mode?: 'todo' | 'draft'
  todoId?: string
  route?: string
  title?: string
  cwd?: string
  sessionId?: string
  draftPrompt: string
  fallbackReason?: string
  error?: string
}

export interface PromoteOptions extends LogOptions {
  config?: PersonaConfig
  fetchImpl?: typeof fetch
  timeoutMs?: number
  tasksKernel?: boolean
}

interface AttentionCacheEntry {
  fetchedAt: number
  epoch: number
  seq: number
  snapshot: AttentionSnapshot
}

const attentionCache = new Map<string, AttentionCacheEntry>()
let attentionCacheEpoch = 0
let attentionFetchSeq = 0

function computeTokenFingerprint(token: string | null | undefined): string {
  if (!token) return 'anon'
  return createHash('sha256').update(token).digest('hex').slice(0, 16)
}

function buildAttentionCacheKey(cfg: Pick<PersonaConfig, 'baseUrl' | 'token'>): string {
  return `${cfg.baseUrl || 'default'}\0${computeTokenFingerprint(cfg.token)}`
}

function setBoundedAttentionCache(
  key: string,
  entry: AttentionCacheEntry,
): void {
  if (attentionCache.has(key)) {
    attentionCache.delete(key)
  } else if (attentionCache.size >= MAX_PARSE_CACHE_ENTRIES) {
    const oldestKey = attentionCache.keys().next().value
    if (oldestKey !== undefined) attentionCache.delete(oldestKey)
  }
  attentionCache.set(key, entry)
}

export function clearAttentionCache(): void {
  attentionCacheEpoch += 1
  attentionCache.clear()
  clearRawSessionsCache()
}

export function getAttentionCacheSize(): number {
  return attentionCache.size
}

export function parseTimestamp(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value > 0 ? value : 0
  if (typeof value === 'string' && value.trim()) {
    const ms = Date.parse(value)
    if (Number.isFinite(ms) && ms > 0) return ms
  }
  return 0
}

export function clipText(value: unknown, maxLen = 200): string {
  if (typeof value !== 'string') return ''
  const compact = value.replace(/\s+/g, ' ').trim()
  if (!compact) return ''
  return compact.length > maxLen ? `${compact.slice(0, maxLen - 1)}…` : compact
}

export function computeTodoProgress(todo: Record<string, unknown>): number | null {
  if (todo?.done_at) return 100
  const child = todo?.child_summary as { total?: unknown; done?: unknown } | undefined
  if (child && typeof child.total === 'number' && child.total > 0) {
    const done = typeof child.done === 'number' ? child.done : 0
    return Math.max(0, Math.min(100, Math.round((done / child.total) * 100)))
  }
  const supProgress = (todo?.supervision as { progress?: { step?: unknown; steps?: unknown } } | undefined)?.progress
  if (
    supProgress &&
    typeof supProgress.steps === 'number' &&
    supProgress.steps > 0 &&
    typeof supProgress.step === 'number' &&
    supProgress.step >= 0
  ) {
    return Math.max(0, Math.min(100, Math.round((supProgress.step / supProgress.steps) * 100)))
  }
  const stage = typeof todo?.stage === 'string' ? todo.stage.trim().toLowerCase() : ''
  if (stage && stage in STAGE_PROGRESS) {
    return todo?.stage_done ? 100 : STAGE_PROGRESS[stage]
  }
  return null
}

export function todoNeedsAttention(todo: Record<string, unknown>): { kind: string; reason: string } | null {
  if (!todo || todo.done_at || todo.cancelled_at) return null
  const ask = todo.ask as Record<string, unknown> | undefined
  if (ask) {
    const reason = clipText(ask.question || ask.summary || ask.reason || '', 140)
    return { kind: 'todo-ask', reason }
  }
  const review = todo.decision_review as Record<string, unknown> | undefined
  if (review && !review.dismissal_id) {
    return { kind: 'todo-review', reason: clipText(todo.notes_preview || '', 140) }
  }
  const primaryWait = (todo.primary_wait || todo.wait) as Record<string, unknown> | undefined
  if (
    primaryWait &&
    !primaryWait.resolved_at &&
    primaryWait.active !== false &&
    (primaryWait.owner === true ||
      primaryWait.who === 'owner' ||
      primaryWait.kind === 'owner' ||
      primaryWait.kind === 'approval' ||
      primaryWait.kind === 'decision')
  ) {
    return { kind: 'todo-wait', reason: clipText(primaryWait.reason || primaryWait.summary || primaryWait.label || '', 140) }
  }
  const waitingKind = typeof todo.waiting_kind === 'string' ? todo.waiting_kind.trim() : ''
  if (waitingKind === 'owner_decision' || waitingKind === 'owner_action') {
    return {
      kind: 'todo-wait',
      reason: clipText(todo.waiting_on || todo.notes_preview || '', 140),
    }
  }
  const supervision = todo.supervision as Record<string, unknown> | undefined
  const supState = typeof supervision?.state === 'string' ? supervision.state.trim().toLowerCase() : ''
  if (supState === 'needs_you' || supState === 'needs_user') {
    const reviews = Array.isArray(supervision?.reviews) ? (supervision.reviews as Array<Record<string, unknown>>) : []
    const lastReview = reviews.length > 0 ? reviews[reviews.length - 1] : undefined
    return {
      kind: 'todo-review',
      reason: clipText(lastReview?.reason || lastReview?.note || todo.notes_preview || '', 140),
    }
  }
  const orphaned = todo.orphaned as Record<string, unknown> | undefined
  if (orphaned || todo.start_error) {
    return { kind: 'todo-blocked', reason: clipText(todo.start_error || orphaned?.reason || '', 140) }
  }
  return null
}

export interface TodoAgentEntry {
  released_at?: unknown
  dismissed_at?: unknown
  session_id?: string
  machine_id?: string
  cwd?: string
  agent?: string
}

export interface SessionStatusIndex {
  byRoute: Map<string, string>
  byMachineSession: Map<string, string>
  bySessionId: Map<string, string>
}

export interface ResolvedTodoAgent {
  entry: TodoAgentEntry
  sessionRoute: string
  liveStatus: string | undefined
}

function normalizeSessionStatus(status: unknown, archived?: boolean): string {
  if (archived === true) return 'done'
  return typeof status === 'string' ? status.trim().toLowerCase() : ''
}

export function buildSessionStatusIndex(rawSessions: RawPersonaSession[]): SessionStatusIndex {
  const byRoute = new Map<string, string>()
  const byMachineSession = new Map<string, string>()
  const bySessionId = new Map<string, string>()

  for (const s of rawSessions) {
    if (!s || typeof s.session_id !== 'string' || !s.session_id.trim()) continue
    const sessionId = s.session_id.trim()
    const machineId = typeof s.machine_id === 'string' && s.machine_id.trim()
      ? s.machine_id.trim()
      : DEFAULT_MACHINE_ID
    const status = normalizeSessionStatus(s.status, s.archived)
    const sessionRoute = `/s/${encodeURIComponent(machineId)}/${encodeURIComponent(sessionId)}`
    byRoute.set(sessionRoute, status)
    if (s.assistant === true) {
      byRoute.set(`/persona/${encodeURIComponent(sessionId)}`, status)
    }
    byMachineSession.set(`${machineId}\0${sessionId}`, status)
    if (!bySessionId.has(sessionId) || status === 'working') {
      bySessionId.set(sessionId, status)
    }
  }

  return { byRoute, byMachineSession, bySessionId }
}

function lookupAgentSessionStatus(
  agent: TodoAgentEntry,
  sessionRoute: string,
  index: SessionStatusIndex,
): string | undefined {
  const sessionId = typeof agent.session_id === 'string' ? agent.session_id.trim() : ''
  if (!sessionId) return undefined
  if (sessionRoute && index.byRoute.has(sessionRoute)) {
    return index.byRoute.get(sessionRoute)
  }
  const machineId = typeof agent.machine_id === 'string' && agent.machine_id.trim()
    ? agent.machine_id.trim()
    : DEFAULT_MACHINE_ID
  const machineKey = `${machineId}\0${sessionId}`
  if (index.byMachineSession.has(machineKey)) {
    return index.byMachineSession.get(machineKey)
  }
  if (!agent.machine_id && index.bySessionId.has(sessionId)) {
    return index.bySessionId.get(sessionId)
  }
  return undefined
}

export function hasTodoWait(todo: Record<string, unknown>): boolean {
  for (const candidate of [todo?.primary_wait, todo?.wait]) {
    if (!candidate) continue
    if (typeof candidate === 'string' && candidate.trim()) return true
    if (typeof candidate === 'object' && !Array.isArray(candidate)) {
      const obj = candidate as Record<string, unknown>
      if (obj.resolved_at || obj.active === false) continue
      if (Object.keys(obj).length > 0) return true
    }
  }
  return false
}

export function pickTodoRoute(
  todo: Record<string, unknown>,
  sessionStatusIndex: SessionStatusIndex,
  tasksKernel = false,
): {
  todoRoute: string
  sessionRoute: string
  activeAgent: TodoAgentEntry | undefined
  boundAgents: ResolvedTodoAgent[]
} {
  const id = typeof todo?.id === 'string' ? todo.id.trim() : ''
  const manager = typeof todo?.manager === 'string' ? todo.manager.trim() : ''
  const todoRoute = buildTaskRoute(id, { tasksKernel, manager })
  const agents = Array.isArray(todo?.agents) ? (todo.agents as TodoAgentEntry[]) : []
  const boundAgents: ResolvedTodoAgent[] = []
  for (const a of agents) {
    if (!a || a.released_at || a.dismissed_at) continue
    const sid = typeof a.session_id === 'string' ? a.session_id.trim() : ''
    if (!sid) continue
    const machineId = typeof a.machine_id === 'string' && a.machine_id.trim()
      ? a.machine_id.trim()
      : DEFAULT_MACHINE_ID
    const sessionRoute = `/s/${encodeURIComponent(machineId)}/${encodeURIComponent(sid)}`
    const liveStatus = lookupAgentSessionStatus(a, sessionRoute, sessionStatusIndex)
    boundAgents.push({ entry: a, sessionRoute, liveStatus })
  }
  const preferred =
    boundAgents.find((b) => b.liveStatus === 'working') ||
    boundAgents.find((b) => b.liveStatus === 'waiting') ||
    boundAgents[0]
  return {
    todoRoute,
    sessionRoute: preferred ? preferred.sessionRoute : '',
    activeAgent: preferred ? preferred.entry : undefined,
    boundAgents,
  }
}

export function resolveTodoStatus({
  todo,
  attn,
  boundAgents,
  sessionsAvailable,
}: {
  todo: Record<string, unknown>
  attn: { kind: string; reason: string } | null
  boundAgents: ResolvedTodoAgent[]
  sessionsAvailable: boolean
}): 'working' | 'waiting' | 'open' {
  const phase = typeof todo.phase === 'string' ? todo.phase.trim().toLowerCase() : ''

  // 优先判断需要关注、Persona waiting 阶段或存在 wait/primary_wait（含 external 外部等待）
  if (attn || phase === 'waiting' || hasTodoWait(todo)) {
    return 'waiting'
  }

  const hasWorkingSession = boundAgents.some((b) => b.liveStatus === 'working')
  const hasWaitingSession = boundAgents.some((b) => b.liveStatus === 'waiting')

  // Persona 处于 idle 时，除非绑定会话在 rawSessions 中真实为 working，否则一律 open
  if (phase === 'idle') {
    return hasWorkingSession ? 'working' : 'open'
  }

  // Persona 处于 working 时，结合 rawSessions 实时会话状态交叉校验，避免假转圈
  if (phase === 'working') {
    if (hasWorkingSession) return 'working'
    if (hasWaitingSession) return 'waiting'
    if (boundAgents.length === 0) return 'working'
    if (sessionsAvailable) return 'open'
    return 'working'
  }

  // 兼容无 phase 字段的旧版 Persona API：以 rawSessions 真实状态为准
  if (hasWorkingSession) return 'working'
  if (hasWaitingSession) return 'waiting'
  return 'open'
}

async function fetchJsonSafe(
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
  stage: string,
  route: string,
  options: LogOptions,
): Promise<FetchJsonResult> {
  const startedAt = Date.now()
  try {
    const res = await fetchImpl(url, {
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    })
    const latencyMs = Math.max(0, Date.now() - startedAt)
    if (!res.ok) {
      logWarn(stage, `Upstream ${route} returned non-OK status`, { route, status: res.status }, options)
      return { ok: false, status: res.status, latencyMs, data: null, error: `http-${res.status}` }
    }
    const data = await res.json().catch(() => null) as Record<string, unknown> | null
    return { ok: true, status: res.status, latencyMs, data }
  } catch (err) {
    const latencyMs = Math.max(0, Date.now() - startedAt)
    const code = extractErrorCode(err)
    logWarn(stage, `Failed to fetch ${route}`, { route, code }, options)
    const errName = err && typeof err === 'object' && 'name' in err ? (err as { name?: unknown }).name : undefined
    return {
      ok: false,
      status: 0,
      latencyMs,
      data: null,
      error: errName === 'TimeoutError' ? 'timeout' : 'offline',
    }
  }
}

function normalizeAttentionPayload({
  cfg,
  now,
  healthRes,
  machinesRes,
  interactionsRes,
  todosRes,
  inboxRes,
  sessionsRes,
  proxyOnline,
  tracker,
}: {
  cfg: PersonaConfig
  now: number
  healthRes: FetchJsonResult
  machinesRes: FetchJsonResult
  interactionsRes: FetchJsonResult
  todosRes: FetchJsonResult
  inboxRes: FetchJsonResult
  sessionsRes: FetchJsonResult
  proxyOnline: boolean | undefined
  tracker: SessionTrackerLike | null
}): AttentionSnapshot {
  const needsYou: AttentionNeedsYouItem[] = []
  const activeTasks: AttentionActiveTaskItem[] = []
  const recentDeliveries: AttentionDeliveryItem[] = []
  const seenSessionRoutes = new Set<string>()

  // 1. Pending Interactions
  const rawInteractions = Array.isArray(interactionsRes?.data?.interactions)
    ? (interactionsRes.data.interactions as Record<string, unknown>[])
    : []
  for (const ix of rawInteractions) {
    if (!ix || typeof ix.id !== 'string' || !ix.id || ix.mirror_of) continue
    const title = clipText(ix.task_title || ix.session_title || ix.tool_name || ix.id, 120)
    const questions = Array.isArray(ix.questions) ? (ix.questions as Array<{ question?: unknown }>) : []
    const summary = clipText(
      ix.summary ||
        questions[0]?.question ||
        ix.tool_name ||
        '',
      160,
    )
    const route = `/requests/${encodeURIComponent(ix.id)}`
    needsYou.push({
      id: `ix:${ix.id}`,
      rawId: ix.id,
      kind: 'interaction',
      subkind: typeof ix.kind === 'string' ? ix.kind : 'permission',
      urgent: ix.kind === 'permission' || ix.outward_write === true,
      title,
      summary,
      project: folderName(ix.cwd || '', ''),
      source: typeof ix.agent === 'string' && ix.agent ? ix.agent : 'persona',
      route,
      updatedAt: parseTimestamp(ix.created_at),
    })
  }

  const rawSessions = Array.isArray(sessionsRes?.data?.sessions)
    ? (sessionsRes.data.sessions as RawPersonaSession[])
    : []
  const sessionStatusIndex = buildSessionStatusIndex(rawSessions)
  const sessionsAvailable = Boolean(sessionsRes?.ok)

  // 2. Todos -> NeedsYou / ActiveTasks / RecentDeliveries
  const tasksKernel = supportsTasksKernel(healthRes?.data)
  const rawTodos = Array.isArray(todosRes?.data?.todos)
    ? (todosRes.data.todos as Record<string, unknown>[])
    : []
  for (const todo of rawTodos) {
    if (!todo || typeof todo.id !== 'string' || !todo.id) continue
    const title = clipText(todo.title || todo.id, 120)
    const project = clipText(todo.project || todo.effective_direction_name || '', 48)
    const { todoRoute, sessionRoute, activeAgent, boundAgents } = pickTodoRoute(todo, sessionStatusIndex, tasksKernel)
    const updatedAt = parseTimestamp(todo.updated_at || todo.created_at)

    if (todo.cancelled_at) continue

    if (todo.done_at) {
      const doneAt = parseTimestamp(todo.done_at) || updatedAt
      const resultReport = todo.result_report as Record<string, unknown> | undefined
      const summary = clipText(
        todo.done_reason ||
          resultReport?.summary ||
          todo.notes_preview ||
          '',
        180,
      )
      recentDeliveries.push({
        id: `todo:${todo.id}`,
        rawId: todo.id,
        title,
        project,
        summary,
        prUrl: sanitizeHttpUrl(todo.pr_url),
        doneBy: typeof todo.done_by === 'string' ? todo.done_by : '',
        route: todoRoute,
        doneAt,
      })
      continue
    }

    const attn = todoNeedsAttention(todo)
    if (attn) {
      needsYou.push({
        id: `todo-attn:${todo.id}`,
        rawId: todo.id,
        kind: 'todo',
        subkind: attn.kind,
        urgent: todo.priority === 'high' || attn.kind === 'todo-ask',
        title,
        summary: attn.reason || clipText(todo.notes_preview || '', 140),
        project,
        source: 'persona',
        route: todoRoute,
        updatedAt,
      })
    }

    const progress = computeTodoProgress(todo)
    const status = resolveTodoStatus({ todo, attn, boundAgents, sessionsAvailable })

    for (const bound of boundAgents) {
      if (bound.sessionRoute) seenSessionRoutes.add(bound.sessionRoute)
    }
    if (sessionRoute) seenSessionRoutes.add(sessionRoute)

    activeTasks.push({
      id: `todo:${todo.id}`,
      rawId: todo.id,
      kind: 'todo',
      title,
      project: project || (activeAgent?.cwd ? folderName(activeAgent.cwd, '') : ''),
      status,
      stage: typeof todo.stage === 'string' ? todo.stage : '',
      progress,
      priority: typeof todo.priority === 'string' ? todo.priority : '',
      source: activeAgent?.agent ? (classifySource({ agent: activeAgent.agent }, { includePersona: false }) || 'persona') : 'persona',
      cwd: activeAgent?.cwd || '',
      route: todoRoute,
      sessionRoute,
      updatedAt,
    })
  }

  // 3. Inbox -> Actionable / Urgent items into NeedsYou
  const rawInbox = Array.isArray(inboxRes?.data?.items)
    ? (inboxRes.data.items as Record<string, unknown>[])
    : []
  for (const item of rawInbox) {
    if (!item || typeof item.id !== 'string' || !item.id || item.done_at) continue
    const isAction = item.status === 'action' || item.tier === 'action' || item.urgent === true
    if (!isAction) continue
    const title = clipText(item.title || item.where || item.sender || item.id, 120)
    const summary = clipText(item.summary || item.recap || item.preview || '', 160)
    const manager = typeof item.manager === 'string' ? item.manager : ''
    const route = `/inbox/${encodeURIComponent(item.id)}${manager ? `?manager=${encodeURIComponent(manager)}` : ''}`
    needsYou.push({
      id: `inbox:${item.id}`,
      rawId: item.id,
      kind: 'inbox',
      subkind: typeof item.kind === 'string' ? item.kind : 'message',
      urgent: Boolean(item.urgent),
      title,
      summary,
      project: clipText(item.where || item.account_name || '', 48),
      source: typeof item.source === 'string' ? item.source : 'inbox',
      route,
      updatedAt: parseTimestamp(item.updated_at || item.started_at),
    })
  }

  // 4. Sessions -> mainWorking + active external agent sessions not already linked to a todo
  if (tracker && rawSessions.length > 0) {
    tracker.ingestRawSessions(rawSessions)
  }
  let mainWorking = false
  const engineCounts: Record<string, number> = { persona: 0, agy: 0, codex: 0 }
  for (const s of rawSessions) {
    if (!s || !s.session_id || s.archived === true) continue
    const rawTitle = typeof s.title === 'string' ? s.title.trim() : ''
    if (s.assistant === true && rawTitle === 'Persona') {
      if (s.status === 'working') mainWorking = true
      engineCounts.persona += 1
      continue
    }
    if (isNoiseExternalSession(s)) continue
    const src = classifySource(s, { includePersona: true })
    if (src) engineCounts[src] = (Object.hasOwn(engineCounts, src) ? engineCounts[src] : 0) + 1
    const isActive = s.status === 'working' || s.status === 'waiting'
    if (!isActive) continue
    const machineId = typeof s.machine_id === 'string' && s.machine_id ? s.machine_id : DEFAULT_MACHINE_ID
    const route = s.assistant === true
      ? `/persona/${encodeURIComponent(s.session_id)}`
      : `/s/${encodeURIComponent(machineId)}/${encodeURIComponent(s.session_id)}`
    if (seenSessionRoutes.has(route)) continue
    const cwd = typeof s.workspace_cwd === 'string' && s.workspace_cwd
      ? s.workspace_cwd
      : (typeof s.cwd === 'string' ? s.cwd : '')
    activeTasks.push({
      id: `session:${machineId}:${s.session_id}`,
      rawId: s.session_id,
      kind: 'session',
      title: clipText(rawTitle || s.session_id.slice(0, 20), 120),
      project: folderName(cwd, ''),
      status: s.status === 'waiting' ? 'waiting' : 'working',
      stage: '',
      progress: null,
      priority: '',
      source: src || 'persona',
      cwd,
      route,
      sessionRoute: route,
      updatedAt: parseTimestamp(s.updated_at || s.seen_at),
    })
  }

  // Sort lists
  needsYou.sort((a, b) => {
    const au = a.urgent ? 1 : 0
    const bu = b.urgent ? 1 : 0
    if (au !== bu) return bu - au
    const ak = a.kind === 'interaction' ? 2 : a.kind === 'todo' ? 1 : 0
    const bk = b.kind === 'interaction' ? 2 : b.kind === 'todo' ? 1 : 0
    if (ak !== bk) return bk - ak
    return (b.updatedAt || 0) - (a.updatedAt || 0)
  })

  activeTasks.sort((a, b) => {
    const rank = (st: string): number => (st === 'working' ? 2 : st === 'waiting' ? 1 : 0)
    const diff = rank(b.status) - rank(a.status)
    if (diff !== 0) return diff
    return (b.updatedAt || 0) - (a.updatedAt || 0)
  })

  recentDeliveries.sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0))

  // 5. Health & Machines summary
  const rawMachines = Array.isArray(machinesRes?.data?.machines)
    ? (machinesRes.data.machines as Array<Record<string, unknown>>)
    : []
  const onlineMachines = rawMachines.filter((m) => m && m.online === true)
  const detectedEngines = new Set<string>()
  let minRttMs: number | null = null
  for (const m of onlineMachines) {
    const routeObj = m.route as { rtt_ms?: unknown } | undefined
    if (typeof routeObj?.rtt_ms === 'number' && Number.isFinite(routeObj.rtt_ms)) {
      minRttMs = minRttMs === null ? routeObj.rtt_ms : Math.min(minRttMs, routeObj.rtt_ms)
    }
    if (Array.isArray(m.engines)) {
      for (const eng of m.engines as Array<{ available?: unknown; id?: unknown }>) {
        if (eng?.available && eng?.id) detectedEngines.add(String(eng.id))
      }
    }
  }
  const hubOnline = Boolean(healthRes?.ok || sessionsRes?.ok || todosRes?.ok)
  const health = {
    online: hubOnline,
    authenticated: cfg.token !== null,
    status: (hubOnline ? 'online' : 'offline') as 'online' | 'offline',
    hubName: typeof healthRes?.data?.hub_name === 'string' ? healthRes.data.hub_name : '',
    upgrade: protocolWarning(healthRes.data),
    capabilities: Array.isArray(healthRes.data?.features)
      ? ['tasks_contracts_v1', 'module.personal-todos', 'typed_models'].filter(
          key => (healthRes.data!.features as unknown[]).includes(key))
      : [],
    hubVersion: typeof healthRes?.data?.version === 'string' ? healthRes.data.version : '',
    latencyMs: healthRes?.ok ? healthRes.latencyMs : (sessionsRes?.ok ? sessionsRes.latencyMs : null),
    rttMs: minRttMs,
    proxyOnline: proxyOnline !== false,
    onlineMachines: onlineMachines.length,
    totalMachines: rawMachines.length,
    detectedEngines: Array.from(detectedEngines),
    activeEngines: engineCounts,
    mainWorking,
    baseUrl: cfg.baseUrl,
  }

  return {
    ok: true,
    stale: false,
    updatedAt: now,
    cachedAt: now,
    mainWorking,
    counts: {
      needsYou: needsYou.length,
      activeTasks: activeTasks.length,
      recentDeliveries: Math.min(recentDeliveries.length, 15),
    },
    needsYou: needsYou.slice(0, 30),
    activeTasks: activeTasks.slice(0, 30),
    recentDeliveries: recentDeliveries.slice(0, 15),
    health,
  }
}

export async function getAttentionSnapshot(
  options: GetAttentionSnapshotOptions = {},
): Promise<AttentionSnapshot> {
  const cfg = options.config || await readLocalPersonaConfig()
  const now = typeof options.now === 'number' ? options.now : Date.now()
  const cacheTtlMs = typeof options.cacheTtlMs === 'number' && options.cacheTtlMs >= 0
    ? options.cacheTtlMs
    : DEFAULT_ATTENTION_CACHE_TTL_MS
  const bypassCache = options.bypassCache === true
  const cacheKey = buildAttentionCacheKey(cfg)
  const startEpoch = attentionCacheEpoch
  const reqSeq = ++attentionFetchSeq

  if (cfg.remoteBlocked) {
    return {
      ok: true,
      stale: false,
      updatedAt: now,
      cachedAt: null,
      mainWorking: false,
      counts: { needsYou: 0, activeTasks: 0, recentDeliveries: 0 },
      needsYou: [],
      activeTasks: [],
      recentDeliveries: [],
      health: {
        online: false,
        authenticated: false,
        status: 'blocked',
        hubName: '',
        hubVersion: '',
        latencyMs: null,
        rttMs: null,
        proxyOnline: options.proxyOnline !== false,
        onlineMachines: 0,
        totalMachines: 0,
        detectedEngines: [],
        activeEngines: { persona: 0, agy: 0, codex: 0 },
        mainWorking: false,
        baseUrl: cfg.baseUrl,
        error: 'remote-upstream-blocked',
      },
    }
  }

  if (cfg.token === null) {
    return {
      ok: true,
      stale: false,
      updatedAt: now,
      cachedAt: null,
      mainWorking: false,
      counts: { needsYou: 0, activeTasks: 0, recentDeliveries: 0 },
      needsYou: [],
      activeTasks: [],
      recentDeliveries: [],
      health: {
        online: false,
        authenticated: false,
        status: 'unauthenticated',
        hubName: '',
        hubVersion: '',
        latencyMs: null,
        rttMs: null,
        proxyOnline: options.proxyOnline !== false,
        onlineMachines: 0,
        totalMachines: 0,
        detectedEngines: [],
        activeEngines: { persona: 0, agy: 0, codex: 0 },
        mainWorking: false,
        baseUrl: cfg.baseUrl,
        error: 'unauthenticated',
      },
    }
  }

  const cached = attentionCache.get(cacheKey)
  if (!bypassCache && cached && cacheTtlMs > 0 && now - cached.fetchedAt < cacheTtlMs) {
    return cached.snapshot
  }

  const fetchImpl = options.fetchImpl || fetch
  const timeoutMs = typeof options.timeoutMs === 'number' && options.timeoutMs > 0 ? options.timeoutMs : 4_000
  const authHeaders = { ...personaHeaders, authorization: `Bearer ${cfg.token}`, accept: 'application/json' }
  const plainHeaders = { ...personaHeaders, accept: 'application/json' }

  const [healthRes, machinesRes, interactionsRes, todosRes, inboxRes, rawSessionsRes] = await Promise.all([
    fetchJsonSafe(fetchImpl, `${cfg.baseUrl}/api/v1/health`, plainHeaders, Math.min(timeoutMs, 2_000), 'attention.health', '/api/v1/health', options),
    fetchJsonSafe(fetchImpl, `${cfg.baseUrl}/api/v1/machines`, authHeaders, timeoutMs, 'attention.machines', '/api/v1/machines', options),
    fetchJsonSafe(fetchImpl, `${cfg.baseUrl}/api/v1/interactions`, authHeaders, timeoutMs, 'attention.interactions', '/api/v1/interactions', options),
    fetchJsonSafe(fetchImpl, `${cfg.baseUrl}/api/v1/todos?closed_limit=50&fields=list`, authHeaders, timeoutMs, 'attention.todos', '/api/v1/todos', options),
    fetchJsonSafe(fetchImpl, `${cfg.baseUrl}/api/v1/inbox?sources=all&folded=omit`, authHeaders, timeoutMs, 'attention.inbox', '/api/v1/inbox', options),
    fetchRawPersonaSessions({
      config: cfg,
      fetchImpl,
      timeoutMs,
      bypassCache,
      now,
      logger: options.logger,
    }),
  ])

  const sessionsRes: FetchJsonResult = rawSessionsRes.error
    ? {
        ok: false,
        status: rawSessionsRes.error.startsWith('http-') ? Number(rawSessionsRes.error.slice(5)) || 0 : 0,
        latencyMs: rawSessionsRes.latencyMs ?? 0,
        data: null,
        error: rawSessionsRes.error,
      }
    : {
        ok: true,
        status: 200,
        latencyMs: rawSessionsRes.latencyMs ?? 0,
        data: { sessions: rawSessionsRes.rawList },
      }

  const anyOnline = Boolean(healthRes.ok || sessionsRes.ok || todosRes.ok || machinesRes.ok)

  if (!anyOnline) {
    const errorCode = healthRes.error || sessionsRes.error || 'offline'
    if (cached?.snapshot && cached.epoch === startEpoch && attentionCacheEpoch === startEpoch) {
      return {
        ...cached.snapshot,
        stale: true,
        updatedAt: now,
        cachedAt: cached.snapshot.cachedAt || cached.fetchedAt,
        health: {
          ...cached.snapshot.health,
          online: false,
          status: 'offline',
          latencyMs: null,
          proxyOnline: options.proxyOnline !== false,
          error: errorCode,
        },
      }
    }
    return {
      ok: true,
      stale: false,
      updatedAt: now,
      cachedAt: null,
      mainWorking: false,
      counts: { needsYou: 0, activeTasks: 0, recentDeliveries: 0 },
      needsYou: [],
      activeTasks: [],
      recentDeliveries: [],
      health: {
        online: false,
        authenticated: true,
        status: 'offline',
        hubName: '',
        hubVersion: '',
        latencyMs: null,
        rttMs: null,
        proxyOnline: options.proxyOnline !== false,
        onlineMachines: 0,
        totalMachines: 0,
        detectedEngines: [],
        activeEngines: { persona: 0, agy: 0, codex: 0 },
        mainWorking: false,
        baseUrl: cfg.baseUrl,
        error: errorCode,
      },
    }
  }

  const snapshot = normalizeAttentionPayload({
    cfg,
    now,
    healthRes,
    machinesRes,
    interactionsRes,
    todosRes,
    inboxRes,
    sessionsRes,
    proxyOnline: options.proxyOnline,
    tracker: options.tracker || null,
  })

  if (attentionCacheEpoch === startEpoch) {
    const latestCached = attentionCache.get(cacheKey)
    if (!latestCached || latestCached.epoch !== startEpoch || latestCached.seq < reqSeq) {
      setBoundedAttentionCache(cacheKey, { fetchedAt: now, epoch: startEpoch, seq: reqSeq, snapshot })
    }
  }
  return snapshot
}

export function buildPromoteDraft(payload: PromotePayload = {}): PromoteDraft {
  const title = clipText(payload?.title || '', 160) || 'DSH Promoted Task'
  const cwd = typeof payload?.cwd === 'string' ? payload.cwd.trim().slice(0, 512) : ''
  const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId.trim().slice(0, 128) : ''
  const summary = typeof payload?.summary === 'string' ? payload.summary.trim().slice(0, 2_000) : ''
  const rawMessages = Array.isArray(payload?.messages) ? payload.messages.slice(-6) : []

  const lines = [
    `# ${title}`,
    '',
    '- Source: DSH Quick Chat',
  ]
  if (cwd) lines.push(`- Working Directory: \`${cwd}\``)
  if (sessionId) lines.push(`- DSH Session ID: \`${sessionId}\``)
  if (summary) {
    lines.push('', '## Context Summary', summary)
  }
  const cleanMsgs: string[] = []
  for (const m of rawMessages) {
    if (!m || typeof m !== 'object') continue
    const role = typeof m.role === 'string' && m.role.trim() ? m.role.trim().slice(0, 24) : 'note'
    const text = clipText(typeof m.text === 'string' ? m.text : (typeof m.content === 'string' ? m.content : ''), 400)
    if (text) cleanMsgs.push(`- **${role}**: ${text}`)
  }
  if (cleanMsgs.length > 0) {
    lines.push('', '## Recent Turns', ...cleanMsgs)
  }
  return {
    title,
    cwd,
    sessionId,
    draftPrompt: lines.join('\n'),
  }
}

export async function promoteDshSession(
  payload: PromotePayload = {},
  options: PromoteOptions = {},
): Promise<PromoteResult> {
  const { title, cwd, sessionId, draftPrompt } = buildPromoteDraft(payload)
  const requestedMode = payload?.mode === 'chat' ? 'chat' : 'todo'
  const cfg = options.config || await readLocalPersonaConfig()

  if (cfg.remoteBlocked) {
    return {
      ok: false,
      status: 403,
      error: '已阻止非本机 Persona 上游地址',
      draftPrompt,
    }
  }

  if (requestedMode === 'chat' || cfg.token === null) {
    return {
      ok: true,
      status: 200,
      mode: 'draft',
      route: '/persona/new',
      title,
      cwd,
      sessionId,
      draftPrompt,
      fallbackReason: cfg.token === null ? 'unauthenticated' : 'chat-mode',
    }
  }

  const fetchImpl = options.fetchImpl || fetch
  const timeoutMs = typeof options.timeoutMs === 'number' && options.timeoutMs > 0 ? options.timeoutMs : 5_000
  try {
    const res = await fetchImpl(`${cfg.baseUrl}/api/v1/todos`, {
      method: 'POST',
      headers: {
        ...personaHeaders,
        authorization: `Bearer ${cfg.token}`,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        title,
        notes: draftPrompt,
        plan: { item_type: 'task' },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (res.ok) {
      const data = await res.json().catch(() => null) as { todo?: { id?: unknown }; id?: unknown } | null
      const todoId = typeof data?.todo?.id === 'string'
        ? data.todo.id
        : (typeof data?.id === 'string' ? data.id : '')
      const cacheKey = buildAttentionCacheKey(cfg)
      const cachedCaps = attentionCache.get(cacheKey)?.snapshot?.health?.capabilities
      const tasksKernel = typeof options.tasksKernel === 'boolean'
        ? options.tasksKernel
        : Array.isArray(cachedCaps) && cachedCaps.includes('tasks_contracts_v1')
      clearAttentionCache()
      return {
        ok: true,
        status: 200,
        mode: 'todo',
        todoId,
        route: buildTaskRoute(todoId, { tasksKernel }),
        title,
        cwd,
        sessionId,
        draftPrompt,
      }
    }
    logWarn('attention.promote', 'Upstream POST /api/v1/todos returned non-OK status, falling back to draft', {
      route: '/api/v1/todos',
      status: res.status,
    }, options)
    return {
      ok: true,
      status: 200,
      mode: 'draft',
      route: '/persona/new',
      title,
      cwd,
      sessionId,
      draftPrompt,
      fallbackReason: `http-${res.status}`,
    }
  } catch (err) {
    logWarn('attention.promote', 'POST /api/v1/todos failed, falling back to draft', {
      route: '/api/v1/todos',
      code: extractErrorCode(err),
    }, options)
    const errName = err && typeof err === 'object' && 'name' in err ? (err as { name?: unknown }).name : undefined
    return {
      ok: true,
      status: 200,
      mode: 'draft',
      route: '/persona/new',
      title,
      cwd,
      sessionId,
      draftPrompt,
      fallbackReason: errName === 'TimeoutError' ? 'timeout' : 'offline',
    }
  }
}
