import path from 'node:path'
import { homedir } from 'node:os'
import { readFileSync, statSync } from 'node:fs'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import {
  DEFAULT_PROXY_PORT,
  DEFAULT_PROXY_PORT_MAX,
  MAX_IMAGE_BYTES,
  MAX_TEXT_BYTES,
  PLUGIN_VERSION,
  SETTINGS_FILE,
} from './constants.mjs'
import { parsePersonaUrl } from './security.mjs'
import {
  listEngineAdapters,
  syncEngineRegistryFromSettings,
  validateCustomEngine,
} from './engines.mjs'
import { extractErrorCode, logWarn } from './logger.mjs'

export const MIN_TEXT_BYTES = 16 * 1024
export const MAX_TEXT_BYTES_LIMIT = 10 * 1024 * 1024
export const MIN_IMAGE_BYTES = 64 * 1024
export const MAX_IMAGE_BYTES_LIMIT = 50 * 1024 * 1024
export const MIN_QUOTAS_REFRESH_MS = 15_000
export const MAX_QUOTAS_REFRESH_MS = 3_600_000
export const DEFAULT_QUOTAS_REFRESH_MS = 120_000

export const GLASS_PRESETS = Object.freeze(['smoky', 'clear', 'solid'])
export const HOME_SECTION_IDS = Object.freeze(['quotas', 'needsYou', 'tasks', 'deliveries', 'analytics'])

export const DEFAULT_HOME_SECTIONS = Object.freeze([
  Object.freeze({ id: 'quotas', enabled: true }),
  Object.freeze({ id: 'needsYou', enabled: true }),
  Object.freeze({ id: 'tasks', enabled: true }),
  Object.freeze({ id: 'deliveries', enabled: true }),
  Object.freeze({ id: 'analytics', enabled: true }),
])

export const DEFAULT_ROUTES = Object.freeze([
  Object.freeze({ id: 'home', path: '/', labelZh: '主会话', labelEn: 'Main', enabled: true, builtin: true }),
  Object.freeze({ id: 'terminals', path: '/terminal?view=terminals', labelZh: '终端', labelEn: 'Terminals', enabled: true, builtin: true }),
  Object.freeze({ id: 'main', path: '/a', labelZh: '助手', labelEn: 'Assistant', enabled: true, builtin: true }),
  Object.freeze({ id: 'inbox', path: '/inbox', labelZh: '收件箱', labelEn: 'Inbox', enabled: true, builtin: true }),
  Object.freeze({ id: 'new', path: '/j/new', labelZh: '新对话', labelEn: 'New chat', enabled: true, builtin: true }),
  Object.freeze({ id: 'analytics', path: '/__analytics__', labelZh: '统计', labelEn: 'Stats', enabled: true, builtin: true }),
])

const ROUTE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/
const ENGINE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,23}$/

export const DEFAULT_SETTINGS = Object.freeze({
  personaUrl: '',
  allowRemote: false,
  proxyPort: DEFAULT_PROXY_PORT,
  proxyPortMax: DEFAULT_PROXY_PORT_MAX,
  allowedRoots: Object.freeze([]),
  extraBlockedPatterns: Object.freeze([]),
  maxTextBytes: MAX_TEXT_BYTES,
  maxImageBytes: MAX_IMAGE_BYTES,
  autoLanding: true,
  autoHidePersonaSectionsWhenOffline: true,
  quotasRefreshIntervalMs: DEFAULT_QUOTAS_REFRESH_MS,
  homeSections: DEFAULT_HOME_SECTIONS,
  routes: DEFAULT_ROUTES,
  glassPreset: 'smoky',
  customEngines: Object.freeze([]),
  erasedEngineIds: Object.freeze([]),
})

const SETTING_KEYS = Object.freeze(Object.keys(DEFAULT_SETTINGS))
const BUILTIN_ROUTE_IDS = new Set(DEFAULT_ROUTES.map((r) => r.id))

let activePluginConfig = {}
let settingsCache = {
  filePath: null,
  mtimeMs: -1,
  size: -1,
  persisted: {},
}

export function clearSettingsCache() {
  settingsCache = {
    filePath: null,
    mtimeMs: -1,
    size: -1,
    persisted: {},
  }
}

