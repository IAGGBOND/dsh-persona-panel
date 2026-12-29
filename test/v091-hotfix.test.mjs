import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import vm from 'node:vm'
import { readFile } from 'node:fs/promises'

import {
  PROXY_AUTH_PLACEHOLDER_TOKEN,
  buildDarkBootScript,
  rewriteUpstreamPathWithToken,
  startGlassProxy,
} from '../index.mjs'

function createBootHarness(options = {}) {
  const parentOrigin = options.parentOrigin ?? 'http://127.0.0.1:3000'
  const initialPathname = options.pathname ?? '/'
  const initialSearch = options.search ?? ''
  const initialStorage = options.initialStorage ?? {}

  const html = buildDarkBootScript(parentOrigin)
  const match = html.match(/^<script>([\s\S]*)<\/script>$/)
  assert.ok(match, 'buildDarkBootScript 应返回 <script>...</script>')
  const scriptCode = match[1]

  const posted = []
  const listeners = new Map()
  const docListeners = new Map()
  const storage = new Map(Object.entries(initialStorage))
  const pushStateCalls = []
  const dispatchedEvents = []
  let unregisteredCount = 0

  const docEl = {
    classList: { add() {}, remove() {} },
    dataset: {},
    style: { setProperty() {} },
  }

  const locationObj = {
    origin: 'http://127.0.0.1:18661',
    pathname: initialPathname,
    search: initialSearch,
    hash: '',
  }

  const fakeParent = {
    postMessage(msg, origin) {
      posted.push({ msg: JSON.parse(JSON.stringify(msg)), origin })
    },
  }

  const swObj = {
    register: async () => ({ scope: '/' }),
    getRegistrations: async () => [
      { unregister: () => { unregisteredCount += 1; return Promise.resolve(true) } },
      { unregister: () => { unregisteredCount += 1; return Promise.resolve(true) } },
    ],
  }

  class FakeEvent {
    constructor(type, init = {}) {
      this.type = type
      this.state = init.state ?? null
    }
  }

  const sandbox = {
    URL,
    Promise,
    Error,
    Object,
    String,
    Number,
    Event: FakeEvent,
    PopStateEvent: FakeEvent,
    window: null,
    parent: fakeParent,
    navigator: { serviceWorker: swObj },
    localStorage: {
      setItem(k, v) { storage.set(k, String(v)) },
      removeItem(k) { storage.delete(k) },
      getItem(k) { return storage.has(k) ? storage.get(k) : null },
    },
    document: {
      documentElement: docEl,
      addEventListener(type, fn) {
        if (!docListeners.has(type)) docListeners.set(type, [])
        docListeners.get(type).push(fn)
      },
    },
    location: locationObj,
    history: {
      pushState(state, title, nextUrl) {
        pushStateCalls.push({ state, title, nextUrl })
        if (typeof nextUrl === 'string') {
          const parsed = new URL(nextUrl, locationObj.origin)
          locationObj.pathname = parsed.pathname
          locationObj.search = parsed.search
          locationObj.hash = parsed.hash
        }
      },
      replaceState(state, title, nextUrl) {
        if (typeof nextUrl === 'string') {
          const parsed = new URL(nextUrl, locationObj.origin)
          locationObj.pathname = parsed.pathname
          locationObj.search = parsed.search
          locationObj.hash = parsed.hash
        }
      },
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, [])
      listeners.get(type).push(fn)
    },
    dispatchEvent(ev) {
      dispatchedEvents.push(ev)
      const fns = listeners.get(ev.type) || []
      for (const fn of fns) fn(ev)
      return true
    },
  }
  sandbox.window = sandbox
  vm.runInNewContext(scriptCode, sandbox)

  function clickLink(href, labelText = '', opts = {}) {
    posted.length = 0
    let prevented = false
    let stopped = false
    const linkEl = {
      nodeType: 1,
      textContent: labelText,
      getAttribute(name) {
        if (name === 'href') return href
        return ''
      },
      closest(sel) {
        if (sel === 'a') return linkEl
        if (sel === 'code' && opts.insideCode) return { textContent: opts.codeText || labelText, closest: () => null }
        return null
      },
    }
    const targetEl = opts.insideCode
      ? {
          nodeType: 1,
          textContent: opts.codeText || labelText,
          closest(sel) {
            if (sel === 'a') return linkEl
            if (sel === 'code') return targetEl
            return null
          },
        }
      : linkEl

    for (const fn of docListeners.get('click') || []) {
      fn({
        defaultPrevented: false,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        button: 0,
        target: targetEl,
        preventDefault() { prevented = true },
        stopPropagation() { stopped = true },
      })
    }
    return {
      prevented,
      stopped,
      preview: posted.find(p => p.msg?.type === 'dsh-persona-preview') || null,
    }
  }

  function sendParentMessage(data, origin = parentOrigin, source = fakeParent) {
    for (const fn of listeners.get('message') || []) {
      fn({ data, origin, source })
    }
  }

  return {
    posted,
    storage,
    docEl,
    locationObj,
    swObj,
    pushStateCalls,
    dispatchedEvents,
    getUnregisteredCount: () => unregisteredCount,
    clickLink,
    sendParentMessage,
  }
}

