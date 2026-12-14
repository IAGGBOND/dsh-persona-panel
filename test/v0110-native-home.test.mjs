import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { readFile } from 'node:fs/promises'

import {
  GLASS_THEME_INJECT,
  QUOTAS_PATH,
  clearQuotasCache,
  getQuotasSnapshot,
  parseAccountBalance,
  parseAntigravityUsage,
  parseCodexRateLimits,
  parsePlatformBalance,
} from '../index.mjs'

test('v0.11.0: 额度解析器正确解析 DSH / Codex / Antigravity 数据并在非法输入时安全降级', () => {
  // 1. DSH account balance
  const acc = parseAccountBalance({
    status: 'ready',
    value: [{ currency: 'CNY', balance: '35.50' }],
    bonusWallets: [{ currency: 'CNY', balance: '7.30' }],
  })
  assert.deepEqual(acc, {
    available: true,
    provider: 'dsh',
    kind: 'money',
    currency: 'CNY',
    total: 42.8,
    granted: 7.3,
    toppedUp: 35.5,
  })
  assert.equal(parseAccountBalance({ status: 'error' }), null)

  // 2. DeepSeek platform /user/balance
  const plat = parsePlatformBalance({
    balance_infos: [
      { currency: 'USD', total_balance: '5.00', granted_balance: '1.00', topped_up_balance: '4.00' },
      { currency: 'CNY', total_balance: '18.25', granted_balance: '2.25', topped_up_balance: '16.00' },
    ],
  })
  assert.equal(plat.available, true)
  assert.equal(plat.currency, 'CNY')
  assert.equal(plat.total, 18.25)
  assert.equal(parsePlatformBalance({}).available, false)

  // 3. Codex rate limits
  const codex = parseCodexRateLimits({
    rateLimits: {
      planType: 'plus',
      primary: { usedPercent: 32.4, windowDurationMins: 300, resetsAt: 1765200000 },
      secondary: { usedPercent: 10, windowDurationMins: 10080, resetsAt: 1765800000 },
    },
  })
  assert.equal(codex.available, true)
  assert.equal(codex.plan, 'plus')
  assert.equal(codex.windows.length, 2)
  assert.equal(codex.windows[0].remainingPercent, 68)
  assert.equal(codex.windows[1].remainingPercent, 90)
  assert.equal(parseCodexRateLimits({ rateLimits: {} }).available, false)

  // 4. Antigravity usage table
  const agyText = [
    'Gemini Pro\tFive Hour\t85%\t2026-12-08T12:00:00Z',
    'Claude Sonnet\tWeekly\t42.4%\t2026-12-14T00:00:00Z',
    'Malformed line without tabs',
  ].join('\n')
  const agy = parseAntigravityUsage(agyText)
  assert.equal(agy.available, true)
  assert.equal(agy.windows.length, 2)
  assert.deepEqual(agy.windows[0], {
    group: 'Gemini Pro',
    id: 'five-hour',
    remainingPercent: 85,
    resetsAt: '2026-12-08T12:00:00Z',
  })
  assert.equal(agy.windows[1].id, 'weekly')
  assert.equal(agy.windows[1].remainingPercent, 42)
  assert.equal(parseAntigravityUsage('no valid rows').available, false)
})

test('v0.11.0: /quotas 聚合支持缓存与全量/部分不可用时的优雅降级', async () => {
  clearQuotasCache()
  assert.equal(QUOTAS_PATH, '/api/dsh-persona-panel/quotas')

  let dshCalls = 0
  const s1 = await getQuotasSnapshot({
    now: 100_000,
    cacheTtlMs: 60_000,
    readDsh: async () => {
      dshCalls += 1
      return { available: true, provider: 'dsh', kind: 'money', currency: 'CNY', total: 20 }
    },
    readCodex: async () => {
      throw new Error('codex binary crashed')
    },
    readAntigravity: async () => ({ available: false, provider: 'antigravity', reason: 'not-installed' }),
    readClaude: async () => ({ available: false, provider: 'claude', reason: 'not-configured' }),
    logger: () => {},
  })
  assert.equal(s1.ok, true)
  assert.equal(s1.anyAvailable, true)
  assert.equal(s1.dsh.available, true)
  assert.equal(s1.codex.available, false)
  assert.equal(s1.codex.reason, 'unreachable')
  assert.equal(s1.antigravity.available, false)

  // TTL 内命中缓存
  const s2 = await getQuotasSnapshot({
    now: 120_000,
    cacheTtlMs: 60_000,
    readDsh: async () => {
      dshCalls += 1
      return { available: true, provider: 'dsh', kind: 'money', currency: 'CNY', total: 99 }
    },
    readCodex: async () => ({ available: false, provider: 'codex', reason: 'not-installed' }),
    readAntigravity: async () => ({ available: false, provider: 'antigravity', reason: 'not-installed' }),
    readClaude: async () => ({ available: false, provider: 'claude', reason: 'not-configured' }),
  })
  assert.equal(dshCalls, 1)
  assert.equal(s2.dsh.total, 20)

  // 全部不可用时仍返回 ok: true 且 anyAvailable: false（前端静默跳过）
  const s3 = await getQuotasSnapshot({
    now: 200_000,
    bypassCache: true,
    readDsh: async () => ({ available: false, provider: 'dsh', reason: 'not-configured' }),
    readCodex: async () => ({ available: false, provider: 'codex', reason: 'not-installed' }),
    readAntigravity: async () => ({ available: false, provider: 'antigravity', reason: 'not-installed' }),
    readClaude: async () => ({ available: false, provider: 'claude', reason: 'not-configured' }),
  })
  assert.equal(s3.ok, true)
  assert.equal(s3.anyAvailable, false)
})

