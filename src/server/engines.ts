import type { EngineAdapterDef, EngineAdaptersListing, EngineMeta } from '../shared/types'

const ENGINE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,23}$/
const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/
const IGNORED_AGENT_TOKENS = new Set(['', 'unknown', 'none', 'null', 'undefined', 'n/a'])

export const SOFT_ENGINE_PALETTE = Object.freeze([
  '#6ee7b7',
  '#93c5fd',
  '#c4b5fd',
  '#f9a8d4',
  '#fcd34d',
  '#67e8f9',
  '#fdba74',
  '#a5b4fc',
  '#86efac',
  '#fda4af',
  '#7dd3fc',
  '#d8b4fe',
] as const)

export const BUILTIN_ENGINES: readonly EngineAdapterDef[] = Object.freeze([
  Object.freeze({
    id: 'dsh',
    label: 'DSH',
    color: '#60a5fa',
    matchPatterns: ['dsh', 'dsh-*'],
    builtin: true,
  }),
  Object.freeze({
    id: 'persona',
    label: 'Persona',
    color: '#fbbf24',
    matchPatterns: ['persona', 'persona-*'],
    builtin: true,
  }),
  Object.freeze({
    id: 'agy',
    label: 'Antigravity',
    color: '#5eead4',
    matchPatterns: ['agy', 'agy-*', '*antigravity*'],
    builtin: true,
  }),
  Object.freeze({
    id: 'codex',
    label: 'Codex',
    color: '#a78bfa',
    matchPatterns: ['codex*'],
    builtin: true,
  }),
  Object.freeze({
    id: 'claude',
    label: 'Claude',
    color: '#f97316',
    matchPatterns: ['claude*'],
    builtin: true,
  }),
  Object.freeze({
    id: 'pi',
    label: 'Pi',
    color: '#34d399',
    matchPatterns: ['pi', 'pi-*'],
    builtin: true,
  }),
  Object.freeze({
    id: 'omp',
    label: 'OMP',
    color: '#38bdf8',
    matchPatterns: ['omp', 'omp-*'],
    builtin: true,
  }),
  Object.freeze({
    id: 'cursor',
    label: 'Cursor',
    color: '#818cf8',
    matchPatterns: ['cursor*'],
    builtin: true,
  }),
  Object.freeze({
    id: 'kiro',
    label: 'Kiro CLI',
    color: '#c084fc',
    matchPatterns: ['kiro', 'kiro-*'],
    builtin: true,
  }),
  Object.freeze({
    id: 'opencode',
    label: 'OpenCode',
    color: '#94a3b8',
    matchPatterns: ['opencode*', 'open-code*'],
    builtin: true,
  }),
  Object.freeze({
    id: 'gemini',
    label: 'Gemini',
    color: '#60a5fa',
    matchPatterns: ['gemini', 'gemini-*'],
    builtin: true,
  }),
  Object.freeze({
    id: 'trae',
    label: 'TRAE',
    color: '#f472b6',
    matchPatterns: ['trae*'],
    builtin: true,
  }),
])

export const LEGACY_SOURCE_IDS = Object.freeze(['dsh', 'agy', 'codex', 'claude', 'persona'] as const)

export interface EngineRegistryOptions {
  onChange?: () => void
}

export interface ClassifySourceOptions {
  includePersona?: boolean
  autoDiscover?: boolean
  registry?: EngineRegistry
}

export interface SessionLikeForClassify {
  agent?: unknown
  agent_type?: unknown
  launcher?: unknown
  source_instance_id?: unknown
  assistant?: unknown
}

export type ValidateCustomEngineResult =
  | { ok: true; engine: EngineAdapterDef }
  | { ok: false; error: string }

export interface EngineRegistry {
  addEngineAdapter(def: unknown): EngineAdapterDef
  eraseEngineAdapter(id: unknown): boolean
  restoreEngineAdapter(id: unknown): boolean
  syncFromConfig(cfg?: { customEngines?: unknown[]; erasedEngineIds?: unknown[] }): void
  listEngineAdapters(): EngineAdaptersListing
  getEngineMeta(id: unknown): EngineMeta
  classifySource(item: SessionLikeForClassify | null | undefined, opts?: ClassifySourceOptions): string | null
}

