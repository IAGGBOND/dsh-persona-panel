import { personaHeaders } from './protocol'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import http, { type IncomingMessage, type OutgoingHttpHeaders } from 'node:http'
import https from 'node:https'
import net from 'node:net'
import tls from 'node:tls'
import type { Duplex } from 'node:stream'
import {
  DEFAULT_MAX_PROXY_HTML_BYTES,
  DEFAULT_PROXY_HTTP_TIMEOUT_MS,
  DEFAULT_PROXY_PORT,
  DEFAULT_PROXY_PORT_MAX,
  DEFAULT_PROXY_WS_CONNECT_TIMEOUT_MS,
  DEFAULT_PROXY_WS_IDLE_TIMEOUT_MS,
  PROXY_AUTH_PLACEHOLDER_TOKEN,
  PROXY_CLIENT_TOKEN_PREFIX,
  PROXY_LAUNCH_QUERY_PARAM,
  PROXY_SESSION_COOKIE_NAME,
} from './constants'
import {
  buildFrameAncestorsCsp,
  buildProxyHtmlCsp,
  formatHostHeader,
  isAllowedProxyHost,
  isAllowedProxyHttpSource,
  isAllowedUpgradeOrigin,
  normalizeParentOrigin,
  normalizeSafeRelativePath,
  type ProxyAuthMethod,
} from './security'
import { readLocalPersonaConfig, type PersonaConfig } from './config'
import { getEffectiveSettingsSync } from './settings'
import { injectGlassThemeHtml } from './boot-inject'
import { extractSendTarget, type SendTarget } from './telemetry'
import { extractErrorCode, logWarn, type LogOptions } from './logger'

const MAX_PROXY_EMBED_SESSIONS = 32
const MAX_PROXY_LAUNCH_TICKETS = 64
const PROXY_SESSION_TTL_MS = 24 * 60 * 60 * 1000
const PROXY_TICKET_TTL_MS = 2 * 60 * 1000
const PROXY_SESSION_COOKIE_CS_NAME = `${PROXY_SESSION_COOKIE_NAME}_cs`

export interface GlassProxyTrackerLike {
  noteSend(target: SendTarget): void
}

export interface ProxyEmbedSessionGrant {
  sessionId: string
  ticket: string
  clientToken: string
  bridgeToken: string
  cookieHeader: string
}

export interface ProxyLaunchSession {
  url: string
  bridgeToken: string
}

export interface StartGlassProxyOptions extends LogOptions {
  readConfig?: () => Promise<PersonaConfig>
  maxHtmlBytes?: number
  httpTimeoutMs?: number
  wsConnectTimeoutMs?: number
  wsIdleTimeoutMs?: number
  env?: NodeJS.ProcessEnv
  settingsFile?: string
  preferredPort?: number
  maxPort?: number
  parentOrigins?: string[]
  tlsOptions?: tls.ConnectionOptions
  requireSessionAuth?: boolean
}

export interface GlassProxyHandle {
  getPort(): Promise<number | null>
  registerParentOrigin(origin: string): string
  issueEmbedSession(): ProxyEmbedSessionGrant
  issueLaunchSession(targetPath?: string): Promise<ProxyLaunchSession | null>
  issueLaunchUrl(targetPath?: string): Promise<string | null>
  close(): void
}

interface ActiveEmbedSession {
  sessionId: string
  clientToken: string
  bridgeToken: string
  expiresAt: number
  lastUsedAt: number
}

interface ActiveLaunchTicket {
  sessionId: string
  expiresAt: number
}

function constantTimeEquals(a: string, b: string): boolean {
  if (!a || !b) return false
  const bufA = Buffer.from(a, 'utf8')
  const bufB = Buffer.from(b, 'utf8')
  if (bufA.length !== bufB.length) return false
  return timingSafeEqual(bufA, bufB)
}

function parseCookies(cookieHeader: string | string[] | undefined): Map<string, string> {
  const out = new Map<string, string>()
  const raw = Array.isArray(cookieHeader) ? cookieHeader.join('; ') : cookieHeader
  if (typeof raw !== 'string' || !raw.trim()) return out
  for (const pair of raw.split(';')) {
    const eq = pair.indexOf('=')
    if (eq <= 0) continue
    const k = pair.slice(0, eq).trim()
    const v = pair.slice(eq + 1).trim()
    if (k && v && !out.has(k)) out.set(k, v)
  }
  return out
}

