import { spawn } from 'node:child_process'
import { accessSync, constants as fsConstants } from 'node:fs'
import { chmod, mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'

import type {
  ClaudeQuotaRefreshResult,
  CustomHttpQuotaProviderConfig,
  ProviderQuotaResult,
  QuotaDisplayMode,
  QuotaProviderDef,
  QuotasSnapshot,
  QuotaWindowItem,
} from '../shared/types'
import {
  CLAUDE_QUOTA_CACHE_FILE,
  CLAUDE_QUOTA_FETCH_TIMEOUT_MS,
  CLAUDE_QUOTA_REFRESH_COOLDOWN_MS,
  DEFAULT_QUOTAS_CACHE_TTL_MS,
  PLUGIN_VERSION,
  QUOTA_PROVIDERS_FILE,
} from './constants'
import { readLocalPersonaConfig, type PersonaConfig } from './config'
import { classifySource } from './engines'
import { extractErrorCode, logWarn } from './logger'
import { personaHeaders } from './protocol'

const CLI_TIMEOUT_MS = 8_000
const BALANCE_FETCH_TIMEOUT_MS = 8_000

const PROVIDER_ID_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/u
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/u
const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/u
const HEADER_NAME_RE = /^[A-Za-z0-9-]+$/u
const FORBIDDEN_PATH_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype'])
const FORBIDDEN_SECRET_KEYS = new Set(['apikey', 'api_key', 'token', 'secret', 'password', 'authorization'])
const FORBIDDEN_EXEC_KEYS = new Set(['command', 'cmd', 'exec', 'shell', 'script', 'spawn', 'args'])
const ALLOWED_DISPLAY_MODES = new Set<string>(['money', 'percent', 'metric'])
const DEFAULT_CUSTOM_ACCENT = '#38bdf8'

export interface QuotaHostContextLike {
  get?(name: string): unknown
}

export interface QuotaReadHelpers {
  fetchImpl?: typeof fetch
  readDsh?: (() => Promise<ProviderQuotaResult>) | null
  readCodex?: (() => Promise<ProviderQuotaResult>) | null
  readAntigravity?: (() => Promise<ProviderQuotaResult>) | null
  readClaude?: (() => Promise<ProviderQuotaResult>) | null
  readPersonaConfig?: (() => Promise<PersonaConfig>) | null
}

export interface InternalQuotaProviderEntry {
  id: string
  label: string
  accentColor: string
  kind: string
  order: number
  builtin: boolean
  customConfig?: CustomHttpQuotaProviderConfig
  read: (ctx: QuotaHostContextLike | null, helpers?: QuotaReadHelpers) => Promise<ProviderQuotaResult>
}

export interface PersistedQuotaProvidersConfig {
  version: number
  erasedIds: string[]
  hideUnavailable: boolean
  customProviders: CustomHttpQuotaProviderConfig[]
}

export interface QuotaProvidersListing {
  activeProviders: QuotaProviderDef[]
  builtinProviders: QuotaProviderDef[]
  erasedBuiltins: QuotaProviderDef[]
  erasedIds: string[]
  customProviders: CustomHttpQuotaProviderConfig[]
  hideUnavailable: boolean
}

export interface QuotaRegistry {
  addQuotaProvider(definition: unknown): QuotaProviderDef
  eraseQuotaProvider(id: unknown): boolean
  restoreQuotaProvider(id: unknown): boolean
  setHideUnavailable(flag: unknown): boolean
  buildActiveEntries(persisted?: PersistedQuotaProvidersConfig | null): {
    ordered: InternalQuotaProviderEntry[]
    erasedIds: string[]
    erasedBuiltins: QuotaProviderDef[]
    builtinProviders: QuotaProviderDef[]
    customProviders: CustomHttpQuotaProviderConfig[]
    hideUnavailable: boolean
  }
  listQuotaProviders(persisted?: PersistedQuotaProvidersConfig | null): QuotaProvidersListing
  resetMemoryState(): void
  hasBuiltin(id: string): boolean
}

export interface CommandRunResult {
  ok: boolean
  reason?: string
  stdout: string
  stderr: string
}

export interface GetQuotasSnapshotOptions {
  ctx?: QuotaHostContextLike | null
  bypassCache?: boolean
  cacheTtlMs?: number
  now?: number
  fetchImpl?: typeof fetch
  readDsh?: (() => Promise<ProviderQuotaResult>) | null
  readCodex?: (() => Promise<ProviderQuotaResult>) | null
  readAntigravity?: (() => Promise<ProviderQuotaResult>) | null
  readClaude?: (() => Promise<ProviderQuotaResult>) | null
  readPersonaConfig?: (() => Promise<PersonaConfig>) | null
  logger?: typeof logWarn
  registry?: QuotaRegistry
  configPath?: string | null
}

export type QuotaProvidersMutationResult =
  | ({ ok: true; status: number; provider?: CustomHttpQuotaProviderConfig } & QuotaProvidersListing)
  | { ok: false; status: number; error: string }

let quotasCache: { at: number; value: QuotasSnapshot } | null = null
let inFlightQuotas: Promise<QuotasSnapshot> | null = null

export function clearQuotasCache(): void {
  quotasCache = null
  inFlightQuotas = null
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function clampPercent(value: unknown): number | null {
  const n = finiteNumber(value)
  return n === null || n < 0 || n > 100 ? null : Math.round(n)
}

function normalizeResetEpoch(value: unknown): number | null {
  const n = finiteNumber(value)
  return n === null || n <= 0 ? null : Math.floor(n)
}

function unavailable(provider: string, reason: string): ProviderQuotaResult {
  return { available: false, provider, reason }
}

function normalizeAccentColor(color: unknown, fallback = DEFAULT_CUSTOM_ACCENT): string {
  if (typeof color === 'string' && HEX_COLOR_RE.test(color.trim())) {
    return color.trim()
  }
  return fallback
}

export function slugifyProviderId(label: unknown): string {
  if (typeof label !== 'string') return ''
  const slug = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/gu, '-')
    .replace(/^[^a-z0-9]+/u, '')
    .replace(/[-_]+$/u, '')
    .slice(0, 48)
  return PROVIDER_ID_RE.test(slug) ? slug : ''
}

export function validateProviderId(id: unknown): boolean {
  return typeof id === 'string' && PROVIDER_ID_RE.test(id.trim())
}

export function validateSafeJsonPath(
  pathStr: unknown,
): { ok: true; path: string; segments: string[] } | { ok: false; error: string } {
  if (typeof pathStr !== 'string') return { ok: false, error: 'JSON 路径必须为字符串' }
  const trimmed = pathStr.trim()
  if (!trimmed || trimmed.length > 160) return { ok: false, error: 'JSON 路径不能为空且长度不超过 160' }
  const segments = trimmed.split('.')
  for (const seg of segments) {
    if (!seg || seg.trim() !== seg) {
      return { ok: false, error: `非法 JSON 路径片段: ${pathStr}` }
    }
    if (FORBIDDEN_PATH_SEGMENTS.has(seg.toLowerCase())) {
      return { ok: false, error: `禁止访问原型链属性: ${seg}` }
    }
  }
  return { ok: true, path: trimmed, segments }
}

export function extractSafeJsonPath(payload: unknown, pathStr: unknown): unknown {
  const check = validateSafeJsonPath(pathStr)
  if (!check.ok) return undefined
  let current: unknown = payload
  for (const seg of check.segments) {
    if (current === null || current === undefined || typeof current !== 'object') {
      return undefined
    }
    if (Array.isArray(current)) {
      if (!/^\d+$/u.test(seg)) return undefined
      const idx = Number(seg)
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) return undefined
      current = current[idx]
      continue
    }
    if (!Object.prototype.hasOwnProperty.call(current, seg)) {
      return undefined
    }
    current = (current as Record<string, unknown>)[seg]
  }
  return current
}

