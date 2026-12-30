import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import vm from 'node:vm'
import { readFile } from 'node:fs/promises'

import {
  ATTENTION_PATH,
  FILE_PATH,
  LAUNCH_PATH,
  QUOTA_REFRESH_PATH,
  QUOTAS_PATH,
  SESSIONS_PATH,
  SETTINGS_PATH,
  TODOS_PATH,
  projectTodosPayload,
} from '../index.mjs'

const ROOT_DIR = path.resolve(process.cwd())

function createFakeTimers(startNow = 1_000_000) {
  let now = startNow
  let nextId = 1
  const timers = new Map()
  return {
    now: () => now,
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
    intervalCount() {
      let n = 0
      for (const item of timers.values()) {
        if (item.interval !== null) n += 1
      }
      return n
    },
    intervals() {
      return [...timers.values()].filter((x) => x.interval !== null).map((x) => x.interval)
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

function collect(node, pred, acc = []) {
  if (!node || typeof node !== 'object') return acc
  if (pred(node)) acc.push(node)
  for (const ch of node.children || []) collect(ch, pred, acc)
  return acc
}

function textOf(node) {
  const walk = (n) => {
    if (typeof n === 'string' || typeof n === 'number') return String(n)
    if (!n || typeof n !== 'object') return ''
    return (n.children || []).map(walk).join(' ')
  }
  return walk(node).replace(/\s+/g, ' ').trim()
}

function createClientHarness(clientSrc, { fetchImpl, fakeTimers, route = '/a', sessionsStore = null } = {}) {
  const stageRect = { left: 240, top: 80, width: 920, height: 640, right: 1160, bottom: 720 }
  const resizeObservers = new Set()
  const mutationObservers = new Set()
  const observedMutationConfigs = []

  class FakeElement {
    constructor(tagName) {
      this.tagName = String(tagName || 'div').toUpperCase()
      this.nodeType = 1
      this.className = ''
      this.id = ''
      this.title = ''
      this.referrerPolicy = ''
      this.allow = ''
      this.inert = false
      this.style = {}
      this.dataset = {}
      this.attributes = new Map()
      this.children = []
      this.parentElement = null
      this.onload = null
      this._src = ''
      this.srcHistory = []
      if (this.tagName === 'IFRAME') {
        this.transferredPorts = []
        this.postedMessages = []
        this.contentWindow = {
          postMessage: (msg, targetOrigin, transfer) => {
            const port = Array.isArray(transfer) && transfer[0] ? transfer[0] : null
            if (port) this.transferredPorts.push(port)
            this.postedMessages.push({ msg, targetOrigin, port })
          },
        }
      }
    }
    get isConnected() {
      let cur = this
      while (cur) {
        if (cur === doc.body || cur === doc.documentElement) return true
        cur = cur.parentElement
      }
      return false
    }
    get src() { return this._src }
    set src(val) {
      this._src = String(val || '')
      this.srcHistory.push(this._src)
      this.attributes.set('src', this._src)
    }
    triggerLoad() {
      if (typeof this.onload === 'function') this.onload(new Event('load'))
    }
    setAttribute(name, value) {
      const str = String(value)
      this.attributes.set(name, str)
      if (name === 'class') this.className = str
      if (name === 'id') this.id = str
      if (name === 'src') this.src = str
    }
    getAttribute(name) {
      if (name === 'class') return this.className || null
      if (name === 'src') return this._src || null
      return this.attributes.has(name) ? this.attributes.get(name) : null
    }
    removeAttribute(name) { this.attributes.delete(name) }
    hasAttribute(name) { return this.attributes.has(name) }
    appendChild(child) {
      if (child.parentElement) child.parentElement.removeChild(child)
      child.parentElement = this
      this.children.push(child)
      return child
    }
    removeChild(child) {
      const idx = this.children.indexOf(child)
      if (idx >= 0) {
        this.children.splice(idx, 1)
        child.parentElement = null
      }
      return child
    }
    remove() {
      if (this.parentElement) this.parentElement.removeChild(this)
    }
    contains(other) {
      let cur = other
      while (cur) {
        if (cur === this) return true
        cur = cur.parentElement
      }
      return false
    }
    blur() {}
    getBoundingClientRect() { return { ...stageRect } }
    querySelectorAll() { return [] }
  }

  class FakeMutationObserver {
    constructor(cb) {
      this.cb = cb
      this.target = null
      this.options = null
      this.disconnected = false
      mutationObservers.add(this)
    }
    observe(target, options) {
      this.target = target
      this.options = options
      this.disconnected = false
      observedMutationConfigs.push({ target, options })
    }
    disconnect() {
      this.disconnected = true
      this.target = null
    }
  }

  class FakeResizeObserver {
    constructor(cb) {
      this.cb = cb
      this.disconnected = false
      resizeObservers.add(this)
    }
    observe() { this.disconnected = false }
    disconnect() { this.disconnected = true }
  }

  const docListeners = new Map()
  const windowListeners = new Map()
  const docElement = new FakeElement('html')
  const headEl = new FakeElement('head')
  const bodyEl = new FakeElement('body')
  const appRootEl = new FakeElement('div')
  appRootEl.id = 'root'
  docElement.appendChild(headEl)
  docElement.appendChild(bodyEl)
  bodyEl.appendChild(appRootEl)

  const doc = {
    hidden: false,
    visibilityState: 'visible',
    documentElement: docElement,
    head: headEl,
    body: bodyEl,
    activeElement: bodyEl,
    createElement: (tag) => new FakeElement(tag),
    getElementById: (id) => {
      const search = (el) => {
        if (el.id === id) return el
        for (const ch of el.children) {
          const found = search(ch)
          if (found) return found
        }
        return null
      }
      return search(docElement)
    },
    querySelectorAll: () => [],
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set())
      docListeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn)
    },
  }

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
  const depsChanged = (a, b) => {
    if (!a || !b || a.length !== b.length) return true
    for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return true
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
      if (!(idx in slot.states)) slot.states[idx] = typeof init === 'function' ? init() : init
      const setter = (next) => {
        slot.states[idx] = typeof next === 'function' ? next(slot.states[idx]) : next
      }
      return [slot.states[idx], setter]
    },
    useRef(init) {
      const slot = getSlot(activeInstanceKey)
      const idx = hookCursor++
      if (!(idx in slot.refs)) slot.refs[idx] = { current: init }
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

  const storage = new Map([
    ['dsh-persona-panel:route', route],
    ['dsh-persona-panel:auto-landing', '0'],
  ])

  const FakeDate = function (...args) {
    if (new.target) return args.length === 0 ? new Date(fakeTimers.now()) : new Date(...args)
    return new Date(fakeTimers.now()).toString()
  }
  FakeDate.now = () => fakeTimers.now()
  FakeDate.parse = Date.parse
  FakeDate.UTC = Date.UTC

  const win = {
    __ModuleLoader__: { load(def) { loadedModule = def } },
    document: doc,
    location: { origin: 'http://127.0.0.1:3000', protocol: 'http:' },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    ResizeObserver: FakeResizeObserver,
    MutationObserver: FakeMutationObserver,
    getComputedStyle: () => ({
      display: 'block',
      visibility: 'visible',
      position: 'static',
      zIndex: 'auto',
      isolation: 'auto',
      opacity: '1',
      transform: 'none',
      filter: 'none',
      backdropFilter: 'none',
      contain: 'none',
      willChange: 'auto',
    }),
    requestAnimationFrame: (cb) => fakeTimers.setTimeout(cb, 16),
    cancelAnimationFrame: (id) => fakeTimers.clearTimeout(id),
    setTimeout: fakeTimers.setTimeout,
    clearTimeout: fakeTimers.clearTimeout,
    setInterval: fakeTimers.setInterval,
    clearInterval: fakeTimers.clearInterval,
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set())
      windowListeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      windowListeners.get(type)?.delete(fn)
    },
  }

  vm.runInNewContext(clientSrc, {
    window: win,
    document: doc,
    ResizeObserver: FakeResizeObserver,
    MutationObserver: FakeMutationObserver,
    Element: FakeElement,
    Event,
    navigator: { clipboard: { writeText: async () => {} } },
    fetch: fetchImpl,
    AbortController,
    MessageChannel,
    URLSearchParams,
    Intl,
    URL,
    Date: FakeDate,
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
  })

  const dictMatch = clientSrc.match(/(?:const|var) dictionaries = (\{[\s\S]*?\n    \});?\s*\n\s*\/\/ === 3\. Styles ===/)
  const dictionaries = vm.runInNewContext(`(${dictMatch[1]})`)
  const t = (k) => dictionaries.zh[k] ?? k
  const loadedPlugin = loadedModule.factory((id) => {
    if (id === 'react') return mockReact
    throw new Error(`Unexpected module: ${id}`)
  })

  const pluginDisposers = []
  const mainSlots = new Map()
  let sidebarWorkspacesComp = null
  let activeMainPanel = 'persona'

  loadedPlugin.apply({
    effect(fn) {
      const off = fn()
      if (typeof off === 'function') pluginDisposers.push(off)
    },
    locale: { register() { return () => {} }, bind: () => t },
    layout: { selectPanel(id) { activeMainPanel = id } },
    slots: {
      entries: () => [],
      inject(_name, cb) {
        const off = cb()
        if (typeof off === 'function') pluginDisposers.push(off)
      },
      register(opts, comp) {
        if (opts?.name === 'main') mainSlots.set(opts.key, comp)
        if (opts?.name === 'sidebar.workspaces') sidebarWorkspacesComp = comp
        return () => {}
      },
    },
    inject(deps, cb) {
      if (sessionsStore && Array.isArray(deps) && deps.includes('sessions')) {
        cb({
          get: (name) => (name === 'sessions' ? { list: sessionsStore } : undefined),
          effect(fn) {
            const off = fn()
            if (typeof off === 'function') pluginDisposers.push(off)
          },
        })
      }
    },
  })

  const seenDuringRender = new Set()
  let mountedStageDom = null
  let mountedSplitDom = null

  function bindStageRefs(node) {
    if (!node || typeof node !== 'object') return
    if (node.props?.className === 'dsh-persona-panel-split' && node.props.ref) {
      if (!mountedSplitDom) {
        mountedSplitDom = new FakeElement('div')
        mountedSplitDom.className = 'dsh-persona-panel-split'
        appRootEl.appendChild(mountedSplitDom)
      }
      node.props.ref.current = mountedSplitDom
    }
    if (node.props?.className === 'dsh-persona-panel-stage' && node.props.ref) {
      if (!mountedStageDom) {
        mountedStageDom = new FakeElement('div')
        mountedStageDom.className = 'dsh-persona-panel-stage'
        ;(mountedSplitDom || appRootEl).appendChild(mountedStageDom)
      }
      node.props.ref.current = mountedStageDom
    }
    for (const ch of node.children || []) bindStageRefs(ch)
  }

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

  function flushEffects() {
    for (const [key, slot] of [...instances.entries()]) {
      if (!seenDuringRender.has(key)) {
        for (const c of slot.cleanups) if (typeof c === 'function') c()
        instances.delete(key)
      }
    }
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

  function renderShell({ main = activeMainPanel, includeSidebar = false } = {}) {
    activeMainPanel = main
    seenDuringRender.clear()
    if (main !== 'persona') {
      if (mountedStageDom) { mountedStageDom.remove(); mountedStageDom = null }
      if (mountedSplitDom) { mountedSplitDom.remove(); mountedSplitDom = null }
    }
    let mainTree = null
    if (main && mainSlots.has(main)) {
      mainTree = expand(mainSlots.get(main)({ t }), `main:${main}`)
      if (main === 'persona') bindStageRefs(mainTree)
    }
    let sidebarTree = null
    if (includeSidebar && sidebarWorkspacesComp) {
      sidebarTree = expand(sidebarWorkspacesComp({}), 'sidebar:workspaces')
    }
    flushEffects()
    return { mainTree, sidebarTree }
  }

  function setVisibility(state) {
    doc.visibilityState = state
    doc.hidden = state === 'hidden'
    for (const fn of [...(docListeners.get('visibilitychange') || [])]) fn(new Event('visibilitychange'))
  }

  function findPersistentHost() {
    return bodyEl.children.find((el) => el.getAttribute('data-dsh-persona-host') === '1') || null
  }
  function findPersistentIframe() {
    const host = findPersistentHost()
    return host ? host.children.find((el) => el.tagName === 'IFRAME') || null : null
  }
  function disposePlugin() {
    seenDuringRender.clear()
    if (mountedStageDom) { mountedStageDom.remove(); mountedStageDom = null }
    if (mountedSplitDom) { mountedSplitDom.remove(); mountedSplitDom = null }
    flushEffects()
    for (const off of [...pluginDisposers].reverse()) {
      try { off() } catch {}
    }
  }

  return {
    t,
    doc,
    windowListeners,
    docListeners,
    observedMutationConfigs,
    mutationObservers,
    resizeObservers,
    renderShell,
    setVisibility,
    findPersistentHost,
    findPersistentIframe,
    disposePlugin,
  }
}