export function pickDeterministicColor(id: unknown): string {
  const s = String(id || 'engine').toLowerCase()
  let hash = 2166136261
  for (let i = 0; i < s.length; i++) {
    hash ^= s.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  const idx = (hash >>> 0) % SOFT_ENGINE_PALETTE.length
  return SOFT_ENGINE_PALETTE[idx]
}

export function formatDynamicEngineLabel(id: unknown): string {
  const clean = String(id || '').trim()
  if (!clean) return 'Unknown'
  return clean
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

export function normalizeDynamicEngineId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim().toLowerCase()
  if (!trimmed || IGNORED_AGENT_TOKENS.has(trimmed)) return null
  const normalized = trimmed
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 24)
  if (!normalized || IGNORED_AGENT_TOKENS.has(normalized)) return null
  return ENGINE_ID_RE.test(normalized) ? normalized : null
}

function compilePattern(pattern: unknown): RegExp | null {
  const clean = String(pattern || '').trim().toLowerCase()
  if (!clean) return null
  const escaped = clean.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
  return new RegExp(`^${escaped}$`, 'i')
}

function matchesAnyPattern(value: string, patterns: readonly string[]): boolean {
  if (!value || !Array.isArray(patterns) || patterns.length === 0) return false
  for (const p of patterns) {
    const re = compilePattern(p)
    if (re && re.test(value)) return true
  }
  return false
}

export function validateCustomEngine(def: unknown): ValidateCustomEngineResult {
  if (!def || typeof def !== 'object') {
    return { ok: false, error: '引擎定义必须为对象' }
  }
  const obj = def as Record<string, unknown>
  const id = typeof obj.id === 'string' ? obj.id.trim().toLowerCase() : ''
  if (!ENGINE_ID_RE.test(id)) {
    return { ok: false, error: '引擎 ID 仅允许小写字母、数字、- 和 _，且长度 1–24' }
  }
  const rawLabel = typeof obj.label === 'string' ? obj.label.trim() : ''
  const label = rawLabel ? rawLabel.slice(0, 32) : formatDynamicEngineLabel(id)
  const rawColor = typeof obj.color === 'string' ? obj.color.trim() : ''
  if (rawColor && !HEX_COLOR_RE.test(rawColor)) {
    return { ok: false, error: '引擎颜色必须为 #RGB 或 #RRGGBB 十六进制格式' }
  }
  const color = rawColor || pickDeterministicColor(id)

  let matchPatterns: string[] = []
  if (Array.isArray(obj.matchPatterns)) {
    for (const p of obj.matchPatterns) {
      if (typeof p !== 'string') continue
      const trimmed = p.trim().toLowerCase()
      if (!trimmed || trimmed.length > 64) continue
      if (!matchPatterns.includes(trimmed)) matchPatterns.push(trimmed)
      if (matchPatterns.length >= 16) break
    }
  } else if (typeof obj.matchPatterns === 'string' && obj.matchPatterns.trim()) {
    for (const part of obj.matchPatterns.split(/[\s,]+/)) {
      const trimmed = part.trim().toLowerCase()
      if (trimmed && trimmed.length <= 64 && !matchPatterns.includes(trimmed)) {
        matchPatterns.push(trimmed)
      }
      if (matchPatterns.length >= 16) break
    }
  }
  if (matchPatterns.length === 0) {
    matchPatterns = [id, `${id}-*`]
  }

  return {
    ok: true,
    engine: {
      id,
      label,
      color,
      matchPatterns,
      builtin: false,
    },
  }
}

