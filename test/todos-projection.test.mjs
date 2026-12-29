import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import vm from 'node:vm'
import { readFile } from 'node:fs/promises'

import plugin, {
  DEFAULT_ROUTES,
  TODOS_PATH,
  addDaysToDateKey,
  clearTodosCache,
  endOfDayInTimeZone,
  formatClockInTimeZone,
  formatDateKeyInTimeZone,
  getTodoProjectionSnapshot,
  handleTodosMutation,
  inferProjectFromTitle,
  projectTodosPayload,
  renderTodoProjectionMarkdown,
  resolveSafeTimeZone,
  validateTodoId,
} from '../index.mjs'

const ROOT_DIR = path.resolve(process.cwd())

test('todos projection: 需拍板置顶 + DDL 按日期升序置顶 + 无 DDL 按项目分组 + 忽略 Go 零值时间与取消项', () => {
  // Local reference time: 2026-12-29 15:00:00 +08:00
  const now = Date.parse('2026-12-29T15:00:00+08:00')
  const tz = 'Asia/Shanghai'

  const rawSessions = [
    {
      machine_id: 'mac',
      session_id: 'agy-live-1',
      agent: 'antigravity-cli',
      status: 'working',
      cwd: '/Users/demo/repo/dsh-persona-panel',
    },
    {
      machine_id: 'mac',
      session_id: 'codex-finished',
      agent: 'codex-cli',
      status: 'done',
      cwd: '/Users/demo/repo/legacy-tool',
    },
  ]

  const rawTodos = [
    // 1. Needs decision (ask) -> should float to top needsYouItems, not duplicated in dueGroups
    {
      id: 'todo_ask_1',
      title: '确认发布窗口与版本号',
      project: 'dsh-persona-panel',
      priority: 'high',
      due_date: '2026-12-29',
      ask: { question: '是否今晚 20:00 发布 v0.20.0？' },
      updated_at: '2026-12-29T06:00:00Z',
    },
    // 2. Needs review via V2 supervision state
    {
      id: 'todo_review_2',
      title: '复核数据库迁移脚本',
      supervision: {
        state: 'needs_you',
        reviews: [{ verdict: 'needs_user', reason: '请确认索引变更锁表风险' }],
      },
      updated_at: '2026-12-29T05:00:00Z',
    },
    // 3. Overdue yesterday (due_date 2026-12-28)
    {
      id: 'todo_overdue_yesterday',
      title: '补齐压测基线报告',
      project: '压测专项',
      due_date: '2026-12-28',
      updated_at: '2026-12-28T10:00:00Z',
    },
    // 4. Due today with exact timestamp earlier than now (11:00 +08:00 < 15:00 +08:00 -> overdue today!)
    {
      id: 'todo_due_today_morning',
      title: '同步早会排期纪要',
      due_at: '2026-12-29T03:00:00Z', // 11:00 +08:00
      updated_at: '2026-12-29T01:00:00Z',
    },
    // 5. Due today all-day (2026-12-29 -> due at 23:59:59.999 +08:00 -> NOT overdue at 15:00!)
    {
      id: 'todo_due_today_allday',
      title: '检查年末归档清单',
      due_date: '2026-12-29',
      updated_at: '2026-12-29T02:00:00Z',
    },
    // 6. Wait.until review node tomorrow -> treated as scheduled date item at top
    {
      id: 'todo_wait_tomorrow',
      title: '观察上游 PR 合并后 CI 结果',
      phase: 'waiting',
      waiting_kind: 'external',
      wait: {
        kind: 'external',
        reason: '等待 upstream #42 CI 跑完',
        until: '2026-12-30T02:30:00Z', // 2026-12-30 10:30 +08:00
      },
      updated_at: '2026-12-29T04:00:00Z',
    },
    // 7. Undated with active working agent + Go zero-time parked.until ("0001-01-01T00:00:00Z") trap!
    {
      id: 'todo_proj_working',
      title: '开发 Todo 投影面板',
      phase: 'working',
      stage: 'develop',
      agents: [{ machine_id: 'mac', session_id: 'agy-live-1', agent: 'antigravity-cli', cwd: '/Users/demo/repo/dsh-persona-panel' }],
      supervision: {
        state: 'working',
        progress: { step: 3, steps: 5, text: '正在编写投影纯函数与测试' },
        parked: { reason: '', until: '0001-01-01T00:00:00Z', waiting_on: '' },
      },
      updated_at: '2026-12-29T06:50:00Z',
    },
    // 8. Undated with title prefix [InfraCore] -> auto-grouped into project "InfraCore"
    {
      id: 'todo_proj_prefix',
      title: '[InfraCore] 优化连接池回收调度延迟',
      phase: 'working',
      // Bound session is actually 'done' in rawSessions -> anti-fake-spinner should downgrade to 'idle'
      agents: [{ machine_id: 'mac', session_id: 'codex-finished', agent: 'codex-cli' }],
      updated_at: '2026-12-29T03:30:00Z',
    },
    // 9. Undated ungrouped personal item
    {
      id: 'todo_ungrouped',
      title: '买咖啡豆与滤纸',
      item_type: 'personal',
      notes_preview: '中深烘拼配 500g',
      updated_at: '2026-12-29T01:20:00Z',
    },
    // 10. Cancelled item & schedule_only item & malformed null -> must be safely ignored
    {
      id: 'todo_cancelled',
      title: '已废弃旧方案',
      cancelled_at: '2026-12-28T09:00:00Z',
    },
    {
      id: 'todo_sched_only',
      title: '内部定时触发器',
      schedule_only: true,
    },
    null,
    {},
  ]

  const snap = projectTodosPayload({
    rawTodos,
    rawSessions,
    sessionsAvailable: true,
    now,
    timeZone: tz,
    tasksKernel: true,
  })

  assert.equal(snap.ok, true)
  assert.equal(snap.todayDateKey, '2026-12-29')
  assert.equal(snap.tomorrowDateKey, '2026-12-30')
  assert.equal(snap.counts.totalOpen, 9)
  assert.equal(snap.counts.needsYou, 2)
  assert.equal(snap.counts.overdue, 2) // todo_overdue_yesterday + todo_due_today_morning
  assert.equal(snap.counts.dueScheduled, 4)
  assert.equal(snap.counts.unscheduled, 3)

  // NeedsYou section
  assert.deepEqual(snap.needsYouItems.map((x) => x.id), ['todo_ask_1', 'todo_review_2'])
  assert.equal(snap.needsYouItems[0].agentBadge, 'needs_you')
  assert.equal(snap.needsYouItems[0].needsYouReason, '是否今晚 20:00 发布 v0.20.0？')
  assert.equal(snap.needsYouItems[0].isOverdue, false, '全天 due_date 在当天下午 15:00 不应误判逾期')
  assert.equal(snap.needsYouItems[1].needsYouReason, '请确认索引变更锁表风险')

  // DueGroups chronological order: 2026-12-28 -> 2026-12-29 -> 2026-12-30
  assert.deepEqual(snap.dueGroups.map((g) => g.dateKey), ['2026-12-28', '2026-12-29', '2026-12-30'])
  assert.equal(snap.dueGroups[0].isPastDay, true)
  assert.equal(snap.dueGroups[0].items[0].id, 'todo_overdue_yesterday')
  assert.equal(snap.dueGroups[0].items[0].isOverdue, true)
  assert.equal(snap.dueGroups[0].items[0].overdueDays, 1)

  // Same-day sorting on 2026-12-29: timed 11:00 first (overdue), all-day second (not overdue)
  assert.equal(snap.dueGroups[1].isToday, true)
  assert.deepEqual(snap.dueGroups[1].items.map((x) => x.id), ['todo_due_today_morning', 'todo_due_today_allday'])
  assert.equal(snap.dueGroups[1].items[0].dueTimeLabel, '11:00')
  assert.equal(snap.dueGroups[1].items[0].isOverdue, true)
  assert.equal(snap.dueGroups[1].items[0].overdueDays, 0)
  assert.equal(snap.dueGroups[1].items[1].isOverdue, false)

  // Tomorrow wait.until item
  assert.equal(snap.dueGroups[2].isTomorrow, true)
  assert.equal(snap.dueGroups[2].items[0].id, 'todo_wait_tomorrow')
  assert.equal(snap.dueGroups[2].items[0].dueKind, 'wait_until')
  assert.equal(snap.dueGroups[2].items[0].dueTimeLabel, '10:30')
  assert.equal(snap.dueGroups[2].items[0].agentBadge, 'waiting_external')

  // ProjectGroups: Go zero-time "0001-01-01T00:00:00Z" must NOT put todo_proj_working into dueGroups!
  assert.deepEqual(
    snap.projectGroups.map((g) => (g.isUngrouped ? '__ungrouped__' : g.project)),
    ['dsh-persona-panel', 'InfraCore', '__ungrouped__'],
  )
  const workingItem = snap.projectGroups[0].items[0]
  assert.equal(workingItem.id, 'todo_proj_working')
  assert.equal(workingItem.agentBadge, 'working')
  assert.equal(workingItem.agentSource, 'agy')
  assert.equal(workingItem.progress, 60) // 3/5 steps
  assert.equal(workingItem.route, '/tasks/todo_proj_working')
  assert.equal(workingItem.sessionRoute, '/s/mac/agy-live-1')
  assert.equal(workingItem.summary, '正在编写投影纯函数与测试')

  // Anti-fake-spinner verified on todo_proj_prefix
  const prefixItem = snap.projectGroups[1].items[0]
  assert.equal(prefixItem.id, 'todo_proj_prefix')
  assert.equal(prefixItem.agentBadge, 'idle')

  // Title prefix helper edge cases
  assert.equal(inferProjectFromTitle('【网关重构】整理鉴权中间件契约'), '网关重构')
  assert.equal(inferProjectFromTitle('DataSync: 修复快照序列化边界'), 'DataSync')
  assert.equal(inferProjectFromTitle('https://example.com/foo'), '')
  assert.equal(inferProjectFromTitle('TODO: 普通事项不误拆前缀'), '')
})

