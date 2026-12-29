import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import { homedir } from 'node:os'
import { lstat, mkdir, open, realpath, rename, rm, stat } from 'node:fs/promises'
import type { DocFavoriteItem, PluginSettings } from '../shared/types'
import { DOCS_FILE, MAX_TEXT_BYTES } from './constants'
import {
  canonicalizePathForCheck,
  hasParentTraversal,
  isPathWithinAnyRoot,
  isRootOrHomeDir,
  isSensitivePath,
  resolveEffectiveAllowedRoots,
  type PathCheckOptions,
} from './file-preview'
import { getEffectiveSettingsSync } from './settings'
import { extractErrorCode, logWarn, type LogOptions } from './logger'

export const DEFAULT_DOC_FAVORITES: readonly string[] = Object.freeze([])

const MARKDOWN_EXT_RE = /\.(?:md|markdown)$/i
const MAX_FAVORITE_DOCS = 100
const MAX_FAVORITE_CONFIG_BYTES = 512 * 1024
const TASK_LINE_RE = /^(\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\](?:\s.*)?)$/
const DEFAULT_CASE_INSENSITIVE = process.platform === 'darwin' || process.platform === 'win32'

const fileMutationLocks = new Map<string, Promise<unknown>>()

async function withFileLock<T>(rawKey: string, task: () => Promise<T>): Promise<T> {
  const key = normalizePathForKey(rawKey)
  const prev = fileMutationLocks.get(key) || Promise.resolve()
  const run = prev.catch(() => undefined).then(task)
  const settled = run.then(() => undefined, () => undefined)
  fileMutationLocks.set(key, settled)
  try {
    return await run
  } finally {
    if (fileMutationLocks.get(key) === settled) {
      fileMutationLocks.delete(key)
    }
  }
}

export function computeDocRevision(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex')
}

export interface DocsOptions extends LogOptions {
  env?: NodeJS.ProcessEnv
  docsFile?: string
  homeDir?: string
  caseInsensitive?: boolean
  settingsFile?: string
  settings?: Partial<PluginSettings>
  maxTextBytes?: number
  defaultFavorites?: readonly string[]
  allowedRoots?: string[]
  getAllowedRoots?: () => Promise<string[]>
  expectedRevision?: string
  expectedMtimeMs?: number
  expectedSize?: number
  requireRevision?: boolean
  beforeWriteHook?: () => Promise<void> | void
}

export interface PersistedDocFavorite {
  path: string
  title?: string
  addedAt?: number
}

interface PersistedDocsPayload {
  version: 1
  items: PersistedDocFavorite[]
}

export interface DocsListResult {
  ok: true
  items: DocFavoriteItem[]
  isDefault: boolean
}

export type DocsReadResult =
  | {
      ok: true
      item: DocFavoriteItem
      content: string
      revision: string
      mtimeMs: number
      size: number
    }
  | {
      ok: false
      status: number
      error: string
      path?: string
    }

export type DocsMutationResult =
  | (DocsListResult & { status?: number })
  | {
      ok: true
      status?: number
      item: DocFavoriteItem
      content: string
      revision: string
      mtimeMs: number
      size: number
      lineIndex: number
      checked: boolean
    }
  | {
      ok: false
      status: number
      error: string
      content?: string
      revision?: string
      mtimeMs?: number
      size?: number
    }

export function resolveDocsFilePath(options: DocsOptions = {}): string {
  const env = options.env || process.env
  if (typeof options.docsFile === 'string' && options.docsFile.trim()) {
    return options.docsFile.trim()
  }
  if (typeof env?.DSH_PERSONA_DOCS_FILE === 'string' && env.DSH_PERSONA_DOCS_FILE.trim()) {
    return env.DSH_PERSONA_DOCS_FILE.trim()
  }
  return DOCS_FILE
}

function normalizePathForKey(targetPath: string, caseInsensitive = DEFAULT_CASE_INSENSITIVE): string {
  const resolved = path.resolve(targetPath)
  return caseInsensitive ? resolved.toLowerCase() : resolved
}