test('useAttention shares a single 10s interval across Home and Sidebar, pauses when hidden, and sessions.list updates debounce and defer while hidden', async () => {
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  const fakeTimers = createFakeTimers()
  let attentionFetches = 0
  let quotaRefreshHits = 0
  let todosLiteRequests = 0

  const sessionSubListeners = new Set()
  let sessionSnapshot = { byId: { s0: { title: 'Init Chat', updatedAt: fakeTimers.now(), cwd: '/work/demo' } } }
  const sessionsStore = {
    getSnapshot: () => sessionSnapshot,
    subscribe: (fn) => {
      sessionSubListeners.add(fn)
      return () => sessionSubListeners.delete(fn)
    },
  }

  const harness = createClientHarness(clientSrc, {
    fakeTimers,
    sessionsStore,
    fetchImpl: async (url) => {
      const u = String(url)
      if (u.startsWith(ATTENTION_PATH)) {
        attentionFetches += 1
        return new Response(JSON.stringify({ ok: true, needsYou: [], activeTasks: [], recentDeliveries: [], health: { online: true } }), { status: 200 })
      }
      if (u.startsWith(QUOTA_REFRESH_PATH)) {
        quotaRefreshHits += 1
        return new Response(JSON.stringify({ ok: true, quota: { id: 'codex', available: true, updatedAt: fakeTimers.now() } }), { status: 200 })
      }
      if (u.startsWith(QUOTAS_PATH)) {
        return new Response(JSON.stringify({ ok: true, generatedAt: fakeTimers.now(), providers: [{ id: 'codex', available: true, windows: [] }] }), { status: 200 })
      }
      if (u.startsWith(TODOS_PATH)) {
        if (u.includes('lite=1')) todosLiteRequests += 1
        return new Response(JSON.stringify(projectTodosPayload({ rawTodos: [], now: fakeTimers.now(), timeZone: 'UTC', includeMarkdown: false })), { status: 200 })
      }
      if (u.startsWith(SESSIONS_PATH)) {
        return new Response(JSON.stringify({ sessions: [], archivedSessions: [], online: true }), { status: 200 })
      }
      return new Response(JSON.stringify({ ok: true, settings: { routes: [], homeSections: [] }, items: [] }), { status: 200 })
    },
  })

  try {
    // Mount BOTH HomeCommandCenter and UnifiedWorkspaces simultaneously
    harness.renderShell({ main: 'home', includeSidebar: true })
    await new Promise((r) => setImmediate(r))

    // Singleton attention: only ONE 10s interval and ONE initial fetch despite two consumers
    assert.equal(attentionFetches, 1)
    assert.equal(fakeTimers.intervals().filter((ms) => ms === 10_000).length, 1)
    assert.equal(todosLiteRequests, 1, 'HomeTodosCard must request lightweight ?lite=1 todos snapshot')

    // After 10s, only one single polling fetch runs
    fakeTimers.advance(10_000)
    await new Promise((r) => setImmediate(r))
    assert.equal(attentionFetches, 2)

    // Visibility hidden pauses attention polling; returning visible within 5 min does NOT trigger quota refresh cooldown
    const refreshesBeforeHide = quotaRefreshHits
    harness.setVisibility('hidden')
    fakeTimers.advance(60_000)
    await new Promise((r) => setImmediate(r))
    assert.equal(attentionFetches, 2, 'hidden document must pause attention polling')

    harness.setVisibility('visible')
    await new Promise((r) => setImmediate(r))
    assert.equal(attentionFetches, 3)
    assert.equal(quotaRefreshHits, refreshesBeforeHide, 'returning visible within 5 min cooldown must skip quota refresh')

    // After 5+ minutes hidden, returning visible DOES refresh quotas
    harness.setVisibility('hidden')
    fakeTimers.advance(5 * 60_000 + 1_000)
    harness.setVisibility('visible')
    await new Promise((r) => setImmediate(r))
    await new Promise((r) => setImmediate(r))
    assert.ok(quotaRefreshHits > refreshesBeforeHide, 'returning visible after 5 min cooldown refreshes quotas')

    // sessions.list burst of 15 rapid updates coalesces into one rebuild after 250ms
    for (let i = 1; i <= 15; i++) {
      sessionSnapshot = {
        byId: {
          ...sessionSnapshot.byId,
          [`s${i}`]: { title: `Burst Chat ${i}`, updatedAt: fakeTimers.now() + i, cwd: '/work/demo' },
        },
      }
      for (const fn of sessionSubListeners) fn()
    }
    // Before 250ms: still old list (1 item)
    let { sidebarTree } = harness.renderShell({ main: 'home', includeSidebar: true })
    assert.ok(!textOf(sidebarTree).includes('Burst Chat 15'))
    fakeTimers.advance(260)
    ;({ sidebarTree } = harness.renderShell({ main: 'home', includeSidebar: true }))
    assert.ok(textOf(sidebarTree).includes('Burst Chat 15'))

    // While hidden, sessions.list updates defer until visible
    harness.setVisibility('hidden')
    sessionSnapshot = {
      byId: {
        ...sessionSnapshot.byId,
        sHidden: { title: 'Hidden Deferred Chat', updatedAt: fakeTimers.now() + 99, cwd: '/work/demo' },
      },
    }
    for (const fn of sessionSubListeners) fn()
    fakeTimers.advance(1_000)
    ;({ sidebarTree } = harness.renderShell({ main: 'home', includeSidebar: true }))
    assert.ok(!textOf(sidebarTree).includes('Hidden Deferred Chat'))
    harness.setVisibility('visible')
    ;({ sidebarTree } = harness.renderShell({ main: 'home', includeSidebar: true }))
    assert.ok(textOf(sidebarTree).includes('Hidden Deferred Chat'))
  } finally {
    harness.disposePlugin()
  }
})

