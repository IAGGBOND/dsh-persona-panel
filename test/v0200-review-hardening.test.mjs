import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'

import plugin, {
  AGY_CLI_TIMEOUT_MS,
  AGY_TOTAL_BUDGET_MS,
  ATTENTION_PATH,
  DEFAULT_DOC_FAVORITES,
  FILE_PATH,
  GLASS_PRESETS,
  LAUNCH_PATH,
  QUOTAS_PATH,
  QUOTA_REFRESH_PATH,
  TODOS_PATH,
  buildDarkBootScript,
  buildProxyHtmlCsp,
  clearAttentionCache,
  clearPersonaConfigCache,
  clearQuotasCache,
  clearSettingsCache,
  clearTodosCache,
  createQuotaRegistry,
  getAttentionSnapshot,
  getEffectiveSettingsState,
  getProviderQuotaSnapshot,
  getQuotasSnapshot,
  getTodoProjectionSnapshot,
  handleDocsMutation,
  handleTodosMutation,
  normalizeSafeRelativePath,
  parsePersonaAntigravityQuota,
  projectTodosPayload,
  readAntigravityQuota,
  readFavoriteDoc,
  readLocalPersonaConfig,
  refreshProviderQuota,
  resolveEnvTokenScope,
  sanitizeHttpUrl,
  startGlassProxy,
  toggleFavoriteDocCheckbox,
  writePersonaToken,
} from '../index.mjs'

const ROOT_DIR = path.resolve(process.cwd())

function createDeferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function parseRgba(cssColor) {
  const m = String(cssColor || '').match(
    /rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*(\d+(?:\.\d+)?))?\s*\)/i,
  )
  assert.ok(m, `Expected valid rgb/rgba color, got: ${cssColor}`)
  return {
    r: Number(m[1]),
    g: Number(m[2]),
    b: Number(m[3]),
    a: m[4] === undefined ? 1 : Number(m[4]),
  }
}

function compositeOver(fg, bg) {
  const a = fg.a
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
    a: 1,
  }
}

function relativeLuminance({ r, g, b }) {
  const toLinear = (c) => {
    const s = c / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b)
}

function wcagContrast(rgb1, rgb2) {
  const l1 = relativeLuminance(rgb1)
  const l2 = relativeLuminance(rgb2)
  const lighter = Math.max(l1, l2)
  const darker = Math.min(l1, l2)
  return (lighter + 0.05) / (darker + 0.05)
}

function extractCssBlock(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 'm')
  const m = css.match(re)
  return m ? m[1] : ''
}

function extractCssProp(block, prop) {
  const escaped = prop.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = block.match(new RegExp(`${escaped}\\s*:\\s*([^;\\n}]+)`))
  return m ? m[1].trim() : ''
}

function createStatefulReactHarness(clientSrc, { fetchImpl, fakeTimers, route = '/__todos__', messageChannelImpl } = {}) {
  const instances = new Map()
  let activeInstanceKey = 'root'
  let hookCursor = 0
  let loadedModule = null

  const getSlot = (key) => {
    let slot = instances.get(key)
    if (!slot) {
      slot = { states: [], refs: [], memos: [], effects: [], cleanups: [] }
      instances.set(key, slot)
    }
    return slot
  }

  const depsChanged = (prevDeps, nextDeps) => {
    if (!prevDeps || !nextDeps) return true
    if (prevDeps.length !== nextDeps.length) return true
    for (let i = 0; i < prevDeps.length; i++) {
      if (!Object.is(prevDeps[i], nextDeps[i])) return true
    }
    return false
  }

  const mockReact = {
    Fragment: Symbol.for('react.fragment'),
    memo: (fn) => fn,
    createElement(type, props, ...children) {
      return {
        type,
        props: props || {},
        children: children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false),
      }
    },
    useState(init) {
      const slot = getSlot(activeInstanceKey)
      const idx = hookCursor++
      if (!(idx in slot.states)) {
        slot.states[idx] = typeof init === 'function' ? init() : init
      }
      const capturedSlot = slot
      const setter = (next) => {
        capturedSlot.states[idx] = typeof next === 'function' ? next(capturedSlot.states[idx]) : next
      }
      return [slot.states[idx], setter]
    },
    useRef(init) {
      const slot = getSlot(activeInstanceKey)
      const idx = hookCursor++
      if (!(idx in slot.refs)) {
        slot.refs[idx] = { current: init }
      }
      return slot.refs[idx]
    },
    useCallback(fn, deps) {
      const slot = getSlot(activeInstanceKey)
      const idx = hookCursor++
      const prev = slot.memos[idx]
      if (!prev || depsChanged(prev.deps, deps)) {
        slot.memos[idx] = { value: fn, deps }
        return fn
      }
      return prev.value
    },
    useMemo(fn, deps) {
      const slot = getSlot(activeInstanceKey)
      const idx = hookCursor++
      const prev = slot.memos[idx]
      if (!prev || depsChanged(prev.deps, deps)) {
        const value = fn()
        slot.memos[idx] = { value, deps }
        return value
      }
      return prev.value
    },
    useEffect(fn, deps) {
      const slot = getSlot(activeInstanceKey)
      const idx = hookCursor++
      slot.effects[idx] = { fn, deps }
    },
  }

  const windowListeners = new Map()
  const storage = new Map([['dsh-persona-panel:route', route]])

  const win = {
    __ModuleLoader__: {
      load(def) {
        loadedModule = def
      },
    },
    location: { origin: 'http://127.0.0.1:3000', protocol: 'http:' },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    setTimeout: fakeTimers ? fakeTimers.setTimeout : setTimeout,
    clearTimeout: fakeTimers ? fakeTimers.clearTimeout : clearTimeout,
    setInterval: fakeTimers ? fakeTimers.setInterval : () => 1,
    clearInterval: fakeTimers ? fakeTimers.clearInterval : () => {},
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set())
      windowListeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      windowListeners.get(type)?.delete(fn)
    },
  }

  const sandbox = {
    window: win,
    navigator: { clipboard: { writeText: async () => {} } },
    fetch: fetchImpl,
    AbortController,
    MessageChannel: messageChannelImpl || MessageChannel,
    URLSearchParams,
    Intl,
    URL,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    Promise,
    Error,
    RegExp,
    JSON,
  }

  vm.runInNewContext(clientSrc, sandbox)
  const dictMatch = clientSrc.match(/(?:const|var) dictionaries = (\{[\s\S]*?\n    \});?\s*\n\s*\/\/ === 3\. Styles ===/)
  const dictionaries = vm.runInNewContext(`(${dictMatch[1]})`)
  const t = (k) => dictionaries.zh[k] ?? k

  const loadedPlugin = loadedModule.factory((id) => {
    if (id === 'react') return mockReact
    throw new Error(`Unexpected module: ${id}`)
  })

  const mainSlots = new Map()
  loadedPlugin.apply({
    effect() {},
    locale: { register() {}, bind: () => t },
    layout: { selectPanel() {} },
    slots: {
      entries: () => [],
      inject(name, cb) {
        if (name === 'main') cb()
      },
      register(opts, comp) {
        if (opts?.name === 'main') mainSlots.set(opts.key, comp)
        return () => {}
      },
    },
    inject() {},
  })

  const seenDuringRender = new Set()

  function expand(node, pathPrefix) {
    if (!node || typeof node !== 'object') return node
    if (typeof node.type === 'function') {
      const compName = node.type.name || 'Anon'
      const compKey = `${pathPrefix}/${compName}${node.props?.key ? `:${node.props.key}` : ''}`
      seenDuringRender.add(compKey)
      const prevKey = activeInstanceKey
      const prevCursor = hookCursor
      activeInstanceKey = compKey
      hookCursor = 0
      let rendered
      try {
        rendered = node.type({ ...node.props, children: node.children })
      } finally {
        activeInstanceKey = prevKey
        hookCursor = prevCursor
      }
      return expand(rendered, compKey)
    }
    return {
      ...node,
      children: Array.isArray(node.children)
        ? node.children.map((ch, idx) => expand(ch, `${pathPrefix}.${idx}`))
        : [],
    }
  }

  function flushEffectsForMounted() {
    // Unmount components that disappeared since previous render
    for (const [key, slot] of [...instances.entries()]) {
      if (!seenDuringRender.has(key)) {
        for (const cleanup of slot.cleanups) {
          if (typeof cleanup === 'function') cleanup()
        }
        instances.delete(key)
      }
    }
    // Run new/changed effects on mounted components
    for (const [key, slot] of instances.entries()) {
      if (!seenDuringRender.has(key)) continue
      slot.prevEffects = slot.prevEffects || []
      for (let i = 0; i < slot.effects.length; i++) {
        const eff = slot.effects[i]
        if (!eff) continue
        const prev = slot.prevEffects[i]
        if (!prev || depsChanged(prev.deps, eff.deps)) {
          if (typeof slot.cleanups[i] === 'function') {
            slot.cleanups[i]()
            slot.cleanups[i] = null
          }
          const cleanup = eff.fn()
          slot.cleanups[i] = typeof cleanup === 'function' ? cleanup : null
          slot.prevEffects[i] = { deps: eff.deps }
        }
      }
    }
  }

  function renderPanel(panelKey, props = {}) {
    seenDuringRender.clear()
    const comp = mainSlots.get(panelKey)
    assert.ok(comp, `Panel ${panelKey} should be registered`)
    const tree = expand(comp({ t, ...props }), panelKey)
    flushEffectsForMounted()
    return tree
  }

  function unmountAll() {
    seenDuringRender.clear()
    flushEffectsForMounted()
  }

  return { t, win, windowListeners, storage, renderPanel, unmountAll }
}

function collect(node, pred, acc = []) {
  if (!node || typeof node !== 'object') return acc
  if (pred(node)) acc.push(node)
  for (const ch of node.children || []) collect(ch, pred, acc)
  return acc
}

function textOf(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (!node || typeof node !== 'object') return ''
  return (node.children || []).map(textOf).join(' ')
}

function createFakeTimers() {
  let now = 1_000_000
  let nextId = 1
  const timers = new Map()
  return {
    setTimeout(fn, ms = 0) {
      const id = nextId++
      timers.set(id, { fn, due: now + Math.max(0, Number(ms) || 0), interval: null })
      return id
    },
    clearTimeout(id) {
      timers.delete(id)
    },
    setInterval(fn, ms = 1000) {
      const id = nextId++
      const step = Math.max(1, Number(ms) || 1000)
      timers.set(id, { fn, due: now + step, interval: step })
      return id
    },
    clearInterval(id) {
      timers.delete(id)
    },
    advance(ms) {
      const target = now + ms
      while (true) {
        let earliestId = null
        let earliest = null
        for (const [id, item] of timers.entries()) {
          if (item.due <= target && (!earliest || item.due < earliest.due)) {
            earliest = item
            earliestId = id
          }
        }
        if (!earliest || earliestId === null) break
        now = earliest.due
        if (earliest.interval !== null) {
          earliest.due = now + earliest.interval
        } else {
          timers.delete(earliestId)
        }
        earliest.fn()
      }
      now = target
    },
  }
}

test('P0-1: 源码、测试与构建产物零个人路径或私人文档名残留，DEFAULT_DOC_FAVORITES 冻结为空数组', async () => {
  assert.deepEqual(Array.from(DEFAULT_DOC_FAVORITES), [])
  assert.equal(Object.isFrozen(DEFAULT_DOC_FAVORITES), true)

  const personalPathOrDocPattern = new RegExp(
    ['/Users/' + 'gg' + 'np', '太' + '苍', '五炁' + '道鉴', '明光' + '双绝'].join('|'),
    'i',
  )
  const strictRuntimeForbiddenPattern = new RegExp(
    ['/Users/' + 'gg' + 'np', 'gg' + 'np', '太' + '苍', '五炁' + '道鉴', '明光' + '双绝'].join('|'),
    'i',
  )
  async function walkFiles(dir) {
    const out = []
    const entries = await readdir(dir, { withFileTypes: true })
    for (const d of entries) {
      const full = path.join(dir, d.name)
      if (d.isDirectory()) out.push(...(await walkFiles(full)))
      else if (d.isFile()) out.push(full)
    }
    return out
  }

  const runtimeFiles = [
    path.join(ROOT_DIR, 'index.mjs'),
    path.join(ROOT_DIR, 'client.js'),
    path.join(ROOT_DIR, 'README.md'),
    path.join(ROOT_DIR, 'package.json'),
    path.join(ROOT_DIR, 'package-lock.json'),
    ...(await walkFiles(path.join(ROOT_DIR, 'src'))),
    ...(await walkFiles(path.join(ROOT_DIR, 'dist'))),
  ]

  for (const file of runtimeFiles) {
    const content = await readFile(file, 'utf8')
    assert.equal(
      strictRuntimeForbiddenPattern.test(content),
      false,
      `文件 ${path.relative(ROOT_DIR, file)} 不得包含个人用户名、私人路径或私人文档名`,
    )
  }

  const testFiles = await walkFiles(path.join(ROOT_DIR, 'test'))
  for (const file of testFiles) {
    const content = await readFile(file, 'utf8')
    assert.equal(
      personalPathOrDocPattern.test(content),
      false,
      `测试文件 ${path.relative(ROOT_DIR, file)} 不得包含私人路径或私人文档名`,
    )
  }
})

