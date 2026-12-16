import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import vm from 'node:vm'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'

import {
  apply,
  buildCrossEngineAnalytics,
  CLAUDE_QUOTA_REFRESH_PATH,
  classifySource,
  clearAnalyticsCache,
  clearQuotasCache,
  createQuotaRegistry,
  createTelemetryTracker,
  extractSendTarget,
  getQuotasSnapshot,
  parsePersonaClaudeQuota,
  readClaudeQuota,
  readClaudeQuotaCache,
  refreshClaudeQuota,
  resetClaudeRefreshCooldown,
  validateCustomHttpProvider,
  validateSanitizedClaudeQuotaPayload,
} from '../index.mjs'

const ROOT_DIR = path.resolve(process.cwd())

test('claude quota: parsePersonaClaudeQuota 解析 Persona Hub usage/accounts 与 launcher/quota 结构且不泄露隐私', () => {
  // 1. Persona Hub /api/v1/usage accounts + UsageWindow 结构（含非 Claude 账号与敏感邮箱字段）
  const usagePayload = {
    accounts: [
      {
        agent: 'codex',
        plan: 'pro',
        windows: [
          { label: '5h', window_minutes: 300, used_percent: 95, resets_at: '2026-12-15T06:00:00Z' },
        ],
      },
      {
        agent: 'claude',
        email: 'secret-user@example.com',
        account_name: 'Private Account',
        plan_type: 'max',
        windows: [
          { label: '7d', window_minutes: 10080, used_percent: 38.4, resets_at: '2026-12-20T00:00:00Z' },
          { label: '5h', window_minutes: 300, used_percent: 22.2, resets_at: '2026-12-15T08:00:00Z' },
        ],
      },
    ],
  }
  const parsedUsage = parsePersonaClaudeQuota(usagePayload)
  assert.equal(parsedUsage.available, true)
  assert.equal(parsedUsage.provider, 'claude')
  assert.equal(parsedUsage.kind, 'windows')
  assert.equal(parsedUsage.plan, 'max')
  assert.deepEqual(parsedUsage.windows, [
    {
      id: 'five-hour',
      usedPercent: 22,
      remainingPercent: 78,
      windowDurationMins: 300,
      resetsAt: '2026-12-15T08:00:00Z',
    },
    {
      id: 'weekly',
      usedPercent: 38,
      remainingPercent: 62,
      windowDurationMins: 10080,
      resetsAt: '2026-12-20T00:00:00Z',
    },
  ])
  const serialized = JSON.stringify(parsedUsage)
  assert.ok(!serialized.includes('secret-user@example.com'), '严禁泄露账号邮箱')
  assert.ok(!serialized.includes('Private Account'), '严禁泄露账号名')

  // 2. Persona Hub /api/v1/launchers/claude/quota?machine=claude-vm 结构（budget + pools + used_ratio）
  const launcherQuotaPayload = {
    quota: {
      plan: 'user@should-be-dropped.com',
      budget: [
        { kind: '5h', scope: 'account', used_ratio: 0.15, resets_at: '2026-12-15T09:00:00Z' },
      ],
      pools: [
        {
          windows: [
            { kind: '7d', scope: 'account', used_ratio: 0.64, resets_at: '2026-12-21T00:00:00Z' },
          ],
          models: [
            {
              name: 'Sonnet',
              windows: [
                { kind: 'weekly', used_ratio: 0.12, resets_at: '2026-12-21T00:00:00Z' },
              ],
            },
          ],
        },
      ],
    },
  }
  const parsedLauncher = parsePersonaClaudeQuota(launcherQuotaPayload, { assumeClaude: true })
  assert.equal(parsedLauncher.available, true)
  assert.equal(parsedLauncher.plan, undefined, '含 @ 的 plan 值应被脱敏丢弃')
  assert.equal(parsedLauncher.windows.length, 3)
  assert.equal(parsedLauncher.windows[0].id, 'five-hour')
  assert.equal(parsedLauncher.windows[0].remainingPercent, 85)
  assert.equal(parsedLauncher.windows[1].id, 'weekly')
  assert.equal(parsedLauncher.windows[1].remainingPercent, 36)
  assert.equal(parsedLauncher.windows[2].group, 'Sonnet')
  assert.equal(parsedLauncher.windows[2].remainingPercent, 88)

  // 3. 空或非法响应优雅降级
  assert.equal(parsePersonaClaudeQuota(null).available, false)
  assert.equal(parsePersonaClaudeQuota({ accounts: [{ agent: 'codex', windows: [] }] }).available, false)
})

