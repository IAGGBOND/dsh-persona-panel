import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import vm from 'node:vm'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'

import plugin, {
  GLASS_PRESETS,
  GLASS_THEME_PRESETS,
  PLUGIN_VERSION,
  buildDarkBootScript,
  buildGlassThemeInject,
  clearSettingsCache,
  getEffectiveSettingsState,
  getGlassThemeVars,
  injectGlassThemeHtml,
  mergeSettingsLayers,
  normalizeGlassPreset,
  projectTodosPayload,
  validateSettingsPatch,
} from '../index.mjs'

const ROOT_DIR = path.resolve(process.cwd())

test('v0.20.0: 版本号 0.20.0 全链路一致性与服务端零 :id 动态路由契约', async () => {
  const pkg = JSON.parse(await readFile(path.join(ROOT_DIR, 'package.json'), 'utf8'))
  const pkgLock = JSON.parse(await readFile(path.join(ROOT_DIR, 'package-lock.json'), 'utf8'))
  const readme = await readFile(path.join(ROOT_DIR, 'README.md'), 'utf8')

  assert.equal(pkg.version, '0.20.1')
  assert.equal(pkgLock.version, '0.20.1')
  assert.equal(pkgLock.packages?.['']?.version, '0.20.1')
  assert.equal(PLUGIN_VERSION, '0.20.1')
  assert.ok(readme.includes('v0.20.1'), 'README.md 应同步更新至 v0.20.1')
  assert.ok(readme.includes('midnight') && readme.includes('obsidian'), 'README.md 应记录新增玻璃预设')

  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-v0200-ver-'))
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

  const registeredPaths = []
  const cleanups = []
  const effect = (fn) => {
    const off = fn()
    if (typeof off === 'function') cleanups.push(off)
  }
  plugin.apply({
    effect,
    inject(_deps, cb) {
      cb({
        effect,
        get(name) {
          if (name === 'connection') {
            return {
              fetch: {
                register(spec) {
                  registeredPaths.push(spec.path)
                  return () => {}
                },
              },
            }
          }
          return undefined
        },
      })
    },
    get() {
      return undefined
    },
  })
  try {
    assert.ok(registeredPaths.length >= 10)
    for (const p of registeredPaths) {
      assert.ok(p.startsWith('/api/dsh-persona-panel/'))
      assert.ok(!p.includes(':') && !p.includes('*'), `严禁注册含 :id 或通配符的服务端路由: ${p}`)
    }
  } finally {
    for (const off of cleanups.reverse()) {
      try { off() } catch {}
    }
  }
})

