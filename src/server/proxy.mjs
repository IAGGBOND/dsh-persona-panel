import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import tls from 'node:tls'
import {
  DEFAULT_MAX_PROXY_HTML_BYTES,
  DEFAULT_PROXY_HTTP_TIMEOUT_MS,
  DEFAULT_PROXY_PORT,
  DEFAULT_PROXY_PORT_MAX,
  DEFAULT_PROXY_WS_CONNECT_TIMEOUT_MS,
  DEFAULT_PROXY_WS_IDLE_TIMEOUT_MS,
  PROXY_AUTH_PLACEHOLDER_TOKEN,
} from './constants.mjs'
import {
  buildFrameAncestorsCsp,
  formatHostHeader,
  isAllowedProxyHost,
  isAllowedUpgradeOrigin,
  normalizeParentOrigin,
} from './security.mjs'
import { readLocalPersonaConfig } from './config.mjs'
import { getEffectiveSettingsSync } from './settings.mjs'
import { injectGlassThemeHtml } from './boot-inject.mjs'
import { extractSendTarget } from './telemetry.mjs'
import { extractErrorCode, logWarn } from './logger.mjs'

export function rewriteUpstreamPathWithToken(rawUrl, realToken) {
  if (!realToken || typeof rawUrl !== 'string' || !rawUrl.includes('token=')) {
    return rawUrl
  }
  try {
    const parsed = new URL(rawUrl, 'http://127.0.0.1')
    const current = parsed.searchParams.get('token')
    if (current === PROXY_AUTH_PLACEHOLDER_TOKEN) {
      parsed.searchParams.set('token', realToken)
      return `${parsed.pathname}${parsed.search}`
    }
  } catch {}
  return rawUrl
}