function buildPathCheckOpts(options: DocsOptions = {}): {
  homeDir: string
  caseInsensitive: boolean
  effectiveSettings: Partial<PluginSettings>
  checkOpts: PathCheckOptions
} {
  const homeDir = options.homeDir || homedir()
  const caseInsensitive = options.caseInsensitive ?? DEFAULT_CASE_INSENSITIVE
  const effectiveSettings = options.settings || getEffectiveSettingsSync({
    env: options.env || process.env,
    settingsFile: options.settingsFile,
    homeDir,
  })
  const checkOpts: PathCheckOptions = {
    caseInsensitive,
    homeDir,
    extraBlockedPatterns: effectiveSettings.extraBlockedPatterns,
    env: options.env,
    settingsFile: options.settingsFile,
  }
  return { homeDir, caseInsensitive, effectiveSettings, checkOpts }
}

export function validateFavoriteDocPath(
  rawPath: unknown,
  options: DocsOptions = {},
): { ok: true; path: string } | { ok: false; status: number; error: string } {
  if (typeof rawPath !== 'string') {
    return { ok: false, status: 400, error: '文档路径必须为字符串' }
  }
  const rawTrimmed = rawPath.trim()
  if (!rawTrimmed || rawTrimmed.length > 2048 || /[\r\n\0]/.test(rawTrimmed)) {
    return { ok: false, status: 400, error: '无效的文档路径' }
  }
  if (hasParentTraversal(rawTrimmed)) {
    return { ok: false, status: 400, error: '路径不允许包含上级目录跳转 (..)' }
  }
  if (rawTrimmed === '~' || rawTrimmed === '~/' || rawTrimmed === '~\\') {
    return { ok: false, status: 400, error: '仅支持具体的 Markdown 文件路径' }
  }
  const { homeDir, checkOpts } = buildPathCheckOpts(options)
  let expanded = rawTrimmed
  if (expanded.startsWith('~/') || expanded.startsWith('~\\')) {
    const subPath = expanded.slice(2)
    if (!subPath || hasParentTraversal(subPath)) {
      return { ok: false, status: 400, error: '路径不允许包含上级目录跳转 (..)' }
    }
    expanded = path.join(homeDir, subPath)
  }
  if (!path.isAbsolute(expanded)) {
    return { ok: false, status: 400, error: '仅支持绝对路径或以 ~/ 开头的 Markdown 文件路径' }
  }
  if (hasParentTraversal(expanded)) {
    return { ok: false, status: 400, error: '路径不允许包含上级目录跳转 (..)' }
  }
  const resolved = path.resolve(expanded)
  if (isRootOrHomeDir(resolved, checkOpts)) {
    return { ok: false, status: 400, error: '仅支持具体的 Markdown 文件路径' }
  }
  if (!MARKDOWN_EXT_RE.test(resolved)) {
    return { ok: false, status: 400, error: '仅支持 .md 或 .markdown 文档' }
  }
  if (isSensitivePath(resolved, checkOpts)) {
    return { ok: false, status: 403, error: '出于安全限制，禁止访问敏感路径' }
  }
  return { ok: true, path: resolved }
}

async function resolveDocsAllowedRoots(options: DocsOptions = {}): Promise<string[]> {
  const { caseInsensitive, homeDir, effectiveSettings } = buildPathCheckOpts(options)
  return resolveEffectiveAllowedRoots({
    caseInsensitive,
    homeDir,
    settings: effectiveSettings,
    settingsFile: options.settingsFile,
    env: options.env,
    extraBlockedPatterns: effectiveSettings.extraBlockedPatterns,
    allowedRoots: options.allowedRoots,
    getAllowedRoots: options.getAllowedRoots,
  })
}

async function readBoundedTextFromHandle(
  targetPath: string,
  maxBytes: number,
): Promise<
  | { ok: true; content: string; revision: string; size: number; mtimeMs: number; ino: number; mode: number }
  | { ok: false; status: number; error: string }