export function validateCustomHttpProvider(
  input: unknown,
  options: { builtinIds?: Set<string> } = {},
): { ok: true; provider: CustomHttpQuotaProviderConfig } | { ok: false; error: string } {
  const { builtinIds = new Set(['antigravity', 'codex', 'claude', 'dsh']) } = options
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: '自定义额度源配置必须为对象' }
  }
  const obj = input as Record<string, unknown>

  for (const key of Object.keys(obj)) {
    const lower = key.toLowerCase()
    if (FORBIDDEN_EXEC_KEYS.has(lower)) {
      return { ok: false, error: `安全限制：禁止声明命令执行字段 "${key}"` }
    }
    if (FORBIDDEN_SECRET_KEYS.has(lower)) {
      return { ok: false, error: `安全限制：禁止传入明文密钥字段 "${key}"，请改用 apiKeyEnv 指定环境变量名` }
    }
  }

  const label = typeof obj.label === 'string' ? obj.label.trim() : ''
  if (!label || label.length > 64) {
    return { ok: false, error: '展示名称 label 不能为空且不超过 64 字符' }
  }

  const rawId = typeof obj.id === 'string' && obj.id.trim() !== ''
    ? obj.id.trim().toLowerCase()
    : slugifyProviderId(label)
  if (!validateProviderId(rawId)) {
    return { ok: false, error: '额度源 id 须匹配 ^[a-z0-9][a-z0-9_-]{0,47}$' }
  }
  if (builtinIds.has(rawId)) {
    return { ok: false, error: `id "${rawId}" 为内置额度源保留标识` }
  }

  const displayMode = typeof obj.displayMode === 'string' && obj.displayMode.trim() !== ''
    ? obj.displayMode.trim().toLowerCase()
    : 'metric'
  if (!ALLOWED_DISPLAY_MODES.has(displayMode)) {
    return { ok: false, error: 'displayMode 仅支持 money / percent / metric' }
  }

  const rawUrl = typeof obj.url === 'string' ? obj.url.trim() : ''
  if (!rawUrl) {
    return { ok: false, error: '接口 URL 不能为空' }
  }
  let parsedUrl: URL
  try {
    parsedUrl = new URL(rawUrl)
  } catch {
    return { ok: false, error: '接口 URL 格式无效' }
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    return { ok: false, error: '接口 URL 仅允许 http: 或 https: 协议' }
  }
  if (parsedUrl.username || parsedUrl.password) {
    return { ok: false, error: '安全限制：接口 URL 禁止嵌入用户名或密码' }
  }

  const method = typeof obj.method === 'string' && obj.method.trim() !== ''
    ? obj.method.trim().toUpperCase()
    : 'GET'
  if (method !== 'GET' && method !== 'POST') {
    return { ok: false, error: 'HTTP method 仅支持 GET 或 POST' }
  }

  let apiKeyEnv = ''
  if (obj.apiKeyEnv !== undefined && obj.apiKeyEnv !== null && String(obj.apiKeyEnv).trim() !== '') {
    const candidate = String(obj.apiKeyEnv).trim()
    if (!ENV_NAME_RE.test(candidate)) {
      return { ok: false, error: 'apiKeyEnv 须为合法环境变量名（^[A-Za-z_][A-Za-z0-9_]{0,63}$）' }
    }
    apiKeyEnv = candidate
  }

  let authHeader = 'Authorization'
  if (obj.authHeader !== undefined && obj.authHeader !== null && String(obj.authHeader).trim() !== '') {
    const candidate = String(obj.authHeader).trim()
    if (!HEADER_NAME_RE.test(candidate) || candidate.length > 64) {
      return { ok: false, error: 'authHeader 须为合法 HTTP 请求头名称' }
    }
    authHeader = candidate
  }

  const valuePathCheck = validateSafeJsonPath(obj.valuePath)
  if (!valuePathCheck.ok) {
    return { ok: false, error: valuePathCheck.error }
  }

  let secondaryValuePath = ''
  if (
    obj.secondaryValuePath !== undefined &&
    obj.secondaryValuePath !== null &&
    String(obj.secondaryValuePath).trim() !== ''
  ) {
    const secCheck = validateSafeJsonPath(String(obj.secondaryValuePath))
    if (!secCheck.ok) {
      return { ok: false, error: `secondaryValuePath 无效：${secCheck.error}` }
    }
    secondaryValuePath = secCheck.path
  }

  const currency = typeof obj.currency === 'string' ? obj.currency.trim().slice(0, 12) : ''
  const unit = typeof obj.unit === 'string' ? obj.unit.trim().slice(0, 24) : ''
  const accentColor = normalizeAccentColor(obj.accentColor, DEFAULT_CUSTOM_ACCENT)
  const order = finiteNumber(obj.order)

  const sanitized: CustomHttpQuotaProviderConfig = {
    id: rawId,
    label,
    accentColor,
    displayMode: displayMode as QuotaDisplayMode,
    url: parsedUrl.toString(),
    method,
    ...(apiKeyEnv ? { apiKeyEnv } : {}),
    authHeader,
    valuePath: valuePathCheck.path,
    ...(secondaryValuePath ? { secondaryValuePath } : {}),
    ...(currency ? { currency } : {}),
    ...(unit ? { unit } : {}),
    ...(order !== null ? { order } : {}),
  }

  return { ok: true, provider: sanitized }
}

interface WalletLike {
  currency?: unknown
  balance?: unknown
}

export function parseAccountBalance(outcome: unknown): ProviderQuotaResult | null {
  if (!outcome || typeof outcome !== 'object') return null
  const obj = outcome as { status?: unknown; value?: unknown; bonusWallets?: unknown }
  if (obj.status !== 'ready') return null
  const primary = Array.isArray(obj.value) ? (obj.value as WalletLike[]) : []
  const bonus = Array.isArray(obj.bonusWallets) ? (obj.bonusWallets as WalletLike[]) : []
  const all = [...primary, ...bonus].filter(
    (w): w is { currency: string; balance: unknown } => typeof w?.currency === 'string' && Number.isFinite(Number(w?.balance)),
  )
  if (all.length === 0) return null
  const currency = all.some((w) => w.currency === 'CNY') ? 'CNY' : all[0].currency
  const sum = (list: WalletLike[]): number =>
    list
      .filter((w) => w.currency === currency && Number.isFinite(Number(w?.balance)))
      .reduce((acc, w) => acc + Number(w.balance), 0)
  const hasToppedUp = primary.some((w) => w.currency === currency && Number.isFinite(Number(w?.balance)))
  const hasGranted = bonus.some((w) => w.currency === currency && Number.isFinite(Number(w?.balance)))
  const toppedUp = hasToppedUp ? Math.round(sum(primary) * 100) / 100 : null
  const granted = hasGranted ? Math.round(sum(bonus) * 100) / 100 : null
  const total = Math.round(((toppedUp ?? 0) + (granted ?? 0)) * 100) / 100
  return {
    available: true,
    provider: 'dsh',
    kind: 'money',
    currency,
    total,
    granted,
    toppedUp,
  }
}

export function parsePlatformBalance(body: unknown): ProviderQuotaResult {
  const obj = body && typeof body === 'object' ? (body as { balance_infos?: unknown }) : null
  const infos = Array.isArray(obj?.balance_infos) ? (obj.balance_infos as Record<string, unknown>[]) : []
  const info = infos.find((entry) => entry?.currency === 'CNY') || infos[0]
  const total = Number(info?.total_balance)
  if (!info || typeof info.currency !== 'string' || !Number.isFinite(total)) {
    return unavailable('dsh', 'bad-response')
  }
  const granted = Number(info.granted_balance)
  const toppedUp = Number(info.topped_up_balance)
  return {
    available: true,
    provider: 'dsh',
    kind: 'money',
    currency: info.currency,
    total: Math.round(total * 100) / 100,
    granted: Number.isFinite(granted) ? Math.round(granted * 100) / 100 : null,
    toppedUp: Number.isFinite(toppedUp) ? Math.round(toppedUp * 100) / 100 : null,
  }
}

function normalizeCodexWindow(id: string, value: unknown): QuotaWindowItem | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const obj = value as Record<string, unknown>
  const usedPercent = clampPercent(obj.usedPercent)
  if (usedPercent === null) return null
  const windowDurationMins = finiteNumber(obj.windowDurationMins)
  const resetsAt = normalizeResetEpoch(obj.resetsAt)
  return {
    id,
    usedPercent,
    remainingPercent: 100 - usedPercent,
    ...(windowDurationMins !== null && windowDurationMins > 0
      ? { windowDurationMins: Math.round(windowDurationMins) }
      : {}),
    ...(resetsAt !== null ? { resetsAt } : {}),
  }
}

export function parseCodexRateLimits(body: unknown): ProviderQuotaResult {
  const obj = body && typeof body === 'object' ? (body as Record<string, unknown>) : null
  const byLimitId = obj?.rateLimitsByLimitId && typeof obj.rateLimitsByLimitId === 'object'
    ? (obj.rateLimitsByLimitId as Record<string, unknown>)
    : null
  const source = (byLimitId?.codex ?? obj?.rateLimits) as Record<string, unknown> | undefined
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    return unavailable('codex', 'bad-response')
  }
  const windows = [
    normalizeCodexWindow('primary', source.primary),
    normalizeCodexWindow('secondary', source.secondary),
  ].filter((w): w is QuotaWindowItem => w !== null)
  if (windows.length === 0) {
    return unavailable('codex', 'bad-response')
  }
  const plan = typeof source.planType === 'string' && source.planType.trim() !== '' ? source.planType.trim() : undefined
  return {
    available: true,
    provider: 'codex',
    ...(plan ? { plan } : {}),
    windows,
  }
}

function usageWindowId(label: string): string | null {
  if (/weekly/iu.test(label)) return 'weekly'
  if (/(?:five[-_\s]*hour|\b5\s*h\b)/iu.test(label)) return 'five-hour'
  return null
}

function usageBucketWindowId(bucket: Record<string, unknown> | null | undefined): string | null {
  const win = typeof bucket?.window === 'string' ? bucket.window.trim() : ''
  if (/^weekly$/iu.test(win)) return 'weekly'
  if (/^(?:5h|five[-_\s]*hour)$/iu.test(win)) return 'five-hour'
  const byName = usageWindowId(typeof bucket?.name === 'string' ? bucket.name : '')
  if (byName) return byName
  const rawId = typeof bucket?.id === 'string' ? bucket.id.trim() : ''
  if (/(?:^|[-_])weekly$/iu.test(rawId)) return 'weekly'
  if (/(?:^|[-_])(?:5h|five[-_]?hour)$/iu.test(rawId)) return 'five-hour'
  return null
}

function fractionToRemainingPercent(fraction: unknown): number | null {
  const frac = finiteNumber(fraction)
  if (frac === null || frac < 0 || frac > 1) return null
  if (frac === 0) return 0
  if (frac < 0.01) return 1
  return Math.min(100, Math.max(1, Math.round(frac * 100)))
}

function isValidIsoTimestamp(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/u.test(value) && !Number.isNaN(Date.parse(value))
}

