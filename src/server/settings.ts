import path from 'node:path'
import { homedir } from 'node:os'
import { readFileSync, statSync } from 'node:fs'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import type {
  EffectiveSettingsState,
  EngineAdapterDef,
  GlassPreset,
  HomeSectionConfig,
  HomeSectionId,
  PluginSettings,
  RouteTabConfig,
  SettingKey,
  SettingSource,
} from '../shared/types'
import {
  DEFAULT_PROXY_PORT,
  DEFAULT_PROXY_PORT_MAX,
  MAX_IMAGE_BYTES,
  MAX_TEXT_BYTES,
  PLUGIN_VERSION,
  SETTINGS_FILE,
} from './constants'
import { parsePersonaUrl } from './security'
import {
  listEngineAdapters,
  syncEngineRegistryFromSettings,
  validateCustomEngine,
} from './engines'
import { extractErrorCode, logWarn, type LogOptions } from './logger'

export const MIN_TEXT_BYTES = 16 * 1024
export const MAX_TEXT_BYTES_LIMIT = 10 * 1024 * 1024
export const MIN_IMAGE_BYTES = 64 * 1024
export const MAX_IMAGE_BYTES_LIMIT = 50 * 1024 * 1024
export const MIN_QUOTAS_REFRESH_MS = 15_000
export const MAX_QUOTAS_REFRESH_MS = 3_600_000
export const DEFAULT_QUOTAS_REFRESH_MS = 120_000
export const MIN_STALE_SESSION_ARCHIVE_DAYS = 1
export const MAX_STALE_SESSION_ARCHIVE_DAYS = 90
export const DEFAULT_STALE_SESSION_ARCHIVE_DAYS = 3
export const MIN_IFRAME_IDLE_HIBERNATE_MINUTES = 0
export const MAX_IFRAME_IDLE_HIBERNATE_MINUTES = 240
export const DEFAULT_IFRAME_IDLE_HIBERNATE_MINUTES = 10

export const GLASS_PRESETS = Object.freeze(['smoky', 'clear', 'solid', 'midnight', 'obsidian', 'flat'] as const)
export const HOME_SECTION_IDS = Object.freeze([
  'needsYou',
  'quotas',
  'todos',
  'tasks',
  'docs',
  'deliveries',
  'analytics',
] as const)

export const DEFAULT_HOME_SECTIONS: readonly HomeSectionConfig[] = Object.freeze([
  Object.freeze({ id: 'needsYou' as HomeSectionId, enabled: true }),
  Object.freeze({ id: 'quotas' as HomeSectionId, enabled: true }),
  Object.freeze({ id: 'todos' as HomeSectionId, enabled: true }),
  Object.freeze({ id: 'tasks' as HomeSectionId, enabled: true }),
  Object.freeze({ id: 'docs' as HomeSectionId, enabled: true }),
  Object.freeze({ id: 'deliveries' as HomeSectionId, enabled: true }),
  Object.freeze({ id: 'analytics' as HomeSectionId, enabled: true }),
])

export const DEFAULT_ROUTES: readonly RouteTabConfig[] = Object.freeze([
  Object.freeze({ id: 'home', path: '/', labelZh: '主会话', labelEn: 'Main', enabled: true, builtin: true }),
  Object.freeze({ id: 'terminals', path: '/terminal?view=terminals', labelZh: '终端', labelEn: 'Terminals', enabled: true, builtin: true }),
  Object.freeze({ id: 'main', path: '/a', labelZh: '助手', labelEn: 'Assistant', enabled: true, builtin: true }),
  Object.freeze({ id: 'inbox', path: '/inbox', labelZh: '收件箱', labelEn: 'Inbox', enabled: true, builtin: true }),
  Object.freeze({ id: 'new', path: '/j/new', labelZh: '新对话', labelEn: 'New chat', enabled: true, builtin: true }),
  Object.freeze({ id: 'analytics', path: '/__analytics__', labelZh: '统计', labelEn: 'Stats', enabled: true, builtin: true }),
  Object.freeze({ id: 'todos', path: '/__todos__', labelZh: '待办', labelEn: 'Todos', enabled: true, builtin: true }),
  Object.freeze({ id: 'docs', path: '/__docs__', labelZh: '文档', labelEn: 'Docs', enabled: true, builtin: true }),
])

const ROUTE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/
const ENGINE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,23}$/

export const DEFAULT_SETTINGS = Object.freeze({
  personaUrl: '',
  allowRemote: false,
  proxyPort: DEFAULT_PROXY_PORT,
  proxyPortMax: DEFAULT_PROXY_PORT_MAX,
  allowedRoots: Object.freeze([] as string[]),
  extraBlockedPatterns: Object.freeze([] as string[]),
  maxTextBytes: MAX_TEXT_BYTES,
  maxImageBytes: MAX_IMAGE_BYTES,
  autoLanding: true,
  autoHidePersonaSectionsWhenOffline: true,
  hidePersonaPixel: false,
  iframeIdleHibernateMinutes: DEFAULT_IFRAME_IDLE_HIBERNATE_MINUTES,
  quotasRefreshIntervalMs: DEFAULT_QUOTAS_REFRESH_MS,
  staleSessionArchiveDays: DEFAULT_STALE_SESSION_ARCHIVE_DAYS,
  homeSections: DEFAULT_HOME_SECTIONS,
  routes: DEFAULT_ROUTES,
  glassPreset: 'smoky' as GlassPreset,
  customEngines: Object.freeze([] as EngineAdapterDef[]),
  erasedEngineIds: Object.freeze([] as string[]),
})

const SETTING_KEYS = Object.freeze(Object.keys(DEFAULT_SETTINGS) as SettingKey[])
const BUILTIN_ROUTE_IDS = new Set(DEFAULT_ROUTES.map((r) => r.id))
const BUILTIN_ROUTES_BY_ID = new Map(DEFAULT_ROUTES.map((r) => [r.id, r]))
const SETTINGS_SCHEMA_VERSION = 2