test('v0.20.0: 5 套毛玻璃预设（smoky/clear/solid/midnight/obsidian）配置校验、非法值向后兼容回退 smoky 与 boot-inject 实时联动', async () => {
  assert.deepEqual(GLASS_PRESETS, ['smoky', 'clear', 'solid', 'midnight', 'obsidian', 'flat'])

  // 1. Strict patch accepts all 5 presets (case-insensitive) and rejects unknown preset
  for (const preset of ['smoky', 'clear', 'solid', 'midnight', 'obsidian', 'Midnight', 'OBSIDIAN']) {
    const res = validateSettingsPatch({ glassPreset: preset })
    assert.equal(res.ok, true, `应接受合法预设 ${preset}`)
    assert.equal(res.values.glassPreset, preset.toLowerCase())
  }
  const badPatch = validateSettingsPatch({ glassPreset: 'cyberpunk' })
  assert.equal(badPatch.ok, false)
  assert.equal(badPatch.status, 400)

  // 2. Non-strict persisted file / pluginConfig / env fallback to smoky when invalid
  assert.equal(normalizeGlassPreset('midnight'), 'midnight')
  assert.equal(normalizeGlassPreset('OBSIDIAN'), 'obsidian')
  assert.equal(normalizeGlassPreset('legacy-unknown'), 'smoky')
  assert.equal(normalizeGlassPreset(null), 'smoky')

  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-v0200-glass-'))
  try {
    const settingsFile = path.join(tmpDir, 'settings.json')
    await writeFile(settingsFile, JSON.stringify({ glassPreset: 'invalid-old-value' }), 'utf8')
    clearSettingsCache()
    const fallbackState = await getEffectiveSettingsState({
      settingsFile,
      env: { DSH_PERSONA_GLASS_PRESET: 'also-invalid' },
    })
    assert.equal(fallbackState.settings.glassPreset, 'smoky', '持久化或环境变量中的非法预设应安全回退 smoky')

    const midnightEnv = mergeSettingsLayers({
      persisted: { glassPreset: 'clear' },
      env: { DSH_PERSONA_GLASS_PRESET: 'midnight' },
    })
    assert.equal(midnightEnv.settings.glassPreset, 'midnight')
  } finally {
    clearSettingsCache()
    await rm(tmpDir, { recursive: true, force: true })
  }

  // 3. boot-inject covers all 5 presets & distinct color tokens
  for (const preset of GLASS_PRESETS) {
    const tokens = GLASS_THEME_PRESETS[preset]
    assert.ok(tokens && tokens.surface && tokens.line && tokens.l2Bg && tokens.l3Surface)
    const vars = Object.fromEntries(getGlassThemeVars(preset))
    assert.equal(vars['--surface'], tokens.surface)
    assert.equal(vars['--line'], tokens.line)

    const css = buildGlassThemeInject(preset)
    assert.ok(css.includes(`data-glass-preset="${preset}"`))
    assert.ok(css.includes(`--surface: ${tokens.surface} !important;`))
    assert.ok(css.includes(`--line: ${tokens.line} !important;`))

    const html = injectGlassThemeHtml('<html><head></head><body></body></html>', 'http://127.0.0.1:3000', {
      glassPreset: preset,
    })
    assert.ok(html.includes(`data-glass-preset="${preset}"`))
    assert.ok(html.includes(`var GLASS_PRESET="${preset}";`))
  }
  assert.match(GLASS_THEME_PRESETS.midnight.field, /rgba\(12,\s*20,\s*34/)
  assert.match(GLASS_THEME_PRESETS.midnight.line, /rgba\(148,\s*197,\s*255/)
  assert.match(GLASS_THEME_PRESETS.obsidian.field, /rgba\(22,\s*19,\s*17/)
  assert.match(GLASS_THEME_PRESETS.obsidian.line, /rgba\(245,\s*228,\s*210/)

  // 4. Execute boot script in sandboxed DOM and verify live runtime preset switch via dsh-persona-prefs postMessage
  const bootHtml = buildDarkBootScript('http://127.0.0.1:3000', { glassPreset: 'smoky', hidePersonaPixel: false })
  const scriptCode = bootHtml.replace(/^<script>|<\/script>$/g, '')
  const styleProps = new Map()
  const listeners = new Map()
  const elementsById = new Map()
  const baseStyleEl = {
    id: 'dsh-persona-glass-theme',
    attrs: { 'data-glass-preset': 'smoky' },
    setAttribute(k, v) { this.attrs[k] = v },
    textContent: '',
  }
  elementsById.set('dsh-persona-glass-theme', baseStyleEl)

  const parentWin = {}
  const docEl = {
    classList: { add() {} },
    dataset: {},
    style: {
      setProperty(k, v) {
        styleProps.set(k, v)
      },
    },
  }
  const headEl = {
    appendChild(el) {
      if (el.id) elementsById.set(el.id, el)
    },
  }
  const sandbox = {
    window: {
      parent: parentWin,
      postMessage() {},
    },
    localStorage: { getItem: () => 'tok', setItem() {}, removeItem() {} },
    navigator: {},
    location: { pathname: '/', search: '', hash: '', origin: 'http://127.0.0.1:18661' },
    history: { pushState() {}, replaceState() {} },
    document: {
      documentElement: docEl,
      head: headEl,
      getElementById: (id) => elementsById.get(id) || null,
      createElement: () => ({
        id: '',
        attrs: {},
        textContent: '',
        setAttribute(k, v) { this.attrs[k] = v },
      }),
      addEventListener() {},
    },
    addEventListener(type, fn) {
      listeners.set(type, fn)
    },
  }
  vm.runInNewContext(scriptCode, sandbox)
  assert.equal(docEl.dataset.dshGlassPreset, 'smoky')
  assert.equal(styleProps.get('--field'), GLASS_THEME_PRESETS.smoky.field)

  const onMsg = listeners.get('message')
  assert.equal(typeof onMsg, 'function')
  onMsg({
    source: parentWin,
    origin: 'http://127.0.0.1:3000',
    data: { type: 'dsh-persona-prefs', glassPreset: 'midnight', hidePersonaPixel: true },
  })
  assert.equal(docEl.dataset.dshGlassPreset, 'midnight')
  assert.equal(docEl.dataset.dshHidePixel, '1')
  assert.equal(styleProps.get('--field'), GLASS_THEME_PRESETS.midnight.field)
  assert.equal(styleProps.get('--line'), GLASS_THEME_PRESETS.midnight.line)
  assert.equal(styleProps.get('--dsh-l2-bg'), GLASS_THEME_PRESETS.midnight.l2Bg)
  assert.equal(styleProps.get('--dsh-l3-surface'), GLASS_THEME_PRESETS.midnight.l3Surface)
  assert.equal(baseStyleEl.attrs['data-glass-preset'], 'midnight')
  assert.equal(elementsById.get('dsh-persona-glass-theme-live'), undefined, '热切换应复用统一 CSS 变量而非动态创建无 nonce <style>')

  // Prototype-chain keys ("constructor", "toString", "__proto__") must NEVER be accepted as valid presets
  for (const protoKey of ['constructor', 'toString', '__proto__', 'valueOf']) {
    onMsg({
      source: parentWin,
      origin: 'http://127.0.0.1:3000',
      data: { type: 'dsh-persona-prefs', glassPreset: protoKey },
    })
    assert.equal(docEl.dataset.dshGlassPreset, 'midnight', `原型链键名 ${protoKey} 不得污染当前玻璃预设`)
    assert.equal(styleProps.get('--dsh-l2-bg'), GLASS_THEME_PRESETS.midnight.l2Bg)
  }
})

test('v0.20.0: 全插件视图（首页/顶栏/待办页/文档中心/统计页/预览抽屉/侧栏/设置抽屉）共享 5 套预设并在设置中带色块实时预览切换', async () => {
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  const dictMatch = clientSrc.match(/(?:const|var) dictionaries = (\{[\s\S]*?\n    \});?\s*\n\s*\/\/ === 3\. Styles ===/)
  const dictionaries = vm.runInNewContext(`(${dictMatch[1]})`)
  assert.deepEqual(Object.keys(dictionaries.zh).sort(), Object.keys(dictionaries.en).sort())

  let currentLang = 'zh'
  const t = (k) => dictionaries[currentLang][k] ?? k

  let storedRoute = '/__todos__'
  let serverGlassPreset = 'smoky'

  const mockFetch = async (urlStr, init = {}) => {
    const url = String(urlStr)
    const method = (init.method || 'GET').toUpperCase()
    const body = init.body ? JSON.parse(String(init.body)) : null
    if (url.startsWith('/api/dsh-persona-panel/settings')) {
      if (method === 'POST' && body?.glassPreset) {
        serverGlassPreset = body.glassPreset
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          version: '0.20.0',
          settings: {
            personaUrl: '',
            allowRemote: false,
            proxyPort: 18661,
            proxyPortMax: 18680,
            allowedRoots: [],
            extraBlockedPatterns: [],
            maxTextBytes: 1048576,
            maxImageBytes: 10485760,
            autoLanding: true,
            autoHidePersonaSectionsWhenOffline: true,
            hidePersonaPixel: false,
            quotasRefreshIntervalMs: 120000,
            staleSessionArchiveDays: 3,
            glassPreset: serverGlassPreset,
            homeSections: [
              { id: 'needsYou', enabled: true },
              { id: 'quotas', enabled: true },
              { id: 'todos', enabled: true },
              { id: 'tasks', enabled: true },
              { id: 'docs', enabled: true },
              { id: 'deliveries', enabled: true },
              { id: 'analytics', enabled: true },
            ],
            routes: [
              { id: 'home', path: '/', labelZh: '主会话', labelEn: 'Main', enabled: true, builtin: true },
              { id: 'analytics', path: '/__analytics__', labelZh: '统计', labelEn: 'Stats', enabled: true, builtin: true },
              { id: 'todos', path: '/__todos__', labelZh: '待办', labelEn: 'Todos', enabled: true, builtin: true },
              { id: 'docs', path: '/__docs__', labelZh: '文档', labelEn: 'Docs', enabled: true, builtin: true },
            ],
            customEngines: [],
            erasedEngineIds: [],
          },
          persisted: { glassPreset: serverGlassPreset },
          sources: {},
          lockedByEnv: [],
          engines: { activeEngines: [], customEngines: [], erasedBuiltins: [], erasedIds: [] },
        }),
      }
    }
    if (url.startsWith('/api/dsh-persona-panel/docs')) {
      if (url.includes('path=')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            content: 'Check [Notes](file:///Users/demo/notes.md)\n',
            size: 42,
            mtimeMs: Date.now(),
          }),
        }
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          items: [{ path: '/Users/demo/readme.md', name: 'readme.md', title: 'Readme', exists: true }],
        }),
      }
    }
    if (url.startsWith('/api/dsh-persona-panel/file')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          kind: 'markdown',
          path: '/Users/demo/notes.md',
          name: 'notes.md',
          content: '# Preview Notes\n',
        }),
      }
    }
    if (url.startsWith('/api/dsh-persona-panel/todos')) {
      return {
        ok: true,
        status: 200,
        json: async () => projectTodosPayload({ rawTodos: [], now: Date.now(), timeZone: 'UTC' }),
      }
    }
    return { ok: true, status: 200, json: async () => ({ ok: true, items: [], providers: [], sessions: [], archivedSessions: [] }) }
  }

  const fiberMap = new Map()
  let activeFiber = null
  let hookIdx = 0
  let refIdx = 0
  let effectIdx = 0
  let loadedModule = null

  const getFiber = (key) => {
    let f = fiberMap.get(key)
    if (!f) {
      f = { states: [], refs: [], effects: [] }
      fiberMap.set(key, f)
    }
    return f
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
      const store = activeFiber
      const idx = hookIdx++
      if (!(idx in store.states)) store.states[idx] = typeof init === 'function' ? init() : init
      return [
        store.states[idx],
        (next) => { store.states[idx] = typeof next === 'function' ? next(store.states[idx]) : next },
      ]
    },
    useEffect(fn, deps) {
      const store = activeFiber
      const idx = effectIdx++
      const prev = store.effects[idx]
      const changed = !prev || !deps || !prev.deps || deps.length !== prev.deps.length || deps.some((d, i) => !Object.is(d, prev.deps[i]))
      if (changed) {
        if (prev && typeof prev.cleanup === 'function') { try { prev.cleanup() } catch {} }
        store.effects[idx] = { deps, cleanup: fn() }
      }
    },
    useRef(init) {
      const store = activeFiber
      const idx = refIdx++
      if (!(idx in store.refs)) store.refs[idx] = { current: init }
      return store.refs[idx]
    },
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
  }

  const windowListeners = new Map()
  vm.runInNewContext(clientSrc, {
    window: {
      __ModuleLoader__: { load: (def) => { loadedModule = def } },
      localStorage: {
        getItem: (k) => (k === 'dsh-persona-panel:route' ? storedRoute : null),
        setItem: (k, v) => { if (k === 'dsh-persona-panel:route') storedRoute = v },
      },
      setTimeout: () => 1,
      clearTimeout() {},
      setInterval: () => 1,
      clearInterval() {},
      addEventListener(type, fn) { windowListeners.set(type, fn) },
      removeEventListener() {},
    },
    fetch: mockFetch,
    AbortController,
    URLSearchParams,
    Intl, URL, Date, Math, Number, String, Boolean, Array, Object, Map, Set,
  })

  const loadedPlugin = loadedModule.factory((id) => {
    if (id === 'react') return mockReact
    throw new Error(`Unexpected require: ${id}`)
  })

  const mainSlots = []
  let workspacesComp = null
  loadedPlugin.apply({
    effect() {},
    locale: { register() {}, bind: () => t },
    layout: { selectPanel() {} },
    slots: {
      entries: () => [],
      inject(name, cb) {
        if (name === 'main' || name === 'sidebar.workspaces') cb()
      },
      register(opts, comp) {
        if (opts?.name === 'main') mainSlots.push({ opts, comp })
        if (opts?.name === 'sidebar.workspaces') workspacesComp = comp
        return () => {}
      },
    },
    inject() {},
  })

  const homeComp = mainSlots.find((s) => s.opts?.key === 'home').comp
  const personaComp = mainSlots.find((s) => s.opts?.key === 'persona').comp

  const expand = (node, prefix) => {
    if (!node || typeof node !== 'object') return node
    if (typeof node.type === 'function') {
      const name = node.type.name || 'Anon'
      const key = node.props?.key ? `:${node.props.key}` : ''
      const nextKey = `${prefix}/${name}${key}`
      const prevF = activeFiber, prevH = hookIdx, prevR = refIdx, prevE = effectIdx
      activeFiber = getFiber(nextKey)
      hookIdx = 0; refIdx = 0; effectIdx = 0
      const out = node.type({ ...node.props, children: node.children })
      activeFiber = prevF; hookIdx = prevH; refIdx = prevR; effectIdx = prevE
      return expand(out, nextKey)
    }
    return {
      ...node,
      children: Array.isArray(node.children) ? node.children.map((ch, i) => expand(ch, `${prefix}.${i}`)) : [],
    }
  }
  const collect = (node, pred, acc = []) => {
    if (!node || typeof node !== 'object') return acc
    if (pred(node)) acc.push(node)
    for (const ch of node.children || []) collect(ch, pred, acc)
    return acc
  }
  const textOf = (node) => {
    const walk = (n) => {
      if (typeof n === 'string' || typeof n === 'number') return String(n)
      if (!n || typeof n !== 'object') return ''
      return (n.children || []).map(walk).join(' ')
    }
    return walk(node).replace(/\s+/g, ' ').trim()
  }
  const flush = async () => {
    await new Promise((r) => setImmediate(r))
    await new Promise((r) => setImmediate(r))
  }

  let homeTree = expand(homeComp({}), 'home')
  let personaTree = expand(personaComp({ t }), 'persona')
  let wsTree = expand(workspacesComp({}), 'ws')
  await flush()
  homeTree = expand(homeComp({}), 'home')
  personaTree = expand(personaComp({ t }), 'persona')
  wsTree = expand(workspacesComp({}), 'ws')

  // Initial smoky preset across Home, PersonaPage, TodoProjectionView, and UnifiedWorkspaces
  assert.equal(homeTree.props['data-glass-preset'], 'smoky')
  assert.equal(personaTree.props['data-glass-preset'], 'smoky')
  assert.equal(wsTree.props['data-glass-preset'], 'smoky')
  assert.equal(collect(personaTree, (n) => n.props?.['data-view'] === 'todo-projection')[0].props['data-glass-preset'], 'smoky')

  // Open PluginSettingsModal on Home and inspect all 5 preset options with swatch dots + bilingual names
  const openSettingsBtn = collect(homeTree, (n) => n.props?.['data-action'] === 'open-plugin-settings')[0]
  openSettingsBtn.props.onClick()
  homeTree = expand(homeComp({}), 'home')

  const modal = collect(homeTree, (n) => n.props?.['data-panel'] === 'plugin-settings')[0]
  assert.ok(modal)
  assert.equal(modal.props['data-glass-preset'], 'smoky')
  const presetBtns = collect(modal, (n) => Boolean(n.props?.['data-glass-option']))
  assert.deepEqual(
    presetBtns.map((b) => b.props['data-glass-option']),
    ['smoky', 'clear', 'solid', 'midnight', 'obsidian', 'flat'],
  )
  for (const btn of presetBtns) {
    const id = btn.props['data-glass-option']
    const swatch = collect(btn, (n) => n.props?.className === 'dsh-settings-glass-swatch')[0]
    assert.ok(swatch, `${id} 按钮应包含色块预览点`)
    assert.equal(swatch.props['data-swatch'], id)
  }
  assert.ok(textOf(presetBtns[3]).includes('午夜蓝调') && textOf(presetBtns[3]).includes('Midnight'))
  assert.ok(textOf(presetBtns[4]).includes('暖雾黑曜') && textOf(presetBtns[4]).includes('Obsidian'))

  // Click midnight -> live-previews immediately across Home, PersonaPage, TodoProjectionView, UnifiedWorkspaces & Settings drawer BEFORE saving!
  presetBtns[3].props.onClick()
  homeTree = expand(homeComp({}), 'home')
  personaTree = expand(personaComp({ t }), 'persona')
  wsTree = expand(workspacesComp({}), 'ws')

  assert.equal(homeTree.props['data-glass-preset'], 'midnight', '点击预设应立即实时预览更新首页')
  assert.equal(personaTree.props['data-glass-preset'], 'midnight', '点击预设应立即实时预览更新 Persona 主面板及顶栏')
  assert.equal(wsTree.props['data-glass-preset'], 'midnight', '点击预设应立即实时预览更新侧栏')
  assert.equal(collect(homeTree, (n) => n.props?.['data-panel'] === 'plugin-settings')[0].props['data-glass-preset'], 'midnight')
  assert.equal(collect(personaTree, (n) => n.props?.['data-view'] === 'todo-projection')[0].props['data-glass-preset'], 'midnight')

  // Switch PersonaPage tabs to DocsCenter (/__docs__) and AnalyticsDashboard (/__analytics__) + trigger File Preview drawer
  const docsTab = collect(personaTree, (n) => n.props?.['data-route-id'] === 'docs')[0]
  docsTab.props.onClick()
  personaTree = expand(personaComp({ t }), 'persona')
  await flush()
  personaTree = expand(personaComp({ t }), 'persona')
  await flush()
  personaTree = expand(personaComp({ t }), 'persona')
  const docsCenter = collect(personaTree, (n) => n.props?.['data-panel'] === 'docs-center')[0]
  assert.equal(docsCenter.props['data-glass-preset'], 'midnight', '文档中心应共享实时玻璃预设')
  const mdLink = collect(docsCenter, (n) => n.type === 'a')[0]
  assert.ok(mdLink, '文档中心应渲染本地文件链接')
  mdLink.props.onClick({ preventDefault() {} })
  await flush()
  personaTree = expand(personaComp({ t }), 'persona')
  const previewDrawer = collect(personaTree, (n) => n.props?.className === 'dsh-persona-preview')[0]
  assert.ok(previewDrawer, '应打开右侧文件预览抽屉')
  assert.equal(previewDrawer.props['data-glass-preset'], 'midnight', '右侧文件预览抽屉应共享实时玻璃预设')

  const analyticsTab = collect(personaTree, (n) => n.props?.['data-route-id'] === 'analytics')[0]
  analyticsTab.props.onClick()
  personaTree = expand(personaComp({ t }), 'persona')
  const analyticsRoot = collect(personaTree, (n) => n.props?.className === 'dsh-an-root')[0]
  assert.equal(analyticsRoot.props['data-glass-preset'], 'midnight', '统计页应共享实时玻璃预设')

  // Switch to obsidian and click Save -> persists obsidian cleanly
  const modalMid = collect(homeTree, (n) => n.props?.['data-panel'] === 'plugin-settings')[0]
  const obsidianBtn = collect(modalMid, (n) => n.props?.['data-glass-option'] === 'obsidian')[0]
  obsidianBtn.props.onClick()
  homeTree = expand(homeComp({}), 'home')
  const saveBtn = collect(homeTree, (n) => n.props?.['data-action'] === 'save-settings')[0]
  await saveBtn.props.onClick()
  await flush()
  homeTree = expand(homeComp({}), 'home')
  personaTree = expand(personaComp({ t }), 'persona')
  assert.equal(serverGlassPreset, 'obsidian')
  assert.equal(homeTree.props['data-glass-preset'], 'obsidian')
  assert.equal(personaTree.props['data-glass-preset'], 'obsidian')

  // Preview clear then click Close without saving -> reverts cleanly to saved obsidian!
  const modalSaved = collect(homeTree, (n) => n.props?.['data-panel'] === 'plugin-settings')[0]
  collect(modalSaved, (n) => n.props?.['data-glass-option'] === 'clear')[0].props.onClick()
  homeTree = expand(homeComp({}), 'home')
  assert.equal(homeTree.props['data-glass-preset'], 'clear')
  const closeBtns = collect(homeTree, (n) => n.type === 'button' && textOf(n) === '关闭')
  closeBtns[0].props.onClick()
  homeTree = expand(homeComp({}), 'home')
  personaTree = expand(personaComp({ t }), 'persona')
  assert.equal(homeTree.props['data-glass-preset'], 'obsidian', '未保存关闭设置抽屉应回退到已保存预设')
  assert.equal(personaTree.props['data-glass-preset'], 'obsidian')

  // Verify English locale rendering for 5 presets
  currentLang = 'en'
  collect(homeTree, (n) => n.props?.['data-action'] === 'open-plugin-settings')[0].props.onClick()
  homeTree = expand(homeComp({}), 'home')
  const enModal = collect(homeTree, (n) => n.props?.['data-panel'] === 'plugin-settings')[0]
  assert.ok(textOf(enModal).includes('Midnight Blue'))
  assert.ok(textOf(enModal).includes('Warm Obsidian'))
})

