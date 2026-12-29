import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import vm from 'node:vm'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'

import {
  ARCHIVE_PATH,
  DEFAULT_SETTINGS,
  DEFAULT_STALE_SESSION_ARCHIVE_DAYS,
  GLASS_THEME_PRESETS,
  MAX_STALE_SESSION_ARCHIVE_DAYS,
  MIN_STALE_SESSION_ARCHIVE_DAYS,
  apply,
  archiveStalePersonaSessions,
  buildGlassThemeInject,
  clearAttentionCache,
  clearSettingsCache,
  filterStaleSessions,
  getAttentionSnapshot,
  handleSettingsMutation,
  isInternalAssistantSession,
  isNoiseExternalSession,
  isSessionStaleForArchive,
  isSubagentSession,
  mergeSettingsLayers,
  normalizeExternalItem,
  resetDefaultEngineRegistry,
  setPluginConfig,
  validateSettingsPatch,
} from '../index.mjs'

const ROOT_DIR = path.resolve(process.cwd())
const DAY_MS = 86_400_000

function makeJsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

test('sessions & attention: 子 Agent（is_subagent/folded_under）与内部助手（后台督办）识别及 /attention 过滤', async () => {
  // 1. 子 Agent 识别
  assert.equal(isSubagentSession({ session_id: 's1', is_subagent: true }), true)
  assert.equal(isSubagentSession({ session_id: 's2', folded_under: 'parent-01' }), true)
  assert.equal(isSubagentSession({ session_id: 's3', folded_under: true }), true)
  assert.equal(isSubagentSession({ session_id: 's4', is_subagent: false, folded_under: '' }), false)

  // 2. 内部辅助会话识别
  assert.equal(isInternalAssistantSession({ session_id: 'a1', assistant: true, title: '后台督办' }), true)
  assert.equal(isInternalAssistantSession({ session_id: 'a2', assistant: true, title: '后台督办 · 巡检' }), true)
  assert.equal(isInternalAssistantSession({ session_id: 'a3', assistant: true, title: 'Background Supervisor' }), true)
  assert.equal(isInternalAssistantSession({ session_id: 'a4', assistant: true, title: 'Supervisor - daily' }), true)
  assert.equal(isInternalAssistantSession({ session_id: 'a5', assistant: true, internal: true, title: 'Custom' }), true)
  // 不误伤主会话或普通用户助手
  assert.equal(isInternalAssistantSession({ session_id: 'main', assistant: true, title: 'Persona' }), false)
  assert.equal(isInternalAssistantSession({ session_id: 'u1', assistant: true, title: '前端架构助手' }), false)
  assert.equal(isInternalAssistantSession({ session_id: 'n1', assistant: false, title: '后台督办' }), false)

  assert.equal(isNoiseExternalSession({ session_id: 's1', is_subagent: true }), true)
  assert.equal(isNoiseExternalSession({ session_id: 'a1', assistant: true, title: '后台督办' }), true)
  assert.equal(isNoiseExternalSession({ session_id: 'normal', agent: 'codex', title: 'Feature work' }), false)

  // 3. normalizeExternalItem 透传标记
  const normSub = normalizeExternalItem({
    session_id: 'sub-1',
    machine_id: 'm1',
    agent: 'codex',
    title: 'subagent-worker',
    is_subagent: true,
    folded_under: 'root-1',
    parent_session_id: 'root-1',
    status: 'working',
    updated_at: '2026-12-20T10:00:00Z',
  })
  assert.equal(normSub?.isSubagent, true)
  assert.equal(normSub?.foldedUnder, 'root-1')
  assert.equal(normSub?.parentRoute, '/s/m1/root-1')

  const normSup = normalizeExternalItem({
    session_id: 'sup-1',
    machine_id: 'm1',
    assistant: true,
    title: '后台督办',
    status: 'working',
    updated_at: '2026-12-20T10:00:00Z',
  })
  assert.equal(normSup?.internalAssistant, true)

  // 4. getAttentionSnapshot 过滤子 Agent 与 后台督办，不进入 activeTasks
  clearAttentionCache()
  const cfg = {
    protocol: 'http:',
    host: '127.0.0.1',
    port: 18660,
    baseUrl: 'http://127.0.0.1:18660',
    token: 'tok-test-filter',
    remoteBlocked: false,
  }
  const fetchImpl = async (url) => {
    if (url.endsWith('/api/v1/health')) return makeJsonResponse({ ok: true, hub_name: 'Hub' })
    if (url.endsWith('/api/v1/machines')) return makeJsonResponse({ machines: [] })
    if (url.endsWith('/api/v1/interactions')) return makeJsonResponse({ interactions: [] })
    if (url.includes('/api/v1/todos')) return makeJsonResponse({ todos: [] })
    if (url.includes('/api/v1/inbox')) return makeJsonResponse({ items: [] })
    if (url.endsWith('/api/v1/sessions')) {
      return makeJsonResponse({
        sessions: [
          { session_id: 'main', machine_id: 'm1', assistant: true, title: 'Persona', status: 'idle' },
          { session_id: 'sup-1', machine_id: 'm1', assistant: true, title: '后台督办', status: 'working', updated_at: '2026-12-21T03:00:00Z' },
          { session_id: 'sub-1', machine_id: 'm1', agent: 'codex', title: 'subagent-worker', is_subagent: true, status: 'working', updated_at: '2026-12-21T03:00:00Z' },
          { session_id: 'fold-1', machine_id: 'm1', agent: 'agy', title: 'subagent-worker', folded_under: 'real-1', status: 'waiting', updated_at: '2026-12-21T03:00:00Z' },
          { session_id: 'real-1', machine_id: 'm1', agent: 'codex', title: 'Real Active Task', status: 'working', updated_at: '2026-12-21T03:00:00Z' },
          { session_id: 'idle-1', machine_id: 'm1', agent: 'codex', title: 'Idle Session', status: 'idle', updated_at: '2026-12-21T02:00:00Z' },
        ],
      })
    }
    return makeJsonResponse({}, 404)
  }

  const snap = await getAttentionSnapshot({ config: cfg, fetchImpl, now: 1_000_000, bypassCache: true })
  assert.equal(snap.activeTasks.length, 1)
  assert.equal(snap.activeTasks[0].rawId, 'real-1')
  assert.equal(snap.counts.activeTasks, 1)
})

