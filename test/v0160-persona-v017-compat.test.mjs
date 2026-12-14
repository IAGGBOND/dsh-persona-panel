import test from 'node:test'
import assert from 'node:assert/strict'
import { personaHeaders, protocolWarning } from '../dist/server/protocol.mjs'
import { peakUsage, readHubOverview } from '../dist/server/hub-overview.mjs'

test('v0.17.0 protocol contract headers and admission warnings', () => {
  assert.deepEqual(personaHeaders, {
    'x-persona-client': 'web/1',
    'x-persona-client-protocol': '1',
    'x-persona-min-hub-protocol': '1',
  })
  assert.equal(protocolWarning({ protocol: 1, min_client_protocol: 1 }), undefined)
  assert.equal(protocolWarning({ protocol: 1, min_client_protocol: 2 }), 'client')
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