function getPersistedSchemaVersion(obj: unknown): number {
  if (!obj || typeof obj !== 'object') return 0
  const rec = obj as Record<string, unknown> & { __schemaVersion?: number }
  if (typeof rec.__schemaVersion === 'number' && Number.isFinite(rec.__schemaVersion)) {
    return rec.__schemaVersion
  }
  if (typeof rec.schemaVersion === 'number' && Number.isFinite(rec.schemaVersion)) {
    return rec.schemaVersion
  }
  return 1
}

function tagSchemaVersion<T extends object>(target: T, version = SETTINGS_SCHEMA_VERSION): T {
  Object.defineProperty(target, '__schemaVersion', {
    value: version,
    enumerable: false,
    configurable: true,
    writable: true,
  })
  return target
}

export interface SettingsFileOptions extends LogOptions {
  env?: NodeJS.ProcessEnv
  settingsFile?: string
  bypassCache?: boolean
  homeDir?: string
  pluginConfig?: Record<string, unknown>
  syncEngines?: boolean
}

export interface ValidateSettingsPatchOptions {
  strict?: boolean
  homeDir?: string
  currentSettings?: Partial<PluginSettings>
  migrateLegacyRoutes?: boolean
}

export type ValidateFieldResult<T = unknown> =
  | { ok: true; value: T }
  | { ok: false; error: string }

export type ValidateSettingsPatchResult =
  | { ok: true; values: Partial<PluginSettings> }
  | { ok: false; status: number; error: string }

export interface MergeSettingsLayersInput {
  persisted?: Record<string, unknown>
  pluginConfig?: Record<string, unknown>
  env?: NodeJS.ProcessEnv
  homeDir?: string
}

export interface MergedSettingsLayers {
  settings: PluginSettings
  persisted: Partial<PluginSettings>
  sources: Record<SettingKey, SettingSource>
  lockedByEnv: SettingKey[]
}

export type SettingsMutationResult =
  | (EffectiveSettingsState & { status?: number })
  | { ok: false; status: number; error: string }

export interface HandleSettingsMutationOptions extends SettingsFileOptions {
  onChange?: (settings: PluginSettings) => void
}

let activePluginConfig: Record<string, unknown> = {}
let settingsCache: {
  filePath: string | null
  mtimeMs: number
  size: number
  persisted: Partial<PluginSettings>
} = {
  filePath: null,
  mtimeMs: -1,
  size: -1,
  persisted: {},
}

export function clearSettingsCache(): void {
  settingsCache = {
    filePath: null,
    mtimeMs: -1,
    size: -1,
    persisted: {},
  }
}

export function setPluginConfig(pluginConfig: unknown): void {
  activePluginConfig = pluginConfig && typeof pluginConfig === 'object' ? { ...(pluginConfig as Record<string, unknown>) } : {}
}

export function getPluginConfig(): Record<string, unknown> {
  return { ...activePluginConfig }
}

export function resolveSettingsFilePath(options: SettingsFileOptions = {}): string {
  const env = options.env || process.env
  if (typeof options.settingsFile === 'string' && options.settingsFile.trim()) {
    return options.settingsFile.trim()
  }
  if (typeof env?.DSH_PERSONA_SETTINGS_FILE === 'string' && env.DSH_PERSONA_SETTINGS_FILE.trim()) {
    return env.DSH_PERSONA_SETTINGS_FILE.trim()
  }
  return SETTINGS_FILE
}

function cloneDefaultSettings(): PluginSettings {
  return {
    personaUrl: DEFAULT_SETTINGS.personaUrl,
    allowRemote: DEFAULT_SETTINGS.allowRemote,
    proxyPort: DEFAULT_SETTINGS.proxyPort,
    proxyPortMax: DEFAULT_SETTINGS.proxyPortMax,
    allowedRoots: [],
    extraBlockedPatterns: [],
    maxTextBytes: DEFAULT_SETTINGS.maxTextBytes,
    maxImageBytes: DEFAULT_SETTINGS.maxImageBytes,
    autoLanding: DEFAULT_SETTINGS.autoLanding,
    autoHidePersonaSectionsWhenOffline: DEFAULT_SETTINGS.autoHidePersonaSectionsWhenOffline,
    hidePersonaPixel: DEFAULT_SETTINGS.hidePersonaPixel,
    iframeIdleHibernateMinutes: DEFAULT_SETTINGS.iframeIdleHibernateMinutes,
    quotasRefreshIntervalMs: DEFAULT_SETTINGS.quotasRefreshIntervalMs,
    staleSessionArchiveDays: DEFAULT_SETTINGS.staleSessionArchiveDays,
    homeSections: DEFAULT_HOME_SECTIONS.map((s) => ({ ...s })),
    routes: DEFAULT_ROUTES.map((r) => ({ ...r })),
    glassPreset: DEFAULT_SETTINGS.glassPreset,
    customEngines: [],
    erasedEngineIds: [],
  }
}

function parseBoolStrict(value: unknown): ValidateFieldResult<boolean> {
  if (typeof value === 'boolean') return { ok: true, value }
  return { ok: false, error: '必须为布尔值' }
}

function parseBoolEnv(raw: unknown): { ok: true; value: boolean } | { ok: false } {
  if (typeof raw !== 'string') return { ok: false }
  const v = raw.trim().toLowerCase()
  if (v === '1' || v === 'true' || v === 'yes' || v === 'on') return { ok: true, value: true }
  if (v === '0' || v === 'false' || v === 'no' || v === 'off') return { ok: true, value: false }
  return { ok: false }
}

function parseIntRange(value: unknown, min: number, max: number, label: string): ValidateFieldResult<number> {
  const n = typeof value === 'number' ? value : (typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN)
  if (!Number.isInteger(n) || n < min || n > max) {
    return { ok: false, error: `${label} 必须为 ${min}–${max} 范围内的整数` }
  }
  return { ok: true, value: n }
}

