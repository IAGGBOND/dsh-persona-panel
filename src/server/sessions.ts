import { personaHeaders } from './protocol'
import type {
  ArchiveStaleSessionsResult,
  EngineMeta,
  ExternalSessionItem,
  ExternalSessionsResponse,
} from '../shared/types'
import {
  DEFAULT_MACHINE_ID,
  DEFAULT_RAW_SESSIONS_CACHE_TTL_MS,
  MAX_PARSE_CACHE_ENTRIES,
  classifySource,
  folderName,
} from './constants'
import { getEngineMeta, listEngineAdapters, type EngineRegistry } from './engines'
import { readLocalPersonaConfig, type PersonaConfig } from './config'
import { extractErrorCode, logWarn, type LogOptions } from './logger'
import {
  DEFAULT_STALE_SESSION_ARCHIVE_DAYS,
  MAX_STALE_SESSION_ARCHIVE_DAYS,
  MIN_STALE_SESSION_ARCHIVE_DAYS,
  getEffectiveSettings,
} from './settings'

const DAY_MS = 86_400_000
const DEFAULT_ARCHIVE_STALE_BUDGET_MS = 8_500
const DEFAULT_ARCHIVE_ITEM_TIMEOUT_MS = 4_000
const INTERNAL_ASSISTANT_TITLE_RE = /^(?:后台督办|督办|background\s*supervisor|supervisor)(?:[\s·:：\-–—(（].*)?$/i

function composeAbortSignal(timeoutMs: number, externalSignal?: AbortSignal): AbortSignal {
  const safeMs = Math.max(1, Math.floor(timeoutMs))
  const timeoutSignal = AbortSignal.timeout(safeMs)
  if (!externalSignal) return timeoutSignal
  if (externalSignal.aborted) return externalSignal
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([externalSignal, timeoutSignal])
  }
  const controller = new AbortController()
  const abortWith = (reason: unknown) => {
    if (!controller.signal.aborted) controller.abort(reason)
  }
  externalSignal.addEventListener('abort', () => abortWith(externalSignal.reason), { once: true })
  timeoutSignal.addEventListener('abort', () => abortWith(timeoutSignal.reason), { once: true })
  return controller.signal
}

export interface RawPersonaSession {
  session_id?: string
  id?: string
  machine_id?: string
  machineId?: string
  title?: string
  agent?: string
  source_instance_id?: string
  assistant?: boolean
  origin?: string
  is_subagent?: boolean
  folded_under?: string | boolean | null
  parent_session_id?: string
  parent_machine_id?: string
  internal?: boolean
  hidden?: boolean
  workspace_cwd?: string
  cwd?: string
  status?: string
  model?: string
  updated_at?: string
  seen_at?: string
  state_since?: string
  archived?: boolean
  output_tokens?: number
  context_tokens?: number
  context_window?: number
  context_breakdown?: Record<string, unknown>
  last_text?: string
  [key: string]: unknown
}

export function isSubagentSession(item: RawPersonaSession | null | undefined): boolean {
  if (!item || typeof item !== 'object') return false
  if (item.is_subagent === true) return true
  if (typeof item.folded_under === 'string' && item.folded_under.trim().length > 0) return true
  if (item.folded_under === true) return true
  return false
}

export function isInternalAssistantSession(item: RawPersonaSession | null | undefined): boolean {
  if (!item || typeof item !== 'object') return false
  if (item.assistant !== true) return false
  if (item.internal === true || item.hidden === true) return true
  const rawTitle = typeof item.title === 'string' ? item.title.trim() : ''
  if (!rawTitle || rawTitle === 'Persona') return false
  return INTERNAL_ASSISTANT_TITLE_RE.test(rawTitle)
}

export function isNoiseExternalSession(item: RawPersonaSession | null | undefined): boolean {
  return isSubagentSession(item) || isInternalAssistantSession(item)
}

