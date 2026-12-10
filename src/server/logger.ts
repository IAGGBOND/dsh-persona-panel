export interface LogEntry {
  level: 'warn'
  scope: 'dsh-persona-panel'
  stage: string
  message: string
  route?: string
  code?: string
  status?: number
  port?: number
  reason?: string
  method?: string
  range?: string
}

export type WarnLogger = (entry: LogEntry) => void

export interface LogOptions {
  logger?: WarnLogger
}

const SAFE_META_KEYS = new Set([
  'route',
  'stage',
  'code',
  'status',
  'port',
  'reason',
  'method',
  'range',
])

function isSilentByDefault(): boolean {
  if (process.env.DSH_PERSONA_DEBUG_LOG === '1') return false
  if (process.env.DSH_PERSONA_LOG_SILENT === '1') return true
  if (process.env.NODE_ENV === 'test') return true
  if (process.env.NODE_TEST_CONTEXT) return true
  if (Array.isArray(process.execArgv) && process.execArgv.includes('--test')) return true
  return false
}

function sanitizeMeta(meta: unknown): Record<string, string | number | boolean> {
  if (!meta || typeof meta !== 'object') return {}
  const record = meta as Record<string, unknown>
  const out: Record<string, string | number | boolean> = {}
  for (const key of Object.keys(record)) {
    if (!SAFE_META_KEYS.has(key)) continue
    const val = record[key]
    if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
      out[key] = val
    }
  }
  return out
}

export function extractErrorCode(err: unknown): string {
  if (!err || typeof err !== 'object') return 'UNKNOWN'
  const obj = err as { code?: unknown; name?: unknown }
  if (typeof obj.code === 'string' && obj.code) return obj.code
  if (typeof obj.name === 'string' && obj.name) return obj.name
  return 'ERROR'
}

export function logWarn(
  stage: string,
  message: string,
  meta: Record<string, unknown> = {},
  options: LogOptions = {},
): void {
  const customLogger = typeof options.logger === 'function' ? options.logger : null
  if (!customLogger && isSilentByDefault()) return
  const payload: LogEntry = {
    level: 'warn',
    scope: 'dsh-persona-panel',
    stage: String(stage || 'unknown'),
    message: String(message || ''),
    ...sanitizeMeta(meta),
  }
  if (customLogger) {
    customLogger(payload)
    return
  }
  console.warn('[dsh-persona-panel]', JSON.stringify(payload))
}