export function createEngineRegistry(options: EngineRegistryOptions = {}): EngineRegistry {
  const onChange = typeof options.onChange === 'function' ? options.onChange : null
  const builtinMap = new Map<string, EngineAdapterDef>(
    BUILTIN_ENGINES.map((e) => [e.id, { ...e, matchPatterns: [...e.matchPatterns] }]),
  )
  const customMap = new Map<string, EngineAdapterDef>()
  const erasedIds = new Set<string>()

  function notifyChange(): void {
    if (onChange) {
      try {
        onChange()
      } catch {}
    }
  }

  function addEngineAdapter(def: unknown): EngineAdapterDef {
    const check = validateCustomEngine(def)
    if (!check.ok) {
      throw new Error(check.error)
    }
    const engine: EngineAdapterDef = {
      ...check.engine,
      builtin: builtinMap.has(check.engine.id),
      custom: true,
    }
    customMap.set(engine.id, engine)
    erasedIds.delete(engine.id)
    notifyChange()
    return { ...engine, matchPatterns: [...engine.matchPatterns] }
  }

  function eraseEngineAdapter(id: unknown): boolean {
    const cleanId = typeof id === 'string' ? id.trim().toLowerCase() : ''
    if (!ENGINE_ID_RE.test(cleanId)) return false
    let changed = false
    if (customMap.has(cleanId)) {
      customMap.delete(cleanId)
      changed = true
    }
    if (!erasedIds.has(cleanId)) {
      erasedIds.add(cleanId)
      changed = true
    }
    if (changed) notifyChange()
    return changed
  }

  function restoreEngineAdapter(id: unknown): boolean {
    const cleanId = typeof id === 'string' ? id.trim().toLowerCase() : ''
    if (!cleanId) return false
    const existed = erasedIds.delete(cleanId)
    if (existed) notifyChange()
    return existed
  }

  function syncFromConfig(
    { customEngines = [], erasedEngineIds = [] }: { customEngines?: unknown[]; erasedEngineIds?: unknown[] } = {},
  ): void {
    customMap.clear()
    erasedIds.clear()
    if (Array.isArray(customEngines)) {
      for (const def of customEngines) {
        const check = validateCustomEngine(def)
        if (check.ok) {
          customMap.set(check.engine.id, {
            ...check.engine,
            builtin: builtinMap.has(check.engine.id),
            custom: true,
          })
        }
      }
    }
    if (Array.isArray(erasedEngineIds)) {
      for (const rawId of erasedEngineIds) {
        const cleanId = typeof rawId === 'string' ? rawId.trim().toLowerCase() : ''
        if (ENGINE_ID_RE.test(cleanId)) {
          erasedIds.add(cleanId)
          customMap.delete(cleanId)
        }
      }
    }
    notifyChange()
  }

  function listEngineAdapters(): EngineAdaptersListing {
    const activeEngines: EngineAdapterDef[] = []
    const seen = new Set<string>()
    for (const b of BUILTIN_ENGINES) {
      if (erasedIds.has(b.id)) continue
      const override = customMap.get(b.id)
      const entry: EngineAdapterDef = override
        ? { ...override, matchPatterns: [...override.matchPatterns] }
        : { ...b, matchPatterns: [...b.matchPatterns], custom: false }
      activeEngines.push(entry)
      seen.add(b.id)
    }
    for (const c of customMap.values()) {
      if (seen.has(c.id) || erasedIds.has(c.id)) continue
      activeEngines.push({ ...c, matchPatterns: [...c.matchPatterns] })
      seen.add(c.id)
    }
    const erasedBuiltins = BUILTIN_ENGINES
      .filter((b) => erasedIds.has(b.id))
      .map((b) => ({ ...b, matchPatterns: [...b.matchPatterns] }))
    const customEngines = Array.from(customMap.values())
      .map((c) => ({ ...c, matchPatterns: [...c.matchPatterns] }))
    return {
      activeEngines,
      customEngines,
      erasedBuiltins,
      erasedIds: Array.from(erasedIds),
    }
  }

  function getEngineMeta(id: unknown): EngineMeta {
    const cleanId = typeof id === 'string' ? id.trim().toLowerCase() : ''
    if (!cleanId) {
      return { id: 'other', label: 'Other', color: '#94a3b8', builtin: false, custom: false, discovered: true }
    }
    const custom = customMap.get(cleanId)
    if (custom) {
      return {
        id: custom.id,
        label: custom.label,
        color: custom.color,
        builtin: builtinMap.has(cleanId),
        custom: true,
        discovered: false,
      }
    }
    const builtin = builtinMap.get(cleanId)
    if (builtin) {
      return {
        id: builtin.id,
        label: builtin.label,
        color: builtin.color,
        builtin: true,
        custom: false,
        discovered: false,
      }
    }
    return {
      id: cleanId,
      label: formatDynamicEngineLabel(cleanId),
      color: pickDeterministicColor(cleanId),
      builtin: false,
      custom: false,
      discovered: true,
    }
  }

  function classifySource(
    item: SessionLikeForClassify | null | undefined,
    opts: ClassifySourceOptions = {},
  ): string | null {
    const includePersona = opts.includePersona !== false
    const autoDiscover = opts.autoDiscover !== false
    const rawAgent = [item?.agent, item?.agent_type, item?.launcher, item?.source_instance_id]
      .find((value): value is string => typeof value === 'string' && !IGNORED_AGENT_TOKENS.has(value.trim().toLowerCase()))
      ?.trim().toLowerCase()

    if (rawAgent) {
      // 1. Custom engines first (higher priority than built-ins)
      for (const engine of customMap.values()) {
        if (erasedIds.has(engine.id)) continue
        if (rawAgent === engine.id || matchesAnyPattern(rawAgent, engine.matchPatterns)) {
          return engine.id
        }
      }
      // 2. Built-in engines (if not erased)
      for (const engine of BUILTIN_ENGINES) {
        const matched = rawAgent === engine.id || matchesAnyPattern(rawAgent, engine.matchPatterns)
        if (matched) {
          if (erasedIds.has(engine.id)) return null
          return engine.id
        }
      }
      // 3. Auto-discover unknown non-empty agent unless explicitly erased
      if (autoDiscover) {
        const dynamicId = normalizeDynamicEngineId(rawAgent)
        if (dynamicId) {
          if (erasedIds.has(dynamicId)) return null
          return dynamicId
        }
      }
    }

    if (includePersona && item?.assistant === true) {
      if (erasedIds.has('persona')) return null
      return 'persona'
    }
    return null
  }

  return {
    addEngineAdapter,
    eraseEngineAdapter,
    restoreEngineAdapter,
    syncFromConfig,
    listEngineAdapters,
    getEngineMeta,
    classifySource,
  }
}