test('P0-2: 待办与交付 prUrl 严格执行 http/https 无凭据白名单校验（服务端 + 前端双重拦截）', async () => {
  for (const unsafe of [
    'javascript:alert(1)',
    'JAVASCRIPT:fetch("https://evil.example")',
    'file:///etc/passwd',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'https://user:secret@github.com/org/repo/pull/1',
    'http://token@example.com/pr/2',
    '//evil.example.com/pr/3',
  ]) {
    assert.equal(sanitizeHttpUrl(unsafe), '', `应拦截危险 prUrl: ${unsafe}`)
  }
  assert.equal(sanitizeHttpUrl('https://github.com/org/repo/pull/42'), 'https://github.com/org/repo/pull/42')

  const projected = projectTodosPayload({
    now: Date.parse('2026-12-29T08:00:00Z'),
    timeZone: 'UTC',
    rawTodos: [
      { id: 't-xss', title: 'Bad JS PR', pr_url: 'javascript:alert(1)' },
      { id: 't-cred', title: 'Cred PR', pr_url: 'https://user:pass@github.com/org/repo/pull/9' },
      { id: 't-safe', title: 'Safe PR', pr_url: 'https://github.com/org/repo/pull/108' },
    ],
  })
  const allProjected = projected.projectGroups.flatMap((g) => g.items)
  assert.equal(allProjected.find((x) => x.id === 't-xss').prUrl, '')
  assert.equal(allProjected.find((x) => x.id === 't-cred').prUrl, '')
  assert.equal(allProjected.find((x) => x.id === 't-safe').prUrl, 'https://github.com/org/repo/pull/108')

  clearAttentionCache()
  const att = await getAttentionSnapshot({
    bypassCache: true,
    config: {
      protocol: 'http:',
      host: '127.0.0.1',
      port: 18660,
      baseUrl: 'http://127.0.0.1:18660',
      token: 'tok',
      tokenSource: 'hub.json',
      remoteBlocked: false,
    },
    fetchImpl: async (url) => {
      const u = String(url)
      if (u.endsWith('/health')) return new Response(JSON.stringify({ status: 'ok', features: [] }), { status: 200 })
      if (u.includes('/todos')) {
        return new Response(
          JSON.stringify({
            todos: [{ id: 'done-1', title: 'Done', done_at: '2026-12-29T07:00:00Z', pr_url: 'javascript:evil()' }],
          }),
          { status: 200 },
        )
      }
      return new Response(JSON.stringify({}), { status: 200 })
    },
  })
  assert.equal(att.recentDeliveries[0].prUrl, '')

  // Also verify frontend TodoProjectionView blocks unvalidated prUrl even if injected directly into snapshot state
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  const poisonedSnap = {
    ...projected,
    projectGroups: [
      {
        project: 'Security',
        isUngrouped: false,
        items: [
          { ...allProjected[0], id: 'ui-xss', prUrl: 'javascript:alert(1)' },
          { ...allProjected[0], id: 'ui-cred', prUrl: 'https://u:p@example.com/pr/1' },
          { ...allProjected[2], id: 'ui-ok', prUrl: 'https://github.com/org/repo/pull/108' },
        ],
      },
    ],
  }
  const harness = createStatefulReactHarness(clientSrc, {
    route: '/__todos__',
    fetchImpl: async (url) => {
      if (String(url).startsWith(TODOS_PATH)) {
        return new Response(JSON.stringify(poisonedSnap), { status: 200 })
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    },
  })
  harness.renderPanel('persona')
  await new Promise((r) => setImmediate(r))
  const tree = harness.renderPanel('persona')
  const prLinks = collect(tree, (n) => n.type === 'a' && n.props?.['data-action'] === 'open-todo-pr')
  assert.equal(prLinks.length, 1, '仅合法 https PR 链接可被渲染为 <a>')
  assert.equal(prLinks[0].props.href, 'https://github.com/org/repo/pull/108')
  assert.equal(prLinks[0].props.rel, 'noopener noreferrer')
  harness.unmountAll()
})

test('P0-3 & P1-2: /launch 忽略未受信 body.parentOrigin、代理强制校验宿主签发凭证、严格 CSP 注入 nonce 且支持 file:/dsh-app: MessageChannel 桥接', async () => {
  // 1. Strict CSP nonce injection helper
  const strictCsp = buildProxyHtmlCsp(
    "default-src 'self'; script-src 'self'; style-src 'self'",
    ['http://127.0.0.1:51363'],
    'AbCdEfGhIjKlMnOpQrStUvWx',
  )
  assert.ok(strictCsp.includes("script-src 'self' 'nonce-AbCdEfGhIjKlMnOpQrStUvWx'"))
  assert.ok(strictCsp.includes("style-src 'self' 'nonce-AbCdEfGhIjKlMnOpQrStUvWx'"))
  assert.ok(strictCsp.includes("frame-ancestors 'self' http://127.0.0.1:51363"))

  // Upstream with unsafe-inline on style-src (without existing nonce/hash) must NOT get a nonce added to style-src
  const mixedCsp = buildProxyHtmlCsp(
    "default-src 'none'; script-src 'self' 'nonce-up123'; style-src 'self' 'unsafe-inline'",
    ['http://127.0.0.1:51363'],
    'AbCdEfGhIjKlMnOpQrStUvWx',
  )
  assert.ok(mixedCsp.includes("script-src 'self' 'nonce-up123' 'nonce-AbCdEfGhIjKlMnOpQrStUvWx'"))
  assert.ok(mixedCsp.includes("style-src 'self' 'unsafe-inline'"))
  assert.ok(!mixedCsp.includes("style-src 'self' 'unsafe-inline' 'nonce-"))

  // 2. End-to-end LAUNCH_PATH -> GlassProxy ticket -> Set-Cookie -> untrusted body.parentOrigin ignored
  const upstream = http.createServer((_req, res) => {
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self'",
    })
    res.end('<html><head></head><body>Persona</body></html>')
  })
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve))
  const upstreamPort = upstream.address().port

  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-launch-sec-'))
  const oldEnvUrl = process.env.PERSONA_URL
  process.env.PERSONA_URL = `http://127.0.0.1:${upstreamPort}`
  clearPersonaConfigCache()

  const routes = new Map()
  const cleanups = []
  const regEffect = (fn) => {
    const off = fn()
    if (typeof off === 'function') cleanups.push(off)
  }
  plugin.apply({
    effect: regEffect,
    inject(_deps, cb) {
      cb({
        effect: regEffect,
        get(name) {
          if (name === 'connection') {
            return { fetch: { register(r) { routes.set(r.path, r); return () => {} } } }
          }
          return undefined
        },
      })
    },
    get() { return undefined },
  })

  try {
    const launchRoute = routes.get(LAUNCH_PATH)
    const launchRes = await launchRoute.fetch(
      new Request(`http://127.0.0.1:51363${LAUNCH_PATH}`, {
        method: 'POST',
        headers: {
          host: '127.0.0.1:51363',
          origin: 'http://127.0.0.1:51363',
          'sec-fetch-site': 'same-origin',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          path: '/a',
          parentOrigin: 'https://evil-parent.example.com',
        }),
      }),
    )
    assert.equal(launchRes.status, 200)
    const launchData = await launchRes.json()
    assert.ok(launchData.url.includes('__dsh_launch='), 'launch 应签发一次性嵌入启动票据')

    // Unauthenticated direct request to proxy port without ticket/cookie is rejected 403
    const bareProxyOrigin = new URL(launchData.url).origin
    const unauthDirect = await fetch(`${bareProxyOrigin}/a`, { headers: { accept: 'text/html' } })
    assert.equal(unauthDirect.status, 403)

    // Launch URL succeeds, strips evil-parent from frame-ancestors, and injects matching CSP nonce
    const authedHtmlRes = await fetch(launchData.url, { headers: { accept: 'text/html' } })
    assert.equal(authedHtmlRes.status, 200)
    const cspHeader = authedHtmlRes.headers.get('content-security-policy') || ''
    assert.ok(cspHeader.includes('http://127.0.0.1:51363'), '应信任真实宿主请求 Origin')
    assert.ok(!cspHeader.includes('evil-parent.example.com'), '严禁采信请求体伪造的 parentOrigin')
    const nonceMatch = cspHeader.match(/'nonce-([A-Za-z0-9+/=_-]+)'/)
    assert.ok(nonceMatch, `严格上游 CSP 应注入单次响应 nonce: ${cspHeader}`)
    const authedHtml = await authedHtmlRes.text()
    assert.ok(authedHtml.includes(`<script nonce="${nonceMatch[1]}">`))
    assert.ok(authedHtml.includes(`<style id="dsh-persona-glass-theme" nonce="${nonceMatch[1]}"`))
  } finally {
    if (oldEnvUrl === undefined) delete process.env.PERSONA_URL
    else process.env.PERSONA_URL = oldEnvUrl
    clearPersonaConfigCache()
    for (const off of cleanups.reverse()) {
      try { off() } catch {}
    }
    upstream.closeAllConnections?.()
    await new Promise((resolve) => upstream.close(resolve))
    await rm(tmpDir, { recursive: true, force: true })
  }

  // 3. Boot script with file: parentOrigin enforces bridgeToken + event.source === window.parent + bridgeGen;
  // tokenless / wrong-token / stale-gen / wrong-source connects from null/file:/dsh-app:/electron: MUST ALL be rejected!
  const makeBootBridgeHarness = (parentOrigin, extraOpts = {}) => {
    const bootScript = buildDarkBootScript(parentOrigin, {
      glassPreset: 'smoky',
      hidePersonaPixel: false,
      proxyClientToken: '__dsh_ps_session123',
      ...extraOpts,
    }).replace(/^<script[^>]*>|<\/script>$/g, '')

    let windowPostMessageCalled = false
    let replacedUrl = ''
    const listeners = new Map()
    const docEl = { classList: { add() {} }, dataset: {}, style: { setProperty() {} } }
    const parentWin = {}
    const locObj = {
      href: 'http://127.0.0.1:18661/a?__dsh_launch=secretTicket&tab=1',
      pathname: '/a',
      search: '?__dsh_launch=secretTicket&tab=1',
      hash: '',
      origin: 'http://127.0.0.1:18661',
      host: '127.0.0.1:18661',
    }
    const sandbox = {
      localStorage: { getItem: () => '', setItem() {}, removeItem() {} },
      navigator: {},
      location: locObj,
      history: {
        state: null,
        pushState(_st, _t, nextUrl) {
          const u = new URL(nextUrl, locObj.origin)
          locObj.pathname = u.pathname
          locObj.search = u.search
          locObj.href = u.toString()
        },
        replaceState(_st, _title, url) {
          replacedUrl = url
        },
      },
      document: {
        documentElement: docEl,
        getElementById: () => null,
        addEventListener() {},
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, [])
        listeners.get(type).push(fn)
      },
      removeEventListener() {},
      URL,
    }
    sandbox.window = {
      ...sandbox,
      parent: parentWin,
      postMessage() { windowPostMessageCalled = true },
    }
    vm.runInNewContext(bootScript, sandbox)
    const dispatchMsg = (ev) => {
      for (const fn of listeners.get('message') || []) fn(ev)
    }
    return {
      parentWin,
      docEl,
      dispatchMsg,
      get windowPostMessageCalled() { return windowPostMessageCalled },
      get replacedUrl() { return replacedUrl },
    }
  }

  // 3a. Opaque/custom origin with NO BRIDGE_TOKEN configured MUST reject null/file:/dsh-app:/electron: connect
  const tokenlessHarness = makeBootBridgeHarness('file:', {
    allowedParentOrigins: ['file:', 'dsh-app://app', 'electron://app'],
  })
  assert.equal(tokenlessHarness.windowPostMessageCalled, false, 'file: 父窗口下严禁直接调用 window.parent.postMessage(..., "file:")')
  assert.equal(tokenlessHarness.replacedUrl, '/a?tab=1', '启动脚本应立即从地址栏剥离 __dsh_launch 票据')
  for (const opaqueOrigin of ['null', 'file://', 'dsh-app://app', 'electron://app']) {
    const msgs = []
    const fakePort = { onmessage: null, start() {}, postMessage(m) { msgs.push(m) } }
    tokenlessHarness.dispatchMsg({
      source: tokenlessHarness.parentWin,
      origin: opaqueOrigin,
      ports: [fakePort],
      data: { type: 'dsh-persona-connect', glassPreset: 'obsidian', hidePersonaPixel: true },
    })
    assert.equal(msgs.length, 0, `未配置 bridgeToken 时 ${opaqueOrigin} 绝不得建立桥接`)
    assert.equal(tokenlessHarness.docEl.dataset.dshGlassPreset, 'smoky')
    assert.equal(tokenlessHarness.docEl.dataset.dshHidePixel, undefined)
  }

  // 3b. With BRIDGE_TOKEN configured: reject missing token, wrong token, wrong source, untrusted origin; accept valid token + parent source + monotonic gen; old port invalidated on replace
  const sessionToken = 'bt_valid_session_secret_01'
  const authedHarness = makeBootBridgeHarness('file:', {
    bridgeToken: sessionToken,
    allowedParentOrigins: ['file:', 'dsh-app://app', 'electron://app'],
  })
  for (const badCase of [
    { label: 'missing token', source: authedHarness.parentWin, origin: 'null', data: { type: 'dsh-persona-connect', bridgeGen: 1, glassPreset: 'obsidian' } },
    { label: 'wrong token', source: authedHarness.parentWin, origin: 'null', data: { type: 'dsh-persona-connect', bridgeToken: 'wrong', bridgeGen: 1, glassPreset: 'obsidian' } },
    { label: 'wrong source', source: {}, origin: 'null', data: { type: 'dsh-persona-connect', bridgeToken: sessionToken, bridgeGen: 1, glassPreset: 'obsidian' } },
    { label: 'untrusted origin', source: authedHarness.parentWin, origin: 'https://evil.example.com', data: { type: 'dsh-persona-connect', bridgeToken: sessionToken, bridgeGen: 1, glassPreset: 'obsidian' } },
  ]) {
    const msgs = []
    const port = { onmessage: null, start() {}, postMessage(m) { msgs.push(m) } }
    authedHarness.dispatchMsg({ ...badCase, ports: [port] })
    assert.equal(msgs.length, 0, `桥接拒绝矩阵 [${badCase.label}] 必须拒绝`)
    assert.equal(authedHarness.docEl.dataset.dshGlassPreset, 'smoky')
  }

  const port1Msgs = []
  let port1Closed = false
  const port1 = {
    onmessage: null,
    start() {},
    close() { port1Closed = true },
    postMessage(m) { port1Msgs.push(m) },
  }
  authedHarness.dispatchMsg({
    source: authedHarness.parentWin,
    origin: 'null',
    ports: [port1],
    data: { type: 'dsh-persona-connect', bridgeToken: sessionToken, bridgeGen: 2, glassPreset: 'obsidian', hidePersonaPixel: true },
  })
  assert.equal(authedHarness.docEl.dataset.dshGlassPreset, 'obsidian')
  assert.equal(authedHarness.docEl.dataset.dshHidePixel, '1')
  assert.ok(port1Msgs.some((m) => m.type === 'dsh-persona-ready' && m.bridgeGen === 2 && m.bridgeToken === sessionToken))

  // Stale generation (< 2) connect is rejected and does NOT replace active port1
  const stalePortMsgs = []
  const stalePort = { onmessage: null, start() {}, postMessage(m) { stalePortMsgs.push(m) } }
  authedHarness.dispatchMsg({
    source: authedHarness.parentWin,
    origin: 'null',
    ports: [stalePort],
    data: { type: 'dsh-persona-connect', bridgeToken: sessionToken, bridgeGen: 1, glassPreset: 'clear' },
  })
  assert.equal(stalePortMsgs.length, 0, '旧世代 bridgeGen 握手必须被拒绝')
  assert.equal(port1Closed, false)
  assert.equal(authedHarness.docEl.dataset.dshGlassPreset, 'obsidian')

  // Newer generation (gen 3) replaces port1 and invalidates old port1 handler
  const port2Msgs = []
  const port2 = { onmessage: null, start() {}, postMessage(m) { port2Msgs.push(m) } }
  authedHarness.dispatchMsg({
    source: authedHarness.parentWin,
    origin: 'dsh-app://app',
    ports: [port2],
    data: { type: 'dsh-persona-connect', bridgeToken: sessionToken, bridgeGen: 3, glassPreset: 'midnight' },
  })
  assert.equal(port1Closed, true, '新世代通道建立后必须关闭旧通道')
  assert.equal(port1.onmessage, null, '旧通道回调必须清空')
  assert.equal(authedHarness.docEl.dataset.dshGlassPreset, 'midnight')
  assert.ok(port2Msgs.some((m) => m.type === 'dsh-persona-ready' && m.bridgeGen === 3))

  // Messages on port2 with wrong token or wrong gen are rejected
  port2.onmessage({ data: { type: 'dsh-persona-prefs', bridgeToken: 'wrong', bridgeGen: 3, glassPreset: 'clear' } })
  port2.onmessage({ data: { type: 'dsh-persona-prefs', bridgeToken: sessionToken, bridgeGen: 2, glassPreset: 'clear' } })
  assert.equal(authedHarness.docEl.dataset.dshGlassPreset, 'midnight')
  port2.onmessage({ data: { type: 'dsh-persona-prefs', bridgeToken: sessionToken, bridgeGen: 3, glassPreset: 'clear' } })
  assert.equal(authedHarness.docEl.dataset.dshGlassPreset, 'clear')
})