test('settings: staleSessionArchiveDays 默认 3 天、1-90 范围校验、四层优先级与持久化重置', async () => {
  const tmp = await mkdtemp(path.join(tmpdir(), 'dsh-stale-days-'))
  const settingsFile = path.join(tmp, 'settings.json')
  try {
    assert.equal(DEFAULT_STALE_SESSION_ARCHIVE_DAYS, 3)
    assert.equal(MIN_STALE_SESSION_ARCHIVE_DAYS, 1)
    assert.equal(MAX_STALE_SESSION_ARCHIVE_DAYS, 90)
    assert.equal(DEFAULT_SETTINGS.staleSessionArchiveDays, 3)

    // 合法边界值
    assert.equal(validateSettingsPatch({ staleSessionArchiveDays: 1 }).ok, true)
    assert.equal(validateSettingsPatch({ staleSessionArchiveDays: 3 }).ok, true)
    assert.equal(validateSettingsPatch({ staleSessionArchiveDays: 90 }).ok, true)

    // 非法值拦截
    for (const bad of [0, -5, 91, 3.5, 'abc', null]) {
      const res = validateSettingsPatch({ staleSessionArchiveDays: bad })
      assert.equal(res.ok, false, `非法值 ${String(bad)} 应被拒绝`)
      assert.equal(res.status, 400)
    }

    // 四层优先级：env > pluginConfig > file > default
    const mDefault = mergeSettingsLayers({ persisted: {}, pluginConfig: {}, env: {} })
    assert.equal(mDefault.settings.staleSessionArchiveDays, 3)
    assert.equal(mDefault.sources.staleSessionArchiveDays, 'default')

    const mFile = mergeSettingsLayers({ persisted: { staleSessionArchiveDays: 14 }, pluginConfig: {}, env: {} })
    assert.equal(mFile.settings.staleSessionArchiveDays, 14)
    assert.equal(mFile.sources.staleSessionArchiveDays, 'file')

    const mPlugin = mergeSettingsLayers({
      persisted: { staleSessionArchiveDays: 14 },
      pluginConfig: { staleSessionArchiveDays: 7 },
      env: {},
    })
    assert.equal(mPlugin.settings.staleSessionArchiveDays, 7)
    assert.equal(mPlugin.sources.staleSessionArchiveDays, 'pluginConfig')

    const mEnv = mergeSettingsLayers({
      persisted: { staleSessionArchiveDays: 14 },
      pluginConfig: { staleSessionArchiveDays: 7 },
      env: { DSH_PERSONA_STALE_ARCHIVE_DAYS: '30' },
    })
    assert.equal(mEnv.settings.staleSessionArchiveDays, 30)
    assert.equal(mEnv.sources.staleSessionArchiveDays, 'env')
    assert.ok(mEnv.lockedByEnv.includes('staleSessionArchiveDays'))

    // 持久化与 reset
    const saved = await handleSettingsMutation({ staleSessionArchiveDays: 10 }, { settingsFile, env: {} })
    assert.equal(saved.ok, true)
    assert.equal(saved.settings.staleSessionArchiveDays, 10)

    const reset = await handleSettingsMutation({ action: 'reset' }, { settingsFile, env: {} })
    assert.equal(reset.ok, true)
    assert.equal(reset.settings.staleSessionArchiveDays, 3)
  } finally {
    clearSettingsCache()
    setPluginConfig({})
    resetDefaultEngineRegistry()
    await rm(tmp, { recursive: true, force: true })
  }
})

