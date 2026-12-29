import test from 'node:test'
import assert from 'node:assert/strict'
import { buildTaskRoute, personaHeaders, protocolWarning, supportsTasksKernel } from '../dist/server/protocol.mjs'
import { peakUsage, readHubOverview } from '../dist/server/hub-overview.mjs'
import { clearAttentionCache, getAttentionSnapshot, promoteDshSession } from '../dist/server/attention.mjs'
import { buildGlassThemeInject, GLASS_THEME_PRESETS } from '../dist/server/boot-inject.mjs'

test('v0.17.0 protocol contract headers and admission warnings', () => {
  assert.deepEqual(personaHeaders, {
    'x-persona-client': 'web/1',
    'x-persona-client-protocol': '2',
    'x-persona-min-hub-protocol': '1',
  })
  assert.equal(protocolWarning({ protocol: 1, min_client_protocol: 2 }), undefined)
  assert.equal(protocolWarning({ protocol: 1, min_client_protocol: 3 }), 'client')
  assert.equal(protocolWarning({ protocol: 0, min_client_protocol: 0 }), undefined)
})

test('v0.17.0 quota summary handles budget pools and never exposes account payload', () => {
  assert.equal(peakUsage({ quota: { budget: [{ used_ratio: .42 }], pools: [{ windows: [{ used_ratio: .91 }] }] } }), 91)
  assert.equal(peakUsage({ quota: { budget: [{ used_ratio: '91%' }] } }), undefined)
})

test('v0.17.0 Hub overview uses feature gates and current routes', async () => {
  const calls = []
  const cfg = { baseUrl: 'http://hub', token: 'opaque', remoteBlocked: false }
  const data = await readHubOverview(cfg, async (url) => {
    calls.push(url)
    const path = new URL(url).pathname
    const body = path.endsWith('/health')
      ? { protocol: 1, min_client_protocol: 1, features: ['tasks_contracts_v1', 'module.personal-todos', 'typed_models'] }
      : path.endsWith('/assistant') ? { tasks_kernel: true }
      : path.endsWith('/tasks') ? { counts: { open: 3, needs_you: 1 } }
      : path.endsWith('/personal-todos/items') ? { items: [{ done_at: null }, { done_at: 'now' }] }
      : path.endsWith('/machines') ? { machines: [{ id: 'm1', online: true }] }
      : path.endsWith('/agy-profiles') ? { profiles: [{ id: 'a', signed_in: true }, { id: 'b', signed_in: false }] }
      : path.endsWith('/launchers') ? { launchers: [{ name: 'cursor', agent: 'cursor' }] }
      : path.includes('/models') ? { models: [{ id: 'x' }] }
      : { quota: { budget: [{ used_ratio: .5 }] } }
    return new Response(JSON.stringify(body), { status: 200 })
  })
  assert.deepEqual(data, {
    tasksOpen: 3, needsYou: 1, personalOpen: 1,
    profiles: { signedIn: 1, total: 2 },
    launchers: [{ engine: 'cursor', modelCount: 1, peakUsed: 50 }],
  })
  assert.ok(calls.every(url => !url.includes('a') || !url.includes('opaque')))
})

test('v0.22.0-beta.1 task route helpers switch to /tasks/:id when tasks_contracts_v1 is enabled and fall back to /todos?id= for legacy hubs', () => {
  assert.equal(supportsTasksKernel({ features: ['tasks_contracts_v1'] }), true)
  assert.equal(supportsTasksKernel({ features: ['typed_models'] }), false)
  assert.equal(supportsTasksKernel(null), false)

  assert.equal(buildTaskRoute('todo_51', { tasksKernel: true }), '/tasks/todo_51')
  assert.equal(buildTaskRoute('todo_51', { tasksKernel: true, manager: 'team-a' }), '/tasks/todo_51?manager=team-a')
  assert.equal(buildTaskRoute('', { tasksKernel: true }), '/tasks')
  assert.equal(buildTaskRoute('todo_51', { tasksKernel: false }), '/todos?id=todo_51')
  assert.equal(buildTaskRoute('todo_51', { tasksKernel: false, manager: 'team-a' }), '/todos?id=todo_51&manager=team-a')
  assert.equal(buildTaskRoute('', { tasksKernel: false }), '/todos')
})

