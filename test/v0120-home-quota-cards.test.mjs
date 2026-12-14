import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import vm from 'node:vm'
import { readFile } from 'node:fs/promises'

import {
  PLUGIN_VERSION,
  clearQuotasCache,
  getQuotasSnapshot,
  parseAntigravityUsage,
  parseAntigravityUsageJson,
  parseCodexRateLimits,
  readAntigravityQuota,
  resolveDeepSeekKeys,
} from '../index.mjs'

const ROOT_DIR = path.resolve(process.cwd())

test('v0.12.0: package.json 与服务端 PLUGIN_VERSION 保持一致', async () => {
  const pkg = JSON.parse(await readFile(path.join(ROOT_DIR, 'package.json'), 'utf8'))
  assert.equal(pkg.version, PLUGIN_VERSION)
  assert.match(PLUGIN_VERSION, /^0\.(?:1[2-9]|[2-9]\d)\.\d+$/u)
})

test('v0.12.0: Antigravity 优先解析 agy usage --json（含 0% 与极小非零百分比边界）并兼容 TSV 回退', async () => {
  const sampleJson = JSON.stringify({
    conversation_id: '',
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini Models',
            buckets: [
              {
                id: 'gemini-weekly',
                name: 'Weekly Limit Remaining',
                window: 'weekly',
                remaining_fraction: 0.9080246686,
                reset_time: '2026-12-14T02:51:37Z',
              },
              {
                id: 'gemini-5h',
                name: 'Five Hour Limit Remaining',
                window: '5h',
                remaining_fraction: 0.0035, // > 0 && < 0.01 -> 保留 1%，避免未耗尽误显 0%
                reset_time: '2026-12-09T07:49:19Z',
              },
            ],
          },
          {
            name: 'Claude and GPT models',
            buckets: [
              {
                id: '3p-weekly',
                name: 'Weekly Limit Remaining',
                window: 'weekly',
                remaining_fraction: 0.2687,
                reset_time: '2026-12-14T07:28:48Z',
              },
              {
                id: '3p-5h',
                name: 'Five Hour Limit Remaining',
                window: '5h',
                remaining_fraction: 0, // 真正 === 0 -> 显示 0%
                reset_time: '2026-12-09T08:15:53Z',
              },
            ],
          },
        ],
      },
    },
  })

  const parsed = parseAntigravityUsageJson(sampleJson)
  assert.equal(parsed.available, true)
  assert.equal(parsed.provider, 'antigravity')
  assert.deepEqual(parsed.windows, [
    {
      group: 'Gemini Models',
      id: 'weekly',
      remainingPercent: 91,
      resetsAt: '2026-12-14T02:51:37Z',
    },
    {
      group: 'Gemini Models',
      id: 'five-hour',
      remainingPercent: 1,
      resetsAt: '2026-12-09T07:49:19Z',
    },
    {
      group: 'Claude and GPT models',
      id: 'weekly',
      remainingPercent: 27,
      resetsAt: '2026-12-14T07:28:48Z',
    },
    {
      group: 'Claude and GPT models',
      id: 'five-hour',
      remainingPercent: 0,
      resetsAt: '2026-12-09T08:15:53Z',
    },
  ])

  // parseAntigravityUsage 同时兼容 JSON 与旧 TSV
  assert.deepEqual(parseAntigravityUsage(sampleJson), parsed)

  // readAntigravityQuota: 优先调用 `agy usage --json`
  const calls1 = []
  const primaryRes = await readAntigravityQuota(async (cmd, args) => {
    calls1.push([cmd, ...args].join(' '))
    return { ok: true, stdout: sampleJson, stderr: '' }
  })
  assert.deepEqual(calls1, ['agy usage --json'])
  assert.equal(primaryRes.available, true)
  assert.equal(primaryRes.windows[1].remainingPercent, 1)
  assert.equal(primaryRes.windows[3].remainingPercent, 0)

  // readAntigravityQuota: 当旧版 CLI 不支持 `--json` 时自动回退 `agy usage` TSV
  const calls2 = []
  const fallbackRes = await readAntigravityQuota(async (cmd, args) => {
    calls2.push([cmd, ...args].join(' '))
    if (args.includes('--json')) {
      return { ok: false, reason: 'command-failed', stdout: '', stderr: 'unknown flag --json' }
    }
    return {
      ok: true,
      stdout: 'Gemini Models\tFive Hour Limit Remaining\t0.4%\t2026-12-09T07:49:19Z\nClaude and GPT models\tFive Hour Limit Remaining\t0%\t2026-12-09T08:15:53Z\n',
      stderr: '',
    }
  })
  assert.deepEqual(calls2, ['agy usage --json', 'agy usage'])
  assert.equal(fallbackRes.available, true)
  assert.equal(fallbackRes.windows[0].remainingPercent, 1)
  assert.equal(fallbackRes.windows[1].remainingPercent, 0)
})