test('sessions: 超期未运行旧会话筛选与一键归档（含 dryRun、默认 3 天、自定义阈值、409 跳过与路由同源校验）', async () => {
  const tmp = await mkdtemp(path.join(tmpdir(), 'dsh-stale-archive-'))
  const settingsFile = path.join(tmp, 'settings.json')
  const now = Date.parse('2026-12-21T12:00:00Z')
  const rawSessions = [
    { session_id: 'main', machine_id: 'm1', assistant: true, title: 'Persona', status: 'idle', updated_at: new Date(now - 10 * DAY_MS).toISOString() },
    { session_id: 'working-old', machine_id: 'm1', agent: 'codex', title: 'Old Working', status: 'working', updated_at: new Date(now - 10 * DAY_MS).toISOString() },
    { session_id: 'waiting-old', machine_id: 'm1', agent: 'codex', title: 'Old Waiting', status: 'waiting', updated_at: new Date(now - 10 * DAY_MS).toISOString() },
    { session_id: 'fresh-done', machine_id: 'm1', agent: 'codex', title: 'Fresh Done', status: 'done', updated_at: new Date(now - 2 * DAY_MS).toISOString() },
    { session_id: 'stale-4d-done', machine_id: 'm1', agent: 'codex', title: 'Stale 4d', status: 'done', updated_at: new Date(now - 4 * DAY_MS).toISOString() },
    { session_id: 'stale-8d-asst', machine_id: 'm1', assistant: true, title: '旧散问助手对话', status: 'idle', updated_at: new Date(now - 8 * DAY_MS).toISOString() },
    { session_id: 'stale-8d-supervisor', machine_id: 'm1', assistant: true, title: '后台督办', status: 'idle', updated_at: new Date(now - 8 * DAY_MS).toISOString() },
    { session_id: 'stale-conflict', machine_id: 'm1', agent: 'agy', title: 'Conflict 5d', status: 'offline', updated_at: new Date(now - 5 * DAY_MS).toISOString() },
    { session_id: 'already-arch', machine_id: 'm1', agent: 'codex', title: 'Archived', status: 'done', archived: true, updated_at: new Date(now - 20 * DAY_MS).toISOString() },
    { session_id: 'no-ts', machine_id: 'm1', agent: 'codex', title: 'No timestamp', status: 'done' },
  ]

  try {
    // 1. 纯筛选：默认 3 天
    assert.equal(isSessionStaleForArchive(rawSessions[0], 3, now), false)
    assert.equal(isSessionStaleForArchive(rawSessions[1], 3, now), false)
    assert.equal(isSessionStaleForArchive(rawSessions[2], 3, now), false)
    assert.equal(isSessionStaleForArchive(rawSessions[3], 3, now), false)
    assert.equal(isSessionStaleForArchive(rawSessions[4], 3, now), true)
    assert.equal(isSessionStaleForArchive(rawSessions[5], 3, now), true)
    assert.equal(isSessionStaleForArchive(rawSessions[6], 3, now), false)

    const stale3 = filterStaleSessions(rawSessions, 3, now)
    assert.deepEqual(stale3.map((s) => s.session_id), ['stale-4d-done', 'stale-8d-asst', 'stale-conflict'])

    // 自定义 7 天阈值
    const stale7 = filterStaleSessions(rawSessions, 7, now)
    assert.deepEqual(stale7.map((s) => s.session_id), ['stale-8d-asst'])

    // 2. archiveStalePersonaSessions: dryRun 与真实归档
    const cfg = {
      protocol: 'http:',
      host: '127.0.0.1',
      port: 18660,
      baseUrl: 'http://127.0.0.1:18660',
      token: 'tok-archive-test',
      remoteBlocked: false,
    }
    const calledUrls = []
    const fetchImpl = async (url, init = {}) => {
      calledUrls.push({ method: init.method || 'GET', url })
      if (url.endsWith('/api/v1/sessions/m1/stale-conflict/archive')) {
        return makeJsonResponse({ error: 'running' }, 409)
      }
      if (url.endsWith('/archive')) {
        return makeJsonResponse({ ok: true }, 200)
      }
      return makeJsonResponse({}, 404)
    }

    // dryRun 不发 POST
    const dryRes = await archiveStalePersonaSessions({
      config: cfg,
      now,
      dryRun: true,
      settingsFile,
      env: {},
      fetchActive: async () => ({ rawList: rawSessions, authenticated: true }),
      fetchImpl,
    })
    assert.equal(dryRes.ok, true)
    assert.equal(dryRes.days, 3)
    assert.equal(dryRes.matchedCount, 3)
    assert.equal(dryRes.archivedCount, 0)
    assert.equal(calledUrls.length, 0)

    // 真实归档（复用 /api/v1/sessions/.../archive 与 /api/v1/assistant/conversations/.../archive）
    const execRes = await archiveStalePersonaSessions({
      config: cfg,
      now,
      settingsFile,
      env: {},
      fetchActive: async () => ({ rawList: rawSessions, authenticated: true }),
      fetchImpl,
    })
    assert.equal(execRes.ok, true)
    assert.equal(execRes.days, 3)
    assert.equal(execRes.matchedCount, 3)
    assert.equal(execRes.archivedCount, 2)
    assert.equal(execRes.skippedCount, 1)
    assert.equal(execRes.failedCount, 0)
    assert.deepEqual(
      calledUrls.map((c) => c.url),
      [
        'http://127.0.0.1:18660/api/v1/sessions/m1/stale-4d-done/archive',
        'http://127.0.0.1:18660/api/v1/assistant/conversations/stale-8d-asst/archive',
        'http://127.0.0.1:18660/api/v1/sessions/m1/stale-conflict/archive',
      ],
    )

    // 非法 days 返回 400
    const badDaysRes = await archiveStalePersonaSessions({
      config: cfg,
      days: 120,
      now,
      fetchActive: async () => ({ rawList: rawSessions, authenticated: true }),
    })
    assert.equal(badDaysRes.ok, false)
    assert.equal(badDaysRes.status, 400)

    // 3. ARCHIVE_PATH 路由跨站拦截
    const registered = new Map()
    const cleanups = []
    apply({
      effect(fn) {
        const d = fn()
        if (typeof d === 'function') cleanups.push(d)
      },
      inject(deps, cb) {
        if (deps.includes('connection')) {
          cb({
            get: () => ({
              fetch: {
                register: (spec) => {
                  registered.set(spec.path, spec)
                  return () => registered.delete(spec.path)
                },
              },
            }),
            effect: (fn) => {
              const d = fn()
              if (typeof d === 'function') cleanups.push(d)
            },
          })
        }
      },
    })
    try {
      const archiveRoute = registered.get(ARCHIVE_PATH)
      assert.ok(archiveRoute)
      const crossRes = await archiveRoute.fetch(
        new Request('http://127.0.0.1:3000/api/dsh-persona-panel/archive', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' },
          body: JSON.stringify({ action: 'archiveStale', days: 3 }),
        }),
      )
      assert.equal(crossRes.status, 403)
    } finally {
      for (const fn of cleanups) {
        try { fn() } catch {}
      }
    }
  } finally {
    clearSettingsCache()
    await rm(tmp, { recursive: true, force: true })
  }
})

