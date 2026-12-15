import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { readFile } from 'node:fs/promises'

import {
  ATTENTION_PATH,
  PROMOTE_PATH,
  buildPromoteDraft,
  clearAttentionCache,
  getAttentionSnapshot,
  promoteDshSession,
  validateReadRequest,
} from '../index.mjs'

function makeJsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

test('v0.10.0: /attention 聚合真实 Persona API 字段（needsYou / activeTasks / recentDeliveries / health）且绝不泄露 Token', async () => {
  clearAttentionCache()
  const secretToken = 'secret-hub-token-do-not-leak'
  const cfg = {
    protocol: 'http:',
    host: '127.0.0.1',
    port: 18660,
    baseUrl: 'http://127.0.0.1:18660',
    token: secretToken,
    remoteBlocked: false,
  }
  const seenAuth = []
  const fetchImpl = async (url, init = {}) => {
    const auth = init?.headers?.authorization || ''
    if (auth) seenAuth.push({ url, auth })
    if (url.endsWith('/api/v1/health')) {
      return makeJsonResponse({ ok: true, hub_id: 'hub-1', hub_name: 'Local Hub', version: '2.1.0' })
    }
    if (url.endsWith('/api/v1/machines')) {
      return makeJsonResponse({
        machines: [
          {
            id: 'm1',
            name: 'MacBook',
            online: true,
            route: { via: 'direct', hops: 1, rtt_ms: 9 },
            engines: [{ id: 'codex', name: 'Codex', available: true }],
          },
          { id: 'm2', name: 'LinuxBox', online: false },
        ],
      })
    }
    if (url.endsWith('/api/v1/interactions')) {
      return makeJsonResponse({
        interactions: [
          {
            id: 'ix-1',
            machine_id: 'm1',
            session_id: 's1',
            task_title: 'Deploy Release',
            kind: 'permission',
            summary: 'Allow git push?',
            cwd: '/Users/alice/repo/demo',
            created_at: '2026-12-08T06:00:00Z',
            agent: 'codex',
          },
          {
            id: 'ix-mirror',
            mirror_of: 'ix-1',
            machine_id: 'm1',
            session_id: 's1',
            kind: 'permission',
          },
        ],
      })
    }
    if (url.includes('/api/v1/todos?closed_limit=50&fields=list')) {
      return makeJsonResponse({
        todos: [
          {
            id: 't-active',
            title: 'Refactor sidebar',
            project: 'dsh-persona-panel',
            stage: 'develop',
            priority: 'high',
            ask: { question: 'Confirm layout?' },
            updated_at: '2026-12-08T06:10:00Z',
            agents: [{ machine_id: 'm1', session_id: 's-linked', cwd: '/Users/alice/repo/dsh-persona-panel', agent: 'antigravity-desktop' }],
          },
          {
            id: 't-done',
            title: 'Ship v0.9.1 hotfix',
            project: 'dsh-persona-panel',
            done_at: '2026-12-08T05:00:00Z',
            done_reason: 'All 28 tests passed',
            pr_url: 'https://github.com/example/pr/91',
            updated_at: '2026-12-08T05:00:00Z',
          },
          {
            id: 't-cancelled',
            title: 'Cancelled item',
            cancelled_at: '2026-12-08T04:00:00Z',
            updated_at: '2026-12-08T04:00:00Z',
          },
        ],
      })
    }
    if (url.includes('/api/v1/inbox?sources=all&folded=omit')) {
      return makeJsonResponse({
        items: [
          {
            id: 'in-1',
            source: 'lark',
            kind: 'mention',
            title: 'Need review on RFC',
            where: 'Core Group',
            summary: 'Please approve API contract',
            status: 'action',
            urgent: true,
            updated_at: '2026-12-08T06:05:00Z',
          },
          {
            id: 'in-fyi',
            source: 'mail',
            kind: 'mail',
            title: 'Weekly newsletter',
            status: 'fyi',
            updated_at: '2026-12-08T06:01:00Z',
          },
        ],
      })
    }
    if (url.endsWith('/api/v1/sessions')) {
      return makeJsonResponse({
        sessions: [
          { session_id: 'main-1', machine_id: 'm1', title: 'Persona', assistant: true, status: 'working', updated_at: '2026-12-08T06:12:00Z' },
          { session_id: 's-linked', machine_id: 'm1', title: 'Linked AGY', agent: 'antigravity-desktop', status: 'working', cwd: '/Users/alice/repo/dsh-persona-panel', updated_at: '2026-12-08T06:11:00Z' },
          { session_id: 's-extra', machine_id: 'm1', title: 'Standalone Codex', agent: 'codex', status: 'working', cwd: '/Users/alice/repo/other', updated_at: '2026-12-08T06:09:00Z' },
        ],
      })
    }
    return makeJsonResponse({}, 404)
  }

  const snap = await getAttentionSnapshot({ config: cfg, fetchImpl, now: 1_000_000, proxyOnline: true })
  assert.equal(snap.ok, true)
  assert.equal(snap.stale, false)
  assert.equal(snap.mainWorking, true)

  // needsYou: ix-1 (mirror ignored), t-active (has ask), in-1 (action; in-fyi ignored)
  assert.equal(snap.needsYou.length, 3)
  assert.ok(snap.needsYou.some(i => i.kind === 'interaction' && i.route === '/requests/ix-1'))
  assert.ok(snap.needsYou.some(i => i.kind === 'todo' && i.route === '/todos?id=t-active'))
  assert.ok(snap.needsYou.some(i => i.kind === 'inbox' && i.route === '/inbox/in-1'))

  // activeTasks: t-active (develop -> 45%) + s-extra (s-linked deduplicated via todo.agents)
  assert.equal(snap.activeTasks.length, 2)
  const todoTask = snap.activeTasks.find(t => t.id === 'todo:t-active')
  assert.ok(todoTask)
  assert.equal(todoTask.project, 'dsh-persona-panel')
  assert.equal(todoTask.progress, 45)
  assert.equal(todoTask.route, '/todos?id=t-active')
  assert.ok(snap.activeTasks.some(t => t.id === 'session:m1:s-extra' && t.source === 'codex'))

  // recentDeliveries: t-done only (t-cancelled excluded)
  assert.equal(snap.recentDeliveries.length, 1)
  assert.equal(snap.recentDeliveries[0].title, 'Ship v0.9.1 hotfix')
  assert.equal(snap.recentDeliveries[0].prUrl, 'https://github.com/example/pr/91')

  // health
  assert.equal(snap.health.online, true)
  assert.equal(snap.health.hubName, 'Local Hub')
  assert.equal(snap.health.onlineMachines, 1)
  assert.equal(snap.health.totalMachines, 2)
  assert.equal(snap.health.rttMs, 9)
  assert.deepEqual(snap.health.detectedEngines, ['codex'])

  // Token must never leak in response payload
  assert.ok(!JSON.stringify(snap).includes(secretToken), '响应中绝不能泄露真实 token')
  assert.ok(seenAuth.every(a => a.auth === `Bearer ${secretToken}`))
})

