import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import os from 'node:os'
import vm from 'node:vm'
import { mkdtemp, writeFile, readFile, stat, rm, realpath } from 'node:fs/promises'

import {
  GLASS_THEME_INJECT,
  MAX_PLAUSIBLE_TPS,
  buildDarkBootScript,
  computeEffectiveTurnMetrics,
  createTelemetryTracker,
  buildCrossEngineAnalytics,
  clearAnalyticsCache,
  readLocalPersonaConfig,
  clearPersonaConfigCache,
  startGlassProxy,
} from '../index.mjs'

async function makeTempDir(prefix = 'dsh-persona-stab-') {
  const raw = await mkdtemp(path.join(os.tmpdir(), prefix))
  return realpath(raw)
}

function runBootScriptHarness(parentOrigin = 'http://127.0.0.1:3000') {
  const html = buildDarkBootScript(parentOrigin)
  const match = html.match(/^<script>([\s\S]*)<\/script>$/)
  assert.ok(match, 'buildDarkBootScript 应返回 <script>...</script>')
  const scriptCode = match[1]

  const posted = []
  let clickHandler = null
  const storage = new Map()
  const docEl = {
    classList: { add() {}, remove() {} },
    dataset: {},
    style: { setProperty() {} },
  }
  const sandbox = {
    URL,
    window: null,
    parent: {
      postMessage(msg, origin) {
        posted.push({ msg: JSON.parse(JSON.stringify(msg)), origin })
      },
    },
    localStorage: {
      setItem(k, v) { storage.set(k, v) },
      removeItem(k) { storage.delete(k) },
      getItem(k) { return storage.get(k) ?? null },
    },
    document: {
      documentElement: docEl,
      addEventListener(type, fn) {
        if (type === 'click') clickHandler = fn
      },
    },
    location: {
      origin: 'http://127.0.0.1:18661',
      pathname: '/a',
    },
    history: {
      pushState() {},
      replaceState() {},
    },
    addEventListener() {},
  }
  sandbox.window = sandbox
  vm.runInNewContext(scriptCode, sandbox)
  assert.equal(typeof clickHandler, 'function', '应注册全局 click 监听')

  function clickLink(href, labelText = '') {
    posted.length = 0
    let prevented = false
    let stopped = false
    const linkEl = {
      nodeType: 1,
      textContent: labelText,
      getAttribute(name) {
        if (name === 'href') return href
        return ''
      },
      closest(sel) {
        if (sel === 'a') return linkEl
        return null
      },
    }
    clickHandler({
      defaultPrevented: false,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      button: 0,
      target: linkEl,
      preventDefault() { prevented = true },
      stopPropagation() { stopped = true },
    })
    return {
      prevented,
      stopped,
      preview: posted.find(p => p.msg?.type === 'dsh-persona-preview') || null,
    }
  }

  return { clickLink }
}