test('v0.9.1 #1: boot-inject 写入无害占位 token（仅无有效值时）、屏蔽 SW 注册并注销已有 SW', async () => {
  const h1 = createBootHarness({ pathname: '/' })
  assert.equal(h1.storage.get('persona.token'), PROXY_AUTH_PLACEHOLDER_TOKEN)

  // 等待 getRegistrations().then(...) 微任务完成
  await new Promise(r => setImmediate(r))
  assert.equal(h1.getUnregisteredCount(), 2, '应自动注销代理域下已有的 Service Worker')

  // register 应被屏蔽并返回 rejected Promise
  await assert.rejects(
    () => h1.swObj.register('/sw.js'),
    /ServiceWorker disabled in DSH proxy/,
  )

  // 已有有效 persona.token 时不覆盖
  const h2 = createBootHarness({ initialStorage: { 'persona.token': 'existing-user-token' } })
  assert.equal(h2.storage.get('persona.token'), 'existing-user-token')

  // 已有有效旧键 jarvis.token 时不覆盖
  const h3 = createBootHarness({ initialStorage: { 'jarvis.token': 'legacy-token' } })
  assert.equal(h3.storage.has('persona.token'), false)
})

test('v0.9.1 #1: proxy 转发 HTTP / SSE / query 占位 token / WS 统一覆写为真实 token 且不泄露到页面', async () => {
  assert.equal(
    rewriteUpstreamPathWithToken(`/api/v1/ws?token=${PROXY_AUTH_PLACEHOLDER_TOKEN}&cursor=1`, 'real-hub-secret'),
    '/api/v1/ws?token=real-hub-secret&cursor=1',
  )
  assert.equal(
    rewriteUpstreamPathWithToken('/api/v1/ws?token=other-val', 'real-hub-secret'),
    '/api/v1/ws?token=other-val',
  )

  const seenHttp = []
  let seenWs = null

  const upstream = http.createServer((req, res) => {
    seenHttp.push({ url: req.url, auth: req.headers.authorization || '' })
    if (req.url.startsWith('/sse')) {
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' })
      res.end('data: ok\n\n')
      return
    }
    if (req.url.startsWith('/img')) {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('img-ok')
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end('<html><head></head><body>ok</body></html>')
  })

  upstream.on('upgrade', (req, socket) => {
    seenWs = { url: req.url, auth: req.headers.authorization || '' }
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n\r\n',
    )
    socket.end()
  })

  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve))
  const upstreamPort = upstream.address().port
  const realSecret = 'real-hub-secret-998877'

  const proxy = startGlassProxy(null, {
    parentOrigins: ['http://127.0.0.1:4123'],
    readConfig: async () => ({
      protocol: 'http:',
      host: '127.0.0.1',
      port: upstreamPort,
      baseUrl: `http://127.0.0.1:${upstreamPort}`,
      token: realSecret,
      remoteBlocked: false,
    }),
  })

  try {
    const proxyPort = await proxy.getPort()
    const grant = proxy.issueEmbedSession()

    // 0. 仅凭公开常量 PROXY_AUTH_PLACEHOLDER_TOKEN 不能绕过代理会话鉴权
    const spoofPlaceholder = await fetch(`http://127.0.0.1:${proxyPort}/`, {
      headers: { accept: 'text/html', authorization: `Bearer ${PROXY_AUTH_PLACEHOLDER_TOKEN}` },
    })
    assert.equal(spoofPlaceholder.status, 403)
    assert.equal(seenHttp.length, 0)

    // 1. HTML 页面通过 launch ticket 进入后不含真实 token，包含会话级代理 token 并种下 HttpOnly 会话 Cookie
    const htmlRes = await fetch(`http://127.0.0.1:${proxyPort}/?__dsh_launch=${encodeURIComponent(grant.ticket)}`, {
      headers: { accept: 'text/html' },
    })
    assert.equal(htmlRes.status, 200)
    const htmlText = await htmlRes.text()
    assert.ok(!htmlText.includes(realSecret), '注入页面绝不能包含真实 token')
    assert.ok(htmlText.includes(grant.clientToken), '注入页面应写入当前会话级代理 token')
    assert.equal(seenHttp[0].auth, `Bearer ${realSecret}`)
    assert.equal(seenHttp[0].url, '/', '__dsh_launch 一次性票据不得泄露给上游')

    // 2. SSE 请求使用会话级 clientToken 覆写 Authorization 与 query 占位 token
    const sseRes = await fetch(`http://127.0.0.1:${proxyPort}/sse?token=${grant.clientToken}`, {
      headers: { accept: 'text/event-stream', authorization: `Bearer ${grant.clientToken}` },
    })
    assert.equal(sseRes.status, 200)
    assert.equal(await sseRes.text(), 'data: ok\n\n')
    assert.equal(seenHttp[1].auth, `Bearer ${realSecret}`)
    assert.equal(seenHttp[1].url, `/sse?token=${realSecret}`)

    // 3. 图片/资源携带会话 Cookie 或 clientToken 时替换 query 占位 token
    const imgRes = await fetch(`http://127.0.0.1:${proxyPort}/img?path=a.png&token=${grant.clientToken}`, {
      headers: { cookie: grant.cookieHeader },
    })
    assert.equal(imgRes.status, 200)
    assert.equal(seenHttp[2].auth, `Bearer ${realSecret}`)
    assert.equal(seenHttp[2].url, `/img?path=a.png&token=${realSecret}`)

    // 4. WebSocket Upgrade 覆写 Authorization 与 query 会话 token
    const wsResp = await new Promise((resolve, reject) => {
      const sock = net.connect(proxyPort, '127.0.0.1', () => {
        sock.write(
          `GET /api/v1/ws?token=${grant.clientToken}&cursor=42 HTTP/1.1\r\n` +
          `Host: 127.0.0.1:${proxyPort}\r\n` +
          `Origin: http://127.0.0.1:${proxyPort}\r\n` +
          `Cookie: ${grant.cookieHeader}\r\n` +
          `Authorization: Bearer ${grant.clientToken}\r\n` +
          `Upgrade: websocket\r\n` +
          `Connection: Upgrade\r\n\r\n`,
        )
      })
      let data = ''
      sock.on('data', chunk => { data += chunk.toString('utf8') })
      sock.on('end', () => resolve(data))
      sock.on('error', reject)
    })
    assert.ok(wsResp.startsWith('HTTP/1.1 101 Switching Protocols'))
    assert.equal(seenWs?.auth, `Bearer ${realSecret}`)
    assert.equal(seenWs?.url, `/api/v1/ws?token=${realSecret}&cursor=42`)
  } finally {
    proxy.close()
    upstream.closeAllConnections?.()
    upstream.close()
  }
})

