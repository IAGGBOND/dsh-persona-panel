const DESKTOP_PARENT_PROTOCOLS = new Set(['dsh-app:', 'dsh:', 'app:', 'electron:', 'file:'])

export interface ParsePersonaUrlOptions {
  allowRemote?: boolean
}

export type ParsePersonaUrlResult =
  | {
      ok: true
      protocol: 'http:' | 'https:'
      host: string
      port: number
      baseUrl: string
    }
  | {
      ok: false
      error: string
      protocol?: string
      host?: string
      port?: number
    }

export type ExternalBaseValidationResult =
  | { ok: true; baseUrl: string }
  | { ok: false; status: number; error: string }

export type RequestValidationResult =
  | { ok: true }
  | { ok: false; status: number; error: string }

export interface HeaderMapLike {
  get?(name: string): string | null | undefined
}

export interface RequestLike {
  url: string
  headers: HeaderMapLike
}

export function normalizeHttpOrigin(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return ''
  try {
    const u = new URL(raw.trim())
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return ''
    return u.origin
  } catch {
    return ''
  }
}

export function normalizeParentOrigin(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return ''
  const trimmed = raw.trim()
  if (DESKTOP_PARENT_PROTOCOLS.has(trimmed.toLowerCase())) {
    return trimmed.toLowerCase()
  }
  try {
    const u = new URL(trimmed)
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      return u.origin
    }
    if (DESKTOP_PARENT_PROTOCOLS.has(u.protocol)) {
      if (u.origin && u.origin !== 'null') return u.origin
      if (u.host) return `${u.protocol}//${u.host}`
      return u.protocol
    }
    return ''
  } catch {
    return ''
  }
}

export function isLoopbackHost(host: unknown): boolean {
  if (typeof host !== 'string' || !host.trim()) return false
  const normalized = host.trim().replace(/^\[|\]$/g, '').toLowerCase()
  return normalized === '127.0.0.1' || normalized === 'localhost' || normalized === '::1'
}

export function formatHostForUrl(host: unknown): string {
  const clean = String(host || '').replace(/^\[|\]$/g, '')
  return clean.includes(':') ? `[${clean}]` : clean
}

export function formatHostHeader(host: string, port: number, protocol = 'http:'): string {
  const formattedHost = formatHostForUrl(host)
  const isDefaultPort = (protocol === 'http:' && port === 80) || (protocol === 'https:' && port === 443)
  return isDefaultPort ? formattedHost : `${formattedHost}:${port}`
}

export function parsePersonaUrl(rawUrl: unknown, options: ParsePersonaUrlOptions = {}): ParsePersonaUrlResult {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { ok: false, error: 'empty-url' }
  }
  const allowRemote = options.allowRemote ?? (process.env.DSH_PERSONA_ALLOW_REMOTE === '1')
  let u: URL
  try {
    u = new URL(rawUrl.trim())
  } catch {
    return { ok: false, error: 'invalid-url' }
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    return { ok: false, error: 'unsupported-protocol' }
  }
  if (u.username || u.password) {
    return { ok: false, error: 'credentials-in-url' }
  }
  const host = u.hostname.replace(/^\[|\]$/g, '')
  if (!host) {
    return { ok: false, error: 'missing-host' }
  }
  const port = u.port ? Number(u.port) : (u.protocol === 'https:' ? 443 : 80)
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    return { ok: false, error: 'invalid-port' }
  }
  if (!allowRemote && !isLoopbackHost(host)) {
    return { ok: false, error: 'remote-upstream-blocked', protocol: u.protocol, host, port }
  }
  const hostHeader = formatHostHeader(host, port, u.protocol)
  return {
    ok: true,
    protocol: u.protocol,
    host,
    port,
    baseUrl: `${u.protocol}//${hostHeader}`,
  }
}

export function validateExternalBase(rawExternalBase: unknown, cfgBaseUrl: string): ExternalBaseValidationResult {
  if (rawExternalBase === undefined || rawExternalBase === null || rawExternalBase === '') {
    return { ok: true, baseUrl: cfgBaseUrl }
  }
  if (typeof rawExternalBase !== 'string') {
    return { ok: false, status: 400, error: '无效的 externalBase 地址' }
  }
  const trimmed = rawExternalBase.trim()
  if (!trimmed) {
    return { ok: true, baseUrl: cfgBaseUrl }
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { ok: false, status: 400, error: '无效的 externalBase 地址' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, status: 400, error: 'externalBase 仅支持 http/https 协议' }
  }
  if (parsed.username || parsed.password) {
    return { ok: false, status: 400, error: 'externalBase 不允许包含凭据' }
  }
  let cfgOrigin = ''
  try {
    cfgOrigin = new URL(cfgBaseUrl).origin
  } catch {
    cfgOrigin = ''
  }
  if (!isLoopbackHost(parsed.hostname) && parsed.origin !== cfgOrigin) {
    return { ok: false, status: 400, error: 'externalBase 仅允许本机 loopback 或 Persona 同源地址' }
  }
  return { ok: true, baseUrl: parsed.origin }
}