export function setPluginConfig(pluginConfig) {
  activePluginConfig = pluginConfig && typeof pluginConfig === 'object' ? { ...pluginConfig } : {}
}

export function getPluginConfig() {
  return { ...activePluginConfig }
}

export function resolveSettingsFilePath(options = {}) {
  const env = options.env || process.env
  if (typeof options.settingsFile === 'string' && options.settingsFile.trim()) {
    return options.settingsFile.trim()
  }
  if (typeof env?.DSH_PERSONA_SETTINGS_FILE === 'string' && env.DSH_PERSONA_SETTINGS_FILE.trim()) {
    return env.DSH_PERSONA_SETTINGS_FILE.trim()
  }
  return SETTINGS_FILE
}

function cloneDefaultSettings() {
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
    quotasRefreshIntervalMs: DEFAULT_SETTINGS.quotasRefreshIntervalMs,
    homeSections: DEFAULT_HOME_SECTIONS.map((s) => ({ ...s })),
    routes: DEFAULT_ROUTES.map((r) => ({ ...r })),
    glassPreset: DEFAULT_SETTINGS.glassPreset,
    customEngines: [],
    erasedEngineIds: [],
  }
}

function parseBoolStrict(value) {
  if (typeof value === 'boolean') return { ok: true, value }
  return { ok: false, error: '必须为布尔值' }
}

function parseBoolEnv(raw) {
  if (typeof raw !== 'string') return { ok: false }
  const v = raw.trim().toLowerCase()
  if (v === '1' || v === 'true' || v === 'yes' || v === 'on') return { ok: true, value: true }
  if (v === '0' || v === 'false' || v === 'no' || v === 'off') return { ok: true, value: false }
  return { ok: false }
}

function parseIntRange(value, min, max, label) {
  const n = typeof value === 'number' ? value : (typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN)
  if (!Number.isInteger(n) || n < min || n > max) {
    return { ok: false, error: `${label} 必须为 ${min}–${max} 范围内的整数` }
  }
  return { ok: true, value: n }
}

function isRootOrHomeCandidate(rawPath, homeDir = homedir()) {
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

export function validateRoutePath(rawPath) {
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

function validatePersonaUrlValue(raw) {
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

function validateAllowedRoots(raw, { strict = false, homeDir = homedir() } = {}) {
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'allowedRoots 必须为字符串数组' }
  }
  const out = []
  const seen = new Set()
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

function validateExtraBlockedPatterns(raw, { strict = false } = {}) {
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'extraBlockedPatterns 必须为字符串数组' }
  }
  const out = []
  const seen = new Set()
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

function validateHomeSections(raw, { strict = false } = {}) {
  const validSet = new Set(HOME_SECTION_IDS)
  const items = []
  const seen = new Set()

  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object') {
        if (strict) return { ok: false, error: 'homeSections 每一项必须为 { id, enabled } 对象' }
        continue
      }
      const id = typeof entry.id === 'string' ? entry.id.trim() : ''
      if (!validSet.has(id)) {
        if (strict) return { ok: false, error: `未知的首页区块 ID: ${id}` }
        continue
      }
      if (seen.has(id)) continue
      seen.add(id)
      items.push({ id, enabled: entry.enabled !== false })
    }
  } else if (raw && typeof raw === 'object') {
    for (const [id, enabled] of Object.entries(raw)) {
      if (!validSet.has(id)) {
        if (strict) return { ok: false, error: `未知的首页区块 ID: ${id}` }
        continue
      }
      if (seen.has(id)) continue
      seen.add(id)
      items.push({ id, enabled: Boolean(enabled) })
    }
  } else {
    return { ok: false, error: 'homeSections 必须为数组或有序对象' }
  }

  for (const def of DEFAULT_HOME_SECTIONS) {
    if (!seen.has(def.id)) {
      items.push({ ...def })
    }
  }
  return { ok: true, value: items }
}