function isRootOrHomeCandidate(rawPath: string, homeDir = homedir()): boolean {
  let expanded = rawPath.trim()
  if (expanded === '~' || expanded === '~/' || expanded === '~\\') return true
  if (expanded.startsWith('~/') || expanded.startsWith('~\\')) {
    expanded = path.join(homeDir, expanded.slice(2))
  }
  if (!path.isAbsolute(expanded)) return false
  const resolved = path.resolve(expanded)
  if (path.parse(resolved).root === resolved) return true
  const homeResolved = path.resolve(homeDir)
  const isCaseInsensitive = process.platform === 'darwin' || process.platform === 'win32'
  const a = isCaseInsensitive ? resolved.toLowerCase() : resolved
  const b = isCaseInsensitive ? homeResolved.toLowerCase() : homeResolved
  return a === b
}

export function validateRoutePath(rawPath: unknown): ValidateFieldResult<string> {
  if (typeof rawPath !== 'string') {
    return { ok: false, error: '路由路径必须为字符串' }
  }
  const p = rawPath.trim()
  if (!p || p.length > 256) {
    return { ok: false, error: '路由路径不能为空且长度不超过 256' }
  }
  if (/[\r\n\0]/.test(p)) {
    return { ok: false, error: '路由路径包含非法控制字符' }
  }
  if (!p.startsWith('/') || p.startsWith('//') || p.startsWith('/\\')) {
    return { ok: false, error: '路由路径必须以单个 / 开头且禁止 // 协议相对路径' }
  }
  return { ok: true, value: p }
}

function validatePersonaUrlValue(raw: unknown): ValidateFieldResult<string> {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'personaUrl 必须为字符串' }
  }
  const trimmed = raw.trim()
  if (!trimmed) return { ok: true, value: '' }
  const parsed = parsePersonaUrl(trimmed, { allowRemote: true })
  if (!parsed.ok) {
    return { ok: false, error: `无效的 personaUrl (${parsed.error})` }
  }
  return { ok: true, value: parsed.baseUrl }
}

function validateAllowedRoots(
  raw: unknown,
  { strict = false, homeDir = homedir() }: { strict?: boolean; homeDir?: string } = {},
): ValidateFieldResult<string[]> {
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'allowedRoots 必须为字符串数组' }
  }
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'string') {
      if (strict) return { ok: false, error: 'allowedRoots 每一项必须为字符串' }
      continue
    }
    const trimmed = item.trim()
    if (!trimmed) continue
    if (trimmed.includes('\0')) {
      if (strict) return { ok: false, error: 'allowedRoots 包含非法空字符' }
      continue
    }
    const isTildeSub = trimmed.startsWith('~/') || trimmed.startsWith('~\\')
    if (!isTildeSub && !path.isAbsolute(trimmed)) {
      if (strict) return { ok: false, error: `allowedRoots 仅允许绝对路径: ${trimmed}` }
      continue
    }
    if (isRootOrHomeCandidate(trimmed, homeDir)) {
      if (strict) return { ok: false, error: '出于安全限制，allowedRoots 禁止配置根目录 / 或用户主目录 $HOME' }
      continue
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed)
      out.push(trimmed)
      if (out.length >= 64) break
    }
  }
  return { ok: true, value: out }
}

function validateExtraBlockedPatterns(
  raw: unknown,
  { strict = false }: { strict?: boolean } = {},
): ValidateFieldResult<string[]> {
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'extraBlockedPatterns 必须为字符串数组' }
  }
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'string') {
      if (strict) return { ok: false, error: 'extraBlockedPatterns 每一项必须为字符串' }
      continue
    }
    const trimmed = item.trim()
    if (!trimmed) continue
    if (trimmed.length > 128 || /[\r\n\0]/.test(trimmed)) {
      if (strict) return { ok: false, error: `extraBlockedPatterns 包含非法规则: ${trimmed.slice(0, 32)}` }
      continue
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed)
      out.push(trimmed)
      if (out.length >= 64) break
    }
  }
  return { ok: true, value: out }
}

function validateHomeSections(
  raw: unknown,
  { strict = false }: { strict?: boolean } = {},
): ValidateFieldResult<HomeSectionConfig[]> {
  const validSet = new Set<string>(HOME_SECTION_IDS)
  const items: HomeSectionConfig[] = []
  const seen = new Set<string>()

  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object') {
        if (strict) return { ok: false, error: 'homeSections 每一项必须为 { id, enabled } 对象' }
        continue
      }
      const obj = entry as Record<string, unknown>
      const id = typeof obj.id === 'string' ? obj.id.trim() : ''
      if (!validSet.has(id)) {
        if (strict) return { ok: false, error: `未知的首页区块 ID: ${id}` }
        continue
      }
      if (seen.has(id)) continue
      seen.add(id)
      items.push({ id: id as HomeSectionId, enabled: obj.enabled !== false })
    }
  } else if (raw && typeof raw === 'object') {
    for (const [id, enabled] of Object.entries(raw as Record<string, unknown>)) {
      if (!validSet.has(id)) {
        if (strict) return { ok: false, error: `未知的首页区块 ID: ${id}` }
        continue
      }
      if (seen.has(id)) continue
      seen.add(id)
      items.push({ id: id as HomeSectionId, enabled: Boolean(enabled) })
    }
  } else {
    return { ok: false, error: 'homeSections 必须为数组或有序对象' }
  }

  const insertMissingSection = (def: HomeSectionConfig, defIdx: number) => {
    if (def.id === 'todos') {
      for (const anchor of ['tasks', 'docs', 'deliveries', 'analytics'] as const) {
        const idx = items.findIndex((x) => x.id === anchor)
        if (idx >= 0) {
          items.splice(idx, 0, { ...def })
          return
        }
      }
      items.push({ ...def })
      return
    }
    if (def.id === 'docs') {
      for (const afterAnchor of ['tasks', 'todos'] as const) {
        const idx = items.findIndex((x) => x.id === afterAnchor)
        if (idx >= 0) {
          items.splice(idx + 1, 0, { ...def })
          return
        }
      }
      for (const beforeAnchor of ['deliveries', 'analytics'] as const) {
        const idx = items.findIndex((x) => x.id === beforeAnchor)
        if (idx >= 0) {
          items.splice(idx, 0, { ...def })
          return
        }
      }
      items.push({ ...def })
      return
    }
    for (let k = defIdx + 1; k < DEFAULT_HOME_SECTIONS.length; k++) {
      const nextId = DEFAULT_HOME_SECTIONS[k].id
      const idx = items.findIndex((x) => x.id === nextId)
      if (idx >= 0) {
        items.splice(idx, 0, { ...def })
        return
      }
    }
    items.push({ ...def })
  }

  for (let i = 0; i < DEFAULT_HOME_SECTIONS.length; i++) {
    const def = DEFAULT_HOME_SECTIONS[i]
    if (!seen.has(def.id)) {
      seen.add(def.id)
      insertMissingSection(def, i)
    }
  }
  return { ok: true, value: items }
}

