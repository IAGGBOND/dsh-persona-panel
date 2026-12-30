import path from 'node:path'
import { appendFile, mkdir, open, rename, stat } from 'node:fs/promises'
import type { RouteTelemetryResponse, TelemetryContextBreakdown, TelemetryTurnInfo } from '../shared/types'
import {
  DEFAULT_GHOST_GRACE_MS,
  DEFAULT_MACHINE_ID,
  DEFAULT_MAX_LAST_TURNS,
  DEFAULT_MAX_SNAPSHOTS,
  DEFAULT_MAX_TELEMETRY_BYTES,
  DEFAULT_SNAPSHOT_TTL_MS,
  DEFAULT_STARTUP_TAIL_BYTES,
  MAX_TELEMETRY_TEXT_CHARS,
  TELEMETRY_FILE,
  classifySource,
  toPositiveInt,
} from './constants'
import { fetchRawPersonaSessions, type FetchRawSessionsResult, type RawPersonaSession } from './sessions'
import { extractErrorCode, logWarn, type LogOptions } from './logger'

export interface SendTarget {
  kind: 'session' | 'main'
  sessionId: string
}

export interface EffectiveTurnMetricsInput {
  deltaTokens?: number
  decodeMs?: number
  totalMs?: number
  ttftMs?: number | null
  crossTurnBackfill?: boolean
}

export interface EffectiveTurnMetrics {
  tokPerSec: number | null
  ttftMs: number | null
  batchArtifact: boolean
}

export interface TelemetryRecord {
  ts: number
  source: string
  sessionId: string
  machineId: string
  title: string
  model: string
  isMain: boolean
  ttftMs: number | null
  totalMs: number
  decodeMs: number
  deltaTokens: number
  tokPerSec: number | null
  outputTokens: number
  contextTokens: number
  contextWindow: number
  contextPercent: number | null
  ghostClosed?: boolean
}

interface SessionSnapshot {
  sessionId: string
  machineId: string
  source: string
  assistant: boolean
  cwd: string
  title: string
  model: string
  status: string
  isMain: boolean
  outputTokens: number
  contextTokens: number
  contextWindow: number
  contextPercent: number | null
  contextBreakdown: TelemetryContextBreakdown | null
  lastText: string
  stateSinceMs: number
  updatedAt: number
  lastSeenAt: number
}

interface ActiveTurnState {
  t0: number
  t1: number | null
  ttftMs: number | null
  startTokens: number
  baselineText: string
  model: string
  source: string
  title: string
  machineId: string
  isMain: boolean
  lastSeenAt: number
  missingSince: number | null
}

interface PendingSendState {
  t0: number
  startTokens: number | null
  baselineText: string | null
}

export interface TelemetryTrackerOptions extends LogOptions {
  telemetryFile?: string
  fetchRaw?: () => Promise<FetchRawSessionsResult>
  ghostGraceMs?: number
  maxSnapshots?: number
  maxLastTurns?: number
  snapshotTtlMs?: number
  maxTelemetryBytes?: number
  startupTailBytes?: number
  maxTextChars?: number
}

export interface TelemetryTracker {
  noteSend(target: SendTarget | null | undefined): void
  ingestRawSessions(rawList: RawPersonaSession[], now?: number): void
  getRouteTelemetry(route: string): Promise<RouteTelemetryResponse>
  getKnownCwds(): string[]
  hasKnownSession(sessionId: string, machineId?: string, isAssistant?: boolean): boolean
  pollNow(): Promise<void>
  flushPersisted(): Promise<void>
  getStats(): {
    snapshotsSize: number
    activeTurnsSize: number
    lastTurnsSize: number
    hasPollTimer: boolean
  }
  close(): void
}

