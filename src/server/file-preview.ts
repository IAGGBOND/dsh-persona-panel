import path from 'node:path'
import { homedir } from 'node:os'
import { realpathSync, type Stats } from 'node:fs'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import type { PluginSettings } from '../shared/types'
import {
  DEFAULT_PARSE_CACHE_IDLE_TTL_MS,
  DSH_LEDGER_FILE,
  FILE_PATH,
  IMAGE_MIME,
  MAX_IMAGE_BYTES,
  MAX_PARSE_CACHE_ENTRIES,
  MAX_TEXT_BYTES,
} from './constants'
import { getEffectiveSettingsSync } from './settings'
import { extractErrorCode, logWarn, type LogOptions } from './logger'

const DEFAULT_CASE_INSENSITIVE = process.platform === 'darwin' || process.platform === 'win32'

export interface PathCheckOptions {
  caseInsensitive?: boolean
  homeDir?: string
  extraBlockedPatterns?: string[]
  env?: NodeJS.ProcessEnv
  settingsFile?: string
}

export interface ServeLocalFileOptions extends PathCheckOptions, LogOptions {
  settings?: Partial<PluginSettings>
  maxTextBytes?: number
  maxImageBytes?: number
  allowedRoots?: string[]
  getAllowedRoots?: () => Promise<string[]>
}

function normalizePathForCompare(targetPath: string, caseInsensitive = DEFAULT_CASE_INSENSITIVE): string {
  const resolved = path.resolve(targetPath)
  const trimmed = resolved.length > 1 ? resolved.replace(/[\\/]+$/, '') : resolved
  return caseInsensitive ? trimmed.toLowerCase() : trimmed
}

function getHomeVariants(homeDirOverride: string | null | undefined = null): string[] {
  const base = homeDirOverride || homedir()
  const out = [path.resolve(base)]
  try {
    const real = realpathSync(base)
    if (real && !out.includes(real)) out.push(real)
  } catch {}
  return out
}

export function isRootOrHomeDir(targetPath: string, options: PathCheckOptions = {}): boolean {
  const caseInsensitive = options.caseInsensitive ?? DEFAULT_CASE_INSENSITIVE
  const resolved = path.resolve(targetPath)
  if (path.parse(resolved).root === resolved) return true
  const targetNorm = normalizePathForCompare(resolved, caseInsensitive)
  for (const h of getHomeVariants(options.homeDir)) {
    if (targetNorm === normalizePathForCompare(h, caseInsensitive)) return true
  }
  return false
}

const SENSITIVE_HOME_DIRS = [
  ['.ssh'],
  ['.aws'],
  ['.gnupg'],
  ['.kube'],
  ['.claude'],
  ['.gemini'],
  ['.config', 'gcloud'],
  ['Library', 'Keychains'],
]
const SENSITIVE_HOME_FILES = [
  ['.persona', 'hub.json'],
  ['.dsh', '.credentials.yaml'],
  ['.dsh', '.env'],
  ['.npmrc'],
  ['.netrc'],
  ['.config', 'gh', 'hosts.yml'],
  ['.docker', 'config.json'],
  ['.git-credentials'],
  ['.codex', 'auth.json'],
  ['.zsh_history'],
  ['.bash_history'],
]
const SENSITIVE_BASENAME_RE = /^(?:\.env(?:\..+)?|\.envrc|\.zsh_history|\.bash_history|\.git-credentials|id_rsa(?:\.pub)?|id_ecdsa(?:\.pub)?|id_ed25519(?:\.pub)?|id_dsa(?:\.pub)?|.*\.pem|.*\.key|.*\.p12|.*\.pfx)$/i