test('P1-1: 幽灵 working 会话超过宽限期自动收尾、停止轮询并落盘', async () => {
  const dir = await makeTempDir()
  try {
    const telemetryFile = path.join(dir, 'telemetry.jsonl')
    const tracker = createTelemetryTracker({
      telemetryFile,
      ghostGraceMs: 30_000,
      fetchRaw: async () => ({ rawList: [] }),
    })

    const t0 = 1_700_000_000_000
    // 1. 会话进入 working
    tracker.ingestRawSessions([
      {
        session_id: 'ghost-1',
        machine_id: 'm1',
        agent: 'codex',
        title: 'Ghost Session',
        model: 'gpt-5',
        status: 'working',
        output_tokens: 100,
        last_text: 'start',
      },
    ], t0)
    assert.equal(tracker.getStats().activeTurnsSize, 1)
    assert.equal(tracker.getStats().hasPollTimer, true)

    // 2. 会话从列表消失（仍在 30s 宽限期内）
    tracker.ingestRawSessions([], t0 + 10_000)
    assert.equal(tracker.getStats().activeTurnsSize, 1, '宽限期内尚未收尾')
    assert.equal(tracker.getStats().hasPollTimer, true)

    // 3. 超过宽限期（首次缺失在 t0+10_000，经过 30s -> t0+40_000）自动收尾并停止轮询
    tracker.ingestRawSessions([], t0 + 40_000)
    assert.equal(tracker.getStats().activeTurnsSize, 0, '幽灵会话应已被移除')
    assert.equal(tracker.getStats().hasPollTimer, false, '无活跃回合后应停止轮询')

    await tracker.flushPersisted()
    const raw = await readFile(telemetryFile, 'utf8')
    const rec = JSON.parse(raw.trim())
    assert.equal(rec.sessionId, 'ghost-1')
    assert.equal(rec.ghostClosed, true)

    tracker.close()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('P1-1: snapshots/lastTurnBySession 容量淘汰、telemetry.jsonl 轮转与统计解析缓存', async () => {
  const dir = await makeTempDir()
  try {
    const telemetryFile = path.join(dir, 'telemetry.jsonl')
    const tracker = createTelemetryTracker({
      telemetryFile,
      maxSnapshots: 5,
      maxLastTurns: 4,
      maxTelemetryBytes: 400,
      fetchRaw: async () => ({ rawList: [] }),
    })

    const baseTs = 1_700_000_000_000
    // 注入 10 个会话，验证 snapshots 被限制在 5 条以内
    const batch = []
    for (let i = 0; i < 10; i++) {
      batch.push({
        session_id: `sess-${i}`,
        machine_id: 'm1',
        agent: 'codex',
        title: `S${i}`,
        model: 'gpt-5',
        status: 'working',
        output_tokens: 10,
      })
    }
    tracker.ingestRawSessions(batch, baseTs)
    // 将所有会话切为 idle 触发落盘与淘汰
    tracker.ingestRawSessions(
      batch.map((s, i) => ({ ...s, status: 'idle', output_tokens: 50 + i })),
      baseTs + 2_000,
    )
    await tracker.flushPersisted()

    const stats = tracker.getStats()
    assert.ok(stats.snapshotsSize <= 5, `snapshotsSize 应不超过 5，实际 ${stats.snapshotsSize}`)
    assert.ok(stats.lastTurnsSize <= 4, `lastTurnsSize 应不超过 4，实际 ${stats.lastTurnsSize}`)

    // 验证 telemetry.jsonl 超 400 字节已滚动归档为 .1
    const rotated = await stat(`${telemetryFile}.1`)
    assert.ok(rotated.size >= 400, '应存在轮转归档 telemetry.jsonl.1')

    // 验证 buildCrossEngineAnalytics 按 mtimeMs+size 缓存解析结果
    clearAnalyticsCache()
    let readCount = 0
    const countingReadFile = async (p, enc) => {
      if (p === telemetryFile) readCount += 1
      return readFile(p, enc)
    }
    const ledgerFile = path.join(dir, 'missing-ledger.json')
    await buildCrossEngineAnalytics('all', { telemetryFile, ledgerFile, readFileImpl: countingReadFile })
    await buildCrossEngineAnalytics('all', { telemetryFile, ledgerFile, readFileImpl: countingReadFile })
    assert.equal(readCount, 1, '未修改的 telemetry.jsonl 第二次统计应命中缓存不重读文件')

    tracker.close()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('P1-5: parseHref 放行 Persona 站内导航与锚点/mailto，正确识别本地文件链接', () => {
  const { clickLink } = runBootScriptHarness('http://127.0.0.1:3000')

  const passthroughHrefs = [
    '/inbox',
    '/s/mac/abc',
    '/s/mac/readme.md',
    '/j/new',
    '/todos/123',
    '/persona/conv-1',
    '/settings/profile',
    '/dashboard',
    '#anchor',
    '#README.md',
    'mailto:user@example.com',
    'https://example.com/index.mjs',
  ]
  for (const href of passthroughHrefs) {
    const res = clickLink(href)
    assert.equal(res.prevented, false, `站内或非文件链接不应被拦截: ${href}`)
    assert.equal(res.preview, null, `不应触发文件预览: ${href}`)
  }

  // file://
  const fileUrlRes = clickLink('file:///Users/me/project/README.md#L10-L20')
  assert.equal(fileUrlRes.prevented, true)
  assert.deepEqual(fileUrlRes.preview?.msg, {
    type: 'dsh-persona-preview',
    path: '/Users/me/project/README.md',
    cwd: '',
    line: 10,
    endLine: 20,
  })

  // /file/raw
  const rawRes = clickLink('/file/raw?path=%2Ftmp%2Fa.ts&cwd=%2Ftmp', 'a.ts:12')
  assert.equal(rawRes.prevented, true)
  assert.deepEqual(rawRes.preview?.msg, {
    type: 'dsh-persona-preview',
    path: '/tmp/a.ts',
    cwd: '/tmp',
    line: 12,
    endLine: 12,
  })

  // 真实本地文件路径
  const absRes = clickLink('/Users/me/project/index.mjs#L5')
  assert.equal(absRes.prevented, true)
  assert.deepEqual(absRes.preview?.msg, {
    type: 'dsh-persona-preview',
    path: '/Users/me/project/index.mjs',
    cwd: '',
    line: 5,
    endLine: 5,
  })

  // 相对本地文件路径
  const relRes = clickLink('./src/app.ts:42')
  assert.equal(relRes.prevented, true)
  assert.deepEqual(relRes.preview?.msg, {
    type: 'dsh-persona-preview',
    path: './src/app.ts',
    cwd: '',
    line: 42,
    endLine: 42,
  })
})

test('P1-2 & P1-6: 代理固定端口与冲突顺延、超限 HTML 与压缩响应保护、上游超时', async () => {
  // 1. 占用一个端口，验证 startGlassProxy 优先绑定固定端口并在占用时顺延递增
  const blocker = net.createServer()
  await new Promise(resolve => blocker.listen(0, '127.0.0.1', resolve))
  const blockedPort = blocker.address().port

  const upstream = http.createServer((req, res) => {
    if (req.url === '/large') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      // 发送超过 maxHtmlBytes(256) 的分块 HTML
      res.write('<html><head></head><body>')
      res.write('A'.repeat(400))
      res.end('</body></html>')
      return
    }
    if (req.url === '/gzip') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-encoding': 'gzip',
      })
      res.end(Buffer.from('fake-gzip-bytes'))
      return
    }
    if (req.url === '/slow') {
      // 故意不响应触发超时
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end('<html><head></head><body>ok</body></html>')
  })
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve))
  const upstreamPort = upstream.address().port

  const proxy = startGlassProxy(null, {
    preferredPort: blockedPort,
    maxPort: blockedPort + 5,
    maxHtmlBytes: 256,
    httpTimeoutMs: 250,
    parentOrigins: ['http://127.0.0.1:3000'],
    readConfig: async () => ({
      protocol: 'http:',
      host: '127.0.0.1',
      port: upstreamPort,
      baseUrl: `http://127.0.0.1:${upstreamPort}`,
      token: 'test-token',
      remoteBlocked: false,
    }),
  })

  try {
    const proxyPort = await proxy.getPort()
    assert.ok(proxyPort > blockedPort && proxyPort <= blockedPort + 5, `被占用时应顺延递增，实际端口 ${proxyPort}`)
    const grant = proxy.issueEmbedSession()

    // 2. 正常小 HTML 应被注入毛玻璃样式
    const sameOriginHeaders = {
      accept: 'text/html',
      cookie: grant.cookieHeader,
      origin: `http://127.0.0.1:${proxyPort}`,
      'sec-fetch-site': 'same-origin',
    }
    const okRes = await fetch(`http://127.0.0.1:${proxyPort}/`, {
      headers: sameOriginHeaders,
    })
    assert.equal(okRes.status, 200)
    const okHtml = await okRes.text()
    assert.ok(okHtml.includes('dsh-persona-glass-theme'))

    // 3. 超限 HTML 应跳过注入并原样透传
    const largeRes = await fetch(`http://127.0.0.1:${proxyPort}/large`, {
      headers: sameOriginHeaders,
    })
    assert.equal(largeRes.status, 200)
    assert.equal(largeRes.headers.get('x-dsh-proxy-inject'), 'skipped-size-limit')
    const largeHtml = await largeRes.text()
    assert.ok(!largeHtml.includes('dsh-persona-glass-theme'), '超限 HTML 不应被缓冲注入')
    assert.ok(largeHtml.includes('A'.repeat(400)))

    // 4. 压缩响应（content-encoding: gzip）应跳过注入防乱码
    const gzipRes = await new Promise((resolve, reject) => {
      const req = http.get(
        {
          hostname: '127.0.0.1',
          port: proxyPort,
          path: '/gzip',
          headers: sameOriginHeaders,
        },
        (res) => {
          const chunks = []
          res.on('data', c => chunks.push(c))
          res.on('end', () => resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          }))
        },
      )
      req.on('error', reject)
    })
    assert.equal(gzipRes.status, 200)
    assert.equal(gzipRes.headers['x-dsh-proxy-inject'], 'skipped-encoding')
    assert.equal(gzipRes.body, 'fake-gzip-bytes')

    // 5. 上游超时返回 504
    const slowRes = await fetch(`http://127.0.0.1:${proxyPort}/slow`, {
      headers: { ...sameOriginHeaders, accept: 'application/json' },
    })
    assert.equal(slowRes.status, 504)
  } finally {
    proxy.close()
    upstream.closeAllConnections?.()
    upstream.close()
    blocker.close()
  }
})