function normalizeBreakdown(raw: unknown): TelemetryContextBreakdown | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  return {
    source: typeof obj.source === 'string' ? obj.source : 'estimated',
    systemAndRules: toPositiveInt(obj.system_and_rules),
    toolsAndMcp: toPositiveInt(obj.tools_and_mcp),
    conversation: toPositiveInt(obj.conversation),
    toolOutputs: toPositiveInt(obj.tool_outputs),
    free: toPositiveInt(obj.free),
  }
}

export function extractSendTarget(method: unknown, rawUrl: unknown): SendTarget | null {
  if (String(method || '').toUpperCase() !== 'POST' || typeof rawUrl !== 'string') return null
  const pathname = rawUrl.split('?')[0]
  const m0 = pathname.match(/^\/api\/v1\/sessions\/[^/]+\/([^/]+)\/(?:messages|send|prompt|input|queue\/send-now)(?:\/|$)/)
  if (m0) {
    try {
      return { kind: 'session', sessionId: decodeURIComponent(m0[1]) }
    } catch {
      return { kind: 'session', sessionId: m0[1] }
    }
  }
  const m1 = pathname.match(/^\/api\/v1\/machines\/[^/]+\/sessions\/([^/]+)\/(?:messages|send|prompt|input)(?:\/|$)/)
  if (m1) {
    try {
      return { kind: 'session', sessionId: decodeURIComponent(m1[1]) }
    } catch {
      return { kind: 'session', sessionId: m1[1] }
    }
  }
  const m2 = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/(?:messages|send|prompt|input)(?:\/|$)/)
  if (m2) {
    try {
      return { kind: 'session', sessionId: decodeURIComponent(m2[1]) }
    } catch {
      return { kind: 'session', sessionId: m2[1] }
    }
  }
  if (/^\/api\/v1\/assistant\/(?:turns|conversations)(?:\/|$)/.test(pathname)) {
    return { kind: 'main', sessionId: '__main__' }
  }
  return null
}

export const MAX_PLAUSIBLE_TPS = 500

export function computeEffectiveTurnMetrics({
  deltaTokens = 0,
  decodeMs = 0,
  totalMs = 0,
  ttftMs = null,
  crossTurnBackfill = false,
}: EffectiveTurnMetricsInput = {}): EffectiveTurnMetrics {
  const delta = toPositiveInt(deltaTokens)
  const dec = toPositiveInt(decodeMs)
  const tot = toPositiveInt(totalMs)
  const validTtft = typeof ttftMs === 'number' && Number.isFinite(ttftMs) && ttftMs >= 0 ? ttftMs : null

  if (delta <= 0) {
    return { tokPerSec: null, ttftMs: validTtft, batchArtifact: false }
  }

  if (crossTurnBackfill) {
    return { tokPerSec: null, ttftMs: null, batchArtifact: true }
  }

  const rawDecodeTps = dec > 0 ? delta / (dec / 1000) : null
  if (rawDecodeTps !== null && Number.isFinite(rawDecodeTps) && rawDecodeTps <= MAX_PLAUSIBLE_TPS) {
    return {
      tokPerSec: Number(rawDecodeTps.toFixed(1)),
      ttftMs: validTtft,
      batchArtifact: false,
    }
  }

  const e2eTps = tot > 0 ? delta / (tot / 1000) : null
  if (e2eTps !== null && Number.isFinite(e2eTps) && e2eTps <= MAX_PLAUSIBLE_TPS) {
    return {
      tokPerSec: Number(e2eTps.toFixed(1)),
      ttftMs: null,
      batchArtifact: true,
    }
  }

  return { tokPerSec: null, ttftMs: null, batchArtifact: true }
}