test('claude quota: readClaudeQuota 零外网请求、优先 /usage 并支持 claude-vm 回退与优雅降级', async () => {
  const cfg = {
    protocol: 'http:',
    host: '127.0.0.1',
    port: 18660,
    baseUrl: 'http://127.0.0.1:18660',
    token: 'test-local-hub-token',
    remoteBlocked: false,
  }

  // 1. 主路径 /api/v1/usage 一次本地请求命中
  const primaryCalls = []
  const primaryRes = await readClaudeQuota({
    config: cfg,
    fetchImpl: async (url, init) => {
      primaryCalls.push({ url, auth: init?.headers?.authorization, client: init?.headers?.['x-persona-client'] })
      assert.ok(String(url).startsWith('http://127.0.0.1:18660/api/v1/'), '只允许访问本地 Persona Hub')
      return new Response(JSON.stringify({
        accounts: [
          {
            agent: 'claude',
            plan: 'max',
            windows: [
              { label: '5h', window_minutes: 300, used_percent: 30, resets_at: '2026-12-15T10:00:00Z' },
              { label: '7d', window_minutes: 10080, used_percent: 55, resets_at: '2026-12-20T00:00:00Z' },
            ],
          },
        ],
      }), { status: 200 })
    },
  })
  assert.equal(primaryRes.available, true)
  assert.equal(primaryRes.windows.length, 2)
  assert.equal(primaryCalls.length, 1)
  assert.equal(primaryCalls[0].url, 'http://127.0.0.1:18660/api/v1/usage')
  assert.equal(primaryCalls[0].client, 'web/1')
  assert.ok(!JSON.stringify(primaryRes).includes('test-local-hub-token'), '严禁在结果中泄露 Hub Token')

  // 2. /usage 无 Claude 窗口时，回退枚举在线机器并优先探测 claude-vm 的 launcher/quota
  const fallbackUrls = []
  const fallbackRes = await readClaudeQuota({
    config: cfg,
    fetchImpl: async (url) => {
      const pathname = new URL(url).pathname
      fallbackUrls.push(pathname + new URL(url).search)
      assert.ok(String(url).startsWith('http://127.0.0.1:18660/api/v1/'), '回退请求也只允许访问本地 Persona Hub')
      if (pathname === '/api/v1/usage') return new Response(JSON.stringify({ accounts: [] }), { status: 200 })
      if (pathname === '/api/v1/machines') {
        return new Response(JSON.stringify({
          machines: [
            { id: 'mac', online: true },
            { id: 'claude-vm', online: true },
          ],
        }), { status: 200 })
      }
      if (pathname === '/api/v1/machines/claude-vm/usage') return new Response(JSON.stringify({}), { status: 200 })
      if (pathname === '/api/v1/machines/claude-vm/launchers') {
        return new Response(JSON.stringify({ launchers: [{ name: 'claude', agent: 'claude' }] }), { status: 200 })
      }
      if (pathname === '/api/v1/launchers/claude/quota') {
        return new Response(JSON.stringify({
          quota: {
            budget: [
              { kind: 'five_hour', used_ratio: 0.4, resets_at: '2026-12-15T11:00:00Z' },
              { kind: 'seven_day', used_ratio: 0.7, resets_at: '2026-12-21T00:00:00Z' },
            ],
          },
        }), { status: 200 })
      }
      return new Response('{}', { status: 404 })
    },
  })
  assert.equal(fallbackRes.available, true)
  assert.equal(fallbackRes.windows[0].remainingPercent, 60)
  assert.equal(fallbackRes.windows[1].remainingPercent, 30)
  assert.ok(fallbackUrls.includes('/api/v1/launchers/claude/quota?machine=claude-vm'))
  assert.ok(!fallbackUrls.some((u) => u.includes('/machines/mac/')), '应优先查询 claude-vm 并在命中后立即返回')

  // 3. 各种不可用场景优雅降级（显式禁用本地缓存以隔离宿主机环境）
  const noToken = await readClaudeQuota({ config: { ...cfg, token: null }, cachePath: null })
  assert.deepEqual(noToken, { available: false, provider: 'claude', reason: 'not-configured' })

  const blocked = await readClaudeQuota({ config: { ...cfg, remoteBlocked: true }, cachePath: null })
  assert.deepEqual(blocked, { available: false, provider: 'claude', reason: 'unreachable' })

  const timedOut = await readClaudeQuota({
    config: cfg,
    cachePath: null,
    fetchImpl: async () => {
      const err = new Error('timed out')
      err.name = 'TimeoutError'
      throw err
    },
  })
  assert.deepEqual(timedOut, { available: false, provider: 'claude', reason: 'timeout' })
})

