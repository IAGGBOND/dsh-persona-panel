import type { HubOverview } from '../shared/types'
import type { PersonaConfig } from './config'
import { classifySource } from './engines'
import { personaHeaders, protocolWarning } from './protocol'

type Row = Record<string, unknown>
function row(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
}
function rows(value: unknown): Row[] {
  return Array.isArray(value) ? value.filter(v => v && typeof v === 'object' && !Array.isArray(v)) : []
}

// Summarize the most constrained reported window. Missing ratios are not zero usage.
export function peakUsage(payload: Row): number | undefined {
  const quota = row(payload.quota)
  const windows = rows(quota.budget)
  for (const pool of rows(quota.pools)) {
    windows.push(...rows(pool.windows))
    for (const model of rows(pool.models)) windows.push(...rows(model.windows))
  }
  const ratios = windows.map(w => w.used_ratio)
    .filter((n): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0)
  return ratios.length ? Math.round(Math.max(...ratios) * 100) : undefined
}

function count(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

// Explicit user refresh only. Keep account names, task content and raw provider errors server-side.
export async function readHubOverview(cfg: PersonaConfig, fetchImpl = fetch): Promise<HubOverview> {
  const result: HubOverview = { launchers: [] }
  if (!cfg.token || cfg.remoteBlocked) return result
  const signal = AbortSignal.timeout(8000)
  async function get(path: string): Promise<Row> {
    try {
      const res = await fetchImpl(cfg.baseUrl + '/api/v1' + path, {
        headers: { ...personaHeaders, authorization: `Bearer ${cfg.token}`, accept: 'application/json' },
        redirect: 'error', signal,
      })
      if (res.ok) return row(await res.json())
    } catch { /* Each optional module can fail independently. */ }
    return {}
  }
  const health = await get('/health')
  if (protocolWarning(health) || !Array.isArray(health.features)) return result
  const features = new Set(health.features)
  const [tasks, personal, machines] = await Promise.all([
    features.has('tasks_contracts_v1') ? get('/assistant').then(a =>
      a.tasks_kernel === true ? get('/tasks?limit=1') : undefined) : undefined,
    features.has('module.personal-todos') ? get('/modules/personal-todos/items') : undefined,
    features.has('typed_models') ? get('/machines') : undefined,
  ])
  result.tasksOpen = count(row(tasks?.counts).open)
  result.needsYou = count(row(tasks?.counts).needs_you)
  if (Array.isArray(personal?.items)) {
    result.personalOpen = rows(personal.items).filter(i => !i.done_at && !i.schedule_only).length
  }
  const id = rows(machines?.machines).find(m => m.online === true && typeof m.id === 'string')?.id
  if (typeof id !== 'string' || !id || id === '.' || id === '..') return result
  const machine = encodeURIComponent(id)
  const base = `/machines/${machine}`
  const [catalog, accounts] = await Promise.all([get(base + '/launchers'), get(base + '/agy-profiles')])
  const profiles = rows(accounts.profiles)
  if (Array.isArray(accounts.profiles)) {
    result.profiles = { signedIn: profiles.filter(p => p.signed_in === true).length, total: profiles.length }
  }
  const names = new Map<string, string>()
  for (const item of [...profiles.filter(p => p.signed_in === true), ...rows(catalog.launchers)]) {
    const name = item.launcher ?? item.name
    if (typeof name !== 'string' || !/^[\w][\w.:-]{0,127}$/.test(name)) continue
    const engine = profiles.includes(item) ? 'agy' : classifySource({ agent: item.agent, launcher: name }, { autoDiscover: false })
    if (engine && ['cursor','kiro','opencode','agy','codex','claude','gemini'].includes(engine)) names.set(name, engine)
  }
  result.launchers = await Promise.all([...names].slice(0, 8).map(async ([name, engine]) => {
    const launcher = encodeURIComponent(name)
    const [list, usage] = await Promise.all([
      get(`${base}/launchers/${launcher}/models`),
      get(`/launchers/${launcher}/quota?machine=${machine}`),
    ])
    return { engine, modelCount: Array.isArray(list.models) ? list.models.length : undefined, peakUsed: peakUsage(usage) }
  }))
  return result
}