function pruneMapByTtlAndCap<K, V>(
  map: Map<K, V>,
  maxEntries: number,
  ttlMs: number,
  now: number,
  getTs: (v: V) => number,
  protectedKeys: Set<K> | null = null,
): void {
  if (ttlMs > 0) {
    for (const [k, v] of map.entries()) {
      if (protectedKeys && protectedKeys.has(k)) continue
      const ts = Number(getTs(v)) || 0
      if (ts > 0 && now - ts > ttlMs) {
        map.delete(k)
      }
    }
  }
  if (maxEntries > 0 && map.size > maxEntries) {
    const entries: Array<[K, number]> = []
    for (const [k, v] of map.entries()) {
      if (protectedKeys && protectedKeys.has(k)) continue
      entries.push([k, Number(getTs(v)) || 0])
    }
    entries.sort((a, b) => a[1] - b[1])
    let toRemove = map.size - maxEntries
    for (const [k] of entries) {
      if (toRemove <= 0) break
      map.delete(k)
      toRemove -= 1
    }
  }
}

export function truncateTelemetryText(raw: unknown, maxChars = MAX_TELEMETRY_TEXT_CHARS): string {
  const str = typeof raw === 'string' ? raw : ''
  if (str.length <= maxChars) return str
  const prefix = `[len=${str.length}]`
  const keep = Math.max(0, maxChars - prefix.length)
  return keep > 0 ? `${prefix}${str.slice(-keep)}` : prefix.slice(0, maxChars)
}

async function readTailText(filePath: string, maxBytes: number): Promise<string> {
  const fh = await open(filePath, 'r')
  try {
    const info = await fh.stat()
    if (info.size <= 0) return ''
    const readSize = Math.min(info.size, Math.max(1, maxBytes))
    const startOffset = Math.max(0, info.size - readSize)
    const prefixByte = startOffset > 0 ? 1 : 0
    const totalToRead = readSize + prefixByte
    const buf = Buffer.allocUnsafe(totalToRead)
    let totalRead = 0
    while (totalRead < totalToRead) {
      const { bytesRead } = await fh.read(
        buf,
        totalRead,
        totalToRead - totalRead,
        startOffset - prefixByte + totalRead,
      )
      if (bytesRead <= 0) break
      totalRead += bytesRead
    }
    const filled = buf.subarray(0, totalRead)
    if (startOffset > 0) {
      if (filled.length <= 1) return ''
      // If the byte immediately preceding startOffset is LF, startOffset is already a clean line boundary
      if (filled[0] === 0x0a) {
        return filled.subarray(1).toString('utf8')
      }
      // Otherwise skip the partial first line in raw bytes before UTF-8 decoding to avoid split multibyte chars
      const firstNl = filled.indexOf(0x0a, 1)
      return firstNl >= 0 ? filled.subarray(firstNl + 1).toString('utf8') : ''
    }
    return filled.toString('utf8')
  } finally {
    await fh.close()
  }
}

