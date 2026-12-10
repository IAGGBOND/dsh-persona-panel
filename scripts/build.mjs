import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const SRC_SERVER = path.join(ROOT, 'src', 'server')
const DIST_DIR = path.join(ROOT, 'dist')
const DIST_SERVER = path.join(DIST_DIR, 'server')

function rewriteRelativeImports(code, rewriteSpec) {
  return code.replace(
    /(\b(?:import|export)\b[^'"]*?\bfrom\s*)(['"])(\.[^'"]+)\2/g,
    (full, prefix, quote, spec) => {
      const next = rewriteSpec(spec)
      return `${prefix}${quote}${next}${quote}`
    },
  )
}

function runTypecheck() {
  const tscBin = path.join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc')
  execFileSync(tscBin, ['--noEmit'], { cwd: ROOT, stdio: 'inherit' })
}

async function buildServer() {
  fs.rmSync(DIST_DIR, { recursive: true, force: true })
  fs.mkdirSync(DIST_SERVER, { recursive: true })

  const serverEntries = fs
    .readdirSync(SRC_SERVER)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts'))
    .sort()
    .map((f) => path.join(SRC_SERVER, f))

  const serverRes = await build({
    entryPoints: serverEntries,
    outdir: DIST_SERVER,
    bundle: false,
    format: 'esm',
    platform: 'node',
    target: 'node18',
    sourcemap: false,
    outExtension: { '.js': '.mjs' },
    write: false,
  })

  for (const out of serverRes.outputFiles) {
    const rewritten = rewriteRelativeImports(out.text, (spec) => {
      if (spec.endsWith('.mjs') || spec.endsWith('.js') || spec.endsWith('.json')) return spec
      return `${spec}.mjs`
    })
    fs.mkdirSync(path.dirname(out.path), { recursive: true })
    fs.writeFileSync(out.path, rewritten, 'utf8')
  }

  const indexRes = await build({
    entryPoints: [path.join(ROOT, 'src', 'index.ts')],
    outfile: path.join(ROOT, 'index.mjs'),
    bundle: false,
    format: 'esm',
    platform: 'node',
    target: 'node18',
    sourcemap: false,
    write: false,
  })

  const indexCode = rewriteRelativeImports(indexRes.outputFiles[0].text, (spec) => {
    if (spec.startsWith('./server/')) {
      const clean = spec.endsWith('.mjs') ? spec : `${spec}.mjs`
      return `./dist/${clean.slice(2)}`
    }
    return spec
  })
  fs.writeFileSync(path.join(ROOT, 'index.mjs'), indexCode, 'utf8')
}

async function buildClient() {
  const clientRes = await build({
    entryPoints: [path.join(ROOT, 'src', 'client', 'index.tsx')],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    jsxFactory: 'h',
    jsxFragment: 'React.Fragment',
    minify: false,
    write: false,
    external: ['react'],
    legalComments: 'inline',
  })

  let bundled = clientRes.outputFiles[0].text

  // Guardrail 1: never import react/jsx-runtime or inline react internals
  if (/react\/jsx-runtime/i.test(bundled) || /from\s+['"]react['"]/i.test(bundled)) {
    throw new Error('Build guardrail failed: client bundle must not import react or react/jsx-runtime')
  }

  // Convert ESM export default to factory return
  let returnExpr = ''
  const exportBlockMatch = bundled.match(/export\s*\{\s*([A-Za-z0-9_$]+)\s+as\s+default\s*\};?\s*$/)
  if (exportBlockMatch) {
    returnExpr = exportBlockMatch[1]
    bundled = bundled.slice(0, exportBlockMatch.index).trimEnd()
  } else {
    const directExportMatch = bundled.match(/export\s+default\s+([A-Za-z0-9_$]+);?\s*$/)
    if (!directExportMatch) {
      throw new Error('Build failed: could not locate default export in client bundle')
    }
    returnExpr = directExportMatch[1]
    bundled = bundled.slice(0, directExportMatch.index).trimEnd()
  }

  // Preserve readable section markers in bundled client.js
  bundled = bundled
    .replace('// src/client/styles.ts', '// === 3. Styles ===\n// src/client/styles.ts')
    .replace('// src/client/index.tsx', '// === 6. Plugin Registration & Components ===\n// src/client/index.tsx')

  const indentedBody = bundled
    .split('\n')
    .map((line) => (line.length > 0 ? `    ${line}` : ''))
    .join('\n')

  const output = [
    'window.__ModuleLoader__.load({',
    "  id: '@iaggbond/dsh-persona-panel',",
    '  factory(require) {',
    "    const React = require('react')",
    '    const h = React.createElement',
    '',
    indentedBody,
    '',
    `    return ${returnExpr}`,
    '  },',
    '})',
    '',
  ].join('\n')

  // Guardrail 2: verify section marker & zero hardcoded Chinese after // === 3. Styles ===
  const stylesMarkerIdx = output.indexOf('// === 3. Styles ===')
  if (stylesMarkerIdx < 0) {
    throw new Error('Build guardrail failed: missing // === 3. Styles === marker in client.js')
  }
  const afterStyles = output.slice(stylesMarkerIdx)
  const zhMatch = afterStyles.match(/[\u4e00-\u9fa5]+/)
  if (zhMatch) {
    throw new Error(`Build guardrail failed: found hardcoded Chinese "${zhMatch[0]}" after // === 3. Styles ===`)
  }

  fs.writeFileSync(path.join(ROOT, 'client.js'), output, 'utf8')
}

async function main() {
  const skipTypecheck = process.argv.includes('--skip-typecheck')
  if (!skipTypecheck) {
    runTypecheck()
  }
  await buildServer()
  await buildClient()
  console.log('Build completed: index.mjs, dist/server/*.mjs, client.js')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