> {
  let fh: Awaited<ReturnType<typeof open>> | null = null
  try {
    fh = await open(targetPath, 'r')
    const info = await fh.stat()
    if (!info.isFile()) {
      return { ok: false, status: 400, error: '目标路径不是常规文件' }
    }
    if (info.size > maxBytes) {
      return {
        ok: false,
        status: 413,
        error: `文档体积超出限制 (${Math.round(info.size / 1024)} KB > ${Math.round(maxBytes / 1024)} KB)`,
      }
    }
    const cap = maxBytes + 1
    const chunks: Buffer[] = []
    let total = 0
    while (total < cap) {
      const toRead = Math.min(64 * 1024, cap - total)
      const buf = Buffer.allocUnsafe(toRead)
      const { bytesRead } = await fh.read(buf, 0, toRead, null)
      if (bytesRead <= 0) break
      chunks.push(bytesRead === toRead ? buf : buf.subarray(0, bytesRead))
      total += bytesRead
    }
    if (total > maxBytes) {
      return {
        ok: false,
        status: 413,
        error: `文档体积超出限制 (> ${Math.round(maxBytes / 1024)} KB)`,
      }
    }
    const full = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, total)
    const probeLen = Math.min(full.length, 4096)
    for (let i = 0; i < probeLen; i++) {
      if (full[i] === 0) {
        return { ok: false, status: 415, error: '二进制文件不支持作为 Markdown 读取' }
      }
    }
    return {
      ok: true,
      content: full.toString('utf8'),
      revision: computeDocRevision(full),
      size: total,
      mtimeMs: info.mtimeMs,
      ino: info.ino,
      mode: info.mode & 0o777,
    }
  } catch (err) {
    const code = extractErrorCode(err)
    if (code === 'ENOENT') {
      return { ok: false, status: 404, error: '文件不存在' }
    }
    if (code === 'EACCES' || code === 'EPERM') {
      return { ok: false, status: 403, error: '无权限访问该文档' }
    }
    return { ok: false, status: 500, error: '读取文档失败' }
  } finally {
    if (fh) {
      await fh.close().catch(() => undefined)
    }
  }
}

async function atomicWriteRegularFile(
  targetPath: string,
  content: string,
  mode = 0o644,
  verifyUnchanged?: () => Promise<boolean>,
): Promise<boolean> {
  const dir = path.dirname(targetPath)
  await mkdir(dir, { recursive: true })
  const tempPath = `${targetPath}.${randomUUID()}.tmp`
  let fh: Awaited<ReturnType<typeof open>> | null = null
  try {
    fh = await open(tempPath, 'wx', mode || 0o644)
    await fh.writeFile(content, 'utf8')
    await fh.close()
    fh = null
    if (verifyUnchanged) {
      const unchanged = await verifyUnchanged()
      if (!unchanged) {
        await rm(tempPath, { force: true }).catch(() => undefined)
        return false
      }
    }
    await rename(tempPath, targetPath)
    return true
  } catch (err) {
    if (fh) {
      await fh.close().catch(() => undefined)
    }
    await rm(tempPath, { force: true }).catch(() => undefined)
    throw err
  }
}

function defaultEntries(options: DocsOptions = {}): PersistedDocFavorite[] {
  const { caseInsensitive } = buildPathCheckOpts(options)
  const list = Array.isArray(options.defaultFavorites) ? options.defaultFavorites : DEFAULT_DOC_FAVORITES
  const out: PersistedDocFavorite[] = []
  const seen = new Set<string>()
  for (const raw of list) {
    const check = validateFavoriteDocPath(raw, options)
    if (!check.ok) continue
    const key = normalizePathForKey(check.path, caseInsensitive)
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ path: check.path })
  }
  return out
}