test('v0.10.0: /attention 内存短 TTL 缓存生效，Hub 离线时返回最近有效快照并标记 stale: true', async () => {
  clearAttentionCache()
  const cfg = {
    protocol: 'http:',
    host: '127.0.0.1',
    port: 18660,
    baseUrl: 'http://127.0.0.1:18660',
    token: 'tok-cache-test',
    remoteBlocked: false,
  }
  let calls = 0
  let online = true
  const fetchImpl = async (url) => {
    calls += 1
    if (!online) throw new Error('ECONNREFUSED')
    if (url.endsWith('/api/v1/health')) return makeJsonResponse({ ok: true, hub_name: 'CachedHub' })
    if (url.endsWith('/api/v1/machines')) return makeJsonResponse({ machines: [{ id: 'm1', online: true }] })
    if (url.endsWith('/api/v1/interactions')) return makeJsonResponse({ interactions: [] })
    if (url.includes('/api/v1/todos')) return makeJsonResponse({ todos: [{ id: 't1', title: 'Long Task A', stage: 'review', updated_at: '2026-12-08T06:00:00Z' }] })
    if (url.includes('/api/v1/inbox')) return makeJsonResponse({ items: [] })
    if (url.endsWith('/api/v1/sessions')) return makeJsonResponse({ sessions: [] })
    return makeJsonResponse({}, 404)
  }

  const s1 = await getAttentionSnapshot({ config: cfg, fetchImpl, now: 10_000, cacheTtlMs: 5_000 })
  assert.equal(s1.stale, false)
  assert.equal(s1.activeTasks.length, 1)
  assert.equal(calls, 6)

  // TTL 内命中缓存，不触发新请求
  const s2 = await getAttentionSnapshot({ config: cfg, fetchImpl, now: 12_000, cacheTtlMs: 5_000 })
  assert.equal(s2.stale, false)
  assert.equal(calls, 6)

  // 超过 TTL 且 Hub 离线，降级返回最近有效快照并标记 stale: true
  online = false
  const s3 = await getAttentionSnapshot({ config: cfg, fetchImpl, now: 20_000, cacheTtlMs: 5_000, logger: () => {} })
  assert.equal(s3.stale, true)
  assert.equal(s3.health.online, false)
  assert.equal(s3.health.status, 'offline')
  assert.equal(s3.activeTasks.length, 1)
  assert.equal(s3.activeTasks[0].title, 'Long Task A')
})

