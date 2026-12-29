import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import vm from 'node:vm'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'

import {
  PLUGIN_VERSION,
  SETTINGS_PATH,
  apply,
  buildCrossEngineAnalytics,
  buildDarkBootScript,
  buildGlassThemeInject,
  classifySource,
  clearAnalyticsCache,
  clearSettingsCache,
  createEngineRegistry,
  getEffectiveSettingsState,
  getGlassThemeVars,
  handleSettingsMutation,
  injectGlassThemeHtml,
  isSensitivePath,
  mergeSettingsLayers,
  readLocalPersonaConfig,
  resetDefaultEngineRegistry,
  setPluginConfig,
  validateSettingsPatch,
} from '../index.mjs'

const ROOT_DIR = path.resolve(process.cwd())

test('v0.14.0: 版本号 0.14.0 一致性与 README.md 配置化/EngineRegistry 文档核验', async () => {
  const pkg = JSON.parse(await readFile(path.join(ROOT_DIR, 'package.json'), 'utf8'))
  assert.equal(pkg.version, PLUGIN_VERSION)
  assert.match(PLUGIN_VERSION, /^\d+\.\d+\.\d+$/)
  assert.equal(SETTINGS_PATH, '/api/dsh-persona-panel/settings')

  const readme = await readFile(path.join(ROOT_DIR, 'README.md'), 'utf8')
  assert.ok(readme.includes('v0.14.0'))
  assert.ok(readme.includes('settings.json'))
  assert.ok(readme.includes('/api/dsh-persona-panel/settings'))
  assert.ok(readme.includes('EngineRegistry'))
  assert.ok(readme.includes('DSH_PERSONA_SETTINGS_FILE'))
  assert.ok(readme.includes('DSH_PERSONA_GLASS_PRESET'))
  assert.ok(readme.includes('DSH_PERSONA_EXTRA_BLOCKED_PATTERNS'))
})

