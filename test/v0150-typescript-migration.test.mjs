import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import vm from 'node:vm'

import { PLUGIN_VERSION } from '../index.mjs'

const ROOT_DIR = path.resolve(process.cwd())

test('v0.15.0: package.json 零运行时依赖、精确 devDependencies、脚本契约与版本号一致', async () => {
  const pkg = JSON.parse(await readFile(path.join(ROOT_DIR, 'package.json'), 'utf8'))
  assert.equal(pkg.version, '0.15.0')
  assert.equal(PLUGIN_VERSION, '0.15.0')

  // 0 runtime dependencies
  assert.equal(pkg.dependencies, undefined, 'package.json 必须保持 0 运行时 dependencies')
  assert.deepEqual(pkg.peerDependencies, { '@deepseek-ai/cordis': '^4.0.0' })

  // Exact devDependencies whitelist
  assert.deepEqual(
    Object.keys(pkg.devDependencies || {}).sort(),
    ['@types/node', '@types/react', 'esbuild', 'typescript'],
    'devDependencies 仅允许包含 typescript、esbuild、@types/node、@types/react',
  )

  // Required scripts including prepare / pretest / prepack
  assert.equal(pkg.scripts?.typecheck, 'tsc --noEmit')
  assert.equal(pkg.scripts?.build, 'node scripts/build.mjs')
  assert.equal(pkg.scripts?.prepare, 'npm run build')
  assert.equal(pkg.scripts?.pretest, 'npm run build')
  assert.equal(pkg.scripts?.prepack, 'npm run build')
  assert.equal(pkg.scripts?.test, 'node --test')

  // files whitelist includes built outputs and excludes src/
  assert.ok(Array.isArray(pkg.files))
  for (const required of ['index.mjs', 'dist/', 'client.js', 'locale/', 'cordis.patch.yml', 'icon.svg', 'README.md', 'LICENSE']) {
    assert.ok(pkg.files.includes(required), `package.json files 应包含 ${required}`)
  }
  assert.ok(!pkg.files.includes('src/'), 'package.json files 不再需要直接分发 src/')
})

test('v0.15.0: tsconfig.json 严格模式与源码模块化目录结构（无遗留 src/server/*.mjs）', async () => {
  const tsconfig = JSON.parse(await readFile(path.join(ROOT_DIR, 'tsconfig.json'), 'utf8'))
  assert.equal(tsconfig.compilerOptions?.strict, true)
  assert.equal(tsconfig.compilerOptions?.noImplicitAny, true)
  assert.equal(tsconfig.compilerOptions?.jsx, 'react')
  assert.equal(tsconfig.compilerOptions?.jsxFactory, 'h')
  assert.equal(tsconfig.compilerOptions?.jsxFragmentFactory, 'React.Fragment')
  assert.equal(tsconfig.compilerOptions?.noEmit, true)

  // Shared types & entry TS
  assert.ok((await stat(path.join(ROOT_DIR, 'src', 'shared', 'types.ts'))).isFile())
  assert.ok((await stat(path.join(ROOT_DIR, 'src', 'index.ts'))).isFile())

  // Server TS modules and zero leftover .mjs
  const serverFiles = await readdir(path.join(ROOT_DIR, 'src', 'server'))
  const leftoverMjs = serverFiles.filter((f) => f.endsWith('.mjs'))
  assert.deepEqual(leftoverMjs, [], 'src/server/ 不应残留旧 .mjs 文件')
  assert.ok(serverFiles.filter((f) => f.endsWith('.ts')).length >= 14, 'src/server/ 应包含全量 TS 模块')

  // Client modular TS/TSX structure
  const clientFiles = await readdir(path.join(ROOT_DIR, 'src', 'client'))
  for (const f of ['globals.d.ts', 'constants.ts', 'i18n.ts', 'styles.ts', 'utils.ts', 'markdown.tsx', 'runtime.ts', 'index.tsx']) {
    assert.ok(clientFiles.includes(f), `src/client/ 应包含 ${f}`)
  }
  const componentFiles = await readdir(path.join(ROOT_DIR, 'src', 'client', 'components'))
  for (const f of ['PluginSettingsModal.tsx', 'AnalyticsDashboard.tsx', 'PersonaPage.tsx', 'UnifiedWorkspaces.tsx', 'HomeCommandCenter.tsx']) {
    assert.ok(componentFiles.includes(f), `src/client/components/ 应包含 ${f}`)
  }

  // .gitignore ignores built outputs
  const gitignore = await readFile(path.join(ROOT_DIR, '.gitignore'), 'utf8')
  assert.match(gitignore, /^index\.mjs$/m)
  assert.match(gitignore, /^dist\/$/m)
  assert.match(gitignore, /^client\.js$/m)
})