export function startGlassProxy(tracker = null, options = {}) {
  const readConfig = options.readConfig || readLocalPersonaConfig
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

  const allowedParentOrigins = new Set()
  const activeUpgradeSockets = new Set()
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

  let port = null

  function registerParentOrigin(origin) {
    const norm = normalizeParentOrigin(origin)
    if (!norm) return ''
    allowedParentOrigins.add(norm)
    lastParentOrigin = norm
    return norm
  }

  function resolveParentOriginForRequest(req) {
    const refOrigin = normalizeParentOrigin(req.headers.referer || req.headers.origin || '')
    if (refOrigin && allowedParentOrigins.has(refOrigin)) {
      return refOrigin
    }
    return lastParentOrigin || Array.from(allowedParentOrigins)[0] || ''
  }

  function buildPassthroughHeaders(upstreamHeaders, extraHeaders = null) {
    const outHeaders = { ...upstreamHeaders }
    delete outHeaders['x-frame-options']
    outHeaders['content-security-policy'] = buildFrameAncestorsCsp(
      upstreamHeaders['content-security-policy'],
      allowedParentOrigins,
    )
    if (extraHeaders) Object.assign(outHeaders, extraHeaders)
    return outHeaders
  }

  const server = http.createServer(async (req, res) => {
    if (!isAllowedProxyHost(req.headers.host, port)) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
      res.end('Forbidden host')
      return
    }
    if (tracker) {
      const sendTarget = extractSendTarget(req.method, req.url)
      if (sendTarget) tracker.noteSend(sendTarget)
    }
    const cfg = await readConfig()
    if (cfg.remoteBlocked) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
      res.end('Remote Persona upstream is disabled')
      return
    }

    const upstreamHostHeader = formatHostHeader(cfg.host, cfg.port, cfg.protocol)
    const reqHeaders = { ...req.headers, host: upstreamHostHeader }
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
    const upstreamPath = rewriteUpstreamPathWithToken(req.url, cfg.token)
    const reqOptions = {
      hostname: cfg.host,
      port: cfg.port,
      method: req.method,
      path: upstreamPath,
      headers: reqHeaders,
    }
    if (cfg.protocol === 'https:' && options.tlsOptions) {
      Object.assign(reqOptions, options.tlsOptions)
    }

    let upstreamRes = null
    let settled = false
    const cleanupUpstream = () => {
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
          res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers)
          proxyRes.pipe(res)
          return
        }

        if (contentEncoding && contentEncoding !== 'identity') {
          res.writeHead(
            proxyRes.statusCode ?? 200,
            buildPassthroughHeaders(proxyRes.headers, { 'x-dsh-proxy-inject': 'skipped-encoding' }),
          )
          proxyRes.pipe(res)
          return
        }

        if (Number.isFinite(declaredLen) && declaredLen > maxHtmlBytes) {
          res.writeHead(
            proxyRes.statusCode ?? 200,
            buildPassthroughHeaders(proxyRes.headers, { 'x-dsh-proxy-inject': 'skipped-size-limit' }),
          )
          proxyRes.pipe(res)
          return
        }

        const chunks = []
        let bufferedBytes = 0
        let passthrough = false

        proxyRes.on('data', (chunk) => {
          if (passthrough) {
            if (!res.writableEnded && !res.destroyed) res.write(chunk)
            return
          }
          bufferedBytes += chunk.length
          if (bufferedBytes > maxHtmlBytes) {
            passthrough = true
            if (!res.headersSent) {
              const outHeaders = buildPassthroughHeaders(proxyRes.headers, {
                'x-dsh-proxy-inject': 'skipped-size-limit',
              })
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
          const currentPreset = getEffectiveSettingsSync({ env, settingsFile: options.settingsFile }).glassPreset
          const html = injectGlassThemeHtml(rawHtml, parentOrigin, { glassPreset: currentPreset })
          const body = Buffer.from(html, 'utf8')
          const outHeaders = { ...proxyRes.headers }
          delete outHeaders['content-encoding']
          delete outHeaders['content-length']
          delete outHeaders['transfer-encoding']
          delete outHeaders['x-frame-options']
          delete outHeaders['etag']
          delete outHeaders['last-modified']
          outHeaders['content-security-policy'] = buildFrameAncestorsCsp(
            proxyRes.headers['content-security-policy'],
            allowedParentOrigins,
          )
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
    if (
      !isAllowedProxyHost(req.headers.host, port) ||
      !isAllowedUpgradeOrigin(req.headers.origin, port, allowedParentOrigins)
    ) {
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
    const upstreamHostHeader = formatHostHeader(cfg.host, cfg.port, cfg.protocol)
    let upstream = null
    const destroyBoth = () => {
      activeUpgradeSockets.delete(socket)
      if (upstream) activeUpgradeSockets.delete(upstream)
      if (!socket.destroyed) socket.destroy()
      if (upstream && !upstream.destroyed) upstream.destroy()
    }
    const onConnect = () => {
      upstream.setTimeout(wsIdleTimeoutMs)
      socket.setTimeout(wsIdleTimeoutMs)
      const upstreamWsPath = rewriteUpstreamPathWithToken(req.url, cfg.token)
      const lines = [`${req.method} ${upstreamWsPath} HTTP/${req.httpVersion}`]
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const key = req.rawHeaders[i]
        const lower = key.toLowerCase()
        if (lower === 'authorization') continue
        const val = lower === 'host' ? upstreamHostHeader : req.rawHeaders[i + 1]
        lines.push(`${key}: ${val}`)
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
    socket.setTimeout(wsConnectTimeoutMs)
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

  const ready = new Promise((resolve) => {
    const candidates = []
    if (preferredPort > 0) {
      for (let p = preferredPort; p <= maxPort; p++) {
        candidates.push(p)
      }
    }
    candidates.push(0)

    let idx = 0
    const tryListen = () => {
      if (idx >= candidates.length) {
        logWarn('proxy.listen', 'Exhausted proxy port candidates without binding', {}, options)
        resolve(null)
        return
      }
      const candidate = candidates[idx++]
      const onError = (err) => {
        server.removeListener('listening', onListening)
        if ((err?.code === 'EADDRINUSE' || err?.code === 'EACCES') && idx < candidates.length) {
          tryListen()
          return
        }
        logWarn('proxy.listen', 'Failed to start local glass proxy server', {
          port: candidate,
          code: extractErrorCode(err),
        }, options)
        resolve(null)
      }
      const onListening = () => {
        server.removeListener('error', onError)
        const addr = server.address()
        port = typeof addr === 'object' && addr !== null ? addr.port : null
        resolve(port)
      }
      server.once('error', onError)
      server.once('listening', onListening)
      server.listen(candidate, '127.0.0.1')
    }
    tryListen()
  })

  return {
    getPort: async () => (port !== null ? port : ready),
    registerParentOrigin,
    close: () => {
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
