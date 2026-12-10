import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import vm from 'node:vm'
import { readdir, readFile } from 'node:fs/promises'

import * as hostModule from '../index.mjs'
import {
  GLASS_THEME_VARS,
  GLASS_THEME_INJECT,
  buildDarkBootScript,
  injectGlassThemeHtml,
  classifySource,
  folderName,
  readLocalPersonaConfig,
  clearPersonaConfigCache,
} from '../index.mjs'

const ROOT_DIR = path.resolve(process.cwd())

test('P2-Arch: 根 index.mjs 保持完整 re-export 且 package.json 配置 engines 与 src/ 打包目录', async () => {
  const expectedExports = [
    'name',
    'LAUNCH_PATH',
    'SESSIONS_PATH',
    'FILE_PATH',
    'TELEMETRY_PATH',
    'ARCHIVE_PATH',
    'ANALYTICS_PATH',
    'normalizeHttpOrigin',
    'isLoopbackHost',
    'formatHostHeader',
    'parsePersonaUrl',
    'validateExternalBase',
    'validateWriteRequest',
    'clearPersonaConfigCache',
    'readLocalPersonaConfig',
    'GLASS_THEME_VARS',
    'GLASS_THEME_INJECT',
    'buildDarkBootScript',
    'injectGlassThemeHtml',
    'extractSendTarget',
    'createTelemetryTracker',
    'togglePersonaArchive',
    'clearAnalyticsCache',
    'buildCrossEngineAnalytics',
    'startGlassProxy',
    'isSensitivePath',
    'resolveAllowedRoots',
    'serveLocalFile',
    'classifySource',
    'folderName',
    'apply',
  ]
  for (const key of expectedExports) {
    assert.ok(key in hostModule, `index.mjs 应导出 ${key}`)
  }

  const serverFiles = await readdir(path.join(ROOT_DIR, 'src', 'server'))
  const distServerFiles = await readdir(path.join(ROOT_DIR, 'dist', 'server'))
  for (const base of [
    'constants',
    'logger',
    'security',
    'config',
    'boot-inject',
    'proxy',
    'telemetry',
    'sessions',
    'analytics',
    'file-preview',
  ]) {
    assert.ok(serverFiles.includes(`${base}.ts`), `src/server/ 应包含 ${base}.ts`)
    assert.ok(distServerFiles.includes(`${base}.mjs`), `dist/server/ 应包含 ${base}.mjs`)
  }

  const pkg = JSON.parse(await readFile(path.join(ROOT_DIR, 'package.json'), 'utf8'))
  assert.equal(pkg.engines?.node, '>=18.14.0')
  assert.equal(pkg.engines?.dsh, '>=0.2.1-rc.5')
  assert.ok(Array.isArray(pkg.files) && pkg.files.includes('dist/'), 'package.json files 应包含 dist/')
})

test('P2-1/P2-2: 主题变量在 boot script 与 GLASS_THEME_INJECT 中完全一致，且带属性 <head> 注入正常', () => {
  const bootScript = buildDarkBootScript('http://127.0.0.1:3000')
  for (const [prop, value] of GLASS_THEME_VARS) {
    assert.ok(
      bootScript.includes(JSON.stringify([prop, value])),
      `boot script 应包含统一变量 ${prop}: ${value}`,
    )
    assert.ok(
      GLASS_THEME_INJECT.includes(`${prop}: ${value} !important;`),
      `GLASS_THEME_INJECT 应包含统一变量 ${prop}: ${value}`,
    )
  }
  // 不应再出现旧冲突值 .34 / .46 与 .36 / .56 混用
  assert.ok(!bootScript.includes('["--surface","rgba(18, 20, 26, 0.34)"]'), 'boot script 不应保留旧 --surface 值 0.34')
  assert.ok(!bootScript.includes('["--field","rgba(18, 20, 26, 0.46)"]'), 'boot script 不应保留旧 --field 值 0.46')

  // 带属性的 <head data-theme="dark" lang="zh"> 与大写 </HEAD> 注入
  const htmlWithAttr = '<!doctype html><html><head data-theme="dark" lang="zh"><meta name="color-scheme" content="light"><title>Persona</title></HEAD><body>ok</body></html>'
  const injected = injectGlassThemeHtml(htmlWithAttr, 'http://127.0.0.1:3000')
  assert.ok(injected.includes('<head data-theme="dark" lang="zh">\n<script>'), '应在带属性 <head> 标签后注入 boot script')
  assert.ok(injected.includes('<meta name="color-scheme" content="dark" />'), '应将 color-scheme 改写为 dark')
  assert.ok(injected.includes('</style>\n</HEAD>'), '应在 </HEAD> 前注入毛玻璃样式')

  // 无 <head> 标签时回退注入到顶部
  const bareHtml = '<div>hello</div>'
  const injectedBare = injectGlassThemeHtml(bareHtml, 'http://127.0.0.1:3000')
  assert.ok(injectedBare.includes('<script>') && injectedBare.includes('id="dsh-persona-glass-theme"'))
})

