import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import vm from 'node:vm'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'

import {
  BUILTIN_ENGINES,
  LEGACY_SOURCE_IDS,
  QUOTAS_CACHE_FILE,
  QUOTAS_PATH,
  QUOTA_PROVIDERS_PATH,
  QUOTA_REFRESH_PATH,
  TODOS_PATH,
  apply,
  archiveStalePersonaSessions,
  buildCrossEngineAnalytics,
  classifySource,
  clearAnalyticsCache,
  clearQuotasCache,
  createQuotaRegistry,
  filterStaleSessions,
  getAttentionSnapshot,
  getProviderQuotaSnapshot,
  getQuotasSnapshot,
  handleQuotaProvidersMutation,
  isSensitivePath,
  isSessionStaleForArchive,
  parsePersonaAntigravityQuota,
  readAntigravityQuota,
  refreshProviderQuota,
} from '../index.mjs'

const ROOT_DIR = path.resolve(process.cwd())

test('quotas: 无 TTL 持久化快照 (quotas-cache.json) + 单模型独立刷新 + 失败保留上次有效缓存', async () => {
  const tmp = await mkdtemp(path.join(tmpdir(), 'dsh-quotas-persist-'))
  const cachePath = path.join(tmp, 'quotas-cache.json')
  const configPath = path.join(tmp, 'quota-providers.json')
  const reg = createQuotaRegistry()

  try {
    assert.ok(QUOTAS_CACHE_FILE.endsWith(path.join('.dsh', 'data', 'dsh-persona-panel', 'quotas-cache.json')))
    clearQuotasCache({ cachePath })

    // 1. 冷启动 GET /quotas 秒级返回占位快照，绝不阻塞等待慢接口
    let slowReaderCalled = false
    const coldSnap = await getQuotasSnapshot({
      registry: reg,
      configPath,
      cachePath,
      now: 100_000,
      readAntigravity: async () => {
        slowReaderCalled = true
        await new Promise((r) => setTimeout(r, 500))
        return { available: true, provider: 'antigravity', windows: [] }
      },
    })
    assert.equal(coldSnap.ok, true)
    assert.equal(slowReaderCalled, false, '默认快照接口不应阻塞调用慢 reader')
    assert.deepEqual(coldSnap.providers.map((p) => p.id), ['antigravity', 'codex', 'dsh'])
    assert.equal(coldSnap.antigravity.reason, 'pending')

    // 2. 单独刷新 dsh，独立落盘 quotas-cache.json，不触发其他 provider
    let codexCalled = 0
    const dshRefresh = await refreshProviderQuota('dsh', {
      registry: reg,
      configPath,
      cachePath,
      now: 101_000,
      readDsh: async () => ({
        available: true,
        provider: 'dsh',
        kind: 'money',
        currency: 'CNY',
        total: 88.5,
        toppedUp: 80,
        granted: 8.5,
      }),
      readCodex: async () => {
        codexCalled += 1
        return { available: false, provider: 'codex', reason: 'not-installed' }
      },
    })
    assert.equal(dshRefresh.ok, true)
    assert.equal(dshRefresh.refreshFailed, false)
    assert.equal(dshRefresh.quota.total, 88.5)
    assert.equal(dshRefresh.quota.updatedAt, 101_000)
    assert.equal(codexCalled, 0, '单模型刷新不应触发其他 provider')

    // 校验磁盘文件已原子落盘
    const disk1 = JSON.parse(await readFile(cachePath, 'utf8'))
    assert.equal(disk1.version, 1)
    assert.equal(disk1.providers.dsh.total, 88.5)

    // 3. 清空内存镜像模拟重启，且时间前进 24 小时（远超旧 90s TTL），仍秒得持久化快照
    clearQuotasCache({ cachePath })
    const afterRestart = await getQuotasSnapshot({
      registry: reg,
      configPath,
      cachePath,
      now: 101_000 + 24 * 3600_000,
    })
    assert.equal(afterRestart.dsh.available, true)
    assert.equal(afterRestart.dsh.total, 88.5)
    assert.equal(afterRestart.dsh.cached, true)
    assert.equal(afterRestart.dsh.updatedAt, 101_000)

    // 4. 刷新失败/超时时保留上次有效缓存，不覆盖为空
    const failedRefresh = await refreshProviderQuota('dsh', {
      registry: reg,
      configPath,
      cachePath,
      now: 200_000,
      readDsh: async () => ({ available: false, provider: 'dsh', reason: 'timeout' }),
    })
    assert.equal(failedRefresh.ok, true)
    assert.equal(failedRefresh.refreshFailed, true)
    assert.equal(failedRefresh.quota.available, true, '失败时必须保留上次有效缓存')
    assert.equal(failedRefresh.quota.total, 88.5)
    assert.equal(failedRefresh.quota.stale, true)
    assert.equal(failedRefresh.quota.lastError, 'timeout')

    // 磁盘缓存依然保持上次有效值
    const disk2 = JSON.parse(await readFile(cachePath, 'utf8'))
    assert.equal(disk2.providers.dsh.available, true)
    assert.equal(disk2.providers.dsh.total, 88.5)
  } finally {
    clearQuotasCache({ cachePath })
    await rm(tmp, { recursive: true, force: true })
  }
})

