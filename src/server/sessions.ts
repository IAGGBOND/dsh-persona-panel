import { personaHeaders } from './protocol'
import type { EngineMeta, ExternalSessionItem, ExternalSessionsResponse } from '../shared/types'
import {
  DEFAULT_MACHINE_ID,
  classifySource,
  folderName,
} from './constants'
import { getEngineMeta, listEngineAdapters, type EngineRegistry } from './engines'
import { readLocalPersonaConfig, type PersonaConfig } from './config'
import { extractErrorCode, logWarn, type LogOptions } from './logger'

export interface RawPersonaSession {
  session_id?: string
  id?: string
  machine_id?: string
  machineId?: string
  title?: string
  agent?: string
  source_instance_id?: string
  assistant?: boolean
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

export interface FetchRawSessionsOptions extends LogOptions {
  config?: PersonaConfig
  fetchImpl?: typeof fetch
}

export interface FetchRawSessionsResult {
  rawList: RawPersonaSession[]
  authenticated: boolean
  error?: string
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
}

export interface ToggleArchiveResult {
  ok: boolean
  status: number
  error?: string
}

export async function fetchRawPersonaSessions(
  options: FetchRawSessionsOptions = {},
): Promise<FetchRawSessionsResult> {
  const cfg = options.config || await readLocalPersonaConfig()
  if (cfg.remoteBlocked) return { rawList: [], authenticated: false, error: 'remote-upstream-blocked' }
  if (cfg.token === null) return { rawList: [], authenticated: false }
  const fetchImpl = options.fetchImpl || fetch
  try {
    const response = await fetchImpl(`${cfg.baseUrl}/api/v1/sessions`, {
      headers: { ...personaHeaders, authorization: `Bearer ${cfg.token}`, accept: 'application/json' },
      signal: AbortSignal.timeout(4_000),
    })
    if (!response.ok) {
      logWarn('sessions.fetch', 'Upstream /api/v1/sessions returned non-OK status', {
        route: '/api/v1/sessions',
        status: response.status,
      }, options)
      return { rawList: [], authenticated: true, error: `http-${response.status}` }
    }
    const data = await response.json() as { sessions?: unknown }
    const rawList = Array.isArray(data?.sessions) ? (data.sessions as RawPersonaSession[]) : []
    return { rawList, authenticated: true }
  } catch (err) {
    const code = extractErrorCode(err)
    logWarn('sessions.fetch', 'Failed to fetch Persona sessions', {
      route: '/api/v1/sessions',
      code,
    }, options)
    const errName = err && typeof err === 'object' && 'name' in err ? (err as { name?: unknown }).name : undefined
    return { rawList: [], authenticated: true, error: errName === 'TimeoutError' ? 'timeout' : 'offline' }
  }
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
  return {
    id: sessionId,
    machineId,
    source,
    sourceLabel: meta.label,
    sourceColor: meta.color,
    assistant: isAssistant,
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

  const action = archived ? 'archive' : 'unarchive'
  const url = isAssistant
    ? `${cfg.baseUrl}/api/v1/assistant/conversations/${encodeURIComponent(sessionId)}/${action}`
    : `${cfg.baseUrl}/api/v1/sessions/${encodeURIComponent(effectiveMachineId)}/${encodeURIComponent(sessionId)}/${action}`
  const fetchImpl = options.fetchImpl || fetch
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
      signal: AbortSignal.timeout(5_000),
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
    return { ok: true, status: 200 }
  } catch (err) {
    logWarn('sessions.archive', 'Archive toggle request failed', {
      route: '/api/dsh-persona-panel/archive',
      code: extractErrorCode(err),
    }, options)
    const errName = err && typeof err === 'object' && 'name' in err ? (err as { name?: unknown }).name : undefined
    return { ok: false, status: 502, error: errName === 'TimeoutError' ? 'Persona 响应超时' : '无法连接 Persona' }
  }
}