test('P1-7: readLocalPersonaConfig 按 TTL 与 mtimeMs+size 缓存 hub.json', async () => {
  const dir = await makeTempDir()
  try {
    clearPersonaConfigCache()
    const cfgPath = path.join(dir, 'hub.json')
    await writeFile(cfgPath, JSON.stringify({ listen: '127.0.0.1:18660', token: 'tok-v1' }), 'utf8')

    let readCalls = 0
    const countingReadFile = async (p, enc) => {
      readCalls += 1
      return readFile(p, enc)
    }

    const t0 = 1_700_000_000_000
    const c1 = await readLocalPersonaConfig({
      configPath: cfgPath,
      tokenFile: path.join(dir, 'persona-token'),
      env: {},
      now: t0,
      cacheTtlMs: 2_000,
      readFileImpl: countingReadFile,
    })
    assert.equal(c1.token, 'tok-v1')
    assert.equal(readCalls, 1)

    // TTL 内再次读取不重读文件
    const c2 = await readLocalPersonaConfig({
      configPath: cfgPath,
      tokenFile: path.join(dir, 'persona-token'),
      env: {},
      now: t0 + 500,
      cacheTtlMs: 2_000,
      readFileImpl: countingReadFile,
    })
    assert.equal(c2.token, 'tok-v1')
    assert.equal(readCalls, 1)

    // 超过 TTL 但文件 mtimeMs+size 未变，仍不重读文件
    const c3 = await readLocalPersonaConfig({
      configPath: cfgPath,
      tokenFile: path.join(dir, 'persona-token'),
      env: {},
      now: t0 + 5_000,
      cacheTtlMs: 2_000,
      readFileImpl: countingReadFile,
    })
    assert.equal(c3.token, 'tok-v1')
    assert.equal(readCalls, 1)

    // 文件内容变更后（size 变化），超过 TTL 后刷新缓存
    await writeFile(cfgPath, JSON.stringify({ listen: '127.0.0.1:19000', token: 'tok-v2-longer' }), 'utf8')
    const c4 = await readLocalPersonaConfig({
      configPath: cfgPath,
      tokenFile: path.join(dir, 'persona-token'),
      env: {},
      now: t0 + 10_000,
      cacheTtlMs: 2_000,
      readFileImpl: countingReadFile,
    })
    assert.equal(c4.token, 'tok-v2-longer')
    assert.equal(c4.port, 19000)
    assert.equal(readCalls, 2)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('P1-8: buildCrossEngineAnalytics 完整统计 personaTokens 并容错忽略历史 claude，30d 不截断且自然日口径一致', async () => {
  const dir = await makeTempDir()
  try {
    clearAnalyticsCache()
    const telemetryFile = path.join(dir, 'telemetry.jsonl')
    const ledgerFile = path.join(dir, 'ledger.json')

    // 构造固定本地时间：2026-06-25 15:00:00
    const now = new Date(2026, 5, 25, 15, 0, 0, 0).getTime()
    const dayMs = 86_400_000
    const records = []

    // 跨 20 天每天写入 1 条记录，包含 persona、agy、codex、dsh，另附 1 条历史 claude 验证容错忽略
    for (let offset = 0; offset < 20; offset++) {
      const ts = now - offset * dayMs
      const source = offset % 4 === 0 ? 'dsh' : offset % 4 === 1 ? 'persona' : offset % 4 === 2 ? 'agy' : 'codex'
      records.push({
        ts,
        source,
        sessionId: `s-${offset}`,
        model: `${source}-model`,
        deltaTokens: 100,
        totalMs: 1000,
        ttftMs: 200,
        tokPerSec: 50,
        contextPercent: 25,
      })
    }
    records.push({
      ts: now,
      source: 'claude',
      sessionId: 'legacy-claude',
      model: 'claude-sonnet-4',
      deltaTokens: 999,
      totalMs: 1000,
      ttftMs: 200,
      tokPerSec: 50,
      contextPercent: 25,
    })
    await writeFile(telemetryFile, records.map(r => JSON.stringify(r)).join('\n') + '\n', 'utf8')
    await writeFile(ledgerFile, JSON.stringify({ sessions: {} }), 'utf8')

    // 1. 30d 不应被截断为 14 天，历史 claude 被忽略，persona 独立统计
    const res30 = await buildCrossEngineAnalytics('30d', { telemetryFile, ledgerFile, now })
    assert.equal(res30.daily.length, 20, '30d 每日趋势不应被静默截断为 14 天')
    assert.equal('claude' in res30.summary.bySource, false)
    assert.equal(res30.summary.bySource.persona.turns, 5)
    assert.equal(res30.summary.bySource.persona.outputTokens, 500)
    assert.equal(res30.summary.totalTurns, 20)
    assert.equal(res30.summary.totalOutputTokens, 2000)

    const personaDays = res30.daily.filter(d => d.personaTokens > 0)
    assert.equal(personaDays.length, 5)

    // 2. 7d 窗口应精确包含今天及前 6 天（共 7 个自然日）
    const res7 = await buildCrossEngineAnalytics('7d', { telemetryFile, ledgerFile, now })
    assert.equal(res7.daily.length, 7)
    assert.equal(res7.summary.totalTurns, 7)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('P1-3/P1-4/P1-7/P1-8: client.js 前端性能优化、竞态清理、按需归档与统计修复回归检查', async () => {
  const clientSrc = await readFile(path.resolve(process.cwd(), 'client.js'), 'utf8')

  // P1-3: TelemetryBar / PreviewCodeView / PreviewMarkdownView 拆分与 memo 化
  assert.match(clientSrc, /(?:const|var) TelemetryBar = React\.memo\(/, '应拆出 React.memo 的 TelemetryBar')
  assert.match(clientSrc, /(?:const|var) PreviewCodeView = React\.memo\(/, '应拆出 React.memo 的 PreviewCodeView')
  assert.match(clientSrc, /(?:const|var) PreviewMarkdownView = React\.memo\(/, '应拆出 React.memo 的 PreviewMarkdownView')
  assert.match(clientSrc, /PREVIEW_CHUNK_LINES\s*=\s*(?:2000|2e3)/, '超长文件预览应有 2000 行分块上限')

  // P1-4: AbortController 与拖拽仅在 mouseup 持久化
  assert.ok(clientSrc.includes('new AbortController()'), '异步拉取应使用 AbortController')
  assert.ok(clientSrc.includes('dragCleanupRef'), '拖拽监听应在卸载时可清理')
  assert.ok(clientSrc.includes('copiedTimerRef'), 'copied timer 应在卸载时可清理')

  // P1-7: 按需归档与 visibilityState 感知
  assert.ok(clientSrc.includes('includeArchived=1'), '侧栏归档应按需传 includeArchived=1')
  assert.match(clientSrc, /document\.addEventListener\(['"]visibilitychange['"]/, '轮询应监听 visibilitychange')

  // P1-8: 统计页隐藏浏览器打开按钮、支持 personaTokens 且已移除 claudeTokens
  assert.ok(clientSrc.includes('!isAnalyticsRoute &&'), '统计页应隐藏指向 /__analytics__ 的外链按钮')
  assert.ok(!clientSrc.includes('d.claudeTokens'), '每日趋势图不应再绘制 claudeTokens')
  assert.ok(clientSrc.includes('d.personaTokens'), '每日趋势图应绘制 personaTokens')
})

test('0.9.0 遥测清洗: computeEffectiveTurnMetrics 过滤 AGY 批量刷 token 与跨轮回填失真', () => {
  // 正常流式吞吐保持原样
  const normal = computeEffectiveTurnMetrics({
    deltaTokens: 300,
    decodeMs: 3000,
    totalMs: 4200,
    ttftMs: 1200,
  })
  assert.equal(normal.tokPerSec, 100)
  assert.equal(normal.ttftMs, 1200)
  assert.equal(normal.batchArtifact, false)

  // decodeMs 过短导致 tok/s 暴涨超 MAX_PLAUSIBLE_TPS，回退到 e2eTps 并清空失真 ttftMs
  const burst = computeEffectiveTurnMetrics({
    deltaTokens: 1200,
    decodeMs: 500, // 2400 tok/s > 500
    totalMs: 12000, // 100 tok/s <= 500
    ttftMs: 11500,
  })
  assert.equal(burst.tokPerSec, 100)
  assert.equal(burst.ttftMs, null)
  assert.equal(burst.batchArtifact, true)

  // 跨轮回填直接过滤 tokPerSec 与 ttftMs
  const backfill = computeEffectiveTurnMetrics({
    deltaTokens: 800,
    decodeMs: 2000,
    totalMs: 4000,
    ttftMs: 500,
    crossTurnBackfill: true,
  })
  assert.equal(backfill.tokPerSec, null)
  assert.equal(backfill.ttftMs, null)
  assert.equal(backfill.batchArtifact, true)
  assert.equal(MAX_PLAUSIBLE_TPS, 500)
})

test('0.9.0 嵌入式样式: [data-chat-dock] 移除 backdrop-filter 防止 fixed 弹窗截断并保留抽屉变量', () => {
  assert.ok(GLASS_THEME_INJECT.includes('--assistant-dock-open-max: min(74vh, 680px) !important;'))
  assert.ok(GLASS_THEME_INJECT.includes('--assistant-dock-verify-preview-max: min(78vh, 740px) !important;'))
  assert.match(GLASS_THEME_INJECT, /\[data-chat-dock\]\s*\{[^}]*backdrop-filter:\s*none\s*!important;/s)
  assert.ok(GLASS_THEME_INJECT.includes('[data-chat-dock]:has([data-chat-dock-above]:not(:empty))'))
})