test('quotas: 按 provider 独立 inFlight 并发合并，前端断开后后台继续跑完并落盘', async () => {
  const tmp = await mkdtemp(path.join(tmpdir(), 'dsh-quotas-inflight-'))
  const cachePath = path.join(tmp, 'quotas-cache.json')
  const configPath = path.join(tmp, 'quota-providers.json')
  const reg = createQuotaRegistry()

  try {
    let releaseAgy
    let agyRuns = 0
    const agyGate = new Promise((resolve) => { releaseAgy = resolve })

    const readSlowAgy = async () => {
      agyRuns += 1
      await agyGate
      return {
        available: true,
        provider: 'antigravity',
        windows: [
          { group: 'Gemini Models', id: 'five-hour', remainingPercent: 77, resetsAt: '2026-12-28T16:00:00Z' },
        ],
      }
    }

    // 模拟前端发起请求并在完成前断连（不再 await p1），同时第二个请求命中同一 inFlight
    const p1 = refreshProviderQuota('antigravity', {
      registry: reg,
      configPath,
      cachePath,
      now: 300_000,
      readAntigravity: readSlowAgy,
    })
    const p2 = refreshProviderQuota('antigravity', {
      registry: reg,
      configPath,
      cachePath,
      now: 300_050,
      readAntigravity: readSlowAgy,
    })

    // 在 agy 进行中，codex 独立刷新不受阻塞且立即完成
    const codexRes = await refreshProviderQuota('codex', {
      registry: reg,
      configPath,
      cachePath,
      now: 300_010,
      readCodex: async () => ({
        available: true,
        provider: 'codex',
        plan: 'pro',
        windows: [{ id: 'primary', usedPercent: 10, remainingPercent: 90, windowDurationMins: 300 }],
      }),
    })
    assert.equal(codexRes.quota.available, true)
    assert.equal(codexRes.quota.windows[0].remainingPercent, 90)

    // 期间查 agy 快照显示 refreshing: true
    const midSnap = await getProviderQuotaSnapshot('antigravity', { registry: reg, configPath, cachePath })
    assert.equal(midSnap.quota.refreshing, true)

    // 放行后台 agy 任务：只执行 1 次并落盘
    releaseAgy()
    const [r1, r2] = await Promise.all([p1, p2])
    assert.equal(agyRuns, 1, '同 provider 并发刷新应复用同一 inFlight 任务')
    assert.equal(r1.quota.available, true)
    assert.equal(r2.quota.windows[0].remainingPercent, 77)

    const disk = JSON.parse(await readFile(cachePath, 'utf8'))
    assert.equal(disk.providers.antigravity.windows[0].remainingPercent, 77)
    assert.equal(disk.providers.codex.windows[0].remainingPercent, 90)
  } finally {
    clearQuotasCache({ cachePath })
    await rm(tmp, { recursive: true, force: true })
  }
})