test('todos projection: 时区按天归档（跨午夜 UTC 转换）、最新日期在前、当天展开历史折叠、每日交付摘要与只读 Markdown 导出', () => {
  // Reference: 2026-12-29 21:00:00 +08:00 (2026-12-29T13:00:00Z)
  const now = Date.parse('2026-12-29T13:00:00Z')
  const rawTodos = [
    // Completed at 2026-12-28T17:30:00Z -> In Asia/Shanghai (+8) this is 2026-12-29 01:30 (Today!),
    // whereas in UTC this is 2026-12-28 17:30!
    {
      id: 'todo_done_cross_midnight',
      title: '完成跨引擎额度缓存优化',
      project: 'dsh-persona-panel',
      done_at: '2026-12-28T17:30:00Z',
      done_by: 'agent',
      result_report: { summary: '全部 96 条回归测试通过，秒出持久化快照。' },
    },
    // Completed later today in Asia/Shanghai (2026-12-29 14:20 +08:00) manually by user
    {
      id: 'todo_done_today_pm',
      title: '核对季度服务器账单',
      item_type: 'personal',
      done_at: '2026-12-29T06:20:00Z',
      done_by: 'user',
      notes: '# 核对季度服务器账单\n- 已确认阿里云账单无异常并归档发票\n第二行详细备注',
    },
    // Completed on 2026-12-26
    {
      id: 'todo_done_older_1',
      title: '修复侧栏搜索焦点问题',
      done_at: '2026-12-26T08:00:00Z',
      done_reason: '定位并修复输入法合成态打断问题',
      agents: [{ machine_id: 'mac', session_id: 's1', agent: 'codex' }],
    },
    // Completed on 2026-12-28 morning (+8)
    {
      id: 'todo_done_older_2',
      title: '升级本地开发依赖',
      done_at: '2026-12-28T03:15:00Z',
      notes_preview: 'esbuild 与 typescript 升级完毕',
    },
  ]

  // 1. Project in Asia/Shanghai
  const shanghaiSnap = projectTodosPayload({
    rawTodos,
    now,
    timeZone: 'Asia/Shanghai',
  })
  assert.equal(shanghaiSnap.todayDateKey, '2026-12-29')
  assert.equal(shanghaiSnap.counts.completedTotal, 4)
  assert.equal(shanghaiSnap.counts.completedToday, 2)

  // Newest date strictly first: 2026-12-29 -> 2026-12-28 -> 2026-12-26
  assert.deepEqual(
    shanghaiSnap.completedGroups.map((g) => g.dateKey),
    ['2026-12-29', '2026-12-28', '2026-12-26'],
  )
  // Today expanded by default, older collapsed by default
  assert.equal(shanghaiSnap.completedGroups[0].isToday, true)
  assert.equal(shanghaiSnap.completedGroups[0].defaultExpanded, true)
  assert.equal(shanghaiSnap.completedGroups[1].isToday, false)
  assert.equal(shanghaiSnap.completedGroups[1].defaultExpanded, false)
  assert.equal(shanghaiSnap.completedGroups[2].defaultExpanded, false)

  // Within 2026-12-29: 14:20 first, 01:30 second (reverse chronological)
  const todayItems = shanghaiSnap.completedGroups[0].items
  assert.deepEqual(todayItems.map((x) => x.id), ['todo_done_today_pm', 'todo_done_cross_midnight'])
  assert.equal(todayItems[0].doneTimeLabel, '14:20')
  assert.equal(todayItems[0].doneBy, 'user')
  assert.equal(todayItems[0].summary, '已确认阿里云账单无异常并归档发票', '应跳过与标题重复的首行 H1 并提取首条实质摘要')
  assert.equal(todayItems[1].doneTimeLabel, '01:30')
  assert.equal(todayItems[1].doneBy, 'ai')
  assert.equal(todayItems[1].summary, '全部 96 条回归测试通过，秒出持久化快照。')

  // 2. Project the exact same data in UTC -> cross-midnight item lands on 2026-12-28!
  const utcSnap = projectTodosPayload({
    rawTodos,
    now,
    timeZone: 'UTC',
  })
  assert.equal(utcSnap.counts.completedToday, 1)
  assert.equal(utcSnap.completedGroups[0].dateKey, '2026-12-29')
  assert.equal(utcSnap.completedGroups[0].items.length, 1)
  assert.equal(utcSnap.completedGroups[1].dateKey, '2026-12-28')
  assert.equal(utcSnap.completedGroups[1].items.length, 2)

  // 3. Invalid timezone gracefully falls back without throwing
  assert.ok(resolveSafeTimeZone('Mars/Olympus_Mons', 'Asia/Shanghai') === 'Asia/Shanghai')
  assert.equal(formatDateKeyInTimeZone(now, 'Asia/Shanghai'), '2026-12-29')
  assert.equal(formatClockInTimeZone(now, 'Asia/Shanghai'), '21:00')
  assert.equal(addDaysToDateKey('2026-12-29', 7), '2027-01-05')
  const eodShanghai = endOfDayInTimeZone('2026-12-29', 'Asia/Shanghai')
  assert.equal(eodShanghai, Date.parse('2026-12-29T15:59:59.999Z'))

  // 4. Read-only Markdown snapshot export structure verification
  const md = shanghaiSnap.markdownSnapshot
  assert.ok(md.startsWith('# 每日 TODO（只读快照）'))
  const idx29 = md.indexOf('## 已完成（2026-12-29）')
  const idx28 = md.indexOf('## 已完成（2026-12-28）')
  const idx26 = md.indexOf('## 已完成（2026-12-26）')
  assert.ok(idx29 > 0 && idx28 > idx29 && idx26 > idx28, 'Markdown 导出中已完成日期应最新在前')
  assert.ok(md.includes('- [x] 完成跨引擎额度缓存优化（01:30 · AI · dsh-persona-panel） — 全部 96 条回归测试通过，秒出持久化快照。'))
  assert.ok(renderTodoProjectionMarkdown({
    todayDateKey: '2026-12-29',
    tomorrowDateKey: '2026-12-30',
    timeZone: 'Asia/Shanghai',
    needsYouItems: [],
    dueGroups: [],
    projectGroups: [],
    completedGroups: [],
  }).includes('_当前暂无待办事项_'))
})