function matchesExtraBlockedPattern(
  resolvedPath: string,
  baseName: string,
  patterns: readonly string[] | undefined,
  caseInsensitive = DEFAULT_CASE_INSENSITIVE,
): boolean {
  if (!Array.isArray(patterns) || patterns.length === 0) return false
  const slashPath = resolvedPath.replace(/\\/g, '/')
  const cmpPath = caseInsensitive ? slashPath.toLowerCase() : slashPath
  const cmpBase = caseInsensitive ? baseName.toLowerCase() : baseName
  for (const raw of patterns) {
    if (typeof raw !== 'string') continue
    const pat = raw.trim().replace(/\\/g, '/')
    if (!pat) continue
    const cmpPat = caseInsensitive ? pat.toLowerCase() : pat
    if (cmpPat.includes('*')) {
      const escaped = cmpPat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
      const re = new RegExp(`^${escaped}$`, caseInsensitive ? 'i' : '')
      if (re.test(cmpBase) || re.test(cmpPath)) return true
    } else {
      if (cmpBase === cmpPat || cmpPath.includes(cmpPat)) return true
    }
  }
  return false
}

export function isSensitivePath(targetPath: unknown, options: PathCheckOptions = {}): boolean {
  if (typeof targetPath !== 'string' || !targetPath) return true
  const caseInsensitive = options.caseInsensitive ?? DEFAULT_CASE_INSENSITIVE
  const resolved = path.resolve(targetPath)
  const normalized = normalizePathForCompare(resolved, caseInsensitive)
  const homes = getHomeVariants(options.homeDir)
  for (const h of homes) {
    for (const parts of SENSITIVE_HOME_FILES) {
      const exact = normalizePathForCompare(path.join(h, ...parts), caseInsensitive)
      if (normalized === exact) return true
    }
    for (const parts of SENSITIVE_HOME_DIRS) {
      const dir = normalizePathForCompare(path.join(h, ...parts), caseInsensitive)
      if (normalized === dir || normalized.startsWith(`${dir}${path.sep}`)) return true
    }
  }
  const base = path.basename(resolved)
  if (/^persona-token(?:\.origin)?(?:\.[\da-f-]+\.tmp)?$/i.test(base)) return true
  if (SENSITIVE_BASENAME_RE.test(base)) return true
  const extraPatterns = Array.isArray(options.extraBlockedPatterns)
    ? options.extraBlockedPatterns
    : getEffectiveSettingsSync({ env: options.env, settingsFile: options.settingsFile }).extraBlockedPatterns
  if (matchesExtraBlockedPattern(resolved, base, extraPatterns, caseInsensitive)) return true
  return false
}

export function hasParentTraversal(rawRelPath: unknown): boolean {
  if (typeof rawRelPath !== 'string') return true
  const segments = rawRelPath.split(/[\\/]+/)
  return segments.some((seg) => seg === '..')
}

export async function canonicalizePathForCheck(targetPath: string): Promise<string> {
  const resolved = path.resolve(targetPath)
  try {
    return await realpath(resolved)
  } catch {}
  const remainder: string[] = []
  let current = resolved
  while (true) {
    const parent = path.dirname(current)
    if (parent === current) {
      return resolved
    }
    remainder.unshift(path.basename(current))
    current = parent
    try {
      const realAncestor = await realpath(current)
      return path.join(realAncestor, ...remainder)
    } catch {}
  }
}

export function isPathWithinAnyRoot(
  targetReal: string,
  allowedRoots: readonly string[],
  caseInsensitive = DEFAULT_CASE_INSENSITIVE,
): boolean {
  if (!Array.isArray(allowedRoots) || allowedRoots.length === 0) return false
  const targetNorm = normalizePathForCompare(targetReal, caseInsensitive)
  for (const root of allowedRoots) {
    const rootNorm = normalizePathForCompare(root, caseInsensitive)
    if (targetNorm === rootNorm || targetNorm.startsWith(`${rootNorm}${path.sep}`)) {
      return true
    }
  }
  return false
}