function allocateDisambiguatedCustomRouteId(baseId: string, usedIds: Set<string>): string {
  const stem = `custom-${baseId}`.slice(0, 28)
  if (!usedIds.has(stem) && !BUILTIN_ROUTE_IDS.has(stem)) return stem
  for (let i = 2; i <= 99; i++) {
    const candidate = `${stem}-${i}`.slice(0, 32)
    if (!usedIds.has(candidate) && !BUILTIN_ROUTE_IDS.has(candidate)) return candidate
  }
  return `custom-route-${Date.now() % 10000}`
}

function validateRoutes(
  raw: unknown,
  { strict = false, migrateLegacy = false }: { strict?: boolean; migrateLegacy?: boolean } = {},
): ValidateFieldResult<RouteTabConfig[]> {
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'routes 必须为数组' }
  }
  const out: RouteTabConfig[] = []
  const seenIds = new Set<string>()
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') {
      if (strict) return { ok: false, error: 'routes 每一项必须为对象' }
      continue
    }
    const obj = entry as Record<string, unknown>
    let id = typeof obj.id === 'string' ? obj.id.trim().toLowerCase() : ''
    if (!ROUTE_ID_RE.test(id)) {
      if (strict) return { ok: false, error: `非法的路由 ID: ${id}` }
      continue
    }
    const pathCheck = validateRoutePath(obj.path)
    if (!pathCheck.ok) {
      if (strict) return pathCheck
      continue
    }
    const builtinDef = BUILTIN_ROUTES_BY_ID.get(id)
    const isTrueBuiltin = Boolean(builtinDef && builtinDef.path === pathCheck.value)
    if (builtinDef && !isTrueBuiltin && migrateLegacy && !strict) {
      id = allocateDisambiguatedCustomRouteId(id, seenIds)
    }
    if (seenIds.has(id)) {
      if (strict) return { ok: false, error: `重复的路由 ID: ${id}` }
      continue
    }
    const labelZh = typeof obj.labelZh === 'string' ? obj.labelZh.trim().slice(0, 40) : ''
    const labelEn = typeof obj.labelEn === 'string' ? obj.labelEn.trim().slice(0, 40) : ''
    const fallbackLabel = labelZh || labelEn
    if (!fallbackLabel) {
      if (strict) return { ok: false, error: `路由 ${id} 缺少名称` }
      continue
    }
    seenIds.add(id)
    out.push({
      id,
      path: pathCheck.value,
      labelZh: labelZh || labelEn,
      labelEn: labelEn || labelZh,
      enabled: obj.enabled !== false,
      builtin: isTrueBuiltin,
    })
    if (out.length >= 32) break
  }
  if (strict && out.length === 0) {
    return { ok: false, error: 'routes 不能为空' }
  }
  if (!strict && migrateLegacy && out.length > 0) {
    for (const def of DEFAULT_ROUTES) {
      if (!seenIds.has(def.id) && out.length < 32) {
        seenIds.add(def.id)
        out.push({ ...def })
      }
    }
  }
  return { ok: true, value: out.length > 0 ? out : DEFAULT_ROUTES.map((r) => ({ ...r })) }
}

function validateCustomEnginesList(
  raw: unknown,
  { strict = false }: { strict?: boolean } = {},
): ValidateFieldResult<EngineAdapterDef[]> {
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'customEngines 必须为数组' }
  }
  const out: EngineAdapterDef[] = []
  const seen = new Set<string>()
  for (const def of raw) {
    const check = validateCustomEngine(def)
    if (!check.ok) {
      if (strict) return check
      continue
    }
    if (seen.has(check.engine.id)) continue
    seen.add(check.engine.id)
    out.push({
      id: check.engine.id,
      label: check.engine.label,
      color: check.engine.color,
      matchPatterns: [...check.engine.matchPatterns],
    })
    if (out.length >= 32) break
  }
  return { ok: true, value: out }
}

function validateErasedEngineIds(
  raw: unknown,
  { strict = false }: { strict?: boolean } = {},
): ValidateFieldResult<string[]> {
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'erasedEngineIds 必须为字符串数组' }
  }
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    const clean = typeof item === 'string' ? item.trim().toLowerCase() : ''
    if (!ENGINE_ID_RE.test(clean)) {
      if (strict) return { ok: false, error: `非法的引擎 ID: ${String(item)}` }
      continue
    }
    if (!seen.has(clean)) {
      seen.add(clean)
      out.push(clean)
    }
  }
  return { ok: true, value: out }
}