export function parseAntigravityUsageJson(payload: unknown): ProviderQuotaResult {
  let obj: unknown = payload
  if (typeof payload === 'string') {
    const trimmed = payload.trim()
    if (!trimmed.startsWith('{')) return unavailable('antigravity', 'bad-response')
    try {
      obj = JSON.parse(trimmed)
    } catch {
      return unavailable('antigravity', 'bad-response')
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return unavailable('antigravity', 'bad-response')
  }
  const rec = obj as {
    command?: { data?: { groups?: unknown } }
    data?: { groups?: unknown }
    groups?: unknown
    response?: unknown
  }
  const groups = rec?.command?.data?.groups ?? rec?.data?.groups ?? rec?.groups
  if (!Array.isArray(groups)) {
    if (typeof rec?.response === 'string' && rec.response.trim() !== '') {
      return parseAntigravityUsageTsv(rec.response)
    }
    return unavailable('antigravity', 'bad-response')
  }
  const windows: QuotaWindowItem[] = []
  for (const grp of groups as Array<{ name?: unknown; buckets?: unknown }>) {
    const group = typeof grp?.name === 'string' ? grp.name.trim() : ''
    if (!group || !Array.isArray(grp?.buckets)) continue
    for (const bucket of grp.buckets as Record<string, unknown>[]) {
      const id = usageBucketWindowId(bucket)
      const remainingPercent = fractionToRemainingPercent(bucket?.remaining_fraction)
      const resetsAt = typeof bucket?.reset_time === 'string' ? bucket.reset_time.trim() : ''
      if (!id || remainingPercent === null || !isValidIsoTimestamp(resetsAt)) continue
      windows.push({
        group,
        id,
        remainingPercent,
        resetsAt,
      })
    }
  }
  if (windows.length === 0) {
    if (typeof rec?.response === 'string' && rec.response.trim() !== '') {
      return parseAntigravityUsageTsv(rec.response)
    }
    return unavailable('antigravity', 'bad-response')
  }
  return {
    available: true,
    provider: 'antigravity',
    windows,
  }
}

function parseAntigravityUsageTsv(text: unknown): ProviderQuotaResult {
  if (typeof text !== 'string') return unavailable('antigravity', 'bad-response')
  const windows: QuotaWindowItem[] = []
  for (const line of text.split(/\r?\n/u)) {
    const parts = line.split('\t')
    if (parts.length < 4) continue
    const group = parts[0].trim()
    const id = usageWindowId(parts[1].trim())
    const remainingMatch = /^\s*(\d+(?:\.\d+)?)%\s*$/u.exec(parts[2])
    const resetsAt = parts[3].trim()
    if (!group || !id || !remainingMatch || !isValidIsoTimestamp(resetsAt)) continue
    const rawPct = Number(remainingMatch[1])
    if (!Number.isFinite(rawPct) || rawPct < 0 || rawPct > 100) continue
    const remainingPercent = rawPct === 0 ? 0 : (rawPct < 1 ? 1 : Math.round(rawPct))
    windows.push({
      group,
      id,
      remainingPercent,
      resetsAt,
    })
  }
  if (windows.length === 0) return unavailable('antigravity', 'bad-response')
  return {
    available: true,
    provider: 'antigravity',
    windows,
  }
}

export function parseAntigravityUsage(text: unknown): ProviderQuotaResult {
  if (typeof text !== 'string') return unavailable('antigravity', 'bad-response')
  if (text.trim().startsWith('{')) {
    const jsonParsed = parseAntigravityUsageJson(text)
    if (jsonParsed.available) return jsonParsed
  }
  return parseAntigravityUsageTsv(text)
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function asRecordList(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => Boolean(asRecord(item)))
    : []
}

function isClaudeQuotaOwner(obj: Record<string, unknown> | null | undefined, keyHint = ''): boolean {
  const candidates = [
    obj?.agent,
    obj?.agent_type,
    obj?.provider,
    obj?.launcher,
    obj?.source,
    obj?.engine,
    obj?.name,
    obj?.id,
    keyHint,
  ]
  for (const cand of candidates) {
    if (typeof cand !== 'string') continue
    const trimmed = cand.trim().toLowerCase()
    if (!trimmed) continue
    if (trimmed === 'claude' || trimmed.startsWith('claude-') || trimmed.startsWith('claude_') || trimmed.includes('claude')) {
      return true
    }
    if (classifySource({ agent: trimmed, launcher: trimmed }, { autoDiscover: false }) === 'claude') {
      return true
    }
  }
  return false
}

function sanitizePlanLabel(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 24 || trimmed.includes('@') || /\s{2,}/u.test(trimmed)) {
    return undefined
  }
  return trimmed
}

function extractPlanFromRecord(obj: Record<string, unknown> | null | undefined): string | undefined {
  if (!obj) return undefined
  for (const key of ['plan_display_name', 'plan_type', 'planType', 'plan', 'tier']) {
    const label = sanitizePlanLabel(obj[key])
    if (label) return label
  }
  return undefined
}

function normalizeClaudeReset(value: unknown): string | number | undefined {
  if (isValidIsoTimestamp(value)) return value.trim()
  const epoch = normalizeResetEpoch(value)
  if (epoch !== null) return epoch
  return undefined
}

function inferClaudeWindowIdentity(
  obj: Record<string, unknown>,
  fallbackId = '',
): { id: string; windowDurationMins?: number } {
  let mins = finiteNumber(obj.window_minutes ?? obj.windowDurationMins)
  if (mins === null) {
    const secs = finiteNumber(obj.window_seconds ?? obj.duration_seconds)
    if (secs !== null && secs > 0) mins = secs / 60
  }
  const roundedMins = mins !== null && mins > 0 ? Math.round(mins) : undefined
  const rawHints = [obj.label, obj.kind, obj.window, obj.window_id, obj.id, obj.name, fallbackId]
    .filter((v): v is string => typeof v === 'string' && v.trim() !== '')
    .map((v) => v.trim())
  const combined = rawHints.join(' ')

  if (roundedMins === 300 || /(?:^|[-_\s])(?:5\s*h|five[-_\s]*hour|5[-_\s]*hour)(?:$|[-_\s])/iu.test(combined)) {
    return { id: 'five-hour', windowDurationMins: roundedMins ?? 300 }
  }
  if (roundedMins === 10080 || /(?:^|[-_\s])(?:7\s*d|seven[-_\s]*day|7[-_\s]*day|weekly|week)(?:$|[-_\s])/iu.test(combined)) {
    return { id: 'weekly', windowDurationMins: roundedMins ?? 10080 }
  }
  if (roundedMins === 1440 || /(?:^|[-_\s])(?:24\s*h|1\s*d|daily|day)(?:$|[-_\s])/iu.test(combined)) {
    return { id: 'daily', windowDurationMins: roundedMins ?? 1440 }
  }
  const slug = slugifyProviderId(rawHints[0] || fallbackId || 'window') || 'window'
  return {
    id: slug,
    ...(roundedMins !== undefined ? { windowDurationMins: roundedMins } : {}),
  }
}

function normalizeClaudeWindow(
  value: unknown,
  fallbackId = '',
  groupHint = '',
): QuotaWindowItem | null {
  const obj = asRecord(value)
  if (!obj) return null

  let usedPercent: number | null = null
  let remainingPercent: number | null = null

  const rawUsedPct = finiteNumber(obj.used_percent ?? obj.usedPercent ?? obj.used_percentage ?? obj.utilization)
  if (rawUsedPct !== null && rawUsedPct >= 0) {
    usedPercent = Math.min(100, Math.max(0, Math.round(rawUsedPct)))
    remainingPercent = 100 - usedPercent
  } else {
    const rawUsedRatio = finiteNumber(obj.used_ratio ?? obj.usedRatio)
    if (rawUsedRatio !== null && rawUsedRatio >= 0) {
      const scaled = rawUsedRatio <= 1 ? rawUsedRatio * 100 : rawUsedRatio
      usedPercent = Math.min(100, Math.max(0, Math.round(scaled)))
      remainingPercent = 100 - usedPercent
    } else {
      const rawRemPct = finiteNumber(obj.remaining_percent ?? obj.remainingPercent)
      if (rawRemPct !== null && rawRemPct >= 0 && rawRemPct <= 100) {
        remainingPercent = Math.round(rawRemPct)
        usedPercent = 100 - remainingPercent
      } else {
        const rawRemFrac = finiteNumber(obj.remaining_fraction ?? obj.remaining_ratio ?? obj.remainingRatio)
        if (rawRemFrac !== null && rawRemFrac >= 0 && rawRemFrac <= 1) {
          remainingPercent = fractionToRemainingPercent(rawRemFrac)
          usedPercent = remainingPercent !== null ? 100 - remainingPercent : null
        } else {
          const limit = finiteNumber(obj.limit)
          const remaining = finiteNumber(obj.remaining)
          if (limit !== null && limit > 0 && remaining !== null && remaining >= 0) {
            remainingPercent = Math.min(100, Math.max(0, Math.round((remaining / limit) * 100)))
            usedPercent = 100 - remainingPercent
          }
        }
      }
    }
  }

  if (usedPercent === null || remainingPercent === null) return null

  const identity = inferClaudeWindowIdentity(obj, fallbackId)
  const resetsAt = normalizeClaudeReset(obj.resets_at ?? obj.resetsAt ?? obj.reset_at ?? obj.reset_time)
  const rawGroup = [obj.model, obj.scoped_model, groupHint]
    .find((v): v is string => typeof v === 'string' && v.trim() !== '')
    ?.trim() || ''
  const group = rawGroup && !/^(?:all|default|global|account|claude)$/iu.test(rawGroup)
    ? rawGroup
    : undefined

  return {
    id: identity.id,
    ...(group ? { group } : {}),
    usedPercent,
    remainingPercent,
    ...(identity.windowDurationMins !== undefined ? { windowDurationMins: identity.windowDurationMins } : {}),
    ...(resetsAt !== undefined ? { resetsAt } : {}),
  }
}

