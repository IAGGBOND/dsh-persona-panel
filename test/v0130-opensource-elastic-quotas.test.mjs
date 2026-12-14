import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import vm from 'node:vm'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'

import {
  PLUGIN_VERSION,
  QUOTAS_PATH,
  QUOTA_PROVIDERS_PATH,
  addQuotaProvider,
  apply,
  clearQuotasCache,
  createQuotaRegistry,
  eraseQuotaProvider,
  extractSafeJsonPath,
  getQuotaProvidersState,
  getQuotasSnapshot,
  handleQuotaProvidersMutation,
  listQuotaProviders,
  restoreQuotaProvider,
  validateCustomHttpProvider,
} from '../index.mjs'

const ROOT_DIR = path.resolve(process.cwd())
const DSH_APP_BOOT_ENTRY = '/opt/homebrew/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-app-boot/lib/index.js'

test('v0.13.0: package.json 改名 @iaggbond/dsh-persona-panel@0.13.0、双语 locale 与 DSH readPluginMeta 实测通过', async () => {
  const pkg = JSON.parse(await readFile(path.join(ROOT_DIR, 'package.json'), 'utf8'))
  assert.equal(pkg.name, '@iaggbond/dsh-persona-panel')
  assert.equal(pkg.version, PLUGIN_VERSION)
  assert.match(PLUGIN_VERSION, /^\d+\.\d+\.\d+$/)
  assert.deepEqual(pkg.publishConfig, { access: 'public' })
  assert.equal(pkg.author, 'IAGGBOND')
  assert.equal(pkg.homepage, 'https://github.com/IAGGBOND/dsh-persona-panel#readme')
  assert.deepEqual(pkg.bugs, { url: 'https://github.com/IAGGBOND/dsh-persona-panel/issues' })
  assert.equal(pkg.dsh?.manifestVersion, 1)
  assert.equal(pkg.peerDependencies?.['@deepseek-ai/cordis'], '^4.0.0')
  assert.equal(pkg.exports?.['./locale/*.json'], './locale/*.json')
  assert.equal(pkg.exports?.['./icon'], './icon.svg')
  assert.ok(Array.isArray(pkg.files) && pkg.files.includes('locale/'))
  for (const kw of ['dsh', 'deepseek-harness', 'dsh-plugin', 'persona', 'nwverse', 'quotas']) {
    assert.ok(pkg.keywords.includes(kw), `keywords 应包含 ${kw}`)
  }

  const patchYml = await readFile(path.join(ROOT_DIR, 'cordis.patch.yml'), 'utf8')
  assert.ok(patchYml.includes('id: dsh-persona-panel'), 'cordis.patch.yml 应保持条目 id 向后兼容')
  assert.ok(patchYml.includes("name: '@iaggbond/dsh-persona-panel'"), 'cordis.patch.yml 模块名应更新为新包名')

  const zhLocale = JSON.parse(await readFile(path.join(ROOT_DIR, 'locale', 'zh.json'), 'utf8'))
  const enLocale = JSON.parse(await readFile(path.join(ROOT_DIR, 'locale', 'en.json'), 'utf8'))
  assert.ok(typeof zhLocale?.meta?.title === 'string' && zhLocale.meta.title.length > 0)
  assert.ok(typeof zhLocale?.meta?.description === 'string' && zhLocale.meta.description.length > 0)
  assert.ok(typeof enLocale?.meta?.title === 'string' && enLocale.meta.title.length > 0)
  assert.ok(typeof enLocale?.meta?.description === 'string' && enLocale.meta.description.length > 0)

  // 若本机已安装 DSH，使用真实 @deepseek-ai/dsh-app-boot readPluginMeta 实测校验
  if (existsSync(DSH_APP_BOOT_ENTRY)) {
    const tmp = await mkdtemp(path.join(tmpdir(), 'dsh-meta-check-'))
    try {
      const scopeDir = path.join(tmp, 'node_modules', '@iaggbond')
      await mkdir(scopeDir, { recursive: true })
      await symlink(ROOT_DIR, path.join(scopeDir, 'dsh-persona-panel'), 'dir')
      const { readPluginMeta } = await import(pathToFileURL(DSH_APP_BOOT_ENTRY).href)
      const meta = readPluginMeta('@iaggbond/dsh-persona-panel', pathToFileURL(path.join(tmp, 'entry.mjs')).href)
      assert.ok(meta && !meta.error, `readPluginMeta 不应报错: ${meta?.error || ''}`)
      assert.equal(meta.title?.zh, zhLocale.meta.title)
      assert.equal(meta.title?.en, enLocale.meta.title)
      assert.equal(meta.description?.zh, zhLocale.meta.description)
      assert.equal(meta.description?.en, enLocale.meta.description)
      assert.ok(typeof meta.icon === 'string' && meta.icon.startsWith('data:image/svg+xml;base64,'), '应正确编码 icon.svg')
    } finally {
      await rm(tmp, { recursive: true, force: true })
    }
  }
})

