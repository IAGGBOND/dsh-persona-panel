import { open, readFile, stat, type FileHandle } from 'node:fs/promises'
import type {
  AnalyticsDailyRow,
  AnalyticsModelRow,
  AnalyticsRecentTurn,
  AnalyticsSnapshot,
  AnalyticsSourceBucket,
  EngineMeta,
} from '../shared/types'
import {
  DEFAULT_PARSE_CACHE_IDLE_TTL_MS,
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

type StatLike = { mtimeMs: number; size: number; ino?: number }
type StatFn = (p: string) => Promise<StatLike>
type ReadFileFn = (p: string, enc: BufferEncoding) => Promise<string>
type ReadRangeFn = (p: string, start: number, length: number) => Promise<Buffer>

export interface BuildCrossEngineAnalyticsOptions extends LogOptions {
  telemetryFile?: string
  ledgerFile?: string
  statImpl?: StatFn
  readFileImpl?: ReadFileFn
  readRangeImpl?: ReadRangeFn
  cacheTtlMs?: number
  now?: number
  registry?: EngineRegistry | null
}

const FINGERPRINT_BYTES = 64

interface TelemetryParseCacheEntry {
  mtimeMs: number
  size: number
  ino?: number
  byteOffset: number
  headFingerprint: Buffer
  tailFingerprint: Buffer
  committedRecords: Record<string, unknown>[]
  tailRecord: Record<string, unknown> | null
  lastAccessedAt: number
}

interface LedgerParseCacheEntry {
  mtimeMs: number
  size: number
  lastAccessedAt: number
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
const telemetryReadLocks = new Map<string, Promise<unknown>>()
let parseCacheEvictTimer: ReturnType<typeof setTimeout> | null = null

async function withTelemetryFileLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = telemetryReadLocks.get(key) ?? Promise.resolve()
  let releaseCurrent: () => void = () => {}
  const current = new Promise<void>((resolve) => {
    releaseCurrent = resolve
  })
  const tail = prev.catch(() => {}).then(() => current)
  telemetryReadLocks.set(key, tail)
  await prev.catch(() => {})
  try {
    return await fn()
  } finally {
    releaseCurrent()
    if (telemetryReadLocks.get(key) === tail) {
      telemetryReadLocks.delete(key)
    }
  }
}

function clearEvictTimer(): void {
  if (parseCacheEvictTimer !== null) {
    clearTimeout(parseCacheEvictTimer)
    parseCacheEvictTimer = null
  }
}

export function clearAnalyticsCache(): void {
  clearEvictTimer()
  telemetryParseCache.clear()
  ledgerParseCache.clear()
}

export function getAnalyticsCacheStats(): { telemetryEntries: number; ledgerEntries: number } {
  return {
    telemetryEntries: telemetryParseCache.size,
    ledgerEntries: ledgerParseCache.size,
  }
}

function pruneExpiredMap<V extends { lastAccessedAt: number }>(
  cache: Map<string, V>,
  now: number,
  ttlMs: number,
): void {
  if (ttlMs <= 0) {
    cache.clear()
    return
  }
  for (const [key, entry] of cache.entries()) {
    if (now - entry.lastAccessedAt > ttlMs) {
      cache.delete(key)
    }
  }
}

function scheduleIdleCacheEviction(ttlMs: number): void {
  if (ttlMs <= 0 || (telemetryParseCache.size === 0 && ledgerParseCache.size === 0)) {
    clearEvictTimer()
    return
  }
  if (parseCacheEvictTimer !== null) return
  const timer = setTimeout(() => {
    parseCacheEvictTimer = null
    const now = Date.now()
    pruneExpiredMap(telemetryParseCache, now, ttlMs)
    pruneExpiredMap(ledgerParseCache, now, ttlMs)
    if (telemetryParseCache.size > 0 || ledgerParseCache.size > 0) {
      scheduleIdleCacheEviction(ttlMs)
    }
  }, ttlMs)
  if (typeof (timer as { unref?: () => void }).unref === 'function') {
    ;(timer as { unref: () => void }).unref()
  }
  parseCacheEvictTimer = timer
}

function setBoundedCache<V>(cache: Map<string, V>, key: string, value: V): void {
  if (cache.has(key)) {
    cache.delete(key)
  } else if (cache.size >= MAX_PARSE_CACHE_ENTRIES) {
    const firstKey = cache.keys().next().value
    if (firstKey !== undefined) cache.delete(firstKey)
  }
  cache.set(key, value)
}

async function readHandleRange(fh: FileHandle, start: number, length: number): Promise<Buffer> {
  if (length <= 0) return Buffer.alloc(0)
  const buf = Buffer.allocUnsafe(length)
  let totalRead = 0
  while (totalRead < length) {
    const { bytesRead } = await fh.read(buf, totalRead, length - totalRead, start + totalRead)
    if (bytesRead <= 0) break
    totalRead += bytesRead
  }
  return totalRead === length ? buf : buf.subarray(0, totalRead)
}

function computeFingerprints(buf: Buffer, byteOffset: number): {
  headFingerprint: Buffer
  tailFingerprint: Buffer
} {
  const headLen = Math.min(FINGERPRINT_BYTES, buf.length)
  const headFingerprint = headLen > 0 ? Buffer.from(buf.subarray(0, headLen)) : Buffer.alloc(0)
  const tailLen = Math.min(FINGERPRINT_BYTES, Math.max(0, byteOffset))
  const tailFingerprint = tailLen > 0
    ? Buffer.from(buf.subarray(byteOffset - tailLen, byteOffset))
    : Buffer.alloc(0)
  return { headFingerprint, tailFingerprint }
}

function advanceTailFingerprint(prevTail: Buffer, chunk: Buffer, consumedBytes: number): Buffer {
  if (consumedBytes <= 0) return prevTail
  if (consumedBytes >= FINGERPRINT_BYTES) {
    return Buffer.from(chunk.subarray(consumedBytes - FINGERPRINT_BYTES, consumedBytes))
  }
  const combined = Buffer.concat([prevTail, chunk.subarray(0, consumedBytes)])
  return combined.length <= FINGERPRINT_BYTES
    ? combined
    : Buffer.from(combined.subarray(combined.length - FINGERPRINT_BYTES))
}

function updateHeadFingerprint(prevHead: Buffer, prevOffset: number, chunk: Buffer): Buffer {
  if (prevHead.length >= FINGERPRINT_BYTES || prevOffset >= FINGERPRINT_BYTES || chunk.length === 0) {
    return prevHead
  }
  const need = FINGERPRINT_BYTES - prevOffset
  const slice = chunk.subarray(0, Math.min(need, chunk.length))
  return Buffer.concat([prevHead.subarray(0, prevOffset), slice])
}

async function verifyHandleFingerprints(
  fh: FileHandle,
  entry: TelemetryParseCacheEntry,
  fileSize: number,
): Promise<boolean> {
  if (entry.headFingerprint.length > 0) {
    if (fileSize < entry.headFingerprint.length) return false
    const actualHead = await readHandleRange(fh, 0, entry.headFingerprint.length)
    if (!actualHead.equals(entry.headFingerprint)) return false
  }
  if (entry.tailFingerprint.length > 0) {
    if (entry.byteOffset < entry.tailFingerprint.length || fileSize < entry.byteOffset) return false
    const actualTail = await readHandleRange(
      fh,
      entry.byteOffset - entry.tailFingerprint.length,
      entry.tailFingerprint.length,
    )
    if (!actualTail.equals(entry.tailFingerprint)) return false
  }
  return true
}

function parseJsonlChunkBuffer(buf: Buffer): {
  completeRecords: Record<string, unknown>[]
  consumedBytes: number
  tailRecord: Record<string, unknown> | null
} {
  if (buf.length === 0) {
    return { completeRecords: [], consumedBytes: 0, tailRecord: null }
  }
  const lastNl = buf.lastIndexOf(0x0a)
  const completeRecords: Record<string, unknown>[] = []
  let consumedBytes = 0
  if (lastNl >= 0) {
    consumedBytes = lastNl + 1
    const completeText = buf.subarray(0, lastNl).toString('utf8')
    for (const line of completeText.split('\n')) {
      if (!line.trim()) continue
      try {
        const rec = JSON.parse(line)
        if (rec && typeof rec === 'object') completeRecords.push(rec as Record<string, unknown>)
      } catch {}
    }
  }
  let tailRecord: Record<string, unknown> | null = null
  if (consumedBytes < buf.length) {
    const trailingText = buf.subarray(consumedBytes).toString('utf8').trim()
    if (trailingText) {
      try {
        const rec = JSON.parse(trailingText)
        if (rec && typeof rec === 'object') tailRecord = rec as Record<string, unknown>
      } catch {}
    }
  }
  return { completeRecords, consumedBytes, tailRecord }
}

function isSameInode(prevIno: number | undefined, nextIno: number | undefined): boolean {
  if (prevIno === undefined || nextIno === undefined) return true
  return prevIno === nextIno
}

function assembleTelemetryRecords(entry: TelemetryParseCacheEntry): Record<string, unknown>[] {
  return entry.tailRecord ? [...entry.committedRecords, entry.tailRecord] : [...entry.committedRecords]
}

async function readCachedTelemetryRecords(
  telemetryFile: string,
  statImpl: StatFn,
  readFileImpl: ReadFileFn,
  now: number,
  cacheTtlMs: number,
  options: BuildCrossEngineAnalyticsOptions = {},
): Promise<Record<string, unknown>[]> {
  return withTelemetryFileLock(telemetryFile, async () => {
    pruneExpiredMap(telemetryParseCache, now, cacheTtlMs)
    try {
      const useDirectHandle = !options.statImpl && !options.readFileImpl && !options.readRangeImpl
      if (useDirectHandle) {
        const fh = await open(telemetryFile, 'r')
        try {
          const info = await fh.stat()
          const cached = telemetryParseCache.get(telemetryFile)
          if (cached && isSameInode(cached.ino, info.ino)) {
            if (info.size === cached.size && cached.mtimeMs === info.mtimeMs) {
              if (await verifyHandleFingerprints(fh, cached, info.size)) {
                cached.lastAccessedAt = now
                setBoundedCache(telemetryParseCache, telemetryFile, cached)
                scheduleIdleCacheEviction(cacheTtlMs)
                return assembleTelemetryRecords(cached)
              }
            } else if (info.size > cached.size && info.size > cached.byteOffset) {
              if (await verifyHandleFingerprints(fh, cached, info.size)) {
                const deltaLen = info.size - cached.byteOffset
                const chunk = await readHandleRange(fh, cached.byteOffset, deltaLen)
                const parsed = parseJsonlChunkBuffer(chunk)
                const prevOffset = cached.byteOffset
                const nextCommitted = parsed.completeRecords.length > 0
                  ? [...cached.committedRecords, ...parsed.completeRecords]
                  : cached.committedRecords
                const nextEntry: TelemetryParseCacheEntry = {
                  mtimeMs: info.mtimeMs,
                  size: info.size,
                  ...(info.ino !== undefined ? { ino: info.ino } : {}),
                  byteOffset: prevOffset + parsed.consumedBytes,
                  headFingerprint: updateHeadFingerprint(cached.headFingerprint, prevOffset, chunk),
                  tailFingerprint: advanceTailFingerprint(cached.tailFingerprint, chunk, parsed.consumedBytes),
                  committedRecords: nextCommitted,
                  tailRecord: parsed.tailRecord,
                  lastAccessedAt: now,
                }
                setBoundedCache(telemetryParseCache, telemetryFile, nextEntry)
                scheduleIdleCacheEviction(cacheTtlMs)
                return assembleTelemetryRecords(nextEntry)
              }
            }
          }

          const fullBuf = await readHandleRange(fh, 0, info.size)
          const parsed = parseJsonlChunkBuffer(fullBuf)
          const { headFingerprint, tailFingerprint } = computeFingerprints(fullBuf, parsed.consumedBytes)
          const entry: TelemetryParseCacheEntry = {
            mtimeMs: info.mtimeMs,
            size: info.size,
            ...(info.ino !== undefined ? { ino: info.ino } : {}),
            byteOffset: parsed.consumedBytes,
            headFingerprint,
            tailFingerprint,
            committedRecords: parsed.completeRecords,
            tailRecord: parsed.tailRecord,
            lastAccessedAt: now,
          }
          setBoundedCache(telemetryParseCache, telemetryFile, entry)
          scheduleIdleCacheEviction(cacheTtlMs)
          return assembleTelemetryRecords(entry)
        } finally {
          await fh.close()
        }
      }

      const info = await statImpl(telemetryFile)
      const cached = telemetryParseCache.get(telemetryFile)
      if (
        cached &&
        cached.mtimeMs === info.mtimeMs &&
        cached.size === info.size &&
        isSameInode(cached.ino, info.ino)
      ) {
        cached.lastAccessedAt = now
        setBoundedCache(telemetryParseCache, telemetryFile, cached)
        scheduleIdleCacheEviction(cacheTtlMs)
        return assembleTelemetryRecords(cached)
      }

      const canIncrementalRead = Boolean(
        cached &&
          isSameInode(cached.ino, info.ino) &&
          info.size > cached.size &&
          info.size > cached.byteOffset &&
          (!options.readFileImpl || Boolean(options.readRangeImpl)),
      )

      if (canIncrementalRead && cached) {
        const readRange = options.readRangeImpl || (async (filePath: string, start: number, length: number) => {
          const fh = await open(filePath, 'r')
          try {
            return await readHandleRange(fh, start, length)
          } finally {
            await fh.close()
          }
        })
        const deltaLen = info.size - cached.byteOffset
        const chunk = await readRange(telemetryFile, cached.byteOffset, deltaLen)
        const parsed = parseJsonlChunkBuffer(chunk)
        const prevOffset = cached.byteOffset
        const nextCommitted = parsed.completeRecords.length > 0
          ? [...cached.committedRecords, ...parsed.completeRecords]
          : cached.committedRecords
        const nextEntry: TelemetryParseCacheEntry = {
          mtimeMs: info.mtimeMs,
          size: info.size,
          ...(info.ino !== undefined ? { ino: info.ino } : {}),
          byteOffset: prevOffset + parsed.consumedBytes,
          headFingerprint: updateHeadFingerprint(cached.headFingerprint, prevOffset, chunk),
          tailFingerprint: advanceTailFingerprint(cached.tailFingerprint, chunk, parsed.consumedBytes),
          committedRecords: nextCommitted,
          tailRecord: parsed.tailRecord,
          lastAccessedAt: now,
        }
        setBoundedCache(telemetryParseCache, telemetryFile, nextEntry)
        scheduleIdleCacheEviction(cacheTtlMs)
        return assembleTelemetryRecords(nextEntry)
      }

      let fullBuf: Buffer
      if (options.readRangeImpl) {
        fullBuf = await options.readRangeImpl(telemetryFile, 0, info.size)
      } else {
        const raw = await readFileImpl(telemetryFile, 'utf8')
        fullBuf = Buffer.from(raw, 'utf8')
      }
      const parsed = parseJsonlChunkBuffer(fullBuf)
      const { headFingerprint, tailFingerprint } = computeFingerprints(fullBuf, parsed.consumedBytes)
      const entry: TelemetryParseCacheEntry = {
        mtimeMs: info.mtimeMs,
        size: info.size,
        ...(info.ino !== undefined ? { ino: info.ino } : {}),
        byteOffset: parsed.consumedBytes,
        headFingerprint,
        tailFingerprint,
        committedRecords: parsed.completeRecords,
        tailRecord: parsed.tailRecord,
        lastAccessedAt: now,
      }
      setBoundedCache(telemetryParseCache, telemetryFile, entry)
      scheduleIdleCacheEviction(cacheTtlMs)
      return assembleTelemetryRecords(entry)
    } catch (err) {
      telemetryParseCache.delete(telemetryFile)
      const code = extractErrorCode(err)
      if (code !== 'ENOENT') {
        logWarn('analytics.telemetry', 'Failed to read telemetry records for analytics', { code }, options)
      }
      return []
    }
  })
}

async function readCachedLedger(
  ledgerFile: string,
  statImpl: StatFn,
  readFileImpl: ReadFileFn,
  now: number,
  cacheTtlMs: number,
  options: LogOptions = {},
): Promise<Record<string, unknown> | null> {
  pruneExpiredMap(ledgerParseCache, now, cacheTtlMs)
  try {
    const info = await statImpl(ledgerFile)
    const cached = ledgerParseCache.get(ledgerFile)
    if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
      cached.lastAccessedAt = now
      setBoundedCache(ledgerParseCache, ledgerFile, cached)
      scheduleIdleCacheEviction(cacheTtlMs)
      return cached.ledger
    }
    const rawLedger = await readFileImpl(ledgerFile, 'utf8')
    const ledger = JSON.parse(rawLedger) as Record<string, unknown>
    setBoundedCache(ledgerParseCache, ledgerFile, {
      mtimeMs: info.mtimeMs,
      size: info.size,
      lastAccessedAt: now,
      ledger,
    })
    scheduleIdleCacheEviction(cacheTtlMs)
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
  const cacheTtlMs = typeof options.cacheTtlMs === 'number' && options.cacheTtlMs >= 0
    ? options.cacheTtlMs
    : DEFAULT_PARSE_CACHE_IDLE_TTL_MS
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

  const telemetryRecords = await readCachedTelemetryRecords(telemetryFile, statImpl, readFileImpl, now, cacheTtlMs, options)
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

  const ledger = await readCachedLedger(ledgerFile, statImpl, readFileImpl, now, cacheTtlMs, options)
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