export function parsePersonaClaudeQuota(
  payload: unknown,
  options: { assumeClaude?: boolean } = {},
): ProviderQuotaResult {
  const root = asRecord(payload)
  if (!root) return unavailable('claude', 'bad-response')

  const assumeClaude = options.assumeClaude === true
  const collected: QuotaWindowItem[] = []
  let plan: string | undefined = extractPlanFromRecord(root)

  const recordPlan = (obj: Record<string, unknown> | null | undefined): void => {
    if (!plan) plan = extractPlanFromRecord(obj)
  }

  const pushWindow = (win: unknown, fallbackId = '', groupHint = ''): void => {
    const normalized = normalizeClaudeWindow(win, fallbackId, groupHint)
    if (normalized) collected.push(normalized)
  }

  const collectFromQuotaBlock = (block: Record<string, unknown>, groupHint = ''): void => {
    recordPlan(block)
    for (const w of asRecordList(block.windows)) pushWindow(w, '', groupHint)
    for (const w of asRecordList(block.usage_windows)) pushWindow(w, '', groupHint)
    for (const w of asRecordList(block.budget)) pushWindow(w, '', groupHint)
    for (const pool of asRecordList(block.pools)) {
      const poolGroup = typeof pool.name === 'string' && pool.name.trim() !== '' ? pool.name.trim() : groupHint
      for (const w of asRecordList(pool.windows)) pushWindow(w, '', poolGroup)
      for (const model of asRecordList(pool.models)) {
        const modelGroup = typeof model.name === 'string' && model.name.trim() !== ''
          ? model.name.trim()
          : (typeof model.id === 'string' && model.id.trim() !== '' ? model.id.trim() : poolGroup)
        for (const w of asRecordList(model.windows)) pushWindow(w, '', modelGroup)
      }
    }
    if (asRecord(block.five_hour)) pushWindow(block.five_hour, 'five-hour', groupHint)
    if (asRecord(block.seven_day)) pushWindow(block.seven_day, 'weekly', groupHint)
    if (asRecord(block.seven_day_sonnet)) pushWindow(block.seven_day_sonnet, 'weekly', 'Sonnet')
    if (asRecord(block.seven_day_opus)) pushWindow(block.seven_day_opus, 'weekly', 'Opus')
  }

  const collectFromContainer = (container: Record<string, unknown>, isClaudeScoped: boolean): void => {
    // 1. Direct nested claude / quota blocks
    const claudeObj = asRecord(container.claude)
    if (claudeObj) {
      collectFromQuotaBlock(claudeObj)
    }
    const quotaObj = asRecord(container.quota)
    if (quotaObj && (isClaudeScoped || isClaudeQuotaOwner(container) || isClaudeQuotaOwner(quotaObj))) {
      collectFromQuotaBlock(quotaObj)
    }

    // 2. accounts / providers arrays or keyed maps
    for (const field of ['accounts', 'providers']) {
      const rawField = container[field]
      if (Array.isArray(rawField)) {
        for (const entry of asRecordList(rawField)) {
          if (isClaudeScoped || isClaudeQuotaOwner(entry)) {
            collectFromQuotaBlock(entry)
          }
        }
      } else {
        const mapObj = asRecord(rawField)
        if (mapObj) {
          for (const [k, v] of Object.entries(mapObj)) {
            const entry = asRecord(v)
            if (entry && (isClaudeScoped || isClaudeQuotaOwner(entry, k))) {
              collectFromQuotaBlock(entry)
            }
          }
        }
      }
    }

    // 3. machines array
    for (const machine of asRecordList(container.machines)) {
      collectFromContainer(machine, isClaudeScoped)
    }

    // 4. Direct windows / usage_windows / budget / pools / five_hour / seven_day
    if (isClaudeScoped || isClaudeQuotaOwner(container)) {
      collectFromQuotaBlock(container)
    } else {
      for (const w of [...asRecordList(container.windows), ...asRecordList(container.usage_windows)]) {
        if (isClaudeQuotaOwner(w)) pushWindow(w)
      }
    }
  }

  collectFromContainer(root, assumeClaude)

  if (collected.length === 0) {
    return unavailable('claude', 'unavailable')
  }

  // Deduplicate by (group, id), keeping the most constrained window
  const deduped = new Map<string, QuotaWindowItem>()
  for (const win of collected) {
    const key = `${win.group || ''}::${win.id}`
    const existing = deduped.get(key)
    if (!existing || win.remainingPercent < existing.remainingPercent) {
      deduped.set(key, win)
    }
  }

  const rankWindow = (w: QuotaWindowItem): number => {
    const groupOffset = w.group ? 10 : 0
    if (w.id === 'five-hour' || w.windowDurationMins === 300) return groupOffset + 0
    if (w.id === 'weekly' || w.windowDurationMins === 10080) return groupOffset + 1
    if (w.id === 'daily' || w.windowDurationMins === 1440) return groupOffset + 2
    return groupOffset + 5
  }

  const windows = [...deduped.values()].sort((a, b) => rankWindow(a) - rankWindow(b))

  return {
    available: true,
    provider: 'claude',
    kind: 'windows',
    ...(plan ? { plan } : {}),
    windows,
  }
}

const MAX_CLAUDE_CACHE_BYTES = 64 * 1024
const CLAUDE_TOKEN_LEAK_RE = /(?:token|bearer\s+[A-Za-z0-9._-]{8,}|sk-ant-[A-Za-z0-9_-]{8,}|anthropic[_-]?api[_-]?key)/iu
const CLAUDE_VM_EXEC_ARGS = ['exec', 'claude-vm', 'su', '-', 'dev', '-c', '/home/dev/.local/bin/claude-quota-fetch.sh']

let lastClaudeRefreshAt = 0
let inFlightClaudeRefresh: Promise<ClaudeQuotaRefreshResult> | null = null

export function resetClaudeRefreshCooldown(): void {
  lastClaudeRefreshAt = 0
  inFlightClaudeRefresh = null
}

export function resolveClaudeQuotaCachePath(overridePath?: string | null): string | null {
  if (overridePath === null) return null
  if (typeof overridePath === 'string' && overridePath.trim() !== '') return overridePath.trim()
  const fromEnv = process.env.DSH_PERSONA_CLAUDE_QUOTA_CACHE_FILE
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv.trim()
  return CLAUDE_QUOTA_CACHE_FILE
}

function normalizeTimestampMs(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value < 1e12 ? Math.round(value * 1000) : Math.round(value)
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Date.parse(value.trim())
    if (!Number.isNaN(parsed) && parsed > 0) return parsed
  }
  return undefined
}

function hasForbiddenClaudeSecretContent(rawText: string): boolean {
  return CLAUDE_TOKEN_LEAK_RE.test(rawText)
}

function pickSanitizedClaudeCachePayload(
  obj: Record<string, unknown>,
  parsed: ProviderQuotaResult,
  updatedAt: number,
): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {
    ok: true,
    source: 'VM',
    updatedAt,
  }
  if (parsed.plan) {
    sanitized.plan = parsed.plan
  }
  const windowKeys = ['five_hour', 'seven_day', 'seven_day_sonnet', 'seven_day_opus'] as const
  for (const key of windowKeys) {
    const winObj = asRecord(obj[key])
    if (winObj) {
      const cleanWin: Record<string, unknown> = {}
      for (const field of [
        'utilization',
        'used_percent',
        'usedPercent',
        'used_percentage',
        'used_ratio',
        'usedRatio',
        'remaining_percent',
        'remainingPercent',
        'remaining_fraction',
        'remaining_ratio',
        'resets_at',
        'resetsAt',
        'reset_at',
        'reset_time',
        'window_minutes',
        'windowDurationMins',
      ]) {
        if (winObj[field] !== undefined) {
          cleanWin[field] = winObj[field]
        }
      }
      if (Object.keys(cleanWin).length > 0) {
        sanitized[key] = cleanWin
      }
    }
  }
  if (
    !sanitized.five_hour &&
    !sanitized.seven_day &&
    !sanitized.seven_day_sonnet &&
    !sanitized.seven_day_opus &&
    Array.isArray(parsed.windows) &&
    parsed.windows.length > 0
  ) {
    sanitized.windows = parsed.windows
  }
  return sanitized
}

export function validateSanitizedClaudeQuotaPayload(
  rawText: string,
): { ok: true; raw: Record<string, unknown>; parsed: ProviderQuotaResult } | { ok: false; reason: string; error: string } {
  if (typeof rawText !== 'string') {
    return { ok: false, reason: 'bad-response', error: 'Claude 额度脚本返回内容非文本' }
  }
  const trimmed = rawText.trim()
  if (!trimmed || Buffer.byteLength(trimmed, 'utf8') > MAX_CLAUDE_CACHE_BYTES) {
    return { ok: false, reason: 'bad-response', error: 'Claude 额度返回为空或超出大小限制' }
  }
  if (hasForbiddenClaudeSecretContent(trimmed)) {
    return { ok: false, reason: 'bad-response', error: '安全拦截：拒绝包含敏感凭据字样的异常输出' }
  }
  let decoded: unknown
  try {
    decoded = JSON.parse(trimmed)
  } catch {
    return { ok: false, reason: 'bad-response', error: 'Claude 额度返回非合法 JSON' }
  }
  const obj = asRecord(decoded)
  if (!obj || obj.ok !== true) {
    return { ok: false, reason: 'bad-response', error: 'Claude 额度 JSON 缺少 ok: true 标记' }
  }
  const parsed = parsePersonaClaudeQuota(obj, { assumeClaude: true })
  if (!parsed.available || !Array.isArray(parsed.windows) || parsed.windows.length === 0) {
    return { ok: false, reason: 'bad-response', error: 'Claude 额度 JSON 未包含有效窗口数据' }
  }
  return { ok: true, raw: obj, parsed }
}

export async function readClaudeQuotaCache(
  options: { cachePath?: string | null } = {},
): Promise<ProviderQuotaResult | null> {
  const filePath = resolveClaudeQuotaCachePath(options.cachePath)
  if (!filePath) return null
  try {
    const rawText = await readFile(filePath, 'utf8')
    const checked = validateSanitizedClaudeQuotaPayload(rawText)
    if (!checked.ok) {
      logWarn('quotas.claudeCache', 'Ignored invalid local Claude quota cache', {
        reason: checked.reason,
      })
      return null
    }
    let updatedAt =
      normalizeTimestampMs(checked.raw.updatedAt) ??
      normalizeTimestampMs(checked.raw.fetched_at) ??
      normalizeTimestampMs(checked.raw.fetchedAt) ??
      normalizeTimestampMs(checked.raw.timestamp)
    if (updatedAt === undefined) {
      try {
        const info = await stat(filePath)
        if (Number.isFinite(info.mtimeMs) && info.mtimeMs > 0) {
          updatedAt = Math.round(info.mtimeMs)
        }
      } catch {}
    }
    const rawSource = typeof checked.raw.source === 'string' && checked.raw.source.trim() !== ''
      ? checked.raw.source.trim().slice(0, 16)
      : 'VM'
    return {
      ...checked.parsed,
      source: rawSource,
      ...(updatedAt !== undefined ? { updatedAt } : {}),
    }
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? (err as { code?: unknown }).code : undefined
    if (code !== 'ENOENT') {
      logWarn('quotas.claudeCache', 'Failed to read local Claude quota cache', {
        code: extractErrorCode(err),
      })
    }
    return null
  }
}

async function writeClaudeQuotaCacheAtomic(filePath: string, payload: Record<string, unknown>): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 })
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
  const serialized = `${JSON.stringify(payload, null, 2)}\n`
  try {
    await writeFile(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 })
    try {
      await chmod(tmpPath, 0o600)
    } catch {}
    await rename(tmpPath, filePath)
    try {
      await chmod(filePath, 0o600)
    } catch {}
  } catch (err) {
    try {
      await unlink(tmpPath)
    } catch {}
    throw err
  }
}

