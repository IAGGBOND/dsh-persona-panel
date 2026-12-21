import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import vm from 'node:vm'
import { readFile } from 'node:fs/promises'
import { build as esbuild } from 'esbuild'

const ROOT_DIR = path.resolve(process.cwd())
const DAY_MS = 86_400_000

function makeJsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function collect(node, pred, out = []) {
  if (!node || typeof node !== 'object') return out
  if (pred(node)) out.push(node)
  if (Array.isArray(node.children)) {
    for (const c of node.children) collect(c, pred, out)
  }
  return out
}

function textOf(node) {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node === 'object') return textOf(node.children)
  return ''
}

async function importClientUtils() {
  const result = await esbuild({
    entryPoints: [path.join(ROOT_DIR, 'src/client/utils.ts')],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    write: false,
  })
  const code = result.outputFiles[0].text
  const dataUrl = `data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}`
  return import(dataUrl)
}

function createClientHarness(clientSrc, { fetchImpl, dshSessions = [] }) {
  let loadedModule = null
  const listeners = new Map()
  let hookIdx = 0
  const states = {}
  const effects = []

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
      const idx = hookIdx++
      if (!(idx in states)) {
        states[idx] = typeof init === 'function' ? init() : init
      }
      const setState = (next) => {
        states[idx] = typeof next === 'function' ? next(states[idx]) : next
      }
      return [states[idx], setState]
    },
    useEffect(fn) {
      effects.push(fn)
    },
    useRef(init) {
      const idx = hookIdx++
      if (!(idx in states)) states[idx] = { current: init }
      return states[idx]
    },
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
      addEventListener: (ev, fn) => {
        if (!listeners.has(ev)) listeners.set(ev, new Set())
        listeners.get(ev).add(fn)
      },
      removeEventListener: (ev, fn) => {
        listeners.get(ev)?.delete(fn)
      },
    },
    fetch: fetchImpl,
    URL, Date, Math, Number, String, Boolean, Array, Object, Map, Set,
  })

  const plugin = loadedModule.factory((id) => {
    if (id === 'react') return mockReact
    throw new Error(`Unexpected require: ${id}`)
  })

  let sidebarComp = null
  let homeComp = null
  const locales = {}
  const openedExternal = []
  const openedDsh = []

  plugin.apply({
    effect(fn) {
      try { fn() } catch {}
    },
    locale: {
      register(ns, dict) {
        locales[ns] = dict
      },
      bind: (ns) => (k) => locales[ns]?.zh?.[k] ?? k,
    },
    layout: { selectPanel() {} },
    sessions: {
      list: () => dshSessions,
      open: (id) => openedDsh.push(id),
    },
    slots: {
      entries: () => [],
      inject(name, cb) {
        if (name === 'sidebar.workspaces') cb()
        if (name === 'main') cb()
      },
      register(opts, comp) {
        if (opts?.name === 'sidebar.workspaces') sidebarComp = comp
        if (opts?.name === 'main' && opts?.key !== 'persona-panel') homeComp = comp
        return () => {}
      },
    },
    inject(name, cb) {
      if (name === 'session' && typeof cb === 'function') {
        cb({
          list: () => dshSessions,
          open: (id) => openedDsh.push(id),
        })
      }
    },
  })

  const expand = (node) => {
    if (!node || typeof node !== 'object') return node
    if (typeof node.type === 'function') return expand(node.type({ ...node.props, children: node.children }))
    return { ...node, children: Array.isArray(node.children) ? node.children.map(expand) : [] }
  }

  const renderComponent = (comp, props = {}) => {
    hookIdx = 0
    effects.length = 0
    return expand(comp(props))
  }

  const flushEffects = async () => {
    const batch = effects.splice(0)
    for (const eff of batch) eff()
    await new Promise((r) => setTimeout(r, 25))
  }

  const dispatchKey = (key) => {
    const set = listeners.get('keydown')
    if (!set) return
    for (const fn of [...set]) {
      fn({ key, stopPropagation() {} })
    }
  }

  return {
    sidebarComp,
    homeComp,
    locales,
    openedExternal,
    openedDsh,
    renderComponent,
    flushEffects,
    dispatchKey,
  }
}