export function isSessionStaleForArchive(
  item: RawPersonaSession | ExternalSessionItem | null | undefined,
  thresholdDays: number,
  now = Date.now(),
): boolean {
  if (!item || typeof item !== 'object') return false
  if (item.archived === true) return false
  const rawTitle = typeof item.title === 'string' ? item.title.trim() : ''
  if (item.assistant === true && rawTitle === 'Persona') return false
  if (isInternalAssistantSession(item as RawPersonaSession) || isSubagentSession(item as RawPersonaSession)) return false
  if ('internalAssistant' in item && item.internalAssistant === true) return false
  if ('isSubagent' in item && item.isSubagent === true) return false
  const status = typeof item.status === 'string' ? item.status.trim().toLowerCase() : ''
  if (status === 'working' || status === 'waiting') return false

  let updatedAt = 0
  if ('updatedAt' in item && typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt)) {
    updatedAt = item.updatedAt
  } else {
    const raw = item as RawPersonaSession
    updatedAt = Date.parse(raw.updated_at ?? raw.seen_at ?? '') || 0
  }
  if (updatedAt <= 0) return false

  const days = Number.isInteger(thresholdDays)
    ? Math.max(MIN_STALE_SESSION_ARCHIVE_DAYS, Math.min(MAX_STALE_SESSION_ARCHIVE_DAYS, thresholdDays))
    : DEFAULT_STALE_SESSION_ARCHIVE_DAYS
  return (now - updatedAt) >= days * DAY_MS
}

export function filterStaleSessions<T extends RawPersonaSession | ExternalSessionItem>(
  sessions: readonly T[],
  thresholdDays: number,
  now = Date.now(),
): T[] {
  if (!Array.isArray(sessions)) return []
  return sessions.filter((item) => isSessionStaleForArchive(item, thresholdDays, now))
}

export interface FetchRawSessionsOptions extends LogOptions {
  config?: PersonaConfig
  fetchImpl?: typeof fetch
  timeoutMs?: number
  cacheTtlMs?: number
  bypassCache?: boolean
  now?: number
  signal?: AbortSignal
}

export interface FetchRawSessionsResult {
  rawList: RawPersonaSession[]
  authenticated: boolean
  latencyMs?: number
  error?: string
}

interface RawSessionsCacheEntry {
  fetchedAt: number
  seq: number
  result: FetchRawSessionsResult
}

interface RawSessionsCacheBucket {
  entries: Map<string, RawSessionsCacheEntry>
  inFlight: Map<string, Promise<FetchRawSessionsResult>>
  seqByKey: Map<string, number>
}

let rawSessionsBuckets = new WeakMap<Function, RawSessionsCacheBucket>()

function getRawSessionsBucket(fetchImpl: typeof fetch): RawSessionsCacheBucket {
  let bucket = rawSessionsBuckets.get(fetchImpl)
  if (!bucket) {
    bucket = {
      entries: new Map(),
      inFlight: new Map(),
      seqByKey: new Map(),
    }
    rawSessionsBuckets.set(fetchImpl, bucket)
  }
  return bucket
}

function pruneExpiredRawSessionsEntries(
  entries: Map<string, RawSessionsCacheEntry>,
  now: number,
  ttlMs: number,
): void {
  if (ttlMs <= 0) {
    entries.clear()
    return
  }
  for (const [k, entry] of entries.entries()) {
    if (now - entry.fetchedAt >= ttlMs) {
      entries.delete(k)
    }
  }
}

function setBoundedRawSessionsEntry(
  entries: Map<string, RawSessionsCacheEntry>,
  key: string,
  value: RawSessionsCacheEntry,
): void {
  const existing = entries.get(key)
  if (existing && existing.seq > value.seq) {
    return
  }
  if (entries.has(key)) {
    entries.delete(key)
  } else if (entries.size >= MAX_PARSE_CACHE_ENTRIES) {
    const oldest = entries.keys().next().value
    if (oldest !== undefined) entries.delete(oldest)
  }
  entries.set(key, value)
}

export function clearRawSessionsCache(): void {
  rawSessionsBuckets = new WeakMap<Function, RawSessionsCacheBucket>()
}

export interface SessionTrackerLike {
  ingestRawSessions(rawList: RawPersonaSession[]): void
  hasKnownSession?(sessionId: string, machineId?: string, isAssistant?: boolean): boolean
}

export interface ToggleArchiveOptions extends LogOptions {
  config?: PersonaConfig
  tracker?: SessionTrackerLike | null
  fetchActive?: () => Promise<FetchRawSessionsResult>
  fetchArchived?: (cfg: PersonaConfig) => Promise<RawPersonaSession[]>
  fetchImpl?: typeof fetch
  signal?: AbortSignal
  timeoutMs?: number
}