test('v0.12.0: DeepSeek 余额支持直接 credentials.resolve("DEEPSEEK_API_KEY") 兜底且严禁泄露密钥明文', async () => {
  clearQuotasCache()
  const prevEnvKey = process.env.DEEPSEEK_API_KEY
  delete process.env.DEEPSEEK_API_KEY

  const fakeSecretKey = 'sk-deepseek-unit-test-do-not-leak-987654'
  try {
    // 模拟 settings 未注入（抛错）或未列出 DEEPSEEK_API_KEY，但 credentials.resolve('DEEPSEEK_API_KEY') 可解析
    const mockCtx = {
      get(serviceName) {
        if (serviceName === 'deepseekAccount') return null
        if (serviceName === 'settings') throw new Error('settings service not registered')
        if (serviceName === 'credentials') {
          return {
            async resolve(keyName) {
              if (keyName === 'DEEPSEEK_API_KEY') return { value: fakeSecretKey }
              return null
            },
          }
        }
        return null
      },
    }

    const keys = await resolveDeepSeekKeys(mockCtx)
    assert.deepEqual(keys, [fakeSecretKey])

    // 成功拉取 DeepSeek /user/balance 且响应不含任何 key 明文
    let capturedAuthHeader = ''
    const logs = []
    const okSnap = await getQuotasSnapshot({
      ctx: mockCtx,
      bypassCache: true,
      now: 300_000,
      fetchImpl: async (url, init) => {
        assert.equal(url, 'https://api.deepseek.com/user/balance')
        capturedAuthHeader = init?.headers?.authorization || ''
        return new Response(
          JSON.stringify({
            is_available: true,
            balance_infos: [
              {
                currency: 'CNY',
                total_balance: '64.20',
                topped_up_balance: '50.00',
                granted_balance: '14.20',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      },
      readCodex: async () => parseCodexRateLimits({
        rateLimits: {
          planType: 'pro',
          primary: { usedPercent: 20, windowDurationMins: 300, resetsAt: 1796808000 },
          secondary: { usedPercent: 35, windowDurationMins: 10080, resetsAt: 1797240000 },
        },
      }),
      readAntigravity: async () => ({ available: false, provider: 'antigravity', reason: 'not-installed' }),
      readClaude: async () => ({ available: false, provider: 'claude', reason: 'not-configured' }),
      logger: (...args) => logs.push(args),
    })

    assert.equal(capturedAuthHeader, `Bearer ${fakeSecretKey}`)
    assert.equal(okSnap.dsh.available, true)
    assert.equal(okSnap.dsh.total, 64.2)
    assert.equal(okSnap.dsh.toppedUp, 50)
    assert.equal(okSnap.dsh.granted, 14.2)
    assert.equal(okSnap.codex.plan, 'pro')
    assert.equal(okSnap.codex.windows[0].windowDurationMins, 300)
    assert.equal(okSnap.codex.windows[1].windowDurationMins, 10080)
    assert.ok(!JSON.stringify(okSnap).includes(fakeSecretKey), '接口响应严禁包含 API Key 明文')
    assert.ok(!JSON.stringify(logs).includes(fakeSecretKey), '日志严禁包含 API Key 明文')

    // 异常与鉴权失败场景（如网络异常 message 意外拼接了 key 或 HTTP 401）同样严禁泄露 key
    const failLogs = []
    const failSnap = await getQuotasSnapshot({
      ctx: mockCtx,
      bypassCache: true,
      now: 400_000,
      fetchImpl: async () => {
        throw new Error(`request failed with header Bearer ${fakeSecretKey}`)
      },
      readCodex: async () => ({ available: false, provider: 'codex', reason: 'not-installed' }),
      readAntigravity: async () => ({ available: false, provider: 'antigravity', reason: 'not-installed' }),
      readClaude: async () => ({ available: false, provider: 'claude', reason: 'not-configured' }),
      logger: (...args) => failLogs.push(args),
    })
    assert.equal(failSnap.dsh.available, false)
    assert.equal(failSnap.dsh.reason, 'unreachable')
    assert.ok(!JSON.stringify(failSnap).includes(fakeSecretKey), '错误响应严禁包含 API Key 明文')
    assert.ok(!JSON.stringify(failLogs).includes(fakeSecretKey), '异常日志严禁包含 API Key 明文')
  } finally {
    if (prevEnvKey !== undefined) process.env.DEEPSEEK_API_KEY = prevEnvKey
    else delete process.env.DEEPSEEK_API_KEY
  }
})

test('v0.12.0: client.js 首屏独立三列模型额度卡片、自动加载与 120s 刷新、倒计时与窗口命名验证', async () => {
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')

  // 1. 首屏位置核验：provider-quotas 位于 Topbar/feedback 下方、dsh-home-columns 正上方，且已移出 second-screen-telemetry
  const homeFnIdx = clientSrc.indexOf('function HomeCommandCenter(')
  assert.ok(homeFnIdx > 0, '应存在 HomeCommandCenter 组件')
  const homeReturnMatch = clientSrc.slice(homeFnIdx).match(/['"]data-screen['"]:\s*['"]command-center['"]/)
  assert.ok(homeReturnMatch, 'HomeCommandCenter 应标记 data-screen="command-center"')
  const homeReturnIdx = homeFnIdx + homeReturnMatch.index
  const topbarPos = clientSrc.indexOf('dsh-home-topbar', homeReturnIdx)
  const feedbackPos = clientSrc.indexOf('dsh-home-feedback', homeReturnIdx)
  const quotasRenderPos = clientSrc.indexOf('renderQuotaCards()', homeReturnIdx)
  const columnsPos = clientSrc.indexOf('dsh-home-columns', homeReturnIdx)
  const secondScreenMatch = clientSrc.slice(homeReturnIdx).match(/['"]data-screen['"]:\s*['"]second-screen-telemetry['"]/)
  assert.ok(secondScreenMatch)
  const secondScreenPos = homeReturnIdx + secondScreenMatch.index
  assert.ok(topbarPos > 0 && feedbackPos > topbarPos, 'Topbar 与 feedback 顺序正确')
  assert.ok(
    quotasRenderPos > feedbackPos && quotasRenderPos < columnsPos,
    'renderQuotaCards() 必须位于 Topbar/feedback 正下方、dsh-home-columns 正上方（首页第一屏）',
  )
  assert.ok(secondScreenPos > columnsPos, 'second-screen-telemetry 应位于第二屏')
  const secondScreenEnd = clientSrc.indexOf('function NativeHomePage', secondScreenPos)
  const secondScreenSlice = clientSrc.slice(secondScreenPos, secondScreenEnd > 0 ? secondScreenEnd : undefined)
  assert.ok(!secondScreenSlice.includes('renderQuotaCards'), '第二屏折叠区不应再包含模型额度卡片')
  assert.ok(secondScreenSlice.includes('AnalyticsDashboard'), '第二屏折叠区仅保留跨引擎统计 AnalyticsDashboard')

  // 2. 自动加载 + 120s 静默刷新 + 手动刷新按钮 + 预览示例数据
  assert.match(clientSrc, /QUOTAS_REFRESH_INTERVAL_MS\s*=\s*(?:120_000|120000|12e4)/, '应配置 120s 静默刷新周期')
  assert.ok(!clientSrc.includes('if (!telemetryOpen || isPreview || quotasFetchedRef.current) return'), '不应再依赖展开第二屏才拉取额度')
  assert.ok(clientSrc.includes('void loadQuotas(false)'), '首屏挂载应立即自动拉取额度')
  assert.match(clientSrc, /['"]data-action['"]:\s*['"]refresh-quotas['"]/, '右上角应提供额度手动刷新按钮')
  assert.ok(clientSrc.includes('effectiveQuotas'), 'isPreview 模式应提供三家示例数据')

  // 3. 在沙箱中执行前端纯辅助函数，精确检验倒计时、恢复提示、Codex 智能窗口命名与 Antigravity 分组排序
  const dictMatch = clientSrc.match(/(?:const|var) dictionaries = (\{[\s\S]*?\n    \});?\s*\n\s*\/\/ === 3\. Styles ===/)
  assert.ok(dictMatch, '应可提取中英文词典')
  const dictionaries = vm.runInNewContext(`(${dictMatch[1]})`)
  const zhT = (k) => dictionaries.zh[k] ?? k
  const enT = (k) => dictionaries.en[k] ?? k

  // 中英文文案更新与对称校验
  assert.equal(dictionaries.zh['home.telemetryToggle'], '跨引擎用量与性能统计')
  for (const [k, v] of Object.entries(dictionaries.zh)) {
    assert.ok(k in dictionaries.en, `en 词典缺少键: ${k}`)
    assert.equal(typeof v, 'string')
  }
  for (const k of Object.keys(dictionaries.en)) {
    assert.ok(k in dictionaries.zh, `zh 词典缺少键: ${k}`)
  }

  const utilStart = clientSrc.indexOf('function parseQuotaTimestampMs(')
  const utilEnd = clientSrc.indexOf('function resolveRouteLabel(') > utilStart
    ? clientSrc.indexOf('function resolveRouteLabel(')
    : clientSrc.indexOf('// === 6. Plugin Registration & Components ===')
  assert.ok(utilStart > 0 && utilEnd > utilStart)
  const utilCode = clientSrc.slice(utilStart, utilEnd)
  const helpers = vm.runInNewContext(
    `${utilCode}\n;({ formatCodexWindowLabel, formatQuotaResetDetail, groupAntigravityWindows, getQuotaTone, formatQuotaUnavailableReason })`,
    { Date, Math, Number, String, Array, Map },
  )

  // Codex windowDurationMins 智能命名：300 -> 5 小时，10080 -> 每周，其他小时/分钟与回退
  assert.equal(helpers.formatCodexWindowLabel({ id: 'primary', windowDurationMins: 300 }, zhT), '5 小时')
  assert.equal(helpers.formatCodexWindowLabel({ id: 'secondary', windowDurationMins: 10080 }, zhT), '每周')
  assert.equal(helpers.formatCodexWindowLabel({ id: 'primary', windowDurationMins: 120 }, zhT), '2 小时')
  assert.equal(helpers.formatCodexWindowLabel({ id: 'primary', windowDurationMins: 45 }, zhT), '45 分钟')
  assert.equal(helpers.formatCodexWindowLabel({ id: 'primary' }, zhT), '主窗口')
  assert.equal(helpers.formatCodexWindowLabel({ id: 'secondary' }, enT), 'Weekly')

  // 额度状态分级：0% -> exhausted，<=20% -> low，>20% -> normal
  assert.equal(helpers.getQuotaTone(0), 'exhausted')
  assert.equal(helpers.getQuotaTone(1), 'low')
  assert.equal(helpers.getQuotaTone(20), 'low')
  assert.equal(helpers.getQuotaTone(21), 'normal')

  // 重置倒计时与恢复时间渲染
  const fixedNow = new Date('2026-12-09T14:25:00+08:00').getTime()
  const resetIn110m = new Date(fixedNow + 110 * 60_000)
  const expectedClock = `${String(resetIn110m.getHours()).padStart(2, '0')}:${String(resetIn110m.getMinutes()).padStart(2, '0')}`
  assert.equal(
    helpers.formatQuotaResetDetail(resetIn110m.toISOString(), zhT, { now: fixedNow, exhausted: false }),
    `1h50m 后重置 (${expectedClock})`,
  )
  assert.equal(
    helpers.formatQuotaResetDetail(resetIn110m.toISOString(), zhT, { now: fixedNow, exhausted: true }),
    `1h50m 后恢复 (${expectedClock})`,
  )

  // 跨天（每周窗口）星期几重置文案
  const sundayTarget = new Date(fixedNow + 4 * 86_400_000)
  const expectedWeekday = zhT(`home.weekday${sundayTarget.getDay()}`)
  const sundayClock = `${String(sundayTarget.getHours()).padStart(2, '0')}:${String(sundayTarget.getMinutes()).padStart(2, '0')}`
  assert.equal(
    helpers.formatQuotaResetDetail(sundayTarget.toISOString(), zhT, { now: fixedNow, exhausted: false }),
    `${expectedWeekday} ${sundayClock} 重置`,
  )

  // Antigravity 分组命名归一与组内 5 小时优先排序
  const grouped = helpers.groupAntigravityWindows([
    { group: 'Gemini Models', id: 'weekly', remainingPercent: 91, resetsAt: '2026-12-14T02:51:37Z' },
    { group: 'Gemini Models', id: 'five-hour', remainingPercent: 94, resetsAt: '2026-12-09T07:49:19Z' },
    { group: 'Claude and GPT models', id: 'weekly', remainingPercent: 27, resetsAt: '2026-12-14T07:28:48Z' },
    { group: 'Claude and GPT models', id: 'five-hour', remainingPercent: 0, resetsAt: '2026-12-09T08:15:53Z' },
  ])
  assert.equal(grouped.length, 2)
  assert.equal(grouped[0].group, 'Gemini Models')
  assert.deepEqual([...grouped[0].windows.map(w => w.id)], ['five-hour', 'weekly'])
  assert.equal(grouped[1].group, 'Claude & GPT')
  assert.deepEqual([...grouped[1].windows.map(w => w.id)], ['five-hour', 'weekly'])

  // 未配置 / 未安装 / 离线状态柔和文案
  assert.equal(helpers.formatQuotaUnavailableReason('not-configured', zhT), '未登录 / 未配置')
  assert.equal(helpers.formatQuotaUnavailableReason('not-installed', zhT), '未安装本地 CLI')
  assert.equal(helpers.formatQuotaUnavailableReason('unreachable', zhT), '暂不可用')

  // 4. 加载完整 client.js 插件并在 VDOM 层实际渲染 HomeCommandCenter，验证三卡渲染与离线稳态网格
  let loadedModule = null
  const mockReact = {
    Fragment: Symbol.for('react.fragment'),
    memo(fn) {
      return fn
    },
    createElement(type, props, ...children) {
      return { type, props: props || {}, children: children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false) }
    },
    useState(init) {
      return [typeof init === 'function' ? init() : init, () => {}]
    },
    useEffect() {},
    useRef(init) {
      return { current: init }
    },
    useCallback(fn) {
      return fn
    },
    useMemo(fn) {
      return fn()
    },
  }

  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(def) {
          loadedModule = def
        },
      },
      localStorage: { getItem: () => null, setItem: () => {} },
      setTimeout: () => 1,
      clearTimeout: () => {},
      setInterval: () => 1,
      clearInterval: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    },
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
  }
  vm.runInNewContext(clientSrc, sandbox)
  assert.ok(loadedModule && typeof loadedModule.factory === 'function', 'client.js 应通过 __ModuleLoader__ 注册模块')

  const plugin = loadedModule.factory((id) => {
    if (id === 'react') return mockReact
    throw new Error(`Unexpected require: ${id}`)
  })
  const registeredWidgets = []
  plugin.apply({
    effect() {},
    locale: {
      register() {},
      bind() {
        return zhT
      },
    },
    layout: { selectPanel() {} },
    slots: {
      entries: () => [],
      inject() {},
      register() {
        return () => {}
      },
    },
    inject(deps, cb) {
      if (deps.includes('homeWidgets')) {
        cb({
          get: () => ({
            register(spec) {
              registeredWidgets.push(spec)
              return () => {}
            },
          }),
          effect(fn) {
            fn()
          },
        })
      }
    },
  })

  const commandWidget = registeredWidgets.find(w => w.typeId === 'dsh-persona-panel:command-center')
  assert.ok(commandWidget && typeof commandWidget.Content === 'function', '应注册 HomeTelemetryWidget 组件')

  const expandTree = (node) => {
    if (!node || typeof node !== 'object') return node
    if (typeof node.type === 'function') {
      return expandTree(node.type({ ...node.props, children: node.children }))
    }
    return {
      ...node,
      children: Array.isArray(node.children) ? node.children.map(expandTree) : [],
    }
  }
  const collectNodes = (node, pred, acc = []) => {
    if (!node || typeof node !== 'object') return acc
    if (pred(node)) acc.push(node)
    for (const ch of node.children || []) collectNodes(ch, pred, acc)
    return acc
  }
  const extractText = (node) => {
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (!node || typeof node !== 'object') return ''
    return (node.children || []).map(extractText).join(' ')
  }

  // (a) 预览态：三家全部可用，验证 Antigravity 0% 耗尽 + Codex PRO/5 小时/每周 + DeepSeek ¥68.50 充值/赠送
  const treeAvailable = expandTree(commandWidget.Content({ preview: {} }))
  const quotaSections = collectNodes(treeAvailable, n => n.props?.['data-module'] === 'provider-quotas')
  assert.equal(quotaSections.length, 1, '首屏应渲染唯一一个 provider-quotas 区块')
  const cards = collectNodes(quotaSections[0], n => Boolean(n.props?.['data-provider'] && String(n.props?.className || '').includes('dsh-home-quota-card')))
  assert.deepEqual([...cards.map(c => c.props['data-provider'])], ['antigravity', 'codex', 'dsh'])

  const agyText = extractText(cards[0])
  assert.ok(agyText.includes('Gemini Models') && agyText.includes('Claude & GPT'), 'Antigravity 卡应分组展示 Gemini Models 与 Claude & GPT')
  assert.ok(agyText.includes('已耗尽') && agyText.includes('后恢复'), 'Antigravity 0% 窗口应展示已耗尽徽标与恢复倒计时')
  const exhaustedBars = collectNodes(cards[0], n => n.props?.['data-exhausted'] === 'true')
  assert.equal(exhaustedBars.length, 1, 'Antigravity 0% 窗口应渲染红色已耗尽状态条')

  const codexText = extractText(cards[1])
  assert.ok(codexText.includes('PRO'), 'Codex 卡头部应渲染大写方案徽标 PRO')
  assert.ok(codexText.includes('5 小时') && codexText.includes('每周'), 'Codex 卡应按 300/10080 智能命名 5 小时与每周')

  const dshText = extractText(cards[2])
  assert.ok(dshText.includes('¥68.50'), 'DeepSeek 卡应突出展示可用总余额 ¥68.50')
  assert.ok(dshText.includes('充值 ¥50.00 · 赠送 ¥18.50'), 'DeepSeek 卡应清晰展示充值与赠送明细')

  // (b) 部分未配置/离线：保持三卡网格稳定并展示柔和占位文案
  const treePartial = expandTree(
    commandWidget.Content({
      preview: {
        quotas: {
          ok: true,
          generatedAt: fixedNow,
          anyAvailable: false,
          antigravity: { available: false, provider: 'antigravity', reason: 'not-installed' },
          codex: { available: false, provider: 'codex', reason: 'unavailable' },
          dsh: { available: false, provider: 'dsh', reason: 'not-configured' },
        },
      },
    }),
  )
  const offlineSection = collectNodes(treePartial, n => n.props?.['data-module'] === 'provider-quotas')[0]
  const offlineCards = collectNodes(offlineSection, n => Boolean(n.props?.['data-provider'] && String(n.props?.className || '').includes('dsh-home-quota-card')))
  assert.equal(offlineCards.length, 3, '全部离线或未配置时仍应保持三卡网格稳定')
  assert.ok(extractText(offlineCards[0]).includes('未安装本地 CLI'))
  assert.ok(extractText(offlineCards[1]).includes('暂不可用'))
  assert.ok(extractText(offlineCards[2]).includes('未登录 / 未配置'))
})
