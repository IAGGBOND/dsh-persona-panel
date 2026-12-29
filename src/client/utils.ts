import type * as ReactNS from 'react'
import type { GlassPreset, HomeSectionConfig, HomeSectionId } from '../shared/types'
import type { DshPluginContext, TranslateFn } from './globals'
import {
  AUTO_LANDING_KEY,
  BUILTIN_ENGINE_META,
  DEFAULT_HOME_SECTIONS,
  DOCS_ROUTE,
  GLASS_PRESET_IDS,
  PREVIEW_WIDTH_KEY,
  ROUTE_STORAGE_KEY,
  ROUTES,
  SIDEBAR_MODE_KEY,
  SOFT_ENGINE_PALETTE,
  SOURCE_STORAGE_KEY,
} from './constants'

// === 4. Pure Utilities ===
export function normalizeClientGlassPreset(raw: unknown): GlassPreset {
  const clean = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  return (GLASS_PRESET_IDS as readonly string[]).includes(clean) ? (clean as GlassPreset) : 'smoky'
}

export function normalizeClientSafePath(rawPath: unknown): string | null {
  if (typeof rawPath !== 'string') return null
  const trimmed = rawPath.trim()
  if (!trimmed || trimmed.length > 2048) return null
  if (/[\x00-\x1f\x7f\\]/.test(trimmed)) return null
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null
  try {
    const sentinel = 'http://127.0.0.1:1'
    const parsed = new URL(trimmed, sentinel)
    if (
      parsed.origin !== sentinel ||
      parsed.protocol !== 'http:' ||
      parsed.hostname !== '127.0.0.1' ||
      parsed.port !== '1' ||
      parsed.username ||
      parsed.password ||
      !parsed.pathname.startsWith('/') ||
      parsed.pathname.startsWith('//')
    ) {
      return null
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`
  } catch {
    return null
  }
}

export function isClientLoopbackHost(host: unknown): boolean {
  if (typeof host !== 'string' || !host.trim()) return false
  const clean = host.trim().replace(/^\[|\]$/g, '').toLowerCase()
  return clean === '127.0.0.1' || clean === 'localhost' || clean === '::1'
}

export function resolveTrustedProxyOrigin(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return ''
  try {
    const parsed = new URL(rawUrl.trim())
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    if (parsed.username || parsed.password) return ''
    if (!isClientLoopbackHost(parsed.hostname)) return ''
    const portNum = parsed.port ? Number(parsed.port) : (parsed.protocol === 'https:' ? 443 : 80)
    if (!Number.isInteger(portNum) || portNum <= 0 || portNum > 65535) return ''
    return parsed.origin
  } catch {
    return ''
  }
}
export function readSavedRoute(): string {
  try {
    const saved = window.localStorage.getItem(ROUTE_STORAGE_KEY)
    if (saved && saved.startsWith('/')) return saved
  } catch {}
  return ROUTES[0].path
}

export function saveRoute(path: string): void {
  try {
    window.localStorage.setItem(ROUTE_STORAGE_KEY, path)
  } catch {}
}

export function readSavedSource(): string {
  try {
    const saved = window.localStorage.getItem(SOURCE_STORAGE_KEY)
    if (saved && /^[a-z0-9][a-z0-9_-]{0,23}$/.test(saved)) return saved
  } catch {}
  return 'all'
}

export function saveSource(source: string): void {
  try {
    window.localStorage.setItem(SOURCE_STORAGE_KEY, source)
  } catch {}
}

export function readSavedSidebarMode(): 'dispatch' | 'workspaces' {
  try {
    const saved = window.localStorage.getItem(SIDEBAR_MODE_KEY)
    if (saved === 'dispatch' || saved === 'workspaces') return saved
  } catch {}
  return 'dispatch'
}

export function saveSidebarMode(mode: 'dispatch' | 'workspaces'): void {
  try {
    window.localStorage.setItem(SIDEBAR_MODE_KEY, mode)
  } catch {}
}

export function formatDeliveryQuote(
  delivery: { title?: string; summary?: string; prUrl?: string; route?: string } | null | undefined,
  baseUrl = '',
): string {
  const title = String(delivery?.title || '').trim()
  const summary = String(delivery?.summary || '').trim()
  const prUrl = String(delivery?.prUrl || '').trim()
  const route = String(delivery?.route || '').trim()
  const link = prUrl || (baseUrl && route ? `${baseUrl.replace(/\/+$/, '')}${route}` : route)
  const lines: string[] = []
  if (title) lines.push(`> **${title}**`)
  if (summary) lines.push(`> ${summary}`)
  if (link) lines.push(`> ${link}`)
  return lines.join('\n')
}

export function insertTextIntoDshComposer(text: string): boolean {
  if (typeof document === 'undefined' || !text) return false
  const candidates = Array.from(document.querySelectorAll('textarea'))
  const target = candidates.find((el) => {
    if (!el || el.disabled || el.readOnly) return false
    if (el.closest('.dsh-persona-panel') || el.closest('.dsh-home-cmd') || el.closest('.dsh-unified-ws')) return false
    const rect = el.getBoundingClientRect?.()
    return Boolean(rect && rect.width > 40 && rect.height > 16)
  })
  if (!target) return false
  try {
    const prev = target.value || ''
    const nextVal = prev ? `${prev.replace(/\s*$/, '')}\n\n${text}\n` : `${text}\n`
    const proto = window.HTMLTextAreaElement?.prototype
    const setter = proto && Object.getOwnPropertyDescriptor(proto, 'value')?.set
    if (setter) setter.call(target, nextVal)
    else target.value = nextVal
    target.dispatchEvent(new Event('input', { bubbles: true }))
    target.focus()
    return true
  } catch {
    return false
  }
}

export function isAutoLandingEnabled(): boolean {
  try {
    const raw = window.localStorage.getItem(AUTO_LANDING_KEY)
    if (raw === '0' || raw === 'false') return false
  } catch {}
  return true
}

export function pickDeterministicEngineColor(id: string): string {
  const s = String(id || 'engine').toLowerCase()
  let hash = 2166136261
  for (let i = 0; i < s.length; i++) {
    hash ^= s.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return SOFT_ENGINE_PALETTE[(hash >>> 0) % SOFT_ENGINE_PALETTE.length]
}

export interface EngineMetaEntry {
  id?: string
  label?: string
  color?: string
  builtin?: boolean
}

export function resolveEngineColor(
  src: string | null | undefined,
  enginesMeta: Record<string, EngineMetaEntry> | null = null,
): string {
  const key = String(src || '').trim().toLowerCase()
  if (!key) return '#94a3b8'
  if (enginesMeta && enginesMeta[key]?.color) return enginesMeta[key].color!
  if (BUILTIN_ENGINE_META[key]?.color) return BUILTIN_ENGINE_META[key].color
  return pickDeterministicEngineColor(key)
}

export function resolveEngineStyle(
  src: string | null | undefined,
  enginesMeta: Record<string, EngineMetaEntry> | null = null,
): ReactNS.CSSProperties {
  return { '--engine-color': resolveEngineColor(src, enginesMeta) } as ReactNS.CSSProperties
}

export function formatSourceLabel(
  src: string | null | undefined,
  enginesMeta: Record<string, EngineMetaEntry> | null = null,
): string {
  const key = String(src || '').trim().toLowerCase()
  if (!key) return 'Persona'
  if (enginesMeta && enginesMeta[key]?.label) return enginesMeta[key].label!
  if (BUILTIN_ENGINE_META[key]?.label) return BUILTIN_ENGINE_META[key].label
  return key
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ') || 'Persona'
}

export interface ParsedFileUri {
  path: string
  line: number | null
  endLine: number | null
}

export function parseFileUri(href: unknown): ParsedFileUri | null {
  if (typeof href !== 'string' || !/^file:\/\//i.test(href.trim())) return null
  try {
    const u = new URL(href.trim())
    let filePath = decodeURIComponent(u.pathname)
    if (/^\/[A-Za-z]:\//.test(filePath)) filePath = filePath.slice(1)
    const hm = (u.hash || '').match(/^#L(\d+)(?:-L?(\d+))?$/i)
    const line = hm ? Number(hm[1]) : null
    const endLine = hm ? (hm[2] ? Number(hm[2]) : line) : null
    return { path: filePath, line, endLine }
  } catch {
    return null
  }
}

export function folderName(cwd: unknown, fallback = ''): string {
  if (typeof cwd !== 'string' || cwd.trim() === '') return fallback
  const parts = cwd.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean)
  return parts.length > 0 ? parts[parts.length - 1] : cwd
}

export function formatRelative(ms: number | null | undefined, t: TranslateFn): string {
  if (!ms || !Number.isFinite(ms)) return ''
  const diff = Math.max(0, Date.now() - ms)
  const mins = Math.floor(diff / 60_000)
  if (mins < 1) return t('time.justNow')
  if (mins < 60) return t('time.minutes').replace('{n}', String(mins))
  const hours = Math.floor(mins / 60)
  if (hours < 24) return t('time.hours').replace('{n}', String(hours))
  const days = Math.floor(hours / 24)
  return t('time.days').replace('{n}', String(days))
}

export function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return ''
  if (ms < 1000) return `${Math.round(ms)}ms`
  const sec = ms / 1000
  if (sec < 60) return `${sec.toFixed(1)}s`
  const mins = Math.floor(sec / 60)
  const rem = Math.round(sec % 60)
  return `${mins}m${rem}s`
}

export function formatTokens(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '0'
  if (n >= 1_000_000) {
    const m = n / 1_000_000
    return Math.abs(n - 1_048_576) < 4096 ? '1M' : `${m >= 10 ? m.toFixed(1) : m.toFixed(2)}M`
  }
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 100_000 ? 0 : 1)}k`
  return String(Math.round(n))
}

export function buildContextTooltip(t: TranslateFn, tel: any): string {
  if (!tel) return ''
  const lines: string[] = []
  if (tel.contextWindow > 0) {
    lines.push(`${t('tel.context')}: ${formatTokens(tel.contextTokens)} / ${formatTokens(tel.contextWindow)} (${tel.contextPercent ?? 0}%)`)
  }
  if (tel.outputTokens > 0) {
    lines.push(`${t('tel.totalOut')}: ${formatTokens(tel.outputTokens)}`)
  }
  const b = tel.contextBreakdown
  if (b) {
    if (b.systemAndRules > 0) lines.push(`${t('tel.system')}: ${formatTokens(b.systemAndRules)}`)
    if (b.toolsAndMcp > 0) lines.push(`${t('tel.tools')}: ${formatTokens(b.toolsAndMcp)}`)
    if (b.conversation > 0) lines.push(`${t('tel.conversation')}: ${formatTokens(b.conversation)}`)
    if (b.toolOutputs > 0) lines.push(`${t('tel.toolOutputs')}: ${formatTokens(b.toolOutputs)}`)
    if (b.free > 0) lines.push(`${t('tel.free')}: ${formatTokens(b.free)}`)
  }
  return lines.join('\n')
}

export function readPreviewWidth(): number {
  try {
    const val = Number(window.localStorage.getItem(PREVIEW_WIDTH_KEY))
    if (Number.isFinite(val) && val >= 26 && val <= 72) return val
  } catch {}
  return 44
}

export function savePreviewWidth(pct: number): void {
  try {
    window.localStorage.setItem(PREVIEW_WIDTH_KEY, String(Math.round(pct)))
  } catch {}
}

export function installBrandHomeEntry(ctx: DshPluginContext, getPanelId: () => string): () => void {
  if (typeof document === 'undefined') return () => {}
  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0) return
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    const target = event.target
    if (!(target instanceof Element)) return
    const button = target.closest('button')
    if (!button) return
    if (!button.querySelector('[class*="brandIdentity"]')) return
    event.preventDefault()
    event.stopPropagation()
    try {
      ctx.layout.selectPanel(getPanelId())
    } catch {}
  }
  document.addEventListener('click', onClick, true)
  return () => {
    document.removeEventListener('click', onClick, true)
  }
}