test('v0.20.0: 模型额度卡片 14px 内联 SVG 图标（零外链 CSP 安全）与低余额/低额度/已耗尽/超时语义徽标验证', async () => {
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  const dictMatch = clientSrc.match(/(?:const|var) dictionaries = (\{[\s\S]*?\n    \});?\s*\n\s*\/\/ === 3\. Styles ===/)
  const dictionaries = vm.runInNewContext(`(${dictMatch[1]})`)

  const createRender = (lang) => {
    let loadedModule = null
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
      useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
      useEffect() {},
      useRef: (init) => ({ current: init }),
      useCallback: (fn) => fn,
      useMemo: (fn) => fn(),
    }
    vm.runInNewContext(clientSrc, {
      window: {
        __ModuleLoader__: { load: (def) => { loadedModule = def } },
        localStorage: { getItem: () => null, setItem() {} },
        setTimeout: () => 1,
        clearTimeout() {},
        setInterval: () => 1,
        clearInterval() {},
        addEventListener() {},
        removeEventListener() {},
      },
      Intl, URL, URLSearchParams, Date, Math, Number, String, Boolean, Array, Object, Map, Set,
    })
    const loadedPlugin = loadedModule.factory((id) => {
      if (id === 'react') return mockReact
      throw new Error(`Unexpected require: ${id}`)
    })
    const widgets = []
    const t = (k) => dictionaries[lang][k] ?? k
    loadedPlugin.apply({
      effect() {},
      locale: { register() {}, bind: () => t },
      layout: { selectPanel() {} },
      slots: { entries: () => [], inject() {}, register: () => () => {} },
      inject(deps, cb) {
        if (deps.includes('homeWidgets')) {
          cb({
            get: () => ({ register: (spec) => { widgets.push(spec); return () => {} } }),
            effect: (fn) => fn(),
          })
        }
      },
    })
    const expand = (node) => {
      if (!node || typeof node !== 'object') return node
      if (typeof node.type === 'function') return expand(node.type({ ...node.props, children: node.children }))
      return { ...node, children: Array.isArray(node.children) ? node.children.map(expand) : [] }
    }
    const widget = widgets.find((w) => w.typeId === 'dsh-persona-panel:command-center')
    return (preview) => expand(widget.Content({ preview }))
  }

  const collect = (node, pred, acc = []) => {
    if (!node || typeof node !== 'object') return acc
    if (pred(node)) acc.push(node)
    for (const ch of node.children || []) collect(ch, pred, acc)
    return acc
  }
  const textOf = (node) => {
    const walk = (n) => {
      if (typeof n === 'string' || typeof n === 'number') return String(n)
      if (!n || typeof n !== 'object') return ''
      return (n.children || []).map(walk).join(' ')
    }
    return walk(node).replace(/\s+/g, ' ').trim()
  }

  const now = Date.now()
  const sampleQuotas = {
    ok: true,
    generatedAt: now,
    anyAvailable: true,
    providers: [
      {
        id: 'antigravity',
        provider: 'antigravity',
        available: true,
        windows: [
          { group: 'Gemini Models', id: 'five-hour', remainingPercent: 0, resetsAt: new Date(now + 3600_000).toISOString() },
        ],
      },
      {
        id: 'codex',
        provider: 'codex',
        available: true,
        plan: 'pro',
        windows: [
          { id: 'primary', remainingPercent: 14, windowDurationMins: 300, resetsAt: Math.floor((now + 3600_000) / 1000) },
        ],
      },
      {
        id: 'dsh',
        provider: 'dsh',
        kind: 'money',
        available: true,
        currency: 'CNY',
        total: 3.09,
        toppedUp: 3.09,
        granted: 0,
      },
      {
        id: 'openrouter',
        provider: 'openrouter',
        label: 'OpenRouter',
        accentColor: '#f472b6',
        kind: 'money',
        available: false,
        reason: 'timeout',
      },
    ],
  }

  const treeZh = createRender('zh')({ quotas: sampleQuotas, settings: { glassPreset: 'invalid-fallback-test' } })
  assert.equal(treeZh.props['data-glass-preset'], 'smoky', '客户端遇到未知预设值应安全回退 smoky')

  const quotaSec = collect(treeZh, (n) => n.props?.['data-module'] === 'provider-quotas')[0]
  const cards = collect(quotaSec, (n) => n.type === 'article' && String(n.props?.className || '').includes('dsh-home-quota-card'))
  assert.equal(cards.length, 4)

  // Verify zero external <img> URLs inside quota cards (strict Electron CSP compliance) & 14px inline SVG icons
  assert.equal(collect(quotaSec, (n) => n.type === 'img').length, 0, '额度卡片严禁引用外部 img URL')
  const expectedProviderIcons = ['antigravity', 'codex', 'dsh', 'custom']
  cards.forEach((card, idx) => {
    const svg = collect(card, (n) => n.type === 'svg' && Boolean(n.props?.['data-icon-provider']))[0]
    assert.ok(svg, `卡片 ${idx} 应包含内联品牌 SVG 图标`)
    assert.equal(svg.props['data-icon-provider'], expectedProviderIcons[idx])
    assert.equal(svg.props.width, 14)
    assert.equal(svg.props.height, 14)
  })

  // 1. Antigravity 0% -> exhausted status badge + icon
  const agyExhausted = collect(cards[0], (n) => n.props?.['data-status-badge'] === 'exhausted')[0]
  assert.ok(agyExhausted && textOf(agyExhausted).includes('已耗尽'))
  assert.equal(collect(agyExhausted, (n) => n.props?.['data-status-icon'] === 'exhausted').length, 1)

  // 2. Codex 14% -> low-quota status badge + PRO badge
  const codexLow = collect(cards[1], (n) => n.props?.['data-status-badge'] === 'low-quota')[0]
  assert.ok(codexLow && textOf(codexLow).includes('低额度'))
  assert.equal(collect(codexLow, (n) => n.props?.['data-status-icon'] === 'low').length, 1)
  assert.ok(textOf(cards[1]).includes('PRO'))

  // 3. DeepSeek ¥3.09 (< 5) -> data-tone="low" + clear "低余额" semantic badge with warning micro-icon!
  assert.equal(cards[2].props['data-tone'], 'low')
  const dshLowBalance = collect(cards[2], (n) => n.props?.['data-status-badge'] === 'low-balance')[0]
  assert.ok(dshLowBalance, 'DeepSeek 余额 < 5 时必须在右上角明确展示低余额语义徽标')
  assert.ok(textOf(dshLowBalance).includes('低余额'))
  assert.equal(collect(dshLowBalance, (n) => n.props?.['data-status-icon'] === 'low').length, 1)
  assert.ok(textOf(cards[2]).includes('¥3.09'))

  // 4. OpenRouter timeout -> top-right timeout badge + single-line prompt with timeout clock SVG icon
  const timeoutBadge = collect(cards[3], (n) => n.props?.['data-status-badge'] === 'timeout')[0]
  assert.ok(timeoutBadge && textOf(timeoutBadge).includes('超时'))
  const emptyPrompt = collect(cards[3], (n) => n.props?.className === 'dsh-home-quota-empty')[0]
  assert.equal(emptyPrompt.props['data-empty-reason'], 'timeout')
  assert.equal(collect(emptyPrompt, (n) => n.props?.['data-status-icon'] === 'timeout').length, 1)
  assert.ok(textOf(emptyPrompt).includes('查询超时，稍后重试'))

  // 5. English locale check for semantic badges
  const treeEn = createRender('en')({ quotas: sampleQuotas })
  const enCards = collect(treeEn, (n) => n.type === 'article' && String(n.props?.className || '').includes('dsh-home-quota-card'))
  assert.ok(textOf(enCards[0]).includes('Exhausted'))
  assert.ok(textOf(enCards[1]).includes('Low'))
  assert.ok(textOf(enCards[2]).includes('Low balance'))
  assert.ok(textOf(enCards[3]).includes('Timeout'))
})
