import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import plugin, {
  DEFAULT_DOC_FAVORITES,
  DEFAULT_ROUTES,
  DEFAULT_SETTINGS,
  DOCS_PATH,
  buildDarkBootScript,
  buildGlassThemeInject,
  handleDocsMutation,
  handleSettingsMutation,
  injectGlassThemeHtml,
  listFavoriteDocs,
  loadFavoriteDocsConfig,
  mergeSettingsLayers,
  readFavoriteDoc,
  reorderFavoriteDocs,
  toggleFavoriteDocCheckbox,
  validateFavoriteDocPath,
} from '../index.mjs'

test('docs: 默认收藏为空且不含任何个人路径，支持注入合成默认路径且不存在时不报错', async () => {
  assert.deepEqual(Array.from(DEFAULT_DOC_FAVORITES), [])

  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-docs-def-'))
  try {
    const workspaceDir = path.join(tmpDir, 'workspace')
    await mkdir(workspaceDir, { recursive: true })
    const existingMd = path.join(workspaceDir, 'guide.md')
    const missingMd = path.join(workspaceDir, 'missing.md')
    await writeFile(existingMd, '# 指南\n\n- [ ] 待办事项\n', 'utf8')

    const docsFile = path.join(tmpDir, 'doc-favorites.json')
    const list = await listFavoriteDocs({
      docsFile,
      homeDir: tmpDir,
      allowedRoots: [workspaceDir],
      defaultFavorites: [existingMd, missingMd],
    })
    assert.equal(list.ok, true)
    assert.equal(list.isDefault, true)
    assert.equal(list.items.length, 2)
    assert.equal(list.items[0].exists, true)
    assert.equal(list.items[0].title, 'guide')
    assert.equal(list.items[1].exists, false)
    assert.equal(list.items[1].title, 'missing')

    const readMissing = await readFavoriteDoc(missingMd, {
      docsFile,
      homeDir: tmpDir,
      allowedRoots: [workspaceDir],
      defaultFavorites: [existingMd, missingMd],
    })
    assert.equal(readMissing.ok, false)
    assert.equal(readMissing.status, 404)
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test('docs: 支持持久化添加/移除/重置收藏、复选框打勾回写与严格白名单安全边界', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-docs-ops-'))
  try {
    const workspaceDir = path.join(tmpDir, 'workspace')
    const outsideDir = path.join(tmpDir, 'outside')
    await mkdir(workspaceDir, { recursive: true })
    await mkdir(outsideDir, { recursive: true })

    const docsFile = path.join(tmpDir, 'doc-favorites.json')
    const mdPath = path.join(workspaceDir, 'checklist.md')
    const unfavPath = path.join(workspaceDir, 'unfavorited.md')
    const outsideMdPath = path.join(outsideDir, 'outside.md')
    const secretDir = path.join(tmpDir, '.persona')
    const hubJson = path.join(secretDir, 'hub.json')
    const evilLink = path.join(workspaceDir, 'evil.md')
    await mkdir(secretDir, { recursive: true })
    await writeFile(mdPath, '# 清单\n\n- [ ] 第一项 [Docs](https://example.com/docs)\n- [x] 第二项\n', 'utf8')
    await writeFile(unfavPath, '# 未收藏\n', 'utf8')
    await writeFile(outsideMdPath, '# 越界文件\n', 'utf8')
    await writeFile(hubJson, '{"token":"secret"}\n', 'utf8')
    await symlink(hubJson, evilLink)

    const docOpts = { docsFile, homeDir: tmpDir, allowedRoots: [workspaceDir], defaultFavorites: [] }

    // Safety validation (including pre-expansion ~/.. traversal check)
    assert.equal(validateFavoriteDocPath('/tmp/not-md.txt').ok, false)
    assert.equal(validateFavoriteDocPath('/tmp/../secret.md').ok, false)
    assert.equal(validateFavoriteDocPath('~/../secret.md', { homeDir: tmpDir }).ok, false)
    assert.equal(validateFavoriteDocPath(path.join(tmpDir, '.ssh', 'id_rsa.md'), { homeDir: tmpDir }).ok, false)
    assert.equal(validateFavoriteDocPath(path.join(tmpDir, '.env.md'), { homeDir: tmpDir }).ok, false)
    assert.equal(validateFavoriteDocPath(hubJson, { homeDir: tmpDir }).ok, false)

    // Path outside allowedRoots is rejected with 403 on add
    const deniedOutsideAdd = await handleDocsMutation({ action: 'add', path: outsideMdPath }, docOpts)
    assert.equal(deniedOutsideAdd.ok, false)
    assert.equal(deniedOutsideAdd.status, 403)

    // Add favorite inside allowedRoots
    const added = await handleDocsMutation(
      { action: 'add', path: mdPath },
      docOpts,
    )
    assert.equal(added.ok, true)
    assert.equal(added.items.length, 1)
    assert.equal(added.items[0].path, mdPath)

    // Unfavorited path is rejected with 403
    const deniedUnfav = await readFavoriteDoc(unfavPath, docOpts)
    assert.equal(deniedUnfav.ok, false)
    assert.equal(deniedUnfav.status, 403)

    // Symlink pointing to sensitive file (hub.json) is blocked on add and read
    const deniedAddLink = await handleDocsMutation({ action: 'add', path: evilLink }, docOpts)
    assert.equal(deniedAddLink.ok, false)
    assert.equal(deniedAddLink.status, 403)
    await writeFile(docsFile, JSON.stringify({ version: 1, items: [{ path: evilLink }, { path: mdPath }] }), 'utf8')
    const deniedLink = await readFavoriteDoc(evilLink, docOpts)
    assert.equal(deniedLink.ok, false)
    assert.equal(deniedLink.status, 403)

    // Read valid favorite (includes SHA-256 revision)
    const readRes = await readFavoriteDoc(mdPath, docOpts)
    assert.equal(readRes.ok, true)
    assert.equal(typeof readRes.revision, 'string')
    assert.ok(readRes.revision.length >= 32)
    assert.match(readRes.content, /\[ \] 第一项/)

    // Toggle checkbox write-back
    const toggled = await toggleFavoriteDocCheckbox(mdPath, 2, true, { ...docOpts, expectedRevision: readRes.revision })
    assert.equal(toggled.ok, true)
    assert.notEqual(toggled.revision, readRes.revision)
    assert.match(toggled.content, /- \[x\] 第一项/)
    const diskAfter = await readFile(mdPath, 'utf8')
    assert.match(diskAfter, /- \[x\] 第一项/)

    // Stale expectedRevision rejected with 409 Conflict + latest content & revision
    const staleToggle = await toggleFavoriteDocCheckbox(mdPath, 3, false, {
      ...docOpts,
      expectedRevision: readRes.revision,
    })
    assert.equal(staleToggle.ok, false)
    assert.equal(staleToggle.status, 409)
    assert.equal(staleToggle.revision, toggled.revision)

    // Non-checkbox line rejected with 409
    const badLine = await toggleFavoriteDocCheckbox(mdPath, 0, true, docOpts)
    assert.equal(badLine.ok, false)
    assert.equal(badLine.status, 409)

    // Remove favorite
    const removed = await handleDocsMutation(
      { action: 'remove', path: mdPath },
      docOpts,
    )
    assert.equal(removed.ok, true)
    assert.equal(removed.items.some((x) => x.path === mdPath), false)

    // Reset restores defaults
    const reset = await handleDocsMutation(
      { action: 'reset' },
      { ...docOpts, defaultFavorites: [mdPath] },
    )
    assert.equal(reset.ok, true)
    assert.equal(reset.items.length, 1)
    assert.equal(reset.items[0].path, mdPath)
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test('docs route: index.mjs 注册 /api/dsh-persona-panel/docs 并强制读写安全校验', async () => {
  const routes = new Map()
  const cleanups = []
  const registerEffect = (fn) => {
    const dispose = fn()
    if (typeof dispose === 'function') cleanups.push(dispose)
  }
  const mockCtx = {
    effect: registerEffect,
    inject(_deps, fn) {
      fn({
        effect: registerEffect,
        get(name) {
          if (name === 'connection') {
            return {
              fetch: {
                register(cfg) {
                  routes.set(cfg.path, cfg)
                  return () => {}
                },
              },
            }
          }
          return undefined
        },
      })
    },
    get() { return undefined },
  }
  plugin.apply(mockCtx)
  try {
    const route = routes.get(DOCS_PATH)
    assert.ok(route, '应注册 DOCS_PATH 路由')
    assert.deepEqual(route.methods, ['GET', 'POST', 'DELETE'])

    // Cross-site GET rejected
    const badGet = await route.fetch(new Request(`http://127.0.0.1:3000${DOCS_PATH}`, {
      method: 'GET',
      headers: { host: '127.0.0.1:3000', 'sec-fetch-site': 'cross-site' },
    }))
    assert.equal(badGet.status, 403)

    // Same-origin GET succeeds
    const okGet = await route.fetch(new Request(`http://127.0.0.1:3000${DOCS_PATH}`, {
      method: 'GET',
      headers: { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000', 'sec-fetch-site': 'same-origin' },
    }))
    assert.equal(okGet.status, 200)
    const payload = await okGet.json()
    assert.equal(payload.ok, true)
    assert.ok(Array.isArray(payload.items))

    // POST without JSON content-type rejected
    const badPost = await route.fetch(new Request(`http://127.0.0.1:3000${DOCS_PATH}`, {
      method: 'POST',
      headers: { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000', 'sec-fetch-site': 'same-origin' },
      body: '{}',
    }))
    assert.equal(badPost.status, 415)
  } finally {
    for (const dispose of cleanups.reverse()) {
      try { dispose() } catch {}
    }
  }
})

test('pixel-toggle & routes: DEFAULT_ROUTES 包含文档页签，hidePersonaPixel 默认关闭且支持注入与实时热切换', async () => {
  assert.ok(DEFAULT_ROUTES.some((r) => r.id === 'docs' && r.path === '/__docs__'), 'DEFAULT_ROUTES 应包含 docs 路由')
  assert.equal(DEFAULT_SETTINGS.hidePersonaPixel, false, 'hidePersonaPixel 默认应关闭')

  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-pixel-'))
  try {
    const settingsFile = path.join(tmpDir, 'settings.json')
    const saved = await handleSettingsMutation({ hidePersonaPixel: true }, { settingsFile, env: {} })
    assert.equal(saved.ok, true)
    assert.equal(saved.settings.hidePersonaPixel, true)

    // Env overrides persisted setting
    const envMerged = mergeSettingsLayers({
      persisted: { hidePersonaPixel: true },
      env: { DSH_PERSONA_HIDE_PIXEL: 'false' },
    })
    assert.equal(envMerged.settings.hidePersonaPixel, false)
    assert.equal(envMerged.sources.hidePersonaPixel, 'env')
    assert.ok(envMerged.lockedByEnv.includes('hidePersonaPixel'))
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }

  const css = buildGlassThemeInject('smoky')
  assert.ok(css.includes('html[data-dsh-hide-pixel="1"]'), '注入 CSS 应包含 hidePersonaPixel 规则')
  assert.ok(css.includes('.persona-pixel') && css.includes('#persona-pixel'), 'CSS 规则应覆盖 persona-pixel 选择器')

  const scriptOn = buildDarkBootScript('http://127.0.0.1:3000', { glassPreset: 'smoky', hidePersonaPixel: true })
  assert.ok(scriptOn.includes('var HIDE_PIXEL=true;'), '开启时 boot script 应初始化 HIDE_PIXEL=true')
  assert.ok(scriptOn.includes('dsh-persona-prefs'), 'boot script 应支持 dsh-persona-prefs 实时切换')

  const htmlOff = injectGlassThemeHtml('<html><head></head><body></body></html>', 'http://127.0.0.1:3000', {
    glassPreset: 'smoky',
    hidePersonaPixel: false,
  })
  assert.ok(htmlOff.includes('var HIDE_PIXEL=false;'), '关闭时 boot script 应初始化 HIDE_PIXEL=false')
})

test('docs reorder: 支持重排并持久化保留元数据，忽略非法/未知/重复路径且不丢既有收藏', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-docs-reorder-'))
  try {
    const workspaceDir = path.join(tmpDir, 'workspace')
    await mkdir(workspaceDir, { recursive: true })
    const docsFile = path.join(tmpDir, 'doc-favorites.json')
    const docA = path.join(workspaceDir, 'alpha.md')
    const docB = path.join(workspaceDir, 'beta.md')
    const docC = path.join(workspaceDir, 'gamma.md')
    const docUnknown = path.join(workspaceDir, 'unknown.md')
    await writeFile(docA, '# Alpha\n', 'utf8')
    await writeFile(docB, '# Beta\n', 'utf8')
    await writeFile(docC, '# Gamma\n', 'utf8')
    await writeFile(docUnknown, '# Unknown\n', 'utf8')

    const docOpts = { docsFile, homeDir: tmpDir, allowedRoots: [workspaceDir], defaultFavorites: [] }

    // Pre-populate 3 favorites concurrently to also verify per-file write lock on doc-favorites.json
    await Promise.all([
      handleDocsMutation({ action: 'add', path: docA, title: '文档甲' }, docOpts),
      handleDocsMutation({ action: 'add', path: docB, title: '文档乙' }, docOpts),
      handleDocsMutation({ action: 'add', path: docC, title: '文档丙' }, docOpts),
    ])

    const beforeCfg = await loadFavoriteDocsConfig(docOpts)
    assert.equal(beforeCfg.items.length, 3)
    const addedAtByPath = new Map(beforeCfg.items.map((it) => [it.path, it.addedAt]))
    assert.ok(typeof addedAtByPath.get(docA) === 'number')
    assert.ok(typeof addedAtByPath.get(docB) === 'number')
    assert.ok(typeof addedAtByPath.get(docC) === 'number')

    // Invalid payload (non-array paths) returns 400
    const badRes = await handleDocsMutation(
      { action: 'reorder', paths: 'not-an-array' },
      docOpts,
    )
    assert.equal(badRes.ok, false)
    assert.equal(badRes.status, 400)

    // Normal reorder: C -> A -> B
    const reordered = await handleDocsMutation(
      { action: 'reorder', paths: [docC, docA, docB] },
      docOpts,
    )
    assert.equal(reordered.ok, true)
    assert.equal(reordered.isDefault, false)
    assert.deepEqual(reordered.items.map((x) => x.path), [docC, docA, docB])
    assert.deepEqual(reordered.items.map((x) => x.title), ['文档丙', '文档甲', '文档乙'])

    // Verify persisted on disk & metadata preserved after reload
    const afterReload = await loadFavoriteDocsConfig(docOpts)
    assert.equal(afterReload.isDefault, false)
    assert.deepEqual(afterReload.items.map((x) => x.path), [docC, docA, docB])
    assert.deepEqual(afterReload.items.map((x) => x.title), ['文档丙', '文档甲', '文档乙'])
    assert.equal(afterReload.items[0].addedAt, addedAtByPath.get(docC))
    assert.equal(afterReload.items[1].addedAt, addedAtByPath.get(docA))
    assert.equal(afterReload.items[2].addedAt, addedAtByPath.get(docB))

    // Partial list + duplicates + unknown + invalid paths + ~/ expansion:
    // Missing existing entries (docC, docA) must be safely appended in original relative order
    const safeRes = await reorderFavoriteDocs(
      [
        '~/workspace/beta.md',
        docB,
        docUnknown,
        '/tmp/../escape.md',
        '/tmp/not-markdown.txt',
        path.join(tmpDir, '.ssh', 'id_rsa.md'),
        123,
        '',
      ],
      docOpts,
    )
    assert.equal(safeRes.ok, true)
    assert.equal(safeRes.isDefault, false)
    assert.deepEqual(safeRes.items.map((x) => x.path), [docB, docC, docA])
    assert.deepEqual(safeRes.items.map((x) => x.title), ['文档乙', '文档丙', '文档甲'])

    // Also verify fresh listFavoriteDocs reflects the persisted order
    const listed = await listFavoriteDocs(docOpts)
    assert.equal(listed.ok, true)
    assert.equal(listed.isDefault, false)
    assert.deepEqual(listed.items.map((x) => x.path), [docB, docC, docA])
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test('client.js: 包含文档中心组件、拖拽排序交互、任务复选框渲染与 hidePersonaPixel 设置开关', async () => {
  const clientSrc = await readFile(path.resolve(process.cwd(), 'client.js'), 'utf8')
  assert.ok(clientSrc.includes('DOCS_ROUTE = "/__docs__"'), 'client.js 应定义 DOCS_ROUTE')
  assert.ok(clientSrc.includes('DOCS_PATH = "/api/dsh-persona-panel/docs"'), 'client.js 应定义 DOCS_PATH')
  assert.ok(clientSrc.includes('dsh-docs-center'), 'client.js 应包含 DocsCenter 样式/节点')
  assert.ok(clientSrc.includes('dsh-docs-drag-handle'), 'client.js 应包含文档拖拽手柄')
  assert.ok(clientSrc.includes('dsh-docs-reorder-hint'), 'client.js 应包含筛选态禁用拖拽提示')
  assert.ok(clientSrc.includes('data-drop-position'), 'client.js 应包含拖拽目标插入指示线属性')
  assert.ok(clientSrc.includes('docs.reorderFailed'), 'client.js 应包含排序失败回滚提示文案')
  assert.ok(clientSrc.includes('dsh-md-task-checkbox'), 'client.js 应包含 Markdown 任务复选框渲染')
  assert.ok(clientSrc.includes('dsh-persona-prefs'), 'client.js 应同步 hidePersonaPixel 到 iframe')
  assert.ok(clientSrc.includes('hidePersonaPixel'), 'client.js 应包含 hidePersonaPixel 设置开关')
})