export function validateReadRequest(request: RequestLike | null | undefined): RequestValidationResult {
  const secFetchSite = String(request?.headers?.get?.('sec-fetch-site') || '').trim().toLowerCase()
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return { ok: false, status: 403, error: '拒绝跨站读取请求' }
  }
  const originHeader = String(request?.headers?.get?.('origin') || '').trim()
  if (originHeader) {
    let requestOrigin = ''
    try {
      requestOrigin = new URL(request?.url || '').origin
    } catch {
      requestOrigin = ''
    }
    if (!requestOrigin || originHeader !== requestOrigin) {
      return { ok: false, status: 403, error: '拒绝非同源读取请求' }
    }
  }
  return { ok: true }
}

export function validateWriteRequest(request: RequestLike): RequestValidationResult {
  const contentType = String(request.headers.get?.('content-type') || '').toLowerCase()
  if (!contentType.includes('application/json')) {
    return { ok: false, status: 415, error: 'Content-Type 必须为 application/json' }
  }
  const secFetchSite = String(request.headers.get?.('sec-fetch-site') || '').trim().toLowerCase()
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return { ok: false, status: 403, error: '拒绝跨站写入请求' }
  }
  const originHeader = String(request.headers.get?.('origin') || '').trim()
  if (originHeader) {
    let requestOrigin = ''
    try {
      requestOrigin = new URL(request.url).origin
    } catch {
      requestOrigin = ''
    }
    if (!requestOrigin || originHeader !== requestOrigin) {
      return { ok: false, status: 403, error: '拒绝非同源写入请求' }
    }
  }
  return { ok: true }
}

export function isAllowedProxyHost(hostHeader: unknown, listenPort: number | null): boolean {
  if (typeof hostHeader !== 'string' || !listenPort) return false
  const normalized = hostHeader.trim().toLowerCase()
  return (
    normalized === `127.0.0.1:${listenPort}` ||
    normalized === `localhost:${listenPort}` ||
    normalized === `[::1]:${listenPort}`
  )
}

export function isAllowedUpgradeOrigin(
  originHeader: unknown,
  listenPort: number | null,
  allowedParentOrigins: Set<string>,
): boolean {
  const origin = normalizeHttpOrigin(originHeader)
  if (!origin || !listenPort) return false
  if (
    origin === `http://127.0.0.1:${listenPort}` ||
    origin === `http://localhost:${listenPort}` ||
    origin === `http://[::1]:${listenPort}`
  ) {
    return true
  }
  return allowedParentOrigins.has(origin)
}

export function buildFrameAncestorsCsp(
  existingCsp: string | string[] | undefined,
  allowedParentOrigins: Iterable<string>,
): string {
  const list = ["'self'"]
  const seen = new Set(list)
  let hasDshInternal = false
  for (const origin of allowedParentOrigins) {
    if (!origin || seen.has(origin)) continue
    seen.add(origin)
    list.push(origin)
    if (origin === 'http://dsh.internal' || origin === 'https://dsh.internal') {
      hasDshInternal = true
    }
    try {
      const u = new URL(origin)
      if (DESKTOP_PARENT_PROTOCOLS.has(u.protocol) && !seen.has(u.protocol)) {
        seen.add(u.protocol)
        list.push(u.protocol)
      }
    } catch {}
  }
  if (hasDshInternal) {
    for (const scheme of ['dsh-app:', 'dsh:', 'app:', 'file:']) {
      if (!seen.has(scheme)) {
        seen.add(scheme)
        list.push(scheme)
      }
    }
  }
  const directive = `frame-ancestors ${list.join(' ')}`
  const existingStr = Array.isArray(existingCsp) ? existingCsp.join('; ') : existingCsp
  if (typeof existingStr !== 'string' || !existingStr.trim()) {
    return directive
  }
  if (/frame-ancestors\b/i.test(existingStr)) {
    return existingStr.replace(/frame-ancestors[^;]*/i, directive)
  }
  return `${existingStr.trim().replace(/;+$/, '')}; ${directive}`
}