test('todos mutations & fault tolerance: 个人待办优先直写与 404 回退、勾选/顺延/精确撤销还原、离线缓存降级', async () => {
  clearTodosCache()
  const now = Date.parse('2026-12-29T10:00:00+08:00')
  const cfg = {
    baseUrl: 'http://127.0.0.1:18660',
    host: '127.0.0.1',
    port: 18660,
    protocol: 'http:',
    token: 'test-token-123',
    remoteBlocked: false,
  }

  // 1. Validate Todo ID security against path traversal
  assert.equal(validateTodoId('todo_abc123').ok, true)
  assert.equal(validateTodoId('../etc/passwd').ok, false)
  assert.equal(validateTodoId('todo/evil').ok, false)
  assert.equal(validateTodoId('').ok, false)

  // 2. Mock Persona Hub ledger to verify create (personal-todos & fallback), toggle, snooze & setDue Undo
  let personalModuleEnabled = true
  let hubOffline = false
  const calls = []
  const store = [
    {
      id: 'todo_existing_1',
      title: '准备架构评审材料',
      project: '架构组',
      due_at: '2026-12-28T09:00:00Z',
      due_date: '',
      done_at: null,
      updated_at: '2026-12-28T08:00:00Z',
    },
  ]

  const mockFetch = async (urlStr, init = {}) => {
    if (hubOffline) {
      throw new Error('connect ECONNREFUSED 127.0.0.1:18660')
    }
    const u = new URL(urlStr)
    const method = (init.method || 'GET').toUpperCase()
    const body = init.body ? JSON.parse(String(init.body)) : null
    calls.push({ method, pathname: u.pathname, search: u.search, body })

    if (method === 'GET' && u.pathname === '/api/v1/health') {
      return new Response(
        JSON.stringify({
          ok: true,
          version: '0.22.0',
          features: personalModuleEnabled
            ? ['tasks_contracts_v1', 'module.personal-todos']
            : ['tasks_contracts_v1'],
        }),
        { status: 200 },
      )
    }
    if (method === 'GET' && u.pathname === '/api/v1/sessions') {
      return new Response(JSON.stringify({ sessions: [] }), { status: 200 })
    }
    if (method === 'GET' && u.pathname === '/api/v1/modules/personal-todos/items') {
      if (!personalModuleEnabled) return new Response('Not Found', { status: 404 })
      return new Response(
        JSON.stringify({ items: [{ id: 'todo_p1', section: '日常琐事' }] }),
        { status: 200 },
      )
    }
    if (method === 'GET' && u.pathname === '/api/v1/todos') {
      return new Response(JSON.stringify({ todos: store }), { status: 200 })
    }
    if (method === 'POST' && u.pathname === '/api/v1/modules/personal-todos/items') {
      if (!personalModuleEnabled) return new Response('Not Found', { status: 404 })
      // Simulate Go DisallowUnknownFields check!
      const allowed = new Set(['title', 'notes', 'due_at', 'due_date', 'remind_at', 'priority', 'section', 'checklist'])
      for (const k of Object.keys(body || {})) {
        assert.ok(allowed.has(k), `personal-todos POST 严禁发送未知字段: ${k}`)
      }
      const created = {
        id: `todo_personal_${store.length + 1}`,
        title: body.title,
        notes_preview: body.notes || '',
        due_date: body.due_date || '',
        due_at: body.due_at || null,
        done_at: null,
        item_type: 'personal',
        updated_at: '2026-12-29T02:00:00Z',
      }
      store.push(created)
      return new Response(JSON.stringify({ item: created }), { status: 201 })
    }
    if (method === 'POST' && u.pathname === '/api/v1/todos') {
      const created = {
        id: `todo_fallback_${store.length + 1}`,
        title: body.title,
        due_date: body.due_date || '',
        done_at: null,
        updated_at: '2026-12-29T02:05:00Z',
      }
      store.push(created)
      return new Response(JSON.stringify({ todo: created }), { status: 200 })
    }
    if (method === 'PATCH' && u.pathname.startsWith('/api/v1/todos/')) {
      const id = decodeURIComponent(u.pathname.slice('/api/v1/todos/'.length))
      if (id === 'todo_busy_conflict') {
        return new Response(JSON.stringify({ code: 'todo_close_active', error: 'active worker' }), { status: 409 })
      }
      const target = store.find((x) => x.id === id)
      if (!target) return new Response(JSON.stringify({ error: 'not found' }), { status: 404 })
      // Verify Persona Go invariant: due_at and due_date must NEVER both be non-null strings
      if (body.due_at && body.due_date) {
        return new Response(JSON.stringify({ error: 'give due_at or due_date, not both' }), { status: 400 })
      }
      if (typeof body.done === 'boolean') {
        target.done_at = body.done ? '2026-12-29T02:00:00Z' : null
        target.done_by = body.done ? 'user' : ''
      }
      if ('due_at' in body || 'due_date' in body) {
        target.due_at = body.due_at || null
        target.due_date = body.due_date || ''
      }
      return new Response(JSON.stringify({ todo: target }), { status: 200 })
    }
    return new Response('Unhandled', { status: 500 })
  }

  // (a) Quick create writes directly to personal-todos module
  const createPersonalRes = await handleTodosMutation(
    { action: 'create', title: '下午寄顺丰快递', dueDate: '2026-12-29' },
    { config: cfg, fetchImpl: mockFetch, now, timeZone: 'Asia/Shanghai' },
  )
  assert.equal(createPersonalRes.ok, true)
  assert.equal(createPersonalRes.mode, 'personal-todos')
  assert.ok(createPersonalRes.snapshot.dueGroups.some((g) => g.dateKey === '2026-12-29'))

  // (b) When personal-todos module returns 404, seamlessly falls back to POST /api/v1/todos
  personalModuleEnabled = false
  const createFallbackRes = await handleTodosMutation(
    { action: 'create', title: '整理桌面下载目录' },
    { config: cfg, fetchImpl: mockFetch, now, timeZone: 'Asia/Shanghai' },
  )
  assert.equal(createFallbackRes.ok, true)
  assert.equal(createFallbackRes.mode, 'todos')

  // (c) Snooze overdue item to tomorrow (2026-12-30) and then Undo back to exact original due_at!
  const snoozed = await handleTodosMutation(
    { action: 'snooze', id: 'todo_existing_1', preset: 'tomorrow' },
    { config: cfg, fetchImpl: mockFetch, now, timeZone: 'Asia/Shanghai' },
  )
  assert.equal(snoozed.ok, true)
  assert.equal(snoozed.dueDate, '2026-12-30')
  assert.equal(store[0].due_date, '2026-12-30')
  assert.equal(store[0].due_at, null)

  const undoSnooze = await handleTodosMutation(
    { action: 'setDue', id: 'todo_existing_1', dueAt: '2026-12-28T09:00:00Z', dueDate: '' },
    { config: cfg, fetchImpl: mockFetch, now, timeZone: 'Asia/Shanghai' },
  )
  assert.equal(undoSnooze.ok, true)
  assert.equal(store[0].due_at, '2026-12-28T09:00:00.000Z')
  assert.equal(store[0].due_date, '')

  // (d) Toggle done -> sinks into completedGroups (2026-12-29), then Undo toggle -> reopens!
  const toggledDone = await handleTodosMutation(
    { action: 'toggle', id: 'todo_existing_1', done: true },
    { config: cfg, fetchImpl: mockFetch, now, timeZone: 'Asia/Shanghai' },
  )
  assert.equal(toggledDone.ok, true)
  assert.ok(toggledDone.snapshot.completedGroups[0].items.some((x) => x.id === 'todo_existing_1'))

  const toggledReopen = await handleTodosMutation(
    { action: 'toggle', id: 'todo_existing_1', done: false },
    { config: cfg, fetchImpl: mockFetch, now, timeZone: 'Asia/Shanghai' },
  )
  assert.equal(toggledReopen.ok, true)
  assert.equal(toggledReopen.snapshot.counts.completedTotal, 0)

  // (e) Active worker 409 conflict returns friendly message instead of crashing
  const conflictRes = await handleTodosMutation(
    { action: 'toggle', id: 'todo_busy_conflict', done: true },
    { config: cfg, fetchImpl: mockFetch, now, timeZone: 'Asia/Shanghai' },
  )
  assert.equal(conflictRes.ok, false)
  assert.equal(conflictRes.status, 409)
  assert.match(conflictRes.error, /AI 会话正在执行中/)

  // (f) Hub goes offline -> returns stale cached snapshot with degraded=true and preserves markdownSnapshot!
  hubOffline = true
  const staleSnap = await getTodoProjectionSnapshot({
    config: cfg,
    fetchImpl: mockFetch,
    now: now + 10_000,
    timeZone: 'Asia/Shanghai',
    bypassCache: true,
    logger: () => {},
  })
  assert.equal(staleSnap.ok, true)
  assert.equal(staleSnap.stale, true)
  assert.equal(staleSnap.degraded, true)
  assert.equal(staleSnap.health.online, false)
  assert.equal(staleSnap.counts.totalOpen, 3, '离线时应优雅保留上次缓存的待办投影')
  assert.ok(staleSnap.markdownSnapshot.includes('准备架构评审材料'))

  // (g) Fresh cold offline / unauthenticated / remoteBlocked graceful degradation
  clearTodosCache()
  const coldOffline = await getTodoProjectionSnapshot({
    config: cfg,
    fetchImpl: mockFetch,
    now,
    timeZone: 'Asia/Shanghai',
    logger: () => {},
  })
  assert.equal(coldOffline.ok, true)
  assert.equal(coldOffline.stale, false)
  assert.equal(coldOffline.degraded, true)
  assert.equal(coldOffline.health.status, 'offline')

  const unauthSnap = await getTodoProjectionSnapshot({
    config: { ...cfg, token: null },
    now,
  })
  assert.equal(unauthSnap.degraded, true)
  assert.equal(unauthSnap.health.status, 'unauthenticated')

  const blockedSnap = await getTodoProjectionSnapshot({
    config: { ...cfg, remoteBlocked: true },
    now,
  })
  assert.equal(blockedSnap.degraded, true)
  assert.equal(blockedSnap.health.status, 'blocked')
})