test('frameHost narrows bodyModalObserver, unbinds scroll/resize on detach, caps preview tabs at 8 LRU with content unload/reload, and hibernates OOPIF after 10m idle or manual click', async () => {
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  const fakeTimers = createFakeTimers()
  const postLaunchPaths = []
  let getLaunchCount = 0
  const fileFetches = []

  const harness = createClientHarness(clientSrc, {
    fakeTimers,
    route: '/s/mac/thread-42',
    fetchImpl: async (url, init = {}) => {
      const u = String(url)
      const method = String(init.method || 'GET').toUpperCase()
      if (u.startsWith(LAUNCH_PATH) && method === 'POST') {
        const body = init.body ? JSON.parse(String(init.body)) : {}
        postLaunchPaths.push(body.path || '/')
        const idx = postLaunchPaths.length
        return new Response(
          JSON.stringify({
            url: `http://127.0.0.1:18661${body.path || '/'}?__dsh_launch=tk_${idx}`,
            bridgeToken: `bt_${idx}`,
            externalUrl: `http://127.0.0.1:18660${body.path || '/'}`,
            upstreamBase: 'http://127.0.0.1:18660',
            online: true,
          }),
          { status: 200 },
        )
      }
      if (u.startsWith(LAUNCH_PATH) && method === 'GET') {
        getLaunchCount += 1
        return new Response(JSON.stringify({ ok: true, probeOnly: true, online: true, proxyOrigin: 'http://127.0.0.1:18661' }), { status: 200 })
      }
      if (u.startsWith(FILE_PATH)) {
        const parsed = new URL(u, 'http://127.0.0.1:3000')
        const p = parsed.searchParams.get('path') || ''
        fileFetches.push(p)
        return new Response(
          JSON.stringify({ ok: true, kind: 'code', path: p, name: p.split('/').pop(), content: `content of ${p}\n` }),
          { status: 200 },
        )
      }
      if (u.startsWith(SETTINGS_PATH)) {
        return new Response(
          JSON.stringify({
            ok: true,
            settings: { glassPreset: 'obsidian', iframeIdleHibernateMinutes: 10, routes: [], homeSections: [] },
            persisted: {},
            sources: {},
            lockedByEnv: [],
          }),
          { status: 200 },
        )
      }
      return new Response(JSON.stringify({ ok: true, hasSession: false, providers: [], sessions: [] }), { status: 200 })
    },
  })

  const openedPorts = []
  try {
    // 1. Mount Persona -> verify narrowed MutationObserver (subtree: false, no attributes) & scroll/resize bound
    harness.renderShell({ main: 'persona' })
    await new Promise((r) => setImmediate(r))
    let { mainTree: pTree } = harness.renderShell({ main: 'persona' })
    assert.deepEqual(postLaunchPaths, ['/s/mac/thread-42'])

    const latestMo = harness.observedMutationConfigs[harness.observedMutationConfigs.length - 1]
    assert.equal(latestMo.target, harness.doc.body)
    assert.deepEqual({ ...latestMo.options }, { childList: true, subtree: false })
    assert.equal(harness.windowListeners.get('scroll')?.size || 0, 1)
    assert.equal(harness.windowListeners.get('resize')?.size || 0, 1)

    const iframe1 = harness.findPersistentIframe()
    assert.ok(iframe1)
    iframe1.triggerLoad()
    const port1 = iframe1.transferredPorts[0]
    openedPorts.push(port1)
    port1.start()
    const connect1 = iframe1.postedMessages.find((m) => m.msg?.type === 'dsh-persona-connect')?.msg
    port1.postMessage({ type: 'dsh-persona-ready', bridgeToken: 'bt_1', bridgeGen: connect1.bridgeGen, pathname: '/s/mac/thread-42', path: '/s/mac/thread-42' })
    await new Promise((r) => setTimeout(r, 20))

    // 2. Open 10 preview files -> capped at 8 LRU tabs; switching back to an earlier kept tab reloads its unloaded content via /file
    for (let i = 1; i <= 10; i++) {
      fakeTimers.advance(50)
      port1.postMessage({
        type: 'dsh-persona-preview',
        bridgeToken: 'bt_1',
        bridgeGen: connect1.bridgeGen,
        path: `/work/file-${i}.ts`,
        cwd: '/work',
      })
      await new Promise((r) => setTimeout(r, 15))
      ;({ mainTree: pTree } = harness.renderShell({ main: 'persona' }))
    }
    const previewTabs = collect(pTree, (n) => n.props?.className === 'dsh-persona-preview-tab')
    assert.equal(previewTabs.length, 8, 'preview tabs must be capped at 8 LRU entries')
    assert.equal(previewTabs[0].props.title, '/work/file-3.ts', 'oldest tabs 1 and 2 must be evicted')

    const fetchesBeforeSwitch = fileFetches.length
    previewTabs[0].props.onClick()
    ;({ mainTree: pTree } = harness.renderShell({ main: 'persona' }))
    await new Promise((r) => setImmediate(r))
    assert.equal(fileFetches.length, fetchesBeforeSwitch + 1, 'switching back to an inactive tab reloads unloaded content from /file')
    assert.equal(fileFetches[fileFetches.length - 1], '/work/file-3.ts')

    // 3. Report unsent draft -> switch away to Home -> scroll/resize unbound, visibility probe skipped, draft defers 10m hibernation
    port1.postMessage({ type: 'dsh-persona-draft-state', bridgeToken: 'bt_1', bridgeGen: connect1.bridgeGen, hasDraft: true })
    await new Promise((r) => setTimeout(r, 15))

    harness.renderShell({ main: 'home' })
    assert.equal(harness.windowListeners.get('scroll')?.size || 0, 0, 'scroll listener must unbind when Persona detaches')
    assert.equal(harness.windowListeners.get('resize')?.size || 0, 0, 'resize listener must unbind when Persona detaches')

    harness.setVisibility('hidden')
    harness.setVisibility('visible')
    await new Promise((r) => setImmediate(r))
    assert.equal(getLaunchCount, 0, 'detached Persona must not trigger probeAndReconnect')

    // Advance 10 minutes while draft exists -> stays alive!
    fakeTimers.advance(10 * 60_000 + 1_000)
    assert.equal(harness.findPersistentIframe(), iframe1, 'unsent draft must protect iframe from auto-hibernation')

    // Clear draft -> next recheck (60s) hibernates iframe cleanly with about:blank + DOM removal
    port1.postMessage({ type: 'dsh-persona-draft-state', bridgeToken: 'bt_1', bridgeGen: connect1.bridgeGen, hasDraft: false })
    await new Promise((r) => setTimeout(r, 15))
    fakeTimers.advance(60_000 + 1_000)
    assert.equal(harness.findPersistentIframe(), null, 'idle hibernation must remove iframe from DOM')
    assert.ok(iframe1.srcHistory.includes('about:blank'), 'hibernation must navigate iframe to about:blank before removal')

    // Return to Persona -> auto-wakes and restores preserved observedRoute /s/mac/thread-42
    harness.renderShell({ main: 'persona' })
    await new Promise((r) => setImmediate(r))
    ;({ mainTree: pTree } = harness.renderShell({ main: 'persona' }))
    assert.deepEqual(postLaunchPaths, ['/s/mac/thread-42', '/s/mac/thread-42'])
    const iframe2 = harness.findPersistentIframe()
    assert.ok(iframe2 && iframe2 !== iframe1)

    // 4. Click topbar manual Hibernate button -> unloads immediately & renders wake card; clicking Wake restores route
    const hibBtn = collect(pTree, (n) => n.props?.['data-action'] === 'hibernate-persona')[0]
    assert.ok(hibBtn)
    hibBtn.props.onClick()
    ;({ mainTree: pTree } = harness.renderShell({ main: 'persona' }))
    assert.equal(harness.findPersistentIframe(), null)
    assert.ok(iframe2.srcHistory.includes('about:blank'))
    const wakeBtn = collect(pTree, (n) => n.props?.['data-action'] === 'wake-persona')[0]
    assert.ok(wakeBtn, 'manual hibernate must render lightweight wake placeholder card')

    wakeBtn.props.onClick()
    await new Promise((r) => setImmediate(r))
    ;({ mainTree: pTree } = harness.renderShell({ main: 'persona' }))
    assert.equal(postLaunchPaths.length, 3)
    assert.ok(harness.findPersistentIframe())
  } finally {
    harness.disposePlugin()
    for (const p of openedPorts) {
      try { p.close() } catch {}
    }
  }
})

