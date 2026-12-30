import path from 'node:path'
import { homedir, hostname } from 'node:os'

export const PLUGIN_NAME = 'dsh-persona-panel-host'
export const PLUGIN_VERSION = '0.20.1'
export const LAUNCH_PATH = '/api/dsh-persona-panel/launch'
export const SESSIONS_PATH = '/api/dsh-persona-panel/sessions'
export const FILE_PATH = '/api/dsh-persona-panel/file'
export const TELEMETRY_PATH = '/api/dsh-persona-panel/telemetry'
export const ARCHIVE_PATH = '/api/dsh-persona-panel/archive'
export const ANALYTICS_PATH = '/api/dsh-persona-panel/analytics'
export const ATTENTION_PATH = '/api/dsh-persona-panel/attention'
export const PROMOTE_PATH = '/api/dsh-persona-panel/promote'
export const QUOTAS_PATH = '/api/dsh-persona-panel/quotas'
export const QUOTA_PROVIDERS_PATH = '/api/dsh-persona-panel/quotas/providers'
export const QUOTA_REFRESH_PATH = '/api/dsh-persona-panel/quotas/refresh'
export const TOKEN_PATH = '/api/dsh-persona-panel/token'
export const SETTINGS_PATH = '/api/dsh-persona-panel/settings'
export const DOCS_PATH = '/api/dsh-persona-panel/docs'
export const TODOS_PATH = '/api/dsh-persona-panel/todos'

export const DEFAULT_UPSTREAM_HOST = '127.0.0.1'
export const DEFAULT_UPSTREAM_PORT = 18660
export const DEFAULT_PROXY_PORT = 18661
export const DEFAULT_PROXY_PORT_MAX = 18680
export const DEFAULT_MACHINE_ID = hostname() || 'local'
export const PROXY_AUTH_PLACEHOLDER_TOKEN = '__dsh_proxy_auth__'
export const PROXY_LAUNCH_QUERY_PARAM = '__dsh_launch'
export const PROXY_SESSION_COOKIE_NAME = '__dsh_proxy_sid'
export const PROXY_CLIENT_TOKEN_PREFIX = '__dsh_ps_'

export const PERSONA_HUB_CONFIG = path.join(homedir(), '.persona', 'hub.json')
export const TELEMETRY_DIR = path.join(homedir(), '.dsh', 'data', 'dsh-persona-panel')
export const TELEMETRY_FILE = path.join(TELEMETRY_DIR, 'telemetry.jsonl')
export const QUOTA_PROVIDERS_FILE = path.join(TELEMETRY_DIR, 'quota-providers.json')
export const QUOTAS_CACHE_FILE = path.join(TELEMETRY_DIR, 'quotas-cache.json')
export const PERSONA_TOKEN_FILE = path.join(TELEMETRY_DIR, 'persona-token')
export const PERSONA_TOKEN_ORIGIN_FILE = path.join(TELEMETRY_DIR, 'persona-token.origin')
export const SETTINGS_FILE = path.join(TELEMETRY_DIR, 'settings.json')
export const DOCS_FILE = path.join(TELEMETRY_DIR, 'doc-favorites.json')
export const DSH_LEDGER_FILE = path.join(homedir(), '.dsh', 'data', 'dsh-home', 'ledger.json')

export const MAX_TEXT_BYTES = 1024 * 1024
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024
export const DEFAULT_GHOST_GRACE_MS = 30_000
export const DEFAULT_MAX_SNAPSHOTS = 500
export const DEFAULT_MAX_LAST_TURNS = 500
export const DEFAULT_SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1000
export const DEFAULT_MAX_TELEMETRY_BYTES = 5 * 1024 * 1024
export const DEFAULT_MAX_PROXY_HTML_BYTES = 5 * 1024 * 1024
export const DEFAULT_PROXY_HTTP_TIMEOUT_MS = 30_000
export const DEFAULT_PROXY_WS_CONNECT_TIMEOUT_MS = 15_000
export const DEFAULT_PROXY_WS_IDLE_TIMEOUT_MS = 300_000
export const DEFAULT_HUB_CONFIG_CACHE_TTL_MS = 2_000
export const DEFAULT_RAW_SESSIONS_CACHE_TTL_MS = 2_500
export const DEFAULT_ATTENTION_CACHE_TTL_MS = 5_000
export const DEFAULT_TODOS_CACHE_TTL_MS = 3_000
export const DEFAULT_PARSE_CACHE_IDLE_TTL_MS = 5 * 60 * 1000
export const DEFAULT_STARTUP_TAIL_BYTES = 64 * 1024
export const MAX_TELEMETRY_TEXT_CHARS = 4096
export const MAX_PARSE_CACHE_ENTRIES = 32

export const IMAGE_MIME = new Map<string, string>([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
  ['.svg', 'image/svg+xml'],
  ['.avif', 'image/avif'],
])

export function toPositiveInt(v: unknown): number {
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0
}

export { classifySource } from './engines'

export function folderName(cwd: unknown, fallback = '未分组'): string {
  if (typeof cwd !== 'string' || cwd.trim() === '') return fallback
  const cleaned = cwd.replace(/[\\/]+$/, '')
  const parts = cleaned.split(/[\\/]/).filter(Boolean)
  return parts.length > 0 ? parts[parts.length - 1] : cleaned
}