function validateField(
  key: SettingKey,
  value: unknown,
  options: { strict?: boolean; homeDir?: string; migrateLegacyRoutes?: boolean } = {},
): ValidateFieldResult {
  const strict = options.strict === true
  const homeDir = options.homeDir || homedir()
  switch (key) {
    case 'personaUrl':
      return validatePersonaUrlValue(value)
    case 'allowRemote':
    case 'autoLanding':
    case 'autoHidePersonaSectionsWhenOffline':
    case 'hidePersonaPixel':
      return parseBoolStrict(value)
    case 'proxyPort':
      return parseIntRange(value, 1, 65535, 'proxyPort')
    case 'proxyPortMax':
      return parseIntRange(value, 1, 65535, 'proxyPortMax')
    case 'allowedRoots':
      return validateAllowedRoots(value, { strict, homeDir })
    case 'extraBlockedPatterns':
      return validateExtraBlockedPatterns(value, { strict })
    case 'maxTextBytes':
      return parseIntRange(value, MIN_TEXT_BYTES, MAX_TEXT_BYTES_LIMIT, 'maxTextBytes')
    case 'maxImageBytes':
      return parseIntRange(value, MIN_IMAGE_BYTES, MAX_IMAGE_BYTES_LIMIT, 'maxImageBytes')
    case 'iframeIdleHibernateMinutes':
      return parseIntRange(
        value,
        MIN_IFRAME_IDLE_HIBERNATE_MINUTES,
        MAX_IFRAME_IDLE_HIBERNATE_MINUTES,
        'iframeIdleHibernateMinutes',
      )
    case 'quotasRefreshIntervalMs':
      return parseIntRange(value, MIN_QUOTAS_REFRESH_MS, MAX_QUOTAS_REFRESH_MS, 'quotasRefreshIntervalMs')
    case 'staleSessionArchiveDays':
      return parseIntRange(value, MIN_STALE_SESSION_ARCHIVE_DAYS, MAX_STALE_SESSION_ARCHIVE_DAYS, 'staleSessionArchiveDays')
    case 'homeSections':
      return validateHomeSections(value, { strict })
    case 'routes':
      return validateRoutes(value, { strict, migrateLegacy: options.migrateLegacyRoutes === true })
    case 'glassPreset': {
      const cleanPreset = typeof value === 'string' ? value.trim().toLowerCase() : ''
      if ((GLASS_PRESETS as readonly string[]).includes(cleanPreset)) {
        return { ok: true, value: cleanPreset as GlassPreset }
      }
      return { ok: false, error: `glassPreset 仅支持 ${GLASS_PRESETS.join(' / ')}` }
    }
    case 'customEngines':
      return validateCustomEnginesList(value, { strict })
    case 'erasedEngineIds':
      return validateErasedEngineIds(value, { strict })
    default:
      return { ok: false, error: `未知配置项: ${String(key)}` }
  }
}

export function validateSettingsPatch(
  patch: unknown,
  options: ValidateSettingsPatchOptions = {},
): ValidateSettingsPatchResult {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return { ok: false, status: 400, error: '配置更新体必须为 JSON 对象' }
  }
  const strict = options.strict !== false
  const migrateLegacyRoutes = !strict && options.migrateLegacyRoutes === true
  const values: Record<string, unknown> = {}
  for (const [key, val] of Object.entries(patch as Record<string, unknown>)) {
    if (!(SETTING_KEYS as readonly string[]).includes(key)) {
      if (strict) {
        return { ok: false, status: 400, error: `不支持的配置项: ${key}` }
      }
      continue
    }
    const res = validateField(key as SettingKey, val, {
      strict,
      homeDir: options.homeDir,
      migrateLegacyRoutes,
    })
    if (!res.ok) {
      if (strict) return { ok: false, status: 400, error: res.error }
      continue
    }
    values[key] = res.value
  }
  const typedValues = values as Partial<PluginSettings>
  const effectivePort = typedValues.proxyPort ?? options.currentSettings?.proxyPort ?? DEFAULT_SETTINGS.proxyPort
  const effectivePortMax = typedValues.proxyPortMax ?? options.currentSettings?.proxyPortMax ?? DEFAULT_SETTINGS.proxyPortMax
  if (effectivePortMax < effectivePort) {
    if (strict) {
      return { ok: false, status: 400, error: 'proxyPortMax 不能小于 proxyPort' }
    }
    typedValues.proxyPortMax = Math.min(65535, effectivePort + 19)
  }
  return { ok: true, values: typedValues }
}