test('buildQuickChatSessions: 纳入未归档 DSH 快问与 Persona 散问助手对话，排除噪声/主对话/已展示长任务并按活跃时间倒序', async () => {
  const { buildQuickChatSessions } = await importClientUtils()

  const dshList = [
    { key: 'dsh:1', id: '1', source: 'dsh', title: '本地快问 A', workspace: 'notes', updatedAt: 200, archived: false },
    { key: 'dsh:2', id: '2', source: 'dsh', title: '已归档本地快问', workspace: 'notes', updatedAt: 900, archived: true },
  ]
  const extList = [
    { key: 'codex:m1:a1', id: 'a1', source: 'codex', assistant: true, title: '随便问个 Rust 报错', workspace: 'rust-lab', route: '/persona/a1', updatedAt: 500, archived: false },
    { key: 'agy:m1:a2', id: 'a2', source: 'agy', assistant: true, title: '偶尔聊聊架构思路', workspace: 'arch', route: '/persona/a2', updatedAt: 100, archived: false },
    { key: 'codex:m1:arch', id: 'arch', source: 'codex', assistant: true, title: '已归档助手对话', workspace: 'arch', route: '/persona/arch', updatedAt: 800, archived: true },
    { key: 'codex:m1:agent1', id: 'agent1', source: 'codex', assistant: false, title: '普通 Agent 任务', workspace: 'repo', route: '/s/m1/agent1', updatedAt: 700, archived: false },
    { key: 'persona:main', id: 'main', source: 'codex', assistant: true, title: 'Persona', workspace: 'home', route: '/', updatedAt: 999, archived: false },
    { key: 'codex:m1:main2', id: 'main-alias', source: 'codex', assistant: true, title: 'Persona', workspace: 'home', route: '/persona/main', updatedAt: 998, archived: false },
    { key: 'codex:m1:sup', id: 'sup', source: 'codex', assistant: true, internalAssistant: true, title: '后台督办', workspace: 'sys', route: '/persona/sup', updatedAt: 950, archived: false },
    { key: 'codex:m1:sub', id: 'sub', source: 'codex', assistant: true, isSubagent: true, title: '子代理探索', workspace: 'sys', route: '/persona/sub', updatedAt: 940, archived: false },
    { key: 'codex:m1:in-active', id: 'in-active', source: 'codex', assistant: true, title: '已在长任务展示的助手对话', workspace: 'repo', route: '/persona/in-active', updatedAt: 600, archived: false },
  ]
  const activeTasks = [
    { id: 'task-1', route: '/persona/in-active', status: 'working' },
  ]

  const all = buildQuickChatSessions(dshList, extList, activeTasks, '')
  assert.deepEqual(
    all.map((item) => item.id),
    ['a1', '1', 'a2'],
    '应按 updatedAt 倒序仅保留未归档 DSH 快问与符合条件的 Persona 散问助手对话',
  )

  const filteredByTitle = buildQuickChatSessions(dshList, extList, activeTasks, 'rust')
  assert.deepEqual(filteredByTitle.map((item) => item.id), ['a1'], '应支持按标题搜索过滤')

  const filteredByWorkspace = buildQuickChatSessions(dshList, extList, activeTasks, 'arch')
  assert.deepEqual(filteredByWorkspace.map((item) => item.id), ['a2'], '应支持按工作区搜索过滤')
})

