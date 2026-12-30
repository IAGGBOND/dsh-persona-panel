import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { appendFile, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'

import plugin, {
  ARCHIVE_PATH,
  ATTENTION_PATH,
  LAUNCH_PATH,
  QUOTA_REFRESH_PATH,
  SETTINGS_PATH,
  TODOS_PATH,
  archiveStalePersonaSessions,
  buildCrossEngineAnalytics,
  clearAnalyticsCache,
  clearAttentionCache,
  clearFilePreviewCache,
  clearQuotasCache,
  clearRawSessionsCache,
  clearTodosCache,
  createTelemetryTracker,
  fetchRawPersonaSessions,
  getAnalyticsCacheStats,
  getAttentionCacheSize,
  getAttentionSnapshot,
  getTodoProjectionSnapshot,
  readDshLedgerCwds,
  refreshProviderQuota,
  startGlassProxy,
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

test('glass proxy close before listening settles getPort promptly without hanging and disposed plugin returns 503 on launch', async () => {
  const tracker = createTelemetryTracker({
    telemetryFile: path.join(os.tmpdir(), `dsh-proxy-close-${Date.now()}.jsonl`),
    fetchRaw: async () => ({ rawList: [], authenticated: true }),
  })
  try {
    const proxy = startGlassProxy(tracker, { preferredPort: 0, maxPort: 0 })
    const portPromise = proxy.getPort()
    // Close immediately before the listening callback fires
    proxy.close()
    const port = await Promise.race([
      portPromise,
      new Promise((_, reject) => setTimeout(() => reject(new Error('getPort hung after early close')), 1500)),
    ])
    assert.equal(port, null)
    assert.equal(await proxy.getPort(), null)
  } finally {
    tracker.close()
  }

  // Disposed plugin returns 503 on POST /launch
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
            return { fetch: { register(spec) { routes.set(spec.path, spec); return () => {} } } }
          }
          return undefined
        },
      })
    },
    get() { return undefined },
  })
  const launchRoute = routes.get(LAUNCH_PATH)
  assert.ok(launchRoute)
  for (const off of cleanups.reverse()) off()

  const res = await launchRoute.fetch(
    new Request(`http://dsh.internal${LAUNCH_PATH}`, {
      method: 'POST',
      headers: { host: '127.0.0.1:51363', 'content-type': 'application/json' },
      body: JSON.stringify({ path: '/a' }),
    }),
  )
  assert.equal(res.status, 503)
})