export async function loadFavoriteDocsConfig(
  options: DocsOptions = {},
): Promise<{ items: PersistedDocFavorite[]; isDefault: boolean }> {
  const filePath = resolveDocsFilePath(options)
  const { caseInsensitive } = buildPathCheckOpts(options)
  const readOut = await readBoundedTextFromHandle(filePath, MAX_FAVORITE_CONFIG_BYTES)
  if (!readOut.ok) {
    if (readOut.status !== 404) {
      logWarn('docs.load', 'Failed to read doc-favorites.json', { status: readOut.status }, options)
    }
    return { items: defaultEntries(options), isDefault: true }
  }
  try {
    const parsed = JSON.parse(readOut.content) as Partial<PersistedDocsPayload> | PersistedDocFavorite[]
    const rawItems = Array.isArray(parsed)
      ? parsed
      : (Array.isArray(parsed?.items) ? parsed.items : null)
    if (!rawItems) {
      return { items: defaultEntries(options), isDefault: true }
    }
    const items: PersistedDocFavorite[] = []
    const seen = new Set<string>()
    for (const entry of rawItems) {
      const candidatePath = typeof entry === 'string'
        ? entry
        : (entry && typeof entry === 'object' ? (entry as PersistedDocFavorite).path : '')
      const check = validateFavoriteDocPath(candidatePath, options)
      if (!check.ok) continue
      const key = normalizePathForKey(check.path, caseInsensitive)
      if (seen.has(key)) continue
      seen.add(key)
      const customTitle = entry && typeof entry === 'object' && typeof entry.title === 'string'
        ? entry.title.trim().slice(0, 120)
        : ''
      const addedAt = entry && typeof entry === 'object' && typeof entry.addedAt === 'number' && Number.isFinite(entry.addedAt)
        ? entry.addedAt
        : undefined
      items.push({
        path: check.path,
        ...(customTitle ? { title: customTitle } : {}),
        ...(addedAt ? { addedAt } : {}),
      })
      if (items.length >= MAX_FAVORITE_DOCS) break
    }
    return { items, isDefault: false }
  } catch (err) {
    logWarn('docs.load', 'Failed to parse doc-favorites.json', { code: extractErrorCode(err) }, options)
    return { items: defaultEntries(options), isDefault: true }
  }
}

export async function saveFavoriteDocsConfig(
  items: PersistedDocFavorite[],
  options: DocsOptions = {},
): Promise<void> {
  const filePath = resolveDocsFilePath(options)
  const payload: PersistedDocsPayload = {
    version: 1,
    items: items.slice(0, MAX_FAVORITE_DOCS),
  }
  await atomicWriteRegularFile(filePath, JSON.stringify(payload, null, 2) + '\n', 0o600)
}

function fallbackDocTitle(filePath: string): string {
  const base = path.basename(filePath)
  return base.replace(MARKDOWN_EXT_RE, '') || base
}

async function probeFavoriteItem(
  entry: PersistedDocFavorite,
  allowedRoots: readonly string[],
  options: DocsOptions = {},
): Promise<DocFavoriteItem> {
  const { caseInsensitive, checkOpts } = buildPathCheckOpts(options)
  const name = path.basename(entry.path)
  const title = entry.title || fallbackDocTitle(entry.path)
  try {
    const real = await realpath(entry.path)
    if (
      !MARKDOWN_EXT_RE.test(real) ||
      isRootOrHomeDir(real, checkOpts) ||
      !isPathWithinAnyRoot(real, allowedRoots, caseInsensitive) ||
      isSensitivePath(real, checkOpts)
    ) {
      return { path: entry.path, name, title, exists: false }
    }
    const info = await stat(real)
    if (!info.isFile()) {
      return { path: entry.path, name, title, exists: false }
    }
    return {
      path: entry.path,
      name,
      title,
      exists: true,
      size: info.size,
      mtimeMs: info.mtimeMs,
    }
  } catch {
    return { path: entry.path, name, title, exists: false }
  }
}

export async function listFavoriteDocs(options: DocsOptions = {}): Promise<DocsListResult> {
  const [{ items, isDefault }, allowedRoots] = await Promise.all([
    loadFavoriteDocsConfig(options),
    resolveDocsAllowedRoots(options),
  ])
  const probed = await Promise.all(items.map((entry) => probeFavoriteItem(entry, allowedRoots, options)))
  return {
    ok: true,
    items: probed,
    isDefault,
  }
}

