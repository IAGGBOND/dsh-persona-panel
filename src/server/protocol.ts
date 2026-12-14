// Persona Web v1 contract. Do not claim Web-only feature flags or an app build.
export const personaHeaders = Object.freeze({
  'x-persona-client': 'web/1',
  'x-persona-client-protocol': '1',
  'x-persona-min-hub-protocol': '1',
})

export function protocolWarning(health?: Record<string, unknown> | null): 'client' | 'hub' | undefined {
  if (Number(health?.min_client_protocol) > Number(personaHeaders['x-persona-client-protocol'])) return 'client'
  const protocol = Number(health?.protocol)
  if (protocol > 0 && protocol < Number(personaHeaders['x-persona-min-hub-protocol'])) return 'hub'
  return undefined
}