test('v0.14.0: settings.mjs 四层合并优先级、非法参数拦截与 extraBlockedPatterns 只增不减内置黑名单', async () => {
  const tmp = await mkdtemp(path.join(tmpdir(), 'dsh-v0140-settings-'))
  const settingsFile = path.join(tmp, 'settings.json')
  try {
    // 1. 四层合并优先级：env > pluginConfig > settings.json > default
    const merged = mergeSettingsLayers({
      persisted: {
        glassPreset: 'clear',
        autoLanding: false,
        quotasRefreshIntervalMs: 60_000,
        proxyPort: 19001,
      },
      pluginConfig: {
        glassPreset: 'solid',
        quotasRefreshIntervalMs: 45_000,
      },
      env: {
        DSH_PERSONA_GLASS_PRESET: 'clear',
        DSH_PERSONA_QUOTAS_REFRESH_MS: '30000',
      },
    })
    assert.equal(merged.settings.glassPreset, 'clear', 'env 应覆盖 pluginConfig 与 file')
    assert.equal(merged.sources.glassPreset, 'env')
    assert.ok(merged.lockedByEnv.includes('glassPreset'))
    assert.equal(merged.settings.quotasRefreshIntervalMs, 30_000)
    assert.equal(merged.sources.quotasRefreshIntervalMs, 'env')
    assert.equal(merged.settings.autoLanding, false, 'file 应覆盖 default')
    assert.equal(merged.sources.autoLanding, 'file')
    assert.equal(merged.settings.proxyPort, 19001)
    assert.equal(merged.sources.proxyPort, 'file')
    assert.equal(merged.settings.allowRemote, false, '未配置项回退 default')
    assert.equal(merged.sources.allowRemote, 'default')

    // pluginConfig 应覆盖 file
    const merged2 = mergeSettingsLayers({
      persisted: { glassPreset: 'clear', autoLanding: false },
      pluginConfig: { glassPreset: 'solid' },
      env: {},
    })
    assert.equal(merged2.settings.glassPreset, 'solid')
    assert.equal(merged2.sources.glassPreset, 'pluginConfig')
    assert.equal(merged2.settings.autoLanding, false)
    assert.equal(merged2.sources.autoLanding, 'file')

    // 2. 非法参数拦截（400）
    const badRouteProtocolRel = validateSettingsPatch({
      routes: [{ id: 'evil', path: '//evil.example.com/x', labelZh: '坏', labelEn: 'Bad', enabled: true }],
    })
    assert.equal(badRouteProtocolRel.ok, false)
    assert.equal(badRouteProtocolRel.status, 400)

    const badRouteJs = validateSettingsPatch({
      routes: [{ id: 'xss', path: 'javascript:alert(1)', labelZh: '坏', labelEn: 'Bad', enabled: true }],
    })
    assert.equal(badRouteJs.ok, false)
    assert.equal(badRouteJs.status, 400)

    const badRootSlash = validateSettingsPatch({ allowedRoots: ['/'] })
    assert.equal(badRootSlash.ok, false)
    assert.equal(badRootSlash.status, 400)

    const badRootHome = validateSettingsPatch({ allowedRoots: ['/Users/fake-home'] }, { homeDir: '/Users/fake-home' })
    assert.equal(badRootHome.ok, false)
    assert.equal(badRootHome.status, 400)

    const badTextLimit = validateSettingsPatch({ maxTextBytes: 1024 })
    assert.equal(badTextLimit.ok, false)

    const badPreset = validateSettingsPatch({ glassPreset: 'neon' })
    assert.equal(badPreset.ok, false)

    const badRefresh = validateSettingsPatch({ quotasRefreshIntervalMs: 500 })
    assert.equal(badRefresh.ok, false)

    // 3. extraBlockedPatterns 只增不减内置高敏黑名单
    const mutRes = await handleSettingsMutation(
      { extraBlockedPatterns: ['internal-secret.txt', '*.secret.json'] },
      { settingsFile, env: {} },
    )
    assert.equal(mutRes.ok, true)
    assert.equal(isSensitivePath('/tmp/work/internal-secret.txt', { settingsFile, env: {} }), true)
    assert.equal(isSensitivePath('/tmp/work/foo.secret.json', { settingsFile, env: {} }), true)
    assert.equal(isSensitivePath('/tmp/work/readme.md', { settingsFile, env: {} }), false)
    // 内置黑名单绝对不被削弱
    assert.equal(isSensitivePath('/tmp/work/.env', { settingsFile, env: {} }), true)
    assert.equal(isSensitivePath('/tmp/work/id_rsa', { settingsFile, env: {} }), true)
    assert.equal(isSensitivePath('/Users/test/.persona/hub.json', { homeDir: '/Users/test', settingsFile, env: {} }), true)

    // 4. personaUrl 非 loopback 在 allowRemote=false 时仍被拦截
    await handleSettingsMutation(
      { personaUrl: 'https://remote.example.com:8443', allowRemote: false },
      { settingsFile, env: {} },
    )
    const cfgBlocked = await readLocalPersonaConfig({
      configPath: path.join(tmp, 'nonexistent-hub.json'),
      settingsFile,
      env: {},
      bypassCache: true,
    })
    assert.equal(cfgBlocked.remoteBlocked, true)

    // 开启 allowRemote=true 后放行
    await handleSettingsMutation({ allowRemote: true }, { settingsFile, env: {} })
    const cfgAllowed = await readLocalPersonaConfig({
      configPath: path.join(tmp, 'nonexistent-hub.json'),
      settingsFile,
      env: {},
      bypassCache: true,
    })
    assert.equal(cfgAllowed.remoteBlocked, false)
    assert.equal(cfgAllowed.baseUrl, 'https://remote.example.com:8443')

    // 5. reset 一键恢复默认
    const resetRes = await handleSettingsMutation({ action: 'reset' }, { settingsFile, env: {} })
    assert.equal(resetRes.ok, true)
    assert.equal(resetRes.settings.glassPreset, 'smoky')
    assert.deepEqual(resetRes.settings.extraBlockedPatterns, [])
  } finally {
    clearSettingsCache()
    setPluginConfig({})
    resetDefaultEngineRegistry()
    await rm(tmp, { recursive: true, force: true })
  }
})

