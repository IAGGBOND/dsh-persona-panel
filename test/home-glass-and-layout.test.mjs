import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import vm from 'node:vm'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'

import plugin, {
  DEFAULT_HOME_SECTIONS,
  DOCS_PATH,
  TODOS_PATH,
  clearSettingsCache,
  getEffectiveSettingsState,
  mergeSettingsLayers,
  projectTodosPayload,
  validateSettingsPatch,
} from '../index.mjs'

const ROOT_DIR = path.resolve(process.cwd())

function extractCssBlock(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 'm')
  const m = css.match(re)
  return m ? m[1] : ''
}

test('unified plugin-wide glass preset CSS variables: 五套和谐磨砂预设（smoky/clear/solid/midnight/obsidian）与全插件视图统一材质层次', async () => {
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')

  // 1. Unified CSS variables defined for all 5 presets (smoky / clear / solid / midnight / obsidian)
  const smokyVars = extractCssBlock(clientSrc, '[data-glass-preset="smoky"]')
  const clearVars = extractCssBlock(clientSrc, '[data-glass-preset="clear"]')
  const solidVars = extractCssBlock(clientSrc, '[data-glass-preset="solid"]')
  const midnightVars = extractCssBlock(clientSrc, '[data-glass-preset="midnight"]')
  const obsidianVars = extractCssBlock(clientSrc, '[data-glass-preset="obsidian"]')

  for (const [name, block] of [
    ['smoky', smokyVars],
    ['clear', clearVars],
    ['solid', solidVars],
    ['midnight', midnightVars],
    ['obsidian', obsidianVars],
  ]) {
    for (const cssVar of [
      '--dsh-glass-scrim',
      '--dsh-glass-bg',
      '--dsh-glass-bar-bg',
      '--dsh-glass-drawer-bg',
      '--dsh-glass-sub-bg',
      '--dsh-glass-sub-hover-bg',
      '--dsh-glass-border',
      '--dsh-glass-sub-border',
      '--dsh-glass-highlight',
      '--dsh-glass-blur',
      '--dsh-glass-sat',
    ]) {
      assert.ok(block.includes(`${cssVar}:`), `${name} 预设应定义统一 CSS 变量 ${cssVar}`)
    }
  }

  assert.match(smokyVars, /--dsh-glass-scrim:\s*rgba\(8,\s*10,\s*16,\s*0\.22\)/)
  assert.match(smokyVars, /--dsh-glass-bg:\s*rgba\(14,\s*17,\s*24,\s*0\.58\)/)
  assert.match(clearVars, /--dsh-glass-bg:\s*rgba\(14,\s*17,\s*24,\s*0\.54\)/)
  assert.match(clearVars, /--dsh-glass-blur:\s*14px/)
  assert.match(solidVars, /--dsh-glass-bg:\s*rgba\(14,\s*17,\s*24,\s*0\.80?\)/)
  assert.match(solidVars, /--dsh-glass-blur:\s*12px/)
  assert.match(midnightVars, /--dsh-glass-bg:\s*rgba\(12,\s*20,\s*34,\s*0\.60?\)/, 'midnight 应为深海冷蓝灰磨砂')
  assert.match(midnightVars, /--dsh-glass-border:\s*rgba\(148,\s*197,\s*255,\s*0\.16\)/, 'midnight 应带冰蓝微光边')
  assert.match(obsidianVars, /--dsh-glass-bg:\s*rgba\(22,\s*19,\s*17,\s*0\.62\)/, 'obsidian 应为偏暖炭黑低蓝光磨砂')
  assert.match(obsidianVars, /--dsh-glass-border:\s*rgba\(245,\s*228,\s*210,\s*0\.13\)/, 'obsidian 应带暖灰微光边')

  // 2. All plugin views (home, topbar, telemetry bar, preview drawer, todos, docs, analytics, settings drawer) consume unified CSS variables
  const shellDefault = extractCssBlock(clientSrc, '.dsh-home-shell')
  const glassBase = extractCssBlock(clientSrc, '.dsh-home-glass')
  assert.match(shellDefault, /background:\s*var\(--dsh-glass-scrim/)
  assert.ok(!glassBase.includes('rgba(255, 255, 255, 0.06)'), '默认 .dsh-home-glass 不得回退发白的 rgba(255,255,255,0.06)')
  assert.match(glassBase, /background:\s*var\(--dsh-glass-bg/)
  assert.match(glassBase, /backdrop-filter:\s*blur\(var\(--dsh-glass-blur/)

  for (const surfaceSelector of [
    '.dsh-persona-panel-bar',
    '.dsh-persona-telemetry',
    '.dsh-persona-preview',
    '.dsh-an-root',
    '.dsh-docs-sidebar',
    '.dsh-docs-reader',
    '.dsh-todos-glass',
    '.dsh-settings-drawer',
  ]) {
    const block = extractCssBlock(clientSrc, surfaceSelector)
    assert.match(block, /var\(--dsh-glass-(?:bg|bar-bg|drawer-bg)/, `${surfaceSelector} 应接入统一玻璃背景 CSS 变量`)
    assert.match(block, /blur\(var\(--dsh-glass-blur/, `${surfaceSelector} 应接入统一模糊度 CSS 变量`)
  }

  // 3. Recessed dark inner sub-cards consume --dsh-glass-sub-bg & --dsh-glass-sub-border + converged low-balance quota card tint
  for (const subSelector of [
    '.dsh-home-quota-card',
    '.dsh-home-task-row',
    '.dsh-home-todo-row',
    '.dsh-home-doc-row',
    '.dsh-home-delivery-row',
    '.dsh-home-needs-card',
  ]) {
    const block = extractCssBlock(clientSrc, subSelector)
    assert.match(
      block,
      /background:\s*var\(--dsh-glass-sub-bg/,
      `${subSelector} 应接入统一微凹陷子卡片变量 --dsh-glass-sub-bg`,
    )
    assert.match(
      block,
      /var\(--dsh-glass-sub-border/,
      `${subSelector} 应接入统一低对比子边框变量 --dsh-glass-sub-border`,
    )
  }

  const quotaLowCard = extractCssBlock(clientSrc, '.dsh-home-quota-card[data-tone="low"]')
  assert.ok(!quotaLowCard.includes('rgba(245, 158, 11, 0.12)'), '低余额卡片不得再使用发黄突兀的 0.12 琥珀底色')
  assert.match(quotaLowCard, /var\(--dsh-glass-sub-bg/, '低余额卡片应保持当前深色玻璃基底和谐统一')
  assert.match(quotaLowCard, /border-color:\s*rgba\(251,\s*191,\s*36,\s*0\.24\)/, '低余额卡片应采用克制柔和琥珀描边')

  const quotaEmpty = extractCssBlock(clientSrc, '.dsh-home-quota-empty')
  assert.match(quotaEmpty, /min-height:\s*28px/, '额度空态/超时态应保持紧凑单行高度')
})

test('homeSections backward compatibility & exact route contract: 老配置无损补齐 todos/docs 且服务端零非法 :id 动态路由', async () => {
  // 1. Default 7 home sections order
  assert.deepEqual(
    DEFAULT_HOME_SECTIONS.map((s) => s.id),
    ['needsYou', 'quotas', 'todos', 'tasks', 'docs', 'deliveries', 'analytics'],
  )

  // 2. Legacy 5-section persisted settings.json automatically inserts todos (before tasks) & docs (after tasks)
  //    without losing existing enabled/disabled flags or custom ordering
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-home-compat-'))
  try {
    const settingsFile = path.join(tmpDir, 'settings.json')
    await writeFile(
      settingsFile,
      JSON.stringify({
        glassPreset: 'smoky',
        homeSections: [
          { id: 'quotas', enabled: true },
          { id: 'needsYou', enabled: false },
          { id: 'tasks', enabled: true },
          { id: 'deliveries', enabled: false },
          { id: 'analytics', enabled: true },
        ],
      }),
      'utf8',
    )
    clearSettingsCache()
    const state = await getEffectiveSettingsState({ settingsFile, env: {} })
    assert.deepEqual(state.settings.homeSections, [
      { id: 'quotas', enabled: true },
      { id: 'needsYou', enabled: false },
      { id: 'todos', enabled: true },
      { id: 'tasks', enabled: true },
      { id: 'docs', enabled: true },
      { id: 'deliveries', enabled: false },
      { id: 'analytics', enabled: true },
    ])

    // Object map legacy format also supported cleanly
    const patchCheck = validateSettingsPatch({
      homeSections: {
        quotas: true,
        tasks: false,
        analytics: false,
      },
    })
    assert.equal(patchCheck.ok, true)
    assert.equal(patchCheck.values.homeSections.find((s) => s.id === 'tasks').enabled, false)
    assert.equal(patchCheck.values.homeSections.find((s) => s.id === 'todos').enabled, true)
    assert.equal(patchCheck.values.homeSections.find((s) => s.id === 'docs').enabled, true)

    const mergedCustomOrder = mergeSettingsLayers({
      persisted: {
        homeSections: [
          { id: 'deliveries', enabled: true },
          { id: 'quotas', enabled: false },
          { id: 'tasks', enabled: true },
          { id: 'needsYou', enabled: true },
          { id: 'analytics', enabled: false },
        ],
      },
      env: {},
    })
    assert.deepEqual(mergedCustomOrder.settings.homeSections, [
      { id: 'deliveries', enabled: true },
      { id: 'quotas', enabled: false },
      { id: 'todos', enabled: true },
      { id: 'tasks', enabled: true },
      { id: 'docs', enabled: true },
      { id: 'needsYou', enabled: true },
      { id: 'analytics', enabled: false },
    ])
  } finally {
    clearSettingsCache()
    await rm(tmpDir, { recursive: true, force: true })
  }

  // 3. Exact server route contract: zero `:param` or `*` dynamic segments across ALL registered plugin routes
  const registeredRoutes = []
  const cleanups = []
  const registerEffect = (fn) => {
    const dispose = fn()
    if (typeof dispose === 'function') cleanups.push(dispose)
  }
  plugin.apply({
    effect: registerEffect,
    inject(_deps, cb) {
      cb({
        effect: registerEffect,
        get(name) {
          if (name === 'connection') {
            return {
              fetch: {
                register(cfg) {
                  registeredRoutes.push(cfg.path)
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
    assert.ok(registeredRoutes.includes(TODOS_PATH))
    assert.ok(registeredRoutes.includes(DOCS_PATH))
    for (const routePath of registeredRoutes) {
      assert.ok(routePath.startsWith('/api/dsh-persona-panel/'), `路由前缀必须受控: ${routePath}`)
      assert.ok(!routePath.includes(':') && !routePath.includes('*'), `严禁注册含 :id 或通配符的非法服务端路由: ${routePath}`)
    }
  } finally {
    for (const dispose of cleanups.reverse()) {
      try {
        dispose()
      } catch {}
    }
  }
})

test('home layout VDOM: 空拍板极薄绿色清零条 vs 有拍板高亮横幅、HubTools 默认折叠抽屉、双栏主工作区与双语设置项', async () => {
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  const dictMatch = clientSrc.match(/(?:const|var) dictionaries = (\{[\s\S]*?\n    \});?\s*\n\s*\/\/ === 3\. Styles ===/)
  assert.ok(dictMatch)
  const dictionaries = vm.runInNewContext(`(${dictMatch[1]})`)
  assert.deepEqual(Object.keys(dictionaries.zh).sort(), Object.keys(dictionaries.en).sort(), '中英词典键必须严格对称')

  const createPreviewHarness = (lang) => {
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
        localStorage: { getItem: () => null, setItem: () => {} },
        setTimeout: () => 1,
        clearTimeout: () => {},
        setInterval: () => 1,
        clearInterval: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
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
    const homeWidget = widgets.find((w) => w.typeId === 'dsh-persona-panel:command-center')
    return (preview) => expand(homeWidget.Content({ preview }))
  }

  const collect = (node, pred, acc = []) => {
    if (!node || typeof node !== 'object') return acc
    if (pred(node)) acc.push(node)
    for (const ch of node.children || []) collect(ch, pred, acc)
    return acc
  }
  const textOf = (node) => {
    const raw = (n) => {
      if (typeof n === 'string' || typeof n === 'number') return String(n)
      if (!n || typeof n !== 'object') return ''
      return (n.children || []).map(raw).join(' ')
    }
    return raw(node).replace(/\s+/g, ' ').trim()
  }

  const renderZh = createPreviewHarness('zh')
  const renderEn = createPreviewHarness('en')

  // 1. needsYou === 0 -> collapses to slim single-line green clear bar, HubTools collapsed by default
  const cleanTree = renderZh({
    data: {
      stale: false,
      needsYou: [],
      activeTasks: [{ id: 't1', title: '长任务一', project: 'demo', status: 'working', stage: 'dev', progress: 50, source: 'agy', route: '/tasks/t1', updatedAt: Date.now() }],
      recentDeliveries: [{ id: 'd1', title: '交付一', summary: '完成', route: '/tasks/d1', doneAt: Date.now() }],
      health: {
        online: true,
        proxyOnline: true,
        latencyMs: 9,
        onlineMachines: 1,
        totalMachines: 1,
        capabilities: ['tasks_contracts_v1', 'module.personal-todos'],
        activeEngines: { persona: 1, agy: 1 },
      },
    },
  })

  // Verify default 7 section order: needsYou -> quotas -> todos -> tasks -> docs -> deliveries -> analytics
  const sectionOrder = collect(cleanTree, (n) => Boolean(n.props?.['data-section-id'])).map((n) => n.props['data-section-id'])
  assert.deepEqual(sectionOrder, ['needsYou', 'quotas', 'todos', 'tasks', 'docs', 'deliveries', 'analytics'])

  // Verify slim clear bar when needsYou === 0
  const needsSlim = collect(cleanTree, (n) => n.props?.['data-section-id'] === 'needsYou')[0]
  assert.equal(needsSlim.props['data-clean'], 'true')
  assert.equal(needsSlim.props['data-alert'], 'false')
  assert.ok(String(needsSlim.props.className).includes('dsh-home-needs-slim'))
  assert.ok(textOf(needsSlim).includes('需要你拍板 · 全部已清零'))
  assert.equal(collect(needsSlim, (n) => n.props?.className === 'dsh-home-empty-clean').length, 0, '0 待拍板时不得再撑出大空盒')

  // Verify HubTools collapsed by default
  const hubToggle = collect(cleanTree, (n) => n.props?.['data-action'] === 'toggle-hub-tools')[0]
  assert.ok(hubToggle, '顶栏应渲染轻量 Hub 快捷入口折叠胶囊')
  assert.equal(hubToggle.props['aria-expanded'], false)
  assert.equal(collect(cleanTree, (n) => n.props?.['data-panel'] === 'hub-tools-drawer').length, 0, '默认不展开占整行的 HubTools')
  assert.equal(collect(cleanTree, (n) => n.props?.['data-module'] === 'hub-tools').length, 0)

  // Verify HubTools expanded when hubToolsOpen=true
  const expandedHubTree = renderZh({
    hubToolsOpen: true,
    data: {
      stale: false,
      needsYou: [
        { id: 'n1', kind: 'interaction', title: '确认生产合并', summary: 'PR #88', route: '/inbox', updatedAt: Date.now() },
      ],
      activeTasks: [],
      recentDeliveries: [],
      health: {
        online: true,
        proxyOnline: true,
        capabilities: ['tasks_contracts_v1', 'module.personal-todos'],
        activeEngines: { persona: 1 },
      },
    },
  })
  const needsBanner = collect(expandedHubTree, (n) => n.props?.['data-section-id'] === 'needsYou')[0]
  assert.equal(needsBanner.props['data-alert'], 'true')
  assert.equal(needsBanner.props['data-clean'], 'false')
  assert.ok(String(needsBanner.props.className).includes('dsh-home-needs-banner'))
  assert.ok(textOf(needsBanner).includes('确认生产合并'))
  assert.equal(collect(expandedHubTree, (n) => n.props?.['data-panel'] === 'hub-tools-drawer').length, 1)
  assert.equal(collect(expandedHubTree, (n) => n.props?.['data-module'] === 'hub-tools').length, 1)

  // Verify 2-column main workspace pairing: left column has todos, right column has tasks (top) + docs (bottom)
  const mainCols = collect(cleanTree, (n) => n.props?.['data-layout'] === 'main-workspace')[0]
  assert.ok(mainCols, '应存在双栏主工作区容器')
  const leftCol = collect(mainCols, (n) => n.props?.className === 'dsh-home-left-col')[0]
  const rightCol = collect(mainCols, (n) => n.props?.className === 'dsh-home-right-col')[0]
  assert.deepEqual(
    collect(leftCol, (n) => Boolean(n.props?.['data-section-id'])).map((n) => n.props['data-section-id']),
    ['todos'],
  )
  assert.deepEqual(
    collect(rightCol, (n) => Boolean(n.props?.['data-section-id'])).map((n) => n.props['data-section-id']),
    ['tasks', 'docs'],
  )

  // Verify PluginSettingsModal lists all 7 home sections in both Chinese and English
  const settingsEn = renderEn({ settingsOpen: true })
  const modalEn = collect(settingsEn, (n) => n.props?.['data-panel'] === 'plugin-settings')[0]
  const modalRows = collect(modalEn, (n) => Boolean(n.props?.['data-home-section-row'])).map((n) => n.props['data-home-section-row'])
  assert.deepEqual(modalRows, ['needsYou', 'quotas', 'todos', 'tasks', 'docs', 'deliveries', 'analytics'])
  assert.ok(textOf(modalEn).includes('Daily Todos') && textOf(modalEn).includes('Favorite Docs'))
})

test('home interactive integration: 首页每日待办（快录/勾选/撤销/顺延/AI态跳转/离线降级）+ 常用文档点击直达 DocsCenter 打开对应文档', async () => {
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  const dictMatch = clientSrc.match(/(?:const|var) dictionaries = (\{[\s\S]*?\n    \});?\s*\n\s*\/\/ === 3\. Styles ===/)
  const dictionaries = vm.runInNewContext(`(${dictMatch[1]})`)
  const t = (k) => dictionaries.zh[k] ?? k

  const now = Date.parse('2026-12-29T15:00:00+08:00')
  let todosOffline = false
  const backendTodos = [
    {
      id: 'todo_ddl_overdue',
      title: '核验桌面端毛玻璃对比度',
      project: 'dsh-persona-panel',
      due_at: '2026-12-28T08:00:00Z',
      due_date: '',
      done_at: null,
      priority: 'high',
      updated_at: '2026-12-28T07:00:00Z',
    },
    ...Array.from({ length: 6 }, (_, idx) => ({
      id: `todo_proj_${idx + 1}`,
      title: `重点项目任务 #${idx + 1}`,
      project: '核心重构',
      done_at: null,
      phase: idx === 0 ? 'working' : 'open',
      agents: idx === 0 ? [{ machine_id: 'mac', session_id: 'sess_agy_99', agent: 'agy' }] : [],
      updated_at: new Date(now - idx * 60_000).toISOString(),
    })),
    {
      id: 'todo_done_morning',
      title: '早上已归档事项',
      project: 'dsh-persona-panel',
      done_at: '2026-12-29T02:30:00Z',
      done_by: 'agent',
      result_report: { summary: '自动构建验证通过' },
    },
  ]

  const favoriteDocs = Array.from({ length: 6 }, (_, idx) => ({
    path: `/Users/demo/.persona/assistant/doc-${idx + 1}.md`,
    name: `doc-${idx + 1}.md`,
    title: `收藏文档 ${idx + 1}`,
    exists: idx !== 2, // doc-3 missing badge verification
    size: 512,
    mtimeMs: now - (idx + 1) * 300_000,
  }))

  const docContents = new Map(
    favoriteDocs.map((d, idx) => [d.path, `# ${d.title}\n\n这是第 ${idx + 1} 篇收藏文档的正文内容。\n`]),
  )

  const buildTodoSnap = () => {
    if (todosOffline) {
      return projectTodosPayload({
        rawTodos: [],
        now,
        timeZone: 'Asia/Shanghai',
        degraded: true,
        degradedReason: 'offline',
        health: { online: false, authenticated: true, status: 'offline', baseUrl: 'http://127.0.0.1:18660' },
      })
    }
    return projectTodosPayload({
      rawTodos: backendTodos,
      rawSessions: [{ machine_id: 'mac', session_id: 'sess_agy_99', agent: 'agy', status: 'working' }],
      sessionsAvailable: true,
      now,
      timeZone: 'Asia/Shanghai',
      tasksKernel: true,
    })
  }

  const fetchCalls = []
  const selectedPanels = []
  const savedRoutes = []
  let currentStoredRoute = '/'

  const mockFetch = async (urlStr, init = {}) => {
    const url = String(urlStr)
    const method = (init.method || 'GET').toUpperCase()
    const body = init.body ? JSON.parse(String(init.body)) : null
    fetchCalls.push({ url, method, body })

    if (url.startsWith('/api/dsh-persona-panel/attention')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          stale: false,
          needsYou: [],
          activeTasks: [],
          recentDeliveries: [],
          health: {
            online: true,
            proxyOnline: true,
            latencyMs: 8,
            onlineMachines: 1,
            totalMachines: 1,
            capabilities: ['tasks_contracts_v1', 'module.personal-todos'],
            activeEngines: { persona: 1, agy: 1 },
          },
        }),
      }
    }
    if (url.startsWith('/api/dsh-persona-panel/quotas')) {
      if (url.includes('hub=1')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            tasksOpen: 7,
            needsYou: 0,
            personalOpen: 2,
            launchers: [{ engine: 'agy', modelCount: 4, peakUsed: 35 }],
          }),
        }
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, generatedAt: now, providers: [], anyAvailable: false }),
      }
    }
    if (url.startsWith('/api/dsh-persona-panel/todos')) {
      if (method === 'GET') {
        return { ok: true, status: 200, json: async () => buildTodoSnap() }
      }
      if (method === 'POST') {
        if (body.action === 'create') {
          backendTodos.unshift({
            id: 'todo_quick_home',
            title: body.title,
            due_date: body.dueDate || '',
            due_at: null,
            done_at: null,
            item_type: 'personal',
            updated_at: '2026-12-29T07:10:00Z',
          })
          return { ok: true, status: 200, json: async () => ({ ok: true, action: 'create', todoId: 'todo_quick_home', snapshot: buildTodoSnap() }) }
        }
        if (body.action === 'toggle') {
          const item = backendTodos.find((x) => x.id === body.id)
          item.done_at = body.done ? '2026-12-29T07:12:00Z' : null
          return { ok: true, status: 200, json: async () => ({ ok: true, action: 'toggle', todoId: body.id, done: body.done, snapshot: buildTodoSnap() }) }
        }
        if (body.action === 'snooze') {
          const item = backendTodos.find((x) => x.id === body.id)
          item.due_at = null
          item.due_date = body.preset === 'today' ? '2026-12-29' : '2026-12-30'
          return { ok: true, status: 200, json: async () => ({ ok: true, action: 'snooze', todoId: body.id, dueDate: item.due_date, snapshot: buildTodoSnap() }) }
        }
        if (body.action === 'setDue') {
          const item = backendTodos.find((x) => x.id === body.id)
          item.due_at = body.dueAt || null
          item.due_date = body.dueDate || ''
          return { ok: true, status: 200, json: async () => ({ ok: true, action: 'setDue', todoId: body.id, dueAt: item.due_at || '', dueDate: item.due_date, snapshot: buildTodoSnap() }) }
        }
      }
    }
    if (url.startsWith('/api/dsh-persona-panel/docs')) {
      const parsed = new URL(url, 'http://127.0.0.1:3000')
      const docPath = parsed.searchParams.get('path')
      if (docPath) {
        const found = favoriteDocs.find((d) => d.path === docPath)
        if (!found || !found.exists) {
          return { ok: false, status: 404, json: async () => ({ ok: false, status: 404, error: '文件不存在' }) }
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            item: found,
            content: docContents.get(docPath) || '',
            mtimeMs: found.mtimeMs,
            size: found.size,
          }),
        }
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, items: favoriteDocs, isDefault: false }),
      }
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }) }
  }

  // Fiber-keyed React hook harness so conditional child mounts (like HubTools / DocsCenter) never shift sibling hook slots
  const fiberMap = new Map()
  let currentRoot = 'home'
  let currentFiberKey = 'home'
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
      if (!(idx in store.states)) {
        store.states[idx] = typeof init === 'function' ? init() : init
      }
      const setter = (next) => {
        store.states[idx] = typeof next === 'function' ? next(store.states[idx]) : next
      }
      return [store.states[idx], setter]
    },
    useEffect(fn, deps) {
      const store = activeFiber
      const idx = effectIdx++
      const prev = store.effects[idx]
      const changed =
        !prev ||
        !deps ||
        !prev.deps ||
        deps.length !== prev.deps.length ||
        deps.some((d, i) => !Object.is(d, prev.deps[i]))
      if (changed) {
        if (prev && typeof prev.cleanup === 'function') {
          try { prev.cleanup() } catch {}
        }
        const cleanup = fn()
        store.effects[idx] = { deps, cleanup }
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

  vm.runInNewContext(clientSrc, {
    window: {
      __ModuleLoader__: { load: (def) => { loadedModule = def } },
      localStorage: {
        getItem: (k) => (k === 'dsh-persona-panel:route' ? currentStoredRoute : null),
        setItem: (k, v) => {
          if (k === 'dsh-persona-panel:route') {
            currentStoredRoute = v
            savedRoutes.push(v)
          }
        },
      },
      setTimeout: () => 1,
      clearTimeout: () => {},
      setInterval: () => 1,
      clearInterval: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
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
  loadedPlugin.apply({
    effect() {},
    locale: { register() {}, bind: () => t },
    layout: {
      selectPanel(panelId) {
        selectedPanels.push(panelId)
      },
    },
    slots: {
      entries: () => [],
      inject(name, cb) {
        if (name === 'main') cb()
      },
      register(opts, comp) {
        if (opts?.name === 'main') mainSlots.push({ opts, comp })
        return () => {}
      },
    },
    inject() {},
  })

  const homeComp = mainSlots.find((s) => s.opts?.key === 'home').comp
  const personaComp = mainSlots.find((s) => s.opts?.key === 'persona').comp

  const expand = (node, pathPrefix = currentRoot) => {
    if (!node || typeof node !== 'object') return node
    if (typeof node.type === 'function') {
      const compName = node.type.name || 'Anon'
      const compKey = node.props?.key ? `:${node.props.key}` : ''
      const nextFiberKey = `${pathPrefix}/${compName}${compKey}`
      const prevKey = currentFiberKey
      const prevFiber = activeFiber
      const prevH = hookIdx
      const prevR = refIdx
      const prevE = effectIdx
      currentFiberKey = nextFiberKey
      activeFiber = getFiber(nextFiberKey)
      hookIdx = 0
      refIdx = 0
      effectIdx = 0
      const rendered = node.type({ ...node.props, children: node.children })
      currentFiberKey = prevKey
      activeFiber = prevFiber
      hookIdx = prevH
      refIdx = prevR
      effectIdx = prevE
      return expand(rendered, nextFiberKey)
    }
    return {
      ...node,
      children: Array.isArray(node.children)
        ? node.children.map((ch, idx) => expand(ch, `${pathPrefix}.${idx}`))
        : [],
    }
  }
  const collect = (node, pred, acc = []) => {
    if (!node || typeof node !== 'object') return acc
    if (pred(node)) acc.push(node)
    for (const ch of node.children || []) collect(ch, pred, acc)
    return acc
  }
  const textOf = (node) => {
    const raw = (n) => {
      if (typeof n === 'string' || typeof n === 'number') return String(n)
      if (!n || typeof n !== 'object') return ''
      return (n.children || []).map(raw).join(' ')
    }
    return raw(node).replace(/\s+/g, ' ').trim()
  }
  const flushAsync = async () => {
    await new Promise((r) => setImmediate(r))
    await new Promise((r) => setImmediate(r))
  }

  const renderHome = () => {
    currentRoot = 'home'
    return expand(homeComp({}), 'home')
  }

  const renderPersona = () => {
    currentRoot = 'persona'
    return expand(personaComp({ t }), 'persona')
  }

  // Initial mount of Home & PersonaPage (in background)
  renderHome()
  renderPersona()
  await flushAsync()
  let homeTree = renderHome()
  renderPersona()
  await flushAsync()
  homeTree = renderHome()

  // 1. Collapsible HubTools interaction: collapsed initially -> click to expand -> query Hub overview
  const hubToggleBtn = collect(homeTree, (n) => n.props?.['data-action'] === 'toggle-hub-tools')[0]
  assert.ok(hubToggleBtn, '实时在线态顶栏应显示 Hub 快捷入口折叠按钮')
  assert.equal(hubToggleBtn.props['aria-expanded'], false)
  hubToggleBtn.props.onClick()
  homeTree = renderHome()
  const hubDrawer = collect(homeTree, (n) => n.props?.['data-panel'] === 'hub-tools-drawer')[0]
  assert.ok(hubDrawer, '点击后应展开 HubTools 抽屉')
  const hubRefreshBtn = collect(hubDrawer, (n) => n.type === 'button' && textOf(n).includes('查询 Hub 概览'))[0]
  await hubRefreshBtn.props.onClick()
  await flushAsync()
  homeTree = renderHome()
  assert.ok(textOf(homeTree).includes('AGY # 1 · 4 / 35%'), '展开后的 HubTools 应完整保留查询 Hub 概览能力')

  // 2. HomeTodosCard: verify counts, featured truncation (5 of 6 project todos + expand more), quick create, snooze + undo, toggle + undo, AI jump
  const todosCard = collect(homeTree, (n) => n.props?.['data-module'] === 'home-todos')[0]
  assert.ok(todosCard)
  assert.ok(textOf(todosCard).includes('逾期 1'))
  assert.ok(textOf(todosCard).includes('进行中 7'))
  assert.ok(textOf(todosCard).includes('今日完成 1'))

  // Project todos truncated to 5 by default, expand shows 6th
  const projGroupBefore = collect(todosCard, (n) => n.props?.['data-home-todo-group'] === 'projects')[0]
  assert.equal(collect(projGroupBefore, (n) => n.props?.className === 'dsh-home-todo-row').length, 5)
  const expandProjBtn = collect(projGroupBefore, (n) => n.props?.['data-action'] === 'toggle-home-project-todos')[0]
  assert.ok(textOf(expandProjBtn).includes('(+1)'))
  expandProjBtn.props.onClick()
  homeTree = renderHome()
  const projGroupAfter = collect(homeTree, (n) => n.props?.['data-home-todo-group'] === 'projects')[0]
  assert.equal(collect(projGroupAfter, (n) => n.props?.className === 'dsh-home-todo-row').length, 6)

  // Quick one-line create on Home with "Today" due toggle
  const dueTodayToggle = collect(homeTree, (n) => n.props?.['data-action'] === 'home-todo-due-today')[0]
  dueTodayToggle.props.onClick()
  homeTree = renderHome()
  const quickInput = collect(homeTree, (n) => n.props?.['data-role'] === 'home-todo-input')[0]
  quickInput.props.onChange({ target: { value: '首页一句话快录测试项' } })
  homeTree = renderHome()
  const quickForm = collect(homeTree, (n) => n.props?.['data-module'] === 'home-todo-quick-add')[0]
  await quickForm.props.onSubmit({ preventDefault() {} })
  await flushAsync()
  homeTree = renderHome()
  assert.ok(textOf(homeTree).includes('首页一句话快录测试项'))
  const lastCreateCall = fetchCalls.filter((c) => c.method === 'POST' && c.url.startsWith(TODOS_PATH)).at(-1)
  assert.equal(lastCreateCall.body.action, 'create')
  assert.equal(lastCreateCall.body.dueDate, '2026-12-29')

  // Snooze overdue DDL item on Home -> inline Undo bar -> Undo restores exact dueAt
  const overdueRow = collect(homeTree, (n) => n.props?.['data-todo-id'] === 'todo_ddl_overdue')[0]
  assert.equal(overdueRow.props['data-overdue'], 'true')
  const snoozeBtn = collect(overdueRow, (n) => n.props?.['data-action'] === 'home-snooze-todo')[0]
  await snoozeBtn.props.onClick()
  await flushAsync()
  homeTree = renderHome()
  const undoBar = collect(homeTree, (n) => n.props?.['data-panel'] === 'home-todo-undo')[0]
  assert.ok(undoBar, '首页待办顺延后应显示内嵌撤销条')
  const undoBtn = collect(undoBar, (n) => n.props?.['data-action'] === 'home-undo-todo')[0]
  await undoBtn.props.onClick()
  await flushAsync()
  const lastUndoSnooze = fetchCalls.filter((c) => c.method === 'POST' && c.url.startsWith(TODOS_PATH)).at(-1)
  assert.equal(lastUndoSnooze.body.action, 'setDue')
  assert.equal(lastUndoSnooze.body.dueAt, '2026-12-28T08:00:00Z')

  // Toggle checkbox on Home -> sinks into "今日已完成 N 项" collapsible footer -> expand footer -> Undo reopens
  homeTree = renderHome()
  const rowToComplete = collect(homeTree, (n) => n.props?.['data-todo-id'] === 'todo_ddl_overdue')[0]
  const rowCheckbox = collect(rowToComplete, (n) => n.props?.['data-action'] === 'home-toggle-todo')[0]
  await rowCheckbox.props.onChange()
  await flushAsync()
  homeTree = renderHome()
  const doneToggleBtn = collect(homeTree, (n) => n.props?.['data-action'] === 'toggle-home-completed-today')[0]
  assert.ok(textOf(doneToggleBtn).includes('今日已完成 2 项'))
  assert.equal(doneToggleBtn.props['aria-expanded'], false, '底部今日已完成摘要默认应保持折叠')
  doneToggleBtn.props.onClick()
  homeTree = renderHome()
  const doneList = collect(homeTree, (n) => n.props?.['data-role'] === 'home-completed-today-list')[0]
  assert.ok(doneList && textOf(doneList).includes('核验桌面端毛玻璃对比度'))
  const undoToggleBtn = collect(homeTree, (n) => n.props?.['data-action'] === 'home-undo-todo')[0]
  await undoToggleBtn.props.onClick()
  await flushAsync()
  homeTree = renderHome()
  assert.equal(backendTodos.find((x) => x.id === 'todo_ddl_overdue').done_at, null)

  // Click AI working badge on Home -> jumps straight to active session route
  const workingRow = collect(homeTree, (n) => n.props?.['data-todo-id'] === 'todo_proj_1')[0]
  const agentJumpBtn = collect(workingRow, (n) => n.props?.['data-action'] === 'home-jump-agent')[0]
  agentJumpBtn.props.onClick()
  assert.equal(savedRoutes.at(-1), '/s/mac/sess_agy_99')
  assert.equal(selectedPanels.at(-1), 'persona')

  // Click "完整待办 ↗" -> jumps to /__todos__
  const openFullTodosBtn = collect(homeTree, (n) => n.props?.['data-action'] === 'open-full-todos')[0]
  openFullTodosBtn.props.onClick()
  assert.equal(savedRoutes.at(-1), '/__todos__')

  // 3. HomeDocsCard: preserves order, shows first 5 + expand more, shows missing badge & shortened ~/ path,
  //    and clicking a doc navigates to /__docs__?path=... and auto-opens that exact document in DocsCenter!
  const docsCard = collect(homeTree, (n) => n.props?.['data-module'] === 'home-docs')[0]
  assert.ok(docsCard, '右栏下应渲染常用文档卡片')
  const docRowsBefore = collect(docsCard, (n) => n.props?.['data-action'] === 'open-home-doc')
  assert.equal(docRowsBefore.length, 5, '常用文档默认应展示前 5 篇')
  assert.deepEqual(
    docRowsBefore.map((r) => r.props['data-doc-path']),
    favoriteDocs.slice(0, 5).map((d) => d.path),
    '常用文档顺序应严格遵循文档中心保存的顺序',
  )
  assert.ok(textOf(docRowsBefore[0]).includes('~/.persona/assistant/doc-1.md'), '应展示精简 ~/ 路径')
  assert.ok(textOf(docRowsBefore[2]).includes('不存在'), '缺失文件应展示缺失态徽标')

  const expandDocsBtn = collect(docsCard, (n) => n.props?.['data-action'] === 'toggle-home-docs')[0]
  expandDocsBtn.props.onClick()
  homeTree = renderHome()
  const docRowsAfter = collect(homeTree, (n) => n.props?.['data-action'] === 'open-home-doc')
  assert.equal(docRowsAfter.length, 6, '点击展开更多后应展示全部 6 篇收藏文档')

  // Click 4th document (doc-4.md) on Home -> PersonaPage switches to /__docs__?path=... and DocsCenter selects & loads doc-4.md!
  const targetDocPath = '/Users/demo/.persona/assistant/doc-4.md'
  const fourthDocBtn = docRowsAfter.find((r) => r.props['data-doc-path'] === targetDocPath)
  fourthDocBtn.props.onClick()
  assert.equal(savedRoutes.at(-1), `/__docs__?path=${encodeURIComponent(targetDocPath)}`)
  assert.equal(selectedPanels.at(-1), 'persona')

  let personaTree = renderPersona()
  await flushAsync()
  personaTree = renderPersona()
  await flushAsync()
  personaTree = renderPersona()

  const docsTabBtn = collect(personaTree, (n) => n.props?.className === 'dsh-persona-panel-tab' && n.props?.['data-route-id'] === 'docs')[0]
  assert.equal(docsTabBtn.props['aria-pressed'], true, '带 ?path= 参数直达文档时顶部「文档」标签必须保持激活高亮')

  const activeDocItems = collect(personaTree, (n) => n.props?.className === 'dsh-docs-item' && n.props?.['data-active'] === 'true')
  assert.equal(activeDocItems.length, 1)
  assert.ok(textOf(activeDocItems[0]).includes('收藏文档 4'))
  assert.ok(textOf(personaTree).includes('这是第 4 篇收藏文档的正文内容。'), 'DocsCenter 应自动选中并加载所点击的目标文档正文')

  // Click "全部文档 ↗" on Home -> navigates cleanly to /__docs__
  const openAllDocsBtn = collect(homeTree, (n) => n.props?.['data-action'] === 'open-all-docs')[0]
  openAllDocsBtn.props.onClick()
  assert.equal(savedRoutes.at(-1), '/__docs__')

  // 4. Persona offline graceful degradation inside HomeTodosCard when autoHidePersonaSectionsWhenOffline is false
  todosOffline = true
  backendTodos.length = 0
  const manualRefreshTodosBtn = collect(homeTree, (n) => n.props?.['data-action'] === 'home-refresh-todos')[0]
  manualRefreshTodosBtn.props.onClick()
  await flushAsync()
  homeTree = renderHome()
  const degradedTodoNode = collect(homeTree, (n) => n.props?.['data-degraded-status'] === 'offline')[0]
  assert.ok(degradedTodoNode, 'Persona 离线且无缓存时首页每日待办卡片应优雅降级展示提示而不崩溃')
  assert.ok(textOf(degradedTodoNode).includes('未连接到本地 Persona 待办服务'))
})
