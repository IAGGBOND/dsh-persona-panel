import { personaHeaders } from './protocol'
import { randomUUID } from 'node:crypto'
import { mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises'
import type { PluginSettings, TokenSource } from '../shared/types'
import {
  DEFAULT_HUB_CONFIG_CACHE_TTL_MS,
  DEFAULT_UPSTREAM_HOST,
  DEFAULT_UPSTREAM_PORT,
  MAX_PARSE_CACHE_ENTRIES,
  PERSONA_HUB_CONFIG,
  PERSONA_TOKEN_FILE,
  TELEMETRY_DIR,
} from './constants'
import { formatHostHeader, parsePersonaUrl } from './security'
import { getEffectiveSettingsSync } from './settings'
import { extractErrorCode, logWarn, type LogOptions } from './logger'

export interface PersonaConfig {
  protocol: 'http:' | 'https:'
  host: string
  port: number
  baseUrl: string
  token: string | null
  tokenSource: TokenSource
  remoteBlocked: boolean
}

export interface ReadLocalPersonaConfigOptions extends LogOptions {
  env?: NodeJS.ProcessEnv
  configPath?: string
  tokenFile?: string
  statImpl?: (p: string) => Promise<{ mtimeMs: number; size: number }>
  readFileImpl?: (p: string, enc: BufferEncoding) => Promise<string>
  bypassCache?: boolean
  cacheTtlMs?: number
  now?: number
  settings?: Partial<PluginSettings>
  settingsFile?: string
  pluginConfig?: Record<string, unknown>
}

interface HubConfigCacheEntry {
  mtimeMs: number
  size: number
  checkedAt: number
  parsed: { token?: unknown; listen?: unknown } | null
}

function parseListenAddress(listen: unknown): { host: string; port: number } | null {
  if (typeof listen !== 'string' || !listen.trim()) return null
  const raw = listen.trim()
  const idx = raw.lastIndexOf(':')
  if (idx < 0) return null
  const hostPart = raw.slice(0, idx).replace(/^\[|\]$/g, '').trim()
  const portNum = Number(raw.slice(idx + 1))
  if (!Number.isInteger(portNum) || portNum <= 0 || portNum > 65535) return null
  const host = !hostPart || hostPart === '0.0.0.0' || hostPart === '::' ? DEFAULT_UPSTREAM_HOST : hostPart
  return { host, port: portNum }
}

const hubConfigCache = new Map<string, HubConfigCacheEntry>()

export function clearPersonaConfigCache(): void {
  hubConfigCache.clear()
}

export function environmentToken(env: NodeJS.ProcessEnv = process.env): string | null {
  return env.PERSONA_TOKEN?.trim() || env.DSH_PERSONA_TOKEN?.trim() || null
}

export async function writePersonaToken(value: string): Promise<void> {
  const token = value.trim()
  if (!token) {
    await rm(PERSONA_TOKEN_FILE, { force: true })
    return
  }
  await mkdir(TELEMETRY_DIR, { recursive: true, mode: 0o700 })
  // Replace atomically so readers never see partial credentials or inherit old permissions.
  const temp = PERSONA_TOKEN_FILE + '.' + randomUUID() + '.tmp'
  const file = await open(temp, 'wx', 0o600)
  try {
    try {
      if (process.platform !== 'win32') {
        try {
          await file.chmod(0o600)
        } catch (err) {
          // The temporary file was already opened with mode 0600.
          const code = extractErrorCode(err)
          if (code !== 'ENOSYS' && code !== 'EOPNOTSUPP') throw err
        }
      }
      await file.writeFile(token, 'utf8')
    } finally {
      await file.close()
    }
    await rename(temp, PERSONA_TOKEN_FILE)
  } catch (err) {
    await rm(temp, { force: true })
    throw err
  }
}

export async function readTokenStatus() {
  const { tokenSource } = await readLocalPersonaConfig()
  return { tokenConfigured: tokenSource !== 'none', tokenSource }
}

export async function readLocalPersonaConfig(
  options: ReadLocalPersonaConfigOptions = {},
): Promise<PersonaConfig> {
  const env = options.env || process.env
  const configPath = options.configPath || PERSONA_HUB_CONFIG
  const statImpl = options.statImpl || stat
  const readFileImpl = options.readFileImpl || readFile
  const bypassCache = options.bypassCache === true
  const cacheTtlMs = typeof options.cacheTtlMs === 'number' && options.cacheTtlMs >= 0
    ? options.cacheTtlMs
    : DEFAULT_HUB_CONFIG_CACHE_TTL_MS
  const now = typeof options.now === 'number' ? options.now : Date.now()

  let protocol: 'http:' | 'https:' = 'http:'
  let host = DEFAULT_UPSTREAM_HOST
  let port = DEFAULT_UPSTREAM_PORT
  let token = environmentToken(env)
  let tokenSource: TokenSource = token ? 'env' : 'none'
  // Only hub.json is cached. External rotations and deletions apply on the next read.
  if (!token) {
    try {
      token = (await readFile(options.tokenFile || PERSONA_TOKEN_FILE, 'utf8')).trim() || null
      if (token) tokenSource = 'file'
    } catch (err) {
      const code = extractErrorCode(err)
      if (code !== 'ENOENT') logWarn('config.token', 'Failed to read Persona credential', { code }, options)
    }
  }
  let remoteBlocked = false

  try {
    let parsed: { token?: unknown; listen?: unknown } | null = null
    const cached = !bypassCache ? hubConfigCache.get(configPath) : null
    if (cached && cacheTtlMs > 0 && now - cached.checkedAt < cacheTtlMs) {
      parsed = cached.parsed
    } else {
      const info = await statImpl(configPath)
      if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
        cached.checkedAt = now
        parsed = cached.parsed
      } else {
        const raw = await readFileImpl(configPath, 'utf8')
        parsed = JSON.parse(raw) as { token?: unknown; listen?: unknown }
        if (!bypassCache) {
          if (hubConfigCache.size >= MAX_PARSE_CACHE_ENTRIES && !hubConfigCache.has(configPath)) {
            const firstKey = hubConfigCache.keys().next().value
            if (firstKey !== undefined) hubConfigCache.delete(firstKey)
          }
          hubConfigCache.set(configPath, {
            mtimeMs: info.mtimeMs,
            size: info.size,
            checkedAt: now,
            parsed,
          })
        }
      }
    }
    if (!token && typeof parsed?.token === 'string' && parsed.token.trim()) {
      token = parsed.token.trim()
      tokenSource = 'hub.json'
    }
    const listen = parseListenAddress(parsed?.listen)
    if (listen) {
      host = listen.host
      port = listen.port
    }
  } catch (err) {
    if (!bypassCache) hubConfigCache.delete(configPath)
    const code = extractErrorCode(err)
    if (code !== 'ENOENT') {
      logWarn('config.read', 'Failed to read or parse local Persona config', { code }, options)
    }
  }

  const effectiveSettings = options.settings || getEffectiveSettingsSync({
    env,
    settingsFile: options.settingsFile,
    pluginConfig: options.pluginConfig,
  })
  const envUrl = typeof env.PERSONA_URL === 'string' ? env.PERSONA_URL.trim() : ''
  const targetUrl = envUrl || (typeof effectiveSettings.personaUrl === 'string' ? effectiveSettings.personaUrl.trim() : '')
  const allowRemote = env.DSH_PERSONA_ALLOW_REMOTE !== undefined
    ? (env.DSH_PERSONA_ALLOW_REMOTE === '1' || String(env.DSH_PERSONA_ALLOW_REMOTE).trim().toLowerCase() === 'true')
    : Boolean(effectiveSettings.allowRemote)
  if (targetUrl) {
    const parsed = parsePersonaUrl(targetUrl, { allowRemote })
    if (parsed.ok) {
      protocol = parsed.protocol
      host = parsed.host
      port = parsed.port
    } else if (parsed.error === 'remote-upstream-blocked') {
      remoteBlocked = true
      logWarn('config.url', 'Blocked non-loopback PERSONA_URL upstream', { code: parsed.error }, options)
    } else {
      logWarn('config.url', 'Ignored invalid PERSONA_URL', { code: parsed.error }, options)
    }
  }

  const baseUrl = `${protocol}//${formatHostHeader(host, port, protocol)}`
  return { protocol, host, port, baseUrl, token, tokenSource, remoteBlocked }
}

export async function probePersonaHealth(
  cfg: Pick<PersonaConfig, 'baseUrl' | 'remoteBlocked'> | null | undefined,
  options: LogOptions = {},
): Promise<boolean> {
  if (!cfg || cfg.remoteBlocked) return false
  try {
    const res = await fetch(`${cfg.baseUrl}/api/v1/health`, {
      headers: { ...personaHeaders, accept: 'application/json' },
      signal: AbortSignal.timeout(1_500),
    })
    return res.ok
  } catch (err) {
    logWarn('config.health', 'Persona health probe failed', { code: extractErrorCode(err) }, options)
    return false
  }
}