export interface ReadClaudeQuotaOptions {
  config?: PersonaConfig
  readConfig?: () => Promise<PersonaConfig>
  fetchImpl?: typeof fetch
  timeoutMs?: number
  cachePath?: string | null
}

export async function readClaudeQuota(options: ReadClaudeQuotaOptions = {}): Promise<ProviderQuotaResult> {
  // 严格红线：常规 readClaudeQuota 绝不调用 pvm exec 或触发任何 Claude 远端请求
  const fallbackFromCache = async (reason: string): Promise<ProviderQuotaResult> => {
    const cached = await readClaudeQuotaCache({ cachePath: options.cachePath })
    if (cached && cached.available) return cached
    return unavailable('claude', reason)
  }

  const cfg = options.config || await (options.readConfig || readLocalPersonaConfig)()
  if (cfg.remoteBlocked) return fallbackFromCache('unreachable')
  if (!cfg.token) return fallbackFromCache('not-configured')

  const fetchImpl = options.fetchImpl ?? fetch
  const timeoutMs = typeof options.timeoutMs === 'number' && options.timeoutMs > 0
    ? options.timeoutMs
    : BALANCE_FETCH_TIMEOUT_MS
  const headers = {
    ...personaHeaders,
    authorization: `Bearer ${cfg.token}`,
    accept: 'application/json',
  }

  let sawTimeout = false
  let sawReachable = false

  async function getHubJson(apiPath: string): Promise<Record<string, unknown> | null> {
    try {
      const res = await fetchImpl(`${cfg.baseUrl}/api/v1${apiPath}`, {
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      })
      sawReachable = true
      if (!res.ok) return null
      return asRecord(await res.json())
    } catch (err) {
      const errName = err && typeof err === 'object' && 'name' in err ? (err as { name?: unknown }).name : undefined
      if (errName === 'TimeoutError') sawTimeout = true
      return null
    }
  }

  // 1. Primary: Persona Hub aggregated /api/v1/usage (zero external calls)
  const usageBody = await getHubJson('/usage')
  if (usageBody) {
    const parsed = parsePersonaClaudeQuota(usageBody)
    if (parsed.available) return parsed
  }

  // 2. Fallback: online machines (prioritizing claude-named machines like claude-vm)
  const machinesBody = await getHubJson('/machines')
  const onlineMachines = asRecordList(machinesBody?.machines)
    .filter((m) => m.online === true && typeof m.id === 'string' && m.id && m.id !== '.' && m.id !== '..')
    .sort((a, b) => {
      const aClaude = /claude/iu.test(`${a.id ?? ''} ${a.name ?? ''}`) ? 0 : 1
      const bClaude = /claude/iu.test(`${b.id ?? ''} ${b.name ?? ''}`) ? 0 : 1
      return aClaude - bClaude
    })
    .slice(0, 8)

  for (const machine of onlineMachines) {
    const machineId = encodeURIComponent(String(machine.id))
    const machineUsage = await getHubJson(`/machines/${machineId}/usage`)
    if (machineUsage) {
      const parsed = parsePersonaClaudeQuota(machineUsage)
      if (parsed.available) return parsed
    }

    const catalog = await getHubJson(`/machines/${machineId}/launchers`)
    const claudeLaunchers = asRecordList(catalog?.launchers)
      .map((item) => ({
        name: typeof item.name === 'string' ? item.name.trim() : '',
        agent: typeof item.agent === 'string' ? item.agent.trim() : '',
      }))
      .filter((item) =>
        item.name &&
        /^[\w][\w.:-]{0,127}$/u.test(item.name) &&
        classifySource({ agent: item.agent, launcher: item.name }, { autoDiscover: false }) === 'claude',
      )
      .slice(0, 4)

    for (const launcher of claudeLaunchers) {
      const quotaBody = await getHubJson(
        `/launchers/${encodeURIComponent(launcher.name)}/quota?machine=${machineId}`,
      )
      if (quotaBody) {
        const parsed = parsePersonaClaudeQuota(quotaBody, { assumeClaude: true })
        if (parsed.available) return parsed
      }
    }
  }

  // 3. Fallback: local sanitized cache file (~/.cache/dsh-persona-panel/claude-quota.json)
  if (sawTimeout && !sawReachable) return fallbackFromCache('timeout')
  if (!sawReachable) return fallbackFromCache('unreachable')
  return fallbackFromCache('unavailable')
}

export interface RefreshClaudeQuotaOptions {
  cachePath?: string | null
  now?: number
  cooldownMs?: number
  timeoutMs?: number
  pvmPath?: string
  runCommandImpl?: (command: string, args: string[], timeoutMs?: number) => Promise<CommandRunResult>
}

function decorateClaudeQuota(base: ProviderQuotaResult): ProviderQuotaResult {
  return {
    ...base,
    id: 'claude',
    provider: 'claude',
    label: 'Claude',
    accentColor: '#f97316',
    builtin: true,
    kind: base.kind || 'windows',
  }
}

export async function refreshClaudeQuota(
  options: RefreshClaudeQuotaOptions = {},
): Promise<ClaudeQuotaRefreshResult> {
  const now = typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now()
  const cooldownMs = typeof options.cooldownMs === 'number' && options.cooldownMs >= 0
    ? options.cooldownMs
    : CLAUDE_QUOTA_REFRESH_COOLDOWN_MS
  const timeoutMs = typeof options.timeoutMs === 'number' && options.timeoutMs > 0
    ? options.timeoutMs
    : CLAUDE_QUOTA_FETCH_TIMEOUT_MS
  const cachePath = resolveClaudeQuotaCachePath(options.cachePath)

  // 冷却期内直接返回缓存 + cooldownRemainingSec，绝不执行 pvm exec
  if (lastClaudeRefreshAt > 0 && now >= lastClaudeRefreshAt && now - lastClaudeRefreshAt < cooldownMs) {
    const cooldownRemainingSec = Math.max(1, Math.ceil((cooldownMs - (now - lastClaudeRefreshAt)) / 1000))
    const cached = await readClaudeQuotaCache({ cachePath })
    return {
      ok: true,
      cached: true,
      cooldownRemainingSec,
      quota: decorateClaudeQuota(cached ?? unavailable('claude', 'cooldown')),
      ...(cached?.updatedAt !== undefined ? { updatedAt: cached.updatedAt } : {}),
    }
  }

  // 防并发双击穿透
  const isDefaultCall = options.runCommandImpl === undefined && options.cachePath === undefined && options.now === undefined
  if (isDefaultCall && inFlightClaudeRefresh !== null) {
    return inFlightClaudeRefresh
  }

  const run = (async (): Promise<ClaudeQuotaRefreshResult> => {
    const pvmExecutable = options.pvmPath || path.join(homedir(), '.local', 'bin', 'pvm')
    const runner = options.runCommandImpl ?? runLocalCommand
    const cmdRes = await runner(pvmExecutable, [...CLAUDE_VM_EXEC_ARGS], timeoutMs)

    if (!cmdRes.ok || !cmdRes.stdout || cmdRes.stdout.trim() === '') {
      const reason = cmdRes.reason || 'command-failed'
      const cached = await readClaudeQuotaCache({ cachePath })
      logWarn('quotas.claudeRefresh', 'Manual Claude quota refresh command failed', { reason })
      return {
        ok: false,
        cached: Boolean(cached),
        reason,
        error: reason === 'timeout' ? '刷新超时，请稍后重试' : 'VM 离线或脚本执行失败',
        quota: decorateClaudeQuota(cached ?? unavailable('claude', reason)),
        ...(cached?.updatedAt !== undefined ? { updatedAt: cached.updatedAt } : {}),
      }
    }

    const checked = validateSanitizedClaudeQuotaPayload(cmdRes.stdout)
    if (!checked.ok) {
      const cached = await readClaudeQuotaCache({ cachePath })
      logWarn('quotas.claudeRefresh', 'Rejected unsanitized or malformed Claude quota payload', {
        reason: checked.reason,
      })
      return {
        ok: false,
        cached: Boolean(cached),
        reason: checked.reason,
        error: checked.error,
        quota: decorateClaudeQuota(cached ?? unavailable('claude', checked.reason)),
        ...(cached?.updatedAt !== undefined ? { updatedAt: cached.updatedAt } : {}),
      }
    }

    const sanitizedPayload = pickSanitizedClaudeCachePayload(checked.raw, checked.parsed, now)
    if (cachePath) {
      await writeClaudeQuotaCacheAtomic(cachePath, sanitizedPayload)
    }

    lastClaudeRefreshAt = now
    clearQuotasCache()

    const updatedQuota = decorateClaudeQuota({
      ...checked.parsed,
      source: 'VM',
      updatedAt: now,
    })

    return {
      ok: true,
      cached: false,
      updatedAt: now,
      quota: updatedQuota,
    }
  })()

  if (isDefaultCall) {
    inFlightClaudeRefresh = run
  }
  try {
    return await run
  } finally {
    if (isDefaultCall && inFlightClaudeRefresh === run) {
      inFlightClaudeRefresh = null
    }
  }
}

function resolveLocalCommand(command: string): string | null {
  if (path.isAbsolute(command)) {
    try {
      accessSync(command, fsConstants.X_OK)
      return command
    } catch {
      return null
    }
  }
  const candidates = [
    ...(process.env.PATH ?? '')
      .split(path.delimiter)
      .filter(Boolean)
      .map((entry) => path.join(entry, command)),
    path.join(homedir(), '.local', 'bin', command),
    path.join(homedir(), 'bin', command),
    '/opt/homebrew/bin/' + command,
    '/usr/local/bin/' + command,
    '/usr/bin/' + command,
  ]
  for (const candidate of new Set(candidates)) {
    try {
      accessSync(candidate, fsConstants.X_OK)
      return candidate
    } catch {}
  }
  return null
}