test('v0.11.0: client.js 原生首页接管、非全屏优先(@container)响应布局、侧栏/看板折叠阈值与中英文对称', async () => {
  const clientSrc = await readFile(path.resolve(process.cwd(), 'client.js'), 'utf8')

  // 1. 原生接管 DSH 首页（main slot + sidebar.panellist + brand logo + 向后兼容降级）
  assert.match(clientSrc, /(?:const|var) HOME_PANEL_ID = ['"]home['"]/, '应定义 HOME_PANEL_ID = home')
  assert.match(clientSrc, /(?:const|var) HOME_FALLBACK_PANEL_ID = ['"]persona-home['"]/, '应保留 dsh-home 共存时的降级 panelId')
  assert.ok(clientSrc.includes('function HomePanelIcon('), '应提供侧栏首页图标')
  assert.ok(clientSrc.includes('function installBrandHomeEntry('), '应拦截展开态左上角 brandIdentity 点击回首页')
  assert.match(clientSrc, /button\.querySelector\(['"]\[class\*=\\?"brandIdentity\\?"\]['"]\)/, '应仅拦截展开态 brandIdentity，放行折叠态 railMark')
  assert.ok(clientSrc.includes('order: -10'), '侧栏首页入口应排在顶部（order: -10）')
  assert.ok(clientSrc.includes('ctx.layout.selectPanel(resolvedHomePanelId)'), '启动默认落地应切到原生指挥台首页')
  assert.ok(clientSrc.includes('hasExternalHomePanel'), '应检测外部 home 槽以兼容未来重新启用 dsh-home')

  // 2. 非全屏优先（Compact-first / Container-first）响应式布局检验
  assert.ok(clientSrc.includes('container-type: inline-size;'), '首页主容器必须开启 container-type: inline-size')
  assert.ok(clientSrc.includes('container-name: dsh-home;'), '首页主容器应命名 dsh-home 容器')
  assert.ok(clientSrc.includes('@container dsh-home (min-width: 860px)'), '宽容器 (>= 860px) 才展开双栏')
  assert.ok(clientSrc.includes('@container dsh-home (max-width: 520px)'), '超窄容器 (<= 520px) 应支持按钮与卡片优雅折行')
  assert.ok(clientSrc.includes('overflow-x: hidden;'), '首页主容器应禁止横向滚动溢出')

  // 校验默认单栏、宽容器双栏且无黑底嵌套 max-height 滚动框
  const columnsIdx = clientSrc.indexOf('.dsh-home-columns {')
  assert.ok(columnsIdx > 0)
  const defaultColumnsBlock = clientSrc.slice(columnsIdx, clientSrc.indexOf('}', columnsIdx))
  assert.ok(
    defaultColumnsBlock.includes('grid-template-columns: minmax(0, 1fr);'),
    '非全屏优先：.dsh-home-columns 默认应为单栏 minmax(0, 1fr)',
  )
  const wideIdx = clientSrc.indexOf('@container dsh-home (min-width: 860px)')
  const wideBlock = clientSrc.slice(wideIdx, wideIdx + 900)
  assert.ok(
    wideBlock.includes('grid-template-columns: minmax(0, 5fr) minmax(0, 7fr);'),
    '宽容器 (>= 860px) 应平滑展开为 5:7 双栏',
  )
  const homeCssStart = clientSrc.indexOf('/* Native Glass Command Home')
  const homeCssEnd = clientSrc.indexOf('/* Phase 2: Cross-engine analytics')
  assert.ok(homeCssStart > 0 && homeCssEnd > homeCssStart, '应存在独立的原生首页样式块')
  const homeCss = clientSrc.slice(homeCssStart, homeCssEnd)
  assert.ok(!homeCss.includes('max-height: 210px;'), '不应再存在旧版 210px 嵌套滚动小框')
  assert.ok(!/min-width:\s*(?:[2-9]\d\d|\d{4,})px/.test(homeCss.replace(/@container[^{]+/g, '')), '首页样式不应写死大 min-width 导致窄窗溢出')

  // 3. 双轨快速发起（回车 DSH 快问 / 主按钮派发 Persona 长任务）
  assert.ok(clientSrc.includes('handleQuickDshSubmit'), '输入框回车应触发 DSH 快问')
  assert.ok(clientSrc.includes('nav.startDshSession(trimmed)'), '回车应将输入内容带入 DSH 快问')
  assert.ok(clientSrc.includes('handleDispatchPersonaTask'), '主按钮应派发 Persona 长任务')
  assert.match(clientSrc, /QUOTAS_PATH = ['"]\/api\/dsh-persona-panel\/quotas['"]/, '第二屏应接入额度接口')
  assert.match(clientSrc, /['"]data-module['"]:\s*['"]provider-quotas['"]/, '第二屏应包含额度进度条模块')
  assert.match(clientSrc, /['"]data-module['"]:\s*['"]recent-deliveries['"]/, '右栏应包含紧凑最近交付区')

  // 4. 侧栏与看板长任务折叠阈值（默认 6 条 + 展开更多）
  assert.ok(clientSrc.includes('SIDEBAR_TASKS_DEFAULT_LIMIT = 6'), '左侧栏长任务默认应限制前 6 条')
  assert.ok(clientSrc.includes('HOME_TASKS_DEFAULT_LIMIT = 6'), '首页看板长任务默认应限制前 6 条')
  assert.match(clientSrc, /['"]data-action['"]:\s*['"]toggle-sidebar-tasks['"]/, '左侧栏应提供展开更多/收起按钮')
  assert.match(clientSrc, /['"]data-action['"]:\s*['"]toggle-home-tasks['"]/, '首页看板应提供展开全部/收起按钮')

  // 5. 新增中英文 i18n 键对称检查
  const zhBlock = clientSrc.slice(clientSrc.indexOf('zh: {'), clientSrc.indexOf('en: {'))
  const enBlock = clientSrc.slice(clientSrc.indexOf('en: {'), clientSrc.indexOf('// === 3. Styles ==='))
  for (const key of [
    'att.expandMoreTasks',
    'att.collapseTasks',
    'home.panelTitle',
    'home.greetingMorning',
    'home.greetingAfternoon',
    'home.greetingEvening',
    'home.emptyNeedsClean',
    'home.handleNow',
    'home.expandAllTasks',
    'home.collapseTasks',
    'home.quoteAction',
    'home.quotasTitle',
    'home.quotasRefresh',
    'home.quotaDsh',
    'home.quotaCodex',
    'home.quotaAntigravity',
    'home.quotaRemaining',
  ]) {
    assert.ok(zhBlock.includes(`'${key}':`) || zhBlock.includes(`"${key}":`), `zh 字典缺少 ${key}`)
    assert.ok(enBlock.includes(`'${key}':`) || enBlock.includes(`"${key}":`), `en 字典缺少 ${key}`)
  }
})

test('v0.11.0: 嵌入模式 boot-inject 隐藏 Persona 侧边栏切换按钮及抽屉 scrim 遮罩层，杜绝空毛玻璃层', () => {
  assert.ok(
    GLASS_THEME_INJECT.includes('html[data-dsh-hide-sidebar="1"] [data-sidebar-column] + div[aria-hidden]'),
    '应隐藏紧跟在 [data-sidebar-column] 后的抽屉 scrim 遮罩层',
  )
  for (const selector of [
    'button[aria-label="侧边栏"]',
    'button[aria-label="切换侧边栏"]',
    'button[aria-label="展开侧边栏"]',
    'button[aria-label="收起侧边栏"]',
    'button[aria-label="Sidebar" i]',
    'button[aria-label="Toggle sidebar" i]',
    'header button[aria-label*="侧边栏"]',
    'header button[aria-label*="sidebar" i]',
    'header span:has(> button[aria-label*="侧边栏"])',
    'header span:has(> button[aria-label*="sidebar" i])',
    'header[data-chat-header] [data-sidebar-collapse]',
    'header[data-chat-header] [data-split-sidebar-toggle]',
    'header[data-chat-header] [data-header-divider]',
    'header[data-chat-header] [data-chat-eyebrow-stack] > :not([data-chat-title-row])',
    'aside[data-sidebar-rail]',
    '[data-mac-bay-tools]',
  ]) {
    assert.ok(
      GLASS_THEME_INJECT.includes(`html[data-dsh-hide-sidebar="1"] ${selector}`),
      `应隐藏 Persona 内部侧边栏开关或顶栏面包屑: ${selector}`,
    )
  }
  for (const invalidSelector of [
    '[data-quote-task]',
    '[data-sidebar-toggle]',
    '[data-chat-panel-toggle]',
    '[data-panel-toggle]',
  ]) {
    assert.ok(
      !GLASS_THEME_INJECT.includes(invalidSelector),
      `不应包含误伤或不存在的 v0.17 选择器: ${invalidSelector}`,
    )
  }
})