const defaultEngineRegistry = createEngineRegistry()

export function addEngineAdapter(def: unknown): EngineAdapterDef {
  return defaultEngineRegistry.addEngineAdapter(def)
}

export function eraseEngineAdapter(id: unknown): boolean {
  return defaultEngineRegistry.eraseEngineAdapter(id)
}

export function restoreEngineAdapter(id: unknown): boolean {
  return defaultEngineRegistry.restoreEngineAdapter(id)
}

export function listEngineAdapters(): EngineAdaptersListing {
  return defaultEngineRegistry.listEngineAdapters()
}

export function getEngineMeta(id: unknown): EngineMeta {
  return defaultEngineRegistry.getEngineMeta(id)
}

export function classifySource(
  item: SessionLikeForClassify | null | undefined,
  options: ClassifySourceOptions = {},
): string | null {
  const registry = options.registry || defaultEngineRegistry
  return registry.classifySource(item, options)
}

export function syncEngineRegistryFromSettings(
  settings: { customEngines?: unknown[]; erasedEngineIds?: unknown[] } = {},
): void {
  defaultEngineRegistry.syncFromConfig({
    customEngines: settings?.customEngines,
    erasedEngineIds: settings?.erasedEngineIds,
  })
}

export function resetDefaultEngineRegistry(): void {
  defaultEngineRegistry.syncFromConfig({ customEngines: [], erasedEngineIds: [] })
}