test('quotas: readAntigravityQuota 优先本地 Persona Hub，不可用回退 CLI 且超时不双重超时', async () => {
  // 1. 本地 Hub 优先查 /api/v1/machines + /api/v1/launchers/agy/quota?machine=... 有数据时直接秒返，不访问不存在的 /usage 且不触发 CLI
  let cliCalls = 0
  const requestedUrls = []
  const hubRes = await readAntigravityQuota({
    config: { baseUrl: 'http://127.0.0.1:18660', token: 'tok-test', remoteBlocked: false },
    fetchImpl: async (url) => {
      const u = String(url)
      requestedUrls.push(u)
      assert.ok(!u.endsWith('/usage'), '不得在不存在的 /usage 路径上白耗请求')
      if (u === 'http://127.0.0.1:18660/api/v1/machines') {
        return new Response(
          JSON.stringify({ machines: [{ id: 'mac-local', online: true }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (u === 'http://127.0.0.1:18660/api/v1/launchers/agy/quota?machine=mac-local') {
        return new Response(
          JSON.stringify({
            machine: 'mac-local',
            checked_at: '2026-12-28T12:00:00Z',
            quota: {
              gateway: 'agy',
              gateway_name: 'Google Antigravity',
              pools: [
                {
                  name: 'Gemini Models',
                  windows: [
                    { label: '5 小时', used_ratio: 0.12, resets_at: '2026-12-28T16:00:00Z' },
                    { label: '每周', used_ratio: 0.15, resets_at: '2027-01-02T00:00:00Z' },
                  ],
                },
              ],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response('{}', { status: 404 })
    },
    runCommandImpl: async () => {
      cliCalls += 1
      return { ok: true, stdout: '', stderr: '' }
    },
  })
  assert.equal(hubRes.available, true)
  assert.equal(hubRes.source, 'HUB')
  assert.equal(cliCalls, 0, '本地 Hub 命中时不应再调用 agy CLI')
  assert.deepEqual(requestedUrls, [
    'http://127.0.0.1:18660/api/v1/machines',
    'http://127.0.0.1:18660/api/v1/launchers/agy/quota?machine=mac-local',
  ])
  assert.equal(hubRes.windows.length, 2)
  assert.equal(hubRes.windows.find((w) => w.id === 'five-hour').remainingPercent, 88)
  assert.equal(hubRes.windows.find((w) => w.id === 'weekly').remainingPercent, 85)

  // parsePersonaAntigravityQuota 单独验证
  const parsedDirect = parsePersonaAntigravityQuota({
    groups: [
      {
        name: 'Gemini Models',
        buckets: [{ window: '5h', remaining_fraction: 0.5, reset_time: '2026-12-28T16:00:00Z' }],
      },
    ],
  })
  assert.equal(parsedDirect.available, true)
  assert.equal(parsedDirect.windows[0].remainingPercent, 50)

  // 2. Hub 不可用时回退 CLI（默认超时放宽至 15_000ms 兼容 ~10s 慢查询）；若 `agy usage --json` 超时，立即返回 timeout，绝不二次调用 `agy usage`
  const cliArgsLog = []
  let capturedTimeout = 0
  const timeoutRes = await readAntigravityQuota({
    config: { baseUrl: 'http://127.0.0.1:18660', token: 'tok-test', remoteBlocked: false },
    fetchImpl: async () => {
      throw new Error('ECONNREFUSED')
    },
    runCommandImpl: async (cmd, args, timeoutMs) => {
      cliArgsLog.push([cmd, ...args].join(' '))
      capturedTimeout = timeoutMs
      return { ok: false, reason: 'timeout', stdout: '', stderr: '' }
    },
  })
  assert.equal(timeoutRes.available, false)
  assert.equal(timeoutRes.reason, 'timeout')
  assert.deepEqual(cliArgsLog, ['agy usage --json'], '首次 CLI 超时后不应再触发第二次 agy usage 双重超时')
  assert.equal(capturedTimeout, 15_000, 'CLI 默认超时应放宽至 15_000ms 以容纳本机 ~9.8s 的 agy usage 查询')
})

test('claude removal: 彻底移除 Claude 内置源/路由/引擎/看板，保留历史日志容错与安全规则', async () => {
  // 1. 内置额度源仅 antigravity / codex / dsh，恢复内置源也不会出现 claude
  const tmp = await mkdtemp(path.join(tmpdir(), 'dsh-no-claude-'))
  const configPath = path.join(tmp, 'quota-providers.json')
  const telemetryFile = path.join(tmp, 'telemetry.jsonl')
  const ledgerFile = path.join(tmp, 'ledger.json')

  try {
    await writeFile(configPath, JSON.stringify({ version: 1, erasedIds: ['claude', 'codex'], hideUnavailable: false, customProviders: [] }), 'utf8')
    const reg = createQuotaRegistry()
    const restoreClaude = await handleQuotaProvidersMutation({ action: 'add', id: 'claude' }, { registry: reg, configPath })
    assert.equal(restoreClaude.ok, false)
    assert.equal(restoreClaude.status, 400)

    const list = reg.listQuotaProviders({ version: 1, erasedIds: ['claude'], hideUnavailable: false, customProviders: [] })
    assert.deepEqual(list.builtinProviders.map((p) => p.id), ['antigravity', 'codex', 'dsh'])
    assert.equal(list.erasedBuiltins.length, 0)
    assert.ok(!list.erasedIds.includes('claude'))

    // 2. 路由检查：无 /quotas/claude/refresh，新增独立刷新路由
    const routes = new Map()
    const cleanups = []
    apply({
      effect(fn) {
        const d = fn()
        if (typeof d === 'function') cleanups.push(d)
      },
      inject(deps, fn) {
        if (deps.includes('connection')) {
          fn({
            get(name) {
              if (name !== 'connection') return undefined
              return {
                fetch: {
                  register(route) {
                    // 对齐 DSH HostConnectionService.assertFetchRoute 的精确路由段契约（禁止 :id 等非 [A-Za-z0-9_$.-] 字符）
                    assert.ok(route.path.startsWith('/api/'), `路由必须以 /api/ 开头: ${route.path}`)
                    for (const seg of route.path.slice('/api/'.length).split('/')) {
                      assert.ok(
                        seg.length > 0 && seg !== '.' && seg !== '..' && /^[A-Za-z0-9_$.-]+$/.test(seg),
                        `DSH exact Fetch route 禁止非法路径段 "${seg}" (${route.path})`,
                      )
                    }
                    routes.set(route.path, route)
                    return () => routes.delete(route.path)
                  },
                },
              }
            },
            effect(fn2) {
              const d = fn2()
              if (typeof d === 'function') cleanups.push(d)
            },
          })
        }
      },
    })
    try {
      assert.equal(routes.has('/api/dsh-persona-panel/quotas/claude/refresh'), false, '应彻底移除 claude 刷新路由')
      assert.ok(routes.has(QUOTAS_PATH))
      assert.ok(routes.has(QUOTA_REFRESH_PATH))
      assert.ok(routes.has(QUOTA_PROVIDERS_PATH))
      assert.ok(routes.has(TODOS_PATH))
      assert.equal(routes.size, 15, '全部 15 条精确路由均应合法注册且不触发 Cordis fiber 回滚')
    } finally {
      for (const c of cleanups) c()
    }

    // 3. 引擎与 attention 不含 claude
    assert.ok(!BUILTIN_ENGINES.some((e) => e.id === 'claude'))
    assert.ok(!LEGACY_SOURCE_IDS.includes('claude'))
    assert.equal(classifySource({ agent: 'claude' }), null)
    assert.equal(classifySource({ agent: 'claude-code' }), null)

    const attOffline = await getAttentionSnapshot({
      config: { baseUrl: 'http://127.0.0.1:18660', token: null, remoteBlocked: false },
    })
    assert.equal('claude' in attOffline.health.activeEngines, false)

    // 4. analytics 读取历史含 claude 的 JSONL 容错忽略不报错
    const now = Date.parse('2026-12-28T11:00:00+08:00')
    const lines = [
      JSON.stringify({ ts: now - 2000, source: 'claude', model: 'claude-sonnet-4', deltaTokens: 999, decodeMs: 2000, totalMs: 2500, ttftMs: 400 }),
      JSON.stringify({ ts: now - 1000, source: 'codex', model: 'gpt-5.2-codex', deltaTokens: 500, decodeMs: 2000, totalMs: 2500, ttftMs: 300 }),
    ]
    await writeFile(telemetryFile, `${lines.join('\n')}\n`, 'utf8')
    await writeFile(ledgerFile, '{}', 'utf8')
    clearAnalyticsCache()
    const report = await buildCrossEngineAnalytics('7d', { telemetryFile, ledgerFile, now })
    assert.equal(report.ok, true)
    assert.equal('claude' in report.summary.bySource, false)
    assert.equal(report.summary.totalTurns, 1)
    assert.equal(report.summary.totalOutputTokens, 500)
    assert.ok(!report.models.some((m) => m.source === 'claude'))
    assert.ok(!report.recentTurns.some((r) => r.source === 'claude'))

    // 5. 保留 .claude 安全黑名单与 CLAUDE.md 匹配
    assert.equal(isSensitivePath('/Users/test/.claude/settings.json', { homeDir: '/Users/test' }), true)
    const bootSrc = await readFile(path.join(ROOT_DIR, 'src', 'server', 'boot-inject.ts'), 'utf8')
    assert.match(bootSrc, /claude/i, '应保留 boot-inject.ts 的 CLAUDE.md 匹配')
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
})

test('sessions: isSessionStaleForArchive 排除「后台督办」内部助手与子会话', async () => {
  const now = Date.parse('2026-12-28T12:00:00Z')
  const tenDaysAgo = new Date(now - 10 * 86_400_000).toISOString()

  const supervisorRaw = {
    session_id: 'sup-1',
    assistant: true,
    title: '后台督办',
    status: 'idle',
    updated_at: tenDaysAgo,
  }
  const supervisorWithSuffix = {
    session_id: 'sup-2',
    assistant: true,
    title: '后台督办 · 巡检',
    status: 'idle',
    updated_at: tenDaysAgo,
  }
  const internalFlagNormalized = {
    id: 'sup-3',
    assistant: true,
    internalAssistant: true,
    title: '普通标题',
    status: 'idle',
    updatedAt: now - 10 * 86_400_000,
  }
  const subagentRaw = {
    session_id: 'sub-1',
    agent: 'codex',
    title: 'Subtask',
    is_subagent: true,
    status: 'idle',
    updated_at: tenDaysAgo,
  }
  const subagentNormalized = {
    id: 'sub-2',
    source: 'codex',
    isSubagent: true,
    title: 'Subtask 2',
    status: 'idle',
    updatedAt: now - 10 * 86_400_000,
  }
  const normalStale = {
    session_id: 'norm-1',
    agent: 'codex',
    title: '普通超期会话',
    status: 'idle',
    updated_at: tenDaysAgo,
  }

  assert.equal(isSessionStaleForArchive(supervisorRaw, 3, now), false, '「后台督办」不应被选入超期归档')
  assert.equal(isSessionStaleForArchive(supervisorWithSuffix, 3, now), false, '带后缀的「后台督办」不应被选入超期归档')
  assert.equal(isSessionStaleForArchive(internalFlagNormalized, 3, now), false, 'internalAssistant: true 不应被选入超期归档')
  assert.equal(isSessionStaleForArchive(subagentRaw, 3, now), false, 'is_subagent: true 不应被选入超期归档')
  assert.equal(isSessionStaleForArchive(subagentNormalized, 3, now), false, 'isSubagent: true 不应被选入超期归档')
  assert.equal(isSessionStaleForArchive(normalStale, 3, now), true, '普通超期空闲会话应正常被选入')

  const filtered = filterStaleSessions(
    [supervisorRaw, supervisorWithSuffix, subagentRaw, normalStale],
    3,
    now,
  )
  assert.deepEqual(filtered.map((s) => s.session_id), ['norm-1'])

  // 端到端验证 archiveStalePersonaSessions dryRun 同样不包含「后台督办」
  const dryRes = await archiveStalePersonaSessions({
    days: 3,
    dryRun: true,
    now,
    config: { baseUrl: 'http://127.0.0.1:18660', token: 'tok', remoteBlocked: false },
    fetchActive: async () => ({
      authenticated: true,
      rawList: [supervisorRaw, supervisorWithSuffix, subagentRaw, normalStale],
    }),
  })
  assert.equal(dryRes.ok, true)
  assert.equal(dryRes.matchedCount, 1)
  assert.deepEqual(dryRes.candidates.map((c) => c.id), ['norm-1'])
})

test('home UI: 挂载秒出缓存快照并按 provider 各自独立并发刷新，卡片互不阻塞且无 Claude 内置项', async () => {
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  assert.ok(!clientSrc.includes('/api/dsh-persona-panel/quotas/claude/refresh'), 'client.js 不应再包含 claude 刷新接口')
  assert.ok(!clientSrc.includes('refresh-claude-quota'), 'client.js 不应再包含 claude 刷新按钮')

  let registeredHomeComponent = null
  let currentComponent = null
  const states = []
  const refs = []
  const memos = []
  const effects = []
  let hookIdx = 0
  let renderTree = null

  function flushRender() {
    hookIdx = 0
    renderTree = currentComponent()
  }

  function runEffects() {
    while (effects.length > 0) {
      const fn = effects.shift()
      fn()
    }
  }

  const fakeReact = {
    Fragment: Symbol('Fragment'),
    memo: (c) => c,
    createElement(type, props, ...children) {
      return { type, props: props || {}, children: children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false) }
    },
    useState(init) {
      const i = hookIdx++
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init
      const setState = (val) => {
        states[i] = typeof val === 'function' ? val(states[i]) : val
        flushRender()
      }
      return [states[i], setState]
    },
    useRef(init) {
      const i = hookIdx++
      if (!(i in refs)) refs[i] = { current: init }
      return refs[i]
    },
    useMemo(fn) {
      const i = hookIdx++
      memos[i] = fn()
      return memos[i]
    },
    useCallback(fn) {
      return fn
    },
    useEffect(fn) {
      const i = hookIdx++
      if (!refs[`eff:${i}`]) {
        refs[`eff:${i}`] = true
        effects.push(fn)
      }
    },
  }

  function collectNodes(node, pred, out = []) {
    if (!node || typeof node !== 'object') return out
    if (pred(node)) out.push(node)
    if (Array.isArray(node.children)) {
      for (const ch of node.children) collectNodes(ch, pred, out)
    }
    return out
  }

  function extractText(node) {
    if (node === null || node === undefined || typeof node === 'boolean') return ''
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (Array.isArray(node)) return node.map(extractText).join(' ')
    if (typeof node === 'object') return extractText(node.children || [])
    return ''
  }

  let releaseSlowAgy
  const slowAgyPromise = new Promise((resolve) => { releaseSlowAgy = resolve })
  const fetchUrls = []

  const fakeFetch = async (url, init = {}) => {
    const urlStr = String(url)
    const method = String(init?.method || 'GET').toUpperCase()
    const bodyObj = init?.body ? JSON.parse(String(init.body)) : null
    if (urlStr === '/api/dsh-persona-panel/quotas/refresh' && method === 'POST') {
      fetchUrls.push(`POST:${urlStr}:${bodyObj?.provider || ''}`)
    } else {
      fetchUrls.push(urlStr)
    }
    if (urlStr === '/api/dsh-persona-panel/quotas') {
      return new Response(
        JSON.stringify({
          ok: true,
          generatedAt: Date.parse('2026-12-28T10:00:00Z'),
          hideUnavailable: false,
          erasedIds: [],
          anyAvailable: true,
          providers: [
            {
              id: 'antigravity',
              provider: 'antigravity',
              label: 'Google Antigravity',
              kind: 'windows',
              available: true,
              cached: true,
              updatedAt: Date.parse('2026-12-28T10:00:00Z'),
              windows: [{ group: 'Gemini Models', id: 'five-hour', remainingPercent: 50, resetsAt: '2026-12-28T16:00:00Z' }],
            },
            {
              id: 'codex',
              provider: 'codex',
              label: 'OpenAI Codex',
              kind: 'windows',
              available: true,
              cached: true,
              updatedAt: Date.parse('2026-12-28T10:00:00Z'),
              windows: [{ id: 'primary', remainingPercent: 70, windowDurationMins: 300 }],
            },
            {
              id: 'dsh',
              provider: 'dsh',
              label: 'DeepSeek API',
              kind: 'money',
              available: true,
              cached: true,
              currency: 'CNY',
              total: 50,
              updatedAt: Date.parse('2026-12-28T10:00:00Z'),
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    if (urlStr === '/api/dsh-persona-panel/quotas/refresh' && bodyObj?.provider === 'dsh') {
      return new Response(
        JSON.stringify({
          ok: true,
          status: 200,
          providerId: 'dsh',
          quota: {
            id: 'dsh',
            provider: 'dsh',
            kind: 'money',
            available: true,
            currency: 'CNY',
            total: 99.5,
            updatedAt: Date.parse('2026-12-28T11:10:00Z'),
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    if (urlStr === '/api/dsh-persona-panel/quotas/refresh' && bodyObj?.provider === 'codex') {
      return new Response(
        JSON.stringify({
          ok: true,
          status: 200,
          providerId: 'codex',
          quota: {
            id: 'codex',
            provider: 'codex',
            kind: 'windows',
            available: true,
            plan: 'pro',
            windows: [{ id: 'primary', remainingPercent: 85, windowDurationMins: 300 }],
            updatedAt: Date.parse('2026-12-28T11:11:00Z'),
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    if (urlStr === '/api/dsh-persona-panel/quotas/refresh' && bodyObj?.provider === 'antigravity') {
      await slowAgyPromise
      return new Response(
        JSON.stringify({
          ok: true,
          status: 200,
          providerId: 'antigravity',
          quota: {
            id: 'antigravity',
            provider: 'antigravity',
            kind: 'windows',
            source: 'HUB',
            available: true,
            windows: [{ group: 'Gemini Models', id: 'five-hour', remainingPercent: 92, resetsAt: '2026-12-28T16:00:00Z' }],
            updatedAt: Date.parse('2026-12-28T11:12:00Z'),
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } })
  }

  let loadedModule = null
  const sandbox = {
    React: fakeReact,
    fetch: fakeFetch,
    URL,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    Promise,
    RegExp,
    JSON,
    console,
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    document: {
      visibilityState: 'visible',
      head: { appendChild() {} },
      getElementById: () => null,
      createElement: () => ({ id: '', textContent: '' }),
      addEventListener() {},
      removeEventListener() {},
    },
    window: {
      localStorage: { getItem: () => null, setItem() {} },
      addEventListener() {},
      removeEventListener() {},
      setTimeout: () => 1,
      clearTimeout: () => {},
      setInterval: () => 1,
      clearInterval: () => {},
      __ModuleLoader__: {
        load(def) {
          loadedModule = def
        },
      },
    },
  }
  sandbox.globalThis = sandbox

  vm.runInNewContext(clientSrc, sandbox)
  assert.equal(typeof loadedModule?.factory, 'function')
  const plugin = loadedModule.factory((id) => {
    if (id === 'react') return fakeReact
    throw new Error(`Unexpected require: ${id}`)
  })

  const localeMap = {}
  const fakeCtx = {
    locale: {
      register(ns, dicts) {
        for (const [lang, dict] of Object.entries(dicts || {})) {
          localeMap[`${lang}:${ns}`] = dict
        }
      },
      bind(ns) {
        return (k) => localeMap[`zh:${ns}`]?.[k] ?? k
      },
    },
    slots: {
      entries: () => [],
      register: () => () => {},
      inject() {},
    },
    layout: { selectPanel() {} },
    effect(fn) { fn() },
    inject(deps, cb) {
      if (Array.isArray(deps) && deps.includes('homeWidgets')) {
        cb({
          get: () => ({
            register: (spec) => {
              if (spec?.typeId === 'dsh-persona-panel:command-center' && typeof spec.Content === 'function') {
                registeredHomeComponent = spec.Content
              }
              return () => {}
            },
          }),
          effect: (fn) => fn(),
        })
      }
    },
    get() { return null },
  }
  plugin.apply(fakeCtx)
  assert.equal(typeof registeredHomeComponent, 'function')

  const expand = (node) => {
    if (!node || typeof node !== 'object') return node
    if (typeof node.type === 'function') return expand(node.type({ ...node.props, children: node.children }))
    return { ...node, children: Array.isArray(node.children) ? node.children.map(expand) : [] }
  }
  currentComponent = () => expand(registeredHomeComponent({}))
  flushRender()
  runEffects()

  // 等待微任务让快照 + dsh/codex 独立刷新完成，此时 antigravity 仍在慢刷新中
  await new Promise((r) => setTimeout(r, 30))

  assert.ok(fetchUrls.includes('/api/dsh-persona-panel/quotas'), '挂载应先秒查持久化快照')
  assert.ok(fetchUrls.includes('POST:/api/dsh-persona-panel/quotas/refresh:dsh'), '应通过 POST 刷新端点独立刷新 dsh')
  assert.ok(fetchUrls.includes('POST:/api/dsh-persona-panel/quotas/refresh:codex'), '应通过 POST 刷新端点独立刷新 codex')
  assert.ok(fetchUrls.includes('POST:/api/dsh-persona-panel/quotas/refresh:antigravity'), '应通过 POST 刷新端点独立刷新 antigravity')

  const cardsMid = collectNodes(renderTree, (n) => n.type === 'article' && String(n.props?.className || '').includes('dsh-home-quota-card'))
  assert.deepEqual(cardsMid.map((c) => c.props['data-provider']), ['antigravity', 'codex', 'dsh'])

  // dsh 与 codex 已先更新，antigravity 仍展示缓存 50% 且带单卡 refreshing 状态
  const dshCard = cardsMid.find((c) => c.props['data-provider'] === 'dsh')
  const codexCard = cardsMid.find((c) => c.props['data-provider'] === 'codex')
  const agyCardMid = cardsMid.find((c) => c.props['data-provider'] === 'antigravity')
  assert.ok(extractText(dshCard).includes('99.5'), 'dsh 卡片应先完成更新')
  assert.ok(extractText(codexCard).includes('85%'), 'codex 卡片应先完成更新')
  assert.equal(agyCardMid.props['data-refreshing'], 'true', 'antigravity 卡片应独立展示刷新中状态')
  assert.ok(extractText(agyCardMid).includes('50%'), 'antigravity 刷新期间仍展示缓存快照 50%')

  // 放行 antigravity 慢请求后，antigravity 卡片独立更新到 92%
  releaseSlowAgy()
  await new Promise((r) => setTimeout(r, 30))
  const cardsDone = collectNodes(renderTree, (n) => n.type === 'article' && String(n.props?.className || '').includes('dsh-home-quota-card'))
  const agyCardDone = cardsDone.find((c) => c.props['data-provider'] === 'antigravity')
  assert.equal(agyCardDone.props['data-refreshing'], 'false')
  assert.ok(extractText(agyCardDone).includes('92%'), 'antigravity 刷新完成后应更新到 92%')
})
