import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { mkdtemp, readFile, rm } from 'node:fs/promises'

import {
  ATTENTION_PATH,
  FILE_PATH,
  LAUNCH_PATH,
  PLUGIN_VERSION,
  SESSIONS_PATH,
  SETTINGS_PATH,
  TODOS_PATH,
  clearSettingsCache,
  getEffectiveSettingsState,
  projectTodosPayload,
} from '../index.mjs'

const ROOT_DIR = path.resolve(process.cwd())

function createFakeTimers() {
  let now = 1_000_000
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
    activeCount() {
      return timers.size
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

function createDomKeepaliveHarness(
  clientSrc,
  {
    fetchImpl,
    fakeTimers,
    route = '/a',
    initialStageRect = { left: 260, top: 88, width: 920, height: 640 },
  } = {},
) {
  let stageRect = {
    ...initialStageRect,
    right: initialStageRect.left + initialStageRect.width,
    bottom: initialStageRect.top + initialStageRect.height,
  }
  const resizeObservers = new Set()
  const mutationObservers = new Set()

  const notifyMutationObservers = (target, type) => {
    for (const mo of mutationObservers) {
      if (mo.disconnected) continue
      const matched = mo.observations.some((obs) => {
        if (!obs.target) return false
        if (obs.options?.subtree === true) {
          return obs.target.contains(target)
        }
        return obs.target === target
      })
      if (matched) {
        mo.cb([{ target, type }])
      }
    }
  }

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
      this.listeners = new Map()
      this.onload = null
      this._src = ''
      this._rect = null
      if (this.tagName === 'IFRAME') {
        this.loadCount = 0
        this.postedMessages = []
        this.transferredPorts = []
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

    get src() {
      return this._src
    }

    set src(val) {
      const next = String(val || '')
      this._src = next
      this.attributes.set('src', next)
    }

    triggerLoad() {
      if (this.tagName === 'IFRAME') this.loadCount += 1
      if (typeof this.onload === 'function') this.onload(new Event('load'))
      const set = this.listeners.get('load')
      if (set) {
        for (const fn of [...set]) fn(new Event('load'))
      }
    }

    setAttribute(name, value) {
      const str = String(value)
      this.attributes.set(name, str)
      if (name === 'class') this.className = str
      if (name === 'id') this.id = str
      if (name === 'src') this._src = str
      if (name.startsWith('data-')) {
        const camel = name
          .slice(5)
          .replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())
        this.dataset[camel] = str
      }
    }

    getAttribute(name) {
      if (name === 'class') return this.className || null
      if (name === 'src') return this._src || null
      return this.attributes.has(name) ? this.attributes.get(name) : null
    }

    removeAttribute(name) {
      this.attributes.delete(name)
      if (name.startsWith('data-')) {
        const camel = name
          .slice(5)
          .replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())
        delete this.dataset[camel]
      }
    }

    hasAttribute(name) {
      if (name === 'class') return Boolean(this.className)
      if (name === 'src') return Boolean(this._src)
      return this.attributes.has(name)
    }

    appendChild(child) {
      if (child.parentElement) child.parentElement.removeChild(child)
      child.parentElement = this
      this.children.push(child)
      notifyMutationObservers(this, 'childList')
      return child
    }

    removeChild(child) {
      const idx = this.children.indexOf(child)
      if (idx >= 0) {
        this.children.splice(idx, 1)
        child.parentElement = null
        notifyMutationObservers(this, 'childList')
      }
      return child
    }

    remove() {
      if (this.parentElement) {
        this.parentElement.removeChild(this)
      }
    }

    contains(other) {
      let cur = other
      while (cur) {
        if (cur === this) return true
        cur = cur.parentElement
      }
      return false
    }

    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set())
      this.listeners.get(type).add(fn)
    }

    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn)
    }

    blur() {
      if (doc.activeElement === this) doc.activeElement = doc.body
    }

    getBoundingClientRect() {
      if (this._rect) return { ...this._rect }
      return { ...stageRect }
    }

    querySelectorAll(selector) {
      const parts = String(selector || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      const matchesOne = (el, sel) => {
        if (sel.startsWith('.')) {
          const cls = sel.slice(1)
          return String(el.className || '').split(/\s+/).includes(cls)
        }
        const attrMatch = sel.match(/^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/)
        if (attrMatch) {
          const [, attrName, attrVal] = attrMatch
          if (attrVal === undefined) return el.hasAttribute(attrName)
          return el.getAttribute(attrName) === attrVal
        }
        return el.tagName.toLowerCase() === sel.toLowerCase()
      }
      const out = []
      const visit = (node) => {
        for (const ch of node.children || []) {
          if (parts.some((sel) => matchesOne(ch, sel))) out.push(ch)
          visit(ch)
        }
      }
      visit(this)
      return out
    }
  }

  class FakeMutationObserver {
    constructor(cb) {
      this.cb = cb
      this.target = null
      this.observations = []
      this.disconnected = false
      mutationObservers.add(this)
    }
    observe(target, options = {}) {
      this.target = target
      this.observations.push({ target, options })
      this.disconnected = false
    }
    disconnect() {
      this.target = null
      this.observations = []
      this.disconnected = true
    }
  }

  class FakeResizeObserver {
    constructor(cb) {
      this.cb = cb
      this.observed = new Set()
      this.disconnected = false
      resizeObservers.add(this)
    }
    observe(el) {
      this.disconnected = false
      this.observed.add(el)
    }
    unobserve(el) {
      this.observed.delete(el)
    }
    disconnect() {
      this.observed.clear()
      this.disconnected = true
    }
    notify() {
      if (!this.disconnected && this.observed.size > 0) {
        this.cb(
          [...this.observed].map((target) => ({
            target,
            contentRect: target.getBoundingClientRect(),
          })),
        )
      }
    }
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
    visibilityState: 'visible',
    documentElement: docElement,
    head: headEl,
    body: bodyEl,
    activeElement: bodyEl,
    createElement(tag) {
      return new FakeElement(tag)
    },
    getElementById(id) {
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
    querySelectorAll() {
      return []
    },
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

  const storage = new Map([
    ['dsh-persona-panel:route', route],
    ['dsh-persona-panel:auto-landing', '0'],
  ])

  const FakeDate = function (...args) {
    if (new.target) {
      return args.length === 0 && fakeTimers ? new Date(fakeTimers.now()) : new Date(...args)
    }
    return new Date(fakeTimers ? fakeTimers.now() : Date.now()).toString()
  }
  FakeDate.now = () => (fakeTimers ? fakeTimers.now() : Date.now())
  FakeDate.parse = Date.parse
  FakeDate.UTC = Date.UTC

  const win = {
    __ModuleLoader__: {
      load(def) {
        loadedModule = def
      },
    },
    document: doc,
    location: { origin: 'http://127.0.0.1:3000', protocol: 'http:' },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    ResizeObserver: FakeResizeObserver,
    MutationObserver: FakeMutationObserver,
    getComputedStyle: (el) => ({
      display: el?.style?.display || 'block',
      visibility: el?.style?.visibility || 'visible',
      position: el?.style?.position || 'static',
      zIndex: el?.style?.zIndex || 'auto',
      isolation: el?.style?.isolation || 'auto',
      opacity: el?.style?.opacity ?? '1',
      transform: el?.style?.transform || 'none',
      filter: el?.style?.filter || 'none',
      backdropFilter: el?.style?.backdropFilter || 'none',
      webkitBackdropFilter: el?.style?.webkitBackdropFilter || 'none',
      contain: el?.style?.contain || 'none',
      willChange: el?.style?.willChange || 'auto',
    }),
    requestAnimationFrame: (cb) => (fakeTimers ? fakeTimers.setTimeout(cb, 16) : setTimeout(cb, 16)),
    cancelAnimationFrame: (id) => (fakeTimers ? fakeTimers.clearTimeout(id) : clearTimeout(id)),
    setTimeout: fakeTimers ? fakeTimers.setTimeout : setTimeout,
    clearTimeout: fakeTimers ? fakeTimers.clearTimeout : clearTimeout,
    setInterval: fakeTimers ? fakeTimers.setInterval : setInterval,
    clearInterval: fakeTimers ? fakeTimers.clearInterval : clearInterval,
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
  }

  vm.runInNewContext(clientSrc, sandbox)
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
    locale: {
      register() {
        return () => {}
      },
      bind: () => t,
    },
    layout: {
      selectPanel(panelId) {
        activeMainPanel = panelId
      },
    },
    slots: {
      entries: () => [],
      inject(name, cb) {
        const off = cb()
        if (typeof off === 'function') pluginDisposers.push(off)
      },
      register(opts, comp) {
        if (opts?.name === 'main') mainSlots.set(opts.key, comp)
        if (opts?.name === 'sidebar.workspaces') sidebarWorkspacesComp = comp
        return () => {}
      },
    },
    inject() {},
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
      mountedSplitDom._rect = {
        left: stageRect.left,
        top: stageRect.top,
        width: 1200,
        height: stageRect.height,
        right: stageRect.left + 1200,
        bottom: stageRect.top + stageRect.height,
      }
      if (typeof node.props.ref === 'function') node.props.ref(mountedSplitDom)
      else node.props.ref.current = mountedSplitDom
    }
    if (node.props?.className === 'dsh-persona-panel-stage' && node.props.ref) {
      if (!mountedStageDom) {
        mountedStageDom = new FakeElement('div')
        mountedStageDom.className = 'dsh-persona-panel-stage'
        ;(mountedSplitDom || appRootEl).appendChild(mountedStageDom)
      }
      if (typeof node.props.ref === 'function') node.props.ref(mountedStageDom)
      else node.props.ref.current = mountedStageDom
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

  function flushEffectsForMounted() {
    for (const [key, slot] of [...instances.entries()]) {
      if (!seenDuringRender.has(key)) {
        for (const cleanup of slot.cleanups) {
          if (typeof cleanup === 'function') cleanup()
        }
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

  function renderActiveShell({ includeSidebar = false } = {}) {
    seenDuringRender.clear()
    if (activeMainPanel !== 'persona') {
      if (mountedStageDom) {
        mountedStageDom.remove()
        mountedStageDom = null
      }
      if (mountedSplitDom) {
        mountedSplitDom.remove()
        mountedSplitDom = null
      }
    }
    let mainTree = null
    if (mainSlots.has(activeMainPanel)) {
      const comp = mainSlots.get(activeMainPanel)
      mainTree = expand(comp({ t }), `main:${activeMainPanel}`)
      if (activeMainPanel === 'persona') {
        bindStageRefs(mainTree)
      }
    }
    let sidebarTree = null
    if (includeSidebar && sidebarWorkspacesComp) {
      sidebarTree = expand(sidebarWorkspacesComp({}), 'sidebar:workspaces')
    }
    flushEffectsForMounted()
    return { mainTree, sidebarTree }
  }

  function renderPanel(panelKey, opts = {}) {
    activeMainPanel = panelKey
    return renderActiveShell(opts).mainTree
  }

  function setStageRect(nextRect) {
    stageRect = {
      ...nextRect,
      right: nextRect.left + nextRect.width,
      bottom: nextRect.top + nextRect.height,
    }
    for (const ro of resizeObservers) {
      ro.notify()
    }
  }

  function setVisibility(state) {
    doc.visibilityState = state
    for (const fn of [...(docListeners.get('visibilitychange') || [])]) {
      fn(new Event('visibilitychange'))
    }
  }

  function dispatchWindowEvent(type, ev = {}) {
    for (const fn of [...(windowListeners.get(type) || [])]) {
      fn(ev)
    }
  }

  function findPersistentHost() {
    return bodyEl.children.find(
      (el) =>
        el.className?.includes('dsh-persona-persistent-host') ||
        el.getAttribute('data-dsh-persona-host') === '1',
    ) || null
  }

  function findPersistentIframe() {
    const host = findPersistentHost()
    if (!host) return null
    return host.children.find((el) => el.tagName === 'IFRAME') || null
  }

  function disposePlugin() {
    seenDuringRender.clear()
    if (mountedStageDom) {
      mountedStageDom.remove()
      mountedStageDom = null
    }
    if (mountedSplitDom) {
      mountedSplitDom.remove()
      mountedSplitDom = null
    }
    flushEffectsForMounted()
    for (const off of [...pluginDisposers].reverse()) {
      try {
        off()
      } catch {}
    }
  }

  function simulateConcurrentRemountHandoff() {
    const comp = mainSlots.get('persona')
    assert.ok(comp)
    // Step A: Keep 'main:persona' AND mount 'main:persona-2' concurrently so persona-2 runs attachMount() + updateStage() first
    seenDuringRender.clear()
    const tree1 = expand(comp({ t }), 'main:persona')
    bindStageRefs(tree1)
    const tree2 = expand(comp({ t }), 'main:persona-2')
    bindStageRefs(tree2)
    flushEffectsForMounted()
    // Step B: Now unmount old 'main:persona' (firing detachMount(token1)) while 'main:persona-2' stays mounted WITHOUT re-running persona-2's effects!
    seenDuringRender.clear()
    const tree2Still = expand(comp({ t }), 'main:persona-2')
    bindStageRefs(tree2Still)
    flushEffectsForMounted()
  }

  return {
    t,
    win,
    doc,
    bodyEl,
    appRootEl,
    storage,
    simulateConcurrentRemountHandoff,
    windowListeners,
    docListeners,
    resizeObservers,
    mutationObservers,
    getActiveMainPanel: () => activeMainPanel,
    renderPanel,
    renderActiveShell,
    setStageRect,
    setVisibility,
    dispatchWindowEvent,
    findPersistentHost,
    findPersistentIframe,
    disposePlugin,
  }
}

test('v0.20.1: 版本号全链路升级为 0.20.1（package.json / package-lock.json / PLUGIN_VERSION / settings / README）', async () => {
  const pkg = JSON.parse(await readFile(path.join(ROOT_DIR, 'package.json'), 'utf8'))
  const pkgLock = JSON.parse(await readFile(path.join(ROOT_DIR, 'package-lock.json'), 'utf8'))
  const readme = await readFile(path.join(ROOT_DIR, 'README.md'), 'utf8')

  assert.equal(pkg.version, '0.20.1')
  assert.equal(pkgLock.version, '0.20.1')
  assert.equal(pkgLock.packages?.['']?.version, '0.20.1')
  assert.equal(PLUGIN_VERSION, '0.20.1')
  assert.ok(readme.includes('v0.20.1'), 'README.md 应同步更新至 v0.20.1')

  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-v0201-ver-'))
  try {
    const state = await getEffectiveSettingsState({
      settingsFile: path.join(tmpDir, 'settings.json'),
      env: {},
    })
    assert.equal(state.version, '0.20.1')
  } finally {
    clearSettingsCache()
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test('v0.20.1 P0-1: PersonaPage 跨 DSH 主面板切换持久保活同一 iframe 实例（零重复 POST /launch、分栏拖拽与玻璃预设同步、卸载彻底清理）', async () => {
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  const fakeTimers = createFakeTimers()
  const postLaunchCalls = []

  const harness = createDomKeepaliveHarness(clientSrc, {
    route: '/a',
    fakeTimers,
    fetchImpl: async (url, init = {}) => {
      const u = String(url)
      const method = String(init.method || 'GET').toUpperCase()
      if (u.startsWith(LAUNCH_PATH) && method === 'POST') {
        const body = init.body ? JSON.parse(String(init.body)) : {}
        postLaunchCalls.push(body.path || '/')
        const idx = postLaunchCalls.length
        return new Response(
          JSON.stringify({
            url: `http://127.0.0.1:18661${body.path || '/a'}?__dsh_launch=tk_${idx}`,
            bridgeToken: `bt_keep_${idx}`,
            externalUrl: `http://127.0.0.1:18660${body.path || '/a'}`,
            upstreamBase: 'http://127.0.0.1:18660',
            online: true,
          }),
          { status: 200 },
        )
      }
      if (u.startsWith(SETTINGS_PATH)) {
        return new Response(
          JSON.stringify({
            ok: true,
            settings: { glassPreset: 'smoky', hidePersonaPixel: false, routes: [], homeSections: [] },
            persisted: {},
            sources: {},
            lockedByEnv: [],
          }),
          { status: 200 },
        )
      }
      if (u.startsWith(TODOS_PATH)) {
        return new Response(
          JSON.stringify(projectTodosPayload({ rawTodos: [], now: fakeTimers.now(), timeZone: 'UTC' })),
          { status: 200 },
        )
      }
      if (u.startsWith(FILE_PATH)) {
        return new Response(
          JSON.stringify({ ok: true, kind: 'code', path: '/workspace/demo/app.ts', name: 'app.ts', content: 'export const ok = true;\n' }),
          { status: 200 },
        )
      }
      return new Response(JSON.stringify({ ok: true, providers: [], sessions: [] }), { status: 200 })
    },
  })

  const openedPorts = []
  try {
    // 1. First mount of PersonaPage -> launches ONCE and mounts persistent host + iframe under document.body
    harness.renderPanel('persona')
    await new Promise((r) => setImmediate(r))
    let pTree = harness.renderPanel('persona')
    assert.deepEqual(postLaunchCalls, ['/a'])

    const hostEl = harness.findPersistentHost()
    const firstIframe = harness.findPersistentIframe()
    assert.ok(hostEl, '应在 document.body 下创建常驻宿主容器 .dsh-persona-persistent-host')
    assert.ok(firstIframe, '常驻宿主容器内应挂载持久化 <iframe>')
    assert.equal(firstIframe.src, 'http://127.0.0.1:18661/a?__dsh_launch=tk_1')
    assert.equal(hostEl.style.visibility, 'visible')
    assert.equal(hostEl.style.left, '260px')
    assert.equal(hostEl.style.top, '88px')
    assert.equal(hostEl.style.width, '920px')
    assert.equal(hostEl.style.height, '640px')

    // Complete MessageChannel handshake
    firstIframe.triggerLoad()
    assert.equal(firstIframe.transferredPorts.length, 1)
    const iframePort = firstIframe.transferredPorts[0]
    openedPorts.push(iframePort)
    const receivedByIframe = []
    iframePort.onmessage = (ev) => receivedByIframe.push(ev.data)
    iframePort.start()
    const connectMsg = firstIframe.postedMessages.find((m) => m.msg?.type === 'dsh-persona-connect')?.msg
    assert.ok(connectMsg)
    iframePort.postMessage({
      type: 'dsh-persona-ready',
      bridgeToken: 'bt_keep_1',
      bridgeGen: connectMsg.bridgeGen,
      pathname: '/a',
      path: '/a',
    })
    await new Promise((r) => setTimeout(r, 20))

    // 2. User switches DSH main panel to Home (unmounting PersonaPage!)
    let homeTree = harness.renderPanel('home')
    assert.ok(homeTree)
    assert.equal(harness.findPersistentIframe(), firstIframe, '切去首页卸载 PersonaPage 后不得销毁持久化 iframe DOM')
    assert.equal(harness.bodyEl.contains(firstIframe), true)
    assert.equal(hostEl.style.visibility, 'hidden', '切去其他 DSH 面板时宿主容器应隐藏')
    assert.equal(hostEl.style.pointerEvents, 'none')
    assert.equal(hostEl.getAttribute('aria-hidden'), 'true')
    assert.equal(hostEl.style.width, '920px', '隐藏时应保留上次有效宽高，避免 iframe 内部布局塌缩为 0x0')

    // Change glass preset preview on Home while PersonaPage is unmounted -> syncs directly to preserved iframe!
    collect(homeTree, (n) => n.props?.['data-action'] === 'open-plugin-settings')[0].props.onClick()
    homeTree = harness.renderPanel('home')
    collect(homeTree, (n) => n.props?.['data-glass-option'] === 'midnight')[0].props.onClick()
    homeTree = harness.renderPanel('home')
    await new Promise((r) => setTimeout(r, 20))
    assert.ok(
      receivedByIframe.some((m) => m?.type === 'dsh-persona-prefs' && m.glassPreset === 'midnight'),
      '即使 PersonaPage 处于卸载态，玻璃预设变更也应同步至常驻保活 iframe',
    )

    // 3. Switch to another external DSH panel (e.g., terminal) and back to PersonaPage
    harness.renderPanel('terminal-placeholder')
    pTree = harness.renderPanel('persona')
    assert.equal(postLaunchCalls.length, 1, '切回 Persona 面板时绝不能重新发起 POST /launch')
    assert.equal(harness.findPersistentIframe(), firstIframe, '切回后必须复用同一个 iframe 实例')
    assert.equal(firstIframe.loadCount, 1, '切回后 iframe 不得重载')
    assert.equal(hostEl.style.visibility, 'visible', '切回 Persona 面板后宿主容器立即恢复可见')
    assert.equal(hostEl.getAttribute('aria-hidden'), null)

    // 4. Open file preview via bridge message + verify ResizeObserver geometry sync & splitter dragging pointer-events: none
    iframePort.postMessage({
      type: 'dsh-persona-preview',
      bridgeToken: 'bt_keep_1',
      bridgeGen: connectMsg.bridgeGen,
      path: '/workspace/demo/app.ts',
      cwd: '/workspace/demo',
      line: 1,
      endLine: 1,
    })
    await new Promise((r) => setTimeout(r, 20))
    pTree = harness.renderPanel('persona')
    const splitter = collect(pTree, (n) => n.props?.className === 'dsh-persona-splitter')[0]
    assert.ok(splitter, '保活 iframe 发送预览消息应正常打开右侧预览分栏')

    splitter.props.onMouseDown({ preventDefault() {} })
    pTree = harness.renderPanel('persona')
    assert.equal(firstIframe.getAttribute('data-dragging'), 'true', '分栏拖拽中保活 iframe 应标记 data-dragging="true"')
    assert.equal(firstIframe.style.pointerEvents, 'none', '分栏拖拽中保活 iframe 应禁用 pointer-events')

    harness.setStageRect({ left: 260, top: 88, width: 610, height: 640 })
    assert.equal(hostEl.style.width, '610px', 'ResizeObserver 应实时同步分栏后的 stage 宽度到常驻容器')

    harness.dispatchWindowEvent('mouseup', {})
    pTree = harness.renderPanel('persona')
    assert.equal(firstIframe.getAttribute('data-dragging'), 'false')
    assert.equal(firstIframe.style.pointerEvents, 'auto')

    // 5. Switch to native tab (/__todos__) -> hides host without destroying iframe; switch back to /a -> shows immediately
    const todosTab = collect(pTree, (n) => n.props?.['data-route-id'] === 'todos')[0]
    todosTab.props.onClick()
    pTree = harness.renderPanel('persona')
    assert.equal(hostEl.style.visibility, 'hidden', '切到原生待办页签时应隐藏保活 iframe 容器')
    assert.equal(harness.findPersistentIframe(), firstIframe)

    const assistantTab = collect(pTree, (n) => n.props?.['data-route-id'] === 'main')[0]
    assistantTab.props.onClick()
    pTree = harness.renderPanel('persona')
    assert.equal(hostEl.style.visibility, 'visible')
    assert.equal(postLaunchCalls.length, 1)

    // 6. Plugin unload / ctx.effect cleanup -> removes persistent container, closes MessageChannel, disconnects ResizeObservers & listeners
    let iframePortClosed = false
    iframePort.addEventListener?.('close', () => {
      iframePortClosed = true
    })
    harness.disposePlugin()
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(harness.findPersistentHost(), null, '插件卸载时必须彻底从 document.body 移除常驻容器')
    assert.equal(harness.bodyEl.contains(firstIframe), false)
    assert.equal(iframePortClosed, true, '插件卸载时必须关闭 MessageChannel port')
    assert.equal(harness.windowListeners.get('message')?.size || 0, 0, '插件卸载后 window message 监听必须清零')
    assert.equal(harness.windowListeners.get('online')?.size || 0, 0, '插件卸载后 window online 监听必须清零')
    assert.equal(harness.windowListeners.get('resize')?.size || 0, 0, '插件卸载后 window resize 监听必须清零')
    assert.equal(harness.docListeners.get('visibilitychange')?.size || 0, 0, '插件卸载后 document visibilitychange 监听必须清零')
    for (const ro of harness.resizeObservers) {
      assert.equal(ro.disconnected, true, '所有 ResizeObserver 在插件卸载后必须已 disconnect')
    }
  } finally {
    for (const p of openedPorts) {
      try {
        p.close()
      } catch {}
    }
  }
})

test('v0.20.1 P0-2: 从其他 DSH 面板点击左侧会话条目跳回 Persona 面板时，直接复用保活 iframe 无缝导航（零整页重载）', async () => {
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  const fakeTimers = createFakeTimers()
  const postLaunchCalls = []

  const harness = createDomKeepaliveHarness(clientSrc, {
    route: '/a',
    fakeTimers,
    fetchImpl: async (url, init = {}) => {
      const u = String(url)
      const method = String(init.method || 'GET').toUpperCase()
      if (u.startsWith(LAUNCH_PATH) && method === 'POST') {
        const body = init.body ? JSON.parse(String(init.body)) : {}
        postLaunchCalls.push(body.path || '/')
        return new Response(
          JSON.stringify({
            url: `http://127.0.0.1:18661${body.path || '/a'}?__dsh_launch=tk_nav`,
            bridgeToken: 'bt_nav_1',
            externalUrl: `http://127.0.0.1:18660${body.path || '/a'}`,
            upstreamBase: 'http://127.0.0.1:18660',
            online: true,
          }),
          { status: 200 },
        )
      }
      if (u.startsWith(SESSIONS_PATH)) {
        return new Response(
          JSON.stringify({
            machineId: 'local-host',
            mainWorking: false,
            sessions: [
              {
                id: 'sess-jump-88',
                machineId: 'local-host',
                source: 'agy',
                assistant: true,
                title: 'Keepalive Target Chat',
                cwd: '/workspace/demo',
                workspace: 'demo',
                status: 'working',
                updatedAt: fakeTimers.now(),
                route: '/s/local-host/sess-jump-88',
              },
            ],
          }),
          { status: 200 },
        )
      }
      if (u.startsWith(ATTENTION_PATH)) {
        return new Response(
          JSON.stringify({
            ok: true,
            needsYou: [],
            activeTasks: [
              {
                id: 'agy:local-host:sess-jump-88',
                kind: 'session',
                title: 'Keepalive Target Chat',
                project: 'demo',
                status: 'working',
                source: 'agy',
                cwd: '/workspace/demo',
                route: '/s/local-host/sess-jump-88',
                updatedAt: fakeTimers.now(),
              },
            ],
            recentDeliveries: [],
            health: { online: true, authenticated: true, status: 'online' },
          }),
          { status: 200 },
        )
      }
      if (u.startsWith(TODOS_PATH)) {
        return new Response(
          JSON.stringify(projectTodosPayload({ rawTodos: [], now: fakeTimers.now(), timeZone: 'UTC' })),
          { status: 200 },
        )
      }
      return new Response(JSON.stringify({ ok: true, providers: [], settings: { routes: [], homeSections: [] } }), { status: 200 })
    },
  })

  const openedPorts = []
  try {
    // 1. Mount PersonaPage once and complete bridge handshake
    harness.renderPanel('persona', { includeSidebar: true })
    await new Promise((r) => setImmediate(r))
    harness.renderActiveShell({ includeSidebar: true })
    const keptIframe = harness.findPersistentIframe()
    assert.ok(keptIframe)
    keptIframe.triggerLoad()
    const iframePort = keptIframe.transferredPorts[0]
    openedPorts.push(iframePort)
    const receivedByIframe = []
    iframePort.onmessage = (ev) => receivedByIframe.push(ev.data)
    iframePort.start()
    const connectMsg = keptIframe.postedMessages.find((m) => m.msg?.type === 'dsh-persona-connect')?.msg
    iframePort.postMessage({
      type: 'dsh-persona-ready',
      bridgeToken: 'bt_nav_1',
      bridgeGen: connectMsg.bridgeGen,
      pathname: '/a',
      path: '/a',
    })
    await new Promise((r) => setTimeout(r, 20))

    // 2. Switch main panel to Home (unmounting PersonaPage), keeping sidebar mounted
    harness.renderPanel('home', { includeSidebar: true })
    await new Promise((r) => setImmediate(r))
    const { sidebarTree } = harness.renderActiveShell({ includeSidebar: true })
    assert.equal(harness.getActiveMainPanel(), 'home')
    assert.equal(harness.findPersistentHost().style.visibility, 'hidden')

    // 3. Click Persona session in left sidebar while on Home!
    const targetRowBtn = collect(
      sidebarTree,
      (n) => n.type === 'button' && typeof n.props?.title === 'string' && n.props.title.includes('Keepalive Target Chat'),
    )[0]
    assert.ok(targetRowBtn, '左侧栏应渲染目标活跃会话条目')
    targetRowBtn.props.onClick()

    // openExternalSession selected 'persona' panel and sent dsh-persona-navigate to the preserved iframe!
    assert.equal(harness.getActiveMainPanel(), 'persona', '点击侧栏外部会话应自动切回 persona 主面板')
    let { mainTree: returnedPersonaTree } = harness.renderActiveShell({ includeSidebar: true })
    await new Promise((r) => setTimeout(r, 20))

    const navMsg = receivedByIframe.find(
      (m) => m?.type === 'dsh-persona-navigate' && m.path === '/s/local-host/sess-jump-88',
    )
    assert.ok(navMsg, '应通过保活 iframe 的 MessageChannel 发送 dsh-persona-navigate 无缝切路由')

    // Confirm navigation from iframe SPA router
    iframePort.postMessage({
      type: 'dsh-persona-route',
      bridgeToken: 'bt_nav_1',
      bridgeGen: connectMsg.bridgeGen,
      pathname: '/s/local-host/sess-jump-88',
      path: '/s/local-host/sess-jump-88',
      navSeq: navMsg.navSeq,
      navConfirmed: true,
    })
    await new Promise((r) => setTimeout(r, 20))
    fakeTimers.advance(500)
    returnedPersonaTree = harness.renderActiveShell({ includeSidebar: true }).mainTree

    assert.equal(postLaunchCalls.length, 1, '跨面板点击侧栏会话跳回时必须零重复 POST /launch')
    assert.equal(harness.findPersistentIframe(), keptIframe, '必须复用同一个保活 iframe 实例')
    assert.equal(harness.findPersistentHost().style.visibility, 'visible')
    const extLink = collect(returnedPersonaTree, (n) => n.type === 'a' && String(n.props?.href || '').includes('/s/local-host/sess-jump-88'))[0]
    assert.ok(extLink, '外链按钮地址应同步更新为新会话路径')
  } finally {
    harness.disposePlugin()
    for (const p of openedPorts) {
      try {
        p.close()
      } catch {}
    }
  }
})

test('v0.20.1 P0-3: visibilitychange 切窗回显在 proxyOrigin 未变时绝不误触发 triggerFrameRebuild 或闪离线，仅在 proxyOrigin 真实变化或离线恢复时重建', async () => {
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  const fakeTimers = createFakeTimers()
  const postLaunchCalls = []
  let getLaunchCount = 0
  let getLaunchResponder = () =>
    new Response(
      JSON.stringify({
        ok: true,
        probeOnly: true,
        online: true,
        proxyOrigin: 'http://127.0.0.1:18661',
        baseUrl: 'http://127.0.0.1:18660',
        upstreamBase: 'http://127.0.0.1:18660',
      }),
      { status: 200 },
    )

  const harness = createDomKeepaliveHarness(clientSrc, {
    route: '/a',
    fakeTimers,
    fetchImpl: async (url, init = {}) => {
      const u = String(url)
      const method = String(init.method || 'GET').toUpperCase()
      if (u.startsWith(LAUNCH_PATH) && method === 'POST') {
        const body = init.body ? JSON.parse(String(init.body)) : {}
        postLaunchCalls.push(body.path || '/')
        const idx = postLaunchCalls.length
        const port = idx === 1 ? 18661 : 18662
        return new Response(
          JSON.stringify({
            url: `http://127.0.0.1:${port}${body.path || '/a'}?__dsh_launch=tk_wake_${idx}`,
            bridgeToken: `bt_wake_${idx}`,
            externalUrl: `http://127.0.0.1:18660${body.path || '/a'}`,
            upstreamBase: 'http://127.0.0.1:18660',
            online: true,
          }),
          { status: 200 },
        )
      }
      if (u.startsWith(LAUNCH_PATH) && method === 'GET') {
        getLaunchCount += 1
        return getLaunchResponder()
      }
      return new Response(JSON.stringify({ ok: true, providers: [], settings: { routes: [], homeSections: [] } }), { status: 200 })
    },
  })

  const openedPorts = []
  try {
    harness.renderPanel('persona')
    await new Promise((r) => setImmediate(r))
    harness.renderPanel('persona')
    const initialIframe = harness.findPersistentIframe()
    assert.ok(initialIframe)
    assert.equal(postLaunchCalls.length, 1)

    // Case 1: iframe loaded, but frameReady is STILL false (e.g. Electron custom-scheme handshake not yet completed)
    initialIframe.triggerLoad()
    openedPorts.push(...initialIframe.transferredPorts)
    const connectCountBeforeWake1 = initialIframe.postedMessages.filter((m) => m.msg?.type === 'dsh-persona-connect').length

    fakeTimers.advance(3_000)
    harness.setVisibility('hidden')
    harness.setVisibility('visible')
    await new Promise((r) => setImmediate(r))
    fakeTimers.advance(3_000)
    harness.renderPanel('persona')

    assert.equal(getLaunchCount, 1)
    assert.equal(postLaunchCalls.length, 1, 'frameReady 尚未置位但 proxyOrigin 未变时，切窗回来绝不能调用 triggerFrameRebuild 重建 iframe')
    assert.equal(harness.findPersistentIframe(), initialIframe)
    const connectCountAfterWake1 = initialIframe.postedMessages.filter((m) => m.msg?.type === 'dsh-persona-connect').length
    assert.ok(connectCountAfterWake1 > connectCountBeforeWake1, 'frameReady 未置位时切窗回来应静默尝试重新握手 establishBridgeConnection')
    openedPorts.push(...initialIframe.transferredPorts)

    // Complete handshake & simulate user reading /s/local-host/deep-read
    const latestPort = initialIframe.transferredPorts[initialIframe.transferredPorts.length - 1]
    const latestConnect = initialIframe.postedMessages.filter((m) => m.msg?.type === 'dsh-persona-connect').pop().msg
    const portMsgs = []
    latestPort.onmessage = (ev) => portMsgs.push(ev.data)
    latestPort.start()
    latestPort.postMessage({
      type: 'dsh-persona-ready',
      bridgeToken: 'bt_wake_1',
      bridgeGen: latestConnect.bridgeGen,
      pathname: '/s/local-host/deep-read',
      path: '/s/local-host/deep-read',
    })
    latestPort.postMessage({
      type: 'dsh-persona-route',
      bridgeToken: 'bt_wake_1',
      bridgeGen: latestConnect.bridgeGen,
      pathname: '/s/local-host/deep-read',
      path: '/s/local-host/deep-read',
      navConfirmed: true,
    })
    await new Promise((r) => setTimeout(r, 20))

    // Case 2: frameReady === true, switch window back, iframe is throttled and NEVER replies with dsh-persona-pong within 2500ms!
    const connectsBeforePingTimeout = initialIframe.postedMessages.filter((m) => m.msg?.type === 'dsh-persona-connect').length
    fakeTimers.advance(3_000)
    harness.setVisibility('hidden')
    harness.setVisibility('visible')
    await new Promise((r) => setImmediate(r))
    await new Promise((r) => setTimeout(r, 20))
    assert.ok(portMsgs.some((m) => m?.type === 'dsh-persona-ping'), '唤醒探活应发送 dsh-persona-ping')

    // Advance past 2500ms ping timeout WITHOUT sending pong
    fakeTimers.advance(3_000)
    openedPorts.push(...initialIframe.transferredPorts)
    harness.renderPanel('persona')

    assert.equal(postLaunchCalls.length, 1, '单次切窗节流导致 ping 超时且 proxyOrigin 未变时，绝不能触发 triggerFrameRebuild 刷白对话')
    assert.equal(harness.findPersistentIframe(), initialIframe, '必须保留原有健康 iframe DOM 实例')
    const connectsAfterPingTimeout = initialIframe.postedMessages.filter((m) => m.msg?.type === 'dsh-persona-connect').length
    assert.ok(connectsAfterPingTimeout > connectsBeforePingTimeout, 'ping 超时后应静默重发 dsh-persona-connect 重新握手')

    // Case 3: Transient GET /launch network failure while iframe is healthy -> MUST NOT flash target into offline state!
    getLaunchResponder = () => {
      throw new Error('transient wake network hiccup')
    }
    fakeTimers.advance(3_000)
    harness.setVisibility('hidden')
    harness.setVisibility('visible')
    await new Promise((r) => setImmediate(r))
    let pTree = harness.renderPanel('persona')
    assert.equal(
      collect(pTree, (n) => n.props?.className === 'dsh-persona-offline').length,
      0,
      '切回窗口遇到瞬时探活异常时，不得将已正常在线的 target 闪成离线卡片',
    )
    assert.equal(harness.findPersistentHost().style.visibility, 'visible')
    assert.equal(postLaunchCalls.length, 1)

    // Case 3b: Single transient online: false wake jitter that recovers on 1.5s confirmation probe -> never flashes offline or rebuilds!
    let jitterProbeStep = 0
    getLaunchResponder = () => {
      jitterProbeStep += 1
      return new Response(
        JSON.stringify({
          ok: true,
          probeOnly: true,
          online: jitterProbeStep > 1,
          proxyOrigin: 'http://127.0.0.1:18661',
          baseUrl: 'http://127.0.0.1:18660',
          upstreamBase: 'http://127.0.0.1:18660',
        }),
        { status: 200 },
      )
    }
    fakeTimers.advance(3_000)
    harness.setVisibility('hidden')
    harness.setVisibility('visible')
    await new Promise((r) => setImmediate(r))
    pTree = harness.renderPanel('persona')
    assert.equal(collect(pTree, (n) => n.props?.className === 'dsh-persona-offline').length, 0, '首次探活抖动不得立刻闪现离线态')
    fakeTimers.advance(1_600)
    await new Promise((r) => setImmediate(r))
    pTree = harness.renderPanel('persona')
    assert.equal(jitterProbeStep, 2)
    assert.equal(collect(pTree, (n) => n.props?.className === 'dsh-persona-offline').length, 0)
    assert.equal(postLaunchCalls.length, 1, '探活抖动恢复后不得误触发重建')

    // Case 4: proxyOrigin ACTUALLY changes (:18661 -> :18662 after proxy port change) -> MUST rebuild at preserved observedRoute!
    getLaunchResponder = () =>
      new Response(
        JSON.stringify({
          ok: true,
          probeOnly: true,
          online: true,
          proxyOrigin: 'http://127.0.0.1:18662',
          baseUrl: 'http://127.0.0.1:18660',
          upstreamBase: 'http://127.0.0.1:18660',
        }),
        { status: 200 },
      )
    fakeTimers.advance(3_000)
    harness.setVisibility('hidden')
    harness.setVisibility('visible')
    await new Promise((r) => setImmediate(r))
    await new Promise((r) => setImmediate(r))
    harness.renderPanel('persona')

    assert.deepEqual(
      postLaunchCalls,
      ['/a', '/s/local-host/deep-read'],
      '仅当 proxyOrigin 真实变化时才触发重建，且自动恢复至当前浏览路由 /s/local-host/deep-read',
    )
    const rebuiltIframe = harness.findPersistentIframe()
    assert.ok(rebuiltIframe && rebuiltIframe !== initialIframe, 'proxyOrigin 变化后应替换为指向新代理源的 iframe')
    assert.ok(rebuiltIframe.src.startsWith('http://127.0.0.1:18662/s/local-host/deep-read'))

    // Case 5: Confirmed offline across consecutive probes -> transitions to offline card; subsequent online recovery -> rebuilds cleanly!
    getLaunchResponder = () =>
      new Response(
        JSON.stringify({
          ok: true,
          probeOnly: true,
          online: false,
          proxyOrigin: 'http://127.0.0.1:18662',
          baseUrl: 'http://127.0.0.1:18660',
          upstreamBase: 'http://127.0.0.1:18660',
        }),
        { status: 200 },
      )
    fakeTimers.advance(3_000)
    harness.setVisibility('hidden')
    harness.setVisibility('visible')
    await new Promise((r) => setImmediate(r))
    fakeTimers.advance(1_600)
    await new Promise((r) => setImmediate(r))
    pTree = harness.renderPanel('persona')
    assert.equal(collect(pTree, (n) => n.props?.className === 'dsh-persona-offline').length, 1, '连续确认真实离线后应展示离线状态卡片')
    assert.equal(harness.findPersistentHost().style.visibility, 'hidden')

    getLaunchResponder = () =>
      new Response(
        JSON.stringify({
          ok: true,
          probeOnly: true,
          online: true,
          proxyOrigin: 'http://127.0.0.1:18662',
          baseUrl: 'http://127.0.0.1:18660',
          upstreamBase: 'http://127.0.0.1:18660',
        }),
        { status: 200 },
      )
    fakeTimers.advance(3_000)
    harness.setVisibility('hidden')
    harness.setVisibility('visible')
    await new Promise((r) => setImmediate(r))
    await new Promise((r) => setImmediate(r))
    pTree = harness.renderPanel('persona')
    assert.equal(postLaunchCalls.length, 3, '真实离线恢复上线后应自动重建 iframe')
    assert.equal(collect(pTree, (n) => n.props?.className === 'dsh-persona-offline').length, 0)
    assert.equal(harness.findPersistentHost().style.visibility, 'visible')
  } finally {
    harness.disposePlugin()
    for (const p of new Set(openedPorts)) {
      try {
        p.close()
      } catch {}
    }
  }
})

test('v0.20.1 P1-Review-Hardening: 后台常驻 iframe 路由上报不篡改原生页签或跨面板侧栏焦点、Flex/isolate 层叠模态框自动避让、过期 mountToken 卸载零误伤', async () => {
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  const fakeTimers = createFakeTimers()

  const harness = createDomKeepaliveHarness(clientSrc, {
    route: '/a',
    fakeTimers,
    fetchImpl: async (url, init = {}) => {
      const u = String(url)
      const method = String(init.method || 'GET').toUpperCase()
      if (u.startsWith(LAUNCH_PATH) && method === 'POST') {
        const body = init.body ? JSON.parse(String(init.body)) : {}
        return new Response(
          JSON.stringify({
            url: `http://127.0.0.1:18661${body.path || '/a'}?__dsh_launch=tk_rev`,
            bridgeToken: 'bt_rev_1',
            externalUrl: `http://127.0.0.1:18660${body.path || '/a'}`,
            upstreamBase: 'http://127.0.0.1:18660',
            online: true,
          }),
          { status: 200 },
        )
      }
      if (u.startsWith(TODOS_PATH)) {
        return new Response(
          JSON.stringify(projectTodosPayload({ rawTodos: [], now: fakeTimers.now(), timeZone: 'UTC' })),
          { status: 200 },
        )
      }
      if (u.startsWith(SESSIONS_PATH)) {
        return new Response(
          JSON.stringify({
            machineId: 'local-host',
            mainWorking: false,
            sessions: [
              {
                id: 'p-bg-1',
                machineId: 'local-host',
                source: 'persona',
                assistant: true,
                title: 'Background Persona Chat',
                cwd: '/workspace/bg',
                workspace: 'bg',
                status: 'working',
                updatedAt: fakeTimers.now(),
                route: '/s/local-host/p-bg-1',
              },
            ],
          }),
          { status: 200 },
        )
      }
      return new Response(JSON.stringify({ ok: true, providers: [], settings: { routes: [], homeSections: [] } }), { status: 200 })
    },
  })

  const openedPorts = []
  try {
    // 1. Mount PersonaPage and establish MessageChannel
    harness.renderPanel('persona', { includeSidebar: true })
    await new Promise((r) => setImmediate(r))
    let pTree = harness.renderPanel('persona', { includeSidebar: true })
    const iframe = harness.findPersistentIframe()
    assert.ok(iframe)
    iframe.triggerLoad()
    const port = iframe.transferredPorts[0]
    openedPorts.push(port)
    port.start()
    const connectMsg = iframe.postedMessages.find((m) => m.msg?.type === 'dsh-persona-connect')?.msg
    port.postMessage({
      type: 'dsh-persona-ready',
      bridgeToken: 'bt_rev_1',
      bridgeGen: connectMsg.bridgeGen,
      pathname: '/a',
      path: '/a',
    })
    await new Promise((r) => setTimeout(r, 20))

    // 2. Switch to native tab /__todos__; background iframe emits dsh-persona-route -> MUST NOT overwrite saved /__todos__ route!
    const todosTab = collect(pTree, (n) => n.props?.['data-route-id'] === 'todos')[0]
    todosTab.props.onClick()
    pTree = harness.renderPanel('persona', { includeSidebar: true })
    assert.equal(harness.storage.get('dsh-persona-panel:route'), '/__todos__')

    port.postMessage({
      type: 'dsh-persona-route',
      bridgeToken: 'bt_rev_1',
      bridgeGen: connectMsg.bridgeGen,
      pathname: '/s/local-host/p-bg-1',
      path: '/s/local-host/p-bg-1',
      navConfirmed: true,
    })
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(
      harness.storage.get('dsh-persona-panel:route'),
      '/__todos__',
      '停留在原生页签 /__todos__ 时，后台隐藏 iframe 的路由上报不得覆盖持久化路由',
    )

    // Switch back to non-native tab '/a', then unmount PersonaPage (switch to Home) -> background route event MUST NOT touch storage
    const mainTab = collect(pTree, (n) => n.props?.['data-route-id'] === 'main')[0]
    mainTab.props.onClick()
    harness.renderPanel('home', { includeSidebar: true })
    harness.storage.set('dsh-persona-panel:route', '/custom-keep')
    port.postMessage({
      type: 'dsh-persona-route',
      bridgeToken: 'bt_rev_1',
      bridgeGen: connectMsg.bridgeGen,
      pathname: '/s/local-host/p-bg-1',
      path: '/s/local-host/p-bg-1',
      navConfirmed: true,
    })
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(
      harness.storage.get('dsh-persona-panel:route'),
      '/custom-keep',
      'PersonaPage 卸载处于其他面板时，后台 iframe 的 dsh-persona-route 不得抢改全局路由与侧栏焦点',
    )

    // 3. Flex/isolate stacking context external modal (e.g. sidebar ArchiveStaleConfirm or DSH dialog inside #root)
    harness.bodyEl.style.display = 'flex'
    harness.appRootEl.style.zIndex = '0'
    pTree = harness.renderPanel('persona')
    const hostEl = harness.findPersistentHost()
    assert.equal(hostEl.style.visibility, 'visible')

    const confirmModal = harness.doc.createElement('div')
    confirmModal.className = 'dsh-confirm-backdrop'
    confirmModal.setAttribute('aria-modal', 'true')
    confirmModal._rect = { left: 0, top: 0, width: 1280, height: 800, right: 1280, bottom: 800 }
    harness.appRootEl.appendChild(confirmModal)
    fakeTimers.advance(20)
    assert.equal(
      hostEl.style.visibility,
      'hidden',
      '层叠上下文祖先内弹出模态遮罩时，MutationObserver 应自动隐藏常驻宿主层避免遮挡弹窗',
    )

    confirmModal.remove()
    fakeTimers.advance(20)
    assert.equal(hostEl.style.visibility, 'visible', '模态遮罩关闭后应自动恢复显示常驻宿主层')

    // 4. Stale mountToken protection: new instance attaches BEFORE old instance detaches -> must NOT hide hostEl or disconnect active observers!
    harness.simulateConcurrentRemountHandoff()
    assert.equal(hostEl.style.visibility, 'visible', '旧实例过期 mountToken 卸载不得隐藏已由新实例接管的常驻容器')
    const hasActiveRo = [...harness.resizeObservers].some((ro) => !ro.disconnected)
    const hasActiveMo = [...harness.mutationObservers].some((mo) => !mo.disconnected)
    assert.equal(hasActiveRo, true, '新实例接管后的 ResizeObserver 不得被旧实例卸载误断开')
    assert.equal(hasActiveMo, true, '新实例接管后的 MutationObserver 不得被旧实例卸载误断开')
  } finally {
    harness.disposePlugin()
    for (const p of openedPorts) {
      try {
        p.close()
      } catch {}
    }
    for (const mo of harness.mutationObservers) {
      assert.equal(mo.disconnected, true, '插件卸载后所有 MutationObserver 必须已 disconnect')
    }
  }
})