async function resolveRegisteredFavorite(
  rawPath: unknown,
  options: DocsOptions = {},
): Promise<
  | { ok: true; entry: PersistedDocFavorite; realPath: string; maxTextBytes: number }
  | { ok: false; status: number; error: string; path?: string }
> {
  const check = validateFavoriteDocPath(rawPath, options)
  if (!check.ok) {
    return check
  }
  const { caseInsensitive, effectiveSettings, checkOpts } = buildPathCheckOpts(options)
  const [{ items }, allowedRoots] = await Promise.all([
    loadFavoriteDocsConfig(options),
    resolveDocsAllowedRoots(options),
  ])
  const targetKey = normalizePathForKey(check.path, caseInsensitive)
  const entry = items.find((item) => normalizePathForKey(item.path, caseInsensitive) === targetKey)
  if (!entry) {
    return { ok: false, status: 403, error: '该路径未在文档收藏清单中', path: check.path }
  }
  const maxTextBytes = typeof options.maxTextBytes === 'number' && options.maxTextBytes > 0
    ? options.maxTextBytes
    : (effectiveSettings.maxTextBytes || MAX_TEXT_BYTES)

  const canonicalCandidate = await canonicalizePathForCheck(entry.path)
  if (
    isRootOrHomeDir(canonicalCandidate, checkOpts) ||
    !isPathWithinAnyRoot(canonicalCandidate, allowedRoots, caseInsensitive) ||
    isSensitivePath(canonicalCandidate, checkOpts)
  ) {
    return {
      ok: false,
      status: 403,
      error: '出于安全限制，该文档不在允许访问的工作区或 allowedRoots 范围内',
      path: entry.path,
    }
  }

  let real: string
  try {
    real = await realpath(entry.path)
  } catch (err) {
    const code = extractErrorCode(err)
    return {
      ok: false,
      status: code === 'ENOENT' ? 404 : 403,
      error: code === 'ENOENT' ? '文件不存在' : '无法访问该文档',
      path: entry.path,
    }
  }

  if (
    !MARKDOWN_EXT_RE.test(real) ||
    isRootOrHomeDir(real, checkOpts) ||
    !isPathWithinAnyRoot(real, allowedRoots, caseInsensitive) ||
    isSensitivePath(real, checkOpts)
  ) {
    return { ok: false, status: 403, error: '出于安全限制，禁止访问目标文件', path: entry.path }
  }

  return { ok: true, entry, realPath: real, maxTextBytes }
}

export async function readFavoriteDoc(
  rawPath: unknown,
  options: DocsOptions = {},
): Promise<DocsReadResult> {
  const resolved = await resolveRegisteredFavorite(rawPath, options)
  if (!resolved.ok) return resolved
  const { entry, realPath, maxTextBytes } = resolved
  const readOut = await readBoundedTextFromHandle(realPath, maxTextBytes)
  if (!readOut.ok) {
    if (readOut.status >= 500) {
      logWarn('docs.read', 'Failed to read favorite markdown file', { status: readOut.status }, options)
    }
    return { ok: false, status: readOut.status, error: readOut.error, path: entry.path }
  }
  const item: DocFavoriteItem = {
    path: entry.path,
    name: path.basename(entry.path),
    title: entry.title || fallbackDocTitle(entry.path),
    exists: true,
    size: readOut.size,
    mtimeMs: readOut.mtimeMs,
  }
  return {
    ok: true,
    item,
    content: readOut.content,
    revision: readOut.revision,
    mtimeMs: readOut.mtimeMs,
    size: readOut.size,
  }
}