function stripProxyInternalHeaders(headers: OutgoingHttpHeaders): void {
  const rawCookie = headers.cookie
  if (typeof rawCookie === 'string' && rawCookie.includes(PROXY_SESSION_COOKIE_NAME)) {
    const kept = rawCookie
      .split(';')
      .map((s) => s.trim())
      .filter((s) => {
        const eq = s.indexOf('=')
        const name = eq > 0 ? s.slice(0, eq).trim() : ''
        return name !== PROXY_SESSION_COOKIE_NAME && name !== PROXY_SESSION_COOKIE_CS_NAME
      })
    if (kept.length > 0) headers.cookie = kept.join('; ')
    else delete headers.cookie
  }
}

export function rewriteUpstreamPathWithToken(
  rawUrl: string | undefined,
  realToken: string | null,
  extraPlaceholders: readonly string[] = [],
): string {
  const urlStr = rawUrl ?? '/'
  if (typeof rawUrl !== 'string') return urlStr
  const hasToken = rawUrl.includes('token=')
  const hasLaunch = rawUrl.includes(`${PROXY_LAUNCH_QUERY_PARAM}=`)
  if (!hasToken && !hasLaunch) {
    return urlStr
  }
  try {
    const parsed = new URL(rawUrl, 'http://127.0.0.1')
    let changed = false
    if (parsed.searchParams.has(PROXY_LAUNCH_QUERY_PARAM)) {
      parsed.searchParams.delete(PROXY_LAUNCH_QUERY_PARAM)
      changed = true
    }
    const current = parsed.searchParams.get('token')
    if (current) {
      const isPlaceholder =
        current === PROXY_AUTH_PLACEHOLDER_TOKEN ||
        extraPlaceholders.some((cand) => constantTimeEquals(current, cand))
      if (isPlaceholder) {
        if (realToken) {
          parsed.searchParams.set('token', realToken)
        } else {
          parsed.searchParams.delete('token')
        }
        changed = true
      }
    }
    if (changed) {
      const qs = parsed.searchParams.toString()
      return `${parsed.pathname}${qs ? `?${qs}` : ''}`
    }
  } catch {}
  return urlStr
}

