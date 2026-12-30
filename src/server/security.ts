const DESKTOP_PARENT_PROTOCOLS = new Set(['dsh-app:', 'dsh:', 'app:', 'electron:', 'file:'])
const TRUSTED_DESKTOP_CALLER_PROTOCOLS = new Set(['dsh-app:', 'dsh:', 'app:', 'electron:'])
const DSH_INTERNAL_HOST = 'dsh.internal'
const DSH_INTERNAL_ORIGINS = new Set(['http://dsh.internal', 'https://dsh.internal'])
const LOOPBACK_AUTHORITIES = ['localhost', '127.0.0.1', '[::1]']
const REQUEST_FETCH_SITES = new Set(['cross-site', 'same-site', 'same-origin', 'none'])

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

export interface RequestValidationOptions {
  requireSourceHeader?: boolean
  strictLoopbackPort?: boolean
}

export function normalizeSafeRelativePath(rawPath: unknown): string | null {
  if (typeof rawPath !== 'string') return null
  const trimmed = rawPath.trim()
  if (!trimmed || trimmed.length > 2048) return null
  if (/[\x00-\x1f\x7f\\]/.test(trimmed)) return null
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null
  try {
    const sentinel = 'http://127.0.0.1:1'
    const parsed = new URL(trimmed, sentinel)
    if (
      parsed.origin !== sentinel ||
      parsed.protocol !== 'http:' ||
      parsed.hostname !== '127.0.0.1' ||
      parsed.port !== '1' ||
      parsed.username ||
      parsed.password ||
      !parsed.pathname.startsWith('/') ||
      parsed.pathname.startsWith('//')
    ) {
      return null
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`
  } catch {
    return null
  }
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

export function sanitizeHttpUrl(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const trimmed = raw.trim()
  if (!trimmed) return ''
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    if (parsed.username || parsed.password) return ''
    return parsed.href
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

function matchesHostWithOptionalPort(header: string, host: string): boolean {
  if (header === host) return true
  if (!header.startsWith(`${host}:`)) return false
  const port = header.slice(host.length + 1)
  return /^\d{1,5}$/.test(port) && Number(port) >= 1 && Number(port) <= 65535
}

function validateRequestSource(
  request: RequestLike | null | undefined,
  action: '读取' | '写入',
  options: RequestValidationOptions = {},
): RequestValidationResult {
  const requireSourceHeader = options.requireSourceHeader === true
  const strictLoopbackPort = options.strictLoopbackPort === true
  const secFetchSite = String(request?.headers?.get?.('sec-fetch-site') || '').trim().toLowerCase()
  const originHeader = String(request?.headers?.get?.('origin') || '').trim()
  const refererHeader = String(request?.headers?.get?.('referer') || '').trim()
  const hostHeader = String(request?.headers?.get?.('host') || '').trim().toLowerCase()
  const callerHeader = originHeader || refererHeader
  const callerSource = originHeader ? 'origin' : 'referer'
  let originDiagnostic = callerHeader ? `${callerSource}-unchecked` : 'missing'
  let hostDiagnostic = hostHeader ? 'unchecked' : 'missing'
  let trustedLocalOrigin = false
  // Only emit fixed categories. Headers can carry credentials in any field.
  const siteDiagnostic = REQUEST_FETCH_SITES.has(secFetchSite) ? secFetchSite : secFetchSite ? 'invalid' : 'missing'
  const reject = (message: string): RequestValidationResult => ({
    ok: false,
    status: 403,
    error: `${message} [site=${siteDiagnostic}, origin=${originDiagnostic}, host=${hostDiagnostic}]`,
  })

  if (requireSourceHeader && !callerHeader) {
    return reject(`拒绝缺少来源头的${action}请求`)
  }

  if (callerHeader || hostHeader || requireSourceHeader) {
    let url: URL
    try {
      url = new URL(request?.url || '')
    } catch {
      return reject(`拒绝无效的${action}请求地址`)
    }
    // DSH synthesizes the request URL without Cordis's actual listening port.
    const isInternalTarget = url.hostname === DSH_INTERNAL_HOST
    const isLocalTarget = (url.protocol === 'http:' || url.protocol === 'https:') &&
      (isLoopbackHost(url.hostname) || isInternalTarget)

    let caller: URL | undefined
    if (callerHeader) {
      try { caller = new URL(callerHeader) } catch {}
    }
    let hostLoopbackPort = ''
    if (isInternalTarget && hostHeader) {
      for (const h of LOOPBACK_AUTHORITIES) {
        if (hostHeader.startsWith(`${h}:`)) {
          const p = hostHeader.slice(h.length + 1)
          if (/^\d{1,5}$/.test(p) && Number(p) >= 1 && Number(p) <= 65535) {
            hostLoopbackPort = p
          }
          break
        }
      }
    }
    const isTrustedOrigin = (source: URL): boolean => {
      if (source.username || source.password || source.port === '0') return false
      if (originHeader && (source.protocol === 'http:' || source.protocol === 'https:') &&
          !/^https?:\/\/[^/?#\\\s,]+$/i.test(originHeader)) return false
      const callerOrigin = source.origin
      if (source.protocol === url.protocol && callerOrigin === url.origin && callerOrigin !== 'null') return true
      if (!isLocalTarget) return false
      if (TRUSTED_DESKTOP_CALLER_PROTOCOLS.has(source.protocol)) {
        // WHATWG URL reports opaque custom-scheme origins as "null".
        return Boolean(source.host) && source.href.startsWith(`${source.protocol}//`)
      }
      if (source.protocol !== 'http:' && source.protocol !== 'https:') return false
      if (source.hostname === DSH_INTERNAL_HOST) return true
      if (!isLoopbackHost(source.hostname)) return false
      if (isInternalTarget) {
        if ((requireSourceHeader || strictLoopbackPort) && hostLoopbackPort) {
          const srcPort = source.port || (source.protocol === 'https:' ? '443' : '80')
          return srcPort === hostLoopbackPort
        }
        return true
      }
      return source.protocol === url.protocol && source.port === url.port
    }
    const trustedOrigin = caller !== undefined && isTrustedOrigin(caller)
    trustedLocalOrigin = isLocalTarget && trustedOrigin

    const portSuffix = url.port ? `:${url.port}` : ''
    const effectivePort = url.port || (url.protocol === 'https:' ? '443' : '80')
    const trustedLocalHost = isLocalTarget && (
      matchesHostWithOptionalPort(hostHeader, DSH_INTERNAL_HOST) ||
      LOOPBACK_AUTHORITIES.some(host => isInternalTarget
        ? matchesHostWithOptionalPort(hostHeader, host)
        : hostHeader === `${host}${portSuffix}` || hostHeader === `${host}:${effectivePort}`)
    )
    const trustedHost = url.port !== '0' && (hostHeader === url.host.toLowerCase() || trustedLocalHost)
    if (callerHeader) {
      originDiagnostic = `${callerSource}-${!caller ? 'invalid' : trustedOrigin ? 'trusted' : 'untrusted'}`
    }
    if (hostHeader) hostDiagnostic = trustedHost ? 'trusted' : 'untrusted'
    if (callerHeader && !trustedOrigin) {
      return reject(`拒绝非同源${action}请求`)
    }
    if (hostHeader && !trustedHost) {
      return reject(`拒绝无效的${action}请求 Host`)
    }
  }
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none' &&
      !(trustedLocalOrigin && REQUEST_FETCH_SITES.has(secFetchSite))) {
    return reject(`拒绝跨站${action}请求`)
  }
  return { ok: true }
}