test('v0.14.0: /api/dsh-persona-panel/settings 路由 GET/POST/PUT 同源校验与零密钥泄露', async () => {
  const tmp = await mkdtemp(path.join(tmpdir(), 'dsh-v0140-route-'))
  const settingsFile = path.join(tmp, 'settings.json')
  const prevEnv = process.env.DSH_PERSONA_SETTINGS_FILE
  process.env.DSH_PERSONA_SETTINGS_FILE = settingsFile
  clearSettingsCache()

  const registered = new Map()
  const cleanups = []
  const mockCtx = {
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') cleanups.push(dispose)
    },
    inject(deps, cb) {
      if (deps.includes('connection')) {
        cb({
          get: () => ({
            fetch: {
              register: (spec) => {
                registered.set(spec.path, spec)
                return () => registered.delete(spec.path)
              },
            },
          }),
          effect: (fn) => {
            const dispose = fn()
            if (typeof dispose === 'function') cleanups.push(dispose)
          },
        })
      }
    },
  }

  try {
    apply(mockCtx, { glassPreset: 'solid' })
    const route = registered.get(SETTINGS_PATH)
    assert.ok(route, '应注册 /api/dsh-persona-panel/settings 路由')
    assert.deepEqual(route.methods, ['GET', 'POST', 'PUT'])

    // 跨站 GET 应被拒绝 403
    const crossGet = await route.fetch(
      new Request('http://127.0.0.1:3000/api/dsh-persona-panel/settings', {
        method: 'GET',
        headers: { 'sec-fetch-site': 'cross-site' },
      }),
    )
    assert.equal(crossGet.status, 403)

    // 合法同源 GET 应返回合并配置与来源标记，且不含任何 token/secret
    const okGet = await route.fetch(
      new Request('http://127.0.0.1:3000/api/dsh-persona-panel/settings', {
        method: 'GET',
        headers: { 'sec-fetch-site': 'same-origin' },
      }),
    )
    assert.equal(okGet.status, 200)
    const getText = await okGet.text()
    assert.ok(!getText.includes('"token":') && !getText.includes('DEEPSEEK_API_KEY'), '响应绝不泄露密钥字段')
    const getJson = JSON.parse(getText)
    assert.equal(getJson.ok, true)
    assert.equal(getJson.settings.glassPreset, 'solid')
    assert.equal(getJson.sources.glassPreset, 'pluginConfig')

    // 跨站 POST 应被拒绝 403
    const crossPost = await route.fetch(
      new Request('http://127.0.0.1:3000/api/dsh-persona-panel/settings', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' },
        body: JSON.stringify({ autoLanding: false }),
      }),
    )
    assert.equal(crossPost.status, 403)

    // 合法 PUT 更新持久化配置
    const okPut = await route.fetch(
      new Request('http://127.0.0.1:3000/api/dsh-persona-panel/settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
        body: JSON.stringify({
          autoLanding: false,
          routes: [
            { id: 'home', path: '/', labelZh: '主会话', labelEn: 'Main', enabled: true },
            { id: 'dash', path: '/pages/my-dashboard', labelZh: '我的看板', labelEn: 'My Board', enabled: true },
          ],
        }),
      }),
    )
    assert.equal(okPut.status, 200)
    const putJson = await okPut.json()
    assert.equal(putJson.ok, true)
    assert.equal(putJson.settings.autoLanding, false)
    assert.equal(putJson.settings.routes.length, 2)
    assert.equal(putJson.settings.routes[1].path, '/pages/my-dashboard')

    // 非法 POST 返回 400
    const badPost = await route.fetch(
      new Request('http://127.0.0.1:3000/api/dsh-persona-panel/settings', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
        body: JSON.stringify({ routes: [{ id: 'bad', path: '//evil.com', labelZh: 'x', labelEn: 'x', enabled: true }] }),
      }),
    )
    assert.equal(badPost.status, 400)
  } finally {
    for (const fn of cleanups) {
      try { fn() } catch {}
    }
    if (prevEnv === undefined) delete process.env.DSH_PERSONA_SETTINGS_FILE
    else process.env.DSH_PERSONA_SETTINGS_FILE = prevEnv
    clearSettingsCache()
    setPluginConfig({})
    resetDefaultEngineRegistry()
    await rm(tmp, { recursive: true, force: true })
  }
})