function validateRoutes(raw, { strict = false } = {}) {
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'routes 必须为数组' }
  }
  const out = []
  const seenIds = new Set()
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') {
      if (strict) return { ok: false, error: 'routes 每一项必须为对象' }
      continue
    }
    const id = typeof entry.id === 'string' ? entry.id.trim().toLowerCase() : ''
    if (!ROUTE_ID_RE.test(id)) {
      if (strict) return { ok: false, error: `非法的路由 ID: ${id}` }
      continue
    }
    if (seenIds.has(id)) {
      if (strict) return { ok: false, error: `重复的路由 ID: ${id}` }
      continue
    }
    const pathCheck = validateRoutePath(entry.path)
    if (!pathCheck.ok) {
      if (strict) return pathCheck
      continue
    }
    const labelZh = typeof entry.labelZh === 'string' ? entry.labelZh.trim().slice(0, 40) : ''
    const labelEn = typeof entry.labelEn === 'string' ? entry.labelEn.trim().slice(0, 40) : ''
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
      enabled: entry.enabled !== false,
      builtin: BUILTIN_ROUTE_IDS.has(id),
    })
    if (out.length >= 24) break
  }
  if (strict && out.length === 0) {
    return { ok: false, error: 'routes 不能为空' }
  }
  return { ok: true, value: out.length > 0 ? out : DEFAULT_ROUTES.map((r) => ({ ...r })) }
}

function validateCustomEnginesList(raw, { strict = false } = {}) {
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'customEngines 必须为数组' }
  }
  const out = []
  const seen = new Set()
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

function validateErasedEngineIds(raw, { strict = false } = {}) {
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'erasedEngineIds 必须为字符串数组' }
  }
  const out = []
  const seen = new Set()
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

function validateField(key, value, options = {}) {
  const strict = options.strict === true
  const homeDir = options.homeDir || homedir()
  switch (key) {
    case 'personaUrl':
      return validatePersonaUrlValue(value)
    case 'allowRemote':
    case 'autoLanding':
    case 'autoHidePersonaSectionsWhenOffline':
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
    case 'quotasRefreshIntervalMs':
      return parseIntRange(value, MIN_QUOTAS_REFRESH_MS, MAX_QUOTAS_REFRESH_MS, 'quotasRefreshIntervalMs')
    case 'homeSections':
      return validateHomeSections(value, { strict })
    case 'routes':
      return validateRoutes(value, { strict })
    case 'glassPreset':
      if (typeof value === 'string' && GLASS_PRESETS.includes(value.trim())) {
        return { ok: true, value: value.trim() }
      }
      return { ok: false, error: `glassPreset 仅支持 ${GLASS_PRESETS.join(' / ')}` }
    case 'customEngines':
      return validateCustomEnginesList(value, { strict })
    case 'erasedEngineIds':
      return validateErasedEngineIds(value, { strict })
    default:
      return { ok: false, error: `未知配置项: ${key}` }
  }
}

export function validateSettingsPatch(patch, options = {}) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return { ok: false, status: 400, error: '配置更新体必须为 JSON 对象' }
  }
  const strict = options.strict !== false
  const values = {}
  for (const [key, val] of Object.entries(patch)) {
    if (!SETTING_KEYS.includes(key)) {
      if (strict) {
        return { ok: false, status: 400, error: `不支持的配置项: ${key}` }
      }
      continue
    }
    const res = validateField(key, val, { strict, homeDir: options.homeDir })
    if (!res.ok) {
      if (strict) return { ok: false, status: 400, error: res.error }
      continue
    }
    values[key] = res.value
  }
  const effectivePort = values.proxyPort ?? options.currentSettings?.proxyPort ?? DEFAULT_SETTINGS.proxyPort
  const effectivePortMax = values.proxyPortMax ?? options.currentSettings?.proxyPortMax ?? DEFAULT_SETTINGS.proxyPortMax
  if (effectivePortMax < effectivePort) {
    if (strict) {
      return { ok: false, status: 400, error: 'proxyPortMax 不能小于 proxyPort' }
    }
    values.proxyPortMax = Math.min(65535, effectivePort + 19)
  }
  return { ok: true, values }
}

