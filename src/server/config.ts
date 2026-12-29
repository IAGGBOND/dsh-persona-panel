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
  PERSONA_TOKEN_ORIGIN_FILE,
  TELEMETRY_DIR,
} from './constants'
import { formatHostHeader, isLoopbackHost, parsePersonaUrl } from './security'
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
  remoteHttpsRequired?: boolean
}

export interface ReadLocalPersonaConfigOptions extends LogOptions {
  env?: NodeJS.ProcessEnv
  configPath?: string
  tokenFile?: string
  tokenOriginFile?: string
  statImpl?: (p: string) => Promise<{ mtimeMs: number; size: number }>
  readFileImpl?: (p: string, enc: BufferEncoding) => Promise<string>
  bypassCache?: boolean
  cacheTtlMs?: number
  now?: number
  settings?: Partial<PluginSettings>
  settingsFile?: string
  pluginConfig?: Record<string, unknown>
}

export interface WritePersonaTokenOptions {
  tokenFile?: string
  originFile?: string
  boundOrigin?: string
  env?: NodeJS.ProcessEnv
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

export function resolveEnvTokenScope(env: NodeJS.ProcessEnv = process.env): string {
  const explicitOrigin = env.PERSONA_TOKEN_ORIGIN?.trim() || env.DSH_PERSONA_TOKEN_ORIGIN?.trim() || ''
  if (explicitOrigin) {
    const check = resolveCanonicalTokenScope(explicitOrigin, true)
    return check.ok ? check.scope : ''
  }
  const envUrl = typeof env.PERSONA_URL === 'string' ? env.PERSONA_URL.trim() : ''
  if (envUrl) {
    const check = resolveCanonicalTokenScope(envUrl, true)
    return check.ok ? check.scope : ''
  }
  // Without an explicit PERSONA_TOKEN_ORIGIN / DSH_PERSONA_TOKEN_ORIGIN or PERSONA_URL,
  // environment tokens are strictly bound to local loopback upstreams.
  return 'loopback'
}

interface PersistedTokenRecord {
  version: 1
  token: string
  origin: string
}

function parsePersistedTokenFile(raw: string): { kind: 'record'; token: string; origin: string } | { kind: 'legacy'; token: string } | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Partial<PersistedTokenRecord>
      if (
        parsed &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        parsed.version === 1 &&
        typeof parsed.token === 'string' &&
        typeof parsed.origin === 'string'
      ) {
        const token = parsed.token.trim()
        const originCheck = resolveCanonicalTokenScope(parsed.origin, true)
        if (!token || !originCheck.ok) return null
        return { kind: 'record', token, origin: originCheck.scope }
      }
      return null
    } catch {
      return null
    }
  }
  return { kind: 'legacy', token: trimmed }
}

export function resolveCanonicalTokenScope(
  rawUrl: string | undefined | null,
  allowRemote = true,
): { ok: true; scope: string; isLoopback: boolean; protocol: 'http:' | 'https:' } | { ok: false; error: string } {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : ''
  if (!trimmed || trimmed === 'loopback') {
    return { ok: true, scope: 'loopback', isLoopback: true, protocol: 'http:' }
  }
  const parsed = parsePersonaUrl(trimmed, { allowRemote })
  if (!parsed.ok) {
    return { ok: false, error: parsed.error }
  }
  const loopback = isLoopbackHost(parsed.host)
  if (!loopback && parsed.protocol !== 'https:') {
    return { ok: false, error: 'remote-https-required' }
  }
  return {
    ok: true,
    scope: loopback ? 'loopback' : parsed.baseUrl.toLowerCase(),
    isLoopback: loopback,
    protocol: parsed.protocol,
  }
}

export async function writePersonaToken(
  value: string,
  options: WritePersonaTokenOptions = {},
): Promise<void> {
  const token = value.trim()
  const tokenFile = options.tokenFile || PERSONA_TOKEN_FILE
  const originFile = options.originFile || (options.tokenFile ? `${options.tokenFile}.origin` : PERSONA_TOKEN_ORIGIN_FILE)
  if (!token) {
    await rm(tokenFile, { force: true })
    await rm(originFile, { force: true })
    return
  }

  const env = options.env || process.env
  let candidateUrl = ''
  if (options.boundOrigin !== undefined) {
    candidateUrl = options.boundOrigin.trim()
  } else {
    const effectiveSettings = options.settings || getEffectiveSettingsSync({
      env,
      settingsFile: options.settingsFile,
      pluginConfig: options.pluginConfig,
    })
    const envUrl = typeof env.PERSONA_URL === 'string' ? env.PERSONA_URL.trim() : ''
    candidateUrl = envUrl || (typeof effectiveSettings.personaUrl === 'string' ? effectiveSettings.personaUrl.trim() : '')
  }

  const scopeCheck = resolveCanonicalTokenScope(candidateUrl, true)
  if (!scopeCheck.ok) {
    throw Object.assign(new Error(`Invalid token origin (${scopeCheck.error})`), { code: scopeCheck.error })
  }
  const targetScope = scopeCheck.scope

  await mkdir(TELEMETRY_DIR, { recursive: true, mode: 0o700 })
  // Persist token and canonical bound origin in a single atomic JSON record so readers
  // can never observe a new token paired with an old origin or partial write.
  const record: PersistedTokenRecord = {
    version: 1,
    token,
    origin: targetScope,
  }
  const serializedRecord = `${JSON.stringify(record)}\n`
  const temp = tokenFile + '.' + randomUUID() + '.tmp'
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
      await file.writeFile(serializedRecord, 'utf8')
    } finally {
      await file.close()
    }
    await rename(temp, tokenFile)
  } catch (err) {
    await rm(temp, { force: true })
    throw err
  }

  // Best-effort cleanup of legacy sidecar origin file; structured JSON tokenFile ignores it completely.
  await rm(originFile, { force: true }).catch(() => undefined)
}