export interface ToggleArchiveResult {
  ok: boolean
  status: number
  error?: string
  aborted?: boolean
  timedOut?: boolean
}

export async function fetchRawPersonaSessions(
  options: FetchRawSessionsOptions = {},
): Promise<FetchRawSessionsResult> {
  if (options.signal?.aborted) {
    return { rawList: [], authenticated: true, error: 'aborted' }
  }
  const cfg = options.config || await readLocalPersonaConfig()
  if (cfg.remoteBlocked) return { rawList: [], authenticated: false, error: 'remote-upstream-blocked' }
  if (cfg.token === null) return { rawList: [], authenticated: false }
  const fetchImpl = options.fetchImpl || fetch
  const now = typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now()
  const cacheTtlMs = typeof options.cacheTtlMs === 'number' && options.cacheTtlMs >= 0
    ? options.cacheTtlMs
    : DEFAULT_RAW_SESSIONS_CACHE_TTL_MS
  const bypassCache = options.bypassCache === true
  const timeoutMs = typeof options.timeoutMs === 'number' && options.timeoutMs > 0 ? options.timeoutMs : 4_000
  const bucket = getRawSessionsBucket(fetchImpl)
  const cacheKey = `${cfg.baseUrl}\0${cfg.token}`

  if (cacheTtlMs > 0) {
    pruneExpiredRawSessionsEntries(bucket.entries, now, cacheTtlMs)
  }

  if (!bypassCache && cacheTtlMs > 0) {
    const cached = bucket.entries.get(cacheKey)
    if (cached && now - cached.fetchedAt < cacheTtlMs) {
      return cached.result
    }
    const existingInFlight = bucket.inFlight.get(cacheKey)
    if (existingInFlight && !options.signal) {
      return existingInFlight
    }
  }

  const reqSeq = (bucket.seqByKey.get(cacheKey) || 0) + 1
  bucket.seqByKey.set(cacheKey, reqSeq)

  const startedAt = Date.now()
  let run: Promise<FetchRawSessionsResult> | null = null
  run = (async (): Promise<FetchRawSessionsResult> => {
    try {
      const response = await fetchImpl(`${cfg.baseUrl}/api/v1/sessions`, {
        headers: { ...personaHeaders, authorization: `Bearer ${cfg.token}`, accept: 'application/json' },
        signal: composeAbortSignal(timeoutMs, options.signal),
      })
      const latencyMs = Math.max(0, Date.now() - startedAt)
      if (!response.ok) {
        logWarn('sessions.fetch', 'Upstream /api/v1/sessions returned non-OK status', {
          route: '/api/v1/sessions',
          status: response.status,
        }, options)
        return { rawList: [], authenticated: true, latencyMs, error: `http-${response.status}` }
      }
      const data = await response.json() as { sessions?: unknown }
      const rawList = Array.isArray(data?.sessions) ? (data.sessions as RawPersonaSession[]) : []
      const result: FetchRawSessionsResult = { rawList, authenticated: true, latencyMs }
      if (cacheTtlMs > 0) {
        const storedAt = typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now()
        setBoundedRawSessionsEntry(bucket.entries, cacheKey, { fetchedAt: storedAt, seq: reqSeq, result })
      }
      return result
    } catch (err) {
      const latencyMs = Math.max(0, Date.now() - startedAt)
      if (options.signal?.aborted) {
        return { rawList: [], authenticated: true, latencyMs, error: 'aborted' }
      }
      const code = extractErrorCode(err)
      logWarn('sessions.fetch', 'Failed to fetch Persona sessions', {
        route: '/api/v1/sessions',
        code,
      }, options)
      const errName = err && typeof err === 'object' && 'name' in err ? (err as { name?: unknown }).name : undefined
      return { rawList: [], authenticated: true, latencyMs, error: errName === 'TimeoutError' ? 'timeout' : 'offline' }
    } finally {
      if (bucket.inFlight.get(cacheKey) === run) {
        bucket.inFlight.delete(cacheKey)
      }
    }
  })()

  if (!bypassCache && cacheTtlMs > 0 && !options.signal) {
    bucket.inFlight.set(cacheKey, run)
  }
  return run
}