function readEnvLayer(env = process.env, homeDir = homedir()) {
  const layer = {}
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
    let arr = null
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

  if (typeof env?.DSH_PERSONA_QUOTAS_REFRESH_MS === 'string' && env.DSH_PERSONA_QUOTAS_REFRESH_MS.trim() !== '') {
    const r = parseIntRange(env.DSH_PERSONA_QUOTAS_REFRESH_MS, MIN_QUOTAS_REFRESH_MS, MAX_QUOTAS_REFRESH_MS, 'quotasRefreshIntervalMs')
    if (r.ok) layer.quotasRefreshIntervalMs = r.value
  }

  if (typeof env?.DSH_PERSONA_GLASS_PRESET === 'string' && env.DSH_PERSONA_GLASS_PRESET.trim() !== '') {
    const preset = env.DSH_PERSONA_GLASS_PRESET.trim().toLowerCase()
    if (GLASS_PRESETS.includes(preset)) layer.glassPreset = preset
  }

  return layer
}

function readPluginConfigLayer(pluginConfig, homeDir = homedir()) {
  if (!pluginConfig || typeof pluginConfig !== 'object') return {}
  const check = validateSettingsPatch(pluginConfig, { strict: false, homeDir })
  return check.ok ? check.values : {}
}

export async function loadPersistedSettings(options = {}) {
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
      return { ...settingsCache.persisted }
    }
    const raw = await readFile(filePath, 'utf8')
    const parsed = JSON.parse(raw)
    const validated = validateSettingsPatch(parsed, { strict: false, homeDir })
    const persisted = validated.ok ? validated.values : {}
    if (!bypassCache) {
      settingsCache = {
        filePath,
        mtimeMs: info.mtimeMs,
        size: info.size,
        persisted,
      }
    }
    return { ...persisted }
  } catch (err) {
    const code = extractErrorCode(err)
    if (code !== 'ENOENT') {
      logWarn('settings.load', 'Failed to read or parse settings.json', { code }, options)
    }
    if (!bypassCache && settingsCache.filePath === filePath) {
      clearSettingsCache()
    }
    return {}
  }
}

export function loadPersistedSettingsSync(options = {}) {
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
      return { ...settingsCache.persisted }
    }
    const raw = readFileSync(filePath, 'utf8')
    const parsed = JSON.parse(raw)
    const validated = validateSettingsPatch(parsed, { strict: false, homeDir })
    const persisted = validated.ok ? validated.values : {}
    if (!bypassCache) {
      settingsCache = {
        filePath,
        mtimeMs: info.mtimeMs,
        size: info.size,
        persisted,
      }
    }
    return { ...persisted }
  } catch {
    return {}
  }
}

export async function savePersistedSettings(nextPersisted, options = {}) {
  const filePath = resolveSettingsFilePath(options)
  await mkdir(path.dirname(filePath), { recursive: true })
  const payload = JSON.stringify(nextPersisted, null, 2) + '\n'
  await writeFile(filePath, payload, 'utf8')
  clearSettingsCache()
  return nextPersisted
}

export function mergeSettingsLayers({ persisted = {}, pluginConfig = activePluginConfig, env = process.env, homeDir = homedir() } = {}) {
  const defaults = cloneDefaultSettings()
  const fileLayer = validateSettingsPatch(persisted, { strict: false, homeDir }).values || {}
  const pluginLayer = readPluginConfigLayer(pluginConfig, homeDir)
  const envLayer = readEnvLayer(env, homeDir)

  const effective = { ...defaults }
  const sources = {}
  const lockedByEnv = []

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

  if (effective.proxyPortMax < effective.proxyPort) {
    effective.proxyPortMax = Math.min(65535, effective.proxyPort + 19)
  }

  return {
    settings: effective,
    persisted: fileLayer,
    sources,
    lockedByEnv,
  }
}

