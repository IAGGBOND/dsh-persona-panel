import { readFile, stat } from 'node:fs/promises'
import type {
  AnalyticsDailyRow,
  AnalyticsModelRow,
  AnalyticsRecentTurn,
  AnalyticsSnapshot,
  AnalyticsSourceBucket,
  EngineMeta,
} from '../shared/types'
import {
  DSH_LEDGER_FILE,
  MAX_PARSE_CACHE_ENTRIES,
  TELEMETRY_FILE,
  toPositiveInt,
} from './constants'
import { extractErrorCode, logWarn, type LogOptions } from './logger'
import { MAX_PLAUSIBLE_TPS, computeEffectiveTurnMetrics } from './telemetry'
import {
  LEGACY_SOURCE_IDS,
  getEngineMeta,
  listEngineAdapters,
  normalizeDynamicEngineId,
  type EngineRegistry,
} from './engines'

type StatFn = (p: string) => Promise<{ mtimeMs: number; size: number }>
type ReadFileFn = (p: string, enc: BufferEncoding) => Promise<string>

export interface BuildCrossEngineAnalyticsOptions extends LogOptions {
  telemetryFile?: string
  ledgerFile?: string
  statImpl?: StatFn
  readFileImpl?: ReadFileFn
  now?: number
  registry?: EngineRegistry | null
}

interface TelemetryParseCacheEntry {
  mtimeMs: number
  size: number
  records: Record<string, unknown>[]
}

interface LedgerParseCacheEntry {
  mtimeMs: number
  size: number
  ledger: Record<string, unknown>
}

interface ModelAccumulator {
  source: string
  model: string
  turns: number
  ttfts: number[]
  tokPerSecs: number[]
  totalOutputTokens: number
  totalMsSum: number
  ctxPcts: number[]
}

function localDateKey(ms: number): string {
  const d = new Date(ms)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function startOfLocalDay(ms: number): number {
  const d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

function percentile(sortedNums: number[], p: number): number | null {
  if (!sortedNums || sortedNums.length === 0) return null
  const idx = Math.min(sortedNums.length - 1, Math.max(0, Math.ceil((p / 100) * sortedNums.length) - 1))
  return Math.round(sortedNums[idx])
}

const telemetryParseCache = new Map<string, TelemetryParseCacheEntry>()
const ledgerParseCache = new Map<string, LedgerParseCacheEntry>()

export function clearAnalyticsCache(): void {
  telemetryParseCache.clear()
  ledgerParseCache.clear()
}

function setBoundedCache<V>(cache: Map<string, V>, key: string, value: V): void {
  if (cache.size >= MAX_PARSE_CACHE_ENTRIES && !cache.has(key)) {
    const firstKey = cache.keys().next().value
    if (firstKey !== undefined) cache.delete(firstKey)
  }
  cache.set(key, value)
}

async function readCachedTelemetryRecords(
  telemetryFile: string,
  statImpl: StatFn,
  readFileImpl: ReadFileFn,
  options: LogOptions = {},
): Promise<Record<string, unknown>[]> {
  try {
    const info = await statImpl(telemetryFile)
    const cached = telemetryParseCache.get(telemetryFile)
    if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
      return cached.records
    }
    const raw = await readFileImpl(telemetryFile, 'utf8')
    const lines = raw.trim().split('\n')
    const records: Record<string, unknown>[] = []
    for (const line of lines) {
      if (!line.trim()) continue
      try {
        const rec = JSON.parse(line)
        if (rec && typeof rec === 'object') records.push(rec as Record<string, unknown>)
      } catch {}
    }
    setBoundedCache(telemetryParseCache, telemetryFile, {
      mtimeMs: info.mtimeMs,
      size: info.size,
      records,
    })
    return records
  } catch (err) {
    telemetryParseCache.delete(telemetryFile)
    const code = extractErrorCode(err)
    if (code !== 'ENOENT') {
      logWarn('analytics.telemetry', 'Failed to read telemetry records for analytics', { code }, options)
    }
    return []
  }
}

async function readCachedLedger(
  ledgerFile: string,
  statImpl: StatFn,
  readFileImpl: ReadFileFn,
  options: LogOptions = {},
): Promise<Record<string, unknown> | null> {
  try {
    const info = await statImpl(ledgerFile)
    const cached = ledgerParseCache.get(ledgerFile)
    if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
      return cached.ledger
    }
    const rawLedger = await readFileImpl(ledgerFile, 'utf8')
    const ledger = JSON.parse(rawLedger) as Record<string, unknown>
    setBoundedCache(ledgerParseCache, ledgerFile, {
      mtimeMs: info.mtimeMs,
      size: info.size,
      ledger,
    })
    return ledger
  } catch (err) {
    ledgerParseCache.delete(ledgerFile)
    const code = extractErrorCode(err)
    if (code !== 'ENOENT') {
      logWarn('analytics.ledger', 'Failed to read DSH ledger for analytics', { code }, options)
    }
    return null
  }
}