test('v0.14.0: EngineRegistry 内置 pi/omp/cursor/trae、add/erase/restore、未知引擎自动发现与 analytics 动态分桶兼容旧字段', async () => {
  const reg = createEngineRegistry()

  // 1. 内置引擎识别
  assert.equal(reg.classifySource({ agent: 'pi' }), 'pi')
  assert.equal(reg.classifySource({ agent: 'pi-agent' }), 'pi')
  assert.equal(reg.classifySource({ agent: 'omp-cli' }), 'omp')
  assert.equal(reg.classifySource({ agent: 'cursor-agent' }), 'cursor')
  assert.equal(reg.classifySource({ agent: 'trae-ide' }), 'trae')
  assert.equal(reg.classifySource({ agent: 'codex-cli' }), 'codex')
  assert.equal(reg.classifySource({ agent: 'antigravity-desktop' }), 'agy')
  assert.equal(reg.classifySource({ agent: 'claude-code' }), null)

  // 2. 未知引擎自动发现 + 确定性色盘 + 首字母大写标签
  assert.equal(reg.classifySource({ agent: 'opencode' }), 'opencode')
  assert.equal(reg.classifySource({ agent: 'AMP' }), 'amp')
  assert.equal(reg.classifySource({ agent: 'herdr-cli' }), 'herdr-cli')
  const opencodeMeta = reg.getEngineMeta('opencode')
  assert.equal(opencodeMeta.label, 'OpenCode')
  assert.match(opencodeMeta.color, /^#[0-9a-fA-F]{6}$/)
  assert.equal(reg.getEngineMeta('opencode').color, opencodeMeta.color, '色盘颜色应具确定性')

  // 3. erase 后不再匹配或自动发现，restore 后恢复
  assert.equal(reg.eraseEngineAdapter('trae'), true)
  assert.equal(reg.classifySource({ agent: 'trae-ide' }), null)
  assert.equal(reg.eraseEngineAdapter('opencode'), true)
  assert.equal(reg.classifySource({ agent: 'opencode' }), null)
  assert.equal(reg.restoreEngineAdapter('trae'), true)
  assert.equal(reg.classifySource({ agent: 'trae-ide' }), 'trae')

  // 4. add 自定义引擎
  reg.addEngineAdapter({
    id: 'mybot',
    label: 'MyBot',
    color: '#22d3ee',
    matchPatterns: ['mybot*', 'internal-bot'],
  })
  assert.equal(reg.classifySource({ agent: 'internal-bot' }), 'mybot')
  assert.equal(reg.getEngineMeta('mybot').label, 'MyBot')
  assert.equal(reg.getEngineMeta('mybot').color, '#22d3ee')

  // 5. classifySource 默认导出签名向后兼容
  assert.equal(classifySource({ assistant: true }, { includePersona: true }), 'persona')
  assert.equal(classifySource({ assistant: true }, { includePersona: false }), null)

  // 6. analytics.mjs 动态引擎统计 + 100% 兼容旧字段
  const tmp = await mkdtemp(path.join(tmpdir(), 'dsh-v0140-analytics-'))
  try {
    const now = Date.parse('2026-12-10T10:00:00+08:00')
    const telemetryFile = path.join(tmp, 'telemetry.jsonl')
    const ledgerFile = path.join(tmp, 'ledger.json')
    const lines = [
      JSON.stringify({ ts: now - 3000, source: 'pi', model: 'pi-pro', deltaTokens: 420, decodeMs: 5000, totalMs: 6000, ttftMs: 500 }),
      JSON.stringify({ ts: now - 2000, source: 'cursor', model: 'cursor-fast', deltaTokens: 300, decodeMs: 4000, totalMs: 5000, ttftMs: 400 }),
      JSON.stringify({ ts: now - 1000, source: 'opencode', model: 'opencode-v1', deltaTokens: 180, decodeMs: 3000, totalMs: 3500, ttftMs: 300 }),
      JSON.stringify({ ts: now - 500, source: 'agy', model: 'gemini-3', deltaTokens: 200, decodeMs: 2500, totalMs: 3000, ttftMs: 350 }),
    ]
    await writeFile(telemetryFile, lines.join('\n') + '\n', 'utf8')
    await writeFile(ledgerFile, JSON.stringify({
      sessions: {
        s1: { days: { '2026-12-10': { turns: 2, tokens: { output: 500, input: 1000, cacheRead: 200 }, activeMs: 8000 } } },
      },
    }), 'utf8')
    clearAnalyticsCache()

    const report = await buildCrossEngineAnalytics('7d', {
      telemetryFile,
      ledgerFile,
      now,
      registry: reg,
    })
    assert.equal(report.ok, true)
    // 动态分桶
    assert.equal(report.summary.bySource.pi.turns, 1)
    assert.equal(report.summary.bySource.pi.outputTokens, 420)
    assert.equal(report.summary.bySource.cursor.outputTokens, 300)
    assert.equal(report.summary.bySource.opencode.outputTokens, 180)
    // 旧字段 100% 兼容（已移除 claude）
    for (const legacyKey of ['dsh', 'agy', 'codex', 'persona']) {
      assert.ok(report.summary.bySource[legacyKey], `bySource 应保留旧键 ${legacyKey}`)
    }
    assert.equal(report.summary.totalTurns, 6)
    assert.equal(report.summary.totalOutputTokens, 500 + 420 + 300 + 180 + 200)
    assert.equal(report.daily.length, 1)
    const day0 = report.daily[0]
    assert.equal(day0.dshTokens, 500)
    assert.equal(day0.agyTokens, 200)
    assert.equal(day0.codexTokens, 0)
    assert.equal(day0.personaTokens, 0)
    assert.equal(day0.tokensBySource.pi, 420)
    assert.equal(day0.tokensBySource.cursor, 300)
    assert.equal(day0.tokensBySource.opencode, 180)
    assert.ok(report.enginesMeta.pi && report.enginesMeta.opencode, '应附带 enginesMeta 供前端渲染')
  } finally {
    clearAnalyticsCache()
    await rm(tmp, { recursive: true, force: true })
  }
})

test('v0.14.0: boot-inject.mjs glassPreset 三档主题注入（smoky / clear / solid）', () => {
  const smokyVars = Object.fromEntries(getGlassThemeVars('smoky'))
  const clearVars = Object.fromEntries(getGlassThemeVars('clear'))
  const solidVars = Object.fromEntries(getGlassThemeVars('solid'))
  assert.notEqual(smokyVars['--surface'], clearVars['--surface'])
  assert.notEqual(smokyVars['--surface'], solidVars['--surface'])
  assert.notEqual(clearVars['--surface'], solidVars['--surface'])

  const clearHtml = injectGlassThemeHtml('<html><head></head><body>ok</body></html>', 'http://127.0.0.1:3000', { glassPreset: 'clear' })
  assert.ok(clearHtml.includes('data-glass-preset="clear"'))
  assert.ok(clearHtml.includes('blur(10px)'))
  assert.ok(clearHtml.includes('"clear"'))

  const solidHtml = injectGlassThemeHtml('<html><head></head><body>ok</body></html>', 'http://127.0.0.1:3000', { glassPreset: 'solid' })
  assert.ok(solidHtml.includes('data-glass-preset="solid"'))
  assert.ok(solidHtml.includes('blur(24px)'))

  const bootScript = buildDarkBootScript('http://127.0.0.1:3000', { glassPreset: 'solid' })
  assert.ok(bootScript.includes('dshGlassPreset'))
  assert.ok(buildGlassThemeInject('smoky').includes('data-glass-preset="smoky"'))
})

test('v0.14.0: client.js 首页 homeSections 开关排序、Persona 离线精简模式、自定义 routes 与双语设置面板 VDOM 渲染', async () => {
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  const dictMatch = clientSrc.match(/(?:const|var) dictionaries = (\{[\s\S]*?\n    \});?\s*\n\s*\/\/ === 3\. Styles ===/)
  assert.ok(dictMatch)
  const dictionaries = vm.runInNewContext(`(${dictMatch[1]})`)
  assert.deepEqual(Object.keys(dictionaries.zh).sort(), Object.keys(dictionaries.en).sort(), '中英词典键必须严格对称')

  const createHarness = (lang) => {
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
      URL, Date, Math, Number, String, Boolean, Array, Object, Map, Set,
    })
    const plugin = loadedModule.factory((id) => {
      if (id === 'react') return mockReact
      throw new Error(`Unexpected require: ${id}`)
    })
    const widgets = []
    const mainSlots = []
    const t = (k) => dictionaries[lang][k] ?? k
    plugin.apply({
      effect() {},
      locale: { register() {}, bind: () => t },
      layout: { selectPanel() {} },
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
    const personaSlot = mainSlots.find((s) => s.opts?.key === 'persona')
    return {
      renderHome: (preview) => expand(homeWidget.Content({ preview })),
      renderPersona: (preview) => expand(personaSlot.comp({ t, preview })),
    }
  }

  const collect = (node, pred, acc = []) => {
    if (!node || typeof node !== 'object') return acc
    if (pred(node)) acc.push(node)
    for (const ch of node.children || []) collect(ch, pred, acc)
    return acc
  }
  const textOf = (node) => {
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (!node || typeof node !== 'object') return ''
    return (node.children || []).map(textOf).join(' ')
  }

  // (a) homeSections 自定义顺序与开关（旧版 5 项配置自动向后兼容补入 todos 与 docs，且保留原有开关与顺序）
  const zh = createHarness('zh')
  const orderedTree = zh.renderHome({
    settings: {
      glassPreset: 'clear',
      homeSections: [
        { id: 'analytics', enabled: true },
        { id: 'tasks', enabled: true },
        { id: 'quotas', enabled: true },
        { id: 'needsYou', enabled: false },
        { id: 'deliveries', enabled: false },
      ],
    },
  })
  assert.equal(orderedTree.props['data-glass-preset'], 'clear')
  const sectionIds = collect(orderedTree, (n) => Boolean(n.props?.['data-section-id']))
    .map((n) => n.props['data-section-id'])
  assert.deepEqual(sectionIds, ['analytics', 'todos', 'tasks', 'docs', 'quotas'])

  // 显式关闭 todos 与 docs 时，严格按开关隐藏
  const explicitDisabledTree = zh.renderHome({
    settings: {
      homeSections: [
        { id: 'analytics', enabled: true },
        { id: 'tasks', enabled: true },
        { id: 'quotas', enabled: true },
        { id: 'todos', enabled: false },
        { id: 'docs', enabled: false },
        { id: 'needsYou', enabled: false },
        { id: 'deliveries', enabled: false },
      ],
    },
  })
  const explicitSectionIds = collect(explicitDisabledTree, (n) => Boolean(n.props?.['data-section-id']))
    .map((n) => n.props['data-section-id'])
  assert.deepEqual(explicitSectionIds, ['analytics', 'tasks', 'quotas'])

  // (b) Persona 离线精简模式：自动隐藏 needsYou / todos / tasks / deliveries，保留本地可用的 quotas / docs / analytics 并显示本地模式胶囊
  const offlineTree = zh.renderHome({
    attention: { online: false },
    settings: { autoHidePersonaSectionsWhenOffline: true },
  })
  assert.equal(offlineTree.props['data-persona-offline-compact'], 'true')
  const offlineSectionIds = collect(offlineTree, (n) => Boolean(n.props?.['data-section-id']))
    .map((n) => n.props['data-section-id'])
  assert.deepEqual(offlineSectionIds, ['quotas', 'docs', 'analytics'])
  const localPills = collect(offlineTree, (n) => n.props?.['data-pill'] === 'persona-local-mode')
  assert.equal(localPills.length, 1)
  assert.ok(textOf(localPills[0]).includes('Persona 未运行 · 仅本地模式'))

  // (c) PersonaPage 动态 routes（隐藏 inbox，新增 /pages/my-dashboard）
  const en = createHarness('en')
  const personaTreeEn = en.renderPersona({
    settings: {
      routes: [
        { id: 'home', path: '/', labelZh: '主会话', labelEn: 'Main', enabled: true, builtin: true },
        { id: 'inbox', path: '/inbox', labelZh: '收件箱', labelEn: 'Inbox', enabled: false, builtin: true },
        { id: 'my-dash', path: '/pages/my-dashboard', labelZh: '自定义看板', labelEn: 'My Dashboard', enabled: true, builtin: false },
      ],
    },
  })
  const tabs = collect(personaTreeEn, (n) => n.props?.className === 'dsh-persona-panel-tab')
  assert.deepEqual(tabs.map((n) => n.props['data-route-id']), ['home', 'my-dash'])
  assert.ok(textOf(tabs[1]).includes('My Dashboard'))

  // (d) 中英双语可视化设置面板渲染
  const settingsTreeEn = en.renderHome({
    settingsOpen: true,
    engines: {
      activeEngines: [
        { id: 'dsh', label: 'DSH', color: '#60a5fa' },
        { id: 'pi', label: 'Pi', color: '#34d399' },
      ],
      erasedBuiltins: [{ id: 'trae', label: 'TRAE', color: '#f472b6' }],
    },
  })
  const modals = collect(settingsTreeEn, (n) => n.props?.['data-panel'] === 'plugin-settings')
  assert.equal(modals.length, 1)
  const modalTextEn = textOf(modals[0])
  assert.ok(modalTextEn.includes('Plugin Settings'))
  assert.ok(modalTextEn.includes('Home Sections Order & Visibility'))
  assert.ok(modalTextEn.includes('Top Navigation Tabs & Routes'))
  assert.ok(modalTextEn.includes('Agent Engine Registry'))
  assert.ok(modalTextEn.includes('Reset defaults'))
  assert.equal(collect(modals[0], (n) => n.props?.['data-action'] === 'restore-engine').length, 1)
})