function readEnvLayer(env: NodeJS.ProcessEnv = process.env, homeDir = homedir()): Partial<PluginSettings> {
  const layer: Partial<PluginSettings> = {}
  const rawUrl = typeof env?.PERSONA_URL === 'string' && env.PERSONA_URL.trim()
    ? env.PERSONA_URL.trim()
    : (typeof env?.DSH_PERSONA_URL === 'string' ? env.DSH_PERSONA_URL.trim() : '')
  if (rawUrl) {
    const check = validatePersonaUrlValue(rawUrl)
    if (check.ok) layer.personaUrl = check.value
  }

  if (typeof env?.DSH_PERSONA_ALLOW_REMOTE === 'string' && env.DSH_PERSONA_ALLOW_REMOTE.trim() !== '') {
    const b = parseBoolEnv(env.DSH_PERSONA_ALLOW_REMOTE)
    if (b.ok) layer.allowRemote = b.value
  }

  if (typeof env?.DSH_PERSONA_PROXY_PORT === 'string' && env.DSH_PERSONA_PROXY_PORT.trim() !== '') {
    const p = parseIntRange(env.DSH_PERSONA_PROXY_PORT, 1, 65535, 'proxyPort')
    if (p.ok) layer.proxyPort = p.value
  }

  if (typeof env?.DSH_PERSONA_PROXY_PORT_MAX === 'string' && env.DSH_PERSONA_PROXY_PORT_MAX.trim() !== '') {
    const p = parseIntRange(env.DSH_PERSONA_PROXY_PORT_MAX, 1, 65535, 'proxyPortMax')
    if (p.ok) layer.proxyPortMax = p.value
  }

  if (typeof env?.DSH_PERSONA_ALLOWED_ROOTS === 'string' && env.DSH_PERSONA_ALLOWED_ROOTS.trim() !== '') {
    const parts = env.DSH_PERSONA_ALLOWED_ROOTS.split(path.delimiter).map((s) => s.trim()).filter(Boolean)
    const check = validateAllowedRoots(parts, { strict: false, homeDir })
    if (check.ok) layer.allowedRoots = check.value
  }

  if (typeof env?.DSH_PERSONA_EXTRA_BLOCKED_PATTERNS === 'string' && env.DSH_PERSONA_EXTRA_BLOCKED_PATTERNS.trim() !== '') {
    const raw = env.DSH_PERSONA_EXTRA_BLOCKED_PATTERNS.trim()
    let arr: unknown[] | null = null
    if (raw.startsWith('[')) {
      try {
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed)) arr = parsed
      } catch {}
    }
    if (!arr) arr = raw.split(',').map((s) => s.trim()).filter(Boolean)
    const check = validateExtraBlockedPatterns(arr, { strict: false })
    if (check.ok) layer.extraBlockedPatterns = check.value
  }

  if (typeof env?.DSH_PERSONA_MAX_TEXT_BYTES === 'string' && env.DSH_PERSONA_MAX_TEXT_BYTES.trim() !== '') {
    const r = parseIntRange(env.DSH_PERSONA_MAX_TEXT_BYTES, MIN_TEXT_BYTES, MAX_TEXT_BYTES_LIMIT, 'maxTextBytes')
    if (r.ok) layer.maxTextBytes = r.value
  }

  if (typeof env?.DSH_PERSONA_MAX_IMAGE_BYTES === 'string' && env.DSH_PERSONA_MAX_IMAGE_BYTES.trim() !== '') {
    const r = parseIntRange(env.DSH_PERSONA_MAX_IMAGE_BYTES, MIN_IMAGE_BYTES, MAX_IMAGE_BYTES_LIMIT, 'maxImageBytes')
    if (r.ok) layer.maxImageBytes = r.value
  }

  if (typeof env?.DSH_PERSONA_AUTO_LANDING === 'string' && env.DSH_PERSONA_AUTO_LANDING.trim() !== '') {
    const b = parseBoolEnv(env.DSH_PERSONA_AUTO_LANDING)
    if (b.ok) layer.autoLanding = b.value
  }

  if (typeof env?.DSH_PERSONA_AUTO_HIDE_PERSONA_OFFLINE === 'string' && env.DSH_PERSONA_AUTO_HIDE_PERSONA_OFFLINE.trim() !== '') {
    const b = parseBoolEnv(env.DSH_PERSONA_AUTO_HIDE_PERSONA_OFFLINE)
    if (b.ok) layer.autoHidePersonaSectionsWhenOffline = b.value
  }

  if (typeof env?.DSH_PERSONA_HIDE_PIXEL === 'string' && env.DSH_PERSONA_HIDE_PIXEL.trim() !== '') {
    const b = parseBoolEnv(env.DSH_PERSONA_HIDE_PIXEL)
    if (b.ok) layer.hidePersonaPixel = b.value
  }

  if (typeof env?.DSH_PERSONA_IFRAME_IDLE_HIBERNATE_MINUTES === 'string' && env.DSH_PERSONA_IFRAME_IDLE_HIBERNATE_MINUTES.trim() !== '') {
    const r = parseIntRange(
      env.DSH_PERSONA_IFRAME_IDLE_HIBERNATE_MINUTES,
      MIN_IFRAME_IDLE_HIBERNATE_MINUTES,
      MAX_IFRAME_IDLE_HIBERNATE_MINUTES,
      'iframeIdleHibernateMinutes',
    )
    if (r.ok) layer.iframeIdleHibernateMinutes = r.value
  }

  if (typeof env?.DSH_PERSONA_QUOTAS_REFRESH_MS === 'string' && env.DSH_PERSONA_QUOTAS_REFRESH_MS.trim() !== '') {
    const r = parseIntRange(env.DSH_PERSONA_QUOTAS_REFRESH_MS, MIN_QUOTAS_REFRESH_MS, MAX_QUOTAS_REFRESH_MS, 'quotasRefreshIntervalMs')
    if (r.ok) layer.quotasRefreshIntervalMs = r.value
  }

  if (typeof env?.DSH_PERSONA_STALE_ARCHIVE_DAYS === 'string' && env.DSH_PERSONA_STALE_ARCHIVE_DAYS.trim() !== '') {
    const r = parseIntRange(env.DSH_PERSONA_STALE_ARCHIVE_DAYS, MIN_STALE_SESSION_ARCHIVE_DAYS, MAX_STALE_SESSION_ARCHIVE_DAYS, 'staleSessionArchiveDays')
    if (r.ok) layer.staleSessionArchiveDays = r.value
  }

  if (typeof env?.DSH_PERSONA_GLASS_PRESET === 'string' && env.DSH_PERSONA_GLASS_PRESET.trim() !== '') {
    const preset = env.DSH_PERSONA_GLASS_PRESET.trim().toLowerCase()
    if ((GLASS_PRESETS as readonly string[]).includes(preset)) layer.glassPreset = preset as GlassPreset
  }

  return layer
}

function readPluginConfigLayer(pluginConfig: unknown, homeDir = homedir()): Partial<PluginSettings> {
  if (!pluginConfig || typeof pluginConfig !== 'object') return {}
  const migrateLegacyRoutes = getPersistedSchemaVersion(pluginConfig) < SETTINGS_SCHEMA_VERSION
  const check = validateSettingsPatch(pluginConfig, { strict: false, homeDir, migrateLegacyRoutes })
  return check.ok ? check.values : {}
}