test('P2-Cleanup: 移除死代码 readLocalPersonaToken、合并重复辅助函数并输出脱敏告警日志', async () => {
  const indexSrc = await readFile(path.join(ROOT_DIR, 'index.mjs'), 'utf8')
  const serverDir = path.join(ROOT_DIR, 'src', 'server')
  const serverFiles = await readdir(serverDir)
  let allServerSrc = indexSrc
  for (const f of serverFiles) {
    if (f.endsWith('.ts') || f.endsWith('.mjs')) {
      allServerSrc += '\n' + await readFile(path.join(serverDir, f), 'utf8')
    }
  }
  assert.ok(!allServerSrc.includes('readLocalPersonaToken'), '不应残留死函数 readLocalPersonaToken')
  assert.ok(!allServerSrc.includes('classifySidebarSource'), '不应残留重复函数 classifySidebarSource')
  assert.ok(!allServerSrc.includes('workspaceNameFromCwd'), '不应残留重复函数 workspaceNameFromCwd')

  // 验证统一后的 classifySource 与 folderName 行为
  assert.equal(classifySource({ agent: 'codex-cli' }), 'codex')
  assert.equal(classifySource({ agent: 'antigravity-desktop' }), 'agy')
  assert.equal(classifySource({ agent: 'claude-code' }), 'claude')
  assert.equal(classifySource({ assistant: true }, { includePersona: true }), 'persona')
  assert.equal(classifySource({ assistant: true }, { includePersona: false }), null)
  assert.equal(folderName('/Users/alice/repo/demo/'), 'demo')
  assert.equal(folderName(''), '未分组')

  // 验证配置解析异常时输出脱敏日志且绝不包含敏感 token
  clearPersonaConfigCache()
  const logs = []
  await readLocalPersonaConfig({
    configPath: '/virtual/broken-hub.json',
    bypassCache: true,
    statImpl: async () => ({ mtimeMs: 1, size: 10 }),
    readFileImpl: async () => '{broken-json-secret-token-xyz',
    logger: (entry) => logs.push(entry),
  })
  assert.equal(logs.length, 1)
  assert.equal(logs[0].stage, 'config.read')
  assert.ok(!JSON.stringify(logs[0]).includes('secret-token-xyz'), '脱敏日志不应泄露配置内容或 token')
})

test('P2-UX: Windows file:///C:/... 路径解析去掉多余前导斜杠（boot script 与 client.js 双端一致）', async () => {
  // 1. 验证 boot script parseHref
  const html = buildDarkBootScript('http://127.0.0.1:3000')
  const scriptCode = html.match(/^<script>([\s\S]*)<\/script>$/)[1]
  const posted = []
  let clickHandler = null
  const sandbox = {
    URL,
    window: null,
    parent: { postMessage(msg) { posted.push(JSON.parse(JSON.stringify(msg))) } },
    localStorage: { setItem() {}, removeItem() {}, getItem() { return null } },
    document: {
      documentElement: { classList: { add() {} }, dataset: {}, style: { setProperty() {} } },
      addEventListener(type, fn) { if (type === 'click') clickHandler = fn },
    },
    location: { origin: 'http://127.0.0.1:18661', pathname: '/a' },
    history: { pushState() {}, replaceState() {} },
    addEventListener() {},
  }
  sandbox.window = sandbox
  vm.runInNewContext(scriptCode, sandbox)

  const linkEl = {
    nodeType: 1,
    textContent: 'README.md',
    getAttribute(name) { return name === 'href' ? 'file:///C:/Users/Alice/repo/README.md#L12-L20' : '' },
    closest(sel) { return sel === 'a' ? linkEl : null },
  }
  clickHandler({
    defaultPrevented: false,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    button: 0,
    target: linkEl,
    preventDefault() {},
    stopPropagation() {},
  })
  const previewMsg = posted.find(m => m.type === 'dsh-persona-preview')
  assert.ok(previewMsg)
  assert.equal(previewMsg.path, 'C:/Users/Alice/repo/README.md')
  assert.equal(previewMsg.line, 12)
  assert.equal(previewMsg.endLine, 20)

  // 2. 验证 client.js 中的 parseFileUri 实现
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  const fnMatch = clientSrc.match(/function parseFileUri\(href\)\s*\{[\s\S]*?\n    \}/)
  assert.ok(fnMatch, 'client.js 应定义 parseFileUri(href)')
  const parseFileUri = vm.runInNewContext(`(${fnMatch[0]})`, { URL })
  const parsedWin = parseFileUri('file:///C:/Users/Alice/My%20Repo/index.mjs#L5-L9')
  assert.deepEqual({ ...parsedWin }, { path: 'C:/Users/Alice/My Repo/index.mjs', line: 5, endLine: 9 })
  const parsedPosix = parseFileUri('file:///Users/alice/repo/index.mjs#L3')
  assert.deepEqual({ ...parsedPosix }, { path: '/Users/alice/repo/index.mjs', line: 3, endLine: 3 })
})