test('client UI: 侧栏「长任务 · 进行中」净化、子 Agent/后台督办折叠、一键归档按钮与 PluginSettingsModal 阈值控件', async () => {
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  const now = Date.now()

  const collect = (node, pred, acc = []) => {
    if (!node || typeof node !== 'object') return acc
    if (pred(node)) acc.push(node)
    for (const ch of node.children || []) collect(ch, pred, acc)
    return acc
  }
  const textOf = (node) => {
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (!node || typeof node !== 'object') return ''
    return (node.children || []).map(textOf).join(' ')
  }

  // 1. 验证 PluginSettingsModal 渲染 staleSessionArchiveDays 输入框与一键归档按钮（中英文）
  const renderSettingsModal = (lang, overrides = {}) => {
    let loadedModule = null
    const mockReact = {
      Fragment: Symbol.for('react.fragment'),
      memo: (fn) => fn,
      createElement(type, props, ...children) {
        return {
          type,
          props: props || {},
          children: children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false),
        }
      },
      useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
      useEffect() {},
      useRef: (init) => ({ current: init }),
      useCallback: (fn) => fn,
      useMemo: (fn) => fn(),
    }
    vm.runInNewContext(clientSrc, {
      window: {
        __ModuleLoader__: { load: (def) => { loadedModule = def } },
        localStorage: { getItem: () => null, setItem: () => {} },
        setTimeout: () => 1,
        clearTimeout: () => {},
        setInterval: () => 1,
        clearInterval: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
      },
      URL, Date, Math, Number, String, Boolean, Array, Object, Map, Set,
    })
    const plugin = loadedModule.factory((id) => {
      if (id === 'react') return mockReact
      throw new Error(`Unexpected require: ${id}`)
    })
    const widgets = []
    const locales = {}
    plugin.apply({
      effect(fn) {
        try { fn() } catch {}
      },
      locale: {
        register(ns, dict) {
          locales[ns] = dict
        },
        bind: (ns) => (k) => locales[ns]?.[lang]?.[k] ?? k,
      },
      layout: { selectPanel() {} },
      slots: { entries: () => [], inject() {}, register: () => () => {} },
      inject(deps, cb) {
        if (deps.includes('homeWidgets')) {
          cb({
            get: () => ({ register: (spec) => { widgets.push(spec); return () => {} } }),
            effect: (fn) => fn(),
          })
        }
      },
    })
    const expand = (node) => {
      if (!node || typeof node !== 'object') return node
      if (typeof node.type === 'function') return expand(node.type({ ...node.props, children: node.children }))
      return { ...node, children: Array.isArray(node.children) ? node.children.map(expand) : [] }
    }
    const homeWidget = widgets.find((w) => w.typeId === 'dsh-persona-panel:command-center')
    return expand(homeWidget.Content({ preview: { settingsOpen: true, ...overrides } }))
  }

  const zhTree = renderSettingsModal('zh')
  const staleInputZh = collect(zhTree, (n) => n.props?.['data-setting'] === 'staleSessionArchiveDays')
  assert.equal(staleInputZh.length, 1)
  assert.equal(staleInputZh[0].props.value, 3)
  assert.equal(staleInputZh[0].props.min, 1)
  assert.equal(staleInputZh[0].props.max, 90)
  const staleBtnZh = collect(zhTree, (n) => n.props?.['data-action'] === 'archive-stale-sessions')
  assert.equal(staleBtnZh.length, 1)
  assert.ok(textOf(staleBtnZh[0]).includes('立即归档超期旧会话'))

  const enTree = renderSettingsModal('en', { settings: { staleSessionArchiveDays: 7 } })
  const staleInputEn = collect(enTree, (n) => n.props?.['data-setting'] === 'staleSessionArchiveDays')
  assert.equal(staleInputEn.length, 1)
  assert.equal(staleInputEn[0].props.value, 7)
  const staleBtnEn = collect(enTree, (n) => n.props?.['data-action'] === 'archive-stale-sessions')
  assert.equal(staleBtnEn.length, 1)
  assert.ok(textOf(staleBtnEn[0]).includes('Archive stale sessions now'))

  // 2. 验证 UnifiedWorkspaces 侧栏：只计入 working/waiting，排除 done/idle/offline/open 与子 Agent/后台督办，并展示一键清理按钮
  let loadedModule = null
  const states = []
  let hookIdx = 0
  const effects = []
  const mockReact = {
    Fragment: Symbol.for('react.fragment'),
    memo: (fn) => fn,
    createElement(type, props, ...children) {
      return {
        type,
        props: props || {},
        children: children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false),
      }
    },
    useState(init) {
      const idx = hookIdx++
      if (!(idx in states)) {
        states[idx] = typeof init === 'function' ? init() : init
      }
      const setState = (next) => {
        states[idx] = typeof next === 'function' ? next(states[idx]) : next
      }
      return [states[idx], setState]
    },
    useEffect(fn) {
      effects.push(fn)
    },
    useRef(init) {
      const idx = hookIdx++
      if (!(idx in states)) states[idx] = { current: init }
      return states[idx]
    },
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
  }

  const mockFetch = async (url) => {
    if (String(url).includes('/api/dsh-persona-panel/sessions')) {
      return makeJsonResponse({
        machineId: 'm1',
        sessions: [
          { id: 's-working', machineId: 'm1', source: 'codex', title: 'Working Codex', cwd: '/repo/a', workspace: 'a', status: 'working', updatedAt: now - 1000, route: '/s/m1/s-working' },
          { id: 's-waiting', machineId: 'm1', source: 'agy', title: 'Waiting AGY', cwd: '/repo/b', workspace: 'b', status: 'waiting', updatedAt: now - 2000, route: '/s/m1/s-waiting' },
          { id: 's-done', machineId: 'm1', source: 'codex', title: 'Done Session', cwd: '/repo/c', workspace: 'c', status: 'done', updatedAt: now - 5 * DAY_MS, route: '/s/m1/s-done' },
          { id: 's-idle', machineId: 'm1', source: 'codex', title: 'Idle Session', cwd: '/repo/d', workspace: 'd', status: 'idle', updatedAt: now - 6 * DAY_MS, route: '/s/m1/s-idle' },
          { id: 's-offline', machineId: 'm1', source: 'agy', title: 'Offline Session', cwd: '/repo/e', workspace: 'e', status: 'offline', updatedAt: now - 1 * DAY_MS, route: '/s/m1/s-offline' },
          { id: 's-sub', machineId: 'm1', source: 'codex', title: 'subagent-worker', isSubagent: true, foldedUnder: 's-working', cwd: '/repo/a', workspace: 'a', status: 'working', updatedAt: now - 500, route: '/s/m1/s-sub' },
          { id: 's-sup', machineId: 'm1', source: 'codex', assistant: true, internalAssistant: true, title: '后台督办', cwd: '/repo/a', workspace: 'a', status: 'working', updatedAt: now - 500, route: '/persona/s-sup' },
        ],
        archivedSessions: [],
        online: true,
        authenticated: true,
      })
    }
    if (String(url).includes('/api/dsh-persona-panel/attention')) {
      return makeJsonResponse({
        ok: true,
        stale: false,
        mainWorking: false,
        needsYou: [],
        activeTasks: [
          { id: 'todo:open-1', kind: 'todo', title: 'Open Todo Not Running', project: 'demo', status: 'open', route: '/todos?id=open-1', updatedAt: now - 3000 },
          { id: 'todo:work-1', kind: 'todo', title: 'Working Todo', project: 'demo', status: 'working', route: '/todos?id=work-1', updatedAt: now - 500 },
        ],
        recentDeliveries: [],
        health: { online: true, status: 'online' },
      })
    }
    if (String(url).includes('/api/dsh-persona-panel/settings')) {
      return makeJsonResponse({
        ok: true,
        settings: { staleSessionArchiveDays: 3 },
        persisted: {},
        sources: {},
        lockedByEnv: [],
      })
    }
    return makeJsonResponse({ ok: true })
  }

  vm.runInNewContext(clientSrc, {
    window: {
      __ModuleLoader__: { load: (def) => { loadedModule = def } },
      localStorage: { getItem: () => null, setItem: () => {} },
      setTimeout: () => 1,
      clearTimeout: () => {},
      setInterval: () => 1,
      clearInterval: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    fetch: mockFetch,
    URL, Date, Math, Number, String, Boolean, Array, Object, Map, Set,
  })

  const plugin = loadedModule.factory((id) => {
    if (id === 'react') return mockReact
    throw new Error(`Unexpected require: ${id}`)
  })

  let sidebarComp = null
  const locales = {}
  plugin.apply({
    effect(fn) {
      try { fn() } catch {}
    },
    locale: {
      register(ns, dict) {
        locales[ns] = dict
      },
      bind: (ns) => (k) => locales[ns]?.zh?.[k] ?? k,
    },
    layout: { selectPanel() {} },
    slots: {
      entries: () => [],
      inject(name, cb) {
        if (name === 'sidebar.workspaces') cb()
      },
      register(opts, comp) {
        if (opts?.name === 'sidebar.workspaces') sidebarComp = comp
        return () => {}
      },
    },
    inject() {},
  })
  assert.ok(sidebarComp, '应注册 sidebar 组件')

  const renderSidebar = () => {
    hookIdx = 0
    effects.length = 0
    const expand = (node) => {
      if (!node || typeof node !== 'object') return node
      if (typeof node.type === 'function') return expand(node.type({ ...node.props, children: node.children }))
      return { ...node, children: Array.isArray(node.children) ? node.children.map(expand) : [] }
    }
    return expand(sidebarComp({}))
  }

  // First render triggers effects (loads sessions, attention, settings)
  renderSidebar()
  for (const eff of effects) eff()
  await new Promise((r) => setTimeout(r, 20))

  // Second render reflects fetched data
  const tree = renderSidebar()

  // 校验「长任务 · 进行中」只包含 working/waiting（todo:work-1 + s-working + s-waiting = 3）
  const activeSection = collect(tree, (n) => n.props?.['data-section'] === 'active-tasks')[0]
  assert.ok(activeSection, '应渲染 active-tasks 区块')
  const activeText = textOf(activeSection)
  assert.ok(activeText.includes('Working Todo'))
  assert.ok(activeText.includes('Working Codex'))
  assert.ok(activeText.includes('Waiting AGY'))
  assert.ok(!activeText.includes('Done Session'), 'done 会话不得进入长任务进行中')
  assert.ok(!activeText.includes('Idle Session'), 'idle 会话不得进入长任务进行中')
  assert.ok(!activeText.includes('Offline Session'), 'offline 会话不得进入长任务进行中')
  assert.ok(!activeText.includes('Open Todo Not Running'), 'open 待办不得进入长任务进行中')
  assert.ok(!activeText.includes('subagent-worker'), '子 Agent 不得进入长任务进行中')
  assert.ok(!activeText.includes('后台督办'), '后台督办辅助会话不得进入长任务进行中')

  const badge = collect(activeSection, (n) => n.props?.className === 'dsh-att-sec-badge')[0]
  assert.equal(textOf(badge).trim(), '3', '长任务进行中计数应准确为 3')

  // 校验一键归档超期旧会话按钮出现且计数为 2（s-done 5d + s-idle 6d；s-offline 仅 1d 不超期）
  const archiveStaleBtn = collect(tree, (n) => n.props?.['data-action'] === 'archive-stale-sessions')
  assert.equal(archiveStaleBtn.length, 1, '存在超期旧会话时应显示一键归档按钮')
  assert.ok(textOf(archiveStaleBtn[0]).includes('2'), '超期旧会话按钮应显示准确数量 2')
})