function runLocalCommand(command: string, args: string[], timeoutMs = CLI_TIMEOUT_MS): Promise<CommandRunResult> {
  const executable = resolveLocalCommand(command)
  if (executable === null) {
    return Promise.resolve({ ok: false, reason: 'not-installed', stdout: '', stderr: '' })
  }
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(executable, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    } catch {
      resolve({ ok: false, reason: 'not-installed', stdout: '', stderr: '' })
      return
    }
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = (value: CommandRunResult): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => {
      try { child.kill('SIGTERM') } catch {}
      finish({ ok: false, reason: 'timeout', stdout, stderr })
    }, timeoutMs)
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => { stdout += chunk })
    child.stderr.on('data', (chunk: string) => { stderr += chunk })
    child.on('error', (err: NodeJS.ErrnoException) => finish({
      ok: false,
      reason: err?.code === 'ENOENT' ? 'not-installed' : 'unreachable',
      stdout,
      stderr,
    }))
    child.on('close', (code) => finish({
      ok: code === 0,
      reason: code === 0 ? undefined : 'command-failed',
      stdout,
      stderr,
    }))
  })
}

async function resolveSecretFromEnvRef(ctx: QuotaHostContextLike | null, envName: string): Promise<string | null> {
  if (!envName || !ENV_NAME_RE.test(envName)) return null
  try {
    const credentials = ctx?.get?.('credentials') as { resolve?(name: string): Promise<unknown> } | undefined
    if (typeof credentials?.resolve === 'function') {
      const resolved = await credentials.resolve(envName)
      const secret = typeof resolved === 'string'
        ? resolved
        : (resolved && typeof resolved === 'object' ? (resolved as { value?: unknown }).value : undefined)
      if (typeof secret === 'string' && secret.trim() !== '') {
        return secret.trim()
      }
    }
  } catch {}
  const fromEnv = process.env[envName]
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') {
    return fromEnv.trim()
  }
  return null
}

export async function resolveDeepSeekKeys(ctx: QuotaHostContextLike | null | undefined): Promise<string[]> {
  const preferred: string[] = []
  const fallback: string[] = []
  const pushUnique = (list: string[], value: unknown): void => {
    if (typeof value !== 'string') return
    const trimmed = value.trim()
    if (trimmed !== '' && !preferred.includes(trimmed) && !fallback.includes(trimmed)) {
      list.push(trimmed)
    }
  }
  let credentials: { resolve?(name: string): Promise<unknown> } | null = null
  try {
    credentials = (ctx?.get?.('credentials') as { resolve?(name: string): Promise<unknown> } | undefined) ?? null
  } catch {}

  try {
    const settings = ctx?.get?.('settings') as { describe?(): unknown } | undefined
    const rows = typeof settings?.describe === 'function' ? settings.describe() : []
    for (const row of Array.isArray(rows) ? (rows as Record<string, unknown>[]) : []) {
      const ref = row?.apiKeyEnv
      if (typeof ref !== 'string' || ref === '') continue
      if (typeof credentials?.resolve !== 'function') continue
      try {
        const resolved = await credentials.resolve(ref)
        const secret = typeof resolved === 'string'
          ? resolved
          : (resolved && typeof resolved === 'object' ? (resolved as { value?: unknown }).value : undefined)
        const hint = `${row?.id ?? ''} ${row?.name ?? ''} ${row?.provider ?? ''} ${row?.baseUrl ?? ''} ${ref}`.toLowerCase()
        pushUnique(hint.includes('deepseek') ? preferred : fallback, secret)
      } catch {}
    }
  } catch {}

  try {
    if (typeof credentials?.resolve === 'function') {
      const direct = await credentials.resolve('DEEPSEEK_API_KEY')
      const secret = typeof direct === 'string'
        ? direct
        : (direct && typeof direct === 'object' ? (direct as { value?: unknown }).value : undefined)
      pushUnique(preferred, secret)
    }
  } catch {}

  pushUnique(preferred, process.env.DEEPSEEK_API_KEY)
  return [...preferred, ...fallback]
}

async function readDshBalance(
  ctx: QuotaHostContextLike | null,
  fetchImpl: typeof fetch = fetch,
): Promise<ProviderQuotaResult> {
  try {
    const account = ctx?.get?.('deepseekAccount') as { getBalance?(opts: Record<string, unknown>): Promise<unknown> } | undefined
    if (typeof account?.getBalance === 'function') {
      const parsed = parseAccountBalance(
        await account.getBalance({
          version: '1.1.2',
          locale: 'zh-CN',
          timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
        }),
      )
      if (parsed !== null) return parsed
    }
  } catch {}

  try {
    const keys = await resolveDeepSeekKeys(ctx)
    if (keys.length === 0) return unavailable('dsh', 'not-configured')
    let lastReason = 'unavailable'
    for (const key of keys) {
      const res = await fetchImpl('https://api.deepseek.com/user/balance', {
        headers: {
          authorization: `Bearer ${key}`,
          accept: 'application/json',
        },
        signal: AbortSignal.timeout(BALANCE_FETCH_TIMEOUT_MS),
      })
      if (res.ok) return parsePlatformBalance(await res.json())
      lastReason = `http-${res.status}`
    }
    return unavailable('dsh', lastReason)
  } catch (err) {
    const errName = err && typeof err === 'object' && 'name' in err ? (err as { name?: unknown }).name : undefined
    return unavailable('dsh', errName === 'TimeoutError' ? 'timeout' : 'unreachable')
  }
}

function readCodexQuota(): Promise<ProviderQuotaResult> {
  const executable = resolveLocalCommand('codex')
  if (executable === null) return Promise.resolve(unavailable('codex', 'not-installed'))
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(executable, ['app-server', '--stdio'], { stdio: ['pipe', 'pipe', 'ignore'] })
    } catch {
      resolve(unavailable('codex', 'not-installed'))
      return
    }
    let buffer = ''
    let settled = false
    const finish = (value: ProviderQuotaResult): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try { child.kill('SIGTERM') } catch {}
      resolve(value)
    }
    const timer = setTimeout(() => finish(unavailable('codex', 'timeout')), CLI_TIMEOUT_MS)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk
      let newline: number
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        let msg: { id?: unknown; error?: unknown; result?: unknown }
        try { msg = JSON.parse(line) as { id?: unknown; error?: unknown; result?: unknown } } catch { continue }
        if (msg?.id === 2) {
          if (msg.error !== undefined) finish(unavailable('codex', 'unavailable'))
          else finish(parseCodexRateLimits(msg.result))
          return
        }
      }
    })
    child.on('error', (err: NodeJS.ErrnoException) =>
      finish(unavailable('codex', err?.code === 'ENOENT' ? 'not-installed' : 'unreachable')),
    )
    child.stdin.on('error', () => {})
    try {
      child.stdin.write(
        `${JSON.stringify({
          id: 1,
          method: 'initialize',
          params: {
            clientInfo: { name: 'dsh-persona-panel', version: PLUGIN_VERSION },
            capabilities: { experimentalApi: true },
          },
        })}\n`,
      )
      child.stdin.write('{"method":"initialized","params":{}}\n')
      child.stdin.write(
        `${JSON.stringify({
          id: 2,
          method: 'account/rateLimits/read',
          params: {},
        })}\n`,
      )
    } catch {
      finish(unavailable('codex', 'unreachable'))
    }
  })
}

export async function readAntigravityQuota(
  runCommandImpl: (command: string, args: string[], timeoutMs?: number) => Promise<CommandRunResult> = runLocalCommand,
): Promise<ProviderQuotaResult> {
  const jsonResult = await runCommandImpl('agy', ['usage', '--json'])
  if (jsonResult.reason === 'not-installed') {
    return unavailable('antigravity', 'not-installed')
  }
  if (jsonResult.stdout && jsonResult.stdout.trim() !== '') {
    const parsedJson = parseAntigravityUsage(jsonResult.stdout)
    if (parsedJson.available) return parsedJson
  }

  const tsvResult = await runCommandImpl('agy', ['usage'])
  if (!tsvResult.ok && tsvResult.stdout.trim() === '') {
    return unavailable('antigravity', tsvResult.reason || jsonResult.reason || 'unavailable')
  }
  const parsedTsv = parseAntigravityUsage(tsvResult.stdout)
  return parsedTsv.available
    ? parsedTsv
    : unavailable('antigravity', parsedTsv.reason ?? tsvResult.reason ?? jsonResult.reason ?? 'unavailable')
}

async function readCustomHttpProvider(
  def: CustomHttpQuotaProviderConfig,
  ctx: QuotaHostContextLike | null,
  helpers: QuotaReadHelpers = {},
): Promise<ProviderQuotaResult> {
  const fetchImpl = helpers.fetchImpl ?? fetch
  const headers: Record<string, string> = { accept: 'application/json' }
  if (def.apiKeyEnv) {
    const secret = await resolveSecretFromEnvRef(ctx, def.apiKeyEnv)
    if (!secret) {
      return unavailable(def.id, 'not-configured')
    }
    const headerName = def.authHeader || 'Authorization'
    headers[headerName] = headerName.toLowerCase() === 'authorization' ? `Bearer ${secret}` : secret
  }

  try {
    const res = await fetchImpl(def.url, {
      method: def.method || 'GET',
      headers,
      signal: AbortSignal.timeout(BALANCE_FETCH_TIMEOUT_MS),
    })
    if (!res.ok) {
      return unavailable(def.id, `http-${res.status}`)
    }
    const body = await res.json()
    const rawPrimary = extractSafeJsonPath(body, def.valuePath)
    const primaryNum = Number(rawPrimary)
    if (rawPrimary === null || rawPrimary === undefined || rawPrimary === '' || !Number.isFinite(primaryNum)) {
      return unavailable(def.id, 'bad-response')
    }

    let secondaryNum: number | null = null
    if (def.secondaryValuePath) {
      const rawSec = extractSafeJsonPath(body, def.secondaryValuePath)
      const secCandidate = Number(rawSec)
      if (rawSec !== null && rawSec !== undefined && rawSec !== '' && Number.isFinite(secCandidate)) {
        secondaryNum = round2(secCandidate)
      }
    }

    const mode = def.displayMode || 'metric'
    if (mode === 'money') {
      return {
        available: true,
        provider: def.id,
        kind: 'money',
        currency: def.currency || 'USD',
        total: round2(primaryNum),
        ...(secondaryNum !== null ? { secondaryValue: secondaryNum } : {}),
        ...(def.unit ? { unit: def.unit } : {}),
      }
    }
    if (mode === 'percent') {
      const pct = primaryNum >= 0 && primaryNum <= 1 && !Number.isInteger(primaryNum)
        ? Math.round(primaryNum * 100)
        : Math.min(100, Math.max(0, Math.round(primaryNum)))
      return {
        available: true,
        provider: def.id,
        kind: 'percent',
        remainingPercent: pct,
        value: round2(primaryNum),
        ...(secondaryNum !== null ? { secondaryValue: secondaryNum } : {}),
        ...(def.unit ? { unit: def.unit } : {}),
      }
    }
    return {
      available: true,
      provider: def.id,
      kind: 'metric',
      value: round2(primaryNum),
      ...(secondaryNum !== null ? { secondaryValue: secondaryNum } : {}),
      ...(def.unit ? { unit: def.unit } : {}),
    }
  } catch (err) {
    const errName = err && typeof err === 'object' && 'name' in err ? (err as { name?: unknown }).name : undefined
    return unavailable(def.id, errName === 'TimeoutError' ? 'timeout' : 'unreachable')
  }
}