export function startGlassProxy(
  tracker: GlassProxyTrackerLike | null = null,
  options: StartGlassProxyOptions = {},
): GlassProxyHandle {
  const readConfig = options.readConfig || readLocalPersonaConfig
  const requireSessionAuth = options.requireSessionAuth !== false
  const maxHtmlBytes = typeof options.maxHtmlBytes === 'number' && options.maxHtmlBytes > 0
    ? options.maxHtmlBytes
    : DEFAULT_MAX_PROXY_HTML_BYTES
  const httpTimeoutMs = typeof options.httpTimeoutMs === 'number' && options.httpTimeoutMs > 0
    ? options.httpTimeoutMs
    : DEFAULT_PROXY_HTTP_TIMEOUT_MS
  const wsConnectTimeoutMs = typeof options.wsConnectTimeoutMs === 'number' && options.wsConnectTimeoutMs > 0
    ? options.wsConnectTimeoutMs
    : DEFAULT_PROXY_WS_CONNECT_TIMEOUT_MS
  const wsIdleTimeoutMs = typeof options.wsIdleTimeoutMs === 'number' && options.wsIdleTimeoutMs > 0
    ? options.wsIdleTimeoutMs
    : DEFAULT_PROXY_WS_IDLE_TIMEOUT_MS
  const env = options.env || process.env
  const initialSettings = getEffectiveSettingsSync({ env, settingsFile: options.settingsFile })
  const envPort = Number(env?.DSH_PERSONA_PROXY_PORT)
  const preferredPort = typeof options.preferredPort === 'number' && Number.isInteger(options.preferredPort) && options.preferredPort >= 0
    ? options.preferredPort
    : (Number.isInteger(envPort) && envPort > 0 && envPort <= 65535 ? envPort : (initialSettings.proxyPort || DEFAULT_PROXY_PORT))
  const maxPort = typeof options.maxPort === 'number' && Number.isInteger(options.maxPort) && options.maxPort >= preferredPort
    ? options.maxPort
    : (preferredPort === (initialSettings.proxyPort || DEFAULT_PROXY_PORT)
      ? Math.max(preferredPort, initialSettings.proxyPortMax || DEFAULT_PROXY_PORT_MAX)
      : Math.min(65535, preferredPort + 19))

  const allowedParentOrigins = new Set<string>()
  const activeUpgradeSockets = new Set<Duplex>()
  const embedSessions = new Map<string, ActiveEmbedSession>()
  const launchTickets = new Map<string, ActiveLaunchTicket>()
  let lastParentOrigin = ''
  if (Array.isArray(options.parentOrigins)) {
    for (const origin of options.parentOrigins) {
      const norm = normalizeParentOrigin(origin)
      if (norm) {
        allowedParentOrigins.add(norm)
        lastParentOrigin = norm
      }
    }
  }

  let port: number | null = null

  function pruneExpiredAuth(now = Date.now()): void {
    for (const [k, t] of launchTickets) {
      if (t.expiresAt <= now) launchTickets.delete(k)
    }
    for (const [k, s] of embedSessions) {
      if (s.expiresAt <= now) embedSessions.delete(k)
    }
  }

  function touchSession(sess: ActiveEmbedSession, now: number): void {
    sess.expiresAt = now + PROXY_SESSION_TTL_MS
    sess.lastUsedAt = now
    // Maintain true LRU ordering by moving active sessions to the Map tail (MRU).
    embedSessions.delete(sess.sessionId)
    embedSessions.set(sess.sessionId, sess)
  }

  function issueEmbedSession(): ProxyEmbedSessionGrant {
    const now = Date.now()
    pruneExpiredAuth(now)
    while (embedSessions.size >= MAX_PROXY_EMBED_SESSIONS) {
      const lruSessionId = embedSessions.keys().next().value
      if (lruSessionId === undefined) break
      embedSessions.delete(lruSessionId)
    }
    while (launchTickets.size >= MAX_PROXY_LAUNCH_TICKETS) {
      const oldest = launchTickets.keys().next().value
      if (oldest === undefined) break
      launchTickets.delete(oldest)
    }
    const sessionId = randomBytes(32).toString('base64url')
    const ticket = randomBytes(24).toString('base64url')
    const clientToken = `${PROXY_CLIENT_TOKEN_PREFIX}${randomBytes(24).toString('base64url')}`
    const bridgeToken = randomBytes(24).toString('base64url')
    embedSessions.set(sessionId, {
      sessionId,
      clientToken,
      bridgeToken,
      expiresAt: now + PROXY_SESSION_TTL_MS,
      lastUsedAt: now,
    })
    launchTickets.set(ticket, {
      sessionId,
      expiresAt: now + PROXY_TICKET_TTL_MS,
    })
    return {
      sessionId,
      ticket,
      clientToken,
      bridgeToken,
      cookieHeader: `${PROXY_SESSION_COOKIE_NAME}=${sessionId}`,
    }
  }

  async function issueLaunchSession(targetPath = '/'): Promise<ProxyLaunchSession | null> {
    const listenPort = port !== null ? port : await ready
    if (listenPort === null) return null
    const safePath = normalizeSafeRelativePath(targetPath)
    if (!safePath) return null
    const expectedOrigin = `http://127.0.0.1:${listenPort}`
    let parsed: URL
    try {
      parsed = new URL(safePath, expectedOrigin)
    } catch {
      return null
    }
    if (
      parsed.origin !== expectedOrigin ||
      parsed.protocol !== 'http:' ||
      parsed.hostname !== '127.0.0.1' ||
      parsed.port !== String(listenPort) ||
      parsed.username ||
      parsed.password
    ) {
      return null
    }
    const grant = issueEmbedSession()
    parsed.searchParams.set(PROXY_LAUNCH_QUERY_PARAM, grant.ticket)
    if (parsed.origin !== expectedOrigin) return null
    return {
      url: parsed.toString(),
      bridgeToken: grant.bridgeToken,
    }
  }

  async function issueLaunchUrl(targetPath = '/'): Promise<string | null> {
    const session = await issueLaunchSession(targetPath)
    return session ? session.url : null
  }

  function buildSessionSetCookies(sessionId: string): string[] {
    return [
      `${PROXY_SESSION_COOKIE_NAME}=${sessionId}; Path=/; HttpOnly; SameSite=Lax`,
      `${PROXY_SESSION_COOKIE_CS_NAME}=${sessionId}; Path=/; HttpOnly; SameSite=None; Secure`,
    ]
  }

  function authenticateProxyRequest(req: IncomingMessage): {
    authorized: boolean
    authMethod: ProxyAuthMethod
    session: ActiveEmbedSession | null
    setCookies: string[] | null
  } {
    const now = Date.now()
    pruneExpiredAuth(now)

    let parsedUrl: URL | null = null
    try {
      parsedUrl = new URL(req.url ?? '/', 'http://127.0.0.1')
    } catch {}

    // 1. One-time / short-lived launch ticket in query string (initial iframe navigation)
    const launchTicket = parsedUrl?.searchParams.get(PROXY_LAUNCH_QUERY_PARAM) || ''
    if (launchTicket) {
      for (const [storedTicket, record] of launchTickets) {
        if (record.expiresAt > now && constantTimeEquals(launchTicket, storedTicket)) {
          launchTickets.delete(storedTicket)
          const sess = embedSessions.get(record.sessionId)
          if (sess && sess.expiresAt > now) {
            touchSession(sess, now)
            return {
              authorized: true,
              authMethod: 'ticket',
              session: sess,
              setCookies: buildSessionSetCookies(sess.sessionId),
            }
          }
        }
      }
    }

    // 2. Per-session explicit client capability token in Authorization: Bearer or ?token=
    // Checked before ambient cookies because it cannot be attached automatically by cross-site pages.
    const rawAuth = typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : ''
    const bearerMatch = rawAuth.match(/^Bearer\s+(\S+)$/i)
    const bearerCandidate = bearerMatch ? bearerMatch[1] : ''
    const queryCandidate = parsedUrl?.searchParams.get('token') || ''
    for (const candidate of [bearerCandidate, queryCandidate]) {
      if (!candidate || !candidate.startsWith(PROXY_CLIENT_TOKEN_PREFIX)) continue
      for (const sess of embedSessions.values()) {
        if (sess.expiresAt > now && constantTimeEquals(candidate, sess.clientToken)) {
          touchSession(sess, now)
          return { authorized: true, authMethod: 'client-token', session: sess, setCookies: null }
        }
      }
    }

    // 3. Host-issued HttpOnly embed session cookie (covers HTML reloads, static assets, API, SSE, WS)
    const cookies = parseCookies(req.headers.cookie)
    for (const cookieName of [PROXY_SESSION_COOKIE_NAME, PROXY_SESSION_COOKIE_CS_NAME]) {
      const candidateSid = cookies.get(cookieName) || ''
      if (!candidateSid) continue
      for (const sess of embedSessions.values()) {
        if (sess.expiresAt > now && constantTimeEquals(candidateSid, sess.sessionId)) {
          touchSession(sess, now)
          return { authorized: true, authMethod: 'cookie', session: sess, setCookies: null }
        }
      }
    }

    if (!requireSessionAuth) {
      return { authorized: true, authMethod: 'none', session: null, setCookies: null }
    }
    return { authorized: false, authMethod: 'none', session: null, setCookies: null }
  }

  function registerParentOrigin(origin: string): string {
    const norm = normalizeParentOrigin(origin)
    if (!norm) return ''
    allowedParentOrigins.add(norm)
    lastParentOrigin = norm
    return norm
  }

  function resolveParentOriginForRequest(req: IncomingMessage): string {
    const refOrigin = normalizeParentOrigin(req.headers.referer || req.headers.origin || '')
    if (refOrigin && allowedParentOrigins.has(refOrigin)) {
      return refOrigin
    }
    return lastParentOrigin || Array.from(allowedParentOrigins)[0] || ''
  }

  function buildPassthroughHeaders(
    upstreamHeaders: http.IncomingHttpHeaders,
    extraHeaders: Record<string, string> | null = null,
    setCookies: string[] | null = null,
  ): OutgoingHttpHeaders {
    const outHeaders: OutgoingHttpHeaders = { ...upstreamHeaders }
    delete outHeaders['x-frame-options']
    outHeaders['content-security-policy'] = buildFrameAncestorsCsp(
      upstreamHeaders['content-security-policy'],
      allowedParentOrigins,
    )
    if (setCookies && setCookies.length > 0) {
      const existing = outHeaders['set-cookie']
      const prevList = Array.isArray(existing)
        ? existing.map(String)
        : (typeof existing === 'string' ? [existing] : [])
      outHeaders['set-cookie'] = [...prevList, ...setCookies]
    }
    if (extraHeaders) Object.assign(outHeaders, extraHeaders)
    return outHeaders
  }

  const server = http.createServer(async (req, res) => {
    if (!isAllowedProxyHost(req.headers.host, port)) {
      res.writeHead(403, {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
        'x-dsh-proxy-auth-error': '1',
      })
      res.end('Forbidden host')
      return
    }
    const auth = authenticateProxyRequest(req)
    if (!auth.authorized) {
      res.writeHead(403, {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
        'x-dsh-proxy-auth-error': '1',
      })
      res.end('Forbidden: missing or invalid proxy embed session')
      return
    }
    if (!isAllowedProxyHttpSource(req, port, allowedParentOrigins, auth.authMethod)) {
      res.writeHead(403, {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
        'x-dsh-proxy-auth-error': '1',
      })
      res.end('Forbidden: untrusted or missing proxy request source')
      return
    }

    const cfg = await readConfig()
    if (cfg.remoteBlocked) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
      res.end('Remote Persona upstream is disabled')
      return
    }

    const sessionPlaceholders = auth.session ? [auth.session.clientToken] : []
    const upstreamPath = rewriteUpstreamPathWithToken(req.url, cfg.token, sessionPlaceholders)
    if (tracker) {
      const sendTarget = extractSendTarget(req.method, upstreamPath)
      if (sendTarget) tracker.noteSend(sendTarget)
    }

    const upstreamHostHeader = formatHostHeader(cfg.host, cfg.port, cfg.protocol)
    const reqHeaders: OutgoingHttpHeaders = { ...req.headers, host: upstreamHostHeader }
    stripProxyInternalHeaders(reqHeaders)
    if (upstreamPath.startsWith('/api/v1/')) {
      for (const [key, value] of Object.entries(personaHeaders)) reqHeaders[key] ??= value
    }
    delete reqHeaders.authorization
    if (cfg.token) {
      reqHeaders.authorization = `Bearer ${cfg.token}`
    }
    const accept = String(req.headers.accept ?? '')
    const isHtmlCandidate = req.method === 'GET' && accept.includes('text/html')
    if (isHtmlCandidate) {
      delete reqHeaders['accept-encoding']
      delete reqHeaders['if-modified-since']
      delete reqHeaders['if-none-match']
    }

    const requestFn = cfg.protocol === 'https:' ? https.request : http.request
    const reqOptions: https.RequestOptions = {
      hostname: cfg.host,
      port: cfg.port,
      method: req.method,
      path: upstreamPath,
      headers: reqHeaders,
    }
    if (cfg.protocol === 'https:' && options.tlsOptions) {
      Object.assign(reqOptions, options.tlsOptions)
    }

    let upstreamRes: IncomingMessage | null = null
    let settled = false
    const cleanupUpstream = (): void => {
      if (settled) return
      settled = true
      if (upstreamRes && !upstreamRes.destroyed) upstreamRes.destroy()
      if (!proxyReq.destroyed) proxyReq.destroy()
    }

    const proxyReq = requestFn(
      reqOptions,
      (proxyRes) => {
        upstreamRes = proxyRes
        const contentType = String(proxyRes.headers['content-type'] ?? '')
        const contentEncoding = String(proxyRes.headers['content-encoding'] ?? '').trim().toLowerCase()
        const declaredLen = Number(proxyRes.headers['content-length'] ?? '')
        const isHtml = isHtmlCandidate && contentType.includes('text/html')

        proxyRes.on('error', (err) => {
          logWarn('proxy.upstream_res', 'Upstream response stream error', {
            method: req.method,
            code: extractErrorCode(err),
          }, options)
          if (!res.headersSent) {
            res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' })
            res.end(`Persona upstream response error (${upstreamHostHeader})`)
          } else if (!res.destroyed) {
            res.destroy()
          }
          cleanupUpstream()
        })

        if (!isHtml) {
          const outHeaders: OutgoingHttpHeaders = { ...proxyRes.headers }
          if (auth.setCookies && auth.setCookies.length > 0) {
            const existing = outHeaders['set-cookie']
            const prevList = Array.isArray(existing)
              ? existing.map(String)
              : (typeof existing === 'string' ? [existing] : [])
            outHeaders['set-cookie'] = [...prevList, ...auth.setCookies]
          }
          res.writeHead(proxyRes.statusCode ?? 502, outHeaders)
          proxyRes.pipe(res)
          return
        }

        if (contentEncoding && contentEncoding !== 'identity') {
          res.writeHead(
            proxyRes.statusCode ?? 200,
            buildPassthroughHeaders(proxyRes.headers, { 'x-dsh-proxy-inject': 'skipped-encoding' }, auth.setCookies),
          )
          proxyRes.pipe(res)
          return
        }

        if (Number.isFinite(declaredLen) && declaredLen > maxHtmlBytes) {
          res.writeHead(
            proxyRes.statusCode ?? 200,
            buildPassthroughHeaders(proxyRes.headers, { 'x-dsh-proxy-inject': 'skipped-size-limit' }, auth.setCookies),
          )
          proxyRes.pipe(res)
          return
        }

        const chunks: Buffer[] = []
        let bufferedBytes = 0
        let passthrough = false

        proxyRes.on('data', (chunk: Buffer) => {
          if (passthrough) {
            if (!res.writableEnded && !res.destroyed) res.write(chunk)
            return
          }
          bufferedBytes += chunk.length
          if (bufferedBytes > maxHtmlBytes) {
            passthrough = true
            if (!res.headersSent) {
              const outHeaders = buildPassthroughHeaders(
                proxyRes.headers,
                { 'x-dsh-proxy-inject': 'skipped-size-limit' },
                auth.setCookies,
              )
              res.writeHead(proxyRes.statusCode ?? 200, outHeaders)
            }
            for (const prevChunk of chunks) {
              if (!res.writableEnded && !res.destroyed) res.write(prevChunk)
            }
            chunks.length = 0
            if (!res.writableEnded && !res.destroyed) res.write(chunk)
            return
          }
          chunks.push(chunk)
        })

        proxyRes.on('end', () => {
          if (res.writableEnded || res.destroyed) return
          if (passthrough) {
            res.end()
            return
          }
          const parentOrigin = resolveParentOriginForRequest(req)
          const rawHtml = Buffer.concat(chunks).toString('utf8')
          const currentSettings = getEffectiveSettingsSync({ env, settingsFile: options.settingsFile })
          const cspNonce = randomBytes(18).toString('base64')
          const html = injectGlassThemeHtml(rawHtml, parentOrigin, {
            glassPreset: currentSettings.glassPreset,
            hidePersonaPixel: currentSettings.hidePersonaPixel,
            nonce: cspNonce,
            proxyClientToken: auth.session?.clientToken,
            bridgeToken: auth.session?.bridgeToken,
            allowedParentOrigins: Array.from(allowedParentOrigins),
          })
          const body = Buffer.from(html, 'utf8')
          const outHeaders: OutgoingHttpHeaders = { ...proxyRes.headers }
          delete outHeaders['content-encoding']
          delete outHeaders['content-length']
          delete outHeaders['transfer-encoding']
          delete outHeaders['x-frame-options']
          delete outHeaders['etag']
          delete outHeaders['last-modified']
          outHeaders['content-security-policy'] = buildProxyHtmlCsp(
            proxyRes.headers['content-security-policy'],
            allowedParentOrigins,
            cspNonce,
          )
          if (auth.setCookies && auth.setCookies.length > 0) {
            const existing = outHeaders['set-cookie']
            const prevList = Array.isArray(existing)
              ? existing.map(String)
              : (typeof existing === 'string' ? [existing] : [])
            outHeaders['set-cookie'] = [...prevList, ...auth.setCookies]
          }
          outHeaders['cache-control'] = 'no-store'
          outHeaders['content-length'] = String(body.length)
          res.writeHead(proxyRes.statusCode ?? 200, outHeaders)
          res.end(body)
        })
      },
    )

    proxyReq.setTimeout(httpTimeoutMs, () => {
      logWarn('proxy.timeout', 'Upstream HTTP request timed out', {
        method: req.method,
        code: 'ETIMEDOUT',
      }, options)
      if (!res.headersSent) {
        res.writeHead(504, { 'content-type': 'text/plain; charset=utf-8' })
        res.end(`Persona upstream timeout (${upstreamHostHeader})`)
      }
      cleanupUpstream()
    })

    proxyReq.on('error', (err) => {
      logWarn('proxy.upstream_req', 'Upstream HTTP request failed', {
        method: req.method,
        code: extractErrorCode(err),
      }, options)
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' })
      }
      if (!res.writableEnded && !res.destroyed) {
        res.end(`Persona service is offline (${upstreamHostHeader})`)
      }
      cleanupUpstream()
    })

    req.on('aborted', cleanupUpstream)
    req.on('error', cleanupUpstream)
    res.on('close', () => {
      if (!res.writableEnded) cleanupUpstream()
    })

    req.pipe(proxyReq)
  })

  server.requestTimeout = httpTimeoutMs
  server.headersTimeout = Math.min(httpTimeoutMs, 15_000)

  server.on('upgrade', async (req, socket, head) => {
    const wsFetchSite = typeof req.headers['sec-fetch-site'] === 'string'
      ? req.headers['sec-fetch-site'].trim().toLowerCase()
      : ''
    if (
      !isAllowedProxyHost(req.headers.host, port) ||
      !isAllowedUpgradeOrigin(req.headers.origin, port, allowedParentOrigins) ||
      (wsFetchSite && wsFetchSite !== 'same-origin' && !allowedParentOrigins.has(String(req.headers.origin || '').trim()))
    ) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      socket.destroy()
      return
    }
    const auth = authenticateProxyRequest(req)
    if (!auth.authorized) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      socket.destroy()
      return
    }
    const cfg = await readConfig()
    if (cfg.remoteBlocked) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      socket.destroy()
      return
    }
    activeUpgradeSockets.add(socket)
    const sessionPlaceholders = auth.session ? [auth.session.clientToken] : []
    const upstreamHostHeader = formatHostHeader(cfg.host, cfg.port, cfg.protocol)
    let upstream: net.Socket | tls.TLSSocket | null = null
    const destroyBoth = (): void => {
      activeUpgradeSockets.delete(socket)
      if (upstream) activeUpgradeSockets.delete(upstream)
      if (!socket.destroyed) socket.destroy()
      if (upstream && !upstream.destroyed) upstream.destroy()
    }
    const onConnect = (): void => {
      if (!upstream) return
      upstream.setTimeout(wsIdleTimeoutMs)
      if ('setTimeout' in socket && typeof socket.setTimeout === 'function') {
        socket.setTimeout(wsIdleTimeoutMs)
      }
      const upstreamWsPath = rewriteUpstreamPathWithToken(req.url, cfg.token, sessionPlaceholders)
      const lines = [`${req.method} ${upstreamWsPath} HTTP/${req.httpVersion}`]
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const key = req.rawHeaders[i]
        const lower = key.toLowerCase()
        if (lower === 'authorization') continue
        if (lower === 'cookie') {
          const tempHeaders: OutgoingHttpHeaders = { cookie: req.rawHeaders[i + 1] }
          stripProxyInternalHeaders(tempHeaders)
          if (typeof tempHeaders.cookie === 'string' && tempHeaders.cookie) {
            lines.push(`${key}: ${tempHeaders.cookie}`)
          }
          continue
        }
        const val = lower === 'host' ? upstreamHostHeader : req.rawHeaders[i + 1]
        lines.push(`${key}: ${val}`)
      }
      if (upstreamWsPath.startsWith('/api/v1/')) {
        for (const [key, value] of Object.entries(personaHeaders)) {
          if (req.headers[key] === undefined) lines.push(`${key}: ${value}`)
        }
      }
      if (cfg.token) {
        lines.push(`Authorization: Bearer ${cfg.token}`)
      }
      lines.push('', '')
      upstream.write(lines.join('\r\n'))
      if (head && head.length > 0) upstream.write(head)
      upstream.pipe(socket)
      socket.pipe(upstream)
    }
    upstream = cfg.protocol === 'https:'
      ? tls.connect(
          {
            host: cfg.host,
            port: cfg.port,
            servername: net.isIP(cfg.host) ? undefined : cfg.host,
            ...(options.tlsOptions || {}),
          },
          onConnect,
        )
      : net.connect(cfg.port, cfg.host, onConnect)
    activeUpgradeSockets.add(upstream)
    upstream.setTimeout(wsConnectTimeoutMs)
    if ('setTimeout' in socket && typeof socket.setTimeout === 'function') {
      socket.setTimeout(wsConnectTimeoutMs)
    }
    upstream.on('timeout', destroyBoth)
    socket.on('timeout', destroyBoth)
    upstream.on('error', (err) => {
      logWarn('proxy.ws_upstream', 'WebSocket upstream socket error', { code: extractErrorCode(err) }, options)
      destroyBoth()
    })
    socket.on('error', destroyBoth)
    upstream.on('close', destroyBoth)
    socket.on('close', destroyBoth)
  })

  let closed = false
  let readySettled = false
  let settleReady: (value: number | null) => void = () => {}
  let activeOnError: ((err: NodeJS.ErrnoException) => void) | null = null
  let activeOnListening: (() => void) | null = null

  const clearListenHandlers = (): void => {
    if (activeOnError) {
      server.removeListener('error', activeOnError)
      activeOnError = null
    }
    if (activeOnListening) {
      server.removeListener('listening', activeOnListening)
      activeOnListening = null
    }
  }

  const ready = new Promise<number | null>((resolve) => {
    settleReady = (value: number | null) => {
      if (readySettled) return
      readySettled = true
      resolve(value)
    }

    const candidates: number[] = []
    if (preferredPort > 0) {
      for (let p = preferredPort; p <= maxPort; p++) {
        candidates.push(p)
      }
    }
    candidates.push(0)

    let idx = 0
    const tryListen = (): void => {
      if (closed) {
        clearListenHandlers()
        settleReady(null)
        return
      }
      if (idx >= candidates.length) {
        logWarn('proxy.listen', 'Exhausted proxy port candidates without binding', {}, options)
        settleReady(null)
        return
      }
      const candidate = candidates[idx++]
      const onError = (err: NodeJS.ErrnoException): void => {
        clearListenHandlers()
        if (closed) {
          settleReady(null)
          return
        }
        if ((err?.code === 'EADDRINUSE' || err?.code === 'EACCES') && idx < candidates.length) {
          tryListen()
          return
        }
        logWarn('proxy.listen', 'Failed to start local glass proxy server', {
          port: candidate,
          code: extractErrorCode(err),
        }, options)
        settleReady(null)
      }
      const onListening = (): void => {
        clearListenHandlers()
        if (closed) {
          try {
            server.closeAllConnections?.()
            server.close()
          } catch {}
          settleReady(null)
          return
        }
        const addr = server.address()
        port = typeof addr === 'object' && addr !== null ? addr.port : null
        settleReady(port)
      }
      activeOnError = onError
      activeOnListening = onListening
      server.once('error', onError)
      server.once('listening', onListening)
      try {
        server.listen(candidate, '127.0.0.1')
      } catch (err) {
        clearListenHandlers()
        if (!closed) {
          logWarn('proxy.listen', 'Failed to invoke server.listen for glass proxy', {
            port: candidate,
            code: extractErrorCode(err),
          }, options)
        }
        settleReady(null)
      }
    }
    tryListen()
  })

  return {
    getPort: async () => (closed ? null : (port !== null ? port : ready)),
    registerParentOrigin,
    issueEmbedSession,
    issueLaunchSession,
    issueLaunchUrl,
    close: () => {
      if (closed) return
      closed = true
      port = null
      clearListenHandlers()
      settleReady(null)
      embedSessions.clear()
      launchTickets.clear()
      for (const s of activeUpgradeSockets) {
        try {
          s.destroy()
        } catch (err) {
          logWarn('proxy.close', 'Error destroying upgrade socket', { code: extractErrorCode(err) }, options)
        }
      }
      activeUpgradeSockets.clear()
      try {
        server.closeAllConnections?.()
        server.close()
      } catch (err) {
        logWarn('proxy.close', 'Error closing glass proxy server', { code: extractErrorCode(err) }, options)
      }
    },
  }
}
