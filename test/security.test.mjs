import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import os from 'node:os'
import { mkdtemp, mkdir, writeFile, symlink, rm, readFile, realpath } from 'node:fs/promises'

import {
  FILE_PATH,
  isSensitivePath,
  serveLocalFile,
  validateExternalBase,
  validateWriteRequest,
  parsePersonaUrl,
  readLocalPersonaConfig,
  buildDarkBootScript,
  startGlassProxy,
  togglePersonaArchive,
  createTelemetryTracker,
} from '../index.mjs'

async function makeTempSandbox() {
  const rawBase = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-sec-'))
  const base = await realpath(rawBase)
  const fakeHome = path.join(base, 'home')
  const allowedRoot = path.join(base, 'workspace')
  const outsideRoot = path.join(base, 'outside')
  await mkdir(path.join(fakeHome, '.ssh'), { recursive: true })
  await mkdir(path.join(fakeHome, '.persona'), { recursive: true })
  await mkdir(path.join(allowedRoot, 'pkg-a', 'src'), { recursive: true })
  await mkdir(path.join(allowedRoot, 'pkg-b', 'src'), { recursive: true })
  await mkdir(outsideRoot, { recursive: true })
  return { base, fakeHome, allowedRoot, outsideRoot }
}

test('P0-1: isSensitivePath 大小写归一与高敏路径覆盖', () => {
  const fakeHome = '/Users/tester'
  const opts = { caseInsensitive: true, homeDir: fakeHome }

  const blocked = [
    path.join(fakeHome, '.Persona', 'hub.json'),
    path.join(fakeHome, '.SSH', 'config'),
    path.join(fakeHome, '.Aws', 'credentials'),
    path.join(fakeHome, '.config', 'GH', 'hosts.yml'),
    path.join(fakeHome, '.Docker', 'config.json'),
    path.join(fakeHome, '.git-credentials'),
    path.join(fakeHome, '.Codex', 'auth.json'),
    path.join(fakeHome, '.Claude', 'settings.json'),
    path.join(fakeHome, '.Gemini', 'credentials.json'),
    path.join(fakeHome, '.config', 'gcloud', 'application_default_credentials.json'),
    path.join(fakeHome, 'Library', 'Keychains', 'login.keychain-db'),
    path.join(fakeHome, '.zsh_history'),
    path.join(fakeHome, '.bash_history'),
    '/tmp/project/.envrc',
    '/tmp/project/.env.local',
    '/tmp/project/id_ecdsa',
    '/tmp/project/id_ed25519',
    '/tmp/project/cert.pem',
  ]

  for (const p of blocked) {
    assert.equal(isSensitivePath(p, opts), true, `应当拦截敏感路径: ${p}`)
  }

  assert.equal(isSensitivePath('/tmp/project/README.md', opts), false)
  assert.equal(isSensitivePath('/tmp/project/src/index.mjs', opts), false)
})