export async function resolveAllowedRoots(
  rawRoots: readonly unknown[] | null | undefined,
  options: PathCheckOptions = {},
): Promise<string[]> {
  const caseInsensitive = options.caseInsensitive ?? DEFAULT_CASE_INSENSITIVE
  const seen = new Set<string>()
  const roots: string[] = []
  for (const candidate of rawRoots || []) {
    if (typeof candidate !== 'string' || !candidate.trim()) continue
    let expanded = candidate.trim()
    if (expanded.startsWith('~/') || expanded.startsWith('~\\')) {
      expanded = path.join(options.homeDir || homedir(), expanded.slice(2))
    }
    if (!path.isAbsolute(expanded)) continue
    let realRoot: string
    try {
      realRoot = await realpath(expanded)
    } catch {
      continue
    }
    if (isRootOrHomeDir(realRoot, options)) continue
    if (isSensitivePath(realRoot, options)) continue
    const key = normalizePathForCompare(realRoot, caseInsensitive)
    if (!seen.has(key)) {
      seen.add(key)
      roots.push(realRoot)
    }
  }
  return roots
}

export function parseConfiguredAllowedRoots(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = typeof env?.DSH_PERSONA_ALLOWED_ROOTS === 'string' ? env.DSH_PERSONA_ALLOWED_ROOTS.trim() : ''
  if (!raw) return []
  return raw.split(path.delimiter).map((s) => s.trim()).filter(Boolean)
}

export async function resolveEffectiveAllowedRoots(options: ServeLocalFileOptions = {}): Promise<string[]> {
  const caseInsensitive = options.caseInsensitive ?? DEFAULT_CASE_INSENSITIVE
  const homeDir = options.homeDir || homedir()
  const effectiveSettings = options.settings || getEffectiveSettingsSync({
    env: options.env || process.env,
    settingsFile: options.settingsFile,
    homeDir,
  })
  const extraBlockedPatterns = Array.isArray(options.extraBlockedPatterns)
    ? options.extraBlockedPatterns
    : effectiveSettings.extraBlockedPatterns
  const checkOpts: PathCheckOptions = { caseInsensitive, homeDir, extraBlockedPatterns, env: options.env, settingsFile: options.settingsFile }
  const rawRoots: string[] = []
  if (Array.isArray(options.allowedRoots)) {
    rawRoots.push(...options.allowedRoots)
  } else {
    if (typeof options.getAllowedRoots === 'function') {
      const dynamicRoots = await options.getAllowedRoots()
      if (Array.isArray(dynamicRoots)) rawRoots.push(...dynamicRoots)
    }
    if (Array.isArray(effectiveSettings.allowedRoots)) {
      rawRoots.push(...effectiveSettings.allowedRoots)
    }
    rawRoots.push(...parseConfiguredAllowedRoots(options.env || process.env))
  }
  return resolveAllowedRoots(rawRoots, checkOpts)
}

interface LedgerCwdsCacheEntry {
  mtimeMs: number
  size: number
  lastAccessedAt: number
  cwds: string[]
}

const ledgerCwdsCache = new Map<string, LedgerCwdsCacheEntry>()

export function clearFilePreviewCache(): void {
  ledgerCwdsCache.clear()
}

export interface ReadDshLedgerCwdsOptions extends LogOptions {
  statImpl?: (p: string) => Promise<{ mtimeMs: number; size: number }>
  readFileImpl?: (p: string, enc: BufferEncoding) => Promise<string>
  now?: number
  cacheTtlMs?: number
}