export function normalizeExternalItem(
  item: RawPersonaSession | null | undefined,
  archived = false,
  options: { registry?: EngineRegistry } = {},
): ExternalSessionItem | null {
  const rawTitle = typeof item?.title === 'string' ? item.title.trim() : ''
  const isAssistant = item?.assistant === true
  let source = classifySource(item, { includePersona: false, registry: options.registry })
  if (source === null && isAssistant) {
    const sid = String(item?.session_id ?? '').toLowerCase()
    if (sid.startsWith('agy-') || sid.startsWith('desktop-agy-')) source = 'agy'
    else source = 'codex'
  }
  if (source === null) return null
  const meta = options.registry ? options.registry.getEngineMeta(source) : getEngineMeta(source)
  const machineId = typeof item?.machine_id === 'string' && item.machine_id ? item.machine_id : DEFAULT_MACHINE_ID
  const sessionId = typeof item?.session_id === 'string' ? item.session_id : ''
  if (!sessionId) return null
  const cwd = typeof item?.workspace_cwd === 'string' && item.workspace_cwd
    ? item.workspace_cwd
    : (typeof item?.cwd === 'string' ? item.cwd : '')
  const updatedMs = Date.parse(item?.updated_at ?? item?.seen_at ?? '') || 0
  const route = isAssistant
    ? `/persona/${encodeURIComponent(sessionId)}`
    : `/s/${encodeURIComponent(machineId)}/${encodeURIComponent(sessionId)}`
  const isSubagent = isSubagentSession(item)
  const foldedUnder = typeof item?.folded_under === 'string' && item.folded_under.trim()
    ? item.folded_under.trim()
    : undefined
  const internalAssistant = isInternalAssistantSession(item)
  const origin = typeof item?.origin === 'string' && item.origin.trim()
    ? item.origin.trim()
    : undefined
  return {
    id: sessionId,
    machineId,
    source,
    sourceLabel: meta.label,
    sourceColor: meta.color,
    assistant: isAssistant,
    ...(origin ? { origin } : {}),
    ...(isSubagent ? { isSubagent: true } : {}),
    ...(foldedUnder ? { foldedUnder } : {}),
    ...(internalAssistant ? { internalAssistant: true } : {}),
    ...(item?.is_subagent === true && typeof item.parent_session_id === 'string' && item.parent_session_id
      ? { parentRoute: `/s/${encodeURIComponent(String(item.parent_machine_id || machineId))}/${encodeURIComponent(item.parent_session_id)}` }
      : {}),
    title: rawTitle || sessionId.slice(0, 20),
    cwd,
    workspace: folderName(cwd),
    status: typeof item?.status === 'string' ? item.status : 'idle',
    updatedAt: updatedMs,
    route,
    archived: Boolean(archived || item?.archived === true),
    canArchive: true,
  }
}

export async function fetchArchivedPersonaSessions(
  cfg: PersonaConfig,
  options: FetchRawSessionsOptions = {},
): Promise<RawPersonaSession[]> {
  const headers = { ...personaHeaders, authorization: `Bearer ${cfg.token}`, accept: 'application/json' }
  const fetchImpl = options.fetchImpl || fetch
  const [agentRes, assistantRes] = await Promise.allSettled([
    fetchImpl(`${cfg.baseUrl}/api/v1/sessions/archived`, {
      headers,
      signal: AbortSignal.timeout(4_000),
    }).then((r) => (r.ok ? (r.json() as Promise<{ sessions?: RawPersonaSession[] }>) : null)),
    fetchImpl(`${cfg.baseUrl}/api/v1/assistant?archived=1`, {
      headers,
      signal: AbortSignal.timeout(4_000),
    }).then((r) => (r.ok ? (r.json() as Promise<{ conversations?: RawPersonaSession[] }>) : null)),
  ])
  if (agentRes.status === 'rejected') {
    logWarn('sessions.archived', 'Failed to fetch archived agent sessions', {
      route: '/api/v1/sessions/archived',
      code: extractErrorCode(agentRes.reason),
    }, options)
  }
  if (assistantRes.status === 'rejected') {
    logWarn('sessions.archived', 'Failed to fetch archived assistant conversations', {
      route: '/api/v1/assistant?archived=1',
      code: extractErrorCode(assistantRes.reason),
    }, options)
  }
  const out: RawPersonaSession[] = []
  const seen = new Set<string>()
  if (agentRes.status === 'fulfilled' && Array.isArray(agentRes.value?.sessions)) {
    for (const s of agentRes.value.sessions) {
      if (s?.session_id && !seen.has(s.session_id)) {
        seen.add(s.session_id)
        out.push(s)
      }
    }
  }
  if (assistantRes.status === 'fulfilled' && Array.isArray(assistantRes.value?.conversations)) {
    for (const c of assistantRes.value.conversations) {
      if (c?.archived === true && c?.session_id && !seen.has(c.session_id)) {
        seen.add(c.session_id)
        out.push({ ...c, assistant: true, archived: true })
      }
    }
  }
  return out
}