export function validateReadRequest(
  request: RequestLike | null | undefined,
  options: RequestValidationOptions = {},
): RequestValidationResult {
  return validateRequestSource(request, '读取', options)
}

export function validateWriteRequest(
  request: RequestLike,
  options: RequestValidationOptions = {},
): RequestValidationResult {
  const contentType = String(request.headers.get?.('content-type') || '').toLowerCase()
  if (!contentType.includes('application/json')) {
    return { ok: false, status: 415, error: 'Content-Type 必须为 application/json' }
  }
  return validateRequestSource(request, '写入', options)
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

export type ProxyAuthMethod = 'ticket' | 'client-token' | 'cookie' | 'none'

export interface ProxyIncomingLike {
  method?: string
  headers: Record<string, string | string[] | undefined>
}

function readSingleHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string {
  const raw = headers[name]
  if (Array.isArray(raw)) return String(raw[0] || '').trim()
  return typeof raw === 'string' ? raw.trim() : ''
}

export function isAllowedProxyHttpSource(
  req: ProxyIncomingLike,
  listenPort: number | null,
  allowedParentOrigins: Set<string>,
  authMethod: ProxyAuthMethod,
): boolean {
  if (!listenPort) return false
  const method = String(req.method || 'GET').toUpperCase()
  const originHeader = readSingleHeader(req.headers, 'origin')
  const refererHeader = readSingleHeader(req.headers, 'referer')
  const secFetchSite = readSingleHeader(req.headers, 'sec-fetch-site').toLowerCase()
  const secFetchMode = readSingleHeader(req.headers, 'sec-fetch-mode').toLowerCase()
  const secFetchDest = readSingleHeader(req.headers, 'sec-fetch-dest').toLowerCase()

  const isProxySelfOrigin = (norm: string): boolean =>
    norm === `http://127.0.0.1:${listenPort}` ||
    norm === `http://localhost:${listenPort}` ||
    norm === `http://[::1]:${listenPort}`

  // Any explicit Origin header must be strictly proxy-self or a registered allowed parent origin.
  let originVerified = false
  if (originHeader) {
    const normOrigin = normalizeHttpOrigin(originHeader)
    if (!normOrigin || !isAllowedUpgradeOrigin(normOrigin, listenPort, allowedParentOrigins)) {
      return false
    }
    originVerified = true
  }

  // Any explicit Referer header must likewise originate from proxy-self or an allowed parent origin.
  let refererVerified = false
  if (refererHeader) {
    const normRef = normalizeHttpOrigin(refererHeader)
    if (!normRef || !isAllowedUpgradeOrigin(normRef, listenPort, allowedParentOrigins)) {
      return false
    }
    refererVerified = true
  }

  // One-time launch ticket is used for initial cross-site/desktop iframe navigation (often with no-referrer).
  if (authMethod === 'ticket') {
    if (secFetchSite && secFetchSite !== 'same-origin') {
      const isNav =
        method === 'GET' &&
        (!secFetchMode || secFetchMode === 'navigate') &&
        (!secFetchDest || secFetchDest === 'iframe' || secFetchDest === 'document')
      if (!isNav) return false
    }
    return true
  }

  // Explicit per-session client capability token (Bearer or ?token=) is non-ambient,
  // still reject explicit cross-site fetch metadata unless verified as an allowed origin.
  if (authMethod === 'client-token') {
    if (secFetchSite && secFetchSite !== 'same-origin' && !originVerified && !refererVerified) {
      return false
    }
    return true
  }

  // Ambient session cookie auth requires strict same-origin / trusted-source verification on par with WS.
  if (authMethod === 'cookie') {
    if (secFetchSite && secFetchSite !== 'same-origin') {
      return false
    }
    if (originHeader) {
      const normOrigin = normalizeHttpOrigin(originHeader)
      if (!isProxySelfOrigin(normOrigin) && !allowedParentOrigins.has(normOrigin)) {
        return false
      }
    }
    if (!originVerified && !refererVerified && secFetchSite !== 'same-origin') {
      return false
    }
    return true
  }

  return true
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
    if (DSH_INTERNAL_ORIGINS.has(origin)) {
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
    for (const scheme of ['dsh-app:', 'dsh:', 'app:', 'electron:', 'file:']) {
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

function directiveBlocksInline(tokens: readonly string[]): boolean {
  let hasUnsafeInline = false
  let hasNonceOrHash = false
  for (const tok of tokens) {
    const lower = tok.toLowerCase()
    if (lower === "'unsafe-inline'") {
      hasUnsafeInline = true
    } else if (/^'(?:nonce-|sha256-|sha384-|sha512-)/i.test(lower)) {
      hasNonceOrHash = true
    }
  }
  return !hasUnsafeInline || hasNonceOrHash
}

export function buildProxyHtmlCsp(
  existingCsp: string | string[] | undefined,
  allowedParentOrigins: Iterable<string>,
  nonce?: string,
): string {
  const baseCsp = buildFrameAncestorsCsp(existingCsp, allowedParentOrigins)
  const existingStr = Array.isArray(existingCsp) ? existingCsp.join('; ') : existingCsp
  if (
    typeof existingStr !== 'string' ||
    !existingStr.trim() ||
    typeof nonce !== 'string' ||
    !/^[A-Za-z0-9+/=_-]{16,128}$/.test(nonce)
  ) {
    return baseCsp
  }

  const nonceToken = `'nonce-${nonce}'`
  const parts = baseCsp
    .split(';')
    .map((p) => p.trim())
    .filter(Boolean)

  const parsed = parts.map((raw) => {
    const segs = raw.split(/\s+/).filter(Boolean)
    return {
      name: (segs[0] || '').toLowerCase(),
      values: segs.slice(1),
    }
  })

  const findDir = (name: string) => parsed.find((d) => d.name === name)
  const defaultDir = findDir('default-src')

  const scriptElemDir = findDir('script-src-elem')
  const scriptDir = findDir('script-src')
  if (scriptElemDir) {
    if (directiveBlocksInline(scriptElemDir.values) && !scriptElemDir.values.includes(nonceToken)) {
      scriptElemDir.values.push(nonceToken)
    }
  } else if (scriptDir) {
    if (directiveBlocksInline(scriptDir.values) && !scriptDir.values.includes(nonceToken)) {
      scriptDir.values.push(nonceToken)
    }
  } else if (defaultDir && directiveBlocksInline(defaultDir.values)) {
    parsed.push({
      name: 'script-src',
      values: [...defaultDir.values, nonceToken],
    })
  }

  const styleElemDir = findDir('style-src-elem')
  const styleDir = findDir('style-src')
  if (styleElemDir) {
    if (directiveBlocksInline(styleElemDir.values) && !styleElemDir.values.includes(nonceToken)) {
      styleElemDir.values.push(nonceToken)
    }
  } else if (styleDir) {
    if (directiveBlocksInline(styleDir.values) && !styleDir.values.includes(nonceToken)) {
      styleDir.values.push(nonceToken)
    }
  } else if (defaultDir && directiveBlocksInline(defaultDir.values)) {
    parsed.push({
      name: 'style-src',
      values: [...defaultDir.values, nonceToken],
    })
  }

  return parsed.map((d) => (d.values.length > 0 ? `${d.name} ${d.values.join(' ')}` : d.name)).join('; ')
}

export function resolveTrustedParentOriginsFromRequest(request: RequestLike | null | undefined): string[] {
  const out: string[] = []
  const add = (candidate: string) => {
    const norm = normalizeParentOrigin(candidate)
    if (!norm || out.includes(norm)) return
    if (norm.startsWith('http://') || norm.startsWith('https://')) {
      try {
        const u = new URL(norm)
        if (!isLoopbackHost(u.hostname) && u.hostname !== DSH_INTERNAL_HOST) return
      } catch {
        return
      }
    } else {
      const proto = norm.includes(':') ? `${norm.split(':')[0]}:` : ''
      if (!DESKTOP_PARENT_PROTOCOLS.has(proto)) return
    }
    out.push(norm)
  }

  const originHeader = String(request?.headers?.get?.('origin') || '').trim()
  const refererHeader = String(request?.headers?.get?.('referer') || '').trim()
  if (originHeader && originHeader.toLowerCase() !== 'null') {
    add(originHeader)
  }
  if (refererHeader) add(refererHeader)
  if (request?.url) add(request.url)
  // DSH Desktop Electron forwardWebRequest strips origin/referer/sec-fetch-site before forwarding to local host.
  if (!originHeader && !refererHeader && out.length > 0) {
    add('dsh-app:')
  }
  return out
}
