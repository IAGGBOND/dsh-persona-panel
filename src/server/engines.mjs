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
])

export const BUILTIN_ENGINES = Object.freeze([
  Object.freeze({
    id: 'dsh',
    label: 'DSH',
    color: '#60a5fa',
    matchPatterns: Object.freeze(['dsh', 'dsh-*']),
    builtin: true,
  }),
  Object.freeze({
    id: 'persona',
    label: 'Persona',
    color: '#fbbf24',
    matchPatterns: Object.freeze(['persona', 'persona-*']),
    builtin: true,
  }),
  Object.freeze({
    id: 'agy',
    label: 'Antigravity',
    color: '#5eead4',
    matchPatterns: Object.freeze(['agy', 'agy-*', '*antigravity*']),
    builtin: true,
  }),
  Object.freeze({
    id: 'codex',
    label: 'Codex',
    color: '#a78bfa',
    matchPatterns: Object.freeze(['codex*']),
    builtin: true,
  }),
  Object.freeze({
    id: 'claude',
    label: 'Claude',
    color: '#f97316',
    matchPatterns: Object.freeze(['claude*']),
    builtin: true,
  }),
  Object.freeze({
    id: 'pi',
    label: 'Pi',
    color: '#34d399',
    matchPatterns: Object.freeze(['pi', 'pi-*']),
    builtin: true,
  }),
  Object.freeze({
    id: 'omp',
    label: 'OMP',
    color: '#38bdf8',
    matchPatterns: Object.freeze(['omp', 'omp-*']),
    builtin: true,
  }),
  Object.freeze({
    id: 'cursor',
    label: 'Cursor',
    color: '#818cf8',
    matchPatterns: Object.freeze(['cursor*']),
    builtin: true,
  }),
  Object.freeze({
    id: 'trae',
    label: 'TRAE',
    color: '#f472b6',
    matchPatterns: Object.freeze(['trae*']),
    builtin: true,
  }),
])

export const LEGACY_SOURCE_IDS = Object.freeze(['dsh', 'agy', 'codex', 'claude', 'persona'])

export function pickDeterministicColor(id) {
  const s = String(id || 'engine').toLowerCase()
  let hash = 2166136261
  for (let i = 0; i < s.length; i++) {
    hash ^= s.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  const idx = (hash >>> 0) % SOFT_ENGINE_PALETTE.length
  return SOFT_ENGINE_PALETTE[idx]
}

export function formatDynamicEngineLabel(id) {
  const clean = String(id || '').trim()
  if (!clean) return 'Unknown'
  return clean
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

export function normalizeDynamicEngineId(raw) {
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

function compilePattern(pattern) {
  const clean = String(pattern || '').trim().toLowerCase()
  if (!clean) return null
  const escaped = clean.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
  return new RegExp(`^${escaped}$`, 'i')
}

function matchesAnyPattern(value, patterns) {
  if (!value || !Array.isArray(patterns) || patterns.length === 0) return false
  for (const p of patterns) {
    const re = compilePattern(p)
    if (re && re.test(value)) return true
  }
  return false
}

export function validateCustomEngine(def) {
  if (!def || typeof def !== 'object') {
    return { ok: false, error: '引擎定义必须为对象' }
  }
  const id = typeof def.id === 'string' ? def.id.trim().toLowerCase() : ''
  if (!ENGINE_ID_RE.test(id)) {
    return { ok: false, error: '引擎 ID 仅允许小写字母、数字、- 和 _，且长度 1–24' }
  }
  const rawLabel = typeof def.label === 'string' ? def.label.trim() : ''
  const label = rawLabel ? rawLabel.slice(0, 32) : formatDynamicEngineLabel(id)
  const rawColor = typeof def.color === 'string' ? def.color.trim() : ''
  if (rawColor && !HEX_COLOR_RE.test(rawColor)) {
    return { ok: false, error: '引擎颜色必须为 #RGB 或 #RRGGBB 十六进制格式' }
  }
  const color = rawColor || pickDeterministicColor(id)

  let matchPatterns = []
  if (Array.isArray(def.matchPatterns)) {
    for (const p of def.matchPatterns) {
      if (typeof p !== 'string') continue
      const trimmed = p.trim().toLowerCase()
      if (!trimmed || trimmed.length > 64) continue
      if (!matchPatterns.includes(trimmed)) matchPatterns.push(trimmed)
      if (matchPatterns.length >= 16) break
    }
  } else if (typeof def.matchPatterns === 'string' && def.matchPatterns.trim()) {
    for (const part of def.matchPatterns.split(/[\s,]+/)) {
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

export function createEngineRegistry(options = {}) {
  const onChange = typeof options.onChange === 'function' ? options.onChange : null
  const builtinMap = new Map(BUILTIN_ENGINES.map((e) => [e.id, { ...e, matchPatterns: [...e.matchPatterns] }]))
  const customMap = new Map()
  const erasedIds = new Set()

  function notifyChange() {
    if (onChange) {
      try {
        onChange()
      } catch {}
    }
  }

  function addEngineAdapter(def) {
    const check = validateCustomEngine(def)
    if (!check.ok) {
      throw new Error(check.error)
    }
    const engine = {
      ...check.engine,
      builtin: builtinMap.has(check.engine.id),
      custom: true,
    }
    customMap.set(engine.id, engine)
    erasedIds.delete(engine.id)
    notifyChange()
    return { ...engine, matchPatterns: [...engine.matchPatterns] }
  }

  function eraseEngineAdapter(id) {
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

  function restoreEngineAdapter(id) {
    const cleanId = typeof id === 'string' ? id.trim().toLowerCase() : ''
    if (!cleanId) return false
    const existed = erasedIds.delete(cleanId)
    if (existed) notifyChange()
    return existed
  }

  function syncFromConfig({ customEngines = [], erasedEngineIds = [] } = {}) {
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

  function listEngineAdapters() {
    const activeEngines = []
    const seen = new Set()
    for (const b of BUILTIN_ENGINES) {
      if (erasedIds.has(b.id)) continue
      const override = customMap.get(b.id)
      const entry = override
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

  function getEngineMeta(id) {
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

  function classifySource(item, opts = {}) {
    const includePersona = opts.includePersona !== false
    const autoDiscover = opts.autoDiscover !== false
    const rawAgent = String(item?.agent ?? item?.source_instance_id ?? '').trim().toLowerCase()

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

export function addEngineAdapter(def) {
  return defaultEngineRegistry.addEngineAdapter(def)
}

export function eraseEngineAdapter(id) {
  return defaultEngineRegistry.eraseEngineAdapter(id)
}

export function restoreEngineAdapter(id) {
  return defaultEngineRegistry.restoreEngineAdapter(id)
}

export function listEngineAdapters() {
  return defaultEngineRegistry.listEngineAdapters()
}

export function getEngineMeta(id) {
  return defaultEngineRegistry.getEngineMeta(id)
}

export function classifySource(item, options = {}) {
  const registry = options.registry || defaultEngineRegistry
  return registry.classifySource(item, options)
}

export function syncEngineRegistryFromSettings(settings = {}) {
  defaultEngineRegistry.syncFromConfig({
    customEngines: settings?.customEngines,
    erasedEngineIds: settings?.erasedEngineIds,
  })
}

export function resetDefaultEngineRegistry() {
  defaultEngineRegistry.syncFromConfig({ customEngines: [], erasedEngineIds: [] })
}