test('v0.15.0: client.js 产物保持 window.__ModuleLoader__ 包裹、零 react 内联与零硬编码中文', async () => {
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  assert.ok(clientSrc.startsWith('window.__ModuleLoader__.load({'))
  assert.ok(clientSrc.includes("id: '@iaggbond/dsh-persona-panel'"))
  assert.ok(clientSrc.includes("const React = require('react')"))
  assert.ok(clientSrc.includes('const h = React.createElement'))
  assert.ok(!/react\/jsx-runtime/i.test(clientSrc), 'client.js 不得引入 react/jsx-runtime')
  assert.ok(!/from\s+['"]react['"]/i.test(clientSrc), 'client.js 不得保留 ESM import react')

  const stylesIdx = clientSrc.indexOf('// === 3. Styles ===')
  assert.ok(stylesIdx > 0)
  assert.ok(!/[\u4e00-\u9fa5]/.test(clientSrc.slice(stylesIdx)), '// === 3. Styles === 之后不得包含硬编码中文')
})

test('v0.15.0: npm pack tarball 包含完整构建产物并可独立解压导入（服务端 ESM + 客户端 vm 加载）', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-pack-v0150-'))
  try {
    const packOut = execFileSync('npm', ['pack', '--pack-destination', tmpDir, '--silent'], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
    }).trim()
    const tgzName = packOut.split('\n').pop().trim()
    const tgzPath = path.join(tmpDir, tgzName)
    assert.ok((await stat(tgzPath)).isFile(), '应生成 .tgz 压缩包')

    execFileSync('tar', ['-xzf', tgzPath, '-C', tmpDir], { stdio: 'inherit' })
    const pkgDir = path.join(tmpDir, 'package')

    // Verify tarball contains built artifacts and no src/
    assert.ok((await stat(path.join(pkgDir, 'index.mjs'))).isFile())
    assert.ok((await stat(path.join(pkgDir, 'client.js'))).isFile())
    assert.ok((await stat(path.join(pkgDir, 'dist', 'server', 'constants.mjs'))).isFile())
    await assert.rejects(() => stat(path.join(pkgDir, 'src')), 'tarball 不应打包未编译的 src/ 目录')

    // Dynamically import extracted index.mjs
    const imported = await import(pathToFileURL(path.join(pkgDir, 'index.mjs')).href)
    assert.equal(imported.PLUGIN_VERSION, '0.15.0')
    assert.equal(typeof imported.default?.apply, 'function')
    assert.equal(typeof imported.startGlassProxy, 'function')
    assert.equal(typeof imported.getEffectiveSettingsState, 'function')
    assert.equal(typeof imported.createQuotaRegistry, 'function')

    // Load extracted client.js in vm
    const clientCode = await readFile(path.join(pkgDir, 'client.js'), 'utf8')
    let loaded = null
    vm.runInNewContext(clientCode, {
      window: {
        __ModuleLoader__: { load: (def) => { loaded = def } },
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
    assert.equal(loaded?.id, '@iaggbond/dsh-persona-panel')
    const plugin = loaded.factory((id) => {
      if (id === 'react') {
        return {
          Fragment: Symbol.for('react.fragment'),
          memo: (fn) => fn,
          createElement: (...args) => ({ args }),
        }
      }
      throw new Error(`Unexpected require: ${id}`)
    })
    assert.equal(plugin?.name, 'dsh-persona-panel')
    assert.equal(typeof plugin?.apply, 'function')
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})