export async function toggleFavoriteDocCheckbox(
  rawPath: unknown,
  lineIndex: unknown,
  checked: unknown,
  options: DocsOptions = {},
): Promise<DocsMutationResult> {
  if (typeof lineIndex !== 'number' || !Number.isInteger(lineIndex) || lineIndex < 0) {
    return { ok: false, status: 400, error: '无效的复选框行号' }
  }
  if (typeof checked !== 'boolean') {
    return { ok: false, status: 400, error: '复选框状态必须为布尔值' }
  }
  const expectedRevision = typeof options.expectedRevision === 'string'
    ? options.expectedRevision.trim()
    : ''
  const resolved = await resolveRegisteredFavorite(rawPath, options)
  if (!resolved.ok) return resolved
  const { entry, realPath, maxTextBytes } = resolved
  const { caseInsensitive, checkOpts } = buildPathCheckOpts(options)

  return withFileLock(realPath, async (): Promise<DocsMutationResult> => {
    try {
      const allowedRoots = await resolveDocsAllowedRoots(options)
      const latestReal = await realpath(entry.path)
      if (
        latestReal !== realPath ||
        !MARKDOWN_EXT_RE.test(latestReal) ||
        isRootOrHomeDir(latestReal, checkOpts) ||
        !isPathWithinAnyRoot(latestReal, allowedRoots, caseInsensitive) ||
        isSensitivePath(latestReal, checkOpts)
      ) {
        return { ok: false, status: 403, error: '出于安全限制，目标文件状态已变更' }
      }
      const linkInfo = await lstat(realPath)
      if (!linkInfo.isFile()) {
        return { ok: false, status: 400, error: '目标路径不是常规文件' }
      }

      const readOut = await readBoundedTextFromHandle(realPath, maxTextBytes)
      if (!readOut.ok) {
        return { ok: false, status: readOut.status, error: readOut.error }
      }

      if (options.requireRevision && !expectedRevision) {
        return {
          ok: false,
          status: 409,
          error: '缺少文档版本校验 (expectedRevision)，请先刷新文档后重试',
          content: readOut.content,
          revision: readOut.revision,
          mtimeMs: readOut.mtimeMs,
          size: readOut.size,
        }
      }

      if (expectedRevision && expectedRevision !== readOut.revision) {
        return {
          ok: false,
          status: 409,
          error: '文档内容已变更，请基于最新内容重试',
          content: readOut.content,
          revision: readOut.revision,
          mtimeMs: readOut.mtimeMs,
          size: readOut.size,
        }
      }

      if (
        (typeof options.expectedMtimeMs === 'number' && Number.isFinite(options.expectedMtimeMs) && Math.abs(options.expectedMtimeMs - readOut.mtimeMs) > 1) ||
        (typeof options.expectedSize === 'number' && Number.isFinite(options.expectedSize) && options.expectedSize !== readOut.size)
      ) {
        return {
          ok: false,
          status: 409,
          error: '文档已被外部修改，请基于最新内容重试',
          content: readOut.content,
          revision: readOut.revision,
          mtimeMs: readOut.mtimeMs,
          size: readOut.size,
        }
      }

      const rawContent = readOut.content
      const eol = rawContent.includes('\r\n') ? '\r\n' : '\n'
      const normalized = rawContent.replace(/\r\n/g, '\n')
      const lines = normalized.split('\n')
      if (lineIndex >= lines.length) {
        return {
          ok: false,
          status: 409,
          error: '文档内容已变化，请刷新后再试',
          content: readOut.content,
          revision: readOut.revision,
          mtimeMs: readOut.mtimeMs,
          size: readOut.size,
        }
      }
      const match = lines[lineIndex].match(TASK_LINE_RE)
      if (!match) {
        return {
          ok: false,
          status: 409,
          error: '指定行不是任务复选框，请刷新后再试',
          content: readOut.content,
          revision: readOut.revision,
          mtimeMs: readOut.mtimeMs,
          size: readOut.size,
        }
      }
      lines[lineIndex] = `${match[1]}${checked ? 'x' : ' '}${match[3]}`
      const nextContent = lines.join(eol)
      const nextByteLen = Buffer.byteLength(nextContent, 'utf8')
      if (nextByteLen > maxTextBytes) {
        return { ok: false, status: 413, error: '文档体积超出限制，无法回写' }
      }

      const committed = await atomicWriteRegularFile(realPath, nextContent, readOut.mode || 0o644, async () => {
        if (typeof options.beforeWriteHook === 'function') {
          await options.beforeWriteHook()
        }
        const preRenameStat = await lstat(realPath)
        if (!preRenameStat.isFile()) return false
        if (
          preRenameStat.ino !== readOut.ino ||
          preRenameStat.size !== readOut.size ||
          preRenameStat.mtimeMs !== readOut.mtimeMs
        ) {
          return false
        }
        const preRenameRead = await readBoundedTextFromHandle(realPath, maxTextBytes)
        return preRenameRead.ok && preRenameRead.revision === readOut.revision
      })
      if (!committed) {
        const latest = await readBoundedTextFromHandle(realPath, maxTextBytes)
        return {
          ok: false,
          status: 409,
          error: '写入前检测到文档已被外部修改，请基于最新内容重试',
          ...(latest.ok
            ? {
                content: latest.content,
                revision: latest.revision,
                mtimeMs: latest.mtimeMs,
                size: latest.size,
              }
            : {}),
        }
      }
      const nextRevision = computeDocRevision(nextContent)
      const nextInfo = await stat(realPath)
      const item: DocFavoriteItem = {
        path: entry.path,
        name: path.basename(entry.path),
        title: entry.title || fallbackDocTitle(entry.path),
        exists: true,
        size: nextInfo.size,
        mtimeMs: nextInfo.mtimeMs,
      }
      return {
        ok: true,
        item,
        content: nextContent,
        revision: nextRevision,
        mtimeMs: nextInfo.mtimeMs,
        size: nextInfo.size,
        lineIndex,
        checked,
      }
    } catch (err) {
      const code = extractErrorCode(err)
      logWarn('docs.toggleCheckbox', 'Failed to update markdown checkbox', { code }, options)
      return { ok: false, status: 500, error: '回写文档失败' }
    }
  })
}