test('UnifiedWorkspaces: 快问区渲染 Persona 散问助手且隐藏升级按钮，侧栏批量归档先 dryRun 预览再二次确认', async () => {
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  const now = Date.now()
  const archiveCalls = []
  let previewMode = 'matched'

  const staleCandidates = Array.from({ length: 10 }, (_, idx) => ({
    id: `stale-${idx + 1}`,
    machineId: 'm1',
    title: `超期会话标题 ${idx + 1}`,
    status: 'done',
    updatedAt: now - (5 + idx) * DAY_MS,
    assistant: idx >= 7, // 7 Agent + 3 助手
  }))

  const fetchImpl = async (url, init = {}) => {
    const u = String(url)
    if (u.includes('/api/dsh-persona-panel/sessions')) {
      return makeJsonResponse({
        machineId: 'm1',
        sessions: [
          { id: 'quick-assistant', machineId: 'm1', source: 'codex', assistant: true, title: '散问：排查 Docker 镜像', cwd: '/tmp/lab', workspace: 'lab', status: 'done', updatedAt: now - 1000, route: '/persona/quick-assistant' },
          { id: 'main', machineId: 'm1', source: 'codex', assistant: true, title: 'Persona', cwd: '', workspace: '', status: 'idle', updatedAt: now - 500, route: '/' },
          { id: 'sup-1', machineId: 'm1', source: 'codex', assistant: true, internalAssistant: true, title: '后台督办', cwd: '', workspace: '', status: 'working', updatedAt: now - 300, route: '/persona/sup-1' },
          { id: 'stale-old', machineId: 'm1', source: 'codex', assistant: false, title: '超期旧任务', cwd: '/repo/a', workspace: 'a', status: 'done', updatedAt: now - 6 * DAY_MS, route: '/s/m1/stale-old' },
        ],
        archivedSessions: [],
        online: true,
        authenticated: true,
      })
    }
    if (u.includes('/api/dsh-persona-panel/attention')) {
      return makeJsonResponse({
        ok: true,
        stale: false,
        mainWorking: false,
        needsYou: [],
        activeTasks: [],
        recentDeliveries: [],
        health: { online: true, status: 'online' },
      })
    }
    if (u.includes('/api/dsh-persona-panel/settings')) {
      return makeJsonResponse({
        ok: true,
        settings: { staleSessionArchiveDays: 3 },
        persisted: {},
        sources: {},
        lockedByEnv: [],
      })
    }
    if (u.includes('/api/dsh-persona-panel/archive')) {
      const body = JSON.parse(String(init.body || '{}'))
      archiveCalls.push(body)
      if (body.dryRun === true) {
        if (previewMode === 'empty') {
          return makeJsonResponse({ ok: true, days: body.days || 3, matchedCount: 0, archivedCount: 0, candidates: [] })
        }
        return makeJsonResponse({
          ok: true,
          days: body.days || 3,
          matchedCount: staleCandidates.length,
          archivedCount: 0,
          candidates: staleCandidates,
        })
      }
      return makeJsonResponse({
        ok: true,
        days: body.days || 3,
        matchedCount: staleCandidates.length,
        archivedCount: staleCandidates.length,
      })
    }
    return makeJsonResponse({ ok: true })
  }

  const harness = createClientHarness(clientSrc, { fetchImpl })
  assert.ok(harness.sidebarComp, '应注册 sidebar.workspaces 组件')

  // 校验中英文快问文案
  const zhDict = harness.locales.personaPanel?.zh || {}
  const enDict = harness.locales.personaPanel?.en || {}
  assert.ok(zhDict['att.secQuick'].includes('临时对话'), '中文快问标题应反映快问/临时对话')
  assert.ok(enDict['att.secQuick'].includes('Temporary Chats'), '英文快问标题应反映 Temporary Chats')

  // 首次渲染并触发拉取
  harness.renderComponent(harness.sidebarComp)
  await harness.flushEffects()
  let tree = harness.renderComponent(harness.sidebarComp)

  // 1) 快问区包含 Persona 散问助手对话，不含主对话与后台督办，且不渲染升级按钮
  const quickSection = collect(tree, (n) => n.props?.['data-section'] === 'quick-chat')[0]
  assert.ok(quickSection, '应渲染 quick-chat 区块')
  const quickText = textOf(quickSection)
  assert.ok(quickText.includes('散问：排查 Docker 镜像'), '快问区应显示未归档 Persona 散问助手对话')
  assert.ok(!quickText.includes('后台督办'), '快问区不得包含后台督办')
  const promoteBtns = collect(quickSection, (n) => n.props?.['data-tone'] === 'promote')
  assert.equal(promoteBtns.length, 0, 'Persona 散问助手行不得显示升级为 Persona 长任务按钮')

  // 2) 空预览（matchedCount === 0）：点击 ⌫ 只发 dryRun: true，不弹确认框
  const tick = () => new Promise((r) => setTimeout(r, 25))
  previewMode = 'empty'
  const staleBtn = collect(tree, (n) => n.props?.['data-action'] === 'archive-stale-sessions')[0]
  assert.ok(staleBtn, '应渲染侧栏批量归档按钮')
  staleBtn.props.onClick()
  await tick()
  tree = harness.renderComponent(harness.sidebarComp)
  assert.equal(archiveCalls.length, 1)
  assert.equal(archiveCalls[0].dryRun, true)
  assert.equal(collect(tree, (n) => n.props?.['data-modal'] === 'archive-stale-confirm').length, 0, '无命中条目时不应弹出确认框')

  // 3) 有命中条目（10 条：7 Agent + 3 助手）：点击 ⌫ 先预览并弹出确认框
  previewMode = 'matched'
  collect(tree, (n) => n.props?.['data-action'] === 'archive-stale-sessions')[0].props.onClick()
  await tick()
  tree = harness.renderComponent(harness.sidebarComp)
  await harness.flushEffects()

  const modal = collect(tree, (n) => n.props?.['data-modal'] === 'archive-stale-confirm')[0]
  assert.ok(modal, '有命中条目时应弹出归档确认弹窗')
  const modalText = textOf(modal)
  assert.ok(modalText.includes('3 天'), '弹窗应展示超期阈值天数')
  assert.ok(modalText.includes('10 条') && modalText.includes('Agent 会话 7 条') && modalText.includes('助手对话 3 条'), '弹窗应展示总条数及 Agent/助手分类计数')
  assert.ok(modalText.includes('超期会话标题 1') && modalText.includes('超期会话标题 8'), '弹窗应展示前 8 条标题预览')
  assert.ok(!modalText.includes('超期会话标题 9'), '弹窗列表最多展示 8 条标题')
  assert.ok(modalText.includes('等共 10 条'), '超出 8 条时应展示等共 N 条')
  assert.ok(modalText.includes('归档可随时恢复'), '弹窗应提示可随时恢复且不删除历史记录')

  // 4) 点击取消：关闭弹窗且不发起真实归档请求
  const cancelBtn = collect(modal, (n) => n.props?.['data-action'] === 'cancel-archive-stale')[0]
  cancelBtn.props.onClick()
  tree = harness.renderComponent(harness.sidebarComp)
  assert.equal(collect(tree, (n) => n.props?.['data-modal'] === 'archive-stale-confirm').length, 0, '点击取消应关闭弹窗')
  assert.equal(archiveCalls.length, 2, '取消后不应发起真实归档请求')

  // 5) 再次预览并用 ESC 关闭：同样不发起真实归档
  collect(tree, (n) => n.props?.['data-action'] === 'archive-stale-sessions')[0].props.onClick()
  await tick()
  tree = harness.renderComponent(harness.sidebarComp)
  await harness.flushEffects()
  assert.equal(collect(tree, (n) => n.props?.['data-modal'] === 'archive-stale-confirm').length, 1)
  harness.dispatchKey('Escape')
  tree = harness.renderComponent(harness.sidebarComp)
  assert.equal(collect(tree, (n) => n.props?.['data-modal'] === 'archive-stale-confirm').length, 0, '按 ESC 应关闭确认弹窗')
  assert.equal(archiveCalls.length, 3, 'ESC 关闭后不应发起真实归档请求')

  // 6) 再次预览并点击确认归档：发起不带 dryRun 的真实归档请求
  collect(tree, (n) => n.props?.['data-action'] === 'archive-stale-sessions')[0].props.onClick()
  await tick()
  tree = harness.renderComponent(harness.sidebarComp)
  const confirmBtn = collect(tree, (n) => n.props?.['data-action'] === 'confirm-archive-stale')[0]
  assert.ok(confirmBtn, '应渲染确认归档按钮')
  confirmBtn.props.onClick()
  await tick()
  assert.equal(archiveCalls.length, 5)
  assert.equal(archiveCalls[3].dryRun, true)
  assert.equal(archiveCalls[4].action, 'archiveStale')
  assert.equal(archiveCalls[4].dryRun, undefined, '确认归档请求不应携带 dryRun')
  assert.equal(archiveCalls[4].days, 3)
})