function createBuiltinDefinitions(): InternalQuotaProviderEntry[] {
  return [
    {
      id: 'antigravity',
      label: 'Google Antigravity',
      accentColor: '#5eead4',
      kind: 'windows',
      order: 10,
      builtin: true,
      read: (_ctx, helpers = {}) =>
        typeof helpers.readAntigravity === 'function' ? helpers.readAntigravity() : readAntigravityQuota(),
    },
    {
      id: 'codex',
      label: 'OpenAI Codex',
      accentColor: '#a78bfa',
      kind: 'windows',
      order: 20,
      builtin: true,
      read: (_ctx, helpers = {}) =>
        typeof helpers.readCodex === 'function' ? helpers.readCodex() : readCodexQuota(),
    },
    {
      id: 'claude',
      label: 'Claude',
      accentColor: '#f97316',
      kind: 'windows',
      order: 22,
      builtin: true,
      read: (_ctx, helpers = {}) =>
        typeof helpers.readClaude === 'function'
          ? helpers.readClaude()
          : readClaudeQuota({
              fetchImpl: helpers.fetchImpl ?? fetch,
              readConfig: helpers.readPersonaConfig ?? undefined,
            }),
    },
    {
      id: 'dsh',
      label: 'DeepSeek API',
      accentColor: '#60a5fa',
      kind: 'money',
      order: 30,
      builtin: true,
      read: (ctx, helpers = {}) =>
        typeof helpers.readDsh === 'function' ? helpers.readDsh() : readDshBalance(ctx, helpers.fetchImpl ?? fetch),
    },
  ]
}

function resolveDefaultConfigPath(overridePath?: string | null): string | null {
  if (overridePath === null) return null
  if (typeof overridePath === 'string' && overridePath.trim() !== '') return overridePath
  if (typeof process.env.DSH_PERSONA_QUOTA_PROVIDERS_FILE === 'string' && process.env.DSH_PERSONA_QUOTA_PROVIDERS_FILE.trim() !== '') {
    return process.env.DSH_PERSONA_QUOTA_PROVIDERS_FILE.trim()
  }
  return QUOTA_PROVIDERS_FILE
}

function defaultPersistedConfig(): PersistedQuotaProvidersConfig {
  return {
    version: 1,
    erasedIds: [],
    hideUnavailable: false,
    customProviders: [],
  }
}

export async function loadQuotaProvidersConfig(
  options: { configPath?: string | null } = {},
): Promise<PersistedQuotaProvidersConfig> {
  const filePath = resolveDefaultConfigPath(options.configPath)
  if (!filePath) return defaultPersistedConfig()
  try {
    const raw = await readFile(filePath, 'utf8')
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return defaultPersistedConfig()
    }
    const erasedIds = Array.isArray(parsed.erasedIds)
      ? [...new Set(parsed.erasedIds.filter((id): id is string => validateProviderId(id)).map((id) => id.trim().toLowerCase()))]
      : []
    const hideUnavailable = parsed.hideUnavailable === true
    const customProviders: CustomHttpQuotaProviderConfig[] = []
    const seen = new Set<string>()
    for (const item of Array.isArray(parsed.customProviders) ? parsed.customProviders : []) {
      const checked = validateCustomHttpProvider(item)
      if (checked.ok && !seen.has(checked.provider.id)) {
        seen.add(checked.provider.id)
        customProviders.push(checked.provider)
      }
    }
    return {
      version: 1,
      erasedIds,
      hideUnavailable,
      customProviders,
    }
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? (err as { code?: unknown }).code : undefined
    if (code !== 'ENOENT') {
      logWarn('quotas.config', 'Failed to read quota-providers.json, using defaults', {
        code: extractErrorCode(err),
      })
    }
    return defaultPersistedConfig()
  }
}

export async function saveQuotaProvidersConfig(
  config: Partial<PersistedQuotaProvidersConfig> | null | undefined,
  options: { configPath?: string | null } = {},
): Promise<void> {
  const filePath = resolveDefaultConfigPath(options.configPath)
  if (!filePath) return
  const payload: PersistedQuotaProvidersConfig = {
    version: 1,
    erasedIds: Array.isArray(config?.erasedIds) ? [...new Set(config.erasedIds)] : [],
    hideUnavailable: config?.hideUnavailable === true,
    customProviders: Array.isArray(config?.customProviders) ? config.customProviders : [],
  }
  await mkdir(path.dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  await rename(tmpPath, filePath)
}

function toPublicProviderMeta(def: InternalQuotaProviderEntry): QuotaProviderDef {
  return {
    id: def.id,
    label: def.label,
    accentColor: def.accentColor,
    kind: def.kind,
    order: def.order,
    builtin: Boolean(def.builtin),
    ...(def.customConfig
      ? {
          custom: true,
          displayMode: def.customConfig.displayMode,
          url: def.customConfig.url,
          method: def.customConfig.method,
          apiKeyEnv: def.customConfig.apiKeyEnv || '',
          authHeader: def.customConfig.authHeader || 'Authorization',
          valuePath: def.customConfig.valuePath,
          secondaryValuePath: def.customConfig.secondaryValuePath || '',
          currency: def.customConfig.currency || '',
          unit: def.customConfig.unit || '',
        }
      : {}),
  }
}

export function createQuotaRegistry(options: { onChange?: () => void } = {}): QuotaRegistry {
  const builtins = new Map<string, InternalQuotaProviderEntry>()
  for (const def of createBuiltinDefinitions()) {
    builtins.set(def.id, def)
  }

  const programmatic = new Map<string, InternalQuotaProviderEntry>()
  const memoryErased = new Set<string>()
  let memoryHideUnavailable = false
  let customCounter = 100
  const onChange = typeof options.onChange === 'function' ? options.onChange : clearQuotasCache

  function addQuotaProvider(definition: unknown): QuotaProviderDef {
    if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
      throw new Error('Quota provider definition must be an object')
    }
    const def = definition as Record<string, unknown>
    const id = typeof def.id === 'string' ? def.id.trim().toLowerCase() : ''
    if (!validateProviderId(id)) {
      throw new Error(`Invalid quota provider id: ${String(def.id)}`)
    }
    const label = typeof def.label === 'string' && def.label.trim() !== '' ? def.label.trim() : id
    if (typeof def.read !== 'function') {
      throw new Error(`Quota provider "${id}" must provide a read(ctx, helpers) function`)
    }
    const existingBuiltin = builtins.get(id)
    const entry: InternalQuotaProviderEntry = {
      id,
      label,
      accentColor: normalizeAccentColor(def.accentColor, existingBuiltin?.accentColor ?? DEFAULT_CUSTOM_ACCENT),
      kind: typeof def.kind === 'string' && def.kind.trim() !== '' ? def.kind.trim() : 'metric',
      order: finiteNumber(def.order) ?? existingBuiltin?.order ?? ++customCounter,
      builtin: def.builtin === true || Boolean(existingBuiltin),
      read: def.read as InternalQuotaProviderEntry['read'],
    }
    programmatic.set(id, entry)
    memoryErased.delete(id)
    onChange()
    return toPublicProviderMeta(entry)
  }

  function eraseQuotaProvider(id: unknown): boolean {
    const normalized = typeof id === 'string' ? id.trim().toLowerCase() : ''
    if (!validateProviderId(normalized)) {
      return false
    }
    let changed = false
    if (programmatic.delete(normalized)) {
      changed = true
    }
    if (builtins.has(normalized) && !memoryErased.has(normalized)) {
      memoryErased.add(normalized)
      changed = true
    }
    if (changed) onChange()
    return changed
  }

  function restoreQuotaProvider(id: unknown): boolean {
    const normalized = typeof id === 'string' ? id.trim().toLowerCase() : ''
    if (!builtins.has(normalized)) return false
    const removed = memoryErased.delete(normalized)
    if (removed) onChange()
    return removed
  }

  function setHideUnavailable(flag: unknown): boolean {
    memoryHideUnavailable = Boolean(flag)
    onChange()
    return memoryHideUnavailable
  }

  function buildActiveEntries(persisted: PersistedQuotaProvidersConfig | null = null) {
    const persistedErased = new Set(Array.isArray(persisted?.erasedIds) ? persisted.erasedIds : [])
    const combinedErased = new Set([...memoryErased, ...persistedErased])

    const activeMap = new Map<string, InternalQuotaProviderEntry>()
    for (const [id, def] of builtins.entries()) {
      if (!combinedErased.has(id)) {
        activeMap.set(id, def)
      }
    }

    const customList = Array.isArray(persisted?.customProviders) ? persisted.customProviders : []
    customList.forEach((customDef, idx) => {
      if (combinedErased.has(customDef.id) || builtins.has(customDef.id)) return
      activeMap.set(customDef.id, {
        id: customDef.id,
        label: customDef.label,
        accentColor: customDef.accentColor,
        kind: customDef.displayMode,
        order: finiteNumber(customDef.order) ?? 50 + idx,
        builtin: false,
        customConfig: customDef,
        read: (ctx, helpers) => readCustomHttpProvider(customDef, ctx, helpers),
      })
    })

    for (const [id, def] of programmatic.entries()) {
      if (!persistedErased.has(id)) {
        activeMap.set(id, def)
      }
    }

    const ordered = [...activeMap.values()].sort((a, b) => (a.order ?? 100) - (b.order ?? 100))
    const erasedBuiltins = [...builtins.values()]
      .filter((def) => combinedErased.has(def.id))
      .map(toPublicProviderMeta)

    return {
      ordered,
      erasedIds: [...combinedErased],
      erasedBuiltins,
      builtinProviders: [...builtins.values()].map(toPublicProviderMeta),
      customProviders: customList,
      hideUnavailable: persisted ? Boolean(persisted.hideUnavailable) : memoryHideUnavailable,
    }
  }

  function listQuotaProviders(persisted: PersistedQuotaProvidersConfig | null = null): QuotaProvidersListing {
    const state = buildActiveEntries(persisted)
    return {
      activeProviders: state.ordered.map(toPublicProviderMeta),
      builtinProviders: state.builtinProviders,
      erasedBuiltins: state.erasedBuiltins,
      erasedIds: state.erasedIds,
      customProviders: state.customProviders,
      hideUnavailable: state.hideUnavailable,
    }
  }

  function resetMemoryState(): void {
    programmatic.clear()
    memoryErased.clear()
    memoryHideUnavailable = false
    onChange()
  }

  return {
    addQuotaProvider,
    eraseQuotaProvider,
    restoreQuotaProvider,
    setHideUnavailable,
    buildActiveEntries,
    listQuotaProviders,
    resetMemoryState,
    hasBuiltin: (id: string) => builtins.has(id),
  }
}