export async function reorderFavoriteDocs(
  rawPaths: unknown,
  options: DocsOptions = {},
): Promise<DocsMutationResult> {
  if (!Array.isArray(rawPaths)) {
    return { ok: false, status: 400, error: '排序路径列表必须为数组' }
  }
  const configFile = resolveDocsFilePath(options)
  const { caseInsensitive } = buildPathCheckOpts(options)

  return withFileLock(configFile, async (): Promise<DocsMutationResult> => {
    const { items } = await loadFavoriteDocsConfig(options)
    const existingByKey = new Map<string, PersistedDocFavorite>()
    for (const item of items) {
      existingByKey.set(normalizePathForKey(item.path, caseInsensitive), item)
    }

    const reordered: PersistedDocFavorite[] = []
    const seen = new Set<string>()
    for (const candidate of rawPaths) {
      if (typeof candidate !== 'string' || !candidate.trim()) continue
      const check = validateFavoriteDocPath(candidate, options)
      if (!check.ok) continue
      const key = normalizePathForKey(check.path, caseInsensitive)
      if (seen.has(key)) continue
      const existing = existingByKey.get(key)
      if (!existing) continue
      seen.add(key)
      reordered.push(existing)
    }

    for (const item of items) {
      const key = normalizePathForKey(item.path, caseInsensitive)
      if (!seen.has(key)) {
        seen.add(key)
        reordered.push(item)
      }
    }

    await saveFavoriteDocsConfig(reordered, options)
    return listFavoriteDocs(options)
  })
}