test('P2-UX & CI: client.js 体验打磨、去重、无硬编码中文，README 与 CI 工作流完备', async () => {
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')

  // Escape 仅在预览区获焦且无其他模态框时关闭当前 Tab
  assert.ok(clientSrc.includes('previewPanelRef'), '应持有预览面板 DOM ref')
  assert.ok(clientSrc.includes('previewEl.contains(activeEl)'), 'Escape 应判断焦点位于预览区域内')
  assert.ok(clientSrc.includes('closeTab(activeTab.id)'), 'Escape 应仅关闭当前激活 Tab')
  assert.ok(!clientSrc.includes('setTabs([])'), 'Escape 不应一把清空全部预览 Tab')

  // mdMode 按每个 Tab 独立保存
  assert.ok(!/React\.useState\(['"]rendered['"]\)/.test(clientSrc), 'mdMode 不应再是全局单一 state')
  assert.match(clientSrc, /const activeMdMode = activeTab\?\.mdMode \|\| ['"]rendered['"]/, '应从 activeTab 读取独立 mdMode')
  assert.ok(clientSrc.includes('toggleActiveMdMode'), '应仅切换当前 Tab 的 mdMode')

  // 刷新优先保留 observedRoute
  assert.ok(clientSrc.includes('const handleReload = () =>'), '应定义 handleReload')
  assert.ok(clientSrc.includes('observedRoute !== iframeRoute'), '刷新应优先同步 observedRoute')

  // 统计页用 CSS display: none 隐藏 iframe 而非销毁重建，且设置 referrerPolicy
  assert.match(clientSrc, /style:\s*\{\s*display:\s*isAnalyticsRoute\s*\?\s*['"]none['"]\s*:\s*void 0|style:\s*\{\s*display:\s*isAnalyticsRoute\s*\?\s*['"]none['"]\s*:\s*undefined/, '切换统计页时应用 display: none 隐藏 iframe')
  assert.match(clientSrc, /referrerPolicy:\s*['"]no-referrer['"]/, 'iframe 应设置 referrerPolicy="no-referrer"')

  // 启动自动跳转受开关与用户导航状态控制
  assert.match(clientSrc, /AUTO_LANDING_KEY\s*=\s*['"]dsh-persona-panel:auto-landing['"]/, '应支持 auto-landing 开关')
  assert.match(clientSrc, /if \(!isAutoLandingEnabled\(\) \|\| (?:userNavigated|runtime\.hasUserNavigated\(\))\)/, '用户手动导航后不应被启动探测抢占')

  // 侧栏超过 80 条展示真实总数并提供加载更多按钮
  assert.ok(clientSrc.includes('SIDEBAR_PAGE_SIZE = 80'), '侧栏分页大小应为 80')
  assert.ok(!clientSrc.includes('return filtered.slice(0, 80)'), '侧栏不应硬截断总数为 80')
  assert.ok(clientSrc.includes('dsh-unified-ws-loadmore'), '侧栏应提供加载更多按钮')

  // 工具函数去重：统一 formatSourceLabel，无残余硬编码中文（dictionaries 之外）
  assert.match(clientSrc, /function formatSourceLabel\(src\b/, '应统一 formatSourceLabel')
  const dictEndIdx = clientSrc.indexOf('// === 3. Styles ===')
  assert.ok(dictEndIdx > 0)
  const afterDict = clientSrc.slice(dictEndIdx)
  assert.ok(!/[\u4e00-\u9fa5]/.test(afterDict), 'dictionaries 之外不应残留硬编码中文')

  // README 去掉硬编码版本号并补充环境变量与 npm test 说明
  const readme = await readFile(path.join(ROOT_DIR, 'README.md'), 'utf8')
  assert.ok(!readme.includes('dsh-persona-panel-0.8.3.tgz'), 'README 不应包含硬编码版本号 0.8.3')
  assert.ok(readme.includes('dsh-persona-panel-<version>.tgz'), 'README 应使用 <version> 占位')
  assert.ok(readme.includes('npm test'), 'README 应包含 npm test 说明')
  assert.ok(readme.includes('DSH_PERSONA_ALLOWED_ROOTS'))
  assert.ok(readme.includes('DSH_PERSONA_ALLOW_REMOTE'))
  assert.ok(readme.includes('DSH_PERSONA_PROXY_PORT'))

  // CI 工作流检查
  const ci = await readFile(path.join(ROOT_DIR, '.github', 'workflows', 'ci.yml'), 'utf8')
  assert.ok(ci.includes('node-version: \'20\'') || ci.includes('node-version: 20'))
  assert.ok(ci.includes('node --check'))
  assert.ok(ci.includes('npm test'))
})