test('todos route: index.mjs 注册精确路由 /api/dsh-persona-panel/todos（无 :id 段）并严格执行同源读写鉴权', async () => {
  assert.equal(TODOS_PATH, '/api/dsh-persona-panel/todos')
  assert.ok(!TODOS_PATH.includes(':'), '严禁包含会导致 Cordis 整组回滚的 :id 路由段')
  assert.ok(DEFAULT_ROUTES.some((r) => r.id === 'todos' && r.path === '/__todos__'), 'DEFAULT_ROUTES 应内置 todos 标签')

  const routes = new Map()
  const cleanups = []
  const registerEffect = (fn) => {
    const dispose = fn()
    if (typeof dispose === 'function') cleanups.push(dispose)
  }
  plugin.apply({
    effect: registerEffect,
    inject(_deps, fn) {
      fn({
        effect: registerEffect,
        get(name) {
          if (name === 'connection') {
            return {
              fetch: {
                register(cfg) {
                  routes.set(cfg.path, cfg)
                  return () => routes.delete(cfg.path)
                },
              },
            }
          }
          return undefined
        },
      })
    },
    get() { return undefined },
  })

  try {
    const route = routes.get(TODOS_PATH)
    assert.ok(route, '应注册 TODOS_PATH 精确路由')
    assert.deepEqual(route.methods, ['GET', 'POST'])

    // Cross-site GET rejected with 403
    const crossGet = await route.fetch(new Request(`http://127.0.0.1:3000${TODOS_PATH}`, {
      method: 'GET',
      headers: { host: '127.0.0.1:3000', 'sec-fetch-site': 'cross-site' },
    }))
    assert.equal(crossGet.status, 403)

    // Cross-site POST rejected with 403
    const crossPost = await route.fetch(new Request(`http://127.0.0.1:3000${TODOS_PATH}`, {
      method: 'POST',
      headers: {
        host: '127.0.0.1:3000',
        'content-type': 'application/json',
        'sec-fetch-site': 'cross-site',
      },
      body: JSON.stringify({ action: 'create', title: 'evil' }),
    }))
    assert.equal(crossPost.status, 403)

    // POST without application/json rejected with 415
    const badContentType = await route.fetch(new Request(`http://127.0.0.1:3000${TODOS_PATH}`, {
      method: 'POST',
      headers: {
        host: '127.0.0.1:3000',
        origin: 'http://127.0.0.1:3000',
        'sec-fetch-site': 'same-origin',
      },
      body: '{}',
    }))
    assert.equal(badContentType.status, 415)

    // POST with malformed JSON rejected with 400
    const badJson = await route.fetch(new Request(`http://127.0.0.1:3000${TODOS_PATH}`, {
      method: 'POST',
      headers: {
        host: '127.0.0.1:3000',
        origin: 'http://127.0.0.1:3000',
        'content-type': 'application/json',
        'sec-fetch-site': 'same-origin',
      },
      body: '{broken-json',
    }))
    assert.equal(badJson.status, 400)
  } finally {
    for (const dispose of cleanups.reverse()) {
      try { dispose() } catch {}
    }
  }
})