test('v0.9.1 #2: parseHref 默认放行所有同源 SPA 相对路由（/agents、/persona/... 等），仅拦截明确本地文件链接', () => {
  const h = createBootHarness()

  const spaRoutes = [
    '/agents',
    '/agents/123',
    '/agents/codex.bot',
    '/persona/conv-1',
    '/persona/new',
    '/todos/123',
    '/inbox',
    '/kb/guide.md',
    '/projects/demo/readme.md',
    '/s/mac/readme.md',
    '/screen/mac',
    '/files/index.ts',
    '/v1/projects/foo.md',
    '/dashboard',
  ]
  for (const href of spaRoutes) {
    const res = h.clickLink(href, href)
    assert.equal(res.prevented, false, `SPA 路由不应被拦截: ${href}`)
    assert.equal(res.preview, null, `SPA 路由不应打开右侧预览: ${href}`)
  }

  // 即使 <a href="/agents"> 内嵌 <code>app.ts</code>，也应放行给 SPA 路由而不误落入 code 预览
  const nestedCodeLink = h.clickLink('/agents', 'app.ts', { insideCode: true, codeText: 'app.ts' })
  assert.equal(nestedCodeLink.prevented, false)
  assert.equal(nestedCodeLink.preview, null)

  // 明确本地文件链接仍正确打开右侧预览
  const fileRes = h.clickLink('file:///Users/alice/repo/app.ts#L8-L12')
  assert.equal(fileRes.prevented, true)
  assert.equal(fileRes.preview?.msg?.path, '/Users/alice/repo/app.ts')
  assert.equal(fileRes.preview?.msg?.line, 8)
  assert.equal(fileRes.preview?.msg?.endLine, 12)

  const downloadRes = h.clickLink('/api/v1/machines/m1/file/download?path=%2FUsers%2Falice%2Fnotes.md&cwd=%2FUsers%2Falice', 'notes.md:4')
  assert.equal(downloadRes.prevented, true)
  assert.equal(downloadRes.preview?.msg?.path, '/Users/alice/notes.md')
  assert.equal(downloadRes.preview?.msg?.cwd, '/Users/alice')
  assert.equal(downloadRes.preview?.msg?.line, 4)

  const absLocalRes = h.clickLink('/Users/alice/repo/index.mjs:15')
  assert.equal(absLocalRes.prevented, true)
  assert.equal(absLocalRes.preview?.msg?.path, '/Users/alice/repo/index.mjs')
  assert.equal(absLocalRes.preview?.msg?.line, 15)
})