test('v0.10.0: validateReadRequest 严守同源校验', () => {
  const okSameOrigin = validateReadRequest(
    new Request('http://127.0.0.1:3000' + ATTENTION_PATH, {
      headers: { origin: 'http://127.0.0.1:3000', 'sec-fetch-site': 'same-origin' },
    }),
  )
  assert.equal(okSameOrigin.ok, true)

  const badSite = validateReadRequest(
    new Request('http://127.0.0.1:3000' + ATTENTION_PATH, {
      headers: { 'sec-fetch-site': 'cross-site' },
    }),
  )
  assert.equal(badSite.ok, false)
  assert.equal(badSite.status, 403)

  const badOrigin = validateReadRequest(
    new Request('http://127.0.0.1:3000' + ATTENTION_PATH, {
      headers: { origin: 'https://evil.example.com' },
    }),
  )
  assert.equal(badOrigin.ok, false)
  assert.equal(badOrigin.status, 403)
})

test('v0.10.0: /promote 打包会话上下文、在线创建 Todo 并支持离线草稿降级', async () => {
  const draft = buildPromoteDraft({
    title: 'Investigate memory leak',
    cwd: '/Users/alice/repo/app',
    sessionId: 'dsh-42',
    summary: 'Heap grows during SSE stream',
    messages: [
      { role: 'user', text: 'Why is RSS climbing?' },
      { role: 'assistant', text: 'Likely unclosed listener' },
    ],
  })
  assert.ok(draft.draftPrompt.includes('# Investigate memory leak'))
  assert.ok(draft.draftPrompt.includes('/Users/alice/repo/app'))
  assert.ok(draft.draftPrompt.includes('Heap grows during SSE stream'))
  assert.ok(draft.draftPrompt.includes('Likely unclosed listener'))

  const cfg = {
    protocol: 'http:',
    host: '127.0.0.1',
    port: 18660,
    baseUrl: 'http://127.0.0.1:18660',
    token: 'tok-promote',
    remoteBlocked: false,
  }

  // 在线成功创建 Persona Todo
  let postedBody = null
  const onlineRes = await promoteDshSession(
    { title: 'Investigate memory leak', cwd: '/Users/alice/repo/app', sessionId: 'dsh-42' },
    {
      config: cfg,
      fetchImpl: async (url, init) => {
        assert.equal(url, 'http://127.0.0.1:18660/api/v1/todos')
        assert.equal(init.method, 'POST')
        postedBody = JSON.parse(init.body)
        return makeJsonResponse({ todo: { id: 'todo-999' } }, 201)
      },
    },
  )
  assert.equal(onlineRes.ok, true)
  assert.equal(onlineRes.mode, 'todo')
  assert.equal(onlineRes.todoId, 'todo-999')
  assert.equal(onlineRes.route, '/todos?id=todo-999')
  assert.equal(postedBody.title, 'Investigate memory leak')
  assert.equal(postedBody.plan?.item_type, 'task')

  // 离线降级为草稿跳转 /persona/new
  const offlineRes = await promoteDshSession(
    { title: 'Offline task', cwd: '/Users/alice/repo/app' },
    {
      config: cfg,
      fetchImpl: async () => { throw new Error('ECONNREFUSED') },
      logger: () => {},
    },
  )
  assert.equal(offlineRes.ok, true)
  assert.equal(offlineRes.mode, 'draft')
  assert.equal(offlineRes.route, '/persona/new')
  assert.ok(offlineRes.draftPrompt.includes('# Offline task'))

  // 非 loopback 上游被拦截
  const blockedRes = await promoteDshSession(
    { title: 'Blocked' },
    { config: { ...cfg, remoteBlocked: true } },
  )
  assert.equal(blockedRes.ok, false)
  assert.equal(blockedRes.status, 403)
  assert.equal(PROMOTE_PATH, '/api/dsh-persona-panel/promote')
})

