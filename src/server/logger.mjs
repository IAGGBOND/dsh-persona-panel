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

function isSilentByDefault() {
  if (process.env.DSH_PERSONA_DEBUG_LOG === '1') return false
  if (process.env.DSH_PERSONA_LOG_SILENT === '1') return true
  if (process.env.NODE_ENV === 'test') return true
  if (process.env.NODE_TEST_CONTEXT) return true
  if (Array.isArray(process.execArgv) && process.execArgv.includes('--test')) return true
  return false
}

function sanitizeMeta(meta) {
  if (!meta || typeof meta !== 'object') return {}
  const out = {}
  for (const key of Object.keys(meta)) {
    if (!SAFE_META_KEYS.has(key)) continue
    const val = meta[key]
    if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
      out[key] = val
    }
  }
  return out
}

export function extractErrorCode(err) {
  if (!err || typeof err !== 'object') return 'UNKNOWN'
  if (typeof err.code === 'string' && err.code) return err.code
  if (typeof err.name === 'string' && err.name) return err.name
  return 'ERROR'
}

export function logWarn(stage, message, meta = {}, options = {}) {
  const customLogger = typeof options.logger === 'function' ? options.logger : null
  if (!customLogger && isSilentByDefault()) return
  const payload = {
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