export function createTelemetryTracker(options: TelemetryTrackerOptions = {}): TelemetryTracker {
  const telemetryFile = options.telemetryFile || TELEMETRY_FILE
  const telemetryDir = path.dirname(telemetryFile)
  const customFetchRaw = options.fetchRaw || null
  const ghostGraceMs = typeof options.ghostGraceMs === 'number' && options.ghostGraceMs >= 0
    ? options.ghostGraceMs
    : DEFAULT_GHOST_GRACE_MS
  const maxSnapshots = typeof options.maxSnapshots === 'number' && options.maxSnapshots > 0
    ? options.maxSnapshots
    : DEFAULT_MAX_SNAPSHOTS
  const maxLastTurns = typeof options.maxLastTurns === 'number' && options.maxLastTurns > 0
    ? options.maxLastTurns
    : DEFAULT_MAX_LAST_TURNS
  const snapshotTtlMs = typeof options.snapshotTtlMs === 'number' && options.snapshotTtlMs >= 0
    ? options.snapshotTtlMs
    : DEFAULT_SNAPSHOT_TTL_MS
  const maxTelemetryBytes = typeof options.maxTelemetryBytes === 'number' && options.maxTelemetryBytes > 0
    ? options.maxTelemetryBytes
    : DEFAULT_MAX_TELEMETRY_BYTES
  const startupTailBytes = typeof options.startupTailBytes === 'number' && options.startupTailBytes > 0
    ? Math.floor(options.startupTailBytes)
    : DEFAULT_STARTUP_TAIL_BYTES
  const maxTextChars = typeof options.maxTextChars === 'number' && options.maxTextChars > 0
    ? Math.floor(options.maxTextChars)
    : MAX_TELEMETRY_TEXT_CHARS

  const snapshots = new Map<string, SessionSnapshot>()
  const activeTurns = new Map<string, ActiveTurnState>()
  const lastTurnBySession = new Map<string, TelemetryRecord>()
  const pendingSends = new Map<string, PendingSendState>()
  const zeroTokenSessions = new Set<string>()
  let mainSessionId: string | null = null
  let pollTimer: ReturnType<typeof setTimeout> | null = null
  let polling = false
  let closed = false
  let lastFetchAt = 0
  let persistChain: Promise<void> = Promise.resolve()

  async function loadPersistedHistory(): Promise<void> {
    try {
      const content = await readTailText(telemetryFile, startupTailBytes)
      const lines = content.trim().split('\n').slice(-Math.min(maxLastTurns, 200))
      let badLines = 0
      for (const line of lines) {
        if (!line.trim()) continue
        try {
          const rec = JSON.parse(line) as TelemetryRecord
          if (rec && typeof rec.sessionId === 'string' && rec.sessionId) {
            const outTok = toPositiveInt(rec.outputTokens)
            if (outTok === 0) zeroTokenSessions.add(rec.sessionId)
            else zeroTokenSessions.delete(rec.sessionId)
            const deltaTok = toPositiveInt(rec.deltaTokens)
            const totMs = toPositiveInt(rec.totalMs)
            const decMs = toPositiveInt(rec.decodeMs)
            if (deltaTok > 0 && (decMs > 0 || totMs > 0)) {
              const eff = computeEffectiveTurnMetrics({
                deltaTokens: deltaTok,
                decodeMs: decMs > 0 ? decMs : totMs,
                totalMs: totMs,
                ttftMs: rec.ttftMs,
              })
              rec.tokPerSec = eff.tokPerSec
              rec.ttftMs = eff.ttftMs
            }
            lastTurnBySession.set(rec.sessionId, rec)
            if (rec.isMain === true) lastTurnBySession.set('__main__', rec)
          }
        } catch {
          badLines += 1
        }
      }
      if (badLines > 0) {
        logWarn('telemetry.load', 'Skipped malformed JSONL lines while loading telemetry history', {
          code: 'JSON_PARSE',
          reason: `skipped_${badLines}`,
        }, options)
      }
      const protectedTurnKeys = new Set<string>(['__main__'])
      if (mainSessionId) protectedTurnKeys.add(mainSessionId)
      pruneMapByTtlAndCap(lastTurnBySession, maxLastTurns, 0, Date.now(), (r) => r?.ts || 0, protectedTurnKeys)
    } catch (err) {
      const code = extractErrorCode(err)
      if (code !== 'ENOENT') {
        logWarn('telemetry.load', 'Failed to load persisted telemetry history', { code }, options)
      }
    }
  }

  function persistTurn(record: TelemetryRecord): Promise<void> {
    const task = persistChain.then(async () => {
      try {
        await mkdir(telemetryDir, { recursive: true })
        try {
          const info = await stat(telemetryFile)
          if (info.size >= maxTelemetryBytes) {
            await rename(telemetryFile, `${telemetryFile}.1`)
          }
        } catch (err) {
          const code = extractErrorCode(err)
          if (code !== 'ENOENT') {
            logWarn('telemetry.rotate', 'Failed to inspect or rotate telemetry log', { code }, options)
          }
        }
        await appendFile(telemetryFile, `${JSON.stringify(record)}\n`, 'utf8')
      } catch (err) {
        logWarn('telemetry.persist', 'Failed to persist telemetry record', { code: extractErrorCode(err) }, options)
      }
    })
    persistChain = task.catch(() => {})
    return task
  }

  function clearPoll(): void {
    if (pollTimer !== null) {
      clearTimeout(pollTimer)
      pollTimer = null
    }
  }

  function schedulePoll(delayMs: number): void {
    if (closed) return
    clearPoll()
    pollTimer = setTimeout(async () => {
      pollTimer = null
      await pollNow()
    }, delayMs)
  }

  function noteSend(target: SendTarget | null | undefined): void {
    if (!target || !target.sessionId) return
    const now = Date.now()
    const snap = target.kind === 'main' && mainSessionId
      ? snapshots.get(mainSessionId)
      : snapshots.get(target.sessionId)
    pendingSends.set(target.sessionId, {
      t0: now,
      startTokens: snap ? snap.outputTokens : null,
      baselineText: snap ? truncateTelemetryText(snap.lastText, maxTextChars) : null,
    })
    schedulePoll(500)
  }

  function finalizeTurn(
    sessionId: string,
    turn: ActiveTurnState,
    snap: SessionSnapshot | null,
    now: number,
    ghostClosed = false,
  ): TelemetryRecord {
    const tEnd = now
    const totalMs = Math.max(1, tEnd - turn.t0)
    const outputTokens = snap ? snap.outputTokens : turn.startTokens
    const deltaTokens = Math.max(0, outputTokens - turn.startTokens)
    const decodeMs = turn.t1 !== null ? Math.max(1, tEnd - turn.t1) : totalMs
    const crossTurnBackfill = turn.startTokens === 0 && outputTokens > 0 && zeroTokenSessions.has(sessionId)
    if (outputTokens === 0) {
      zeroTokenSessions.add(sessionId)
      if (zeroTokenSessions.size > maxLastTurns) {
        const firstKey = zeroTokenSessions.values().next().value
        if (firstKey !== undefined) zeroTokenSessions.delete(firstKey)
      }
    } else {
      zeroTokenSessions.delete(sessionId)
    }
    const effective = computeEffectiveTurnMetrics({
      deltaTokens,
      decodeMs,
      totalMs,
      ttftMs: turn.ttftMs,
      crossTurnBackfill,
    })
    const record: TelemetryRecord = {
      ts: tEnd,
      source: turn.source || snap?.source || 'persona',
      sessionId,
      machineId: snap?.machineId || turn.machineId || DEFAULT_MACHINE_ID,
      title: snap?.title || turn.title || sessionId.slice(0, 20),
      model: snap?.model || turn.model || '',
      isMain: Boolean(snap?.isMain || turn.isMain),
      ttftMs: effective.ttftMs,
      totalMs,
      decodeMs,
      deltaTokens,
      tokPerSec: effective.tokPerSec,
      outputTokens,
      contextTokens: snap?.contextTokens ?? 0,
      contextWindow: snap?.contextWindow ?? 0,
      contextPercent: snap?.contextPercent ?? null,
      ...(ghostClosed ? { ghostClosed: true } : {}),
    }
    lastTurnBySession.set(sessionId, record)
    if (record.isMain) lastTurnBySession.set('__main__', record)
    void persistTurn(record)
    return record
  }

  function ingestRawSessions(rawList: RawPersonaSession[], now = Date.now()): void {
    if (!Array.isArray(rawList)) return
    for (const [k, p] of pendingSends.entries()) {
      if (now - p.t0 > 20_000) pendingSends.delete(k)
    }

    let fallbackMainId: string | null = null
    let fallbackMainUpdated = -1
    const seenIds = new Set<string>()

    for (const item of rawList) {
      const sessionId = typeof item?.session_id === 'string' && item.session_id
        ? item.session_id
        : (typeof item?.id === 'string' ? item.id : '')
      if (!sessionId) continue
      seenIds.add(sessionId)
      const rawTitle = typeof item?.title === 'string' ? item.title.trim() : ''
      const isPrimaryMain = item?.assistant === true && rawTitle === 'Persona'
      const updatedMs = Date.parse(item?.updated_at ?? item?.seen_at ?? '') || 0
      if (isPrimaryMain) {
        mainSessionId = sessionId
      } else if (item?.assistant === true && updatedMs > fallbackMainUpdated) {
        fallbackMainId = sessionId
        fallbackMainUpdated = updatedMs
      }

      const prev = snapshots.get(sessionId) || null
      const outputTokens = toPositiveInt(item?.output_tokens)
      const contextTokens = toPositiveInt(item?.context_tokens)
      const contextWindow = toPositiveInt(item?.context_window)
      const contextPercent = contextWindow > 0
        ? Math.min(100, Number(((contextTokens / contextWindow) * 100).toFixed(1)))
        : null
      const status = typeof item?.status === 'string' ? item.status : 'idle'
      const model = typeof item?.model === 'string' ? item.model.trim() : ''
      const source = classifySource(item, { includePersona: true }) || (isPrimaryMain ? 'persona' : 'other')
      const machineId = typeof item?.machine_id === 'string' && item.machine_id
        ? item.machine_id
        : (typeof item?.machineId === 'string' && item.machineId ? item.machineId : DEFAULT_MACHINE_ID)
      const cwd = typeof item?.workspace_cwd === 'string' && item.workspace_cwd.trim()
        ? item.workspace_cwd.trim()
        : (typeof item?.cwd === 'string' ? item.cwd.trim() : '')
      const lastText = truncateTelemetryText(item?.last_text, maxTextChars)
      const stateSinceMs = Date.parse(item?.state_since ?? '') || 0

      const snap: SessionSnapshot = {
        sessionId,
        machineId,
        source,
        assistant: item?.assistant === true,
        cwd,
        title: rawTitle || sessionId.slice(0, 20),
        model,
        status,
        isMain: isPrimaryMain,
        outputTokens,
        contextTokens,
        contextWindow,
        contextPercent,
        contextBreakdown: normalizeBreakdown(item?.context_breakdown),
        lastText,
        stateSinceMs,
        updatedAt: updatedMs,
        lastSeenAt: now,
      }
      snapshots.set(sessionId, snap)

      if (status === 'working') {
        let turn = activeTurns.get(sessionId)
        if (!turn) {
          const pending = pendingSends.get(sessionId) || (isPrimaryMain ? pendingSends.get('__main__') : null)
          if (pending) {
            pendingSends.delete(sessionId)
            if (isPrimaryMain) pendingSends.delete('__main__')
          }
          let t0 = now
          if (pending && now - pending.t0 <= 20_000) {
            t0 = pending.t0
          } else if (stateSinceMs > 0 && stateSinceMs <= now && now - stateSinceMs <= 120_000) {
            t0 = stateSinceMs
          }
          const startTokens = pending?.startTokens ?? prev?.outputTokens ?? outputTokens
          const baselineText = truncateTelemetryText(pending?.baselineText ?? prev?.lastText ?? lastText, maxTextChars)
          turn = {
            t0,
            t1: null,
            ttftMs: null,
            startTokens,
            baselineText,
            model,
            source,
            title: snap.title,
            machineId,
            isMain: isPrimaryMain,
            lastSeenAt: now,
            missingSince: null,
          }
          activeTurns.set(sessionId, turn)
        } else {
          turn.lastSeenAt = now
          turn.missingSince = null
          if (!turn.model && model) {
            turn.model = model
          }
        }

        if (turn.t1 === null) {
          const tokenAdvanced = outputTokens > turn.startTokens
          const textAdvanced = Boolean(lastText) && lastText !== turn.baselineText
          if (tokenAdvanced || textAdvanced) {
            turn.t1 = now
            turn.ttftMs = Math.max(0, turn.t1 - turn.t0)
          }
        }
      } else if (activeTurns.has(sessionId)) {
        const turn = activeTurns.get(sessionId)!
        activeTurns.delete(sessionId)
        finalizeTurn(sessionId, turn, snap, now, false)
      }
    }

    for (const [sessionId, turn] of Array.from(activeTurns.entries())) {
      if (seenIds.has(sessionId)) continue
      if (turn.missingSince === null || turn.missingSince === undefined) {
        turn.missingSince = now
      }
      if (now - turn.missingSince >= ghostGraceMs) {
        activeTurns.delete(sessionId)
        const snap = snapshots.get(sessionId) || null
        if (snap) snap.status = 'idle'
        finalizeTurn(sessionId, turn, snap, now, true)
      }
    }

    if (!mainSessionId && fallbackMainId) {
      mainSessionId = fallbackMainId
    }

    const protectedSnapKeys = new Set<string>(activeTurns.keys())
    if (mainSessionId) protectedSnapKeys.add(mainSessionId)
    pruneMapByTtlAndCap(snapshots, maxSnapshots, snapshotTtlMs, now, (s) => s?.lastSeenAt || s?.updatedAt || 0, protectedSnapKeys)

    const protectedTurnKeys = new Set<string>(['__main__'])
    if (mainSessionId) protectedTurnKeys.add(mainSessionId)
    pruneMapByTtlAndCap(lastTurnBySession, maxLastTurns, snapshotTtlMs, now, (r) => r?.ts || 0, protectedTurnKeys)

    if (activeTurns.size > 0 || pendingSends.size > 0) {
      let youngestMs = Infinity
      for (const turn of activeTurns.values()) {
        youngestMs = Math.min(youngestMs, Math.max(0, now - turn.t0))
      }
      for (const pending of pendingSends.values()) {
        youngestMs = Math.min(youngestMs, Math.max(0, now - pending.t0))
      }
      schedulePoll(youngestMs < 15_000 ? 600 : 1200)
    } else {
      clearPoll()
    }
  }

  async function pollNow(): Promise<void> {
    if (closed || polling) return
    polling = true
    try {
      const result = customFetchRaw
        ? await customFetchRaw()
        : await fetchRawPersonaSessions({
            cacheTtlMs: activeTurns.size > 0 || pendingSends.size > 0 ? 500 : undefined,
            logger: options.logger,
          })
      lastFetchAt = Date.now()
      if (Array.isArray(result?.rawList)) {
        ingestRawSessions(result.rawList, lastFetchAt)
      }
    } catch (err) {
      logWarn('telemetry.poll', 'Telemetry poll failed', { code: extractErrorCode(err) }, options)
    } finally {
      polling = false
    }
  }

  function resolveSessionIdFromRoute(route: unknown): string | null {
    if (typeof route !== 'string') return null
    const pathname = route.split('?')[0].split('#')[0]
    if (pathname === '/' || pathname === '/a') {
      return mainSessionId || '__main__'
    }
    const sm = pathname.match(/^\/s\/[^/]+\/([^/]+)/)
    if (sm) {
      try {
        return decodeURIComponent(sm[1])
      } catch {
        return sm[1]
      }
    }
    const pm = pathname.match(/^\/persona\/([^/]+)/)
    if (pm) {
      try {
        return decodeURIComponent(pm[1])
      } catch {
        return pm[1]
      }
    }
    return null
  }

  async function getRouteTelemetry(route: string): Promise<RouteTelemetryResponse> {
    const now = Date.now()
    if (now - lastFetchAt > 1200 || snapshots.size === 0) {
      await pollNow()
    }
    const resolvedId = resolveSessionIdFromRoute(route)
    if (!resolvedId) {
      return { ok: true, hasSession: false }
    }
    const snap = resolvedId === '__main__'
      ? (mainSessionId ? snapshots.get(mainSessionId) : null)
      : snapshots.get(resolvedId)
    const lastRec = lastTurnBySession.get(resolvedId) || (resolvedId === mainSessionId ? lastTurnBySession.get('__main__') : null) || null

    if (!snap) {
      if (lastRec) {
        return {
          ok: true,
          hasSession: true,
          sessionId: lastRec.sessionId,
          machineId: lastRec.machineId,
          source: lastRec.source,
          title: lastRec.title,
          model: lastRec.model,
          status: 'idle',
          outputTokens: lastRec.outputTokens || 0,
          contextTokens: lastRec.contextTokens || 0,
          contextWindow: lastRec.contextWindow || 0,
          contextPercent: lastRec.contextPercent ?? null,
          contextBreakdown: null,
          turn: {
            live: false,
            ttftMs: lastRec.ttftMs ?? null,
            totalMs: lastRec.totalMs ?? null,
            deltaTokens: lastRec.deltaTokens ?? 0,
            tokPerSec: lastRec.tokPerSec ?? null,
            ts: lastRec.ts ?? null,
          },
        }
      }
      return { ok: true, hasSession: false }
    }

    const active = activeTurns.get(snap.sessionId) || null
    let turn: TelemetryTurnInfo | null = null
    if (active) {
      const elapsedMs = Math.max(0, Date.now() - active.t0)
      const deltaTokens = Math.max(0, snap.outputTokens - active.startTokens)
      const decodeMs = active.t1 !== null ? Math.max(1, Date.now() - active.t1) : Math.max(1, elapsedMs)
      const crossTurnBackfill = active.startTokens === 0 && snap.outputTokens > 0 && zeroTokenSessions.has(snap.sessionId)
      const effective = computeEffectiveTurnMetrics({
        deltaTokens,
        decodeMs,
        totalMs: Math.max(1, elapsedMs),
        ttftMs: active.ttftMs,
        crossTurnBackfill,
      })
      turn = {
        live: true,
        elapsedMs,
        ttftMs: effective.ttftMs,
        deltaTokens,
        tokPerSec: effective.tokPerSec,
        totalMs: null,
        ts: active.t0,
      }
    } else if (lastRec) {
      turn = {
        live: false,
        elapsedMs: null,
        ttftMs: lastRec.ttftMs ?? null,
        deltaTokens: lastRec.deltaTokens ?? 0,
        tokPerSec: lastRec.tokPerSec ?? null,
        totalMs: lastRec.totalMs ?? null,
        ts: lastRec.ts ?? null,
      }
    }

    return {
      ok: true,
      hasSession: true,
      sessionId: snap.sessionId,
      machineId: snap.machineId,
      source: snap.source,
      title: snap.title,
      model: snap.model,
      status: snap.status,
      outputTokens: snap.outputTokens,
      contextTokens: snap.contextTokens,
      contextWindow: snap.contextWindow,
      contextPercent: snap.contextPercent,
      contextBreakdown: snap.contextBreakdown,
      turn,
    }
  }

  function getKnownCwds(): string[] {
    const cwds = new Set<string>()
    for (const snap of snapshots.values()) {
      if (snap?.cwd && path.isAbsolute(snap.cwd)) {
        cwds.add(snap.cwd)
      }
    }
    return Array.from(cwds)
  }

  function hasKnownSession(sessionId: string, machineId = '', isAssistant = false): boolean {
    if (!sessionId) return false
    const snap = snapshots.get(sessionId)
    if (!snap) return false
    if (Boolean(snap.assistant) !== Boolean(isAssistant)) return false
    if (!isAssistant && machineId && snap.machineId !== machineId) return false
    return true
  }

  void loadPersistedHistory()

  return {
    noteSend,
    ingestRawSessions,
    getRouteTelemetry,
    getKnownCwds,
    hasKnownSession,
    pollNow,
    flushPersisted: () => persistChain,
    getStats: () => ({
      snapshotsSize: snapshots.size,
      activeTurnsSize: activeTurns.size,
      lastTurnsSize: lastTurnBySession.size,
      hasPollTimer: pollTimer !== null,
    }),
    close: () => {
      closed = true
      clearPoll()
    },
  }
}