export async function readExternalSessions(
  tracker: SessionTrackerLike | null = null,
  options: { includeArchived?: boolean } = {},
): Promise<ExternalSessionsResponse> {
  const includeArchived = options.includeArchived === true
  const cfg = await readLocalPersonaConfig()
  if (cfg.remoteBlocked) {
    return {
      sessions: [],
      archivedSessions: [],
      archivedLoaded: includeArchived,
      authenticated: false,
      online: false,
      error: 'remote-upstream-blocked',
      baseUrl: cfg.baseUrl,
      machineId: DEFAULT_MACHINE_ID,
    }
  }
  if (cfg.token === null) {
    return {
      sessions: [],
      archivedSessions: [],
      archivedLoaded: includeArchived,
      authenticated: false,
      online: false,
      error: 'unauthenticated',
      baseUrl: cfg.baseUrl,
      machineId: DEFAULT_MACHINE_ID,
    }
  }
  const fetched = await fetchRawPersonaSessions({ config: cfg })
  if (fetched.error) {
    return {
      sessions: [],
      archivedSessions: [],
      archivedLoaded: includeArchived,
      authenticated: true,
      online: false,
      error: fetched.error,
      baseUrl: cfg.baseUrl,
      machineId: DEFAULT_MACHINE_ID,
    }
  }
  const rawList = fetched.rawList
  if (tracker) tracker.ingestRawSessions(rawList)
  const sessions: ExternalSessionItem[] = []
  let mainWorking = false
  for (const item of rawList) {
    const rawTitle = typeof item?.title === 'string' ? item.title.trim() : ''
    if (item?.assistant === true && rawTitle === 'Persona') {
      if (item?.status === 'working') mainWorking = true
      continue
    }
    if (item?.archived === true) continue
    const norm = normalizeExternalItem(item, false)
    if (norm) sessions.push(norm)
  }
  const archivedSessions: ExternalSessionItem[] = []
  if (includeArchived) {
    const rawArchived = await fetchArchivedPersonaSessions(cfg)
    for (const item of rawArchived) {
      const norm = normalizeExternalItem(item, true)
      if (norm) archivedSessions.push(norm)
    }
    archivedSessions.sort((a, b) => b.updatedAt - a.updatedAt)
  }
  sessions.sort((a, b) => b.updatedAt - a.updatedAt)
  const enginesMeta: Record<string, EngineMeta> = {}
  for (const eng of listEngineAdapters().activeEngines) {
    enginesMeta[eng.id] = {
      id: eng.id,
      label: eng.label,
      color: eng.color,
      builtin: Boolean(eng.builtin),
      custom: Boolean(eng.custom),
      discovered: false,
    }
  }
  for (const s of [...sessions, ...archivedSessions]) {
    if (s.source && !enginesMeta[s.source]) {
      enginesMeta[s.source] = getEngineMeta(s.source)
    }
  }
  return {
    sessions,
    archivedSessions,
    archivedLoaded: includeArchived,
    enginesMeta,
    mainWorking,
    authenticated: true,
    online: true,
    baseUrl: cfg.baseUrl,
    machineId: DEFAULT_MACHINE_ID,
  }
}

function matchSessionIdentity(
  item: RawPersonaSession | null | undefined,
  machineId: string,
  sessionId: string,
  isAssistant: boolean,
): boolean {
  const itemSessionId = typeof item?.session_id === 'string' ? item.session_id : (typeof item?.id === 'string' ? item.id : '')
  if (!itemSessionId || itemSessionId !== sessionId) return false
  const itemAssistant = item?.assistant === true
  if (itemAssistant !== Boolean(isAssistant)) return false
  if (!isAssistant) {
    const itemMachineId = typeof item?.machine_id === 'string' && item.machine_id
      ? item.machine_id
      : (typeof item?.machineId === 'string' && item.machineId ? item.machineId : DEFAULT_MACHINE_ID)
    if (itemMachineId !== machineId) return false
  }
  return true
}