test('client.js UI: 顶部待办标签 + 首页轻量入口 + TodoProjectionView 完整分区渲染（当天展开/历史折叠/徽标/导出）', async () => {
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  assert.ok(clientSrc.includes('TODOS_ROUTE = "/__todos__"'))
  assert.ok(clientSrc.includes('TODOS_PATH = "/api/dsh-persona-panel/todos"'))

  const dictMatch = clientSrc.match(/(?:const|var) dictionaries = (\{[\s\S]*?\n    \});?\s*\n\s*\/\/ === 3\. Styles ===/)
  assert.ok(dictMatch)
  const dictionaries = vm.runInNewContext(`(${dictMatch[1]})`)
  assert.deepEqual(Object.keys(dictionaries.zh).sort(), Object.keys(dictionaries.en).sort(), '中英双语词典必须严格对称')

  const createHarness = (lang, savedRoute = '/__todos__') => {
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
        localStorage: {
          getItem: (k) => (k === 'dsh-persona-panel:route' ? savedRoute : null),
          setItem: () => {},
        },
        setTimeout: () => 1,
        clearTimeout: () => {},
        setInterval: () => 1,
        clearInterval: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
      },
      Intl, URL, Date, Math, Number, String, Boolean, Array, Object, Map, Set,
    })
    const loadedPlugin = loadedModule.factory((id) => {
      if (id === 'react') return mockReact
      throw new Error(`Unexpected require: ${id}`)
    })
    const widgets = []
    const mainSlots = []
    const t = (k) => dictionaries[lang][k] ?? k
    loadedPlugin.apply({
      effect() {},
      locale: { register() {}, bind: () => t },
      layout: { selectPanel() {} },
      slots: {
        entries: () => [],
        inject(name, cb) {
          if (name === 'main') cb()
        },
        register(opts, comp) {
          if (opts?.name === 'main') mainSlots.push({ opts, comp })
          return () => {}
        },
      },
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
    const personaSlot = mainSlots.find((s) => s.opts?.key === 'persona')
    return {
      renderHome: (preview) => expand(homeWidget.Content({ preview })),
      renderPersona: (preview) => expand(personaSlot.comp({ t, preview })),
    }
  }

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

  // 1. HomeCommandCenter embeds Daily Todos hero card directly & removes redundant topbar Todo Board button
  const zh = createHarness('zh', '/__todos__')
  const homeTree = zh.renderHome({})
  const legacyTopbarTodoBtns = collect(homeTree, (n) => n.props?.['data-action'] === 'open-todo-board')
  assert.equal(legacyTopbarTodoBtns.length, 0, '顶栏已移除冗余待办投影按钮')
  const homeTodosSection = collect(homeTree, (n) => n.props?.['data-module'] === 'home-todos')
  assert.equal(homeTodosSection.length, 1, '首页主工作区左栏应内嵌每日待办大卡片')
  const fullTodosLink = collect(homeTodosSection[0], (n) => n.props?.['data-action'] === 'open-full-todos')
  assert.equal(fullTodosLink.length, 1, '每日待办卡片头部应提供完整待办直达链接')
  assert.ok(textOf(fullTodosLink[0]).includes('完整待办'))

  // 2. PersonaPage top tab bar renders Todos tab & TodoProjectionView with all 4 sections
  const sampleSnapshot = projectTodosPayload({
    now: Date.parse('2026-12-29T15:00:00+08:00'),
    timeZone: 'Asia/Shanghai',
    tasksKernel: true,
    rawSessions: [{ machine_id: 'mac', session_id: 's_agy', agent: 'agy', status: 'working' }],
    sessionsAvailable: true,
    rawTodos: [
      {
        id: 't_need',
        title: '拍板接口字段',
        ask: { question: '是否采用方案 B？' },
        updated_at: '2026-12-29T06:00:00Z',
      },
      {
        id: 't_overdue',
        title: '补交周报',
        due_date: '2026-12-28',
        updated_at: '2026-12-28T10:00:00Z',
      },
      {
        id: 't_proj',
        title: '实现单元测试',
        project: 'dsh-persona-panel',
        phase: 'working',
        agents: [{ machine_id: 'mac', session_id: 's_agy', agent: 'agy' }],
        updated_at: '2026-12-29T06:30:00Z',
      },
      {
        id: 't_done_today',
        title: '完成调研报告',
        done_at: '2026-12-29T05:30:00Z',
        done_by: 'agent',
        result_report: { summary: '已确认以 Persona 为唯一真相源' },
      },
      {
        id: 't_done_old',
        title: '初始化仓库配置',
        done_at: '2026-12-25T04:00:00Z',
        done_reason: '完成基础脚手架',
      },
    ],
  })

  const personaTree = zh.renderPersona({ todosSnapshot: sampleSnapshot })
  const todoTab = collect(personaTree, (n) => n.props?.className === 'dsh-persona-panel-tab' && n.props?.['data-route-id'] === 'todos')
  assert.equal(todoTab.length, 1, '顶部导航栏应渲染待办标签')
  assert.equal(todoTab[0].props['aria-pressed'], true)

  // Verify 4 sections rendered
  assert.equal(collect(personaTree, (n) => n.props?.['data-section'] === 'needs-you').length, 1)
  assert.equal(collect(personaTree, (n) => n.props?.['data-section'] === 'due-groups').length, 1)
  assert.equal(collect(personaTree, (n) => n.props?.['data-section'] === 'project-groups').length, 1)
  assert.equal(collect(personaTree, (n) => n.props?.['data-section'] === 'completed-groups').length, 1)

  // Verify quick create bar, copy & export markdown buttons, overdue snooze & AI working badge
  assert.equal(collect(personaTree, (n) => n.props?.['data-module'] === 'todo-quick-create').length, 1)
  assert.equal(collect(personaTree, (n) => n.props?.['data-action'] === 'copy-todo-markdown').length, 1)
  assert.equal(collect(personaTree, (n) => n.props?.['data-action'] === 'export-todo-markdown').length, 1)
  assert.ok(collect(personaTree, (n) => n.props?.['data-action'] === 'snooze-tomorrow').length >= 1)
  assert.ok(collect(personaTree, (n) => n.props?.['data-badge'] === 'working').length >= 1)

  // Verify completed archive: today expanded (renders summary), older date collapsed (items hidden)
  const completedTodayNode = collect(personaTree, (n) => n.props?.['data-completed-date'] === '2026-12-29')[0]
  const completedOldNode = collect(personaTree, (n) => n.props?.['data-completed-date'] === '2026-12-25')[0]
  assert.ok(completedTodayNode && completedOldNode)
  assert.equal(completedTodayNode.props['data-expanded'], 'true', '今日已完成分组应默认展开')
  assert.ok(textOf(completedTodayNode).includes('已确认以 Persona 为唯一真相源'), '今日归档应展示一句话完成摘要')
  assert.equal(completedOldNode.props['data-expanded'], 'false', '历史已完成分组应默认折叠')
  assert.ok(!textOf(completedOldNode).includes('完成基础脚手架'), '默认折叠的历史分组不应展开渲染明细行')

  // 3. Offline degraded state renders cleanly without crashing
  const degradedSnap = projectTodosPayload({
    rawTodos: [],
    degraded: true,
    degradedReason: 'offline',
    health: { online: false, authenticated: true, status: 'offline', baseUrl: 'http://127.0.0.1:18660' },
  })
  const en = createHarness('en', '/__todos__')
  const degradedTree = en.renderPersona({ todosSnapshot: degradedSnap })
  const degradedCard = collect(degradedTree, (n) => n.props?.['data-degraded-status'] === 'offline')
  assert.equal(degradedCard.length, 1)
  assert.ok(textOf(degradedCard[0]).includes('Local Persona to-do service is offline'))
})