export async function getEffectiveSettingsState(options = {}) {
  const env = options.env || process.env
  const pluginConfig = options.pluginConfig !== undefined ? options.pluginConfig : activePluginConfig
  const persisted = await loadPersistedSettings(options)
  const merged = mergeSettingsLayers({
    persisted,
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

export async function getEffectiveSettings(options = {}) {
  const state = await getEffectiveSettingsState(options)
  return state.settings
}

export function getEffectiveSettingsSync(options = {}) {
  const env = options.env || process.env
  const pluginConfig = options.pluginConfig !== undefined ? options.pluginConfig : activePluginConfig
  const persisted = loadPersistedSettingsSync(options)
  const merged = mergeSettingsLayers({
    persisted,
    pluginConfig,
    env,
    homeDir: options.homeDir,
  })
  return merged.settings
}

export async function handleSettingsMutation(body, options = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, status: 400, error: '请求体必须为 JSON 对象' }
  }
  const onChange = typeof options.onChange === 'function' ? options.onChange : null
  const currentPersisted = await loadPersistedSettings({ ...options, bypassCache: true })
  const currentEffective = mergeSettingsLayers({
    persisted: currentPersisted,
    pluginConfig: options.pluginConfig !== undefined ? options.pluginConfig : activePluginConfig,
    env: options.env || process.env,
    homeDir: options.homeDir,
  }).settings

  const action = typeof body.action === 'string' ? body.action.trim() : ''

  if (action === 'reset') {
    await savePersistedSettings({}, options)
    const nextState = await getEffectiveSettingsState({ ...options, bypassCache: true })
    if (onChange) onChange(nextState.settings)
    return nextState
  }

  if (action === 'addEngine') {
    const check = validateCustomEngine(body.engine || body)
    if (!check.ok) {
      return { ok: false, status: 400, error: check.error }
    }
    const existing = Array.isArray(currentPersisted.customEngines) ? [...currentPersisted.customEngines] : []
    const idx = existing.findIndex((e) => e.id === check.engine.id)
    const cleanEngine = {
      id: check.engine.id,
      label: check.engine.label,
      color: check.engine.color,
      matchPatterns: [...check.engine.matchPatterns],
    }
    if (idx >= 0) existing[idx] = cleanEngine
    else existing.push(cleanEngine)
    const erased = (Array.isArray(currentPersisted.erasedEngineIds) ? currentPersisted.erasedEngineIds : [])
      .filter((id) => id !== check.engine.id)
    const nextPersisted = { ...currentPersisted, customEngines: existing, erasedEngineIds: erased }
    await savePersistedSettings(nextPersisted, options)
    const nextState = await getEffectiveSettingsState({ ...options, bypassCache: true })
    if (onChange) onChange(nextState.settings)
    return nextState
  }

  if (action === 'eraseEngine') {
    const cleanId = typeof body.id === 'string' ? body.id.trim().toLowerCase() : ''
    if (!ENGINE_ID_RE.test(cleanId)) {
      return { ok: false, status: 400, error: '无效的引擎 ID' }
    }
    const existing = (Array.isArray(currentPersisted.customEngines) ? currentPersisted.customEngines : [])
      .filter((e) => e.id !== cleanId)
    const erasedSet = new Set(Array.isArray(currentPersisted.erasedEngineIds) ? currentPersisted.erasedEngineIds : [])
    erasedSet.add(cleanId)
    const nextPersisted = {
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
    const cleanId = typeof body.id === 'string' ? body.id.trim().toLowerCase() : ''
    if (!ENGINE_ID_RE.test(cleanId)) {
      return { ok: false, status: 400, error: '无效的引擎 ID' }
    }
    const erased = (Array.isArray(currentPersisted.erasedEngineIds) ? currentPersisted.erasedEngineIds : [])
      .filter((id) => id !== cleanId)
    const nextPersisted = { ...currentPersisted, erasedEngineIds: erased }
    await savePersistedSettings(nextPersisted, options)
    const nextState = await getEffectiveSettingsState({ ...options, bypassCache: true })
    if (onChange) onChange(nextState.settings)
    return nextState
  }

  if (action && action !== 'update') {
    return { ok: false, status: 400, error: `不支持的操作: ${action}` }
  }

  const rawPatch = body.settings && typeof body.settings === 'object' && !Array.isArray(body.settings)
    ? body.settings
    : (() => {
        const copy = { ...body }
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

  const nextPersisted = {
    ...currentPersisted,
    ...validated.values,
  }
  await savePersistedSettings(nextPersisted, options)
  const nextState = await getEffectiveSettingsState({ ...options, bypassCache: true })
  if (onChange) onChange(nextState.settings)
  return nextState
}