export function getGreetingKey(): string {
  const hour = new Date().getHours()
  if (hour < 12) return 'home.greetingMorning'
  if (hour < 18) return 'home.greetingAfternoon'
  return 'home.greetingEvening'
}

export function formatCurrencyAmount(currency: string | undefined, amount: unknown): string {
  const num = Number(amount)
  if (!Number.isFinite(num)) return '-'
  const symbol = currency === 'CNY' ? '¥' : (currency === 'USD' ? '$' : `${currency || ''} `)
  return `${symbol}${num.toFixed(2)}`
}

export function formatQuotaReset(value: unknown): string {
  const ms = parseQuotaTimestampMs(value)
  if (ms === null) return ''
  const d = new Date(ms)
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${formatClockTime(ms)}`
}

export function parseQuotaTimestampMs(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const ms = value > 1e12 ? value : value * 1000
    return Number.isNaN(new Date(ms).getTime()) ? null : ms
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const ms = Date.parse(value.trim())
    return Number.isNaN(ms) ? null : ms
  }
  return null
}

export function formatClockTime(ms: number): string {
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return ''
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function getQuotaTone(remainingPercent: unknown): 'exhausted' | 'low' | 'normal' {
  const pct = Number(remainingPercent)
  if (!Number.isFinite(pct) || pct <= 0) return 'exhausted'
  if (pct <= 20) return 'low'
  return 'normal'
}

export function normalizeAgyGroupLabel(group: unknown): string {
  const raw = typeof group === 'string' ? group.trim() : ''
  if (!raw) return 'Models'
  if (/claude\s+and\s+gpt/i.test(raw)) return 'Claude & GPT'
  return raw
}

export function groupAntigravityWindows(windows: any[]): Array<{ group: string; windows: any[] }> {
  const groups: Array<{ group: string; windows: any[] }> = []
  const map = new Map<string, { group: string; windows: any[] }>()
  for (const win of Array.isArray(windows) ? windows : []) {
    if (!win || typeof win !== 'object') continue
    const label = normalizeAgyGroupLabel(win.group)
    let bucket = map.get(label)
    if (!bucket) {
      bucket = { group: label, windows: [] }
      map.set(label, bucket)
      groups.push(bucket)
    }
    bucket.windows.push(win)
  }
  for (const bucket of groups) {
    bucket.windows.sort((a, b) => {
      const rank = (id: string) => (id === 'five-hour' ? 0 : (id === 'weekly' ? 1 : 2))
      return rank(a.id) - rank(b.id)
    })
  }
  return groups
}

export function formatCodexWindowLabel(win: any, t: TranslateFn): string {
  const mins = Number(win?.windowDurationMins)
  let baseLabel = ''
  if (Number.isFinite(mins) && mins > 0) {
    const rounded = Math.round(mins)
    if (rounded === 300) baseLabel = t('home.windowFiveHour')
    else if (rounded === 10080) baseLabel = t('home.windowWeekly')
    else if (rounded === 1440) baseLabel = t('home.windowDaily')
    else if (rounded % 1440 === 0) baseLabel = t('home.windowDays').replace('{n}', String(rounded / 1440))
    else if (rounded % 60 === 0) baseLabel = t('home.windowHours').replace('{n}', String(rounded / 60))
    else baseLabel = t('home.windowMinutes').replace('{n}', String(rounded))
  } else if (win?.id === 'five-hour') {
    baseLabel = t('home.windowFiveHour')
  } else if (win?.id === 'weekly' || win?.id === 'secondary') {
    baseLabel = t('home.windowWeekly')
  } else if (win?.id === 'daily') {
    baseLabel = t('home.windowDaily')
  } else {
    baseLabel = t('home.windowPrimary')
  }
  const group = typeof win?.group === 'string' ? win.group.trim() : ''
  return group ? `${baseLabel} · ${group}` : baseLabel
}

export function formatQuotaResetDetail(
  value: unknown,
  t: TranslateFn,
  options: { now?: number; exhausted?: boolean } = {},
): string {
  const targetMs = parseQuotaTimestampMs(value)
  if (targetMs === null) return ''
  const nowMs = typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now()
  const exhausted = options.exhausted === true
  const diffMs = targetMs - nowMs
  if (diffMs <= 0) return t('home.quotaResetSoon')
  const d = new Date(targetMs)
  const clock = formatClockTime(targetMs)
  if (diffMs < 24 * 3600_000) {
    const totalMins = Math.max(1, Math.ceil(diffMs / 60_000))
    const hours = Math.floor(totalMins / 60)
    const mins = totalMins % 60
    const countdown = hours > 0
      ? (mins > 0 ? `${hours}h${mins}m` : `${hours}h`)
      : `${mins}m`
    return t(exhausted ? 'home.quotaRecoverIn' : 'home.quotaResetIn')
      .replace('{countdown}', countdown)
      .replace('{clock}', clock)
  }
  if (diffMs < 7 * 24 * 3600_000) {
    const weekday = t(`home.weekday${d.getDay()}`)
    if (exhausted) {
      const totalHours = Math.max(1, Math.round(diffMs / 3600_000))
      const days = Math.floor(totalHours / 24)
      const remHours = totalHours % 24
      const countdown = remHours > 0 ? `${days}d${remHours}h` : `${days}d`
      return t('home.quotaRecoverWeekday')
        .replace('{countdown}', countdown)
        .replace('{weekday}', weekday)
        .replace('{clock}', clock)
    }
    return t('home.quotaResetWeekday')
      .replace('{weekday}', weekday)
      .replace('{clock}', clock)
  }
  const mmdd = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return t('home.quotaResetDate')
    .replace('{date}', mmdd)
    .replace('{clock}', clock)
}

export function formatQuotaUnavailableReason(reason: unknown, t: TranslateFn): string {
  if (reason === 'not-configured' || reason === 'http-401' || reason === 'http-403') {
    return t('home.quotaNotConfigured')
  }
  if (reason === 'not-installed') {
    return t('home.quotaNotInstalled')
  }
  if (reason === 'timeout') {
    return t('home.quotaTimeout')
  }
  return t('home.quotaUnavailable')
}

export function resolveRouteLabel(item: any, t: TranslateFn): string {
  const builtin = ROUTES.find((r) => r.id === item.id)
  if (builtin && builtin.labelKey && item.builtin) {
    return t(builtin.labelKey)
  }
  const isEn = t('settings.open') === 'Settings'
  return isEn ? (item.labelEn || item.labelZh || item.id) : (item.labelZh || item.labelEn || item.id)
}

export function getRoutePathname(routePath: unknown): string {
  if (typeof routePath !== 'string') return ''
  const trimmed = routePath.trim()
  if (!trimmed) return ''
  const qIdx = trimmed.indexOf('?')
  const hIdx = trimmed.indexOf('#')
  const cutIdx = qIdx >= 0 && hIdx >= 0 ? Math.min(qIdx, hIdx) : (qIdx >= 0 ? qIdx : hIdx)
  return cutIdx >= 0 ? trimmed.slice(0, cutIdx) : trimmed
}

export function buildDocsRoute(docPath?: string): string {
  const clean = typeof docPath === 'string' ? docPath.trim() : ''
  if (!clean) return DOCS_ROUTE
  return `${DOCS_ROUTE}?path=${encodeURIComponent(clean)}`
}

export function extractDocsRouteTargetPath(routePath: unknown): string {
  if (typeof routePath !== 'string') return ''
  const trimmed = routePath.trim()
  if (getRoutePathname(trimmed) !== DOCS_ROUTE) return ''
  const qIdx = trimmed.indexOf('?')
  if (qIdx < 0) return ''
  const hIdx = trimmed.indexOf('#', qIdx)
  const search = hIdx >= 0 ? trimmed.slice(qIdx + 1, hIdx) : trimmed.slice(qIdx + 1)
  try {
    return (new URLSearchParams(search).get('path') || '').trim()
  } catch {
    return ''
  }
}

export function shortenDocPath(rawPath: unknown): string {
  if (typeof rawPath !== 'string') return ''
  const trimmed = rawPath.trim()
  if (!trimmed) return ''
  const homeMatch = trimmed.match(/^(?:\/Users\/[^/]+|\/home\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)([/\\].*)$/)
  const normalized = homeMatch ? `~${homeMatch[1].replace(/\\/g, '/')}` : trimmed.replace(/\\/g, '/')
  const parts = normalized.split('/').filter(Boolean)
  if (normalized.startsWith('~/') && parts.length > 4) {
    return `~/${parts[1]}/…/${parts[parts.length - 1]}`
  }
  if (!normalized.startsWith('~/') && parts.length > 4) {
    return `/${parts[0]}/…/${parts[parts.length - 2]}/${parts[parts.length - 1]}`
  }
  return normalized
}

export function normalizeHomeSections(raw: unknown): HomeSectionConfig[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return DEFAULT_HOME_SECTIONS.map((s) => ({ ...s }))
  }
  const validSet = new Set<string>(DEFAULT_HOME_SECTIONS.map((s) => s.id))
  const items: HomeSectionConfig[] = []
  const seen = new Set<string>()
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const obj = entry as Record<string, unknown>
    const id = typeof obj.id === 'string' ? obj.id.trim() : ''
    if (!validSet.has(id) || seen.has(id)) continue
    seen.add(id)
    items.push({ id: id as HomeSectionId, enabled: obj.enabled !== false })
  }
  if (items.length === 0) {
    return DEFAULT_HOME_SECTIONS.map((s) => ({ ...s }))
  }

  const insertMissing = (def: HomeSectionConfig, defIdx: number) => {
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
      insertMissing(def, i)
    }
  }
  return items
}

export function isSidebarNoiseSession(item: any): boolean {
  if (!item || typeof item !== 'object') return false
  if (item.isSubagent === true || item.is_subagent === true) return true
  if (typeof item.foldedUnder === 'string' && item.foldedUnder.trim().length > 0) return true
  if (typeof item.folded_under === 'string' && item.folded_under.trim().length > 0) return true
  if (item.folded_under === true) return true
  if (item.internalAssistant === true) return true
  return false
}

export function isActiveSidebarStatus(status: unknown): status is 'working' | 'waiting' {
  return status === 'working' || status === 'waiting'
}

export function buildSidebarActiveTasks(
  attentionActiveTasks: any[] | null | undefined,
  extList: any[] | null | undefined,
  query = '',
): any[] {
  const qLower = String(query || '').trim().toLowerCase()
  const matches = (titleStr: unknown, subStr = '') => {
    if (!qLower) return true
    return String(titleStr || '').toLowerCase().includes(qLower) || String(subStr || '').toLowerCase().includes(qLower)
  }

  const seenRoutes = new Set<string>()
  const list: any[] = []
  const fromAtt = Array.isArray(attentionActiveTasks) ? attentionActiveTasks : []
  for (const item of fromAtt) {
    if (!item || !isActiveSidebarStatus(item.status)) continue
    if (isSidebarNoiseSession(item)) continue
    if (!matches(item.title, item.project || '')) continue
    if (item.route) seenRoutes.add(item.route)
    if (item.sessionRoute) seenRoutes.add(item.sessionRoute)
    list.push(item)
  }

  const sessions = Array.isArray(extList) ? extList : []
  for (const s of sessions) {
    if (!s || s.archived === true) continue
    if (isSidebarNoiseSession(s)) continue
    if (!isActiveSidebarStatus(s.status)) continue
    if (s.route && seenRoutes.has(s.route)) continue
    if (!matches(s.title, s.workspace || '')) continue
    if (s.route) seenRoutes.add(s.route)
    list.push({
      id: s.key,
      kind: 'session',
      title: s.title,
      project: s.workspace,
      status: s.status,
      stage: '',
      progress: null,
      source: s.source,
      cwd: s.cwd,
      route: s.route,
      updatedAt: s.updatedAt,
    })
  }

  list.sort((a, b) => {
    const rank = (st: string) => (st === 'working' ? 0 : (st === 'waiting' ? 1 : 2))
    const dr = rank(a.status) - rank(b.status)
    if (dr !== 0) return dr
    return (b.updatedAt || 0) - (a.updatedAt || 0)
  })
  return list
}

const QUICK_CHAT_EXCLUDED_ORIGINS = new Set(['task', 'routine', 'schedule', 'scheduled', 'inbox'])
const SCHEDULED_TITLE_SEGMENT_RE = /^\s*(?:\d{4}\s*[|｜]\s*)?(?:\u5b9a\u65f6|scheduled|routine)(?:\s*[|｜:：\-–—]|$)/i

export function buildQuickChatSessions(
  dshList: any[] | null | undefined,
  extList: any[] | null | undefined,
  activeTasks: any[] | null | undefined,
  query = '',
): any[] {
  const q = String(query || '').trim().toLowerCase()
  const matches = (item: any) => !q || String(item?.title || '').toLowerCase().includes(q) || String(item?.workspace || '').toLowerCase().includes(q)
  const activeRoutes = new Set<string>()
  for (const task of Array.isArray(activeTasks) ? activeTasks : []) {
    if (task?.route) activeRoutes.add(String(task.route))
    if (task?.sessionRoute) activeRoutes.add(String(task.sessionRoute))
  }
  const result: any[] = []
  for (const item of Array.isArray(dshList) ? dshList : []) {
    if (!item || item.archived === true || !matches(item)) continue
    result.push(item)
  }
  for (const item of Array.isArray(extList) ? extList : []) {
    if (!item || item.archived === true || item.assistant !== true) continue
    const rawTitle = String(item.title || '').trim()
    const title = rawTitle.toLowerCase()
    const id = String(item.id || '').trim().toLowerCase()
    if (item.route === '/' || item.route === '/j' || item.route === '/persona/main' || item.key === 'persona:main' || id === 'main' || title === 'persona') continue
    if (isSidebarNoiseSession(item)) continue
    const origin = typeof item.origin === 'string' ? item.origin.trim().toLowerCase() : ''
    if (origin) {
      if (QUICK_CHAT_EXCLUDED_ORIGINS.has(origin)) continue
    } else if (SCHEDULED_TITLE_SEGMENT_RE.test(rawTitle)) {
      continue
    }
    if (item.route && activeRoutes.has(String(item.route))) continue
    if (!matches(item)) continue
    result.push(item)
  }
  return result.sort((a, b) => (Number(b?.updatedAt) || 0) - (Number(a?.updatedAt) || 0))
}

export function isClientSessionStale(
  item: any,
  thresholdDays: number,
  now = Date.now(),
): boolean {
  if (!item || typeof item !== 'object') return false
  if (item.archived === true) return false
  if (isSidebarNoiseSession(item)) return false
  if (isActiveSidebarStatus(item.status)) return false
  const updatedAt = Number(item.updatedAt) || 0
  if (updatedAt <= 0) return false
  const days = Number.isInteger(thresholdDays) && thresholdDays >= 1 && thresholdDays <= 90 ? thresholdDays : 3
  return (now - updatedAt) >= days * 86_400_000
}