test('client.js interactive state machine: 一句话新建、勾选完成+撤销、顺延+精确撤销、历史折叠展开与复制快照全闭环', async () => {
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  const dictMatch = clientSrc.match(/(?:const|var) dictionaries = (\{[\s\S]*?\n    \});?\s*\n\s*\/\/ === 3\. Styles ===/)
  const dictionaries = vm.runInNewContext(`(${dictMatch[1]})`)
  const t = (k) => dictionaries.zh[k] ?? k

  const now = Date.parse('2026-12-29T15:00:00+08:00')
  let backendTodos = [
    {
      id: 'todo_1',
      title: '重构日志采集器',
      project: '观测平台',
      due_at: '2026-12-28T06:00:00Z',
      due_date: '',
      done_at: null,
      phase: 'working',
      agents: [{ machine_id: 'mac', session_id: 'sess_obs', agent: 'codex' }],
      updated_at: '2026-12-28T05:00:00Z',
    },
    {
      id: 'todo_old_done',
      title: '历史归档事项',
      done_at: '2026-12-24T04:00:00Z',
      done_reason: '历史交付结论摘要',
    },
  ]

  const buildSnap = () =>
    projectTodosPayload({
      rawTodos: backendTodos,
      rawSessions: [{ machine_id: 'mac', session_id: 'sess_obs', agent: 'codex', status: 'working' }],
      sessionsAvailable: true,
      now,
      timeZone: 'Asia/Shanghai',
      tasksKernel: true,
    })

  const fetchCalls = []
  let copiedClipboard = ''
  const navigatedRoutes = []

  const mockFetch = async (urlStr, init = {}) => {
    const method = (init.method || 'GET').toUpperCase()
    const body = init.body ? JSON.parse(String(init.body)) : null
    fetchCalls.push({ url: String(urlStr), method, body })

    if (String(urlStr).startsWith('/api/dsh-persona-panel/todos')) {
      if (method === 'GET') {
        return { ok: true, status: 200, json: async () => buildSnap() }
      }
      if (method === 'POST') {
        if (body.action === 'create') {
          backendTodos.push({
            id: 'todo_created',
            title: body.title,
            due_date: body.dueDate || '',
            done_at: null,
            item_type: 'personal',
            updated_at: '2026-12-29T07:00:00Z',
          })
          return { ok: true, status: 200, json: async () => ({ ok: true, action: 'create', todoId: 'todo_created', snapshot: buildSnap() }) }
        }
        if (body.action === 'toggle') {
          const item = backendTodos.find((x) => x.id === body.id)
          item.done_at = body.done ? '2026-12-29T07:00:00Z' : null
          return { ok: true, status: 200, json: async () => ({ ok: true, action: 'toggle', todoId: body.id, done: body.done, snapshot: buildSnap() }) }
        }
        if (body.action === 'snooze') {
          const item = backendTodos.find((x) => x.id === body.id)
          item.due_at = null
          item.due_date = '2026-12-30'
          return { ok: true, status: 200, json: async () => ({ ok: true, action: 'snooze', todoId: body.id, dueDate: '2026-12-30', snapshot: buildSnap() }) }
        }
        if (body.action === 'setDue') {
          const item = backendTodos.find((x) => x.id === body.id)
          item.due_at = body.dueAt || null
          item.due_date = body.dueDate || ''
          return { ok: true, status: 200, json: async () => ({ ok: true, action: 'setDue', todoId: body.id, dueAt: item.due_at || '', dueDate: item.due_date, snapshot: buildSnap() }) }
        }
      }
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }) }
  }

  // Minimal stateful React hook simulator for PersonaPage + TodoProjectionView
  const hookStates = []
  const hookRefs = []
  let hookIdx = 0
  let refIdx = 0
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
    useState(init) {
      const idx = hookIdx++
      if (!(idx in hookStates)) {
        hookStates[idx] = typeof init === 'function' ? init() : init
      }
      const setter = (next) => {
        hookStates[idx] = typeof next === 'function' ? next(hookStates[idx]) : next
      }
      return [hookStates[idx], setter]
    },
    useEffect() {},
    useRef(init) {
      const idx = refIdx++
      if (!(idx in hookRefs)) hookRefs[idx] = { current: init }
      return hookRefs[idx]
    },
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
  }

  vm.runInNewContext(clientSrc, {
    window: {
      __ModuleLoader__: { load: (def) => { loadedModule = def } },
      localStorage: {
        getItem: (k) => (k === 'dsh-persona-panel:route' ? '/__todos__' : null),
        setItem: (k, v) => { if (k === 'dsh-persona-panel:route') navigatedRoutes.push(v) },
      },
      setTimeout: () => 1,
      clearTimeout: () => {},
      setInterval: () => 1,
      clearInterval: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    navigator: {
      clipboard: {
        writeText: async (txt) => { copiedClipboard = txt },
      },
    },
    fetch: mockFetch,
    AbortController,
    URLSearchParams,
    Intl, URL, Date, Math, Number, String, Boolean, Array, Object, Map, Set,
  })

  const loadedPlugin = loadedModule.factory((id) => {
    if (id === 'react') return mockReact
    throw new Error(`Unexpected require: ${id}`)
  })

  const mainSlots = []
  loadedPlugin.apply({
    effect() {},
    locale: { register() {}, bind: () => t },
    layout: { selectPanel() {} },
    slots: {
      entries: () => [],
      inject(name, cb) { if (name === 'main') cb() },
      register(opts, comp) {
        if (opts?.name === 'main') mainSlots.push({ opts, comp })
        return () => {}
      },
    },
    inject() {},
  })

  const personaComp = mainSlots.find((s) => s.opts?.key === 'persona').comp
  const expand = (node) => {
    if (!node || typeof node !== 'object') return node
    if (typeof node.type === 'function') return expand(node.type({ ...node.props, children: node.children }))
    return { ...node, children: Array.isArray(node.children) ? node.children.map(expand) : [] }
  }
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

  const initialSnap = buildSnap()
  const renderNow = () => {
    hookIdx = 0
    refIdx = 0
    // Pass initialSnapshot without preview mode so mutation handlers execute against mockFetch!
    const tree = expand(personaComp({ t }))
    const todoViewNodes = collect(tree, (n) => n.props?.['data-view'] === 'todo-projection')
    return { tree, view: todoViewNodes[0] }
  }

  const flushAsync = () => new Promise((resolve) => setImmediate(resolve))

  // Seed initial snapshot via state slot of TodoProjectionView by calling manual refresh
  renderNow()
  let { tree } = renderNow()
  const refreshBtn = collect(tree, (n) => n.props?.['data-action'] === 'refresh-todos')[0]
  refreshBtn.props.onClick()
  await flushAsync()
  ;({ tree } = renderNow())
  assert.ok(textOf(tree).includes('重构日志采集器'))

  // 1. Copy read-only Markdown snapshot
  const copyBtn = collect(tree, (n) => n.props?.['data-action'] === 'copy-todo-markdown')[0]
  copyBtn.props.onClick()
  await flushAsync()
  assert.ok(copiedClipboard.includes('# 每日 TODO（只读快照）'))
  assert.ok(copiedClipboard.includes('重构日志采集器'))

  const lastTodoPost = () =>
    fetchCalls.filter((c) => c.method === 'POST' && c.url.startsWith('/api/dsh-persona-panel/todos')).at(-1)

  // 2. Quick one-line create with "Today" due pill
  const todayPill = collect(tree, (n) => n.props?.['data-due-choice'] === 'today')[0]
  todayPill.props.onClick()
  ;({ tree } = renderNow())
  const createInput = collect(tree, (n) => n.props?.className === 'dsh-todos-create-input')[0]
  createInput.props.onChange({ target: { value: '回访核心内测用户' } })
  ;({ tree } = renderNow())
  const createForm = collect(tree, (n) => n.props?.['data-module'] === 'todo-quick-create')[0]
  await createForm.props.onSubmit({ preventDefault() {} })
  await flushAsync()
  ;({ tree } = renderNow())
  assert.ok(textOf(tree).includes('回访核心内测用户'))
  assert.equal(lastTodoPost().body.action, 'create')
  assert.equal(lastTodoPost().body.dueDate, '2026-12-29')
  assert.ok(fetchCalls.some((c) => c.url.includes('/api/dsh-persona-panel/attention?fresh=1')), '变更后应联动刷新 Attention')

  // 3. Snooze overdue item -> floating Undo bar appears -> click Undo restores original due_at!
  const overdueRow = collect(tree, (n) => n.props?.['data-todo-id'] === 'todo_1')[0]
  const snoozeBtn = collect(overdueRow, (n) => n.props?.['data-action'] === 'snooze-tomorrow')[0]
  snoozeBtn.props.onClick()
  await flushAsync()
  ;({ tree } = renderNow())
  const undoBar1 = collect(tree, (n) => n.props?.['data-panel'] === 'todo-undo')[0]
  assert.ok(undoBar1, '顺延后应浮现短时撤销提示条')
  assert.ok(textOf(undoBar1).includes('2026-12-30'))
  const undoBtn1 = collect(undoBar1, (n) => n.props?.['data-action'] === 'undo-todo-mutation')[0]
  undoBtn1.props.onClick()
  await flushAsync()
  assert.equal(lastTodoPost().body.action, 'setDue')
  assert.equal(lastTodoPost().body.dueAt, '2026-12-28T06:00:00Z', '撤销顺延应精确恢复原有的 dueAt 时间戳')

  // 4. Toggle checkbox to complete -> sinks into today archive -> Undo reopens!
  ;({ tree } = renderNow())
  const rowBeforeDone = collect(tree, (n) => n.props?.['data-todo-id'] === 'todo_1')[0]
  const checkbox = collect(rowBeforeDone, (n) => n.props?.['data-action'] === 'toggle-todo')[0]
  checkbox.props.onChange()
  await flushAsync()
  ;({ tree } = renderNow())
  const todayCompletedGroup = collect(tree, (n) => n.props?.['data-completed-date'] === '2026-12-29')[0]
  assert.ok(todayCompletedGroup && textOf(todayCompletedGroup).includes('重构日志采集器'), '勾选完成后应自动沉底归档至当日已完成分组')
  const undoBtn2 = collect(tree, (n) => n.props?.['data-action'] === 'undo-todo-mutation')[0]
  undoBtn2.props.onClick()
  await flushAsync()
  ;({ tree } = renderNow())
  assert.equal(backendTodos.find((x) => x.id === 'todo_1').done_at, null, '撤销勾选后应重新打开该待办')

  // 5. Toggle collapsed older completed group (2026-12-24) -> expands to show daily delivery summary
  const oldGroupBefore = collect(tree, (n) => n.props?.['data-completed-date'] === '2026-12-24')[0]
  assert.equal(oldGroupBefore.props['data-expanded'], 'false')
  const expandBtn = collect(oldGroupBefore, (n) => n.props?.['data-action'] === 'toggle-completed-date')[0]
  expandBtn.props.onClick()
  ;({ tree } = renderNow())
  const oldGroupAfter = collect(tree, (n) => n.props?.['data-completed-date'] === '2026-12-24')[0]
  assert.equal(oldGroupAfter.props['data-expanded'], 'true')
  assert.ok(textOf(oldGroupAfter).includes('历史交付结论摘要'))

  // 6. Click Agent live status badge -> navigates directly to bound active session route
  const liveRow = collect(tree, (n) => n.props?.['data-todo-id'] === 'todo_1')[0]
  const statusBadgeBtn = collect(liveRow, (n) => n.props?.['data-action'] === 'jump-agent-status')[0]
  statusBadgeBtn.props.onClick()
  assert.equal(navigatedRoutes.at(-1), '/s/mac/sess_obs', '点击 AI 执行中徽标应直达关联活跃会话')
  void initialSnap
})
