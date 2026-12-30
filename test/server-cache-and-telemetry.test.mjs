import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { appendFile, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'

import plugin, {
  ATTENTION_PATH,
  LAUNCH_PATH,
  SETTINGS_PATH,
  TODOS_PATH,
  buildCrossEngineAnalytics,
  clearAnalyticsCache,
  clearAttentionCache,
  clearFilePreviewCache,
  clearRawSessionsCache,
  clearTodosCache,
  createTelemetryTracker,
  fetchRawPersonaSessions,
  getAnalyticsCacheStats,
  getAttentionCacheSize,
  getAttentionSnapshot,
  getTodoProjectionSnapshot,
  readDshLedgerCwds,
  truncateTelemetryText,
} from '../index.mjs'

test('analytics incremental reader appends delta bytes, falls back on truncation/inode change, and evicts idle caches by TTL', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-analytics-inc-'))
  try {
    clearAnalyticsCache()
    const telemetryFile = path.join(tmpDir, 'telemetry.jsonl')
    const ledgerFile = path.join(tmpDir, 'ledger.json')
    const now = Date.parse('2026-12-30T12:00:00Z')

    const line1 = JSON.stringify({ ts: now - 60_000, source: 'agy', model: 'gemini', deltaTokens: 120, totalMs: 1200, decodeMs: 1000, ttftMs: 200 })
    const line2 = JSON.stringify({ ts: now - 30_000, source: 'codex', model: 'gpt-5', deltaTokens: 240, totalMs: 2000, decodeMs: 1800, ttftMs: 200 })
    await writeFile(telemetryFile, `${line1}\n${line2}\n`, 'utf8')
    await writeFile(
      ledgerFile,
      JSON.stringify({ sessions: { s1: { days: { '2026-12-30': { turns: 1, tokens: { output: 50, input: 10, cacheRead: 0 } } } } } }),
      'utf8',
    )

    const rangeCalls = []
    const readRangeImpl = async (filePath, start, length) => {
      rangeCalls.push({ start, length })
      const full = await readFile(filePath)
      return full.subarray(start, start + length)
    }

    const first = await buildCrossEngineAnalytics('7d', {
      telemetryFile,
      ledgerFile,
      readRangeImpl,
      now,
      cacheTtlMs: 300_000,
    })
    assert.equal(first.summary.totalTurns, 3)
    assert.equal(rangeCalls.length, 1)
    assert.equal(rangeCalls[0].start, 0)
    assert.equal(getAnalyticsCacheStats().telemetryEntries, 1)
    assert.equal(getAnalyticsCacheStats().ledgerEntries, 1)

    // Append a 3rd record -> incremental read MUST start at previous byte offset, not 0
    const prevSize = (await stat(telemetryFile)).size
    const line3 = JSON.stringify({ ts: now - 10_000, source: 'agy', model: 'gemini', deltaTokens: 300, totalMs: 1500, decodeMs: 1200, ttftMs: 300 })
    await appendFile(telemetryFile, `${line3}\n`, 'utf8')

    const second = await buildCrossEngineAnalytics('7d', {
      telemetryFile,
      ledgerFile,
      readRangeImpl,
      now: now + 5_000,
      cacheTtlMs: 300_000,
    })
    assert.equal(second.summary.totalTurns, 4)
    assert.equal(second.summary.bySource.agy.outputTokens, 420)
    assert.equal(rangeCalls.length, 2)
    assert.equal(rangeCalls[1].start, prevSize)
    assert.equal(rangeCalls[1].length, Buffer.byteLength(`${line3}\n`, 'utf8'))

    // File truncation -> automatically falls back to full read from byte offset 0
    await writeFile(telemetryFile, `${line3}\n`, 'utf8')
    const afterTruncate = await buildCrossEngineAnalytics('7d', {
      telemetryFile,
      ledgerFile,
      readRangeImpl,
      now: now + 10_000,
      cacheTtlMs: 300_000,
    })
    assert.equal(afterTruncate.summary.bySource.agy.outputTokens, 300)
    assert.equal(afterTruncate.summary.bySource.codex.outputTokens, 0)
    assert.equal(rangeCalls.length, 3)
    assert.equal(rangeCalls[2].start, 0)

    // Inode change with same or larger size -> falls back to full read from offset 0
    const fakeStat = { mtimeMs: now + 20_000, size: 1000, ino: 999999 }
    await buildCrossEngineAnalytics('7d', {
      telemetryFile,
      ledgerFile,
      statImpl: async (p) => (p === telemetryFile ? fakeStat : stat(p)),
      readRangeImpl,
      now: now + 20_000,
      cacheTtlMs: 300_000,
    })
    assert.equal(rangeCalls[rangeCalls.length - 1].start, 0)

    // Idle TTL expiration (> 5 min) evicts both telemetry and ledger parse caches
    await buildCrossEngineAnalytics('7d', {
      telemetryFile: path.join(tmpDir, 'missing-telemetry.jsonl'),
      ledgerFile: path.join(tmpDir, 'missing-ledger.json'),
      now: now + 400_000,
      cacheTtlMs: 300_000,
    })
    assert.deepEqual(getAnalyticsCacheStats(), { telemetryEntries: 0, ledgerEntries: 0 })
  } finally {
    clearAnalyticsCache()
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test('telemetry startup reads only trailing 64KB chunk cleanly and truncates lastText/baselineText while keeping streaming change detection', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-tel-tail-'))
  try {
    const telemetryFile = path.join(tmpDir, 'telemetry.jsonl')
    const pad = 'x'.repeat(256)
    const lines = []
    const baseTs = Date.now() - 600_000
    for (let i = 0; i < 600; i++) {
      lines.push(JSON.stringify({
        ts: baseTs + i * 1000,
        source: 'agy',
        sessionId: `sess-${i}`,
        machineId: 'mac',
        title: `Session ${i} ${pad}`,
        model: 'gemini',
        isMain: false,
        ttftMs: 120,
        totalMs: 1000,
        decodeMs: 880,
        deltaTokens: 100,
        tokPerSec: 113.6,
        outputTokens: 100,
        contextTokens: 500,
        contextWindow: 100_000,
        contextPercent: 0.5,
      }))
    }
    const content = `${lines.join('\n')}\n`
    assert.ok(Buffer.byteLength(content, 'utf8') > 128 * 1024)
    await writeFile(telemetryFile, content, 'utf8')

    const logs = []
    const tracker = createTelemetryTracker({
      telemetryFile,
      startupTailBytes: 64 * 1024,
      fetchRaw: async () => ({ rawList: [], authenticated: true }),
      logger: (entry) => logs.push(entry),
    })
    try {
      await new Promise((r) => setTimeout(r, 30))
      // Latest session in trailing 64KB is loaded, earliest session before the 64KB window is skipped, zero parse warnings for cut line
      const latest = await tracker.getRouteTelemetry('/s/mac/sess-599')
      assert.equal(latest.hasSession, true)
      assert.equal(latest.sessionId, 'sess-599')
      const earliest = await tracker.getRouteTelemetry('/s/mac/sess-0')
      assert.equal(earliest.hasSession, false)
      assert.equal(logs.filter((l) => l.stage === 'telemetry.load').length, 0)

      // Long text truncation enforces <= 4096 chars and still detects streaming appends at the tail
      const baseLong = 'A'.repeat(10_000)
      const extendedLong = `${baseLong} more streamed tokens`
      const t1 = truncateTelemetryText(baseLong, 4096)
      const t2 = truncateTelemetryText(extendedLong, 4096)
      assert.ok(t1.length <= 4096)
      assert.ok(t2.length <= 4096)
      assert.notEqual(t1, t2)

      // Verify live TTFT detection works even when last_text exceeds 4KB before and after append
      tracker.ingestRawSessions([{
        session_id: 'long-text-sess',
        machine_id: 'mac',
        agent: 'agy',
        status: 'working',
        output_tokens: 10,
        last_text: baseLong,
      }], 10_000)
      tracker.ingestRawSessions([{
        session_id: 'long-text-sess',
        machine_id: 'mac',
        agent: 'agy',
        status: 'working',
        output_tokens: 10,
        last_text: extendedLong,
      }], 10_450)
      const liveTel = await tracker.getRouteTelemetry('/s/mac/long-text-sess')
      assert.equal(liveTel.turn?.ttftMs, 450)
    } finally {
      tracker.close()
    }
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test('shared /api/v1/sessions cache deduplicates across sessions, attention, and todos; attentionCache is bounded; todos lightweight mode skips markdownSnapshot; ledger cwds uses mtime/size cache', async () => {
  clearRawSessionsCache()
  clearAttentionCache()
  clearTodosCache()
  clearFilePreviewCache()

  const cfg = { baseUrl: 'http://127.0.0.1:18660', token: 'tok-shared', remoteBlocked: false }
  let sessionsHits = 0
  const sharedFetch = async (url) => {
    const u = String(url)
    if (u.endsWith('/api/v1/sessions')) {
      sessionsHits += 1
      return new Response(
        JSON.stringify({
          sessions: [
            { session_id: 's-1', machine_id: 'mac', agent: 'agy', title: 'Active task', status: 'working', updated_at: '2026-12-30T10:00:00Z' },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    if (u.endsWith('/api/v1/health')) {
      return new Response(JSON.stringify({ ok: true, version: '0.22.0', features: [] }), { status: 200 })
    }
    if (u.endsWith('/api/v1/machines')) {
      return new Response(JSON.stringify({ machines: [] }), { status: 200 })
    }
    if (u.endsWith('/api/v1/interactions')) {
      return new Response(JSON.stringify({ interactions: [] }), { status: 200 })
    }
    if (u.includes('/api/v1/todos')) {
      return new Response(
        JSON.stringify({
          todos: [{ id: 'todo-1', title: 'Ship optimization', done_at: null, updated_at: '2026-12-30T10:00:00Z' }],
        }),
        { status: 200 },
      )
    }
    if (u.includes('/api/v1/inbox')) {
      return new Response(JSON.stringify({ items: [] }), { status: 200 })
    }
    return new Response(JSON.stringify({}), { status: 200 })
  }

  const now = 1_767_000_000_000
  const [rawRes, attSnap, liteTodos] = await Promise.all([
    fetchRawPersonaSessions({ config: cfg, fetchImpl: sharedFetch, now }),
    getAttentionSnapshot({ config: cfg, fetchImpl: sharedFetch, now }),
    getTodoProjectionSnapshot({ config: cfg, fetchImpl: sharedFetch, now, timeZone: 'UTC', includeMarkdown: false }),
  ])
  assert.equal(rawRes.rawList.length, 1)
  assert.equal(attSnap.ok, true)
  assert.equal(sessionsHits, 1, 'concurrent sessions + attention + todos calls must share one upstream /api/v1/sessions request')
  assert.equal(liteTodos.markdownSnapshot, '', 'lightweight todos snapshot skips markdownSnapshot assembly')

  // Full request hitting the same todos cache computes markdownSnapshot on demand without re-fetching sessions
  const fullTodos = await getTodoProjectionSnapshot({ config: cfg, fetchImpl: sharedFetch, now: now + 500, timeZone: 'UTC', includeMarkdown: true })
  assert.ok(fullTodos.markdownSnapshot.includes('Ship optimization'))
  assert.equal(sessionsHits, 1)

  // attentionCache capacity stays bounded at <= 32 entries
  for (let i = 0; i < 40; i++) {
    await getAttentionSnapshot({
      config: { baseUrl: `http://127.0.0.1:${19000 + i}`, token: 'tok', remoteBlocked: false },
      fetchImpl: sharedFetch,
      now: now + i,
    })
  }
  assert.ok(getAttentionCacheSize() <= 32, `attentionCache size ${getAttentionCacheSize()} must not exceed 32`)

  // readDshLedgerCwds caches parsed cwds by mtimeMs + size
  let ledgerReadCount = 0
  let currentMtime = 100
  let currentPayload = JSON.stringify({ sessions: { a: { cwd: '/tmp/proj-a' }, b: { cwd: '/tmp/proj-a' } } })
  const statImpl = async () => ({ mtimeMs: currentMtime, size: currentPayload.length })
  const readFileImpl = async () => {
    ledgerReadCount += 1
    return currentPayload
  }
  const cwds1 = await readDshLedgerCwds('/virtual/ledger.json', { statImpl, readFileImpl, now })
  const cwds2 = await readDshLedgerCwds('/virtual/ledger.json', { statImpl, readFileImpl, now: now + 1000 })
  assert.deepEqual(cwds1, ['/tmp/proj-a'])
  assert.deepEqual(cwds2, ['/tmp/proj-a'])
  assert.equal(ledgerReadCount, 1)

  currentMtime = 200
  currentPayload = JSON.stringify({ sessions: { a: { cwd: '/tmp/proj-b' } } })
  const cwds3 = await readDshLedgerCwds('/virtual/ledger.json', { statImpl, readFileImpl, now: now + 2000 })
  assert.deepEqual(cwds3, ['/tmp/proj-b'])
  assert.equal(ledgerReadCount, 2)

  clearRawSessionsCache()
  clearAttentionCache()
  clearTodosCache()
  clearFilePreviewCache()
})

test('apply lazily starts glass proxy on first POST /launch and allows DSH Desktop forwardWebRequest requests without origin/sec-fetch-site', async () => {
  const routes = new Map()
  const cleanups = []
  const effect = (fn) => {
    const off = fn()
    if (typeof off === 'function') cleanups.push(off)
  }
  plugin.apply({
    effect,
    inject(_deps, cb) {
      cb({
        effect,
        get(name) {
          if (name === 'connection') {
            return {
              fetch: {
                register(spec) {
                  routes.set(spec.path, spec)
                  return () => {}
                },
              },
            }
          }
          return undefined
        },
      })
    },
    get() {
      return undefined
    },
  })

  try {
    const launchRoute = routes.get(LAUNCH_PATH)
    const attentionRoute = routes.get(ATTENTION_PATH)
    const settingsRoute = routes.get(SETTINGS_PATH)
    const todosRoute = routes.get(TODOS_PATH)
    assert.ok(launchRoute && attentionRoute && settingsRoute && todosRoute)

    // Before first POST /launch: GET /launch probe returns empty proxyOrigin (proxy has not bound any listening port)
    const preProbeRes = await launchRoute.fetch(
      new Request(`http://dsh.internal${LAUNCH_PATH}`, {
        method: 'GET',
        headers: { host: '127.0.0.1:51363' },
      }),
    )
    assert.equal(preProbeRes.status, 200)
    const preProbe = await preProbeRes.json()
    assert.equal(preProbe.probeOnly, true)
    assert.equal(preProbe.proxyOrigin, '')

    // Attention route reports healthy standby proxyOnline even before proxy starts
    const attRes = await attentionRoute.fetch(
      new Request(`http://dsh.internal${ATTENTION_PATH}`, {
        method: 'GET',
        headers: { host: '127.0.0.1:51363' },
      }),
    )
    assert.equal(attRes.status, 200)
    const attJson = await attRes.json()
    assert.equal(attJson.health.proxyOnline, true)

    // DSH Desktop forwardWebRequest strips origin/referer/sec-fetch-site -> POST /launch succeeds and lazily starts proxy
    const desktopLaunchRes = await launchRoute.fetch(
      new Request(`http://dsh.internal${LAUNCH_PATH}`, {
        method: 'POST',
        headers: {
          host: '127.0.0.1:51363',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ path: '/a' }),
      }),
    )
    assert.equal(desktopLaunchRes.status, 200)
    const launched = await desktopLaunchRes.json()
    assert.ok(typeof launched.url === 'string' && launched.url.startsWith('http://127.0.0.1:'))
    assert.ok(launched.bridgeToken)

    // After first POST /launch, GET /launch now returns the bound proxyOrigin
    const postProbeRes = await launchRoute.fetch(
      new Request(`http://dsh.internal${LAUNCH_PATH}`, {
        method: 'GET',
        headers: { host: '127.0.0.1:51363' },
      }),
    )
    const postProbe = await postProbeRes.json()
    assert.equal(postProbe.proxyOrigin, new URL(launched.url).origin)

    // Cross-site Origin and non-JSON Content-Type are still rejected
    const evilOriginRes = await launchRoute.fetch(
      new Request(`http://dsh.internal${LAUNCH_PATH}`, {
        method: 'POST',
        headers: {
          host: '127.0.0.1:51363',
          origin: 'https://evil.example',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ path: '/a' }),
      }),
    )
    assert.equal(evilOriginRes.status, 403)

    const nonJsonRes = await launchRoute.fetch(
      new Request(`http://dsh.internal${LAUNCH_PATH}`, {
        method: 'POST',
        headers: {
          host: '127.0.0.1:51363',
          'content-type': 'text/plain',
        },
        body: '{"path":"/a"}',
      }),
    )
    assert.equal(nonJsonRes.status, 415)

    // Todos route supports ?lite=1 lightweight mode
    const liteTodosRes = await todosRoute.fetch(
      new Request(`http://dsh.internal${TODOS_PATH}?tz=UTC&lite=1`, {
        method: 'GET',
        headers: { host: '127.0.0.1:51363' },
      }),
    )
    assert.equal(liteTodosRes.status, 200)
    const liteJson = await liteTodosRes.json()
    assert.equal(liteJson.markdownSnapshot, '')
  } finally {
    for (const off of cleanups.reverse()) {
      try { off() } catch {}
    }
  }
})