test('claude quota cache: 常规 readClaudeQuota 在 Hub 不可用时读取本地缓存且绝不触发 pvm exec', async () => {
  const tmpDir = await mkdtemp(path.join(tmpdir(), 'dsh-claude-cache-'))
  const cachePath = path.join(tmpDir, 'claude-quota.json')
  const fixedTs = Date.parse('2026-12-15T09:30:00Z')
  try {
    // 1. 尚无缓存时返回不可用
    const missing = await readClaudeQuota({
      config: {
        protocol: 'http:',
        host: '127.0.0.1',
        port: 18660,
        baseUrl: 'http://127.0.0.1:18660',
        token: null,
        remoteBlocked: false,
      },
      cachePath,
    })
    assert.equal(missing.available, false)
    assert.equal(missing.reason, 'not-configured')

    // 2. 写入脱敏缓存文件后，Hub 不可用时通过 parsePersonaClaudeQuota 解析 5h/7d/Sonnet/Opus 并透传 VM + updatedAt
    await writeFile(cachePath, JSON.stringify({
      ok: true,
      plan: 'max',
      updatedAt: fixedTs,
      five_hour: { utilization: 25, resets_at: '2026-12-15T14:00:00Z' },
      seven_day: { utilization: 40, resets_at: '2026-12-20T00:00:00Z' },
      seven_day_sonnet: { utilization: 15, resets_at: '2026-12-20T00:00:00Z' },
      seven_day_opus: { utilization: 60, resets_at: '2026-12-20T00:00:00Z' },
    }), 'utf8')

    let fetchCount = 0
    const fromCache = await readClaudeQuota({
      config: {
        protocol: 'http:',
        host: '127.0.0.1',
        port: 18660,
        baseUrl: 'http://127.0.0.1:18660',
        token: 'local-token',
        remoteBlocked: false,
      },
      cachePath,
      fetchImpl: async () => {
        fetchCount += 1
        return new Response('{}', { status: 503 })
      },
    })
    assert.ok(fetchCount >= 1, 'Hub 可配置时先尝试本地 Hub 查询')
    assert.equal(fromCache.available, true)
    assert.equal(fromCache.source, 'VM')
    assert.equal(fromCache.updatedAt, fixedTs)
    assert.equal(fromCache.plan, 'max')
    assert.equal(fromCache.windows.length, 4)
    assert.equal(fromCache.windows[0].id, 'five-hour')
    assert.equal(fromCache.windows[0].remainingPercent, 75)
    assert.equal(fromCache.windows[1].id, 'weekly')
    assert.equal(fromCache.windows[1].remainingPercent, 60)
    assert.ok(fromCache.windows.some((w) => w.group === 'Sonnet' && w.remainingPercent === 85))
    assert.ok(fromCache.windows.some((w) => w.group === 'Opus' && w.remainingPercent === 40))

    // 3. 支持环境变量覆盖路径
    const prevEnv = process.env.DSH_PERSONA_CLAUDE_QUOTA_CACHE_FILE
    process.env.DSH_PERSONA_CLAUDE_QUOTA_CACHE_FILE = cachePath
    try {
      const viaEnv = await readClaudeQuotaCache()
      assert.equal(viaEnv?.available, true)
      assert.equal(viaEnv?.source, 'VM')
    } finally {
      if (prevEnv === undefined) delete process.env.DSH_PERSONA_CLAUDE_QUOTA_CACHE_FILE
      else process.env.DSH_PERSONA_CLAUDE_QUOTA_CACHE_FILE = prevEnv
    }

    // 4. 含 token 字样的异常缓存文件必须被拒绝
    await writeFile(cachePath, JSON.stringify({
      ok: true,
      access_token: 'leaked-secret',
      five_hour: { utilization: 10 },
    }), 'utf8')
    const rejected = await readClaudeQuota({
      config: {
        protocol: 'http:',
        host: '127.0.0.1',
        port: 18660,
        baseUrl: 'http://127.0.0.1:18660',
        token: null,
        remoteBlocked: false,
      },
      cachePath,
    })
    assert.equal(rejected.available, false)
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test('claude quota refresh: 手动刷新写入 0600 缓存、60s 冷却拦截、安全校验与离线兜底', async () => {
  const tmpDir = await mkdtemp(path.join(tmpdir(), 'dsh-claude-refresh-'))
  const cachePath = path.join(tmpDir, 'nested', 'claude-quota.json')
  resetClaudeRefreshCooldown()
  clearQuotasCache()
  try {
    const calls = []
    const t0 = 1_765_800_000_000

    // 1. 首次手动刷新：调用 pvm exec claude-vm su - dev -c '/home/dev/.local/bin/claude-quota-fetch.sh'（20s 超时）
    const first = await refreshClaudeQuota({
      cachePath,
      now: t0,
      pvmPath: '/fake/home/.local/bin/pvm',
      runCommandImpl: async (cmd, args, timeoutMs) => {
        calls.push({ cmd, args, timeoutMs })
        return {
          ok: true,
          stdout: JSON.stringify({
            ok: true,
            plan: 'max',
            five_hour: { utilization: 18, resets_at: '2026-12-15T15:00:00Z' },
            seven_day: { utilization: 32, resets_at: '2026-12-21T00:00:00Z' },
          }),
          stderr: '',
        }
      },
    })
    assert.equal(first.ok, true)
    assert.equal(first.cached, false)
    assert.equal(first.updatedAt, t0)
    assert.equal(first.quota.available, true)
    assert.equal(first.quota.source, 'VM')
    assert.equal(first.quota.windows[0].remainingPercent, 82)
    assert.equal(first.quota.windows[1].remainingPercent, 68)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].cmd, '/fake/home/.local/bin/pvm')
    assert.deepEqual(calls[0].args, ['exec', 'claude-vm', 'su', '-', 'dev', '-c', '/home/dev/.local/bin/claude-quota-fetch.sh'])
    assert.equal(calls[0].timeoutMs, 20_000)

    // 检查缓存文件权限为 0600
    const st = await stat(cachePath)
    assert.equal(st.mode & 0o777, 0o600, '缓存文件权限必须为 0600')

    // 2. 60 秒冷却期内再次调用：绝不触发 pvm exec，直接返回缓存 + cooldownRemainingSec
    const duringCooldown = await refreshClaudeQuota({
      cachePath,
      now: t0 + 15_000,
      runCommandImpl: async () => {
        throw new Error('冷却期内严禁执行 pvm exec')
      },
    })
    assert.equal(duringCooldown.ok, true)
    assert.equal(duringCooldown.cached, true)
    assert.equal(duringCooldown.cooldownRemainingSec, 45)
    assert.equal(duringCooldown.updatedAt, t0)
    assert.equal(duringCooldown.quota.available, true)
    assert.equal(duringCooldown.quota.windows[0].remainingPercent, 82)
    assert.equal(calls.length, 1)

    // 3. 冷却外但输出包含 token 敏感字样：拒绝写入并保留旧缓存
    const leakCheck = validateSanitizedClaudeQuotaPayload(JSON.stringify({
      ok: true,
      token: 'sk-ant-secret',
      five_hour: { utilization: 10 },
    }))
    assert.equal(leakCheck.ok, false)

    const leaked = await refreshClaudeQuota({
      cachePath,
      now: t0 + 65_000,
      runCommandImpl: async () => ({
        ok: true,
        stdout: JSON.stringify({ ok: true, oauth_token: 'leaked', five_hour: { utilization: 99 } }),
        stderr: '',
      }),
    })
    assert.equal(leaked.ok, false)
    assert.equal(leaked.reason, 'bad-response')
    assert.equal(leaked.quota.available, true, '异常输出应保留既有缓存兜底')
    assert.equal(leaked.quota.windows[0].remainingPercent, 82)

    // 4. VM 离线 / 命令失败：返回 ok: false 并保留既有缓存
    const offline = await refreshClaudeQuota({
      cachePath,
      now: t0 + 70_000,
      runCommandImpl: async () => ({
        ok: false,
        reason: 'command-failed',
        stdout: '',
        stderr: 'vm not running',
      }),
    })
    assert.equal(offline.ok, false)
    assert.equal(offline.reason, 'command-failed')
    assert.equal(offline.quota.available, true)
    assert.equal(offline.quota.windows[0].remainingPercent, 82)

    // 5. 校验 index.mjs 注册 POST /api/dsh-persona-panel/quotas/claude/refresh 并强制写安全校验
    const routes = new Map()
    const cleanups = []
    apply({
      effect(fn) {
        const dispose = fn()
        if (typeof dispose === 'function') cleanups.push(dispose)
      },
      inject(deps, cb) {
        if (deps.includes('connection')) {
          cb({
            effect(fn) {
              const dispose = fn()
              if (typeof dispose === 'function') cleanups.push(dispose)
            },
            get(name) {
              if (name !== 'connection') return undefined
              return {
                fetch: {
                  register(route) {
                    routes.set(route.path, route)
                    return () => routes.delete(route.path)
                  },
                },
              }
            },
          })
        }
      },
      get() { return undefined },
    })
    try {
      const refreshRoute = routes.get(CLAUDE_QUOTA_REFRESH_PATH)
      assert.ok(refreshRoute, '应注册 POST /api/dsh-persona-panel/quotas/claude/refresh 路由')
      assert.deepEqual(refreshRoute.methods, ['POST'])

      const badContentType = await refreshRoute.fetch(
        new Request(`http://127.0.0.1:3000${CLAUDE_QUOTA_REFRESH_PATH}`, { method: 'POST' }),
      )
      assert.equal(badContentType.status, 415)

      const crossSite = await refreshRoute.fetch(
        new Request(`http://127.0.0.1:3000${CLAUDE_QUOTA_REFRESH_PATH}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'sec-fetch-site': 'cross-site',
          },
          body: '{}',
        }),
      )
      assert.equal(crossSite.status, 403)
    } finally {
      for (const dispose of cleanups) dispose()
    }
  } finally {
    resetClaudeRefreshCooldown()
    clearQuotasCache()
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test('claude quota: QuotaProviderRegistry 支持 erase/restore、保留 ID 校验与容差隔离', async () => {
  clearQuotasCache()
  const reg = createQuotaRegistry({ onChange: clearQuotasCache })
  assert.equal(reg.hasBuiltin('claude'), true)
  assert.deepEqual(reg.listQuotaProviders().activeProviders.map((p) => p.id), ['antigravity', 'codex', 'claude', 'dsh'])

  // 保留内置 ID 禁止被自定义 HTTP 覆盖
  const customCheck = validateCustomHttpProvider({
    id: 'claude',
    label: 'Fake Claude',
    displayMode: 'percent',
    url: 'https://example.com/quota',
    valuePath: 'remaining',
  })
  assert.equal(customCheck.ok, false)

  // erase & restore
  assert.equal(reg.eraseQuotaProvider('claude'), true)
  const erasedSnap = await getQuotasSnapshot({
    registry: reg,
    configPath: null,
    bypassCache: true,
    readAntigravity: async () => ({ available: false, provider: 'antigravity', reason: 'not-installed' }),
    readCodex: async () => ({ available: false, provider: 'codex', reason: 'not-installed' }),
    readDsh: async () => ({ available: true, provider: 'dsh', kind: 'money', currency: 'CNY', total: 50 }),
  })
  assert.equal(erasedSnap.claude.available, false)
  assert.equal(erasedSnap.claude.reason, 'erased')
  assert.equal(erasedSnap.claude.erased, true)

  assert.equal(reg.restoreQuotaProvider('claude'), true)

  // 容差隔离：readClaude 抛错不影响其他内置源
  const isolatedSnap = await getQuotasSnapshot({
    registry: reg,
    configPath: null,
    bypassCache: true,
    readAntigravity: async () => ({ available: false, provider: 'antigravity', reason: 'not-installed' }),
    readCodex: async () => ({ available: false, provider: 'codex', reason: 'not-installed' }),
    readClaude: async () => { throw new Error('hub socket closed') },
    readDsh: async () => ({ available: true, provider: 'dsh', kind: 'money', currency: 'CNY', total: 66 }),
    logger: () => {},
  })
  assert.equal(isolatedSnap.claude.available, false)
  assert.equal(isolatedSnap.claude.reason, 'unreachable')
  assert.equal(isolatedSnap.dsh.available, true)
  assert.equal(isolatedSnap.dsh.total, 66)
})

test('claude-vm telemetry & analytics: 完整采集远端机器 Claude 会话 TTFT/tok/s/tokens 并归桶统计', async () => {
  // 1. 识别 agent_type=claude 与发送目标（含 queue/send-now）
  assert.equal(classifySource({ agent_type: 'claude' }), 'claude')
  assert.deepEqual(
    extractSendTarget('POST', '/api/v1/sessions/claude-vm/sess-vm-1/messages'),
    { kind: 'session', sessionId: 'sess-vm-1' },
  )
  assert.deepEqual(
    extractSendTarget('POST', '/api/v1/sessions/claude-vm/sess-vm-1/queue/send-now'),
    { kind: 'session', sessionId: 'sess-vm-1' },
  )

  const tmpDir = await mkdtemp(path.join(tmpdir(), 'dsh-claude-vm-tel-'))
  const telemetryFile = path.join(tmpDir, 'telemetry.jsonl')
  const ledgerFile = path.join(tmpDir, 'missing-ledger.json')
  try {
    const tracker = createTelemetryTracker({ telemetryFile })
    const t0 = Date.now() - 10_000

    // 远端 claude-vm 会话进入 working -> 首 token 到达 -> 完成落盘
    tracker.ingestRawSessions([
      {
        id: 'sess-vm-1',
        machineId: 'claude-vm',
        agent_type: 'claude',
        title: 'Remote Claude Task',
        model: 'claude-opus-5-5',
        status: 'working',
        output_tokens: 100,
        context_tokens: 40000,
        context_window: 1000000,
        last_text: 'initial',
        state_since: new Date(t0).toISOString(),
      },
    ], t0 + 100)

    tracker.ingestRawSessions([
      {
        id: 'sess-vm-1',
        machineId: 'claude-vm',
        agent_type: 'claude',
        title: 'Remote Claude Task',
        model: 'claude-opus-5-5',
        status: 'working',
        output_tokens: 260,
        context_tokens: 45000,
        context_window: 1000000,
        last_text: 'streaming reply...',
      },
    ], t0 + 1600)

    tracker.ingestRawSessions([
      {
        id: 'sess-vm-1',
        machineId: 'claude-vm',
        agent_type: 'claude',
        title: 'Remote Claude Task',
        model: 'claude-opus-5-5',
        status: 'idle',
        output_tokens: 500,
        context_tokens: 50000,
        context_window: 1000000,
        last_text: 'final reply',
      },
    ], t0 + 5600)

    await tracker.flushPersisted()

    const routeTel = await tracker.getRouteTelemetry('/s/claude-vm/sess-vm-1')
    assert.equal(routeTel.hasSession, true)
    assert.equal(routeTel.machineId, 'claude-vm')
    assert.equal(routeTel.source, 'claude')
    assert.equal(routeTel.model, 'claude-opus-5-5')
    assert.equal(routeTel.outputTokens, 500)
    assert.equal(routeTel.turn?.ttftMs, 1600)
    assert.equal(routeTel.turn?.deltaTokens, 400)
    assert.equal(routeTel.turn?.tokPerSec, 100)

    clearAnalyticsCache()
    const analytics = await buildCrossEngineAnalytics('7d', { telemetryFile, ledgerFile, now: t0 + 10_000 })
    assert.equal(analytics.summary.bySource.claude.turns, 1)
    assert.equal(analytics.summary.bySource.claude.outputTokens, 400)
    const claudeModel = analytics.models.find((m) => m.source === 'claude' && m.model === 'claude-opus-5-5')
    assert.ok(claudeModel, 'models 应包含 claude-opus-5-5 行')
    assert.equal(claudeModel.avgTtftMs, 1600)
    assert.equal(claudeModel.avgTokPerSec, 100)
    assert.equal(claudeModel.totalOutputTokens, 400)
    assert.equal(analytics.daily[0].claudeTokens, 400)
    assert.equal(analytics.daily[0].tokensBySource.claude, 400)
    assert.equal(analytics.recentTurns[0].machineId, 'claude-vm')
    assert.equal(analytics.recentTurns[0].source, 'claude')

    tracker.close()
  } finally {
    clearAnalyticsCache()
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test('claude quota UI: client.js 渲染内置 claude 额度卡片（5 小时 / 每周、HUB/Plan 徽标与中英双语）', async () => {
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  let loadedModule = null
  const h = (type, props, ...children) => ({ type, props: props || {}, children: children.flat() })
  const fakeReact = {
    createElement: h,
    Fragment: Symbol.for('react.fragment'),
    memo: (c) => c,
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
    useRef: (init) => ({ current: init }),
  }
  const registeredLocales = {}
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(spec) {
          loadedModule = spec
        },
      },
      localStorage: { getItem: () => null, setItem: () => {} },
      location: { origin: 'http://127.0.0.1:3000' },
      setTimeout: () => 0,
      clearTimeout: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    document: {
      head: { appendChild: () => {} },
      getElementById: () => null,
      createElement: () => ({ id: '', textContent: '' }),
      querySelector: () => null,
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    navigator: { language: 'zh-CN' },
    React: fakeReact,
    URL,
    Date,
    Math,
    Number,
    String,
    Array,
    Object,
    Set,
    Map,
    JSON,
    console,
  }
  vm.runInNewContext(clientSrc, sandbox)
  assert.ok(loadedModule && typeof loadedModule.factory === 'function', 'client.js 应通过 __ModuleLoader__.load 注册')
  const mod = loadedModule.factory((id) => {
    if (id === 'react') return fakeReact
    throw new Error(`Unexpected require: ${id}`)
  })
  const registeredWidgets = []
  mod.apply({
    effect(fn) {
      if (typeof fn === 'function') fn()
    },
    locale: {
      register(_ns, dicts) {
        Object.assign(registeredLocales, dicts)
      },
      bind() {
        return (k) => registeredLocales.zh?.[k] || k
      },
    },
    layout: { selectPanel() {} },
    slots: {
      entries: () => [],
      inject() {},
      register() {
        return () => {}
      },
    },
    inject(deps, cb) {
      if (deps.includes('homeWidgets')) {
        cb({
          get: () => ({
            register(spec) {
              registeredWidgets.push(spec)
              return () => {}
            },
          }),
          effect(fn) {
            fn()
          },
        })
      }
    },
  })
  const commandWidget = registeredWidgets.find((w) => w.typeId === 'dsh-persona-panel:command-center')
  assert.ok(commandWidget && typeof commandWidget.Content === 'function', '应注册 command-center widget')
  assert.equal(registeredLocales.zh?.['home.quotaClaude'], 'Claude')
  assert.equal(registeredLocales.en?.['home.quotaClaude'], 'Claude')

  const expandTree = (node) => {
    if (node === null || node === undefined || typeof node === 'boolean') return null
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (Array.isArray(node)) return node.map(expandTree)
    if (typeof node.type === 'function') return expandTree(node.type({ ...node.props, children: node.children }))
    return { type: node.type, props: node.props || {}, children: (node.children || []).map(expandTree) }
  }
  const collectNodes = (node, pred, acc = []) => {
    if (!node || typeof node !== 'object') return acc
    if (Array.isArray(node)) {
      for (const ch of node) collectNodes(ch, pred, acc)
      return acc
    }
    if (pred(node)) acc.push(node)
    for (const ch of node.children || []) collectNodes(ch, pred, acc)
    return acc
  }
  const extractText = (node) => {
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (Array.isArray(node)) return node.map(extractText).join(' ')
    if (!node || typeof node !== 'object') return ''
    return (node.children || []).map(extractText).join(' ')
  }

  const fixedNow = Date.now()
  const tree = expandTree(commandWidget.Content({
    preview: {
      quotas: {
        ok: true,
        generatedAt: fixedNow,
        anyAvailable: true,
        providers: [
          {
            id: 'claude',
            provider: 'claude',
            label: 'Claude',
            accentColor: '#f97316',
            builtin: true,
            kind: 'windows',
            available: true,
            plan: 'max',
            windows: [
              { id: 'five-hour', usedPercent: 20, remainingPercent: 80, windowDurationMins: 300, resetsAt: new Date(fixedNow + 90 * 60_000).toISOString() },
              { id: 'weekly', usedPercent: 45, remainingPercent: 55, windowDurationMins: 10080, resetsAt: new Date(fixedNow + 4 * 86_400_000).toISOString() },
            ],
          },
        ],
      },
    },
  }))
  const claudeCards = collectNodes(tree, (n) => n.props?.['data-provider'] === 'claude' && String(n.props?.className || '').includes('dsh-home-quota-card'))
  assert.equal(claudeCards.length, 1, '应渲染 claude 额度卡片')
  const cardText = extractText(claudeCards[0])
  assert.ok(cardText.includes('Claude'), '应展示 Claude 标题')
  assert.ok(cardText.includes('MAX'), '应展示大写方案徽标 MAX')
  assert.ok(cardText.includes('5 小时') && cardText.includes('每周'), '应渲染 5 小时与每周双窗口')
  assert.ok(cardText.includes('剩余 80%') && cardText.includes('剩余 55%'), '应展示剩余百分比')

  const claudeRefreshBtns = collectNodes(claudeCards[0], (n) => n.props?.['data-action'] === 'refresh-claude-quota')
  assert.equal(claudeRefreshBtns.length, 1, 'Claude 卡片应渲染手动刷新按钮')
})

test('claude quota UI: 仅 Claude 卡片含手动刷新按钮，点击刷新实时更新进度条并温和提示冷却与离线错误', async () => {
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  let loadedModule = null
  const h = (type, props, ...children) => ({ type, props: props || {}, children: children.flat() })

  // 轻量有状态 React hook harness，支持点击事件触发 state 更新并重渲染
  const stateSlots = new Map()
  const refSlots = new Map()
  const effectQueue = []
  let activeComp = null
  let hookIdx = 0

  const fakeReact = {
    createElement: h,
    Fragment: Symbol.for('react.fragment'),
    memo: (c) => c,
    useState: (init) => {
      const key = `${activeComp}:${hookIdx++}`
      if (!stateSlots.has(key)) {
        stateSlots.set(key, typeof init === 'function' ? init() : init)
      }
      const setState = (next) => {
        const prev = stateSlots.get(key)
        stateSlots.set(key, typeof next === 'function' ? next(prev) : next)
      }
      return [stateSlots.get(key), setState]
    },
    useEffect: (fn) => {
      const key = `${activeComp}:${hookIdx++}`
      if (!refSlots.has(key)) {
        refSlots.set(key, true)
        effectQueue.push(fn)
      }
    },
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
    useRef: (init) => {
      const key = `${activeComp}:${hookIdx++}`
      if (!refSlots.has(key)) refSlots.set(key, { current: init })
      return refSlots.get(key)
    },
  }

  const fixedNow = Date.parse('2026-12-15T10:00:00Z')
  let refreshCallCount = 0
  const fetchCalls = []
  const mockFetch = async (url, init = {}) => {
    const urlStr = String(url)
    fetchCalls.push({ url: urlStr, method: init.method || 'GET', headers: init.headers || {} })
    if (urlStr.startsWith('/api/dsh-persona-panel/quotas/claude/refresh')) {
      refreshCallCount += 1
      if (refreshCallCount === 1) {
        return new Response(JSON.stringify({
          ok: true,
          cached: false,
          updatedAt: fixedNow + 60_000,
          quota: {
            available: true,
            provider: 'claude',
            source: 'VM',
            plan: 'max',
            updatedAt: fixedNow + 60_000,
            windows: [
              { id: 'five-hour', usedPercent: 12, remainingPercent: 88, windowDurationMins: 300, resetsAt: new Date(fixedNow + 120 * 60_000).toISOString() },
              { id: 'weekly', usedPercent: 34, remainingPercent: 66, windowDurationMins: 10080, resetsAt: new Date(fixedNow + 5 * 86_400_000).toISOString() },
            ],
          },
        }), { status: 200 })
      }
      if (refreshCallCount === 2) {
        return new Response(JSON.stringify({
          ok: true,
          cached: true,
          cooldownRemainingSec: 42,
          updatedAt: fixedNow + 60_000,
          quota: {
            available: true,
            provider: 'claude',
            source: 'VM',
            plan: 'max',
            updatedAt: fixedNow + 60_000,
            windows: [
              { id: 'five-hour', usedPercent: 12, remainingPercent: 88, windowDurationMins: 300, resetsAt: new Date(fixedNow + 120 * 60_000).toISOString() },
              { id: 'weekly', usedPercent: 34, remainingPercent: 66, windowDurationMins: 10080, resetsAt: new Date(fixedNow + 5 * 86_400_000).toISOString() },
            ],
          },
        }), { status: 200 })
      }
      return new Response(JSON.stringify({
        ok: false,
        reason: 'command-failed',
        error: 'VM 离线或脚本执行失败',
        quota: {
          available: true,
          provider: 'claude',
          source: 'VM',
          updatedAt: fixedNow + 60_000,
          windows: [
            { id: 'five-hour', usedPercent: 12, remainingPercent: 88, windowDurationMins: 300, resetsAt: new Date(fixedNow + 120 * 60_000).toISOString() },
          ],
        },
      }), { status: 502 })
    }
    if (urlStr.startsWith('/api/dsh-persona-panel/quotas')) {
      return new Response(JSON.stringify({
        ok: true,
        generatedAt: fixedNow,
        anyAvailable: true,
        providers: [
          {
            id: 'codex',
            provider: 'codex',
            label: 'Codex',
            accentColor: '#a78bfa',
            builtin: true,
            kind: 'windows',
            available: true,
            windows: [
              { id: 'primary', usedPercent: 10, remainingPercent: 90, windowDurationMins: 300 },
            ],
          },
          {
            id: 'claude',
            provider: 'claude',
            label: 'Claude',
            accentColor: '#f97316',
            builtin: true,
            kind: 'windows',
            available: true,
            source: 'VM',
            updatedAt: fixedNow,
            windows: [
              { id: 'five-hour', usedPercent: 40, remainingPercent: 60, windowDurationMins: 300, resetsAt: new Date(fixedNow + 60 * 60_000).toISOString() },
              { id: 'weekly', usedPercent: 50, remainingPercent: 50, windowDurationMins: 10080, resetsAt: new Date(fixedNow + 3 * 86_400_000).toISOString() },
            ],
          },
        ],
      }), { status: 200 })
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 })
  }

  const registeredLocales = {}
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(spec) {
          loadedModule = spec
        },
      },
      localStorage: { getItem: () => null, setItem: () => {} },
      location: { origin: 'http://127.0.0.1:3000' },
      setTimeout: () => 0,
      clearTimeout: () => {},
      setInterval: () => 0,
      clearInterval: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    document: {
      visibilityState: 'visible',
      head: { appendChild: () => {} },
      getElementById: () => null,
      createElement: () => ({ id: '', textContent: '' }),
      querySelector: () => null,
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    navigator: { language: 'zh-CN' },
    React: fakeReact,
    fetch: mockFetch,
    URL,
    Date,
    Math,
    Number,
    String,
    Array,
    Object,
    Set,
    Map,
    JSON,
    console,
  }
  vm.runInNewContext(clientSrc, sandbox)
  const mod = loadedModule.factory((id) => {
    if (id === 'react') return fakeReact
    throw new Error(`Unexpected require: ${id}`)
  })
  const registeredWidgets = []
  mod.apply({
    effect(fn) { if (typeof fn === 'function') fn() },
    locale: {
      register(_ns, dicts) { Object.assign(registeredLocales, dicts) },
      bind() { return (k) => registeredLocales.zh?.[k] || k },
    },
    layout: { selectPanel() {} },
    slots: { entries: () => [], inject() {}, register() { return () => {} } },
    inject(deps, cb) {
      if (deps.includes('homeWidgets')) {
        cb({
          get: () => ({
            register(spec) {
              registeredWidgets.push(spec)
              return () => {}
            },
          }),
          effect(fn) { fn() },
        })
      }
    },
  })
  const commandWidget = registeredWidgets.find((w) => w.typeId === 'dsh-persona-panel:command-center')
  assert.ok(commandWidget)

  let renderSeq = 0
  const expandTree = (node) => {
    if (node === null || node === undefined || typeof node === 'boolean') return null
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (Array.isArray(node)) return node.map(expandTree)
    if (typeof node.type === 'function') {
      const prevComp = activeComp
      const prevIdx = hookIdx
      activeComp = `${node.type.name || 'anon'}:${renderSeq}`
      hookIdx = 0
      const rendered = node.type({ ...node.props, children: node.children })
      activeComp = prevComp
      hookIdx = prevIdx
      return expandTree(rendered)
    }
    return { type: node.type, props: node.props || {}, children: (node.children || []).map(expandTree) }
  }
  const collectNodes = (node, pred, acc = []) => {
    if (!node || typeof node !== 'object') return acc
    if (Array.isArray(node)) {
      for (const ch of node) collectNodes(ch, pred, acc)
      return acc
    }
    if (pred(node)) acc.push(node)
    for (const ch of node.children || []) collectNodes(ch, pred, acc)
    return acc
  }
  const extractText = (node) => {
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (Array.isArray(node)) return node.map(extractText).join(' ')
    if (!node || typeof node !== 'object') return ''
    return (node.children || []).map(extractText).join(' ')
  }

  const renderHome = () => {
    renderSeq = 1
    return expandTree(commandWidget.Content({}))
  }

  // 首次渲染并执行 mount effect 拉取初始 /quotas
  renderHome()
  while (effectQueue.length > 0) {
    const fn = effectQueue.shift()
    fn()
  }
  await new Promise((r) => setTimeout(r, 20))

  const initialTree = renderHome()
  const codexCard = collectNodes(initialTree, (n) => n.props?.['data-provider'] === 'codex' && String(n.props?.className || '').includes('dsh-home-quota-card'))[0]
  const claudeCard = collectNodes(initialTree, (n) => n.props?.['data-provider'] === 'claude' && String(n.props?.className || '').includes('dsh-home-quota-card'))[0]
  assert.ok(codexCard && claudeCard)
  assert.equal(collectNodes(codexCard, (n) => n.props?.['data-action'] === 'refresh-claude-quota').length, 0, '非 Claude 卡片不应渲染 Claude 刷新按钮')
  const refreshBtn = collectNodes(claudeCard, (n) => n.props?.['data-action'] === 'refresh-claude-quota')[0]
  assert.ok(refreshBtn && typeof refreshBtn.props.onClick === 'function', 'Claude 卡片应渲染可点击的手动刷新按钮')
  assert.ok(extractText(claudeCard).includes('VM'), '本地 VM 缓存来源应展示 VM 徽标')
  assert.ok(extractText(claudeCard).includes('剩余 60%'), '初始应展示缓存的 60%')

  // 1. 手动点击刷新 -> 调用 POST /api/dsh-persona-panel/quotas/claude/refresh 并更新进度条
  refreshBtn.props.onClick()
  await new Promise((r) => setTimeout(r, 20))
  assert.ok(
    fetchCalls.some((c) => c.url === '/api/dsh-persona-panel/quotas/claude/refresh' && c.method === 'POST'),
    '点击按钮应发送 POST /api/dsh-persona-panel/quotas/claude/refresh',
  )
  const afterRefreshTree = renderHome()
  const updatedClaudeCard = collectNodes(afterRefreshTree, (n) => n.props?.['data-provider'] === 'claude' && String(n.props?.className || '').includes('dsh-home-quota-card'))[0]
  const updatedText = extractText(updatedClaudeCard)
  assert.ok(updatedText.includes('剩余 88%') && updatedText.includes('剩余 66%'), '刷新成功后应立刻更新 5h / 7d 进度条')
  assert.ok(updatedText.includes('更新'), '应展示上次更新时间提示')

  // 2. 冷却期内再次点击 -> 展示冷却提示并保留数据
  const refreshBtn2 = collectNodes(updatedClaudeCard, (n) => n.props?.['data-action'] === 'refresh-claude-quota')[0]
  refreshBtn2.props.onClick()
  await new Promise((r) => setTimeout(r, 20))
  const cooldownTree = renderHome()
  const cooldownCard = collectNodes(cooldownTree, (n) => n.props?.['data-provider'] === 'claude' && String(n.props?.className || '').includes('dsh-home-quota-card'))[0]
  assert.ok(extractText(cooldownCard).includes('42s'), '冷却期应展示剩余秒数短提示')
  assert.ok(extractText(cooldownCard).includes('剩余 88%'), '冷却期应保留当前额度展示')

  // 3. VM 离线/脚本失败 -> 展示温和短提示不崩溃
  const refreshBtn3 = collectNodes(cooldownCard, (n) => n.props?.['data-action'] === 'refresh-claude-quota')[0]
  refreshBtn3.props.onClick()
  await new Promise((r) => setTimeout(r, 20))
  const errorTree = renderHome()
  const errorCard = collectNodes(errorTree, (n) => n.props?.['data-provider'] === 'claude' && String(n.props?.className || '').includes('dsh-home-quota-card'))[0]
  assert.ok(extractText(errorCard).includes('VM 离线或脚本执行失败'), '失败时应展示温和短提示')
})