test('analytics reader detects same-inode equal-length overwrites and serializes concurrent reads without double-counting', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-analytics-safe-'))
  try {
    clearAnalyticsCache()
    const telemetryFile = path.join(tmpDir, 'telemetry.jsonl')
    const ledgerFile = path.join(tmpDir, 'ledger.json')
    const now = Date.parse('2026-12-30T12:00:00Z')

    const recA = JSON.stringify({ ts: now - 60_000, source: 'agy', model: 'gemini', deltaTokens: 111, totalMs: 1000, decodeMs: 800, ttftMs: 200 })
    const recB = JSON.stringify({ ts: now - 60_000, source: 'agy', model: 'gemini', deltaTokens: 222, totalMs: 1000, decodeMs: 800, ttftMs: 200 })
    assert.equal(Buffer.byteLength(recA, 'utf8'), Buffer.byteLength(recB, 'utf8'))

    // Initial write & read via real file handle path
    await writeFile(telemetryFile, `${recA}\n`, 'utf8')
    const snap1 = await buildCrossEngineAnalytics('7d', { telemetryFile, ledgerFile, now, cacheTtlMs: 300_000 })
    assert.equal(snap1.summary.bySource.agy.outputTokens, 111)

    // Equal-length in-place overwrite on same inode (even within same millisecond!) must NOT return stale 111
    await writeFile(telemetryFile, `${recB}\n`, 'utf8')
    const snap2 = await buildCrossEngineAnalytics('7d', { telemetryFile, ledgerFile, now: now + 10, cacheTtlMs: 300_000 })
    assert.equal(snap2.summary.bySource.agy.outputTokens, 222)

    // Append + two concurrent reads must serialize and never double-count the appended line
    const recC = JSON.stringify({ ts: now - 30_000, source: 'agy', model: 'gemini', deltaTokens: 333, totalMs: 1000, decodeMs: 800, ttftMs: 200 })
    await appendFile(telemetryFile, `${recC}\n`, 'utf8')
    const [c1, c2] = await Promise.all([
      buildCrossEngineAnalytics('7d', { telemetryFile, ledgerFile, now: now + 20, cacheTtlMs: 300_000 }),
      buildCrossEngineAnalytics('7d', { telemetryFile, ledgerFile, now: now + 20, cacheTtlMs: 300_000 }),
    ])
    assert.equal(c1.summary.bySource.agy.outputTokens, 555)
    assert.equal(c2.summary.bySource.agy.outputTokens, 555)
    assert.equal(c2.summary.totalTurns, 2)
  } finally {
    clearAnalyticsCache()
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test('attention cache isolates credential generations so an in-flight fetch before rotation never pollutes the rotated cache', async () => {
  clearAttentionCache()
  const baseUrl = 'http://127.0.0.1:18669'
  let releaseOldFetch
  const oldFetchGate = new Promise((resolve) => {
    releaseOldFetch = resolve
  })

  const makeResp = (title) => async (url) => {
    const p = new URL(url).pathname
    if (p.endsWith('/health')) return new Response(JSON.stringify({ ok: true, version: '0.22.0', features: [] }), { status: 200 })
    if (p.endsWith('/todos')) {
      return new Response(
        JSON.stringify({ todos: [{ id: `todo-${title}`, title, done_at: null, updated_at: '2026-12-30T10:00:00Z' }] }),
        { status: 200 },
      )
    }
    return new Response(JSON.stringify({ machines: [], interactions: [], items: [], sessions: [] }), { status: 200 })
  }

  const oldFetch = async (url, init) => {
    if (new URL(url).pathname.endsWith('/todos')) {
      await oldFetchGate
    }
    return makeResp('old-token-data')(url, init)
  }

  // Start fetch under token-old
  const inFlightOld = getAttentionSnapshot({
    config: { baseUrl, token: 'tok-old', remoteBlocked: false },
    fetchImpl: oldFetch,
    now: 1000,
  })
  await new Promise((r) => setTimeout(r, 10))

  // Rotate credentials -> clears cache and advances epoch
  clearAttentionCache()

  // Complete old fetch after rotation
  releaseOldFetch()
  const oldSnap = await inFlightOld
  assert.equal(oldSnap.activeTasks[0]?.title, 'old-token-data')

  // Subsequent fetch under token-new MUST hit upstream and never see stale token-old cache
  let newHits = 0
  const newSnap = await getAttentionSnapshot({
    config: { baseUrl, token: 'tok-new', remoteBlocked: false },
    fetchImpl: async (url, init) => {
      if (new URL(url).pathname.endsWith('/todos')) newHits += 1
      return makeResp('new-token-data')(url, init)
    },
    now: 1100,
  })
  assert.equal(newHits, 1)
  assert.equal(newSnap.activeTasks[0]?.title, 'new-token-data')

  // Even a lookup under token-old after epoch bump must NOT find the stale post-rotation writeback
  let oldReHits = 0
  await getAttentionSnapshot({
    config: { baseUrl, token: 'tok-old', remoteBlocked: false },
    fetchImpl: async (url, init) => {
      if (new URL(url).pathname.endsWith('/todos')) oldReHits += 1
      return makeResp('refetched-old')(url, init)
    },
    now: 1200,
  })
  assert.equal(oldReHits, 1)
  clearAttentionCache()
})

test('raw sessions cache prunes expired entries and prevents a slow non-fresh fetch from overwriting a newer fresh fetch', async () => {
  clearRawSessionsCache()
  const cfg = { baseUrl: 'http://127.0.0.1:18670', token: 'tok-seq', remoteBlocked: false }
  let releaseSlow
  const slowGate = new Promise((resolve) => { releaseSlow = resolve })
  let callIdx = 0

  const fetchImpl = async () => {
    const idx = ++callIdx
    if (idx === 1) {
      await slowGate
      return new Response(JSON.stringify({ sessions: [{ session_id: 'stale-old', machine_id: 'mac', agent: 'agy' }] }), { status: 200 })
    }
    return new Response(JSON.stringify({ sessions: [{ session_id: 'fresh-new', machine_id: 'mac', agent: 'agy' }] }), { status: 200 })
  }

  const slowNonFresh = fetchRawPersonaSessions({ config: cfg, fetchImpl, now: 10_000, cacheTtlMs: 3_000 })
  await new Promise((r) => setTimeout(r, 10))
  const fastFresh = await fetchRawPersonaSessions({ config: cfg, fetchImpl, bypassCache: true, now: 10_100, cacheTtlMs: 3_000 })
  assert.equal(fastFresh.rawList[0]?.session_id, 'fresh-new')

  releaseSlow()
  await slowNonFresh

  const cached = await fetchRawPersonaSessions({ config: cfg, fetchImpl, now: 10_200, cacheTtlMs: 3_000 })
  assert.equal(cached.rawList[0]?.session_id, 'fresh-new', 'slow older fetch must not overwrite newer fresh result')
  clearRawSessionsCache()
})

test('telemetry startup tail reader handles split UTF-8 multibyte boundaries, exact line-start offsets, and file rotation', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-tel-edge-'))
  try {
    const telemetryFile = path.join(tmpDir, 'telemetry.jsonl')
    const baseTs = Date.now() - 10_000
    const makeLine = (id, title) =>
      JSON.stringify({
        ts: baseTs,
        source: 'agy',
        sessionId: id,
        machineId: 'mac',
        title,
        model: 'gemini',
        isMain: false,
        ttftMs: 100,
        totalMs: 900,
        decodeMs: 800,
        deltaTokens: 80,
        tokPerSec: 100,
        outputTokens: 80,
      })

    // 1. Exact line-start offset: tail window matches byte length of line2 + line3 exactly -> line2 MUST NOT be dropped
    const l1 = `${makeLine('edge-1', '头部记录中文测试🚀')}\n`
    const l2 = `${makeLine('edge-2', '精确边界首行中文🎯')}\n`
    const l3 = `${makeLine('edge-3', '末行记录中文✅')}\n`
    await writeFile(telemetryFile, l1 + l2 + l3, 'utf8')
    const exactTailBytes = Buffer.byteLength(l2 + l3, 'utf8')

    const logsExact = []
    const trackerExact = createTelemetryTracker({
      telemetryFile,
      startupTailBytes: exactTailBytes,
      fetchRaw: async () => ({ rawList: [], authenticated: true }),
      logger: (e) => logsExact.push(e),
    })
    try {
      await new Promise((r) => setTimeout(r, 30))
      assert.equal((await trackerExact.getRouteTelemetry('/s/mac/edge-2')).hasSession, true, 'exact line-start offset must retain line 2')
      assert.equal((await trackerExact.getRouteTelemetry('/s/mac/edge-3')).hasSession, true)
      assert.equal((await trackerExact.getRouteTelemetry('/s/mac/edge-1')).hasSession, false)
      assert.equal(logsExact.filter((l) => l.stage === 'telemetry.load').length, 0)
    } finally {
      trackerExact.close()
    }

    // 2. Cut right inside a 4-byte emoji / 3-byte Chinese UTF-8 sequence in line 1 -> no parse error, line 2 & 3 intact
    const cutTailBytes = exactTailBytes + 5
    const logsUtf8 = []
    const trackerUtf8 = createTelemetryTracker({
      telemetryFile,
      startupTailBytes: cutTailBytes,
      fetchRaw: async () => ({ rawList: [], authenticated: true }),
      logger: (e) => logsUtf8.push(e),
    })
    try {
      await new Promise((r) => setTimeout(r, 30))
      const t2 = await trackerUtf8.getRouteTelemetry('/s/mac/edge-2')
      assert.equal(t2.hasSession, true)
      assert.equal(t2.title, '精确边界首行中文🎯')
      assert.equal(logsUtf8.filter((l) => l.stage === 'telemetry.load').length, 0)
    } finally {
      trackerUtf8.close()
    }

    // 3. Real file rotation (rename old file + write fresh file on a new inode)
    clearAnalyticsCache()
    const rotated = path.join(tmpDir, 'telemetry.jsonl.1')
    await rename(telemetryFile, rotated)
    const freshLine = `${makeLine('rotated-1', '轮转后新文件')}\n`
    await writeFile(telemetryFile, freshLine, 'utf8')
    const analyticsAfterRotate = await buildCrossEngineAnalytics('7d', {
      telemetryFile,
      ledgerFile: path.join(tmpDir, 'missing-ledger.json'),
      now: baseTs + 5_000,
    })
    assert.equal(analyticsAfterRotate.summary.totalTurns, 1)
    assert.equal(analyticsAfterRotate.recentTurns[0]?.title, '轮转后新文件')
  } finally {
    clearAnalyticsCache()
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test('quota refresh and batch stale-session archive propagate AbortSignal and stay strictly within sub-9s total budget', async () => {
  clearQuotasCache({ cachePath: null })

  // 1. refreshProviderQuota: AbortSignal cancels an in-flight slow reader promptly with 499
  const acQuota = new AbortController()
  const abortPromise = refreshProviderQuota('codex', {
    cachePath: null,
    configPath: null,
    signal: acQuota.signal,
    budgetMs: 5_000,
    readCodex: () => new Promise(() => {}),
  })
  setTimeout(() => acQuota.abort(), 25)
  const abortedQuotaRes = await abortPromise
  assert.equal(abortedQuotaRes.ok, false)
  assert.equal(abortedQuotaRes.status, 499)
  assert.equal(abortedQuotaRes.reason, 'aborted')

  // 2. refreshProviderQuota: total budget caps a hung reader cleanly without blocking 10s
  const t0 = Date.now()
  const timedOutQuotaRes = await refreshProviderQuota('dsh', {
    cachePath: null,
    configPath: null,
    budgetMs: 60,
    readDsh: () => new Promise(() => {}),
  })
  assert.ok(Date.now() - t0 < 1_000, 'budgeted quota refresh must finish promptly')
  assert.equal(timedOutQuotaRes.ok, true)
  assert.equal(timedOutQuotaRes.reason, 'timeout')

  // 3. archiveStalePersonaSessions: budget exhaustion returns completed count and remaining candidates early
  const staleNow = Date.parse('2026-12-30T12:00:00Z')
  const oldUpdated = '2026-11-01T00:00:00Z'
  const rawList = [
    { session_id: 's1', machine_id: 'mac', agent: 'agy', title: 'Old 1', status: 'idle', updated_at: oldUpdated },
    { session_id: 's2', machine_id: 'mac', agent: 'agy', title: 'Old 2', status: 'idle', updated_at: oldUpdated },
    { session_id: 's3', machine_id: 'mac', agent: 'agy', title: 'Old 3', status: 'idle', updated_at: oldUpdated },
  ]
  let fakeClock = staleNow
  const budgetedArchiveRes = await archiveStalePersonaSessions({
    days: 7,
    now: staleNow,
    nowFn: () => fakeClock,
    totalBudgetMs: 100,
    config: { baseUrl: 'http://127.0.0.1:18660', token: 'tok', remoteBlocked: false },
    fetchActive: async () => ({ rawList, authenticated: true }),
    fetchImpl: async () => {
      fakeClock += 60
      return new Response('{}', { status: 200 })
    },
  })
  assert.equal(budgetedArchiveRes.ok, true)
  assert.equal(budgetedArchiveRes.timedOut, true)
  assert.equal(budgetedArchiveRes.archivedCount, 2)
  assert.equal(budgetedArchiveRes.remainingCount, 1)
  assert.equal(budgetedArchiveRes.remainingCandidates?.[0]?.id, 's3')

  // 4. archiveStalePersonaSessions: AbortSignal cancels mid-batch and reports completed + remaining
  const acArchive = new AbortController()
  let archivedCalls = 0
  const abortedArchiveRes = await archiveStalePersonaSessions({
    days: 7,
    now: staleNow,
    signal: acArchive.signal,
    config: { baseUrl: 'http://127.0.0.1:18660', token: 'tok', remoteBlocked: false },
    fetchActive: async () => ({ rawList, authenticated: true }),
    fetchImpl: async () => {
      archivedCalls += 1
      if (archivedCalls === 1) acArchive.abort()
      return new Response('{}', { status: 200 })
    },
  })
  assert.equal(abortedArchiveRes.status, 499)
  assert.equal(abortedArchiveRes.aborted, true)
  assert.equal(abortedArchiveRes.archivedCount, 1)
  assert.equal(abortedArchiveRes.remainingCount, 2)
  assert.deepEqual(abortedArchiveRes.remainingCandidates?.map((c) => c.id), ['s2', 's3'])

  // 5. Verify routes exist and respect signal forwarding
  assert.ok(ARCHIVE_PATH && QUOTA_REFRESH_PATH)
})