export async function readTokenStatus(options: ReadLocalPersonaConfigOptions = {}) {
  const { tokenSource } = await readLocalPersonaConfig(options)
  return { tokenConfigured: tokenSource !== 'none', tokenSource }
}

export async function readLocalPersonaConfig(
  options: ReadLocalPersonaConfigOptions = {},
): Promise<PersonaConfig> {
  const env = options.env || process.env
  const configPath = options.configPath || PERSONA_HUB_CONFIG
  const tokenFile = options.tokenFile || PERSONA_TOKEN_FILE
  const originFile = options.tokenOriginFile || (options.tokenFile ? `${options.tokenFile}.origin` : PERSONA_TOKEN_ORIGIN_FILE)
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
  let hubToken: string | null = null
  let remoteBlocked = false
  let remoteHttpsRequired = false

  // 1. Read local hub.json for default loopback listen address and candidate local Hub token.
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
    if (typeof parsed?.token === 'string' && parsed.token.trim()) {
      hubToken = parsed.token.trim()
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

  // 2. Resolve upstream target URL BEFORE choosing credentials.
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
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') protocol = parsed.protocol
      if (parsed.host) host = parsed.host
      if (parsed.port) port = parsed.port
      logWarn('config.url', 'Blocked non-loopback PERSONA_URL upstream', { code: parsed.error }, options)
    } else {
      logWarn('config.url', 'Ignored invalid PERSONA_URL', { code: parsed.error }, options)
    }
  }

  const baseUrl = `${protocol}//${formatHostHeader(host, port, protocol)}`
  const loopbackUpstream = isLoopbackHost(host)
  const targetScope = loopbackUpstream ? 'loopback' : baseUrl.toLowerCase()

  // 3. Select credential bound to normalized upstream origin; enforce HTTPS for authenticated remote upstreams.
  let token: string | null = null
  let tokenSource: TokenSource = 'none'

  if (remoteBlocked) {
    return { protocol, host, port, baseUrl, token: null, tokenSource: 'none', remoteBlocked }
  }

  if (!loopbackUpstream && protocol !== 'https:') {
    remoteHttpsRequired = true
    logWarn('config.tls', 'Refused to attach Persona credential to non-HTTPS remote upstream', {
      code: 'remote-https-required',
    }, options)
    return {
      protocol,
      host,
      port,
      baseUrl,
      token: null,
      tokenSource: 'none',
      remoteBlocked,
      remoteHttpsRequired,
    }
  }

  const envTok = environmentToken(env)
  if (envTok) {
    const envScope = resolveEnvTokenScope(env)
    if (envScope && envScope === targetScope) {
      token = envTok
      tokenSource = 'env'
    } else {
      logWarn('config.env_token_origin', 'Refused to attach environment Persona token to unbound origin', {
        code: 'env-token-origin-mismatch',
      }, options)
    }
  }

  if (!token) {
    try {
      const rawTokenFile = await readFile(tokenFile, 'utf8')
      const parsedRecord = parsePersistedTokenFile(rawTokenFile)
      if (parsedRecord?.kind === 'record') {
        if (parsedRecord.origin === targetScope) {
          token = parsedRecord.token
          tokenSource = 'file'
        }
      } else if (parsedRecord?.kind === 'legacy') {
        let boundScope = 'loopback'
        try {
          const rawScope = (await readFile(originFile, 'utf8')).trim().toLowerCase()
          if (rawScope) {
            const scopeCheck = resolveCanonicalTokenScope(rawScope, true)
            boundScope = scopeCheck.ok ? scopeCheck.scope : ''
          }
        } catch (originErr) {
          const code = extractErrorCode(originErr)
          if (code !== 'ENOENT') {
            logWarn('config.token_origin', 'Failed to read Persona credential origin binding', { code }, options)
            boundScope = ''
          }
        }
        if (boundScope && boundScope === targetScope) {
          token = parsedRecord.token
          tokenSource = 'file'
        }
      }
    } catch (err) {
      const code = extractErrorCode(err)
      if (code !== 'ENOENT') logWarn('config.token', 'Failed to read Persona credential', { code }, options)
    }
  }

  // Local hub.json token is strictly restricted to local loopback upstreams.
  if (!token && loopbackUpstream && hubToken) {
    token = hubToken
    tokenSource = 'hub.json'
  }

  return {
    protocol,
    host,
    port,
    baseUrl,
    token,
    tokenSource,
    remoteBlocked,
    ...(remoteHttpsRequired ? { remoteHttpsRequired: true } : {}),
  }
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