export async function readDshLedgerCwds(
  ledgerFile = DSH_LEDGER_FILE,
  options: ReadDshLedgerCwdsOptions = {},
): Promise<string[]> {
  const statImpl = options.statImpl || stat
  const readFileImpl = options.readFileImpl || readFile
  const now = typeof options.now === 'number' ? options.now : Date.now()
  const cacheTtlMs = typeof options.cacheTtlMs === 'number' && options.cacheTtlMs >= 0
    ? options.cacheTtlMs
    : DEFAULT_PARSE_CACHE_IDLE_TTL_MS

  for (const [k, entry] of ledgerCwdsCache.entries()) {
    if (cacheTtlMs <= 0 || now - entry.lastAccessedAt > cacheTtlMs) {
      ledgerCwdsCache.delete(k)
    }
  }

  try {
    const info = await statImpl(ledgerFile)
    const cached = ledgerCwdsCache.get(ledgerFile)
    if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
      cached.lastAccessedAt = now
      return [...cached.cwds]
    }
    const raw = await readFileImpl(ledgerFile, 'utf8')
    const ledger = JSON.parse(raw) as { sessions?: Record<string, { cwd?: unknown; workspaceCwd?: unknown }> }
    const sessionsObj = ledger?.sessions && typeof ledger.sessions === 'object' ? ledger.sessions : {}
    const seen = new Set<string>()
    const cwds: string[] = []
    for (const sess of Object.values(sessionsObj)) {
      const cwd = typeof sess?.cwd === 'string'
        ? sess.cwd.trim()
        : (typeof sess?.workspaceCwd === 'string' ? sess.workspaceCwd.trim() : '')
      if (cwd && path.isAbsolute(cwd) && !seen.has(cwd)) {
        seen.add(cwd)
        cwds.push(cwd)
      }
    }
    if (cacheTtlMs > 0) {
      if (ledgerCwdsCache.has(ledgerFile)) {
        ledgerCwdsCache.delete(ledgerFile)
      } else if (ledgerCwdsCache.size >= MAX_PARSE_CACHE_ENTRIES) {
        const oldest = ledgerCwdsCache.keys().next().value
        if (oldest !== undefined) ledgerCwdsCache.delete(oldest)
      }
      ledgerCwdsCache.set(ledgerFile, {
        mtimeMs: info.mtimeMs,
        size: info.size,
        lastAccessedAt: now,
        cwds,
      })
    }
    return [...cwds]
  } catch (err) {
    ledgerCwdsCache.delete(ledgerFile)
    const code = extractErrorCode(err)
    if (code !== 'ENOENT') {
      logWarn('file.ledger_cwds', 'Failed to read DSH ledger cwds', { code }, options)
    }
    return []
  }
}

async function findRelativeMatches(
  baseDir: string,
  relPath: string,
  allowedRoots: readonly string[],
  options: PathCheckOptions & LogOptions = {},
): Promise<Array<{ name: string; path: string; isDir: boolean; mtime: number }>> {
  if (hasParentTraversal(relPath)) return []
  const caseInsensitive = options.caseInsensitive ?? DEFAULT_CASE_INSENSITIVE
  const matches: Array<{ name: string; path: string; isDir: boolean; mtime: number }> = []
  const skip = new Set(['.git', 'node_modules', 'dist', 'build', '.next', '.cache'])
  try {
    const top = await readdir(baseDir, { withFileTypes: true })
    for (const d of top) {
      if (!d.isDirectory() || skip.has(d.name) || d.name.startsWith('.')) continue
      for (const sub of [[d.name, relPath], [d.name, 'src', relPath]]) {
        const candidate = path.join(baseDir, ...sub)
        try {
          const realCandidate = await realpath(candidate)
          if (!isPathWithinAnyRoot(realCandidate, allowedRoots, caseInsensitive)) continue
          if (isSensitivePath(realCandidate, options)) continue
          const s = await stat(realCandidate)
          if (s.isFile()) {
            matches.push({ name: sub.join('/'), path: realCandidate, isDir: false, mtime: s.mtimeMs })
          }
        } catch {}
      }
    }
  } catch (err) {
    const code = extractErrorCode(err)
    if (code !== 'ENOENT') {
      logWarn('file.relative_search', 'Failed to scan relative candidates', { code }, options)
    }
  }
  matches.sort((a, b) => b.mtime - a.mtime)
  return matches
}