test('P0-1: 白名单根目录放行、越界拒绝、symlink 绕过拦截、禁止 / 与 $HOME 及 relPath .. 拒绝', async () => {
  const { base, fakeHome, allowedRoot, outsideRoot } = await makeTempSandbox()
  try {
    const okFile = path.join(allowedRoot, 'notes.md')
    const outsideFile = path.join(outsideRoot, 'secret.txt')
    const sshKey = path.join(fakeHome, '.ssh', 'id_rsa')
    const envrcFile = path.join(allowedRoot, '.envrc')
    await writeFile(okFile, '# hello\n', 'utf8')
    await writeFile(outsideFile, 'outside secret', 'utf8')
    await writeFile(sshKey, 'PRIVATE KEY', 'utf8')
    await writeFile(envrcFile, 'export SECRET=1', 'utf8')

    // 在白名单内创建指向外部文件和敏感文件的软链
    const linkToOutside = path.join(allowedRoot, 'escape.md')
    const linkToSensitive = path.join(allowedRoot, 'key-link.md')
    const linkDirOutside = path.join(allowedRoot, 'linked-outside')
    await symlink(outsideFile, linkToOutside)
    await symlink(sshKey, linkToSensitive)
    await symlink(outsideRoot, linkDirOutside)

    const serveOpts = { allowedRoots: [allowedRoot], homeDir: fakeHome, caseInsensitive: true }

    // 1. 白名单内正常文件允许读取
    const okRes = await serveLocalFile(
      new Request(`http://127.0.0.1${FILE_PATH}?path=${encodeURIComponent(okFile)}`),
      serveOpts,
    )
    assert.equal(okRes.status, 200)
    const okData = await okRes.json()
    assert.equal(okData.ok, true)
    assert.equal(okData.content, '# hello\n')

    // 2. 白名单外文件拒绝
    const outRes = await serveLocalFile(
      new Request(`http://127.0.0.1${FILE_PATH}?path=${encodeURIComponent(outsideFile)}`),
      serveOpts,
    )
    assert.equal(outRes.status, 403)

    // 3. symlink 指向白名单外文件拒绝
    const symOutRes = await serveLocalFile(
      new Request(`http://127.0.0.1${FILE_PATH}?path=${encodeURIComponent(linkToOutside)}`),
      serveOpts,
    )
    assert.equal(symOutRes.status, 403)

    // 4. symlink 指向敏感文件拒绝
    const symSensRes = await serveLocalFile(
      new Request(`http://127.0.0.1${FILE_PATH}?path=${encodeURIComponent(linkToSensitive)}`),
      serveOpts,
    )
    assert.equal(symSensRes.status, 403)

    // 5. 白名单内敏感文件（.envrc）依然被二次兜底拦截
    const envRes = await serveLocalFile(
      new Request(`http://127.0.0.1${FILE_PATH}?path=${encodeURIComponent(envrcFile)}`),
      serveOpts,
    )
    assert.equal(envRes.status, 403)

    // 6. 不存在文件但其父目录是越界软链时也必须拒绝 403
    const nonExistViaLink = path.join(linkDirOutside, 'missing.txt')
    const nonExistRes = await serveLocalFile(
      new Request(`http://127.0.0.1${FILE_PATH}?path=${encodeURIComponent(nonExistViaLink)}`),
      serveOpts,
    )
    assert.equal(nonExistRes.status, 403)

    // 7. 列举白名单目录时，越界软链和敏感文件必须被过滤掉
    const dirRes = await serveLocalFile(
      new Request(`http://127.0.0.1${FILE_PATH}?path=${encodeURIComponent(allowedRoot)}`),
      serveOpts,
    )
    assert.equal(dirRes.status, 200)
    const dirData = await dirRes.json()
    const names = dirData.entries.map(e => e.name)
    assert.ok(names.includes('notes.md'))
    assert.ok(!names.includes('escape.md'))
    assert.ok(!names.includes('key-link.md'))
    assert.ok(!names.includes('linked-outside'))
    assert.ok(!names.includes('.envrc'))

    // 8. 禁止列举 / 和 $HOME（即使有人尝试将其放进 allowedRoots）
    const rootRes = await serveLocalFile(
      new Request(`http://127.0.0.1${FILE_PATH}?path=${encodeURIComponent('/')}`),
      { allowedRoots: ['/', fakeHome, allowedRoot], homeDir: fakeHome, caseInsensitive: true },
    )
    assert.equal(rootRes.status, 403)

    const homeRes = await serveLocalFile(
      new Request(`http://127.0.0.1${FILE_PATH}?path=${encodeURIComponent(fakeHome)}`),
      { allowedRoots: ['/', fakeHome, allowedRoot], homeDir: fakeHome, caseInsensitive: true },
    )
    assert.equal(homeRes.status, 403)

    // 9. relPath 含 .. 拒绝
    const travRes = await serveLocalFile(
      new Request(`http://127.0.0.1${FILE_PATH}?path=${encodeURIComponent('../outside/secret.txt')}&cwd=${encodeURIComponent(allowedRoot)}`),
      serveOpts,
    )
    assert.equal(travRes.status, 403)

    // 10. findRelativeMatches 多匹配分支过滤敏感/越界软链
    await writeFile(path.join(allowedRoot, 'pkg-a', 'src', 'app.ts'), 'export const a = 1\n', 'utf8')
    await writeFile(path.join(allowedRoot, 'pkg-b', 'src', 'app.ts'), 'export const b = 2\n', 'utf8')
    await mkdir(path.join(allowedRoot, 'pkg-c', 'src'), { recursive: true })
    await symlink(outsideFile, path.join(allowedRoot, 'pkg-c', 'src', 'app.ts'))

    const multiRes = await serveLocalFile(
      new Request(`http://127.0.0.1${FILE_PATH}?path=${encodeURIComponent('app.ts')}&cwd=${encodeURIComponent(allowedRoot)}`),
      serveOpts,
    )
    assert.equal(multiRes.status, 200)
    const multiData = await multiRes.json()
    assert.equal(multiData.kind, 'dir')
    assert.equal(multiData.entries.length, 2)
    assert.ok(multiData.entries.every(e => !e.name.startsWith('pkg-c/')))
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('P0-5: SVG ?raw=1 响应强制带 CSP 沙箱与 nosniff 头', async () => {
  const { base, fakeHome, allowedRoot } = await makeTempSandbox()
  try {
    const svgPath = path.join(allowedRoot, 'icon.svg')
    await writeFile(svgPath, '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', 'utf8')
    const res = await serveLocalFile(
      new Request(`http://127.0.0.1${FILE_PATH}?path=${encodeURIComponent(svgPath)}&raw=1`),
      { allowedRoots: [allowedRoot], homeDir: fakeHome },
    )
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('content-type'), 'image/svg+xml')
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(
      res.headers.get('content-security-policy'),
      "sandbox; default-src 'none'; style-src 'unsafe-inline'",
    )
    assert.equal(res.headers.get('content-disposition'), 'inline')
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('P0-2: externalBase 仅允许 loopback 或与 cfg.baseUrl 同源', () => {
  const cfgBase = 'http://127.0.0.1:18660'
  assert.equal(validateExternalBase('', cfgBase).ok, true)
  assert.equal(validateExternalBase('http://127.0.0.1:19000', cfgBase).ok, true)
  assert.equal(validateExternalBase('http://localhost:18660', cfgBase).ok, true)
  assert.equal(validateExternalBase('http://[::1]:18660', cfgBase).ok, true)
  assert.equal(validateExternalBase('https://persona.internal:8443', 'https://persona.internal:8443').ok, true)

  const evil = validateExternalBase('https://evil.example.com', cfgBase)
  assert.equal(evil.ok, false)
  assert.equal(evil.status, 400)

  const jsProto = validateExternalBase('javascript:alert(1)', cfgBase)
  assert.equal(jsProto.ok, false)
  assert.equal(jsProto.status, 400)
})

test('P0-3: buildDarkBootScript 移除 postMessage wildcard "*" 并使用明确 parentOrigin', () => {
  const withOrigin = buildDarkBootScript('http://127.0.0.1:4123')
  assert.ok(!withOrigin.includes(',"*")'))
  assert.ok(withOrigin.includes('"http://127.0.0.1:4123"'))

  const emptyOrigin = buildDarkBootScript('')
  assert.ok(!emptyOrigin.includes(',"*")'))
  assert.ok(emptyOrigin.includes('TARGET_ORIGIN=""'))
})

test('P0-4: PERSONA_URL 保留 HTTPS 协议、支持 IPv6、默认拦截非 loopback 上游', async () => {
  const httpsLocal = parsePersonaUrl('https://127.0.0.1:8443', { allowRemote: false })
  assert.equal(httpsLocal.ok, true)
  assert.equal(httpsLocal.protocol, 'https:')
  assert.equal(httpsLocal.port, 8443)
  assert.equal(httpsLocal.baseUrl, 'https://127.0.0.1:8443')

  const ipv6Https = parsePersonaUrl('https://[::1]:9443', { allowRemote: false })
  assert.equal(ipv6Https.ok, true)
  assert.equal(ipv6Https.protocol, 'https:')
  assert.equal(ipv6Https.host, '::1')
  assert.equal(ipv6Https.port, 9443)
  assert.equal(ipv6Https.baseUrl, 'https://[::1]:9443')

  const remoteBlocked = parsePersonaUrl('https://remote.example.com:8443', { allowRemote: false })
  assert.equal(remoteBlocked.ok, false)
  assert.equal(remoteBlocked.error, 'remote-upstream-blocked')

  const remoteAllowed = parsePersonaUrl('https://remote.example.com:8443', { allowRemote: true })
  assert.equal(remoteAllowed.ok, true)
  assert.equal(remoteAllowed.baseUrl, 'https://remote.example.com:8443')

  const cfgBlocked = await readLocalPersonaConfig({
    configPath: path.join(os.tmpdir(), 'non-existent-hub-config.json'),
    env: { PERSONA_URL: 'https://remote.example.com:8443' },
  })
  assert.equal(cfgBlocked.remoteBlocked, true)
})

test('P0-2/P0-4: startGlassProxy 校验 Host/Origin、注入 Authorization 与 frame-ancestors CSP', async () => {
  const seenAuth = []
  let wsAuthHeader = ''

  const upstream = http.createServer((req, res) => {
    seenAuth.push(req.headers.authorization || '')
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'x-frame-options': 'DENY',
    })
    res.end('<html><head><title>Mock</title></head><body>ok</body></html>')
  })

  upstream.on('upgrade', (req, socket) => {
    wsAuthHeader = req.headers.authorization || ''
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n\r\n',
    )
    socket.end()
  })

  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve))
  const upstreamPort = upstream.address().port

  const proxy = startGlassProxy(null, {
    parentOrigins: ['http://127.0.0.1:4123'],
    readConfig: async () => ({
      protocol: 'http:',
      host: '127.0.0.1',
      port: upstreamPort,
      baseUrl: `http://127.0.0.1:${upstreamPort}`,
      token: 'super-secret-token',
      remoteBlocked: false,
    }),
  })

  try {
    const proxyPort = await proxy.getPort()
    assert.ok(proxyPort > 0)

    // 0. 未携带宿主签发嵌入会话凭证的本机 HTTP / WS 调用一律 403 且绝不向上游转发或附加凭据
    const unauthHttpStatus = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: proxyPort,
          path: '/a',
          headers: { host: `127.0.0.1:${proxyPort}`, accept: 'text/html' },
        },
        (res) => {
          res.resume()
          res.on('end', () => resolve(res.statusCode))
        },
      )
      req.on('error', reject)
      req.end()
    })
    assert.equal(unauthHttpStatus, 403)
    assert.equal(seenAuth.length, 0, '未鉴权调用严禁触发上游转发')

    const grant = proxy.issueEmbedSession()

    // 1. 携带宿主签发嵌入会话凭证 + 合法同源 Origin/Sec-Fetch-Site + 正常 Host 请求 HTML
    const okRes = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: proxyPort,
          path: '/a',
          headers: {
            host: `127.0.0.1:${proxyPort}`,
            origin: `http://127.0.0.1:${proxyPort}`,
            'sec-fetch-site': 'same-origin',
            accept: 'text/html',
            cookie: grant.cookieHeader,
            authorization: 'Bearer spoofed',
          },
        },
        (res) => {
          const chunks = []
          res.on('data', c => chunks.push(c))
          res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }))
        },
      )
      req.on('error', reject)
      req.end()
    })

    // 1b. 仅携带会话 Cookie 但缺少来源头或跨站 Origin/Sec-Fetch-Site 时，HTTP 代理与 WS 同等严格拒绝 403
    for (const badHeaders of [
      { host: `127.0.0.1:${proxyPort}`, cookie: grant.cookieHeader, accept: 'text/html' },
      { host: `127.0.0.1:${proxyPort}`, cookie: grant.cookieHeader, origin: 'https://evil.example.com', 'sec-fetch-site': 'cross-site' },
      { host: `127.0.0.1:${proxyPort}`, cookie: grant.cookieHeader, origin: 'http://127.0.0.1:9999', 'sec-fetch-site': 'same-site' },
      { host: `127.0.0.1:${proxyPort}`, cookie: grant.cookieHeader, 'sec-fetch-site': 'cross-site' },
    ]) {
      const rejectedStatus = await new Promise((resolve, reject) => {
        const req = http.request(
          { host: '127.0.0.1', port: proxyPort, path: '/api/v1/sessions', headers: badHeaders },
          (res) => {
            res.resume()
            res.on('end', () => resolve(res.statusCode))
          },
        )
        req.on('error', reject)
        req.end()
      })
      assert.equal(rejectedStatus, 403, `Cookie 代理 HTTP 请求在非法/缺失来源头时必须 403: ${JSON.stringify(badHeaders)}`)
    }

    assert.equal(okRes.status, 200)
    assert.equal(seenAuth[0], 'Bearer super-secret-token')
    assert.equal(okRes.headers['x-frame-options'], undefined)
    assert.ok(
      String(okRes.headers['content-security-policy'] || '').includes("frame-ancestors 'self' http://127.0.0.1:4123"),
      `CSP 应包含 frame-ancestors，实际为: ${okRes.headers['content-security-policy']}`,
    )
    assert.ok(okRes.body.includes('"http://127.0.0.1:4123"'))
    assert.ok(!okRes.body.includes(',"*")'))

    // 2. DNS rebinding Host 校验拦截
    const badHostRes = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: proxyPort,
          path: '/a',
          headers: { host: 'evil.example.com:80', accept: 'text/html' },
        },
        (res) => {
          res.resume()
          res.on('end', () => resolve(res.statusCode))
        },
      )
      req.on('error', reject)
      req.end()
    })
    assert.equal(badHostRes, 403)

    // 3. WS Upgrade 非法 Origin 拦截
    const badWsResp = await new Promise((resolve, reject) => {
      const sock = net.connect(proxyPort, '127.0.0.1', () => {
        sock.write(
          `GET /ws HTTP/1.1\r\n` +
          `Host: 127.0.0.1:${proxyPort}\r\n` +
          `Origin: https://evil.example.com\r\n` +
          `Upgrade: websocket\r\n` +
          `Connection: Upgrade\r\n\r\n`,
        )
      })
      let data = ''
      sock.on('data', chunk => { data += chunk.toString('utf8') })
      sock.on('end', () => resolve(data))
      sock.on('error', reject)
    })
    assert.ok(badWsResp.startsWith('HTTP/1.1 403 Forbidden'))

    // 3b. WS Upgrade 合法 Origin 但缺少宿主签发嵌入会话凭证时同样 403
    const unauthWsResp = await new Promise((resolve, reject) => {
      const sock = net.connect(proxyPort, '127.0.0.1', () => {
        sock.write(
          `GET /ws HTTP/1.1\r\n` +
          `Host: 127.0.0.1:${proxyPort}\r\n` +
          `Origin: http://127.0.0.1:${proxyPort}\r\n` +
          `Upgrade: websocket\r\n` +
          `Connection: Upgrade\r\n\r\n`,
        )
      })
      let data = ''
      sock.on('data', chunk => { data += chunk.toString('utf8') })
      sock.on('end', () => resolve(data))
      sock.on('error', reject)
    })
    assert.ok(unauthWsResp.startsWith('HTTP/1.1 403 Forbidden'))
    assert.equal(wsAuthHeader, '')

    // 4. WS Upgrade 合法 Origin + 宿主签发嵌入会话凭证放行并注入 Authorization
    const okWsResp = await new Promise((resolve, reject) => {
      const sock = net.connect(proxyPort, '127.0.0.1', () => {
        sock.write(
          `GET /ws HTTP/1.1\r\n` +
          `Host: 127.0.0.1:${proxyPort}\r\n` +
          `Origin: http://127.0.0.1:${proxyPort}\r\n` +
          `Cookie: ${grant.cookieHeader}\r\n` +
          `Upgrade: websocket\r\n` +
          `Connection: Upgrade\r\n\r\n`,
        )
      })
      let data = ''
      sock.on('data', chunk => { data += chunk.toString('utf8') })
      sock.on('end', () => resolve(data))
      sock.on('error', reject)
    })
    assert.ok(okWsResp.startsWith('HTTP/1.1 101 Switching Protocols'))
    assert.equal(wsAuthHeader, 'Bearer super-secret-token')
  } finally {
    proxy.close()
    await new Promise(resolve => upstream.close(resolve))
  }
})