export async function togglePersonaArchive(
  machineId: string,
  sessionId: string,
  archived: boolean,
  isAssistant = false,
  options: ToggleArchiveOptions = {},
): Promise<ToggleArchiveResult> {
  const cfg = options.config || await readLocalPersonaConfig()
  if (cfg.remoteBlocked) return { ok: false, status: 403, error: '已阻止非本机 Persona 上游地址' }
  if (cfg.token === null) return { ok: false, status: 401, error: 'Persona 未登录' }
  const effectiveMachineId = machineId || DEFAULT_MACHINE_ID
  if (!sessionId || (!isAssistant && !effectiveMachineId)) return { ok: false, status: 400, error: '缺少会话标识' }

  // 在服务端核验目标会话存在于当前可见/已知会话列表中
  const tracker = options.tracker || null
  let verified = false
  if (archived && tracker?.hasKnownSession?.(sessionId, effectiveMachineId, isAssistant)) {
    verified = true
  } else {
    const fetchActive = options.fetchActive || fetchRawPersonaSessions
    const fetchArchived = options.fetchArchived || fetchArchivedPersonaSessions
    if (archived) {
      const activeRes = await fetchActive()
      const rawList = Array.isArray(activeRes?.rawList) ? activeRes.rawList : []
      if (tracker && rawList.length > 0) tracker.ingestRawSessions(rawList)
      verified = rawList.some((item) => item?.archived !== true && matchSessionIdentity(item, effectiveMachineId, sessionId, isAssistant))
    } else {
      const archivedList = await fetchArchived(cfg)
      verified = Array.isArray(archivedList) && archivedList.some((item) => matchSessionIdentity(item, effectiveMachineId, sessionId, isAssistant))
    }
  }
  if (!verified) {
    return { ok: false, status: 404, error: '目标会话不存在或不在当前可见会话列表中' }
  }

  if (options.signal?.aborted) {
    return { ok: false, status: 499, error: '请求已取消', aborted: true }
  }
  const action = archived ? 'archive' : 'unarchive'
  const url = isAssistant
    ? `${cfg.baseUrl}/api/v1/assistant/conversations/${encodeURIComponent(sessionId)}/${action}`
    : `${cfg.baseUrl}/api/v1/sessions/${encodeURIComponent(effectiveMachineId)}/${encodeURIComponent(sessionId)}/${action}`
  const fetchImpl = options.fetchImpl || fetch
  const itemTimeoutMs = typeof options.timeoutMs === 'number' && options.timeoutMs > 0
    ? options.timeoutMs
    : 5_000
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        ...personaHeaders,
        authorization: `Bearer ${cfg.token}`,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: '{}',
      signal: composeAbortSignal(itemTimeoutMs, options.signal),
    })
    if (res.status === 409) {
      return { ok: false, status: 409, error: '会话正在运行，暂无法归档' }
    }
    if (!res.ok) {
      logWarn('sessions.archive', 'Upstream archive toggle returned non-OK status', {
        route: '/api/dsh-persona-panel/archive',
        status: res.status,
      }, options)
      return { ok: false, status: res.status, error: `Persona 返回 HTTP ${res.status}` }
    }
    clearRawSessionsCache()
    return { ok: true, status: 200 }
  } catch (err) {
    if (options.signal?.aborted) {
      return { ok: false, status: 499, error: '请求已取消', aborted: true }
    }
    logWarn('sessions.archive', 'Archive toggle request failed', {
      route: '/api/dsh-persona-panel/archive',
      code: extractErrorCode(err),
    }, options)
    const errName = err && typeof err === 'object' && 'name' in err ? (err as { name?: unknown }).name : undefined
    const timedOut = errName === 'TimeoutError'
    return {
      ok: false,
      status: 502,
      error: timedOut ? 'Persona 响应超时' : '无法连接 Persona',
      ...(timedOut ? { timedOut: true } : {}),
    }
  }
}