test('launch failures surface exact HTTP error without swallowing, skip retry on 403, and auto-retry transient 503 with backoff', async () => {
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  const fakeTimers = createFakeTimers()

  // Case A: HTTP 403 surfaces clear error & does NOT retry
  let calls403 = 0
  const h403 = createClientHarness(clientSrc, {
    fakeTimers,
    fetchImpl: async (url, init = {}) => {
      const u = String(url)
      if (u.startsWith(LAUNCH_PATH) && String(init.method || 'GET').toUpperCase() === 'POST') {
        calls403 += 1
        return new Response(JSON.stringify({ ok: false, error: '拒绝非同源写入请求' }), { status: 403 })
      }
      return new Response(JSON.stringify({ ok: true, settings: { routes: [], homeSections: [] } }), { status: 200 })
    },
  })
  try {
    h403.renderShell({ main: 'persona' })
    await new Promise((r) => setImmediate(r))
    const { mainTree } = h403.renderShell({ main: 'persona' })
    const errNode = collect(mainTree, (n) => n.props?.['data-role'] === 'launch-error')[0]
    assert.ok(errNode && textOf(errNode).includes('HTTP 403') && textOf(errNode).includes('拒绝非同源写入请求'))
    assert.ok(textOf(mainTree).includes('启动受阻'))
    fakeTimers.advance(10_000)
    await new Promise((r) => setImmediate(r))
    assert.equal(calls403, 1, 'HTTP 403 must not loop retries')
  } finally {
    h403.disposePlugin()
  }

  // Case B: Transient HTTP 503 auto-retries at 1s and recovers cleanly
  let calls503 = 0
  const h503 = createClientHarness(clientSrc, {
    fakeTimers,
    fetchImpl: async (url, init = {}) => {
      const u = String(url)
      if (u.startsWith(LAUNCH_PATH) && String(init.method || 'GET').toUpperCase() === 'POST') {
        calls503 += 1
        if (calls503 === 1) {
          return new Response(JSON.stringify({ ok: false, error: 'service warming up' }), { status: 503 })
        }
        return new Response(
          JSON.stringify({
            url: 'http://127.0.0.1:18661/a?__dsh_launch=tk_ok',
            bridgeToken: 'bt_ok',
            externalUrl: 'http://127.0.0.1:18660/a',
            upstreamBase: 'http://127.0.0.1:18660',
            online: true,
          }),
          { status: 200 },
        )
      }
      return new Response(JSON.stringify({ ok: true, settings: { routes: [], homeSections: [] } }), { status: 200 })
    },
  })
  try {
    h503.renderShell({ main: 'persona' })
    await new Promise((r) => setImmediate(r))
    assert.equal(calls503, 1)
    assert.equal(h503.findPersistentIframe(), null)

    fakeTimers.advance(1_100)
    await new Promise((r) => setImmediate(r))
    h503.renderShell({ main: 'persona' })
    assert.equal(calls503, 2, 'transient 503 must auto-retry after 1s backoff')
    assert.ok(h503.findPersistentIframe(), 'recovered launch mounts iframe automatically')
  } finally {
    h503.disposePlugin()
  }

  // Case C: After transient retries exhaust, attention reporting Hub online triggers automatic launch recovery
  let callsRecover = 0
  const hRecover = createClientHarness(clientSrc, {
    fakeTimers,
    fetchImpl: async (url, init = {}) => {
      const u = String(url)
      if (u.startsWith(LAUNCH_PATH) && String(init.method || 'GET').toUpperCase() === 'POST') {
        callsRecover += 1
        if (callsRecover <= 3) {
          return new Response(JSON.stringify({ ok: false, error: 'temporary outage' }), { status: 503 })
        }
        return new Response(
          JSON.stringify({
            url: 'http://127.0.0.1:18661/a?__dsh_launch=tk_rec',
            bridgeToken: 'bt_rec',
            externalUrl: 'http://127.0.0.1:18660/a',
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
            needsYou: [],
            activeTasks: [],
            recentDeliveries: [],
            health: { online: callsRecover >= 3 },
          }),
          { status: 200 },
        )
      }
      return new Response(JSON.stringify({ ok: true, settings: { routes: [], homeSections: [] }, sessions: [] }), { status: 200 })
    },
  })
  try {
    hRecover.renderShell({ main: 'persona', includeSidebar: true })
    await new Promise((r) => setImmediate(r))
    fakeTimers.advance(1_050)
    await new Promise((r) => setImmediate(r))
    fakeTimers.advance(3_050)
    await new Promise((r) => setImmediate(r))
    assert.equal(callsRecover, 3, 'initial + 2 backoff retries (1s, 3s) complete')
    assert.equal(hRecover.findPersistentIframe(), null)

    // Next 10s attention poll reports Hub online -> auto-recovers Persona iframe
    fakeTimers.advance(10_000)
    await new Promise((r) => setImmediate(r))
    await new Promise((r) => setImmediate(r))
    hRecover.renderShell({ main: 'persona', includeSidebar: true })
    assert.equal(callsRecover, 4, 'attention Hub-online signal must trigger automatic launch recovery')
    assert.ok(hRecover.findPersistentIframe())
  } finally {
    hRecover.disposePlugin()
  }
})
