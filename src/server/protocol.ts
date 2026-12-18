// Persona Web v2 client protocol contract (compatible with Persona Hub >= 0.21.0).
export const personaHeaders = Object.freeze({
  'x-persona-client': 'web/1',
  'x-persona-client-protocol': '2',
  'x-persona-min-hub-protocol': '1',
})

export function protocolWarning(health?: Record<string, unknown> | null): 'client' | 'hub' | undefined {
  if (Number(health?.min_client_protocol) > Number(personaHeaders['x-persona-client-protocol'])) return 'client'
  const protocol = Number(health?.protocol)
  if (protocol > 0 && protocol < Number(personaHeaders['x-persona-min-hub-protocol'])) return 'hub'
  return undefined
}

export function supportsTasksKernel(health?: Record<string, unknown> | null): boolean {
  return Array.isArray(health?.features) && health.features.includes('tasks_contracts_v1')
}

export function buildTaskRoute(
  id?: string,
  options: { tasksKernel?: boolean; manager?: string } = {},
): string {
  const cleanId = typeof id === 'string' ? id.trim() : ''
  const manager = typeof options.manager === 'string' ? options.manager.trim() : ''
  if (options.tasksKernel) {
    const base = cleanId ? `/tasks/${encodeURIComponent(cleanId)}` : '/tasks'
    return manager ? `${base}?manager=${encodeURIComponent(manager)}` : base
  }
  const params = new URLSearchParams()
  if (cleanId) params.set('id', cleanId)
  if (cleanId && manager) params.set('manager', manager)
  const qs = params.toString()
  return qs ? `/todos?${qs}` : '/todos'
}