export async function loadPersistedSettings(options: SettingsFileOptions = {}): Promise<Partial<PluginSettings>> {
  const filePath = resolveSettingsFilePath(options)
  const bypassCache = options.bypassCache === true
  const homeDir = options.homeDir || homedir()
  try {
    const info = await stat(filePath)
    if (
      !bypassCache &&
      settingsCache.filePath === filePath &&
      settingsCache.mtimeMs === info.mtimeMs &&
      settingsCache.size === info.size
    ) {
      return tagSchemaVersion({ ...settingsCache.persisted }, SETTINGS_SCHEMA_VERSION)
    }
    const raw = await readFile(filePath, 'utf8')
    const parsed = JSON.parse(raw)
    const migrateLegacyRoutes = getPersistedSchemaVersion(parsed) < SETTINGS_SCHEMA_VERSION
    const validated = validateSettingsPatch(parsed, { strict: false, homeDir, migrateLegacyRoutes })
    const persisted = tagSchemaVersion(validated.ok ? validated.values : {}, SETTINGS_SCHEMA_VERSION)
    if (!bypassCache) {
      settingsCache = {
        filePath,
        mtimeMs: info.mtimeMs,
        size: info.size,
        persisted,
      }
    }
    return tagSchemaVersion({ ...persisted }, SETTINGS_SCHEMA_VERSION)
  } catch (err) {
    const code = extractErrorCode(err)
    if (code !== 'ENOENT') {
      logWarn('settings.load', 'Failed to read or parse settings.json', { code }, options)
    }
    if (!bypassCache && settingsCache.filePath === filePath) {
      clearSettingsCache()
    }
    return tagSchemaVersion({}, SETTINGS_SCHEMA_VERSION)
  }
}

export function loadPersistedSettingsSync(options: SettingsFileOptions = {}): Partial<PluginSettings> {
  const filePath = resolveSettingsFilePath(options)
  const bypassCache = options.bypassCache === true
  const homeDir = options.homeDir || homedir()
  try {
    const info = statSync(filePath)
    if (
      !bypassCache &&
      settingsCache.filePath === filePath &&
      settingsCache.mtimeMs === info.mtimeMs &&
      settingsCache.size === info.size
    ) {
      return tagSchemaVersion({ ...settingsCache.persisted }, SETTINGS_SCHEMA_VERSION)
    }
    const raw = readFileSync(filePath, 'utf8')
    const parsed = JSON.parse(raw)
    const migrateLegacyRoutes = getPersistedSchemaVersion(parsed) < SETTINGS_SCHEMA_VERSION
    const validated = validateSettingsPatch(parsed, { strict: false, homeDir, migrateLegacyRoutes })
    const persisted = tagSchemaVersion(validated.ok ? validated.values : {}, SETTINGS_SCHEMA_VERSION)
    if (!bypassCache) {
      settingsCache = {
        filePath,
        mtimeMs: info.mtimeMs,
        size: info.size,
        persisted,
      }
    }
    return tagSchemaVersion({ ...persisted }, SETTINGS_SCHEMA_VERSION)
  } catch {
    return tagSchemaVersion({}, SETTINGS_SCHEMA_VERSION)
  }
}

export async function savePersistedSettings(
  nextPersisted: Partial<PluginSettings>,
  options: SettingsFileOptions = {},
): Promise<Partial<PluginSettings>> {
  const filePath = resolveSettingsFilePath(options)
  await mkdir(path.dirname(filePath), { recursive: true })
  const validated = validateSettingsPatch(nextPersisted, { homeDir: options.homeDir })
  if (!validated.ok) throw new Error(validated.error)
  const payload = JSON.stringify({ schemaVersion: SETTINGS_SCHEMA_VERSION, ...validated.values }, null, 2) + '\n'
  await writeFile(filePath, payload, 'utf8')
  clearSettingsCache()
  return nextPersisted
}

export function mergeSettingsLayers({
  persisted = {},
  pluginConfig = activePluginConfig,
  env = process.env,
  homeDir = homedir(),
}: MergeSettingsLayersInput = {}): MergedSettingsLayers {
  const defaults = cloneDefaultSettings()
  const migrateLegacyRoutes = getPersistedSchemaVersion(persisted) < SETTINGS_SCHEMA_VERSION
  const fileCheck = validateSettingsPatch(persisted, { strict: false, homeDir, migrateLegacyRoutes })
  const fileLayer: Partial<PluginSettings> = fileCheck.ok ? fileCheck.values : {}
  const pluginLayer = readPluginConfigLayer(pluginConfig, homeDir)
  const envLayer = readEnvLayer(env, homeDir)

  const effective = { ...defaults } as unknown as Record<string, unknown>
  const sources = {} as Record<SettingKey, SettingSource>
  const lockedByEnv: SettingKey[] = []

  for (const key of SETTING_KEYS) {
    if (Object.prototype.hasOwnProperty.call(envLayer, key)) {
      effective[key] = envLayer[key]
      sources[key] = 'env'
      lockedByEnv.push(key)
    } else if (Object.prototype.hasOwnProperty.call(pluginLayer, key)) {
      effective[key] = pluginLayer[key]
      sources[key] = 'pluginConfig'
    } else if (Object.prototype.hasOwnProperty.call(fileLayer, key)) {
      effective[key] = fileLayer[key]
      sources[key] = 'file'
    } else {
      sources[key] = 'default'
    }
  }

  const typedEffective = effective as unknown as PluginSettings
  if (typedEffective.proxyPortMax < typedEffective.proxyPort) {
    typedEffective.proxyPortMax = Math.min(65535, typedEffective.proxyPort + 19)
  }

  return {
    settings: typedEffective,
    persisted: fileLayer,
    sources,
    lockedByEnv,
  }
}

export async function getEffectiveSettingsState(
  options: SettingsFileOptions = {},
): Promise<EffectiveSettingsState> {
  const env = options.env || process.env
  const pluginConfig = options.pluginConfig !== undefined ? options.pluginConfig : activePluginConfig
  const persisted = await loadPersistedSettings(options)
  const merged = mergeSettingsLayers({
    persisted: persisted as Record<string, unknown>,
    pluginConfig,
    env,
    homeDir: options.homeDir,
  })
  if (options.syncEngines !== false) {
    syncEngineRegistryFromSettings(merged.settings)
  }
  return {
    ok: true,
    version: PLUGIN_VERSION,
    ...merged,
    defaults: cloneDefaultSettings(),
    engines: listEngineAdapters(),
  }
}