test('v0.13.0: QuotaProviderRegistry 编程接口支持 add / erase / restore / list 且自动清空缓存', async () => {
  const reg = createQuotaRegistry({ onChange: clearQuotasCache })
  const initial = reg.listQuotaProviders()
  assert.deepEqual(
    initial.activeProviders.map((p) => p.id),
    ['antigravity', 'codex', 'claude', 'dsh'],
  )

  // 非法 id 拒绝
  assert.throws(() => reg.addQuotaProvider({ id: 'Bad ID!', label: 'x', read: async () => ({}) }))

  // 注册自定义编程源
  reg.addQuotaProvider({
    id: 'openrouter',
    label: 'OpenRouter',
    accentColor: '#f472b6',
    kind: 'money',
    order: 25,
    async read() {
      return { available: true, kind: 'money', currency: 'USD', total: 42.5 }
    },
  })
  assert.deepEqual(
    reg.listQuotaProviders().activeProviders.map((p) => p.id),
    ['antigravity', 'codex', 'claude', 'openrouter', 'dsh'],
  )

  // erase 内置源 + restore 内置源
  assert.equal(reg.eraseQuotaProvider('codex'), true)
  const afterErase = reg.listQuotaProviders()
  assert.deepEqual(afterErase.activeProviders.map((p) => p.id), ['antigravity', 'claude', 'openrouter', 'dsh'])
  assert.deepEqual(afterErase.erasedBuiltins.map((p) => p.id), ['codex'])

  // 聚合快照向后兼容：被 erase 的内置源在顶层标记 erased: true
  const snap = await getQuotasSnapshot({
    registry: reg,
    configPath: null,
    bypassCache: true,
    now: 123_456,
    readAntigravity: async () => ({ available: false, provider: 'antigravity', reason: 'not-installed' }),
    readClaude: async () => ({ available: false, provider: 'claude', reason: 'not-configured' }),
    readDsh: async () => ({ available: true, provider: 'dsh', kind: 'money', currency: 'CNY', total: 88 }),
  })
  assert.equal(snap.ok, true)
  assert.deepEqual(snap.providers.map((p) => p.id), ['antigravity', 'claude', 'openrouter', 'dsh'])
  assert.equal(snap.codex.available, false)
  assert.equal(snap.codex.reason, 'erased')
  assert.equal(snap.codex.erased, true)
  assert.equal(snap.providers[2].total, 42.5)

  assert.equal(reg.restoreQuotaProvider('codex'), true)
  assert.deepEqual(
    reg.listQuotaProviders().activeProviders.map((p) => p.id),
    ['antigravity', 'codex', 'claude', 'openrouter', 'dsh'],
  )

  // 根模块 re-export 的全局便捷函数可用，测试完恢复干净状态
  try {
    addQuotaProvider({ id: 'temp-check', label: 'Temp', kind: 'metric', read: async () => ({ available: true, value: 1 }) })
    assert.ok(listQuotaProviders().activeProviders.some((p) => p.id === 'temp-check'))
    assert.equal(eraseQuotaProvider('temp-check'), true)
    assert.equal(eraseQuotaProvider('codex'), true)
    assert.equal(restoreQuotaProvider('codex'), true)
  } finally {
    eraseQuotaProvider('temp-check')
    restoreQuotaProvider('codex')
  }
})