test('v0.10.0: client.js 注意力调度台 5 分区、首页行动指挥台 4 模块 + 第二屏折叠统计、/promote 与交付回流回归检查', async () => {
  const clientSrc = await readFile(path.resolve(process.cwd(), 'client.js'), 'utf8')

  // 1. 左侧栏注意力调度台 5 大分区 + 工作区模式切换
  assert.ok(clientSrc.includes('dsh-att-hero'), '应包含 Persona 指挥台头卡')
  assert.match(clientSrc, /['"]data-section['"]:\s*['"]needs-you['"]/, '应包含「需要你」分区')
  assert.match(clientSrc, /['"]data-section['"]:\s*['"]active-tasks['"]/, '应包含「长任务·进行中」分区')
  assert.match(clientSrc, /['"]data-section['"]:\s*['"]quick-chat['"]/, '应包含「快问·今天」分区')
  assert.match(clientSrc, /['"]data-section['"]:\s*['"]recent-deliveries['"]/, '应包含「最近完成」可折叠分区')
  assert.ok(clientSrc.includes('dsh-att-mode-tabs'), '应保留注意力调度 / 工作区切换入口')

  // 2. DSH 首页第一屏 4 模块 + 第二屏可折叠统计
  assert.match(clientSrc, /['"]data-module['"]:\s*['"]needs-decision['"]/, '首页第一屏应包含「需要你拍板」')
  assert.match(clientSrc, /['"]data-module['"]:\s*['"]live-tasks['"]/, '首页第一屏应包含「长任务实时看板」')
  assert.match(clientSrc, /['"]data-module['"]:\s*['"]dual-track-launch['"]/, '首页第一屏应包含「双轨快速发起」')
  assert.match(clientSrc, /['"]data-module['"]:\s*['"]system-health['"]/, '首页第一屏应包含「系统健康条」')
  assert.match(clientSrc, /['"]data-screen['"]:\s*['"]second-screen-telemetry['"]/, '跨引擎统计应下移至第二屏可折叠区')
  assert.ok(clientSrc.includes('dsh-home-telemetry-toggle'), '第二屏统计应支持折叠切换')
  assert.match(clientSrc, /typeId:\s*['"]dsh-persona-panel:command-center['"]/, '应向 @vlln/dsh-home 注册行动指挥台小组件')

  // 3. 双轨闭环：/promote 与最近交付回流
  assert.match(clientSrc, /PROMOTE_PATH\s*=\s*['"]\/api\/dsh-persona-panel\/promote['"]/, '应接入 /promote 接口')
  assert.ok(clientSrc.includes('promoteToPersonaTask'), '应实现 DSH 快问一键升级 Persona 长任务')
  assert.ok(clientSrc.includes('quoteDeliveryToDsh'), '应实现最近交付一键引用/复制到 DSH 对话')
  assert.ok(clientSrc.includes('insertTextIntoDshComposer'), '应支持插入结论到 DSH 输入框')

  // 4. 中英文 i18n 键对称检查
  const zhBlock = clientSrc.slice(clientSrc.indexOf('zh: {'), clientSrc.indexOf('en: {'))
  const enBlock = clientSrc.slice(clientSrc.indexOf('en: {'), clientSrc.indexOf('// === 3. Styles ==='))
  for (const key of [
    'att.modeDispatch',
    'att.modeWorkspaces',
    'att.heroTitle',
    'att.secNeeds',
    'att.secTasks',
    'att.secQuick',
    'att.secDeliveries',
    'att.promote',
    'att.insertToDsh',
    'home.title',
    'home.needsTitle',
    'home.tasksTitle',
    'home.launchTitle',
    'home.telemetryToggle',
  ]) {
    assert.ok(zhBlock.includes(`'${key}':`) || zhBlock.includes(`"${key}":`), `zh 字典缺少 ${key}`)
    assert.ok(enBlock.includes(`'${key}':`) || enBlock.includes(`"${key}":`), `en 字典缺少 ${key}`)
  }
})

test('attention: Todo 状态映射采信 phase/wait（含 external 等待）并用 rawSessions 交叉校验，杜绝假转圈', async () => {
  clearAttentionCache()
  const cfg = {
    protocol: 'http:',
    host: '127.0.0.1',
    port: 18660,
    baseUrl: 'http://127.0.0.1:18660',
    token: 'tok-status-check',
    remoteBlocked: false,
  }

  const todos = [
    // 1. phase: idle + 旧绑定 agent（session 已停为 idle）+ stage: develop -> 必须为 open
    {
      id: 't-idle-old-agent',
      title: 'Idle task with stopped agent',
      project: 'dsh-persona-panel',
      phase: 'idle',
      stage: 'develop',
      updated_at: '2026-12-15T06:00:00Z',
      agents: [{ machine_id: 'm1', session_id: 's-stopped', agent: 'codex' }],
    },
    // 2. phase: idle + 旧绑定 agent（已不在 sessions 列表中）+ stage: develop -> 必须为 open
    {
      id: 't-idle-missing-session',
      title: 'Idle task with missing session',
      project: 'dsh-persona-panel',
      phase: 'idle',
      stage: 'develop',
      updated_at: '2026-12-15T05:59:00Z',
      agents: [{ machine_id: 'm1', session_id: 's-gone', agent: 'codex' }],
    },
    // 3. phase: idle 但底层 session 真实 working -> working
    {
      id: 't-idle-live-session',
      title: 'Idle phase but live working session',
      project: 'dsh-persona-panel',
      phase: 'idle',
      stage: 'develop',
      updated_at: '2026-12-15T05:58:00Z',
      agents: [{ machine_id: 'm1', session_id: 's-live-1', agent: 'codex' }],
    },
    // 4. external waiting（phase: waiting + primary_wait.kind = external + stage: develop）-> waiting，且不误入 needsYou
    {
      id: 't-ext-waiting',
      title: 'Waiting for PR review',
      project: 'dsh-persona-panel',
      phase: 'waiting',
      stage: 'develop',
      primary_wait: { kind: 'external', reason: 'Waiting for reviewer' },
      updated_at: '2026-12-15T05:57:00Z',
      agents: [{ machine_id: 'm1', session_id: 's-done', agent: 'codex' }],
    },
    // 5. 无 phase 但存在 wait（external）+ stage: review -> waiting
    {
      id: 't-legacy-ext-wait',
      title: 'Legacy external wait',
      project: 'dsh-persona-panel',
      stage: 'review',
      wait: { who: 'external', label: 'CI running' },
      updated_at: '2026-12-15T05:56:00Z',
    },
    // 6. phase: working 但绑定 session 已停（done）-> 降级为 open，不假转圈
    {
      id: 't-working-stopped-session',
      title: 'Working phase with done session',
      project: 'dsh-persona-panel',
      phase: 'working',
      stage: 'develop',
      updated_at: '2026-12-15T05:55:00Z',
      agents: [{ machine_id: 'm1', session_id: 's-done', agent: 'codex' }],
    },
    // 7. phase: working 但绑定 session 处于 waiting -> 降级为 waiting
    {
      id: 't-working-waiting-session',
      title: 'Working phase with waiting session',
      project: 'dsh-persona-panel',
      phase: 'working',
      stage: 'develop',
      updated_at: '2026-12-15T05:54:00Z',
      agents: [{ machine_id: 'm1', session_id: 's-wait', agent: 'codex' }],
    },
    // 8. phase: working + 真实 working session（且前一个旧 agent 已停）-> working
    {
      id: 't-working-real',
      title: 'Real working task',
      project: 'dsh-persona-panel',
      phase: 'working',
      stage: 'develop',
      updated_at: '2026-12-15T05:53:00Z',
      agents: [
        { machine_id: 'm1', session_id: 's-stopped', agent: 'codex' },
        { machine_id: 'm1', session_id: 's-live-2', agent: 'antigravity-desktop' },
      ],
    },
    // 9. phase: working + 未绑定 Agent（Persona 自身推进）-> working
    {
      id: 't-working-no-agent',
      title: 'Persona advancing without agent',
      project: 'dsh-persona-panel',
      phase: 'working',
      stage: 'plan',
      updated_at: '2026-12-15T05:52:00Z',
      agents: [],
    },
    // 10. 旧版 API 无 phase 字段：有 stage + 旧 agent(idle) -> open
    {
      id: 't-legacy-stopped',
      title: 'Legacy todo with stopped session',
      project: 'dsh-persona-panel',
      stage: 'develop',
      updated_at: '2026-12-15T05:51:00Z',
      agents: [{ machine_id: 'm1', session_id: 's-stopped', agent: 'codex' }],
    },
    // 11. 旧版 API 无 phase 字段：真实 working session -> working
    {
      id: 't-legacy-working',
      title: 'Legacy todo with live session',
      project: 'dsh-persona-panel',
      stage: 'develop',
      updated_at: '2026-12-15T05:50:00Z',
      agents: [{ machine_id: 'm1', session_id: 's-live-3', agent: 'claude' }],
    },
  ]

  const sessions = [
    { session_id: 's-stopped', machine_id: 'm1', title: 'Stopped', agent: 'codex', status: 'idle', updated_at: '2026-12-15T06:00:00Z' },
    { session_id: 's-done', machine_id: 'm1', title: 'Done', agent: 'codex', status: 'done', updated_at: '2026-12-15T05:59:00Z' },
    { session_id: 's-wait', machine_id: 'm1', title: 'Waiting', agent: 'codex', status: 'waiting', updated_at: '2026-12-15T05:58:00Z' },
    { session_id: 's-live-1', machine_id: 'm1', title: 'Live 1', agent: 'codex', status: 'working', updated_at: '2026-12-15T05:57:00Z' },
    { session_id: 's-live-2', machine_id: 'm1', title: 'Live 2', agent: 'antigravity-desktop', status: 'working', updated_at: '2026-12-15T05:56:00Z' },
    { session_id: 's-live-3', machine_id: 'm1', title: 'Live 3', agent: 'claude', status: 'working', updated_at: '2026-12-15T05:55:00Z' },
  ]

  const fetchImpl = async (url) => {
    if (url.endsWith('/api/v1/health')) return makeJsonResponse({ ok: true, hub_name: 'TestHub' })
    if (url.endsWith('/api/v1/machines')) return makeJsonResponse({ machines: [{ id: 'm1', online: true }] })
    if (url.endsWith('/api/v1/interactions')) return makeJsonResponse({ interactions: [] })
    if (url.includes('/api/v1/todos')) return makeJsonResponse({ todos })
    if (url.includes('/api/v1/inbox')) return makeJsonResponse({ items: [] })
    if (url.endsWith('/api/v1/sessions')) return makeJsonResponse({ sessions })
    return makeJsonResponse({}, 404)
  }

  const snap = await getAttentionSnapshot({ config: cfg, fetchImpl, now: 2_000_000, bypassCache: true })
  const byId = new Map(snap.activeTasks.map(t => [t.rawId, t]))

  assert.equal(byId.get('t-idle-old-agent')?.status, 'open')
  assert.equal(byId.get('t-idle-missing-session')?.status, 'open')
  assert.equal(byId.get('t-idle-live-session')?.status, 'working')
  assert.equal(byId.get('t-ext-waiting')?.status, 'waiting')
  assert.equal(byId.get('t-legacy-ext-wait')?.status, 'waiting')
  assert.equal(byId.get('t-working-stopped-session')?.status, 'open')
  assert.equal(byId.get('t-working-waiting-session')?.status, 'waiting')
  assert.equal(byId.get('t-working-real')?.status, 'working')
  assert.equal(byId.get('t-working-real')?.sessionRoute, '/s/m1/s-live-2')
  assert.equal(byId.get('t-working-no-agent')?.status, 'working')
  assert.equal(byId.get('t-legacy-stopped')?.status, 'open')
  assert.equal(byId.get('t-legacy-working')?.status, 'working')

  // external waiting 不应误入 needsYou
  assert.equal(snap.needsYou.length, 0)
  // 已绑定到 Todo 的 live session 不应重复出现在 activeTasks 中
  assert.equal(snap.activeTasks.filter(t => t.kind === 'session').length, 0)
})