export async function serveLocalFile(
  request: { url: string },
  options: ServeLocalFileOptions = {},
): Promise<Response> {
  const url = new URL(request.url)
  const rawPath = (url.searchParams.get('path') ?? '').trim()
  const rawCwd = (url.searchParams.get('cwd') ?? '').trim()
  const wantRaw = url.searchParams.get('raw') === '1'
  if (!rawPath || rawPath.length > 2048 || rawPath.includes('\0')) {
    return Response.json({ ok: false, error: '无效的文件路径' }, { status: 400 })
  }

  const caseInsensitive = options.caseInsensitive ?? DEFAULT_CASE_INSENSITIVE
  const homeDir = options.homeDir || homedir()
  const effectiveSettings = options.settings || getEffectiveSettingsSync({
    env: options.env || process.env,
    settingsFile: options.settingsFile,
    homeDir,
  })
  const extraBlockedPatterns = Array.isArray(options.extraBlockedPatterns)
    ? options.extraBlockedPatterns
    : effectiveSettings.extraBlockedPatterns
  const maxTextBytes = typeof options.maxTextBytes === 'number' && options.maxTextBytes > 0
    ? options.maxTextBytes
    : (effectiveSettings.maxTextBytes || MAX_TEXT_BYTES)
  const maxImageBytes = typeof options.maxImageBytes === 'number' && options.maxImageBytes > 0
    ? options.maxImageBytes
    : (effectiveSettings.maxImageBytes || MAX_IMAGE_BYTES)
  const checkOpts: PathCheckOptions = { caseInsensitive, homeDir, extraBlockedPatterns }

  const allowedRoots = await resolveEffectiveAllowedRoots(options)

  let resolved = rawPath
  let isRelative = false
  let validBaseDir = ''

  if (rawCwd) {
    let expandedCwd = rawCwd
    if (expandedCwd.startsWith('~/') || expandedCwd.startsWith('~\\')) {
      expandedCwd = path.join(homeDir, expandedCwd.slice(2))
    }
    if (path.isAbsolute(expandedCwd)) {
      const realCwd = await canonicalizePathForCheck(expandedCwd)
      if (
        !isRootOrHomeDir(realCwd, checkOpts) &&
        isPathWithinAnyRoot(realCwd, allowedRoots, caseInsensitive) &&
        !isSensitivePath(realCwd, checkOpts)
      ) {
        validBaseDir = realCwd
      }
    }
  }

  if (resolved.startsWith('~/') || resolved.startsWith('~\\')) {
    resolved = path.join(homeDir, resolved.slice(2))
  } else if (!path.isAbsolute(resolved) && !/^[A-Za-z]:[\\/]/.test(resolved)) {
    if (hasParentTraversal(resolved)) {
      return Response.json({ ok: false, error: '相对路径不允许包含 .. 越级访问' }, { status: 403 })
    }
    if (!validBaseDir) {
      return Response.json({ ok: false, error: '相对路径缺少有效的白名单工作目录' }, { status: 403 })
    }
    isRelative = true
    resolved = path.resolve(validBaseDir, resolved)
  } else {
    resolved = path.normalize(resolved)
  }

  let realTarget = await canonicalizePathForCheck(resolved)
  if (
    isRootOrHomeDir(realTarget, checkOpts) ||
    !isPathWithinAnyRoot(realTarget, allowedRoots, caseInsensitive) ||
    isSensitivePath(realTarget, checkOpts)
  ) {
    return Response.json({ ok: false, path: resolved, error: '出于安全限制，该路径不在允许预览的工作目录范围内或属于敏感路径' }, { status: 403 })
  }

  let info: Stats | undefined
  try {
    info = await stat(realTarget)
  } catch {
    if (isRelative && validBaseDir) {
      const found = await findRelativeMatches(validBaseDir, rawPath, allowedRoots, checkOpts)
      if (found.length === 1) {
        realTarget = found[0].path
        if (
          isRootOrHomeDir(realTarget, checkOpts) ||
          !isPathWithinAnyRoot(realTarget, allowedRoots, caseInsensitive) ||
          isSensitivePath(realTarget, checkOpts)
        ) {
          return Response.json({ ok: false, path: realTarget, error: '出于安全限制，该敏感路径不支持预览' }, { status: 403 })
        }
        info = await stat(realTarget)
      } else if (found.length > 1) {
        return Response.json(
          {
            ok: true,
            kind: 'dir',
            path: validBaseDir,
            name: `找到 ${found.length} 个 ${rawPath}`,
            entries: found.map(({ name, path: p, isDir }) => ({ name, path: p, isDir })),
          },
          { headers: { 'cache-control': 'no-store' } },
        )
      }
    }
    if (!info) {
      return Response.json({ ok: false, path: realTarget, error: '文件不存在或无权限访问' }, { status: 404 })
    }
  }

  if (info.isDirectory()) {
    if (isRootOrHomeDir(realTarget, checkOpts)) {
      return Response.json({ ok: false, path: realTarget, error: '出于安全限制，不允许列举根目录或用户主目录' }, { status: 403 })
    }
    try {
      const dirents = await readdir(realTarget, { withFileTypes: true })
      const entries: Array<{ name: string; isDir: boolean; path: string }> = []
      for (const d of dirents) {
        if (d.name === '.git' || d.name === 'node_modules') continue
        const full = path.join(realTarget, d.name)
        let entryReal: string
        try {
          entryReal = await realpath(full)
        } catch {
          continue
        }
        if (
          isRootOrHomeDir(entryReal, checkOpts) ||
          !isPathWithinAnyRoot(entryReal, allowedRoots, caseInsensitive) ||
          isSensitivePath(entryReal, checkOpts)
        ) {
          continue
        }
        let isDir = d.isDirectory()
        if (d.isSymbolicLink()) {
          try {
            const st = await stat(entryReal)
            isDir = st.isDirectory()
          } catch {
            continue
          }
        }
        entries.push({
          name: d.name,
          isDir,
          path: entryReal,
        })
      }
      entries.sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name))
      return Response.json(
        {
          ok: true,
          kind: 'dir',
          path: realTarget,
          name: path.basename(realTarget) || realTarget,
          entries: entries.slice(0, 200),
        },
        { headers: { 'cache-control': 'no-store' } },
      )
    } catch (err) {
      logWarn('file.readdir', 'Failed to list directory entries', {
        route: FILE_PATH,
        code: extractErrorCode(err),
      }, options)
      return Response.json({ ok: false, path: realTarget, error: '无法读取目录内容' }, { status: 403 })
    }
  }
  if (!info.isFile()) {
    return Response.json({ ok: false, path: realTarget, error: '目标不是普通文件或目录' }, { status: 400 })
  }

  const ext = path.extname(realTarget).toLowerCase()
  const imageMime = IMAGE_MIME.get(ext)
  if (imageMime) {
    if (info.size > maxImageBytes) {
      return Response.json({ ok: false, path: realTarget, error: `图片超过 ${(maxImageBytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB 预览上限` }, { status: 413 })
    }
    if (wantRaw) {
      const bytes = await readFile(realTarget)
      const headers: Record<string, string> = {
        'content-type': imageMime,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      }
      if (ext === '.svg') {
        headers['content-security-policy'] = "sandbox; default-src 'none'; style-src 'unsafe-inline'"
        headers['content-disposition'] = 'inline'
      }
      return new Response(bytes, {
        status: 200,
        headers,
      })
    }
    return Response.json(
      {
        ok: true,
        kind: 'image',
        path: realTarget,
        name: path.basename(realTarget),
        ext,
        size: info.size,
        mtime: info.mtimeMs,
        rawUrl: `${FILE_PATH}?path=${encodeURIComponent(realTarget)}&raw=1`,
      },
      { headers: { 'cache-control': 'no-store' } },
    )
  }

  if (info.size > maxTextBytes) {
    return Response.json({ ok: false, path: realTarget, error: `文本文件超过 ${(maxTextBytes / (1024 * 1024)).toFixed(2).replace(/\.?0+$/, '')} MB 预览上限` }, { status: 413 })
  }
  const bytes = await readFile(realTarget)
  const probeLen = Math.min(bytes.length, 4096)
  for (let i = 0; i < probeLen; i++) {
    if (bytes[i] === 0) {
      return Response.json({ ok: false, path: realTarget, error: '二进制文件暂不支持文本预览' }, { status: 415 })
    }
  }
  return Response.json(
    {
      ok: true,
      kind: ext === '.md' || ext === '.mdx' ? 'markdown' : 'code',
      path: realTarget,
      name: path.basename(realTarget),
      ext,
      size: info.size,
      mtime: info.mtimeMs,
      content: bytes.toString('utf8'),
    },
    { headers: { 'cache-control': 'no-store' } },
  )
}