export async function handleDocsMutation(
  body: unknown,
  options: DocsOptions = {},
): Promise<DocsMutationResult> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, status: 400, error: '请求体必须为 JSON 对象' }
  }
  const obj = body as Record<string, unknown>
  const action = typeof obj.action === 'string' ? obj.action.trim() : ''
  const configFile = resolveDocsFilePath(options)

  if (action === 'add') {
    const check = validateFavoriteDocPath(obj.path, options)
    if (!check.ok) return check
    const { caseInsensitive, checkOpts } = buildPathCheckOpts(options)
    const allowedRoots = await resolveDocsAllowedRoots(options)
    const canonicalTarget = await canonicalizePathForCheck(check.path)
    if (
      isRootOrHomeDir(canonicalTarget, checkOpts) ||
      !isPathWithinAnyRoot(canonicalTarget, allowedRoots, caseInsensitive) ||
      isSensitivePath(canonicalTarget, checkOpts)
    ) {
      return {
        ok: false,
        status: 403,
        error: '出于安全限制，只能收藏当前工作区或 allowedRoots 允许范围内的 Markdown 文档',
      }
    }
    if (!MARKDOWN_EXT_RE.test(canonicalTarget)) {
      return { ok: false, status: 403, error: '目标文件必须是 .md 或 .markdown 文档' }
    }

    return withFileLock(configFile, async (): Promise<DocsMutationResult> => {
      const { items } = await loadFavoriteDocsConfig(options)
      const key = normalizePathForKey(check.path, caseInsensitive)
      const customTitle = typeof obj.title === 'string' ? obj.title.trim().slice(0, 120) : ''
      const existingIdx = items.findIndex((it) => normalizePathForKey(it.path, caseInsensitive) === key)
      const nextItems = [...items]
      if (existingIdx >= 0) {
        if (customTitle) {
          nextItems[existingIdx] = { ...nextItems[existingIdx], title: customTitle }
        }
      } else {
        if (nextItems.length >= MAX_FAVORITE_DOCS) {
          return { ok: false, status: 400, error: `收藏文档数量已达上限 (${MAX_FAVORITE_DOCS})` }
        }
        nextItems.push({
          path: check.path,
          ...(customTitle ? { title: customTitle } : {}),
          addedAt: Date.now(),
        })
      }
      await saveFavoriteDocsConfig(nextItems, options)
      return listFavoriteDocs(options)
    })
  }

  if (action === 'remove') {
    const rawPath = typeof obj.path === 'string' ? obj.path.trim() : ''
    if (!rawPath) {
      return { ok: false, status: 400, error: '缺少要移除的文档路径' }
    }
    const { homeDir, caseInsensitive } = buildPathCheckOpts(options)
    const expanded = rawPath.startsWith('~/') || rawPath.startsWith('~\\')
      ? path.join(homeDir, rawPath.slice(2))
      : rawPath
    const targetKey = normalizePathForKey(expanded, caseInsensitive)
    return withFileLock(configFile, async (): Promise<DocsMutationResult> => {
      const { items } = await loadFavoriteDocsConfig(options)
      const nextItems = items.filter((it) => normalizePathForKey(it.path, caseInsensitive) !== targetKey)
      await saveFavoriteDocsConfig(nextItems, options)
      return listFavoriteDocs(options)
    })
  }

  if (action === 'reorder') {
    return reorderFavoriteDocs(obj.paths, options)
  }

  if (action === 'reset') {
    return withFileLock(configFile, async (): Promise<DocsMutationResult> => {
      const defaults = defaultEntries(options)
      await saveFavoriteDocsConfig(defaults, options)
      return listFavoriteDocs(options)
    })
  }

  if (action === 'toggleCheckbox') {
    const expectedRevision = typeof obj.expectedRevision === 'string'
      ? obj.expectedRevision
      : options.expectedRevision
    const expectedMtimeMs = typeof obj.expectedMtimeMs === 'number' && Number.isFinite(obj.expectedMtimeMs)
      ? obj.expectedMtimeMs
      : options.expectedMtimeMs
    const expectedSize = typeof obj.expectedSize === 'number' && Number.isFinite(obj.expectedSize)
      ? obj.expectedSize
      : options.expectedSize
    return toggleFavoriteDocCheckbox(obj.path, obj.lineIndex, obj.checked, {
      ...options,
      requireRevision: options.requireRevision !== false,
      ...(expectedRevision !== undefined ? { expectedRevision } : {}),
      ...(expectedMtimeMs !== undefined ? { expectedMtimeMs } : {}),
      ...(expectedSize !== undefined ? { expectedSize } : {}),
    })
  }

  return { ok: false, status: 400, error: `不支持的操作: ${action || '(empty)'}` }
}