test('v0.22.0-beta.1 attention snapshot and promote route use /tasks/:id when Hub advertises tasks_contracts_v1', async () => {
  clearAttentionCache()
  const cfg = { baseUrl: 'http://127.0.0.1:18660', token: 'tok', remoteBlocked: false }
  const fakeFetch = async (url) => {
    const p = new URL(url).pathname
    if (p.endsWith('/health')) {
      return new Response(JSON.stringify({ ok: true, protocol: 2, min_client_protocol: 2, version: '0.22.0-beta.1', features: ['tasks_contracts_v1', 'typed_models'] }), { status: 200 })
    }
    if (p.endsWith('/todos')) {
      return new Response(JSON.stringify({
        todos: [
          { id: 'task-1', title: 'Active Long Task', stage: 'develop', updated_at: '2026-12-18T09:00:00Z', ask: { question: 'Approve deploy?' } },
          { id: 'task-done', title: 'Finished Task', done_at: '2026-12-18T08:00:00Z' },
        ],
      }), { status: 200 })
    }
    return new Response(JSON.stringify({ machines: [], interactions: [], items: [], sessions: [] }), { status: 200 })
  }

  const snap = await getAttentionSnapshot({ config: cfg, bypassCache: true, fetchImpl: fakeFetch })
  assert.equal(snap.activeTasks[0]?.route, '/tasks/task-1')
  assert.equal(snap.needsYou[0]?.route, '/tasks/task-1')
  assert.equal(snap.recentDeliveries[0]?.route, '/tasks/task-done')

  // promoteDshSession picks up cached tasks_contracts_v1 capability without extra /health fetch
  const promoted = await promoteDshSession(
    { title: 'Promoted Task' },
    {
      config: cfg,
      fetchImpl: async (url) => {
        assert.equal(url, 'http://127.0.0.1:18660/api/v1/todos')
        return new Response(JSON.stringify({ todo: { id: 'task-new' } }), { status: 200 })
      },
    },
  )
  assert.equal(promoted.ok, true)
  assert.equal(promoted.route, '/tasks/task-new')
  clearAttentionCache()
})

test('v0.22.0-beta.1 glass theme protects sticky status bars and turn-capsule from L0 transparency ghosting across all presets', () => {
  for (const preset of ['smoky', 'clear', 'solid', 'midnight', 'obsidian']) {
    const css = buildGlassThemeInject(preset)
    const tokens = GLASS_THEME_PRESETS[preset]

    // L0 canvas transparency excludes .sticky elements so sticky bars do not bleed through
    assert.ok(css.includes('.bg-page:not(.sticky)'), `${preset}: L0 should exclude .sticky from .bg-page`)
    assert.ok(css.includes('.bg-canvas:not(.sticky)'), `${preset}: L0 should exclude .sticky from .bg-canvas`)
    assert.ok(css.includes('.bg-page\\\\/95:not(.sticky)') || css.includes('.bg-page\\/95:not(.sticky)'), `${preset}: L0 should exclude .sticky from .bg-page/95`)

    // L2 covers sticky bg-page/bg-canvas bars and live TurnStatusCapsule using unified CSS variables backed by preset l2Bg/l2Blur
    assert.ok(css.includes('.sticky:is(.bg-page, .bg-canvas,'), `${preset}: L2 should style sticky bg-page/bg-canvas bars`)
    assert.ok(css.includes('.turn-capsule:not([data-surface="plain"])'), `${preset}: L2 should style non-plain .turn-capsule`)
    assert.ok(css.includes('.turn-capsule.sticky'), `${preset}: L2 should style sticky .turn-capsule`)
    assert.ok(css.includes(`--dsh-l2-bg: ${tokens.l2Bg} !important;`), `${preset}: should declare --dsh-l2-bg token`)
    assert.ok(css.includes(`--dsh-l2-blur: ${tokens.l2Blur} !important;`), `${preset}: should declare --dsh-l2-blur token`)
    assert.ok(css.includes(`color-mix(in srgb, var(--status-working) 10%, var(--dsh-l2-bg, ${tokens.l2Bg}))`), `${preset}: warm glow capsule should mix with --dsh-l2-bg`)
    assert.ok(css.includes(`background-color: var(--dsh-l2-bg, ${tokens.l2Bg}) !important;`), `${preset}: should emit unified var(--dsh-l2-bg)`)
    assert.ok(css.includes(`backdrop-filter: var(--dsh-l2-blur, ${tokens.l2Blur}) !important;`), `${preset}: should emit unified var(--dsh-l2-blur)`)

    // Anti-double-blur drops nested backdrop-filter inside header, .sticky, and [data-chat-dock]
    assert.ok(
      css.includes(':is(header, .sticky, [data-chat-dock]) :is(.turn-capsule, .bg-surface, [data-surface], [class*="bg-[var(--surface)]"])'),
      `${preset}: anti-double-blur should cover nested capsules/surfaces in header, .sticky, and [data-chat-dock]`,
    )
  }
})