test('boot-inject: 子 Agent 详情浮层（[data-side-panel]）L3 高不透明玻璃容器与吸顶步骤头部防叠字全预设覆盖', () => {
  for (const preset of ['smoky', 'clear', 'solid', 'midnight', 'obsidian']) {
    const css = buildGlassThemeInject(preset)
    const tokens = GLASS_THEME_PRESETS[preset]

    // 1. L0 透明规则排除 [data-side-panel] / .shadow-overlay / [role="dialog"] / .p-frosted-panel，防止高特异性覆盖 L3 底色
    assert.ok(
      css.includes('.bg-page:not(.sticky):not([data-side-panel]):not([role="dialog"]):not([role="alertdialog"]):not([aria-modal="true"]):not(.shadow-overlay):not(.p-frosted-panel)'),
      `${preset}: L0 .bg-page 应排除 L3 浮层容器`,
    )
    assert.ok(
      css.includes('.bg-canvas:not(.sticky):not([data-side-panel]):not([role="dialog"]):not([role="alertdialog"]):not([aria-modal="true"]):not(.shadow-overlay):not(.p-frosted-panel)'),
      `${preset}: L0 .bg-canvas 应排除 L3 浮层容器`,
    )

    // 2. L3 浮层规则纳入 [data-side-panel] / [role="alertdialog"] / [aria-modal="true"]，并通过统一 CSS 变量 --dsh-l3-surface 设置 --page / background-color
    assert.ok(css.includes('[data-side-panel],'), `${preset}: L3 应包含 [data-side-panel]`)
    assert.ok(css.includes('[aria-modal="true"],'), `${preset}: L3 应包含 [aria-modal="true"]`)
    assert.ok(css.includes(`--dsh-l3-surface: ${tokens.l3Surface} !important;`), `${preset}: 应声明 --dsh-l3-surface 变量`)
    assert.ok(css.includes(`--page: var(--dsh-l3-surface, ${tokens.l3Surface}) !important;`), `${preset}: L3 容器应覆写 --page 为 --dsh-l3-surface`)
    assert.ok(css.includes(`background-color: var(--dsh-l3-surface, ${tokens.l3Surface}) !important;`), `${preset}: L3 容器应设置高不透明 --dsh-l3-surface`)

    // 3. Anti-double-blur 覆盖 [data-side-panel]，防止浮层内部出现双层模糊接缝
    assert.ok(
      css.includes(':is(aside, .bg-surface, [data-side-panel], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [aria-modal="true"], .shadow-overlay, .p-frosted-panel)'),
      `${preset}: anti-double-blur 应覆盖 [data-side-panel]`,
    )

    // 4. 展开步骤列表后的吸顶状态条（WorkGroup pin/stuck + 浮层内 .sticky/[data-work-head]）强制高不透明底色与 z-index
    assert.ok(css.includes('[data-chat-scroll] [data-work-group][data-pin]'), `${preset}: 应覆盖 WorkGroup pin 吸顶头`)
    assert.ok(css.includes(`--work-head-fill: var(--dsh-l2-bg, ${tokens.l2Bg}) !important;`), `${preset}: 主对话 WorkGroup 吸顶头应使用 --dsh-l2-bg`)
    assert.ok(css.includes(`--work-head-fill: var(--dsh-l3-surface, ${tokens.l3Surface}) !important;`), `${preset}: 浮层内 WorkGroup 吸顶头应使用 --dsh-l3-surface`)
    assert.ok(
      css.includes('[data-chat-scroll] [data-work-group][data-stuck] > button.turn-capsule:is(*, :hover, :active)'),
      `${preset}: 应覆盖 stuck 状态的 turn-capsule 吸顶头背景`,
    )
    assert.ok(
      css.includes(':is([data-side-panel], [role="dialog"], [role="alertdialog"], [aria-modal="true"], .p-frosted-panel) :is(.sticky, [data-work-head], .turn-capsule.sticky, .turn-capsule[data-surface="plain"].sticky)'),
      `${preset}: 浮层内所有 .sticky / [data-work-head] / plain turn-capsule 吸顶头应强制高不透明底色`,
    )
    assert.ok(css.includes('z-index: 12 !important;'), `${preset}: 吸顶进度头部应设置足够高的 z-index 防止叠字`)
  }
})