test('v0.9.1 #3: 嵌入模式一律隐藏双侧栏，支持 postMessage 无重载 SPA 导航、ping/pong 探活与非法源拦截', () => {
  const h = createBootHarness({ pathname: '/' })

  // 嵌入模式下根路由也必须隐藏 Persona 内嵌侧栏
  assert.equal(h.docEl.dataset.dshHideSidebar, '1')
  assert.ok(h.posted.some(p => p.msg?.type === 'dsh-persona-ready' && p.msg?.pathname === '/'))

  // 非法 origin 的导航消息必须被忽略
  h.posted.length = 0
  h.sendParentMessage({ type: 'dsh-persona-navigate', path: '/evil' }, 'https://evil.example.com')
  assert.equal(h.pushStateCalls.length, 0)
  assert.equal(h.locationObj.pathname, '/')

  // 合法父源发送 dsh-persona-navigate 触发 pushState + popstate 无刷新导航并回传 dsh-persona-route
  h.posted.length = 0
  h.sendParentMessage({ type: 'dsh-persona-navigate', path: '/s/m1/sess-9?tab=chat' })
  assert.equal(h.pushStateCalls.length, 1)
  assert.equal(h.locationObj.pathname, '/s/m1/sess-9')
  assert.equal(h.locationObj.search, '?tab=chat')
  assert.ok(h.dispatchedEvents.some(ev => ev.type === 'popstate'), '应派发 popstate 驱动 Persona SPA 路由')
  assert.equal(h.docEl.dataset.dshHideSidebar, '1')
  assert.ok(
    h.posted.some(p => p.msg?.type === 'dsh-persona-route' && p.msg?.pathname === '/s/m1/sess-9' && p.msg?.path === '/s/m1/sess-9?tab=chat'),
    '导航后应回传 dsh-persona-route 以反向同步侧栏高亮',
  )

  // ping / pong 探活
  h.posted.length = 0
  h.sendParentMessage({ type: 'dsh-persona-ping' })
  assert.ok(h.posted.some(p => p.msg?.type === 'dsh-persona-pong' && p.msg?.pathname === '/s/m1/sess-9'))
})

test('v0.9.1 #3: client.js 单次 /launch + postMessage 导航 + 反向高亮 + 双轨新建 + 休眠唤醒重连回归检查', async () => {
  const clientSrc = await readFile(path.resolve(process.cwd(), 'client.js'), 'utf8')

  // 1. iframe key 仅依赖 nonce，不因路由切换而销毁重建
  assert.ok(clientSrc.includes('key: `persona-frame-${nonce}`'), 'iframe key 应仅依赖 nonce')
  assert.ok(!clientSrc.includes('key: `${target.url}#${nonce}`'), '不应再使用 target.url 作为 iframe key')

  // 2. POST /launch effect 仅依赖 [nonce]
  assert.match(clientSrc, /fetch\(LAUNCH_PATH,[\s\S]*?\}\s*,\s*\[nonce\]\)/, '初始 /launch 应仅在 nonce 变化时触发')

  // 3. postMessage 无刷新导航与就绪补发
  assert.match(clientSrc, /type:\s*['"]dsh-persona-navigate['"]/, '切路由应发送 dsh-persona-navigate')
  assert.match(clientSrc, /msg\.type === ['"]dsh-persona-ready['"]/, '应监听 dsh-persona-ready 补发待导航路由')
  assert.ok(clientSrc.includes('pendingNavPathRef'), '应支持 iframe 未就绪时暂存待导航路由')
  assert.ok(clientSrc.includes('observedRouteListeners'), '应支持 iframe 路由变化反向同步侧栏高亮')

  // 4. 侧栏顶部 + 默认改开 DSH 快问，同时保留 Persona 长任务入口
  assert.match(clientSrc, /const handleNewDsh = \(\) => \{\s*nav\.startDshSession\(\)/, '+ 主按钮应默认开 DSH 快问')
  assert.ok(clientSrc.includes('const handleNewPersonaTask = () =>'), '应保留发起 Persona 长任务入口')
  assert.match(clientSrc, /openExternalSession\(['"]\/j\/new['"],\s*['"]persona:new['"]\)/)

  // 5. 休眠唤醒 online / visibilitychange 健康探活与自动重连
  assert.match(clientSrc, /window\.addEventListener\(['"]online['"]/, '应监听 window online 事件触发探活重连')
  assert.match(clientSrc, /type:\s*['"]dsh-persona-ping['"]/, '唤醒探活应发送 dsh-persona-ping')
  assert.match(clientSrc, /msg\.type === ['"]dsh-persona-pong['"]/, '唤醒探活应监听 dsh-persona-pong')
})