const defaultRegistry = createQuotaRegistry({ onChange: clearQuotasCache })

export function addQuotaProvider(definition: unknown): QuotaProviderDef {
  return defaultRegistry.addQuotaProvider(definition)
}

export function eraseQuotaProvider(id: unknown): boolean {
  return defaultRegistry.eraseQuotaProvider(id)
}

export function restoreQuotaProvider(id: unknown): boolean {
  return defaultRegistry.restoreQuotaProvider(id)
}

export function listQuotaProviders(): QuotaProvidersListing {
  return defaultRegistry.listQuotaProviders()
}

export async function getQuotaProvidersState(
  options: { registry?: QuotaRegistry; configPath?: string | null } = {},
): Promise<{ ok: true } & QuotaProvidersListing> {
  const registry = options.registry ?? defaultRegistry
  const persisted = await loadQuotaProvidersConfig({ configPath: options.configPath })
  return {
    ok: true,
    ...registry.listQuotaProviders(persisted),
  }
}

export async function handleQuotaProvidersMutation(
  body: unknown,
  options: { registry?: QuotaRegistry; configPath?: string | null } = {},
): Promise<QuotaProvidersMutationResult> {
  const registry = options.registry ?? defaultRegistry
  const configPath = options.configPath
  const obj = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
  const action = typeof obj?.action === 'string' ? obj.action.trim().toLowerCase() : ''
  const persisted = await loadQuotaProvidersConfig({ configPath })

  if (action === 'erase') {
    const id = typeof obj?.id === 'string' ? obj.id.trim().toLowerCase() : ''
    if (!validateProviderId(id)) {
      return { ok: false, status: 400, error: '无效的额度源 id' }
    }
    const isBuiltin = registry.hasBuiltin(id)
    const customIdx = persisted.customProviders.findIndex((p) => p.id === id)
    if (isBuiltin) {
      if (!persisted.erasedIds.includes(id)) {
        persisted.erasedIds.push(id)
      }
      registry.eraseQuotaProvider(id)
    } else if (customIdx >= 0) {
      persisted.customProviders.splice(customIdx, 1)
      persisted.erasedIds = persisted.erasedIds.filter((item) => item !== id)
      registry.eraseQuotaProvider(id)
    } else {
      const removedMemory = registry.eraseQuotaProvider(id)
      if (!removedMemory) {
        return { ok: false, status: 404, error: `未找到额度源: ${id}` }
      }
    }
    await saveQuotaProvidersConfig(persisted, { configPath })
    clearQuotasCache()
    return {
      ok: true,
      status: 200,
      ...registry.listQuotaProviders(persisted),
    }
  }

  if (action === 'add') {
    if (typeof obj?.id === 'string' && obj.id.trim() !== '' && !obj.provider) {
      const id = obj.id.trim().toLowerCase()
      if (!registry.hasBuiltin(id)) {
        return { ok: false, status: 400, error: `未知内置额度源: ${id}` }
      }
      persisted.erasedIds = persisted.erasedIds.filter((item) => item !== id)
      registry.restoreQuotaProvider(id)
      await saveQuotaProvidersConfig(persisted, { configPath })
      clearQuotasCache()
      return {
        ok: true,
        status: 200,
        ...registry.listQuotaProviders(persisted),
      }
    }

    const candidate = obj?.provider
    const checked = validateCustomHttpProvider(candidate)
    if (!checked.ok) {
      return { ok: false, status: 400, error: checked.error }
    }
    const nextProvider = checked.provider
    const existingIdx = persisted.customProviders.findIndex((p) => p.id === nextProvider.id)
    if (existingIdx >= 0) {
      persisted.customProviders[existingIdx] = nextProvider
    } else {
      persisted.customProviders.push(nextProvider)
    }
    persisted.erasedIds = persisted.erasedIds.filter((item) => item !== nextProvider.id)
    await saveQuotaProvidersConfig(persisted, { configPath })
    clearQuotasCache()
    return {
      ok: true,
      status: 200,
      provider: nextProvider,
      ...registry.listQuotaProviders(persisted),
    }
  }

  if (action === 'set-preferences') {
    if (typeof obj?.hideUnavailable !== 'boolean') {
      return { ok: false, status: 400, error: 'hideUnavailable 必须为布尔值' }
    }
    persisted.hideUnavailable = obj.hideUnavailable
    registry.setHideUnavailable(obj.hideUnavailable)
    await saveQuotaProvidersConfig(persisted, { configPath })
    clearQuotasCache()
    return {
      ok: true,
      status: 200,
      ...registry.listQuotaProviders(persisted),
    }
  }

  return { ok: false, status: 400, error: `不支持的 action: ${action || '(empty)'}` }
}

export async function getQuotasSnapshot(options: GetQuotasSnapshotOptions = {}): Promise<QuotasSnapshot> {
  const {
    ctx = null,
    bypassCache = false,
    cacheTtlMs = DEFAULT_QUOTAS_CACHE_TTL_MS,
    now = Date.now(),
    fetchImpl = fetch,
    readDsh = null,
    readCodex = null,
    readAntigravity = null,
    readClaude = null,
    readPersonaConfig = null,
    logger = logWarn,
    registry = defaultRegistry,
    configPath = undefined,
  } = options

  const useGlobalCache = registry === defaultRegistry && configPath === undefined

  if (useGlobalCache && !bypassCache && quotasCache !== null && now - quotasCache.at < cacheTtlMs) {
    return quotasCache.value
  }
  if (useGlobalCache && !bypassCache && inFlightQuotas !== null) {
    return inFlightQuotas
  }

  const run = (async (): Promise<QuotasSnapshot> => {
    const persisted = configPath === null
      ? null
      : await loadQuotaProvidersConfig({ configPath })
    const state = registry.buildActiveEntries(persisted)
    const helpers: QuotaReadHelpers = { fetchImpl, readDsh, readCodex, readAntigravity, readClaude, readPersonaConfig }

    const settled = await Promise.allSettled(
      state.ordered.map(async (def): Promise<ProviderQuotaResult> => {
        try {
          const raw = await def.read(ctx, helpers)
          const base = raw && typeof raw === 'object' ? raw : unavailable(def.id, 'bad-response')
          return {
            ...base,
            id: def.id,
            provider: def.id,
            label: def.label,
            accentColor: def.accentColor,
            builtin: Boolean(def.builtin),
            kind: base.kind || def.kind,
          }
        } catch (err) {
          logger('quotas.read', `Quota reader failed for ${def.id}`, {
            provider: def.id,
            code: extractErrorCode(err),
          })
          return {
            ...unavailable(def.id, 'unreachable'),
            id: def.id,
            provider: def.id,
            label: def.label,
            accentColor: def.accentColor,
            builtin: Boolean(def.builtin),
            kind: def.kind,
          }
        }
      }),
    )

    const providers: ProviderQuotaResult[] = settled.map((item, idx) => {
      if (item.status === 'fulfilled') return item.value
      const def = state.ordered[idx]
      logger('quotas.read', `Quota reader rejected for ${def.id}`, {
        provider: def.id,
        code: extractErrorCode(item.reason),
      })
      return {
        ...unavailable(def.id, 'unreachable'),
        id: def.id,
        provider: def.id,
        label: def.label,
        accentColor: def.accentColor,
        builtin: Boolean(def.builtin),
        kind: def.kind,
      }
    })

    const byId = new Map(providers.map((p) => [p.id || p.provider, p]))
    const builtinSnapshot = (id: string): ProviderQuotaResult => {
      const hit = byId.get(id)
      if (hit) return hit
      return { available: false, provider: id, reason: 'erased', erased: true }
    }

    const value: QuotasSnapshot = {
      ok: true,
      generatedAt: now,
      hideUnavailable: state.hideUnavailable,
      erasedIds: state.erasedIds,
      providers,
      dsh: builtinSnapshot('dsh'),
      codex: builtinSnapshot('codex'),
      antigravity: builtinSnapshot('antigravity'),
      claude: builtinSnapshot('claude'),
      anyAvailable: providers.some((p) => Boolean(p?.available)),
    }
    if (useGlobalCache) {
      quotasCache = { at: now, value }
    }
    return value
  })()

  if (useGlobalCache) {
    inFlightQuotas = run
  }
  try {
    return await run
  } finally {
    if (useGlobalCache && inFlightQuotas === run) inFlightQuotas = null
  }
}