test('P1-9: validateWriteRequest 校验 Content-Type / Origin / Sec-Fetch-Site，archive 核验会话存在性', async () => {
  const badCt = validateWriteRequest(
    new Request('http://127.0.0.1:3000/api/dsh-persona-panel/archive', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
    }),
  )
  assert.equal(badCt.ok, false)
  assert.equal(badCt.status, 415)

  const badOrigin = validateWriteRequest(
    new Request('http://127.0.0.1:3000/api/dsh-persona-panel/archive', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example.com' },
    }),
  )
  assert.equal(badOrigin.ok, false)
  assert.equal(badOrigin.status, 403)

  const badFetchSite = validateWriteRequest(
    new Request('http://127.0.0.1:3000/api/dsh-persona-panel/archive', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' },
    }),
  )
  assert.equal(badFetchSite.ok, false)
  assert.equal(badFetchSite.status, 403)

  const goodReq = validateWriteRequest(
    new Request('http://127.0.0.1:3000/api/dsh-persona-panel/archive', {
      method: 'POST',
      headers: {
        'content-type': 'application/json; charset=utf-8',
        origin: 'http://127.0.0.1:3000',
        'sec-fetch-site': 'same-origin',
      },
    }),
  )
  assert.equal(goodReq.ok, true)

  // 服务端核验目标会话存在性
  const tracker = createTelemetryTracker({ fetchRaw: async () => ({ rawList: [] }) })
  tracker.ingestRawSessions([
    { session_id: 'sess-known', machine_id: 'host-a', assistant: false, cwd: '/tmp/proj' },
  ])
  const fakeCfg = { protocol: 'http:', host: '127.0.0.1', port: 18660, baseUrl: 'http://127.0.0.1:18660', token: 'tok', remoteBlocked: false }

  const notFound = await togglePersonaArchive('host-a', 'sess-unknown', true, false, {
    config: fakeCfg,
    tracker,
    fetchActive: async () => ({ rawList: [{ session_id: 'sess-known', machine_id: 'host-a', assistant: false }] }),
    fetchImpl: async () => { throw new Error('should not call upstream for unknown session') },
  })
  assert.equal(notFound.ok, false)
  assert.equal(notFound.status, 404)

  let calledUrl = ''
  const found = await togglePersonaArchive('host-a', 'sess-known', true, false, {
    config: fakeCfg,
    tracker,
    fetchImpl: async (url) => {
      calledUrl = url
      return new Response('{}', { status: 200 })
    },
  })
  assert.equal(found.ok, true)
  assert.ok(calledUrl.endsWith('/api/v1/sessions/host-a/sess-known/archive'))
  tracker.close()
})

test('P1-9 & P0-3: client.js 切会话清空 activeCwd、移除 :18660 与 "mac" 硬编码、校验 iframe source/origin', async () => {
  const clientSrc = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(clientSrc, /activeCwd = typeof nextCwd === ['"]string['"] \? nextCwd\.trim\(\) : ['"]['"]/)
  assert.ok(!clientSrc.includes('if (nextCwd) activeCwd = nextCwd'))
  assert.ok(!/DEFAULT_PORT\s*=\s*['"]18660['"]/.test(clientSrc))
  assert.ok(!/\|\|\s*['"]mac['"]/.test(clientSrc))
  assert.ok(clientSrc.includes('ev.source !== frameWin'))
  assert.ok(clientSrc.includes('ev.origin !== expectedProxyOrigin'))
})