export async function getEffectiveSettings(options: SettingsFileOptions = {}): Promise<PluginSettings> {
  const state = await getEffectiveSettingsState(options)
  return state.settings
}

export function getEffectiveSettingsSync(options: SettingsFileOptions = {}): PluginSettings {
  const env = options.env || process.env
  const pluginConfig = options.pluginConfig !== undefined ? options.pluginConfig : activePluginConfig
  const persisted = loadPersistedSettingsSync(options)
  const merged = mergeSettingsLayers({
    persisted: persisted as Record<string, unknown>,
    pluginConfig,
    env,
    homeDir: options.homeDir,
  })
  return merged.settings
}

export async function handleSettingsMutation(
  body: unknown,
  options: HandleSettingsMutationOptions = {},
): Promise<SettingsMutationResult> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, status: 400, error: '请求体必须为 JSON 对象' }
  }
  const bodyObj = body as Record<string, unknown>
  const onChange = typeof options.onChange === 'function' ? options.onChange : null
  const currentPersisted = await loadPersistedSettings({ ...options, bypassCache: true })
  const currentEffective = mergeSettingsLayers({
    persisted: currentPersisted as Record<string, unknown>,
    pluginConfig: options.pluginConfig !== undefined ? options.pluginConfig : activePluginConfig,
    env: options.env || process.env,
    homeDir: options.homeDir,
  }).settings

  const action = typeof bodyObj.action === 'string' ? bodyObj.action.trim() : ''

  if (action === 'reset') {
    await savePersistedSettings({}, options)
    const nextState = await getEffectiveSettingsState({ ...options, bypassCache: true })
    if (onChange) onChange(nextState.settings)
    return nextState
  }

  if (action === 'addEngine') {
    const check = validateCustomEngine(bodyObj.engine || bodyObj)
    if (!check.ok) {
      return { ok: false, status: 400, error: check.error }
    }
    const existing = Array.isArray(currentPersisted.customEngines) ? [...currentPersisted.customEngines] : []
    const idx = existing.findIndex((e) => e.id === check.engine.id)
    const cleanEngine: EngineAdapterDef = {
      id: check.engine.id,
      label: check.engine.label,
      color: check.engine.color,
      matchPatterns: [...check.engine.matchPatterns],
    }
    if (idx >= 0) existing[idx] = cleanEngine
    else existing.push(cleanEngine)
    const erased = (Array.isArray(currentPersisted.erasedEngineIds) ? currentPersisted.erasedEngineIds : [])
      .filter((id) => id !== check.engine.id)
    const nextPersisted: Partial<PluginSettings> = {
      ...currentPersisted,
      customEngines: existing,
      erasedEngineIds: erased,
    }
    await savePersistedSettings(nextPersisted, options)
    const nextState = await getEffectiveSettingsState({ ...options, bypassCache: true })
    if (onChange) onChange(nextState.settings)
    return nextState
  }

  if (action === 'eraseEngine') {
    const cleanId = typeof bodyObj.id === 'string' ? bodyObj.id.trim().toLowerCase() : ''
    if (!ENGINE_ID_RE.test(cleanId)) {
      return { ok: false, status: 400, error: '无效的引擎 ID' }
    }
    const existing = (Array.isArray(currentPersisted.customEngines) ? currentPersisted.customEngines : [])
      .filter((e) => e.id !== cleanId)
    const erasedSet = new Set(Array.isArray(currentPersisted.erasedEngineIds) ? currentPersisted.erasedEngineIds : [])
    erasedSet.add(cleanId)
    const nextPersisted: Partial<PluginSettings> = {
      ...currentPersisted,
      customEngines: existing,
      erasedEngineIds: Array.from(erasedSet),
    }
    await savePersistedSettings(nextPersisted, options)
    const nextState = await getEffectiveSettingsState({ ...options, bypassCache: true })
    if (onChange) onChange(nextState.settings)
    return nextState
  }

  if (action === 'restoreEngine') {
    const cleanId = typeof bodyObj.id === 'string' ? bodyObj.id.trim().toLowerCase() : ''
    if (!ENGINE_ID_RE.test(cleanId)) {
      return { ok: false, status: 400, error: '无效的引擎 ID' }
    }
    const erased = (Array.isArray(currentPersisted.erasedEngineIds) ? currentPersisted.erasedEngineIds : [])
      .filter((id) => id !== cleanId)
    const nextPersisted: Partial<PluginSettings> = { ...currentPersisted, erasedEngineIds: erased }
    await savePersistedSettings(nextPersisted, options)
    const nextState = await getEffectiveSettingsState({ ...options, bypassCache: true })
    if (onChange) onChange(nextState.settings)
    return nextState
  }

  if (action && action !== 'update') {
    return { ok: false, status: 400, error: `不支持的操作: ${action}` }
  }

  const rawPatch = bodyObj.settings && typeof bodyObj.settings === 'object' && !Array.isArray(bodyObj.settings)
    ? bodyObj.settings
    : (() => {
        const copy = { ...bodyObj }
        delete copy.action
        return copy
      })()

  const validated = validateSettingsPatch(rawPatch, {
    strict: true,
    homeDir: options.homeDir,
    currentSettings: currentEffective,
  })
  if (!validated.ok) {
    return validated
  }

  const nextPersisted: Partial<PluginSettings> = {
    ...currentPersisted,
    ...validated.values,
  }
  await savePersistedSettings(nextPersisted, options)
  const nextState = await getEffectiveSettingsState({ ...options, bypassCache: true })
  if (onChange) onChange(nextState.settings)
  return nextState
}