test('v0.13.0: 持久化配置、HTTP 路由 add/erase/set-preferences、安全校验与零密钥泄露', async () => {
  // 安全校验：禁止命令执行、明文密钥、非法 URL、原型链路径
  assert.equal(validateCustomHttpProvider({ label: 'Bad', url: 'https://a.com', valuePath: 'a', command: 'whoami' }).ok, false)
  assert.equal(validateCustomHttpProvider({ label: 'Bad', url: 'https://a.com', valuePath: 'a', apiKey: 'sk-123' }).ok, false)
  assert.equal(validateCustomHttpProvider({ label: 'Bad', url: 'file:///etc/passwd', valuePath: 'a' }).ok, false)
  assert.equal(validateCustomHttpProvider({ label: 'Bad', url: 'https://user:pass@a.com', valuePath: 'a' }).ok, false)
  assert.equal(validateCustomHttpProvider({ label: 'Bad', url: 'https://a.com', valuePath: 'data.__proto__.polluted' }).ok, false)
  assert.equal(validateCustomHttpProvider({ label: 'Bad', url: 'https://a.com', valuePath: 'constructor.prototype' }).ok, false)
  assert.equal(validateCustomHttpProvider({ label: 'Bad', url: 'https://a.com', valuePath: 'data.val', apiKeyEnv: 'bad-env!' }).ok, false)
  assert.equal(extractSafeJsonPath({ a: { b: 9 } }, 'a.b'), 9)
  assert.equal(extractSafeJsonPath({ a: { b: 9 } }, '__proto__.toString'), undefined)

  const tmp = await mkdtemp(path.join(tmpdir(), 'dsh-quota-cfg-'))
  const configPath = path.join(tmp, 'quota-providers.json')
  const reg = createQuotaRegistry({ onChange: clearQuotasCache })
  const fakeSecret = 'sk-or-v1-super-secret-do-not-leak-000999'

  try {
    // 1. 新增自定义 HTTP JSON 额度源并落盘
    const addRes = await handleQuotaProvidersMutation(
      {
        action: 'add',
        provider: {
          label: 'OpenRouter',
          displayMode: 'money',
          url: 'https://openrouter.ai/api/v1/credits',
          apiKeyEnv: 'OPENROUTER_API_KEY',
          valuePath: 'data.total_credits',
          secondaryValuePath: 'data.total_usage',
          currency: 'USD',
          accentColor: '#f472b6',
        },
      },
      { registry: reg, configPath },
    )
    assert.equal(addRes.ok, true)
    assert.equal(addRes.provider.id, 'openrouter')

    // 2. 移除内置源 codex，并开启 hideUnavailable
    const eraseRes = await handleQuotaProvidersMutation({ action: 'erase', id: 'codex' }, { registry: reg, configPath })
    assert.equal(eraseRes.ok, true)
    assert.ok(eraseRes.erasedIds.includes('codex'))

    const prefRes = await handleQuotaProvidersMutation(
      { action: 'set-preferences', hideUnavailable: true },
      { registry: reg, configPath },
    )
    assert.equal(prefRes.ok, true)
    assert.equal(prefRes.hideUnavailable, true)

    // 验证磁盘配置不含任何密钥明文
    const savedRaw = await readFile(configPath, 'utf8')
    assert.ok(!savedRaw.includes(fakeSecret))
    const saved = JSON.parse(savedRaw)
    assert.equal(saved.version, 1)
    assert.equal(saved.hideUnavailable, true)
    assert.deepEqual(saved.erasedIds, ['codex'])
    assert.equal(saved.customProviders.length, 1)

    // 3. 并发聚合容差：antigravity 抛错、dsh 未配置、openrouter 通过 credentials.resolve 解析密钥成功
    const mockCtx = {
      get(name) {
        if (name === 'credentials') {
          return {
            async resolve(envName) {
              if (envName === 'OPENROUTER_API_KEY') return { value: fakeSecret }
              return null
            },
          }
        }
        return null
      },
    }
    let capturedAuth = ''
    const logs = []
    const snap = await getQuotasSnapshot({
      ctx: mockCtx,
      registry: reg,
      configPath,
      bypassCache: true,
      now: 500_000,
      readAntigravity: async () => {
        throw new Error(`boom with ${fakeSecret}`)
      },
      readDsh: async () => ({ available: false, provider: 'dsh', reason: 'not-configured' }),
      fetchImpl: async (url, init) => {
        assert.equal(url, 'https://openrouter.ai/api/v1/credits')
        capturedAuth = init?.headers?.Authorization || ''
        return new Response(
          JSON.stringify({ data: { total_credits: 35.75, total_usage: 4.25 } }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      },
      logger: (...args) => logs.push(args),
    })

    assert.equal(capturedAuth, `Bearer ${fakeSecret}`)
    assert.equal(snap.ok, true)
    assert.equal(snap.hideUnavailable, true)
    assert.equal(snap.anyAvailable, true)
    assert.equal(snap.codex.erased, true)
    const orItem = snap.providers.find((p) => p.id === 'openrouter')
    assert.ok(orItem && orItem.available === true)
    assert.equal(orItem.total, 35.75)
    assert.equal(orItem.secondaryValue, 4.25)
    assert.equal(orItem.currency, 'USD')
    // 单源异常隔离
    const agyItem = snap.providers.find((p) => p.id === 'antigravity')
    assert.equal(agyItem.available, false)
    assert.equal(agyItem.reason, 'unreachable')
    // 响应与日志零密钥泄露
    assert.ok(!JSON.stringify(snap).includes(fakeSecret))
    assert.ok(!JSON.stringify(logs).includes(fakeSecret))

    // 4. 恢复内置源 codex 与移除自定义源
    const restoreRes = await handleQuotaProvidersMutation({ action: 'add', id: 'codex' }, { registry: reg, configPath })
    assert.equal(restoreRes.ok, true)
    assert.ok(!restoreRes.erasedIds.includes('codex'))

    const delCustomRes = await handleQuotaProvidersMutation({ action: 'erase', id: 'openrouter' }, { registry: reg, configPath })
    assert.equal(delCustomRes.ok, true)
    assert.equal(delCustomRes.customProviders.length, 0)

    const state = await getQuotaProvidersState({ registry: reg, configPath })
    assert.equal(state.ok, true)
    assert.equal(state.customProviders.length, 0)
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
})

test('v0.13.0: index.mjs 注册 /api/dsh-persona-panel/quotas/providers 路由并校验 GET/POST/DELETE 同源安全', async () => {
  const prevEnv = process.env.DSH_PERSONA_QUOTA_PROVIDERS_FILE
  const tmp = await mkdtemp(path.join(tmpdir(), 'dsh-route-test-'))
  process.env.DSH_PERSONA_QUOTA_PROVIDERS_FILE = path.join(tmp, 'quota-providers.json')

  const routes = new Map()
  const cleanups = []
  try {
    apply({
      effect(fn) {
        const dispose = fn()
        if (typeof dispose === 'function') cleanups.push(dispose)
      },
      inject(deps, cb) {
        if (deps.includes('connection')) {
          cb({
            get(name) {
              if (name === 'connection') {
                return {
                  fetch: {
                    register(spec) {
                      routes.set(spec.path, spec)
                      return () => routes.delete(spec.path)
                    },
                  },
                }
              }
              return null
            },
            effect(fn) {
              const dispose = fn()
              if (typeof dispose === 'function') cleanups.push(dispose)
            },
          })
        }
      },
    })

    assert.ok(routes.has(QUOTAS_PATH))
    assert.ok(routes.has(QUOTA_PROVIDERS_PATH))
    const providerRoute = routes.get(QUOTA_PROVIDERS_PATH)
    assert.deepEqual(providerRoute.methods, ['GET', 'POST', 'DELETE'])

    // 跨站 GET 被拒绝
    const crossGet = await providerRoute.fetch(
      new Request(`http://127.0.0.1:3000${QUOTA_PROVIDERS_PATH}`, {
        method: 'GET',
        headers: { 'sec-fetch-site': 'cross-site' },
      }),
    )
    assert.equal(crossGet.status, 403)

    // 同源 GET 成功
    const okGet = await providerRoute.fetch(
      new Request(`http://127.0.0.1:3000${QUOTA_PROVIDERS_PATH}`, {
        method: 'GET',
        headers: { origin: 'http://127.0.0.1:3000', 'sec-fetch-site': 'same-origin' },
      }),
    )
    assert.equal(okGet.status, 200)
    const getBody = await okGet.json()
    assert.equal(getBody.ok, true)
    assert.equal(getBody.builtinProviders.length, 4)

    // DELETE 缺少 application/json 被拒（415），带同源 + JSON 成功移除并 POST 恢复
    const badDel = await providerRoute.fetch(
      new Request(`http://127.0.0.1:3000${QUOTA_PROVIDERS_PATH}?id=codex`, { method: 'DELETE' }),
    )
    assert.equal(badDel.status, 415)

    const okDel = await providerRoute.fetch(
      new Request(`http://127.0.0.1:3000${QUOTA_PROVIDERS_PATH}?id=codex`, {
        method: 'DELETE',
        headers: {
          'content-type': 'application/json',
          origin: 'http://127.0.0.1:3000',
          'sec-fetch-site': 'same-origin',
        },
      }),
    )
    assert.equal(okDel.status, 200)
    const delBody = await okDel.json()
    assert.ok(delBody.erasedIds.includes('codex'))

    const okRestore = await providerRoute.fetch(
      new Request(`http://127.0.0.1:3000${QUOTA_PROVIDERS_PATH}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'http://127.0.0.1:3000',
          'sec-fetch-site': 'same-origin',
        },
        body: JSON.stringify({ action: 'add', id: 'codex' }),
      }),
    )
    assert.equal(okRestore.status, 200)
    const restoreBody = await okRestore.json()
    assert.ok(!restoreBody.erasedIds.includes('codex'))
  } finally {
    for (const dispose of cleanups) dispose()
    restoreQuotaProvider('codex')
    if (prevEnv !== undefined) process.env.DSH_PERSONA_QUOTA_PROVIDERS_FILE = prevEnv
    else delete process.env.DSH_PERSONA_QUOTA_PROVIDERS_FILE
    await rm(tmp, { recursive: true, force: true })
  }
})

test('v0.13.0: client.js 弹性自适应网格（0/1/2/3/4+ 卡片、无 dsh 跨列硬编码）与双语管理面板验证', async () => {
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')

  // 1. 彻底移除 data-provider="dsh" 跨列硬编码，启用 data-count 弹性网格
  assert.ok(!clientSrc.includes('.dsh-home-quota-card[data-provider="dsh"]'), '应移除 data-provider="dsh" 跨列硬编码')
  assert.ok(clientSrc.includes('.dsh-home-quotas-grid[data-count="1"]'))
  assert.ok(clientSrc.includes('.dsh-home-quotas-grid[data-count="2"]'))
  assert.ok(clientSrc.includes('.dsh-home-quotas-grid[data-count="3"]'))
  assert.ok(clientSrc.includes('.dsh-home-quotas-grid[data-count="4"]'))
  assert.ok(clientSrc.includes('repeat(auto-fit, minmax(230px, 1fr))'))
  assert.match(clientSrc, /QUOTA_PROVIDERS_PATH = ['"]\/api\/dsh-persona-panel\/quotas\/providers['"]/)

  // 2. 词典中英文严格对称
  const dictMatch = clientSrc.match(/(?:const|var) dictionaries = (\{[\s\S]*?\n    \});?\s*\n\s*\/\/ === 3\. Styles ===/)
  assert.ok(dictMatch)
  const dictionaries = vm.runInNewContext(`(${dictMatch[1]})`)
  assert.deepEqual(Object.keys(dictionaries.zh).sort(), Object.keys(dictionaries.en).sort())

  // 3. VDOM 渲染验证 0 / 1 / 2 / 4+ 张卡片、自动隐藏未配置、以及中英文管理面板
  const pkg = JSON.parse(await readFile(path.join(ROOT_DIR, 'package.json'), 'utf8'))
  const renderWith = (lang, preview) => {
    let loadedModule = null
    const mockReact = {
      Fragment: Symbol.for('react.fragment'),
      memo: (fn) => fn,
      createElement(type, props, ...children) {
        return { type, props: props || {}, children: children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false) }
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
    assert.equal(loadedModule?.id, pkg.name, 'client.js __ModuleLoader__ 模块 id 必须与 package.json 的 name 一致')
    const plugin = loadedModule.factory((id) => {
      if (id === 'react') return mockReact
      throw new Error(`Unexpected require: ${id}`)
    })
    const widgets = []
    const t = (k) => dictionaries[lang][k] ?? k
    plugin.apply({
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
    const widget = widgets.find((w) => w.typeId === 'dsh-persona-panel:command-center')
    const expand = (node) => {
      if (!node || typeof node !== 'object') return node
      if (typeof node.type === 'function') return expand(node.type({ ...node.props, children: node.children }))
      return { ...node, children: Array.isArray(node.children) ? node.children.map(expand) : [] }
    }
    return expand(widget.Content({ preview }))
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

  // (a) 0 张卡片（hideUnavailable 过滤全部未配置）-> 紧凑单行状态条，无空网格
  const tree0 = renderWith('zh', {
    quotas: {
      ok: true,
      generatedAt: Date.now(),
      hideUnavailable: true,
      erasedIds: [],
      providers: [
        { id: 'antigravity', label: 'Google Antigravity', available: false, reason: 'not-installed' },
        { id: 'dsh', label: 'DeepSeek API', available: false, reason: 'not-configured' },
      ],
    },
  })
  assert.equal(collect(tree0, (n) => n.props?.className === 'dsh-home-quotas-grid').length, 0)
  const emptyBars = collect(tree0, (n) => n.props?.className === 'dsh-home-quotas-empty-bar')
  assert.equal(emptyBars.length, 1)
  assert.ok(textOf(emptyBars[0]).includes('已自动隐藏 2 项未配置额度源'))

  // (b) 1 张卡片 -> data-count="1"
  const tree1 = renderWith('zh', {
    quotas: {
      ok: true,
      generatedAt: Date.now(),
      hideUnavailable: false,
      erasedIds: ['antigravity', 'codex'],
      providers: [
        { id: 'dsh', label: 'DeepSeek API', kind: 'money', available: true, currency: 'CNY', total: 100 },
      ],
    },
  })
  const grid1 = collect(tree1, (n) => n.props?.className === 'dsh-home-quotas-grid')[0]
  assert.equal(grid1.props['data-count'], '1')

  // (c) 4 张卡片（含 money / percent / metric）+ 管理面板展开（英文双语）
  const tree4En = renderWith('en', {
    manageOpen: true,
    addFormOpen: true,
    quotas: {
      ok: true,
      generatedAt: Date.now(),
      hideUnavailable: false,
      erasedIds: ['codex'],
      providers: [
        { id: 'dsh', label: 'DeepSeek API', kind: 'money', available: true, currency: 'CNY', total: 68.5 },
        { id: 'openrouter', label: 'OpenRouter', accentColor: '#f472b6', kind: 'money', available: true, currency: 'USD', total: 24.5, secondaryValue: 5.5 },
        { id: 'gateway-pct', label: 'Gateway Quota', accentColor: '#34d399', kind: 'percent', available: true, remainingPercent: 76, unit: 'Monthly' },
        { id: 'siliconflow', label: 'SiliconFlow', accentColor: '#38bdf8', kind: 'metric', available: true, value: 1200, unit: 'credits' },
      ],
    },
  })
  const grid4 = collect(tree4En, (n) => n.props?.className === 'dsh-home-quotas-grid')[0]
  assert.equal(grid4.props['data-count'], '4')
  const eraseBtns = collect(tree4En, (n) => n.props?.['data-action'] === 'erase-quota-provider')
  assert.equal(eraseBtns.length, 4)
  const restoreBtns = collect(tree4En, (n) => n.props?.['data-action'] === 'restore-quota-provider')
  assert.equal(restoreBtns.length, 1)
  assert.equal(restoreBtns[0].props['data-provider-id'], 'codex')
  const addForms = collect(tree4En, (n) => n.props?.['data-panel'] === 'quota-add-form')
  assert.equal(addForms.length, 1)
  const enText = textOf(tree4En)
  assert.ok(enText.includes('Auto-hide unconfigured') && enText.includes('Restore built-ins') && enText.includes('OpenRouter') && enText.includes('1200 credits'))
})

test('v0.13.0: LICENSE 署名与 README.md 包含 nwverse/persona 定界、隐私数据流向与非官方商标声明', async () => {
  const license = await readFile(path.join(ROOT_DIR, 'LICENSE'), 'utf8')
  assert.ok(license.includes('Copyright (c) 2026 IAGGBOND'))

  const readme = await readFile(path.join(ROOT_DIR, 'README.md'), 'utf8')
  assert.ok(readme.includes('@iaggbond/dsh-persona-panel'))
  assert.ok(readme.includes('nwverse/persona'))
  assert.ok(readme.includes('隐私与数据流向声明'))
  assert.ok(readme.includes('~/.persona/hub.json'))
  assert.ok(readme.includes('https://api.deepseek.com/user/balance'))
  assert.ok(readme.includes('非官方关联与商标声明'))
  assert.ok(readme.includes('DeepSeek') && readme.includes('Google') && readme.includes('OpenAI') && readme.includes('Anthropic'))
})
