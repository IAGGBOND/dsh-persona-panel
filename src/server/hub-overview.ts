import type { HubOverview } from '../shared/types'
import type { PersonaConfig } from './config'
import { classifySource } from './engines'
import { personaHeaders, protocolWarning } from './protocol'

type Row = Record<string, unknown>

const SUPPORTED_HUB_LAUNCHER_ENGINES = new Set([
  'cursor',
  'kiro',
  'opencode',
  'agy',
  'codex',
  'gemini',
])

function asRow(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : {}
}

function asRows(value: unknown): Row[] {
  if (!Array.isArray(value)) return []
  return value.filter((v): v is Row => Boolean(v && typeof v === 'object' && !Array.isArray(v)))
}

// Summarize the most constrained reported window. Missing ratios are not zero usage.
export function peakUsage(payload: Row): number | undefined {
  const quota = asRow(payload.quota)
  const windows = [...asRows(quota.budget)]
  for (const pool of asRows(quota.pools)) {
    windows.push(...asRows(pool.windows))
    for (const model of asRows(pool.models)) {
      windows.push(...asRows(model.windows))
    }
  }
  const ratios = windows
    .map((w) => w.used_ratio)
    .filter((n): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0)
  if (ratios.length === 0) return undefined
  return Math.round(Math.max(...ratios) * 100)
}

function nonNegativeInt(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
    return value
  }
  return undefined
}

// Explicit user refresh only. Keep account names, task content and raw provider errors server-side.
export async function readHubOverview(cfg: PersonaConfig, fetchImpl = fetch): Promise<HubOverview> {
  const result: HubOverview = { launchers: [] }
  if (!cfg.token || cfg.remoteBlocked) return result

  const signal = AbortSignal.timeout(8_000)
  const fetchModuleRow = async (subPath: string): Promise<Row> => {
    try {
      const res = await fetchImpl(`${cfg.baseUrl}/api/v1${subPath}`, {
        headers: {
          ...personaHeaders,
          authorization: `Bearer ${cfg.token}`,
          accept: 'application/json',
        },
        redirect: 'error',
        signal,
      })
      if (res.ok) {
        return asRow(await res.json())
      }
    } catch {
      // Each optional Hub module can fail independently without failing the overview.
    }
    return {}
  }

  const health = await fetchModuleRow('/health')
  if (protocolWarning(health) || !Array.isArray(health.features)) {
    return result
  }

  const features = new Set(health.features)
  const [tasks, personal, machines] = await Promise.all([
    features.has('tasks_contracts_v1')
      ? fetchModuleRow('/assistant').then((assistant) =>
          assistant.tasks_kernel === true ? fetchModuleRow('/tasks?limit=1') : undefined,
        )
      : undefined,
    features.has('module.personal-todos')
      ? fetchModuleRow('/modules/personal-todos/items')
      : undefined,
    features.has('typed_models')
      ? fetchModuleRow('/machines')
      : undefined,
  ])

  result.tasksOpen = nonNegativeInt(asRow(tasks?.counts).open)
  result.needsYou = nonNegativeInt(asRow(tasks?.counts).needs_you)
  if (Array.isArray(personal?.items)) {
    result.personalOpen = asRows(personal.items).filter((item) => !item.done_at && !item.schedule_only).length
  }

  const onlineMachine = asRows(machines?.machines).find(
    (m) => m.online === true && typeof m.id === 'string',
  )
  const machineId = onlineMachine?.id
  if (typeof machineId !== 'string' || !machineId || machineId === '.' || machineId === '..') {
    return result
  }

  const encodedMachine = encodeURIComponent(machineId)
  const machineBase = `/machines/${encodedMachine}`
  const [catalog, accounts] = await Promise.all([
    fetchModuleRow(`${machineBase}/launchers`),
    fetchModuleRow(`${machineBase}/agy-profiles`),
  ])

  const profiles = asRows(accounts.profiles)
  if (Array.isArray(accounts.profiles)) {
    const signedInCount = profiles.filter((p) => p.signed_in === true).length
    result.profiles = { signedIn: signedInCount, total: profiles.length }
  }

  const signedInProfiles = profiles.filter((p) => p.signed_in === true)
  const profileSet = new Set(signedInProfiles)
  const launcherMap = new Map<string, string>()
  for (const item of [...signedInProfiles, ...asRows(catalog.launchers)]) {
    const rawName = item.launcher ?? item.name
    if (typeof rawName !== 'string' || !/^[\w][\w.:-]{0,127}$/.test(rawName)) {
      continue
    }
    const engine = profileSet.has(item)
      ? 'agy'
      : classifySource({ agent: item.agent, launcher: rawName }, { autoDiscover: false })
    if (engine && SUPPORTED_HUB_LAUNCHER_ENGINES.has(engine)) {
      launcherMap.set(rawName, engine)
    }
  }

  const selectedLaunchers = [...launcherMap.entries()].slice(0, 8)
  result.launchers = await Promise.all(
    selectedLaunchers.map(async ([name, engine]) => {
      const encodedLauncher = encodeURIComponent(name)
      const [list, usage] = await Promise.all([
        fetchModuleRow(`${machineBase}/launchers/${encodedLauncher}/models`),
        fetchModuleRow(`/launchers/${encodedLauncher}/quota?machine=${encodedMachine}`),
      ])
      return {
        engine,
        modelCount: Array.isArray(list.models) ? list.models.length : undefined,
        peakUsed: peakUsage(usage),
      }
    }),
  )
  return result
}