export interface ArchiveStaleSessionsOptions extends LogOptions {
  days?: number
  dryRun?: boolean
  now?: number
  nowFn?: () => number
  totalBudgetMs?: number
  perItemTimeoutMs?: number
  signal?: AbortSignal
  config?: PersonaConfig
  tracker?: SessionTrackerLike | null
  fetchActive?: () => Promise<FetchRawSessionsResult>
  fetchImpl?: typeof fetch
  settingsFile?: string
  env?: NodeJS.ProcessEnv
}

export async function archiveStalePersonaSessions(
  options: ArchiveStaleSessionsOptions = {},
): Promise<ArchiveStaleSessionsResult> {
  const nowFn = options.nowFn ?? Date.now
  const budgetMs = typeof options.totalBudgetMs === 'number' && options.totalBudgetMs > 0
    ? Math.floor(options.totalBudgetMs)
    : DEFAULT_ARCHIVE_STALE_BUDGET_MS
  const perItemTimeoutMs = typeof options.perItemTimeoutMs === 'number' && options.perItemTimeoutMs > 0
    ? Math.floor(options.perItemTimeoutMs)
    : DEFAULT_ARCHIVE_ITEM_TIMEOUT_MS
  const deadline = nowFn() + budgetMs
  const remainingBudgetMs = (): number => Math.floor(deadline - nowFn())

  if (options.signal?.aborted) {
    return {
      ok: false,
      status: 499,
      days: DEFAULT_STALE_SESSION_ARCHIVE_DAYS,
      matchedCount: 0,
      archivedCount: 0,
      skippedCount: 0,
      failedCount: 0,
      aborted: true,
      error: '批量归档请求已取消',
    }
  }

  const cfg = options.config || await readLocalPersonaConfig({
    settingsFile: options.settingsFile,
    env: options.env,
  })
  if (cfg.remoteBlocked) {
    return {
      ok: false,
      status: 403,
      days: DEFAULT_STALE_SESSION_ARCHIVE_DAYS,
      matchedCount: 0,
      archivedCount: 0,
      skippedCount: 0,
      failedCount: 0,
      error: '已阻止非本机 Persona 上游地址',
    }
  }
  if (cfg.token === null) {
    return {
      ok: false,
      status: 401,
      days: DEFAULT_STALE_SESSION_ARCHIVE_DAYS,
      matchedCount: 0,
      archivedCount: 0,
      skippedCount: 0,
      failedCount: 0,
      error: 'Persona 未登录',
    }
  }

  let effectiveDays: number
  if (options.days !== undefined) {
    const rawDays = typeof options.days === 'number' ? options.days : Number(options.days)
    if (
      !Number.isInteger(rawDays) ||
      rawDays < MIN_STALE_SESSION_ARCHIVE_DAYS ||
      rawDays > MAX_STALE_SESSION_ARCHIVE_DAYS
    ) {
      return {
        ok: false,
        status: 400,
        days: DEFAULT_STALE_SESSION_ARCHIVE_DAYS,
        matchedCount: 0,
        archivedCount: 0,
        skippedCount: 0,
        failedCount: 0,
        error: `staleSessionArchiveDays 必须为 ${MIN_STALE_SESSION_ARCHIVE_DAYS}–${MAX_STALE_SESSION_ARCHIVE_DAYS} 范围内的整数`,
      }
    }
    effectiveDays = rawDays
  } else {
    const settings = await getEffectiveSettings({
      settingsFile: options.settingsFile,
      env: options.env,
    })
    effectiveDays = settings.staleSessionArchiveDays ?? DEFAULT_STALE_SESSION_ARCHIVE_DAYS
  }

  const remBeforeFetch = remainingBudgetMs()
  if (options.signal?.aborted || remBeforeFetch <= 0) {
    const isAborted = Boolean(options.signal?.aborted)
    return {
      ok: false,
      status: isAborted ? 499 : 200,
      days: effectiveDays,
      matchedCount: 0,
      archivedCount: 0,
      skippedCount: 0,
      failedCount: 0,
      ...(isAborted ? { aborted: true, error: '批量归档请求已取消' } : { timedOut: true, error: '批量归档超时预算耗尽' }),
    }
  }

  const fetchActive = options.fetchActive || (() => fetchRawPersonaSessions({
    config: cfg,
    fetchImpl: options.fetchImpl,
    logger: options.logger,
    signal: options.signal,
    timeoutMs: Math.min(4_000, remBeforeFetch),
  }))
  const activeRes = await fetchActive()
  if (activeRes.error) {
    const isAborted = activeRes.error === 'aborted' || Boolean(options.signal?.aborted)
    return {
      ok: false,
      status: isAborted ? 499 : 502,
      days: effectiveDays,
      matchedCount: 0,
      archivedCount: 0,
      skippedCount: 0,
      failedCount: 0,
      ...(isAborted ? { aborted: true } : {}),
      error: isAborted ? '批量归档请求已取消' : `无法读取会话列表 (${activeRes.error})`,
    }
  }

  const rawList = Array.isArray(activeRes.rawList) ? activeRes.rawList : []
  if (options.tracker && rawList.length > 0) {
    options.tracker.ingestRawSessions(rawList)
  }

  const now = typeof options.now === 'number' ? options.now : nowFn()
  const staleRaw = filterStaleSessions(rawList, effectiveDays, now)
  const candidates = staleRaw
    .map((item) => {
      const id = typeof item.session_id === 'string' ? item.session_id : (typeof item.id === 'string' ? item.id : '')
      if (!id) return null
      const machineId = typeof item.machine_id === 'string' && item.machine_id
        ? item.machine_id
        : (typeof item.machineId === 'string' && item.machineId ? item.machineId : DEFAULT_MACHINE_ID)
      const rawTitle = typeof item.title === 'string' ? item.title.trim() : ''
      const updatedAt = Date.parse(item.updated_at ?? item.seen_at ?? '') || 0
      return {
        id,
        machineId,
        title: rawTitle || id.slice(0, 20),
        status: typeof item.status === 'string' ? item.status : 'idle',
        updatedAt,
        assistant: item.assistant === true,
      }
    })
    .filter((c): c is NonNullable<typeof c> => c !== null)

  if (options.dryRun === true || candidates.length === 0) {
    return {
      ok: true,
      status: 200,
      days: effectiveDays,
      matchedCount: candidates.length,
      archivedCount: 0,
      skippedCount: 0,
      failedCount: 0,
      candidates,
    }
  }

  let archivedCount = 0
  let skippedCount = 0
  let failedCount = 0
  let timedOut = false
  let aborted = false
  let remainingCandidates: typeof candidates = []
  const errors: string[] = []
  const cachedActiveFetch = async (): Promise<FetchRawSessionsResult> => ({
    rawList,
    authenticated: true,
  })

  for (let i = 0; i < candidates.length; i++) {
    const item = candidates[i]
    if (options.signal?.aborted) {
      aborted = true
      remainingCandidates = candidates.slice(i)
      break
    }
    const remMs = remainingBudgetMs()
    if (remMs <= 0) {
      timedOut = true
      remainingCandidates = candidates.slice(i)
      break
    }
    const res = await togglePersonaArchive(item.machineId, item.id, true, item.assistant, {
      config: cfg,
      tracker: options.tracker,
      fetchActive: cachedActiveFetch,
      fetchImpl: options.fetchImpl,
      logger: options.logger,
      signal: options.signal,
      timeoutMs: Math.min(perItemTimeoutMs, remMs),
    })
    if (res.ok) {
      archivedCount += 1
      if (options.signal?.aborted) {
        aborted = true
        remainingCandidates = candidates.slice(i + 1)
        break
      }
    } else if (res.aborted || options.signal?.aborted) {
      aborted = true
      remainingCandidates = candidates.slice(i)
      break
    } else if (res.status === 409) {
      skippedCount += 1
    } else if (res.timedOut && remainingBudgetMs() <= 0) {
      timedOut = true
      remainingCandidates = candidates.slice(i)
      break
    } else {
      failedCount += 1
      if (res.error && errors.length < 10) errors.push(`${item.id}: ${res.error}`)
    }
  }

  return {
    ok: !aborted && (failedCount === 0 || archivedCount > 0 || timedOut),
    status: aborted ? 499 : 200,
    days: effectiveDays,
    matchedCount: candidates.length,
    archivedCount,
    skippedCount,
    failedCount,
    ...(remainingCandidates.length > 0
      ? { remainingCount: remainingCandidates.length, remainingCandidates }
      : {}),
    ...(timedOut ? { timedOut: true } : {}),
    ...(aborted ? { aborted: true } : {}),
    candidates,
    ...(errors.length > 0 ? { errors } : {}),
  }
}