test('P0-3b: 远程凭据严格绑定规范化 Origin、要求 HTTPS 且清除后绝不回退本机 hub.json 令牌', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-origin-token-'))
  try {
    const hubPath = path.join(tmpDir, 'hub.json')
    const tokenFile = path.join(tmpDir, 'persona-token')
    await writeFile(hubPath, JSON.stringify({ token: 'local-hub-only-secret', listen: '127.0.0.1:18660' }), 'utf8')

    // Save remote token bound to Hub A
    await writePersonaToken('remote-hub-a-secret', {
      tokenFile,
      boundOrigin: 'https://hub-a.example.com:8443',
    })

    // Matches Hub A
    const cfgA = await readLocalPersonaConfig({
      configPath: hubPath,
      tokenFile,
      env: {},
      settings: { personaUrl: 'https://HUB-A.example.com:8443/', allowRemote: true },
      bypassCache: true,
    })
    assert.equal(cfgA.token, 'remote-hub-a-secret')
    assert.equal(cfgA.tokenSource, 'file')

    // Switching to Hub B does NOT send Hub A token AND does NOT fall back to local hub.json
    const cfgB = await readLocalPersonaConfig({
      configPath: hubPath,
      tokenFile,
      env: {},
      settings: { personaUrl: 'https://hub-b.example.com:8443', allowRemote: true },
      bypassCache: true,
    })
    assert.equal(cfgB.token, null)
    assert.equal(cfgB.tokenSource, 'none')

    // Switching back to local loopback uses local hub.json, NOT remote Hub A token
    const cfgLocal = await readLocalPersonaConfig({
      configPath: hubPath,
      tokenFile,
      env: {},
      settings: { personaUrl: '', allowRemote: false },
      bypassCache: true,
    })
    assert.equal(cfgLocal.token, 'local-hub-only-secret')
    assert.equal(cfgLocal.tokenSource, 'hub.json')

    // Clearing remote token while Hub A is still selected NEVER leaks local hub.json token to Hub A
    await writePersonaToken('', { tokenFile })
    const cfgClearedRemote = await readLocalPersonaConfig({
      configPath: hubPath,
      tokenFile,
      env: {},
      settings: { personaUrl: 'https://hub-a.example.com:8443', allowRemote: true },
      bypassCache: true,
    })
    assert.equal(cfgClearedRemote.token, null)
    assert.equal(cfgClearedRemote.tokenSource, 'none')

    // Cleartext HTTP remote upstream never attaches any token (even env token)
    const cfgInsecureHttp = await readLocalPersonaConfig({
      configPath: hubPath,
      tokenFile,
      env: { PERSONA_TOKEN: 'env-token' },
      settings: { personaUrl: 'http://hub-a.example.com:8080', allowRemote: true },
      bypassCache: true,
    })
    assert.equal(cfgInsecureHttp.token, null)
    assert.equal(cfgInsecureHttp.tokenSource, 'none')
    assert.equal(cfgInsecureHttp.remoteHttpsRequired, true)
  } finally {
    clearPersonaConfigCache()
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test('P0-4 & P1-1: 文档复选框按文件串行化防丢写、超限拒绝 413 与前端跨文档切换回包隔离', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-docs-concurrency-'))
  try {
    const wsDir = path.join(tmpDir, 'ws')
    await mkdir(wsDir, { recursive: true })
    const docsFile = path.join(tmpDir, 'doc-favorites.json')
    const mdFile = path.join(wsDir, 'tasks.md')
    const hugeFile = path.join(wsDir, 'huge.md')
    await writeFile(mdFile, '# Sprint\n- [ ] Task One\n- [ ] Task Two\n', 'utf8')
    await writeFile(hugeFile, `# Huge\n${'x'.repeat(4096)}\n`, 'utf8')

    const opts = { docsFile, homeDir: tmpDir, allowedRoots: [wsDir], defaultFavorites: [] }
    await handleDocsMutation({ action: 'add', path: mdFile }, opts)
    await handleDocsMutation({ action: 'add', path: hugeFile }, opts)

    // Simultaneous unversioned toggles on line 1 and line 2 must serialize and preserve BOTH updates
    const [r1, r2] = await Promise.all([
      toggleFavoriteDocCheckbox(mdFile, 1, true, opts),
      toggleFavoriteDocCheckbox(mdFile, 2, true, opts),
    ])
    assert.equal(r1.ok, true)
    assert.equal(r2.ok, true)
    const diskContent = await readFile(mdFile, 'utf8')
    assert.equal(diskContent, '# Sprint\n- [x] Task One\n- [x] Task Two\n')

    // Bounded FileHandle read rejects oversized markdown with 413
    const overLimit = await readFavoriteDoc(hugeFile, { ...opts, maxTextBytes: 1024 })
    assert.equal(overLimit.ok, false)
    assert.equal(overLimit.status, 413)
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }

  // Frontend DocsCenter cross-document switch isolation with controllable Promises
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  const toggleDocADeferred = createDeferred()
  const readDocBDeferred = createDeferred()

  const docAPath = '/workspace/doc-a.md'
  const docBPath = '/workspace/doc-b.md'
  const harness = createStatefulReactHarness(clientSrc, {
    route: '/__docs__',
    fetchImpl: async (url, init = {}) => {
      const u = String(url)
      const method = String(init.method || 'GET').toUpperCase()
      if (u === '/api/dsh-persona-panel/docs' && method === 'GET') {
        return new Response(
          JSON.stringify({
            ok: true,
            isDefault: false,
            items: [
              { path: docAPath, name: 'doc-a.md', title: 'Doc A', exists: true },
              { path: docBPath, name: 'doc-b.md', title: 'Doc B', exists: true },
            ],
          }),
          { status: 200 },
        )
      }
      if (u.includes(encodeURIComponent(docAPath)) && method === 'GET') {
        return new Response(
          JSON.stringify({ ok: true, content: '# Doc A\n- [ ] Check A\n', revision: 'rev-a1' }),
          { status: 200 },
        )
      }
      if (u.includes(encodeURIComponent(docBPath)) && method === 'GET') {
        await readDocBDeferred.promise
        return new Response(
          JSON.stringify({ ok: true, content: '# Doc B\n- [ ] Check B\n', revision: 'rev-b1' }),
          { status: 200 },
        )
      }
      if (u === '/api/dsh-persona-panel/docs' && method === 'POST') {
        await toggleDocADeferred.promise
        return new Response(
          JSON.stringify({ ok: true, content: '# Doc A\n- [x] Check A\n', revision: 'rev-a2' }),
          { status: 200 },
        )
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    },
  })

  harness.renderPanel('persona')
  await new Promise((r) => setImmediate(r))
  let tree = harness.renderPanel('persona')
  await new Promise((r) => setImmediate(r))
  tree = harness.renderPanel('persona')
  assert.ok(textOf(tree).includes('Check A'), '初始应加载 Doc A')

  // Trigger checkbox toggle on Doc A (stays in-flight)
  const checkboxA = collect(tree, (n) => n.props?.className === 'dsh-md-task-checkbox')[0]
  assert.ok(checkboxA)
  checkboxA.props.onChange({ target: { checked: true } })

  // Immediately switch to Doc B while Doc A write AND Doc B read are both in-flight
  const selectDocBBtn = collect(
    tree,
    (n) => n.props?.className === 'dsh-docs-item-main' && n.props?.title === docBPath,
  )[0]
  assert.ok(selectDocBBtn)
  selectDocBBtn.props.onClick()
  tree = harness.renderPanel('persona')

  // While Doc B is loading, Doc A's old content must NOT be rendered under Doc B!
  const readerBodyLoading = collect(tree, (n) => n.props?.className === 'dsh-docs-reader-body')[0]
  assert.ok(!textOf(readerBodyLoading).includes('Check A'), '切换加载 Doc B 期间不得显示旧 Doc A 正文或允许勾选')

  // Doc B finishes loading first
  readDocBDeferred.resolve()
  await new Promise((r) => setImmediate(r))
  tree = harness.renderPanel('persona')
  assert.ok(textOf(tree).includes('Check B'), 'Doc B 加载完成后应显示 Doc B 正文')

  // Late response from Doc A's checkbox toggle arrives AFTER switching to Doc B -> must NOT overwrite Doc B!
  toggleDocADeferred.resolve()
  await new Promise((r) => setImmediate(r))
  tree = harness.renderPanel('persona')
  const readerBodyFinal = collect(tree, (n) => n.props?.className === 'dsh-docs-reader-body')[0]
  assert.ok(textOf(readerBodyFinal).includes('Check B'), '旧文档 Doc A 的慢回包绝不能覆盖当前 Doc B')
  assert.ok(!textOf(readerBodyFinal).includes('Check A'))
  harness.unmountAll()
})

test('P1-4: 设置抽屉毛玻璃预览按所有者隔离，非点击关闭直接卸载时自动释放预览且旧保存回包不误清', async () => {
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  const firstSaveDeferred = createDeferred()
  let saveCallCount = 0

  const harness = createStatefulReactHarness(clientSrc, {
    route: '/__todos__',
    fetchImpl: async (url, init = {}) => {
      const u = String(url)
      const method = String(init.method || 'GET').toUpperCase()
      if (u.startsWith('/api/dsh-persona-panel/settings') && method === 'POST') {
        saveCallCount += 1
        if (saveCallCount === 1) await firstSaveDeferred.promise
        return new Response(
          JSON.stringify({
            ok: true,
            settings: { glassPreset: 'smoky', routes: [], homeSections: [] },
            persisted: {},
            sources: {},
            lockedByEnv: [],
          }),
          { status: 200 },
        )
      }
      if (u.startsWith('/api/dsh-persona-panel/settings')) {
        return new Response(
          JSON.stringify({
            ok: true,
            settings: { glassPreset: 'smoky', routes: [], homeSections: [] },
            persisted: {},
            sources: {},
            lockedByEnv: [],
            tokenConfigured: false,
            tokenSource: 'none',
          }),
          { status: 200 },
        )
      }
      if (u.startsWith(TODOS_PATH)) {
        return new Response(
          JSON.stringify(projectTodosPayload({ rawTodos: [], now: Date.now(), timeZone: 'UTC' })),
          { status: 200 },
        )
      }
      return new Response(JSON.stringify({ ok: true, providers: [] }), { status: 200 })
    },
  })

  harness.renderPanel('home')
  await new Promise((r) => setImmediate(r))
  let homeTree = harness.renderPanel('home')

  // Open settings on Home and preview 'obsidian'
  collect(homeTree, (n) => n.props?.['data-action'] === 'open-plugin-settings')[0].props.onClick()
  homeTree = harness.renderPanel('home')
  collect(homeTree, (n) => n.props?.['data-glass-option'] === 'obsidian')[0].props.onClick()
  homeTree = harness.renderPanel('home')
  assert.equal(homeTree.props['data-glass-preset'], 'obsidian')

  // Start slow Save in Drawer #1
  const saveBtn = collect(homeTree, (n) => n.props?.['data-action'] === 'save-settings')[0]
  const pendingSave = saveBtn.props.onClick()

  // Switch panel directly (unmounting Home & its open PluginSettingsModal without clicking Close!)
  // First render commits Home's unmount effect cleanup; subsequent render reflects the released preview state
  harness.renderPanel('persona')
  const personaTreeAfterSwitch = harness.renderPanel('persona')
  assert.equal(
    personaTreeAfterSwitch.props['data-glass-preset'],
    'smoky',
    '抽屉卸载时必须立即释放未保存的 obsidian 预览态',
  )

  // Open Drawer #2 on PersonaPage and preview 'midnight'
  collect(personaTreeAfterSwitch, (n) => n.props?.['data-action'] === 'open-plugin-settings')[0].props.onClick()
  let personaTree = harness.renderPanel('persona')
  collect(personaTree, (n) => n.props?.['data-glass-option'] === 'midnight')[0].props.onClick()
  personaTree = harness.renderPanel('persona')
  assert.equal(personaTree.props['data-glass-preset'], 'midnight')

  // Now Drawer #1's stale save resolves -> must NOT clear Drawer #2's active 'midnight' preview!
  firstSaveDeferred.resolve()
  await pendingSave
  await new Promise((r) => setImmediate(r))
  personaTree = harness.renderPanel('persona')
  assert.equal(
    personaTree.props['data-glass-preset'],
    'midnight',
    '旧抽屉异步保存完成不得清除新抽屉正在持有的 midnight 预览',
  )
  harness.unmountAll()
})

test('P1-5..P1-8: 待办服务端异常 200 保护、503 不重复创建、严格 setDue 校验，以及前端即时乐观更新、慢 GET 不回退、可重试 8s 撤销与假时钟过期', async () => {
  clearTodosCache()
  const baseCfg = {
    protocol: 'http:',
    host: '127.0.0.1',
    port: 18660,
    baseUrl: 'http://127.0.0.1:18660',
    token: 'tok',
    tokenSource: 'hub.json',
    remoteBlocked: false,
  }

  // 1. Seed valid todo snapshot, then upstream returns malformed 200 {} (missing todos array) -> preserves last valid snapshot as stale!
  let returnMalformed200 = false
  const mockUpstream = async (url) => {
    const u = String(url)
    if (u.endsWith('/health')) return new Response(JSON.stringify({ status: 'ok', features: [] }), { status: 200 })
    if (u.includes('/api/v1/todos')) {
      if (returnMalformed200) {
        return new Response(JSON.stringify({ unexpected: true }), { status: 200 })
      }
      return new Response(
        JSON.stringify({ todos: [{ id: 'todo_keep', title: 'Keep Me Safe' }] }),
        { status: 200 },
      )
    }
    return new Response(JSON.stringify({ sessions: [] }), { status: 200 })
  }

  const validSnap = await getTodoProjectionSnapshot({
    config: baseCfg,
    fetchImpl: mockUpstream,
    timeZone: 'UTC',
    bypassCache: true,
  })
  assert.equal(validSnap.counts.totalOpen, 1)

  returnMalformed200 = true
  const degradedSnap = await getTodoProjectionSnapshot({
    config: baseCfg,
    fetchImpl: mockUpstream,
    timeZone: 'UTC',
    bypassCache: true,
  })
  assert.equal(degradedSnap.degraded, true)
  assert.equal(degradedSnap.stale, true)
  assert.equal(degradedSnap.degradedReason, 'invalid-todos-payload')
  assert.equal(degradedSnap.counts.totalOpen, 1, '异常 200 响应不得把有效缓存覆盖为空列表')

  // 2. Create encountering 503 on personal-todos must NOT issue a duplicate POST to /api/v1/todos
  const createCalls = []
  const res503 = await handleTodosMutation(
    { action: 'create', title: 'No Duplicate On 503' },
    {
      config: baseCfg,
      fetchImpl: async (url) => {
        createCalls.push(String(url))
        return new Response(JSON.stringify({ code: 'overloaded' }), { status: 503 })
      },
    },
  )
  assert.equal(res503.ok, false)
  assert.equal(res503.status, 503)
  assert.equal(createCalls.length, 1, '遇到 503 结果未明时严禁二次重发创建请求')

  // 3. Invalid setDue payloads (number date or empty payload) must return 400 and NEVER clear deadline
  let patchSent = false
  for (const badPayload of [
    { action: 'setDue', id: 'todo_1', dueDate: 20261229 },
    { action: 'setDue', id: 'todo_1', dueAt: 1700000000 },
    { action: 'setDue', id: 'todo_1' },
    { action: 'setDue', id: 'todo_1', clear: true, dueDate: '2026-12-30' },
  ]) {
    const badRes = await handleTodosMutation(badPayload, {
      config: baseCfg,
      fetchImpl: async () => {
        patchSent = true
        return new Response('{}', { status: 200 })
      },
    })
    assert.equal(badRes.ok, false)
    assert.equal(badRes.status, 400)
  }
  assert.equal(patchSent, false, '非法 setDue 参数必须被 400 拦截且不触发上游 PATCH')

  // 4. Write confirmation decoupled from slow projection refresh
  const fastWrite = await handleTodosMutation(
    { action: 'toggle', id: 'todo_1', done: true },
    {
      config: baseCfg,
      postWriteTimeoutMs: 40,
      fetchImpl: async (url, init) => {
        if (init?.method === 'PATCH') {
          return new Response(JSON.stringify({ ok: true }), { status: 200 })
        }
        await new Promise((r) => setTimeout(r, 150))
        return new Response(JSON.stringify({ todos: [] }), { status: 200 })
      },
    },
  )
  assert.equal(fastWrite.ok, true, '慢投影不得拖死已成功的写入确认')

  // 5. Client optimistic update, slow GET cancellation, retryable Undo on transient failure, and 8s fake-clock expiry
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  const fakeTimers = createFakeTimers()
  const initialTodoSnap = projectTodosPayload({
    now: Date.parse('2026-12-29T08:00:00Z'),
    timeZone: 'UTC',
    rawTodos: [{ id: 'todo_opt', title: 'Optimistic Item', due_date: '2026-12-29' }],
  })
  const completedTodoSnap = projectTodosPayload({
    now: Date.parse('2026-12-29T08:01:00Z'),
    timeZone: 'UTC',
    rawTodos: [{ id: 'todo_opt', title: 'Optimistic Item', due_date: '2026-12-29', done_at: '2026-12-29T08:01:00Z' }],
  })

  const togglePostDeferred = createDeferred()
  const slowGetDeferred = createDeferred()
  let getCount = 0
  let undoAttempt = 0
  let slowGetAborted = false

  const harness = createStatefulReactHarness(clientSrc, {
    route: '/__todos__',
    fakeTimers,
    fetchImpl: async (url, init = {}) => {
      const u = String(url)
      const method = String(init.method || 'GET').toUpperCase()
      if (u.startsWith(TODOS_PATH) && method === 'GET') {
        getCount += 1
        if (getCount === 1) {
          return new Response(JSON.stringify(initialTodoSnap), { status: 200 })
        }
        init.signal?.addEventListener('abort', () => {
          slowGetAborted = true
        })
        await slowGetDeferred.promise
        return new Response(JSON.stringify(initialTodoSnap), { status: 200 })
      }
      if (u === TODOS_PATH && method === 'POST') {
        const body = JSON.parse(String(init.body))
        if (body.action === 'toggle' && body.done === true) {
          await togglePostDeferred.promise
          return new Response(JSON.stringify({ ok: true, status: 200, action: 'toggle', todoId: 'todo_opt', done: true, snapshot: completedTodoSnap }), { status: 200 })
        }
        if (body.action === 'toggle' && body.done === false) {
          undoAttempt += 1
          if (undoAttempt === 1) {
            return new Response(JSON.stringify({ ok: false, error: 'Transient network error' }), { status: 502 })
          }
          return new Response(JSON.stringify({ ok: true, status: 200, action: 'toggle', todoId: 'todo_opt', done: false, snapshot: initialTodoSnap }), { status: 200 })
        }
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    },
  })

  harness.renderPanel('persona')
  await new Promise((r) => setImmediate(r))
  let tree = harness.renderPanel('persona')
  assert.equal(collect(tree, (n) => n.props?.['data-completed-date'] === '2026-12-29').length, 0)

  // Advance 15s to start an in-flight background GET poll
  fakeTimers.advance(15_000)

  // Click checkbox -> BEFORE togglePostDeferred resolves, item MUST move optimistically to Completed AND abort in-flight GET!
  const row = collect(tree, (n) => n.props?.['data-todo-id'] === 'todo_opt')[0]
  const cb = collect(row, (n) => n.props?.['data-action'] === 'toggle-todo')[0]
  const togglePromise = cb.props.onChange()
  assert.equal(slowGetAborted, true, '发起写操作时应立即 abort 在途旧 GET 轮询')

  tree = harness.renderPanel('persona')
  const optimisticCompleted = collect(tree, (n) => n.props?.['data-completed-date'] === '2026-12-29')[0]
  assert.ok(
    optimisticCompleted && textOf(optimisticCompleted).includes('Optimistic Item'),
    '无需等待网络返回，勾选瞬间必须立即执行乐观归档更新',
  )

  // Resolve slow GET with old snapshot -> must NOT revert optimistic state!
  slowGetDeferred.resolve()
  await new Promise((r) => setImmediate(r))
  togglePostDeferred.resolve()
  await togglePromise
  tree = harness.renderPanel('persona')
  assert.ok(collect(tree, (n) => n.props?.['data-panel'] === 'todo-undo')[0], '应显示 8 秒撤销条')

  // First Undo click fails (502) -> Undo bar MUST remain available for retry!
  const undoBtn1 = collect(tree, (n) => n.props?.['data-action'] === 'undo-todo-mutation')[0]
  await undoBtn1.props.onClick()
  tree = harness.renderPanel('persona')
  const undoBarAfterFail = collect(tree, (n) => n.props?.['data-panel'] === 'todo-undo')[0]
  assert.ok(undoBarAfterFail, '撤销请求失败时必须保留撤销记录供用户重试')

  // Second Undo click succeeds -> restores open todo and dismisses Undo bar
  const undoBtn2 = collect(undoBarAfterFail, (n) => n.props?.['data-action'] === 'undo-todo-mutation')[0]
  await undoBtn2.props.onClick()
  tree = harness.renderPanel('persona')
  assert.equal(collect(tree, (n) => n.props?.['data-panel'] === 'todo-undo').length, 0)
  assert.equal(collect(tree, (n) => n.props?.['data-completed-date'] === '2026-12-29').length, 0)

  // Verify 8s fake-clock Undo auto-expiry
  const rowAgain = collect(tree, (n) => n.props?.['data-todo-id'] === 'todo_opt')[0]
  await collect(rowAgain, (n) => n.props?.['data-action'] === 'toggle-todo')[0].props.onChange()
  tree = harness.renderPanel('persona')
  assert.equal(collect(tree, (n) => n.props?.['data-panel'] === 'todo-undo').length, 1)
  fakeTimers.advance(7_999)
  tree = harness.renderPanel('persona')
  assert.equal(collect(tree, (n) => n.props?.['data-panel'] === 'todo-undo').length, 1)
  fakeTimers.advance(2)
  tree = harness.renderPanel('persona')
  assert.equal(collect(tree, (n) => n.props?.['data-panel'] === 'todo-undo').length, 0, '超过 8s 后撤销条应自动过期隐藏')
  harness.unmountAll()
})

test('P1-9: 旧版持久化 routes 升级自动补齐 todos/docs 新标签，并无损消解同名自定义 ID 冲突', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-routes-mig-'))
  try {
    const settingsFile = path.join(tmpDir, 'settings.json')
    // Simulate legacy v0.19.1 settings.json (no schemaVersion) with disabled inbox + custom 'todos' ID pointing to '/my-todos'
    await writeFile(
      settingsFile,
      JSON.stringify({
        routes: [
          { id: 'home', path: '/', labelZh: '主会话', labelEn: 'Main', enabled: true, builtin: true },
          { id: 'inbox', path: '/inbox', labelZh: '收件箱', labelEn: 'Inbox', enabled: false, builtin: true },
          { id: 'todos', path: '/my-todos', labelZh: '自建清单', labelEn: 'Custom List', enabled: true, builtin: false },
          { id: 'analytics', path: '/__analytics__', labelZh: '统计', labelEn: 'Stats', enabled: true, builtin: true },
        ],
      }),
      'utf8',
    )
    clearSettingsCache()
    const state = await getEffectiveSettingsState({ settingsFile, env: {} })
    const routes = state.settings.routes

    // 1. Existing custom route colliding with 'todos' is preserved with disambiguated ID and builtin: false
    const migratedCustom = routes.find((r) => r.path === '/my-todos')
    assert.ok(migratedCustom, '用户原有 /my-todos 自定义路由不得丢失')
    assert.equal(migratedCustom.id, 'custom-todos')
    assert.equal(migratedCustom.builtin, false)
    assert.equal(migratedCustom.labelZh, '自建清单')

    // 2. Existing disabled state on 'inbox' is preserved
    const inboxRoute = routes.find((r) => r.id === 'inbox')
    assert.equal(inboxRoute?.enabled, false)

    // 3. New v0.20.0 builtin 'todos' (/__todos__) and 'docs' (/__docs__) are automatically补齐
    const builtinTodos = routes.find((r) => r.id === 'todos')
    const builtinDocs = routes.find((r) => r.id === 'docs')
    assert.equal(builtinTodos?.path, '/__todos__')
    assert.equal(builtinTodos?.builtin, true)
    assert.equal(builtinDocs?.path, '/__docs__')
    assert.equal(builtinDocs?.builtin, true)
  } finally {
    clearSettingsCache()
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test('P1-11 & P1-12 & P2-1: 额度聚合快照保留单源失败标记、5 套毛玻璃亮暗底色 WCAG AA 对比度达标、文件预览按标签独立取消', async () => {
  // 1. Quota snapshot retains stale + lastError and non-pending failure reason across subsequent getQuotasSnapshot reads
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-quota-merge-'))
  try {
    const cachePath = path.join(tmpDir, 'quotas-cache.json')
    const configPath = path.join(tmpDir, 'quota-providers.json')
    clearQuotasCache({ cachePath })
    const reg = createQuotaRegistry()
    let dshShouldFail = false
    const readDsh = async () =>
      dshShouldFail
        ? { available: false, provider: 'dsh', reason: 'timeout' }
        : { available: true, provider: 'dsh', kind: 'money', currency: 'CNY', total: 42, updatedAt: 1000 }
    const readCodex = async () => ({ available: false, provider: 'codex', reason: 'timeout' })

    await refreshProviderQuota('dsh', { registry: reg, cachePath, configPath, readDsh, now: 1000 })
    dshShouldFail = true
    await refreshProviderQuota('dsh', { registry: reg, cachePath, configPath, readDsh, now: 2000 })
    await refreshProviderQuota('codex', { registry: reg, cachePath, configPath, readCodex, now: 2000 })

    const agg = await getQuotasSnapshot({ registry: reg, cachePath, configPath, bypassCache: false, now: 2500 })
    assert.equal(agg.dsh.available, true)
    assert.equal(agg.dsh.stale, true, '聚合快照读取必须保留 dsh 最近一次刷新失败的 stale 标记')
    assert.equal(agg.dsh.lastError, 'timeout')
    assert.equal(agg.codex.available, false)
    assert.equal(agg.codex.reason, 'timeout', '未曾成功的源刷新超时后，聚合读取必须保留 timeout 而非重置为 pending')

    const single = await getProviderQuotaSnapshot('dsh', { registry: reg, cachePath, configPath })
    assert.equal(single.quota?.stale, true)
    assert.equal(single.quota?.lastError, 'timeout')
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }

  // 2. WCAG 2.2 AA (>= 4.5:1) contrast verification across all 5 glass presets (default / hover / active) on pure white (#ffffff) and dark (#0b0f17) backgrounds
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  const tabBlock = extractCssBlock(clientSrc, '.dsh-persona-panel-btn')
  const tabColor = parseRgba(extractCssProp(tabBlock, 'color'))
  const hoverBlock = extractCssBlock(clientSrc, '.dsh-persona-panel-btn:hover')
  const hoverBg = parseRgba(extractCssProp(hoverBlock, 'background'))
  const hoverColor = parseRgba(extractCssProp(hoverBlock, 'color'))
  const activeBlock = extractCssBlock(clientSrc, '.dsh-persona-panel-tab[aria-pressed="true"]')
  const activeBg = parseRgba(extractCssProp(activeBlock, 'background'))
  const activeColor = parseRgba(extractCssProp(activeBlock, 'color'))
  const greetingBlock = extractCssBlock(clientSrc, '.dsh-home-greeting')
  const greetingColor = parseRgba(extractCssProp(greetingBlock, 'color'))

  for (const bgBackdrop of [
    { name: 'pure-white', rgb: { r: 255, g: 255, b: 255, a: 1 } },
    { name: 'deep-dark', rgb: { r: 11, g: 15, b: 23, a: 1 } },
  ]) {
    for (const preset of GLASS_PRESETS) {
      const presetBlock = extractCssBlock(clientSrc, `[data-glass-preset="${preset}"]`)
      const scrim = parseRgba(extractCssProp(presetBlock, '--dsh-glass-scrim'))
      const glassBg = parseRgba(extractCssProp(presetBlock, '--dsh-glass-bg'))
      const barBg = parseRgba(extractCssProp(presetBlock, '--dsh-glass-bar-bg'))

      const overScrim = compositeOver(scrim, bgBackdrop.rgb)
      const compositedBar = compositeOver(barBg, overScrim)
      const compositedTabText = compositeOver(tabColor, compositedBar)
      const barContrast = wcagContrast(compositedTabText, compositedBar)
      assert.ok(
        barContrast >= 4.5,
        `${preset} 预设在 ${bgBackdrop.name} 背景下顶栏未选中标签对比度应 >= 4.5:1，实际 ${barContrast.toFixed(2)}:1`,
      )

      const compositedHoverBar = compositeOver(hoverBg, compositedBar)
      const compositedHoverText = compositeOver(hoverColor, compositedHoverBar)
      const hoverContrast = wcagContrast(compositedHoverText, compositedHoverBar)
      assert.ok(
        hoverContrast >= 4.5,
        `${preset} 预设在 ${bgBackdrop.name} 背景下顶栏悬停标签对比度应 >= 4.5:1，实际 ${hoverContrast.toFixed(2)}:1`,
      )

      const compositedActiveBar = compositeOver(activeBg, compositedBar)
      const compositedActiveText = compositeOver(activeColor, compositedActiveBar)
      const activeContrast = wcagContrast(compositedActiveText, compositedActiveBar)
      assert.ok(
        activeContrast >= 4.5,
        `${preset} 预设在 ${bgBackdrop.name} 背景下顶栏选中标签对比度应 >= 4.5:1，实际 ${activeContrast.toFixed(2)}:1`,
      )

      const compositedCard = compositeOver(glassBg, overScrim)
      const compositedGreeting = compositeOver(greetingColor, compositedCard)
      const cardContrast = wcagContrast(compositedGreeting, compositedCard)
      assert.ok(
        cardContrast >= 4.5,
        `${preset} 预设在 ${bgBackdrop.name} 背景下卡片正文标题对比度应 >= 4.5:1，实际 ${cardContrast.toFixed(2)}:1`,
      )
    }
  }

  // 3. File preview drawer per-tab cancellation: opening Tab B keeps Tab A alive, closing Tab A aborts Tab A & discards late response
  const fileADeferred = createDeferred()
  const fileBDeferred = createDeferred()
  let fileAAborted = false
  let proxyMessageHandler = null

  const harness = createStatefulReactHarness(clientSrc, {
    route: '/a',
    fetchImpl: async (url, init = {}) => {
      const u = String(url)
      if (u.startsWith(LAUNCH_PATH)) {
        return new Response(
          JSON.stringify({ url: 'http://127.0.0.1:18661/a', externalUrl: 'http://127.0.0.1:18660/a', online: true }),
          { status: 200 },
        )
      }
      if (u.startsWith(FILE_PATH) && u.includes('file-a.ts')) {
        init.signal?.addEventListener('abort', () => {
          fileAAborted = true
        })
        await fileADeferred.promise
        return new Response(
          JSON.stringify({ ok: true, kind: 'code', path: '/repo/file-a.ts', name: 'file-a.ts', content: 'const a = 1;' }),
          { status: 200 },
        )
      }
      if (u.startsWith(FILE_PATH) && u.includes('file-b.ts')) {
        await fileBDeferred.promise
        return new Response(
          JSON.stringify({ ok: true, kind: 'code', path: '/repo/file-b.ts', name: 'file-b.ts', content: 'const b = 2;' }),
          { status: 200 },
        )
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    },
  })

  harness.renderPanel('persona')
  await new Promise((r) => setImmediate(r))
  let pTree = harness.renderPanel('persona')
  const iframeNode = collect(pTree, (n) => n.type === 'iframe')[0]
  assert.ok(iframeNode)
  const fakeFrameWin = { postMessage() {} }
  // Attach fake contentWindow via message event source matching
  // Locate iframeRef by rendering DocsCenter link click instead (same public openPreviewFile path!)
  harness.storage.set('dsh-persona-panel:route', '/__docs__')
  const harnessDocs = createStatefulReactHarness(clientSrc, {
    route: '/__docs__',
    fetchImpl: async (url, init = {}) => {
      const u = String(url)
      if (u === '/api/dsh-persona-panel/docs') {
        return new Response(
          JSON.stringify({
            ok: true,
            isDefault: false,
            items: [{ path: '/repo/index.md', name: 'index.md', title: 'Index', exists: true }],
          }),
          { status: 200 },
        )
      }
      if (u.startsWith('/api/dsh-persona-panel/docs?')) {
        return new Response(
          JSON.stringify({
            ok: true,
            content: '[FileA](file:///repo/file-a.ts) [FileB](file:///repo/file-b.ts)',
            revision: 'r1',
          }),
          { status: 200 },
        )
      }
      if (u.startsWith(FILE_PATH) && u.includes('file-a.ts')) {
        init.signal?.addEventListener('abort', () => {
          fileAAborted = true
        })
        await fileADeferred.promise
        return new Response(
          JSON.stringify({ ok: true, kind: 'code', path: '/repo/file-a.ts', name: 'file-a.ts', content: 'const a = 1;' }),
          { status: 200 },
        )
      }
      if (u.startsWith(FILE_PATH) && u.includes('file-b.ts')) {
        await fileBDeferred.promise
        return new Response(
          JSON.stringify({ ok: true, kind: 'code', path: '/repo/file-b.ts', name: 'file-b.ts', content: 'const b = 2;' }),
          { status: 200 },
        )
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    },
  })

  harnessDocs.renderPanel('persona')
  await new Promise((r) => setImmediate(r))
  let dTree = harnessDocs.renderPanel('persona')
  await new Promise((r) => setImmediate(r))
  dTree = harnessDocs.renderPanel('persona')

  const mdLinks = collect(dTree, (n) => n.type === 'a' && n.props?.href === '#')
  assert.equal(mdLinks.length, 2)

  // Open Tab A and Tab B concurrently -> opening Tab B must NOT abort Tab A!
  mdLinks[0].props.onClick({ preventDefault() {} })
  mdLinks[1].props.onClick({ preventDefault() {} })
  assert.equal(fileAAborted, false, '打开第二个预览标签时不得误取消第一个标签的在途请求')

  dTree = harnessDocs.renderPanel('persona')
  const previewTabs = collect(dTree, (n) => n.props?.className === 'dsh-persona-preview-tab')
  assert.equal(previewTabs.length, 2)

  // Close Tab A while still loading -> must abort Tab A and never resurrect Tab A when fileADeferred resolves
  const tabACloseBtn = collect(previewTabs[0], (n) => n.props?.className === 'dsh-persona-preview-tab-x')[0]
  tabACloseBtn.props.onClick({ stopPropagation() {} })
  assert.equal(fileAAborted, true, '关闭预览标签时必须取消该标签对应的在途请求')

  fileADeferred.resolve()
  fileBDeferred.resolve()
  await new Promise((r) => setImmediate(r))
  dTree = harnessDocs.renderPanel('persona')
  const finalMultiTabs = collect(dTree, (n) => n.props?.className === 'dsh-persona-preview-tab')
  assert.equal(finalMultiTabs.length, 0, '仅剩单标签时不应被已关闭标签的慢回包重新复活成多标签')
  const activePreviewTitle = collect(dTree, (n) => n.props?.className === 'dsh-persona-preview-title')[0]
  assert.equal(textOf(activePreviewTitle), 'file-b.ts')

  void fakeFrameWin
  void proxyMessageHandler
  harness.unmountAll()
  harnessDocs.unmountAll()
})

test('Hotfix-1: Antigravity 额度 15s 超时、Persona Hub 真实 /launchers/{name}/quota 直查解析与前后端缓存超时优雅回退', async () => {
  // 1. Default AGY_CLI_TIMEOUT_MS is 15_000ms (accommodating ~9.8s real CLI latency)
  assert.equal(AGY_CLI_TIMEOUT_MS, 15_000)

  // 2. Direct Hub lookup hits /machines -> /launchers/agy/quota?machine=... and falls back to machine launchers when agy is unsupported, with ZERO /usage calls
  const hitPaths = []
  const hubQuota = await readAntigravityQuota({
    config: { baseUrl: 'http://127.0.0.1:18660', token: 'hub-tok', remoteBlocked: false },
    fetchImpl: async (url) => {
      const u = new URL(String(url))
      hitPaths.push(`${u.pathname}${u.search}`)
      assert.ok(!u.pathname.endsWith('/usage'), '禁止串行请求不存在的 /usage 路径')
      if (u.pathname === '/api/v1/machines') {
        return new Response(JSON.stringify({ machines: [{ id: 'mac-pro', online: true }] }), { status: 200 })
      }
      if (u.pathname === '/api/v1/launchers/agy/quota') {
        return new Response(
          JSON.stringify({ machine: 'mac-pro', checked_at: '2026-12-29T09:00:00Z', error: 'no gateway', unsupported: true }),
          { status: 200 },
        )
      }
      if (u.pathname === '/api/v1/machines/mac-pro/launchers') {
        return new Response(
          JSON.stringify({ launchers: [{ name: 'agy-studio', agent: 'agy' }, { name: 'codex', agent: 'codex' }] }),
          { status: 200 },
        )
      }
      if (u.pathname === '/api/v1/machines/mac-pro/agy-profiles') {
        return new Response(JSON.stringify({ profiles: [] }), { status: 200 })
      }
      if (u.pathname === '/api/v1/launchers/agy-studio/quota') {
        return new Response(
          JSON.stringify({
            machine: 'mac-pro',
            checked_at: '2026-12-29T09:00:00Z',
            quota: {
              gateway: 'antigravity',
              gateway_name: 'Antigravity Studio',
              pools: [
                {
                  name: 'Gemini Team Pool',
                  state: 'available',
                  windows: [
                    { label: '5 小时', used_ratio: 0.22, resets_at: '2026-12-29T14:00:00Z' },
                    { label: '每周', used: 35, limit: 100, unit: 'percent', resets_at: '2027-01-03T00:00:00Z' },
                  ],
                  models: [
                    {
                      model: 'gemini-2.5-pro',
                      windows: [{ label: '5 小时', exhausted: true, resets_at: '2026-12-29T13:00:00Z' }],
                    },
                  ],
                },
              ],
            },
          }),
          { status: 200 },
        )
      }
      return new Response('{}', { status: 404 })
    },
    runCommandImpl: async () => {
      throw new Error('CLI should not run when Hub launcher quota succeeds')
    },
  })

  assert.equal(hubQuota.available, true)
  assert.equal(hubQuota.source, 'HUB')
  assert.ok(!hitPaths.some((p) => p.includes('/usage')))
  assert.equal(
    hubQuota.windows.find((w) => w.group === 'Gemini Team Pool' && w.id === 'five-hour')?.remainingPercent,
    78,
  )
  assert.equal(
    hubQuota.windows.find((w) => w.group === 'Gemini Team Pool' && w.id === 'weekly')?.remainingPercent,
    65,
  )
  assert.equal(
    hubQuota.windows.find((w) => w.group === 'gemini-2.5-pro' && w.id === 'five-hour')?.remainingPercent,
    0,
  )

  // Unsupported response without quota report returns unavailable cleanly
  const unsupportedParsed = parsePersonaAntigravityQuota({
    machine: 'mac-pro',
    checked_at: '2026-12-29T09:00:00Z',
    error: '这个网关没有能查的额度',
    unsupported: true,
  })
  assert.equal(unsupportedParsed.available, false)

  // 3. Frontend & Backend preserve previous valid quota bars during slow refresh and after timeout (never blanked by timeout box!)
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  const refreshDeferred = createDeferred()
  const cachedAgyItem = {
    id: 'antigravity',
    provider: 'antigravity',
    label: 'Google Antigravity',
    builtin: true,
    kind: 'windows',
    available: true,
    source: 'AGY',
    updatedAt: 1_000,
    windows: [{ group: 'Gemini Models', id: 'five-hour', remainingPercent: 84, resetsAt: '2026-12-29T16:00:00Z' }],
  }

  const harness = createStatefulReactHarness(clientSrc, {
    fetchImpl: async (url, init = {}) => {
      const u = String(url)
      const method = String(init.method || 'GET').toUpperCase()
      if (u.startsWith(QUOTAS_PATH) && method === 'GET') {
        return new Response(
          JSON.stringify({
            ok: true,
            generatedAt: 1_000,
            hideUnavailable: false,
            erasedIds: [],
            providers: [cachedAgyItem],
            antigravity: cachedAgyItem,
            anyAvailable: true,
          }),
          { status: 200 },
        )
      }
      if (u === QUOTA_REFRESH_PATH && method === 'POST') {
        const body = JSON.parse(String(init.body || '{}'))
        if (body.provider === 'antigravity') {
          await refreshDeferred.promise
          // Even if backend returns an uncached timeout payload (e.g., after cache wipe), frontend keeps existing valid bars as stale!
          return new Response(
            JSON.stringify({
              ok: true,
              providerId: 'antigravity',
              refreshFailed: true,
              reason: 'timeout',
              quota: {
                id: 'antigravity',
                provider: 'antigravity',
                available: false,
                reason: 'timeout',
                updatedAt: 2_000,
              },
            }),
            { status: 200 },
          )
        }
      }
      if (u.startsWith(TODOS_PATH)) {
        return new Response(
          JSON.stringify(projectTodosPayload({ rawTodos: [], now: Date.now(), timeZone: 'UTC' })),
          { status: 200 },
        )
      }
      return new Response(JSON.stringify({ ok: true, items: [], routes: [], homeSections: [] }), { status: 200 })
    },
  })

  harness.renderPanel('home')
  await new Promise((r) => setImmediate(r))
  let homeTree = harness.renderPanel('home')
  const agyCardWhileRefreshing = collect(homeTree, (n) => n.props?.['data-provider'] === 'antigravity' && n.type === 'article')[0]
  assert.ok(agyCardWhileRefreshing)
  assert.ok(textOf(agyCardWhileRefreshing).includes('84%'), '刷新进行中必须继续展示上次成功的额度进度条')
  assert.equal(collect(agyCardWhileRefreshing, (n) => n.props?.['data-empty-reason'] === 'timeout').length, 0)

  refreshDeferred.resolve()
  await new Promise((r) => setImmediate(r))
  await new Promise((r) => setImmediate(r))
  homeTree = harness.renderPanel('home')
  const agyCardAfterTimeout = collect(homeTree, (n) => n.props?.['data-provider'] === 'antigravity' && n.type === 'article')[0]
  assert.ok(textOf(agyCardAfterTimeout).includes('84%'), '刷新超时后必须优雅回退保留旧额度快照而非覆盖成超时错误框')
  assert.equal(collect(agyCardAfterTimeout, (n) => n.props?.['data-empty-reason'] === 'timeout').length, 0)
  const cardFooter = collect(agyCardAfterTimeout, (n) => n.props?.['data-role'] === 'provider-quota-footer')[0]
  assert.ok(cardFooter, '卡片底部应展示陈旧/超时提示')
  harness.unmountAll()
})

test('Hotfix-2: macOS Electron file:/null origin + dsh.internal 下 MessageChannel 握手导航与 380ms 未确认强制切换 iframe.src 兜底', async () => {
  // Part A: Boot script inside iframe accepts MessageChannel connect from Electron `origin: "null"` via bridgeToken & dsh.internal
  const bridgeToken = 'bt_electron_session_token_123456'
  const bootTag = buildDarkBootScript('http://dsh.internal', {
    glassPreset: 'midnight',
    bridgeToken,
    allowedParentOrigins: ['http://dsh.internal', 'file:'],
  })
  const bootJs = bootTag.replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '')

  const iframeListeners = new Map()
  const parentWinStub = { postMessage() {} }
  const locState = {
    href: 'http://127.0.0.1:18661/a',
    origin: 'http://127.0.0.1:18661',
    pathname: '/a',
    search: '',
    hash: '',
  }
  const iframeVmCtx = {
    URL,
    Promise,
    location: locState,
    localStorage: {
      getItem: () => null,
      setItem() {},
      removeItem() {},
    },
    navigator: {},
    document: {
      documentElement: {
        dataset: {},
        classList: { add() {} },
        style: { setProperty() {} },
      },
      getElementById: () => null,
      addEventListener() {},
    },
    history: {
      state: null,
      pushState(_st, _title, nextUrl) {
        const u = new URL(nextUrl, locState.origin)
        locState.pathname = u.pathname
        locState.search = u.search
        locState.href = u.toString()
      },
      replaceState(_st, _title, nextUrl) {
        const u = new URL(nextUrl, locState.origin)
        locState.pathname = u.pathname
        locState.search = u.search
        locState.href = u.toString()
      },
    },
    PopStateEvent: class PopStateEvent {
      constructor(type, init) {
        this.type = type
        this.state = init?.state ?? null
      }
    },
    addEventListener(type, fn) {
      if (!iframeListeners.has(type)) iframeListeners.set(type, [])
      iframeListeners.get(type).push(fn)
    },
    removeEventListener() {},
    dispatchEvent(ev) {
      for (const fn of iframeListeners.get(ev.type) || []) fn(ev)
    },
  }
  iframeVmCtx.window = { ...iframeVmCtx, parent: parentWinStub }
  vm.runInNewContext(bootJs, iframeVmCtx)

  const receivedFromBridge = []
  const channel = new MessageChannel()
  try {
    channel.port1.onmessage = (ev) => receivedFromBridge.push(ev.data)
    channel.port1.start()

    // Register a mock SPA popstate router inside the iframe so app-level takeover can be verified
    iframeVmCtx.window.addEventListener('popstate', () => {})

    // Simulate Electron renderer (`file://` -> `ev.origin === "null"`) sending dsh-persona-connect
    for (const fn of iframeListeners.get('message') || []) {
      fn({
        source: parentWinStub,
        origin: 'null',
        data: { type: 'dsh-persona-connect', bridgeToken, bridgeGen: 1, glassPreset: 'obsidian' },
        ports: [channel.port2],
      })
    }
    await new Promise((r) => setTimeout(r, 20))
    assert.ok(
      receivedFromBridge.some((m) => m?.type === 'dsh-persona-ready' && m?.bridgeGen === 1),
      'Electron null/file: origin 下应通过 bridgeToken + bridgeGen 建立 MessageChannel 并收到 ready',
    )

    // Navigate via MessageChannel with valid bridgeToken + navSeq -> iframe updates pathname and confirms with navConfirmed: true!
    channel.port1.postMessage({
      type: 'dsh-persona-navigate',
      bridgeToken,
      bridgeGen: 1,
      navSeq: 7,
      path: '/s/mac/sess-electron-1',
    })
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(locState.pathname, '/s/mac/sess-electron-1')
    assert.ok(
      receivedFromBridge.some((m) => m?.type === 'dsh-persona-route' && m.path === '/s/mac/sess-electron-1' && m.navSeq === 7 && m.navConfirmed === true),
      'MessageChannel 导航且应用接管后必须回传匹配路径、navSeq 与 navConfirmed: true 的 dsh-persona-route',
    )
  } finally {
    channel.port1.close()
    channel.port2.close()
  }

  // Part B: Hard fallback in PersonaPage — if iframe never becomes ready OR fails to confirm dsh-persona-route (navConfirmed: true) within 380ms,
  // navigateIframe MUST call triggerFrameRebuild(nextPath), clear old target.url first, wait for new /launch ticket, then mount new iframe!
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  const fakeTimers = createFakeTimers()
  const launchRequests = []
  let holdSecondLaunch = null

  const harness = createStatefulReactHarness(clientSrc, {
    route: '/a',
    fakeTimers,
    fetchImpl: async (url, init = {}) => {
      const u = String(url)
      if (u.startsWith(LAUNCH_PATH)) {
        const body = init.body ? JSON.parse(String(init.body)) : {}
        const reqPath = body.path || '/a'
        launchRequests.push(reqPath)
        const idx = launchRequests.length
        if (idx === 2 && holdSecondLaunch) {
          await holdSecondLaunch.promise
        }
        return new Response(
          JSON.stringify({
            url: `http://127.0.0.1:18661${reqPath}?__dsh_launch=t_${idx}`,
            bridgeToken: `bt_${idx}`,
            externalUrl: `http://127.0.0.1:18660${reqPath}`,
            upstreamBase: 'http://127.0.0.1:18660',
            online: true,
          }),
          { status: 200 },
        )
      }
      if (u.startsWith(ATTENTION_PATH)) {
        return new Response(
          JSON.stringify({
            ok: true,
            items: [
              {
                id: 'todo_jump_1',
                title: 'Click To Switch Task',
                kind: 'decision',
                route: '/tasks/todo_jump_1',
                cwd: '/repo/demo',
              },
            ],
            activeTasks: [],
            recentDeliveries: [],
            health: { online: true, authenticated: true, status: 'online' },
          }),
          { status: 200 },
        )
      }
      return new Response(JSON.stringify({ ok: true, providers: [], routes: [] }), { status: 200 })
    },
  })

  const postedPorts = []
  try {
    harness.renderPanel('persona')
    await new Promise((r) => setImmediate(r))
    let pTree = harness.renderPanel('persona')
    assert.deepEqual(launchRequests, ['/a'])

    let iframeEl = collect(pTree, (n) => n.type === 'iframe')[0]
    assert.ok(iframeEl)
    assert.ok(String(iframeEl.props.src).includes('/a?__dsh_launch=t_1'))

    // Attach a frozen/silent iframe window that NEVER responds to handshake or dsh-persona-navigate
    const silentIframeMessages = []
    iframeEl.props.ref.current = {
      contentWindow: {
        postMessage(msg, _origin, transfer) {
          if (transfer && transfer[0]) postedPorts.push(transfer[0])
          silentIframeMessages.push(msg)
        },
      },
    }
    iframeEl.props.onLoad()

    // Case 1: frameReadyRef is STILL false, user clicks top tab '/inbox'
    holdSecondLaunch = createDeferred()
    const inboxTabBtn = collect(pTree, (n) => n.props?.['data-route-id'] === 'inbox')[0]
    assert.ok(inboxTabBtn)
    inboxTabBtn.props.onClick()
    pTree = harness.renderPanel('persona')

    // Before 380ms timeout, rebuild has not fired yet
    fakeTimers.advance(300)
    assert.equal(launchRequests.length, 1)

    // At 380ms without confirmation, hard fallback triggers triggerFrameRebuild('/inbox')
    // While the new /launch is still in flight, old consumed ticket iframe MUST NOT be mounted!
    fakeTimers.advance(100)
    pTree = harness.renderPanel('persona')
    assert.equal(
      collect(pTree, (n) => n.type === 'iframe').length,
      0,
      '重建等待新 /launch 票据期间不得以旧已消费票据提前挂载新 iframe',
    )
    assert.deepEqual(launchRequests, ['/a', '/inbox'])

    // Once new /launch resolves, fresh iframe mounts with new ticket t_2
    holdSecondLaunch.resolve()
    holdSecondLaunch = null
    await new Promise((r) => setImmediate(r))
    pTree = harness.renderPanel('persona')
    iframeEl = collect(pTree, (n) => n.type === 'iframe')[0]
    assert.ok(iframeEl && String(iframeEl.props.src).includes('/inbox?__dsh_launch=t_2'))

    // Case 2: frameReadyRef === true, then iframe sends UNCONFIRMED (navConfirmed: false) route -> MUST STILL trigger 380ms fallback!
    const preLen = postedPorts.length
    iframeEl.props.ref.current = {
      contentWindow: {
        postMessage(msg, _origin, transfer) {
          if (transfer && transfer[0]) postedPorts.push(transfer[0])
          silentIframeMessages.push(msg)
        },
      },
    }
    iframeEl.props.onLoad()
    const activePort = postedPorts[preLen]
    assert.ok(activePort, 'onLoad 应通过 postMessage 移交 MessagePort')
    const connectMsg = silentIframeMessages.filter((m) => m?.type === 'dsh-persona-connect').pop()
    activePort.postMessage({
      type: 'dsh-persona-ready',
      bridgeToken: 'bt_2',
      bridgeGen: connectMsg.bridgeGen,
      pathname: '/inbox',
      path: '/inbox',
    })
    await new Promise((r) => setTimeout(r, 20))

    // Click Main ('/') tab -> iframe sends navConfirmed: false (no app takeover!) -> must NOT cancel 380ms fallback
    const homeTabBtn = collect(pTree, (n) => n.props?.['data-route-id'] === 'home')[0]
    homeTabBtn.props.onClick()
    pTree = harness.renderPanel('persona')
    activePort.postMessage({
      type: 'dsh-persona-route',
      bridgeToken: 'bt_2',
      bridgeGen: connectMsg.bridgeGen,
      pathname: '/',
      path: '/',
      navConfirmed: false,
    })
    await new Promise((r) => setTimeout(r, 20))

    fakeTimers.advance(400)
    pTree = harness.renderPanel('persona')
    await new Promise((r) => setImmediate(r))
    pTree = harness.renderPanel('persona')
    assert.deepEqual(
      launchRequests,
      ['/a', '/inbox', '/'],
      '仅由桥接层回传 navConfirmed: false 时不得取消 380ms 兜底，必须降级重建 iframe.src',
    )
    iframeEl = collect(pTree, (n) => n.type === 'iframe')[0]
    assert.ok(iframeEl && String(iframeEl.props.src).includes('/?__dsh_launch=t_3'))

    // Case 3: App confirms with matching navSeq + navConfirmed: true -> cancels 380ms fallback with zero extra /launch
    const preLen3 = postedPorts.length
    iframeEl.props.ref.current = {
      contentWindow: {
        postMessage(msg, _origin, transfer) {
          if (transfer && transfer[0]) postedPorts.push(transfer[0])
          silentIframeMessages.push(msg)
        },
      },
    }
    iframeEl.props.onLoad()
    const port3 = postedPorts[preLen3]
    const navSeenOnPort3 = []
    port3.onmessage = (ev) => navSeenOnPort3.push(ev.data)
    port3.start()
    const connectMsg3 = silentIframeMessages.filter((m) => m?.type === 'dsh-persona-connect').pop()
    port3.postMessage({
      type: 'dsh-persona-ready',
      bridgeToken: 'bt_3',
      bridgeGen: connectMsg3.bridgeGen,
      pathname: '/',
      path: '/',
    })
    await new Promise((r) => setTimeout(r, 20))

    const inboxAgain = collect(pTree, (n) => n.props?.['data-route-id'] === 'inbox')[0]
    inboxAgain.props.onClick()
    pTree = harness.renderPanel('persona')
    await new Promise((r) => setTimeout(r, 20))
    const navCmd = navSeenOnPort3.find((m) => m?.type === 'dsh-persona-navigate' && m.path === '/inbox')
    assert.ok(navCmd && typeof navCmd.navSeq === 'number' && navCmd.navSeq > 0, '应发送带 navSeq 的导航指令')

    // Wrong navSeq confirmation does NOT cancel 380ms timer; exact navSeq + navConfirmed: true DOES cancel it
    port3.postMessage({
      type: 'dsh-persona-route',
      bridgeToken: 'bt_3',
      bridgeGen: connectMsg3.bridgeGen,
      pathname: '/inbox',
      path: '/inbox',
      navSeq: navCmd.navSeq,
      navConfirmed: true,
    })
    await new Promise((r) => setTimeout(r, 20))
    fakeTimers.advance(500)
    assert.deepEqual(
      launchRequests,
      ['/a', '/inbox', '/'],
      '收到匹配 navSeq 且 navConfirmed: true 的路由确认后应取消 380ms 兜底，不触发额外 /launch',
    )
  } finally {
    for (const p of postedPorts) {
      try { p.close() } catch {}
    }
    harness.unmountAll()
  }
})

test('R2-Hardening P0-2/P0-3/P0-4: /launch DSH Desktop 回环放行与跨站来源拒绝、反斜杠路径与客户端出站端点锁定、原子令牌写入与环境变量显式绑定', async () => {
  // 1. Unified strict relative path validator rejects protocol-relative, backslash, control chars & external URLs
  for (const bad of ['//evil.com', '/\\evil.com', '/\\evil.com/a', 'https://evil.com', '/a\nb', '/a\0b', '']) {
    assert.equal(normalizeSafeRelativePath(bad), null, `应拒绝非法启动路径: ${JSON.stringify(bad)}`)
  }
  assert.equal(normalizeSafeRelativePath('/s/mac/sess-1?tab=1'), '/s/mac/sess-1?tab=1')

  // 2. End-to-end LAUNCH_PATH: missing Origin/Referer rejected 403; /\\evil.com rejected 400; GET is read-only & never consumes sessions
  const upstream = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end('{"status":"ok"}')
  })
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve))
  const upstreamPort = upstream.address().port
  const oldEnvUrl = process.env.PERSONA_URL
  process.env.PERSONA_URL = `http://127.0.0.1:${upstreamPort}`
  clearPersonaConfigCache()

  const routes = new Map()
  const cleanups = []
  const regEffect = (fn) => {
    const off = fn()
    if (typeof off === 'function') cleanups.push(off)
  }
  plugin.apply({
    effect: regEffect,
    inject(_deps, cb) {
      cb({
        effect: regEffect,
        get(name) {
          if (name === 'connection') {
            return { fetch: { register(r) { routes.set(r.path, r); return () => {} } } }
          }
          return undefined
        },
      })
    },
    get() { return undefined },
  })

  try {
    const launchRoute = routes.get(LAUNCH_PATH)
    assert.ok(launchRoute.methods.includes('GET') && launchRoute.methods.includes('POST'))

    // DSH Desktop Electron forwardWebRequest strips origin/referer/sec-fetch-site while keeping http://dsh.internal + loopback host + application/json -> 200
    const desktopForwardedRes = await launchRoute.fetch(
      new Request(`http://dsh.internal${LAUNCH_PATH}`, {
        method: 'POST',
        headers: { host: '127.0.0.1:51363', 'content-type': 'application/json' },
        body: JSON.stringify({ path: '/a' }),
      }),
    )
    assert.equal(desktopForwardedRes.status, 200, 'DSH Desktop 剥离来源头后的合法本地转发 POST /launch 必须放行 200')

    // Explicit cross-site Origin -> 403; non-JSON content-type -> 415
    const crossSiteOriginRes = await launchRoute.fetch(
      new Request(`http://127.0.0.1:51363${LAUNCH_PATH}`, {
        method: 'POST',
        headers: {
          host: '127.0.0.1:51363',
          origin: 'https://evil.example',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ path: '/a' }),
      }),
    )
    assert.equal(crossSiteOriginRes.status, 403, '携带跨站 Origin 的 POST /launch 必须返回 403')

    const nonJsonRes = await launchRoute.fetch(
      new Request(`http://dsh.internal${LAUNCH_PATH}`, {
        method: 'POST',
        headers: { host: '127.0.0.1:51363', 'content-type': 'text/plain' },
        body: '{"path":"/a"}',
      }),
    )
    assert.equal(nonJsonRes.status, 415, '非 JSON 的 POST /launch 必须返回 415')

    // Cross-port loopback via dsh.internal with host port -> 403
    const crossPortInternal = await launchRoute.fetch(
      new Request(`http://dsh.internal${LAUNCH_PATH}`, {
        method: 'POST',
        headers: {
          host: '127.0.0.1:51363',
          origin: 'http://127.0.0.1:9999',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ path: '/a' }),
      }),
    )
    assert.equal(crossPortInternal.status, 403, '跨本机端口不得通过 dsh.internal 签发启动票据')

    // Backslash & protocol-relative paths -> 400
    for (const badPath of ['/\\evil.example.com', '//evil.example.com']) {
      const badPathRes = await launchRoute.fetch(
        new Request(`http://127.0.0.1:51363${LAUNCH_PATH}`, {
          method: 'POST',
          headers: {
            host: '127.0.0.1:51363',
            origin: 'http://127.0.0.1:51363',
            'sec-fetch-site': 'same-origin',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ path: badPath }),
        }),
      )
      assert.equal(badPathRes.status, 400, `非法路径 ${badPath} 必须返回 400`)
    }

    // Valid POST /launch returns loopback proxy URL + bridgeToken; GET /launch is read-only & never exhausts session pool
    const okLaunchRes = await launchRoute.fetch(
      new Request(`http://127.0.0.1:51363${LAUNCH_PATH}`, {
        method: 'POST',
        headers: {
          host: '127.0.0.1:51363',
          origin: 'http://127.0.0.1:51363',
          'sec-fetch-site': 'same-origin',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ path: '/a' }),
      }),
    )
    assert.equal(okLaunchRes.status, 200)
    const launchData = await okLaunchRes.json()
    const parsedLaunch = new URL(launchData.url)
    assert.equal(parsedLaunch.hostname, '127.0.0.1')
    assert.ok(launchData.bridgeToken)

    // Redeem ticket to establish active session cookie
    const redeemed = await fetch(launchData.url, { headers: { accept: 'application/json' } })
    assert.equal(redeemed.status, 200)
    const setCookies = redeemed.headers.getSetCookie?.() || [redeemed.headers.get('set-cookie') || '']
    const sidCookie = setCookies.map((c) => c.split(';')[0]).find((c) => c.startsWith('__dsh_proxy_sid='))
    assert.ok(sidCookie)

    // Run 40 read-only GET /launch probes (> 32 session pool cap) -> active session MUST remain valid!
    for (let i = 0; i < 40; i++) {
      const probeRes = await launchRoute.fetch(
        new Request(`http://127.0.0.1:51363${LAUNCH_PATH}`, {
          method: 'GET',
          headers: {
            host: '127.0.0.1:51363',
            origin: 'http://127.0.0.1:51363',
            'sec-fetch-site': 'same-origin',
          },
        }),
      )
      assert.equal(probeRes.status, 200)
      const probeJson = await probeRes.json()
      assert.equal(probeJson.probeOnly, true)
      assert.equal(probeJson.proxyOrigin, parsedLaunch.origin)
    }

    const stillAlive = await fetch(`${parsedLaunch.origin}/api/v1/health`, {
      headers: {
        cookie: sidCookie,
        origin: parsedLaunch.origin,
        'sec-fetch-site': 'same-origin',
      },
    })
    assert.equal(stillAlive.status, 200, '40 次只读探活后原活跃代理会话不得被挤出淘汰')
  } finally {
    if (oldEnvUrl === undefined) delete process.env.PERSONA_URL
    else process.env.PERSONA_URL = oldEnvUrl
    clearPersonaConfigCache()
    for (const off of cleanups.reverse()) {
      try { off() } catch {}
    }
    upstream.closeAllConnections?.()
    await new Promise((resolve) => upstream.close(resolve))
  }

  // 3. Client PersonaPage independently refuses non-loopback launch URL (never mounts iframe or leaks bridgeToken)
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  const untrustedHarness = createStatefulReactHarness(clientSrc, {
    route: '/a',
    fetchImpl: async (url) => {
      if (String(url).startsWith(LAUNCH_PATH)) {
        return new Response(
          JSON.stringify({
            url: 'https://evil.example.com/a?__dsh_launch=leaked',
            bridgeToken: 'bt_must_not_leak',
            online: true,
          }),
          { status: 200 },
        )
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    },
  })
  untrustedHarness.renderPanel('persona')
  await new Promise((r) => setImmediate(r))
  const untrustedTree = untrustedHarness.renderPanel('persona')
  assert.equal(
    collect(untrustedTree, (n) => n.type === 'iframe').length,
    0,
    '父窗口客户端必须独立拦截非 loopback 代理 URL，拒绝挂载 iframe',
  )
  untrustedHarness.unmountAll()

  // 4. Atomic token+origin single-record persistence & explicit env token origin binding
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-atomic-tok-'))
  try {
    const tokenFile = path.join(tmpDir, 'persona-token')
    const staleOriginFile = `${tokenFile}.origin`
    // Plant a stale legacy .origin sidecar for Hub Evil, then atomically write Hub A token
    await writeFile(staleOriginFile, 'https://stale-evil.example.com\n', 'utf8')
    await writePersonaToken('tok-hub-a', { tokenFile, boundOrigin: 'https://hub-a.example.com:8443' })

    const diskRecord = JSON.parse(await readFile(tokenFile, 'utf8'))
    assert.deepEqual(diskRecord, {
      version: 1,
      token: 'tok-hub-a',
      origin: 'https://hub-a.example.com:8443',
    })

    // Re-plant a stale .origin file to prove JSON record completely ignores sidecar files
    await writeFile(staleOriginFile, 'https://stale-evil.example.com\n', 'utf8')
    const cfgStaleEvil = await readLocalPersonaConfig({
      configPath: path.join(tmpDir, 'missing-hub.json'),
      tokenFile,
      env: {},
      settings: { personaUrl: 'https://stale-evil.example.com', allowRemote: true },
      bypassCache: true,
    })
    assert.equal(cfgStaleEvil.token, null, '原子 JSON 令牌记录必须完全忽略残留 sidecar .origin 文件')

    // Env token WITHOUT PERSONA_TOKEN_ORIGIN / PERSONA_URL is bound strictly to loopback
    assert.equal(resolveEnvTokenScope({ PERSONA_TOKEN: 'env-only' }), 'loopback')
    const envUnboundRemote = await readLocalPersonaConfig({
      configPath: path.join(tmpDir, 'missing-hub.json'),
      tokenFile: path.join(tmpDir, 'no-token'),
      env: { PERSONA_TOKEN: 'env-secret-local-only' },
      settings: { personaUrl: 'https://remote-a.example.com', allowRemote: true },
      bypassCache: true,
    })
    assert.equal(envUnboundRemote.token, null, '未显式绑定远端 origin 的环境变量令牌绝不能附加到远程 Hub')

    // Env token WITH explicit PERSONA_TOKEN_ORIGIN matches ONLY that exact HTTPS origin
    const envBoundMatch = await readLocalPersonaConfig({
      configPath: path.join(tmpDir, 'missing-hub.json'),
      tokenFile: path.join(tmpDir, 'no-token'),
      env: {
        PERSONA_TOKEN: 'env-secret-hub-a',
        PERSONA_TOKEN_ORIGIN: 'https://REMOTE-A.example.com:443/',
      },
      settings: { personaUrl: 'https://remote-a.example.com', allowRemote: true },
      bypassCache: true,
    })
    assert.equal(envBoundMatch.token, 'env-secret-hub-a')
    assert.equal(envBoundMatch.tokenSource, 'env')

    const envBoundMismatch = await readLocalPersonaConfig({
      configPath: path.join(tmpDir, 'missing-hub.json'),
      tokenFile: path.join(tmpDir, 'no-token'),
      env: {
        PERSONA_TOKEN: 'env-secret-hub-a',
        PERSONA_TOKEN_ORIGIN: 'https://remote-a.example.com',
      },
      settings: { personaUrl: 'https://remote-b.example.com', allowRemote: true },
      bypassCache: true,
    })
    assert.equal(envBoundMismatch.token, null, '环境变量令牌绑定到 Hub A 时绝不能发往 Hub B')
  } finally {
    clearPersonaConfigCache()
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test('R2-Hardening P1-5/P1-6/P1-8/P1-9/P2-11/P2-12: 同毫秒待办序号、文档强制 revision 与外部修改 409、代理 LRU 与 401/403 感知、AGY 总预算、预览相对路径重开与类型清理', async () => {
  // 1. P1-5: Same-millisecond concurrent Todo GET #1 (slow stale) vs GET #2 (fast fresh) -> monotonic seq prevents overwrite
  clearTodosCache()
  const baseCfg = {
    protocol: 'http:',
    host: '127.0.0.1',
    port: 18660,
    baseUrl: 'http://127.0.0.1:18660',
    token: 'tok',
    tokenSource: 'hub.json',
    remoteBlocked: false,
  }
  const slowGet1 = createDeferred()
  let callNum = 0
  const sameMs = 1_750_000_000_000
  const req1 = getTodoProjectionSnapshot({
    config: baseCfg,
    now: sameMs,
    timeZone: 'UTC',
    bypassCache: true,
    fetchImpl: async (url) => {
      if (String(url).includes('/api/v1/todos')) {
        callNum += 1
        await slowGet1.promise
        return new Response(JSON.stringify({ todos: [{ id: 'old_1', title: 'Stale Old' }] }), { status: 200 })
      }
      return new Response(JSON.stringify({ status: 'ok', features: [], sessions: [] }), { status: 200 })
    },
  })
  const req2 = getTodoProjectionSnapshot({
    config: baseCfg,
    now: sameMs,
    timeZone: 'UTC',
    bypassCache: true,
    fetchImpl: async (url) => {
      if (String(url).includes('/api/v1/todos')) {
        return new Response(JSON.stringify({ todos: [{ id: 'new_2', title: 'Fresh New' }] }), { status: 200 })
      }
      return new Response(JSON.stringify({ status: 'ok', features: [], sessions: [] }), { status: 200 })
    },
  })
  const snap2 = await req2
  assert.equal(snap2.projectGroups[0].items[0].id, 'new_2')
  slowGet1.resolve()
  const snap1After = await req1
  assert.equal(snap1After.projectGroups[0].items[0].id, 'new_2', '同毫秒慢到的旧 GET 不得覆盖新缓存')
  const cachedAfter = await getTodoProjectionSnapshot({
    config: baseCfg,
    now: sameMs + 100,
    timeZone: 'UTC',
    bypassCache: false,
    fetchImpl: async () => { throw new Error('should hit fresh cache') },
  })
  assert.equal(cachedAfter.projectGroups[0].items[0].id, 'new_2')
  void callNum

  // 2. P1-6: Docs HTTP write enforces expectedRevision and detects external editor modification with 409 Conflict
  const tmpDocsDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-docs-rev-'))
  try {
    const wsDir = path.join(tmpDocsDir, 'ws')
    await mkdir(wsDir, { recursive: true })
    const docsFile = path.join(tmpDocsDir, 'doc-favorites.json')
    const mdFile = path.join(wsDir, 'plan.md')
    await writeFile(mdFile, '# Plan\n- [ ] Item A\n', 'utf8')
    const docOpts = { docsFile, homeDir: tmpDocsDir, allowedRoots: [wsDir], defaultFavorites: [] }
    await handleDocsMutation({ action: 'add', path: mdFile }, docOpts)

    // Missing expectedRevision on HTTP handleDocsMutation -> 409 Conflict
    const missingRev = await handleDocsMutation(
      { action: 'toggleCheckbox', path: mdFile, lineIndex: 1, checked: true },
      docOpts,
    )
    assert.equal(missingRev.ok, false)
    assert.equal(missingRev.status, 409, '文档 HTTP 写接口缺少 expectedRevision 必须返回 409 Conflict')
    assert.equal(await readFile(mdFile, 'utf8'), '# Plan\n- [ ] Item A\n')

    // External editor modifies file mid-flight right before atomic write-back -> 409 Conflict, external edit preserved!
    const readRes = await readFavoriteDoc(mdFile, docOpts)
    assert.equal(readRes.ok, true)
    const midFlightConflict = await handleDocsMutation(
      { action: 'toggleCheckbox', path: mdFile, lineIndex: 1, checked: true, expectedRevision: readRes.revision },
      {
        ...docOpts,
        beforeWriteHook: async () => {
          await writeFile(mdFile, '# Plan\n- [ ] Item A (edited externally)\n', 'utf8')
        },
      },
    )
    assert.equal(midFlightConflict.ok, false)
    assert.equal(midFlightConflict.status, 409, '外部编辑器在读取与落盘间修改文件必须返回 409 Conflict')
    assert.equal(await readFile(mdFile, 'utf8'), '# Plan\n- [ ] Item A (edited externally)\n')
  } finally {
    await rm(tmpDocsDir, { recursive: true, force: true })
  }

  // 3. P1-8: Proxy session pool uses true LRU eviction & boot-inject detects 401/403 and triggers parent reconnect
  const upstream = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end('{"ok":true}')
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
      token: 'tok',
      remoteBlocked: false,
    }),
  })
  try {
    const pPort = await proxy.getPort()
    const pOrigin = `http://127.0.0.1:${pPort}`
    const activeGrant = proxy.issueEmbedSession()
    const idleGrant = proxy.issueEmbedSession()
    // Keep activeGrant hot while issuing 40 new unused sessions (> 32 cap)
    for (let i = 0; i < 40; i++) {
      if (i % 10 === 0) {
        const touchRes = await fetch(`${pOrigin}/api/v1/health`, {
          headers: { cookie: activeGrant.cookieHeader, origin: pOrigin, 'sec-fetch-site': 'same-origin' },
        })
        assert.equal(touchRes.status, 200)
      }
      proxy.issueEmbedSession()
    }
    const activeCheck = await fetch(`${pOrigin}/api/v1/health`, {
      headers: { cookie: activeGrant.cookieHeader, origin: pOrigin, 'sec-fetch-site': 'same-origin' },
    })
    const idleCheck = await fetch(`${pOrigin}/api/v1/health`, {
      headers: { cookie: idleGrant.cookieHeader, origin: pOrigin, 'sec-fetch-site': 'same-origin' },
    })
    assert.equal(activeCheck.status, 200, 'LRU 淘汰必须保留持续活跃的会话')
    assert.equal(idleCheck.status, 403, '长期空闲的旧会话应被 LRU 淘汰')
    assert.equal(idleCheck.headers.get('x-dsh-proxy-auth-error'), '1')
  } finally {
    proxy.close()
    upstream.closeAllConnections?.()
    await new Promise((resolve) => upstream.close(resolve))
  }

  // Boot-inject detects same-origin fetch 401/403 and emits dsh-persona-auth-expired
  const authBootJs = buildDarkBootScript('http://127.0.0.1:3000', { bridgeToken: 'bt_auth_detect' })
    .replace(/^<script[^>]*>|<\/script>$/g, '')
  const authPosted = []
  const authParent = { postMessage(m) { authPosted.push(m) } }
  const authSandbox = {
    URL,
    Date,
    Promise,
    localStorage: { getItem: () => '', setItem() {}, removeItem() {} },
    navigator: {},
    location: { origin: 'http://127.0.0.1:18661', host: '127.0.0.1:18661', href: 'http://127.0.0.1:18661/a', pathname: '/a', search: '', hash: '' },
    history: { pushState() {}, replaceState() {} },
    document: { documentElement: { classList: { add() {} }, dataset: {}, style: { setProperty() {} } }, getElementById: () => null, addEventListener() {} },
    addEventListener() {},
    removeEventListener() {},
  }
  authSandbox.window = {
    ...authSandbox,
    parent: authParent,
    fetch: async () => new Response('Forbidden', { status: 403, headers: { 'content-type': 'text/plain', 'x-dsh-proxy-auth-error': '1' } }),
  }
  vm.runInNewContext(authBootJs, authSandbox)
  await authSandbox.window.fetch('/api/v1/sessions')
  assert.ok(
    authPosted.some((m) => m?.type === 'dsh-persona-auth-expired' && m.status === 403 && m.source === 'fetch'),
    'iframe 内遇代理 403 鉴权失败时应主动发送 dsh-persona-auth-expired 通知父窗口重连',
  )

  // 4. P1-9: Antigravity total deadline budget bounds multi-machine slow Hub + near-deadline CLI fallback & preserves stale cache
  assert.equal(AGY_TOTAL_BUDGET_MS, 18_000)
  let fakeClock = 10_000
  let hubCallCount = 0
  let cliCalled = false
  const boundedRes = await readAntigravityQuota({
    config: { baseUrl: 'http://127.0.0.1:18660', token: 'hub-tok', remoteBlocked: false },
    totalBudgetMs: 1_000,
    hubBudgetMs: 400,
    hubTimeoutMs: 4_000,
    cliTimeoutMs: 15_000,
    nowFn: () => fakeClock,
    fetchImpl: async (url) => {
      hubCallCount += 1
      const u = new URL(String(url))
      if (u.pathname === '/api/v1/machines') {
        fakeClock += 150
        return new Response(
          JSON.stringify({
            machines: [
              { id: 'm1', online: true },
              { id: 'm2', online: true },
              { id: 'm3', online: true },
              { id: 'm4', online: true },
            ],
          }),
          { status: 200 },
        )
      }
      // Simulate slow first machine consuming the remaining hub phase budget
      fakeClock += 300
      return new Response('{}', { status: 504 })
    },
    runCommandImpl: async (_cmd, args, timeoutMs) => {
      cliCalled = true
      assert.deepEqual(args, ['usage', '--json'])
      assert.ok(timeoutMs <= 550, `CLI 超时必须受剩余总预算约束，实际 ${timeoutMs}ms`)
      fakeClock += 600
      return { ok: false, reason: 'timeout', stdout: '', stderr: '' }
    },
  })
  assert.equal(boundedRes.available, false)
  assert.equal(boundedRes.reason, 'timeout')
  assert.equal(cliCalled, true)
  assert.ok(hubCallCount <= 3, `多机慢响应应在 Hub 预算耗尽后立即止损，实际请求数 ${hubCallCount}`)

  // Near-deadline exhaustion during Hub skips CLI completely and preserves prior cached snapshot as stale
  const tmpQuotaDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-agy-budget-'))
  try {
    const cachePath = path.join(tmpQuotaDir, 'quotas-cache.json')
    const configPath = path.join(tmpQuotaDir, 'quota-providers.json')
    clearQuotasCache({ cachePath })
    const reg = createQuotaRegistry()
    await refreshProviderQuota('antigravity', {
      registry: reg,
      cachePath,
      configPath,
      now: 1000,
      readAntigravity: async () => ({
        available: true,
        provider: 'antigravity',
        kind: 'windows',
        source: 'HUB',
        updatedAt: 1000,
        windows: [{ group: 'Gemini', id: 'five-hour', remainingPercent: 72 }],
      }),
    })
    let clk2 = 50_000
    let cliShouldNotRun = false
    const exhaustedRefresh = await refreshProviderQuota('antigravity', {
      registry: reg,
      cachePath,
      configPath,
      now: 2000,
      readAntigravity: () =>
        readAntigravityQuota({
          config: { baseUrl: 'http://127.0.0.1:18660', token: 'hub-tok', remoteBlocked: false },
          totalBudgetMs: 200,
          hubBudgetMs: 200,
          nowFn: () => clk2,
          fetchImpl: async () => {
            clk2 += 250
            return new Response('{}', { status: 504 })
          },
          runCommandImpl: async () => {
            cliShouldNotRun = true
            return { ok: false, reason: 'timeout', stdout: '', stderr: '' }
          },
        }),
    })
    assert.equal(cliShouldNotRun, false, '整轮预算已耗尽时不得再启动 CLI 回退')
    assert.equal(exhaustedRefresh.ok, true)
    assert.equal(exhaustedRefresh.refreshFailed, true)
    assert.equal(exhaustedRefresh.reason, 'timeout')
    assert.equal(exhaustedRefresh.quota.available, true)
    assert.equal(exhaustedRefresh.quota.stale, true)
    assert.equal(exhaustedRefresh.quota.windows[0].remainingPercent, 72)
  } finally {
    await rm(tmpQuotaDir, { recursive: true, force: true })
  }

  // 5. P2-11: Closing a preview tab opened via relative link and reopening it MUST NOT drop the response or hang on loading
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  let fileFetchCount = 0
  const relHarness = createStatefulReactHarness(clientSrc, {
    route: '/__docs__',
    fetchImpl: async (url) => {
      const u = String(url)
      if (u === '/api/dsh-persona-panel/docs') {
        return new Response(
          JSON.stringify({
            ok: true,
            isDefault: false,
            items: [{ path: '/repo/a/index.md', name: 'index.md', title: 'Index', exists: true }],
          }),
          { status: 200 },
        )
      }
      if (u.startsWith('/api/dsh-persona-panel/docs?')) {
        return new Response(
          JSON.stringify({ ok: true, content: '[Notes](./notes.md)', revision: 'r1' }),
          { status: 200 },
        )
      }
      if (u.startsWith(FILE_PATH)) {
        fileFetchCount += 1
        return new Response(
          JSON.stringify({
            ok: true,
            kind: 'code',
            path: '/repo/a/notes.md',
            name: 'notes.md',
            content: `open #${fileFetchCount}`,
          }),
          { status: 200 },
        )
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    },
  })
  try {
    relHarness.renderPanel('persona')
    await new Promise((r) => setImmediate(r))
    let tree = relHarness.renderPanel('persona')
    await new Promise((r) => setImmediate(r))
    tree = relHarness.renderPanel('persona')

    const notesLink = collect(tree, (n) => n.type === 'a' && n.props?.href === '#')[0]
    assert.ok(notesLink)

    // First open via relative ./notes.md -> resolves to /repo/a/notes.md
    notesLink.props.onClick({ preventDefault() {} })
    await new Promise((r) => setImmediate(r))
    tree = relHarness.renderPanel('persona')
    assert.ok(textOf(tree).includes('open #1'))

    // Close preview tab
    const closeBtn = collect(tree, (n) => n.props?.className === 'dsh-persona-preview-btn' && n.children?.includes('×'))[0]
    assert.ok(closeBtn)
    closeBtn.props.onClick()
    tree = relHarness.renderPanel('persona')
    assert.equal(collect(tree, (n) => n.props?.className === 'dsh-persona-preview').length, 0)

    // Reopen via relative ./notes.md -> MUST resolve to open #2 and NEVER get stuck loading!
    const notesLinkAgain = collect(tree, (n) => n.type === 'a' && n.props?.href === '#')[0]
    notesLinkAgain.props.onClick({ preventDefault() {} })
    await new Promise((r) => setImmediate(r))
    tree = relHarness.renderPanel('persona')
    assert.ok(textOf(tree).includes('open #2'), '关闭相对路径预览后重新打开不得丢弃回包卡加载')
    assert.equal(collect(tree, (n) => n.props?.className === 'dsh-persona-preview-state').length, 0)
  } finally {
    relHarness.unmountAll()
  }

  // 6. P2-12: TodoProjectionView has no `QuotaRefreshIcon as any` cast
  const todoViewSrc = await readFile(path.join(ROOT_DIR, 'src/client/components/TodoProjectionView.tsx'), 'utf8')
  assert.ok(!todoViewSrc.includes('QuotaRefreshIcon as any'), '应清理 QuotaRefreshIcon as any 强转')
})