export async function buildCrossEngineAnalytics(
  range = '7d',
  options: BuildCrossEngineAnalyticsOptions = {},
): Promise<AnalyticsSnapshot> {
  const telemetryFile = options.telemetryFile || TELEMETRY_FILE
  const ledgerFile = options.ledgerFile || DSH_LEDGER_FILE
  const statImpl = options.statImpl || stat
  const readFileImpl = options.readFileImpl || readFile
  const now = typeof options.now === 'number' ? options.now : Date.now()
  const normalizedRange: 'today' | '7d' | '30d' | 'all' =
    range === 'today' || range === '7d' || range === '30d' || range === 'all' ? range : '7d'

  let cutoffMs = 0
  let cutoffDate = ''
  if (normalizedRange === 'today') {
    cutoffMs = startOfLocalDay(now)
    cutoffDate = localDateKey(cutoffMs)
  } else if (normalizedRange === '7d') {
    cutoffMs = startOfLocalDay(now - 6 * 86_400_000)
    cutoffDate = localDateKey(cutoffMs)
  } else if (normalizedRange === '30d') {
    cutoffMs = startOfLocalDay(now - 29 * 86_400_000)
    cutoffDate = localDateKey(cutoffMs)
  }

  const engineRegistry = options.registry || null
  const resolveEngineMeta = (id: string): EngineMeta => (engineRegistry ? engineRegistry.getEngineMeta(id) : getEngineMeta(id))

  const bySource: Record<string, AnalyticsSourceBucket> = {}
  const ensureSource = (id: string): AnalyticsSourceBucket => {
    if (!bySource[id]) {
      bySource[id] = { turns: 0, outputTokens: 0, inputTokens: 0, cacheReadTokens: 0 }
    }
    return bySource[id]
  }
  for (const legacyId of LEGACY_SOURCE_IDS) {
    ensureSource(legacyId)
  }

  const dailyMap = new Map<string, AnalyticsDailyRow>()
  const ensureDay = (date: string): AnalyticsDailyRow => {
    let row = dailyMap.get(date)
    if (!row) {
      row = {
        date,
        dshTokens: 0,
        agyTokens: 0,
        codexTokens: 0,
        personaTokens: 0,
        tokensBySource: {},
        totalTokens: 0,
        totalTurns: 0,
      }
      dailyMap.set(date, row)
    }
    return row
  }

  const modelMap = new Map<string, ModelAccumulator>()
  const ensureModel = (source: string, model: string): ModelAccumulator => {
    const key = `${source}::${model}`
    let entry = modelMap.get(key)
    if (!entry) {
      entry = {
        source,
        model,
        turns: 0,
        ttfts: [],
        tokPerSecs: [],
        totalOutputTokens: 0,
        totalMsSum: 0,
        ctxPcts: [],
      }
      modelMap.set(key, entry)
    }
    return entry
  }

  const allTtfts: number[] = []
  const allTokPerSecs: number[] = []
  const recentTurns: AnalyticsRecentTurn[] = []

  const telemetryRecords = await readCachedTelemetryRecords(telemetryFile, statImpl, readFileImpl, options)
  for (const rec of telemetryRecords) {
    const ts = Number(rec?.ts) || 0
    if (cutoffMs > 0 && ts < cutoffMs) continue
    const rawSrc = typeof rec?.source === 'string' ? rec.source.trim().toLowerCase() : ''
    if (rawSrc === 'claude' || rawSrc.startsWith('claude-') || rawSrc.startsWith('claude_')) continue
    const src = (rawSrc && rawSrc !== 'other' ? normalizeDynamicEngineId(rawSrc) : null) || 'persona'
    const srcBucket = ensureSource(src)
    const model = typeof rec?.model === 'string' && rec.model.trim() ? rec.model.trim() : resolveEngineMeta(src).label
    const deltaTokens = toPositiveInt(rec?.deltaTokens)
    const totalMs = toPositiveInt(rec?.totalMs)
    const decodeMs = toPositiveInt(rec?.decodeMs)
    const rawTtftMs = typeof rec?.ttftMs === 'number' && Number.isFinite(rec.ttftMs) && rec.ttftMs >= 0 ? rec.ttftMs : null
    const rawTokPerSec = typeof rec?.tokPerSec === 'number' && Number.isFinite(rec.tokPerSec) && rec.tokPerSec > 0 ? rec.tokPerSec : null
    const effective = deltaTokens > 0 && (decodeMs > 0 || totalMs > 0)
      ? computeEffectiveTurnMetrics({
          deltaTokens,
          decodeMs: decodeMs > 0 ? decodeMs : totalMs,
          totalMs,
          ttftMs: rawTtftMs,
        })
      : {
          tokPerSec: rawTokPerSec !== null && rawTokPerSec <= MAX_PLAUSIBLE_TPS ? rawTokPerSec : null,
          ttftMs: rawTtftMs,
          batchArtifact: false,
        }
    const ttftMs = effective.ttftMs
    const tokPerSec = effective.tokPerSec
    const ctxPct = typeof rec?.contextPercent === 'number' && Number.isFinite(rec.contextPercent) ? rec.contextPercent : null

    srcBucket.turns += 1
    srcBucket.outputTokens += deltaTokens

    const m = ensureModel(src, model)
    m.turns += 1
    m.totalOutputTokens += deltaTokens
    m.totalMsSum += totalMs
    if (ttftMs !== null) {
      m.ttfts.push(ttftMs)
      allTtfts.push(ttftMs)
    }
    if (tokPerSec !== null) {
      m.tokPerSecs.push(tokPerSec)
      allTokPerSecs.push(tokPerSec)
    }
    if (ctxPct !== null) m.ctxPcts.push(ctxPct)

    if (ts > 0) {
      const day = ensureDay(localDateKey(ts))
      day.totalTurns += 1
      day.totalTokens += deltaTokens
      day.tokensBySource[src] = (day.tokensBySource[src] || 0) + deltaTokens
      if (src === 'dsh') day.dshTokens += deltaTokens
      else if (src === 'agy') day.agyTokens += deltaTokens
      else if (src === 'codex') day.codexTokens += deltaTokens
      else if (src === 'persona') day.personaTokens += deltaTokens
    }

    const machineId = typeof rec?.machineId === 'string' && rec.machineId.trim() ? rec.machineId.trim() : ''
    recentTurns.push({
      ts,
      source: src,
      ...(machineId ? { machineId } : {}),
      title: typeof rec?.title === 'string' ? rec.title : '',
      model,
      ttftMs,
      tokPerSec,
      totalMs,
      deltaTokens,
      contextPercent: ctxPct,
    })
  }

  const ledger = await readCachedLedger(ledgerFile, statImpl, readFileImpl, options)
  if (ledger && typeof ledger === 'object') {
    const sessionsObj = ledger?.sessions && typeof ledger.sessions === 'object'
      ? (ledger.sessions as Record<string, Record<string, unknown>>)
      : {}
    let dshTurns = 0
    let dshOutput = 0
    let dshInput = 0
    let dshCacheRead = 0
    let dshActiveMs = 0
    for (const sess of Object.values(sessionsObj)) {
      if (!sess || typeof sess !== 'object') continue
      const days = sess.days && typeof sess.days === 'object'
        ? (sess.days as Record<string, Record<string, unknown>>)
        : {}
      for (const [dateStr, dayData] of Object.entries(days)) {
        if (cutoffDate && dateStr < cutoffDate) continue
        const tokensObj = dayData?.tokens && typeof dayData.tokens === 'object'
          ? (dayData.tokens as Record<string, unknown>)
          : null
        const turns = toPositiveInt(dayData?.turns)
        const outTok = toPositiveInt(tokensObj?.output)
        const inTok = toPositiveInt(tokensObj?.input)
        const cacheTok = toPositiveInt(tokensObj?.cacheRead)
        const activeMs = toPositiveInt(dayData?.activeMs)
        if (turns === 0 && outTok === 0) continue
        dshTurns += turns
        dshOutput += outTok
        dshInput += inTok
        dshCacheRead += cacheTok
        dshActiveMs += activeMs

        const day = ensureDay(dateStr)
        day.totalTurns += turns
        day.dshTokens += outTok
        day.tokensBySource.dsh = (day.tokensBySource.dsh || 0) + outTok
        day.totalTokens += outTok
      }
    }
    if (dshTurns > 0 || dshOutput > 0) {
      bySource.dsh.turns += dshTurns
      bySource.dsh.outputTokens += dshOutput
      bySource.dsh.inputTokens += dshInput
      bySource.dsh.cacheReadTokens += dshCacheRead
      const dshModel = ensureModel('dsh', 'DeepSeek (DSH)')
      dshModel.turns += dshTurns
      dshModel.totalOutputTokens += dshOutput
      dshModel.totalMsSum += dshActiveMs
    }
  }

  const models: AnalyticsModelRow[] = Array.from(modelMap.values())
    .map((m) => {
      const sortedTtfts = [...m.ttfts].sort((a, b) => a - b)
      const avgTtftMs = sortedTtfts.length > 0
        ? Math.round(sortedTtfts.reduce((acc, v) => acc + v, 0) / sortedTtfts.length)
        : null
      const p95TtftMs = percentile(sortedTtfts, 95)
      let avgTokPerSec = m.tokPerSecs.length > 0
        ? Number((m.tokPerSecs.reduce((acc, v) => acc + v, 0) / m.tokPerSecs.length).toFixed(1))
        : null
      if (avgTokPerSec === null && m.source !== 'dsh' && m.totalOutputTokens > 0 && m.totalMsSum > 0) {
        const weighted = m.totalOutputTokens / (m.totalMsSum / 1000)
        if (Number.isFinite(weighted) && weighted > 0 && weighted <= MAX_PLAUSIBLE_TPS) {
          avgTokPerSec = Number(weighted.toFixed(1))
        }
      }
      const avgContextPercent = m.ctxPcts.length > 0
        ? Number((m.ctxPcts.reduce((acc, v) => acc + v, 0) / m.ctxPcts.length).toFixed(1))
        : null
      return {
        source: m.source,
        model: m.model,
        turns: m.turns,
        avgTtftMs,
        p95TtftMs,
        avgTokPerSec,
        totalOutputTokens: m.totalOutputTokens,
        avgContextPercent,
      }
    })
    .sort((a, b) => b.turns - a.turns || b.totalOutputTokens - a.totalOutputTokens)

  const sortedAllTtft = [...allTtfts].sort((a, b) => a - b)
  let totalTurns = 0
  let totalOutputTokens = 0
  for (const bucket of Object.values(bySource)) {
    totalTurns += bucket.turns
    totalOutputTokens += bucket.outputTokens
  }

  const enginesMeta: Record<string, EngineMeta> = {}
  const activeList = engineRegistry ? engineRegistry.listEngineAdapters().activeEngines : listEngineAdapters().activeEngines
  for (const eng of activeList) {
    enginesMeta[eng.id] = {
      id: eng.id,
      label: eng.label,
      color: eng.color,
      builtin: Boolean(eng.builtin),
      custom: Boolean(eng.custom),
      discovered: false,
    }
  }
  for (const srcId of Object.keys(bySource)) {
    if (!enginesMeta[srcId]) {
      enginesMeta[srcId] = resolveEngineMeta(srcId)
    }
  }

  const daily = Array.from(dailyMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))

  recentTurns.sort((a, b) => b.ts - a.ts)

  return {
    ok: true,
    range: normalizedRange,
    generatedAt: now,
    enginesMeta,
    summary: {
      totalTurns,
      totalOutputTokens,
      avgTtftMs: sortedAllTtft.length > 0 ? Math.round(sortedAllTtft.reduce((a, b) => a + b, 0) / sortedAllTtft.length) : null,
      p95TtftMs: percentile(sortedAllTtft, 95),
      avgTokPerSec: allTokPerSecs.length > 0 ? Number((allTokPerSecs.reduce((a, b) => a + b, 0) / allTokPerSecs.length).toFixed(1)) : null,
      bySource,
    },
    models,
    daily,
    recentTurns: recentTurns.slice(0, 20),
  }
}