test('PluginSettingsModal & 后端路由: 设置页立即归档先 dryRun 预览再弹窗确认，服务端正确透传 dryRun', async () => {
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  const indexSrc = await readFile(path.join(ROOT_DIR, 'src/index.ts'), 'utf8')
  assert.match(indexSrc, /const dryRun = body\?\.dryRun === true/)
  assert.match(indexSrc, /archiveStalePersonaSessions\(\{[\s\S]*dryRun,/)

  const archiveCalls = []
  const fetchImpl = async (url, init = {}) => {
    const u = String(url)
    if (u.includes('/api/dsh-persona-panel/settings')) {
      return makeJsonResponse({
        ok: true,
        settings: { staleSessionArchiveDays: 7 },
        persisted: {},
        sources: {},
        lockedByEnv: [],
      })
    }
    if (u.includes('/api/dsh-persona-panel/archive')) {
      const body = JSON.parse(String(init.body || '{}'))
      archiveCalls.push(body)
      if (body.dryRun === true) {
        return makeJsonResponse({
          ok: true,
          days: body.days || 7,
          matchedCount: 2,
          archivedCount: 0,
          candidates: [
            { id: 'c1', title: '旧 Agent 任务', assistant: false },
            { id: 'c2', title: '旧助手咨询', assistant: true },
          ],
        })
      }
      return makeJsonResponse({ ok: true, days: body.days || 7, matchedCount: 2, archivedCount: 2 })
    }
    return makeJsonResponse({ ok: true, online: true, health: { online: true }, needsYou: [], activeTasks: [], recentDeliveries: [], sessions: [] })
  }

  const harness = createClientHarness(clientSrc, { fetchImpl })
  assert.ok(harness.homeComp, '应注册 home 组件')

  harness.renderComponent(harness.homeComp)
  await harness.flushEffects()
  let tree = harness.renderComponent(harness.homeComp)

  // 打开插件设置抽屉
  const tick = () => new Promise((r) => setTimeout(r, 25))
  const openSettingsBtn = collect(tree, (n) => n.props?.['data-action'] === 'open-plugin-settings')[0]
  assert.ok(openSettingsBtn, '首页应包含打开插件设置按钮')
  openSettingsBtn.props.onClick()
  tree = harness.renderComponent(harness.homeComp)
  await harness.flushEffects()
  tree = harness.renderComponent(harness.homeComp)

  const archiveNowBtn = collect(tree, (n) => n.props?.['data-action'] === 'archive-stale-sessions')[0]
  assert.ok(archiveNowBtn, '设置抽屉应包含立即归档超期旧会话按钮')

  // 点击立即归档 -> 先 dryRun: true 并弹窗
  archiveNowBtn.props.onClick()
  await tick()
  tree = harness.renderComponent(harness.homeComp)
  assert.equal(archiveCalls.length, 1)
  assert.equal(archiveCalls[0].dryRun, true)
  assert.equal(archiveCalls[0].days, 7)

  const modal = collect(tree, (n) => n.props?.['data-modal'] === 'archive-stale-confirm')[0]
  assert.ok(modal, '设置页点击立即归档后应弹出确认弹窗')
  const modalText = textOf(modal)
  assert.ok(modalText.includes('7 天') && modalText.includes('Agent 会话 1 条') && modalText.includes('助手对话 1 条'))

  // 点遮罩关闭 -> 不执行归档
  modal.props.onClick({ stopPropagation() {} })
  tree = harness.renderComponent(harness.homeComp)
  assert.equal(collect(tree, (n) => n.props?.['data-modal'] === 'archive-stale-confirm').length, 0)
  assert.equal(archiveCalls.length, 1, '点遮罩关闭后不应发起真实归档')

  // 再次点击并确认归档 -> 发起真实归档请求
  collect(tree, (n) => n.props?.['data-action'] === 'archive-stale-sessions')[0].props.onClick()
  await tick()
  tree = harness.renderComponent(harness.homeComp)
  collect(tree, (n) => n.props?.['data-action'] === 'confirm-archive-stale')[0].props.onClick()
  await tick()
  assert.equal(archiveCalls.length, 3)
  assert.equal(archiveCalls[1].dryRun, true)
  assert.equal(archiveCalls[2].action, 'archiveStale')
  assert.equal(archiveCalls[2].dryRun, undefined)
  assert.equal(archiveCalls[2].days, 7)
})
