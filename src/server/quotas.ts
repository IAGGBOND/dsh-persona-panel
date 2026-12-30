import { spawn } from 'node:child_process'
import { accessSync, constants as fsConstants } from 'node:fs'
import { chmod, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'

import type {
  CustomHttpQuotaProviderConfig,
  ProviderQuotaRefreshResult,
  ProviderQuotaResult,
  QuotaDisplayMode,
  QuotaProviderDef,
  QuotasSnapshot,
  QuotaWindowItem,
} from '../shared/types'
import {
  PLUGIN_VERSION,
  QUOTA_PROVIDERS_FILE,
  QUOTAS_CACHE_FILE,
} from './constants'
import { readLocalPersonaConfig, type PersonaConfig } from './config'
import { classifySource } from './engines'
import { extractErrorCode, logWarn } from './logger'
import { personaHeaders } from './protocol'

const CLI_TIMEOUT_MS = 8_000
export const AGY_HUB_TIMEOUT_MS = 4_000
export const AGY_CLI_TIMEOUT_MS = 15_000
export const AGY_TOTAL_BUDGET_MS = 18_000
export const DEFAULT_QUOTA_REFRESH_BUDGET_MS = 8_500
const BALANCE_FETCH_TIMEOUT_MS = 8_000

function composeQuotaSignal(timeoutMs: number, externalSignal?: AbortSignal): AbortSignal {
  const safeMs = Math.max(1, Math.floor(timeoutMs))
  const timeoutSignal = AbortSignal.timeout(safeMs)
  if (!externalSignal) return timeoutSignal
  if (externalSignal.aborted) return externalSignal
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([externalSignal, timeoutSignal])
  }
  const controller = new AbortController()
  const abortWith = (reason: unknown) => {
    if (!controller.signal.aborted) controller.abort(reason)
  }
  externalSignal.addEventListener('abort', () => abortWith(externalSignal.reason), { once: true })
  timeoutSignal.addEventListener('abort', () => abortWith(timeoutSignal.reason), { once: true })
  return controller.signal
}

const BUILTIN_PROVIDER_IDS = new Set(['antigravity', 'codex', 'dsh'])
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
  readPersonaConfig?: (() => Promise<PersonaConfig>) | null
  signal?: AbortSignal
  budgetMs?: number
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

export type RunCommandFn = (
  command: string,
  args: string[],
  timeoutMs?: number,
  signal?: AbortSignal,
) => Promise<CommandRunResult>

export interface ReadAntigravityQuotaOptions {
  config?: PersonaConfig
  readConfig?: () => Promise<PersonaConfig>
  fetchImpl?: typeof fetch
  runCommandImpl?: RunCommandFn
  hubTimeoutMs?: number
  hubBudgetMs?: number
  cliTimeoutMs?: number
  totalBudgetMs?: number
  nowFn?: () => number
  skipHub?: boolean
  signal?: AbortSignal
}

export interface GetQuotasSnapshotOptions {
  ctx?: QuotaHostContextLike | null
  bypassCache?: boolean
  now?: number
  fetchImpl?: typeof fetch
  readDsh?: (() => Promise<ProviderQuotaResult>) | null
  readCodex?: (() => Promise<ProviderQuotaResult>) | null
  readAntigravity?: (() => Promise<ProviderQuotaResult>) | null
  readPersonaConfig?: (() => Promise<PersonaConfig>) | null
  logger?: typeof logWarn
  registry?: QuotaRegistry
  configPath?: string | null
  cachePath?: string | null
  signal?: AbortSignal
  budgetMs?: number
}

export type RefreshProviderQuotaOptions = Omit<GetQuotasSnapshotOptions, 'bypassCache'>

export type QuotaProvidersMutationResult =
  | ({ ok: true; status: number; provider?: CustomHttpQuotaProviderConfig } & QuotaProvidersListing)
  | { ok: false; status: number; error: string }

interface PersistedQuotasCacheFile {
  version: 1
  updatedAt: number
  providers: Record<string, ProviderQuotaResult>
}

interface QuotaFailureRecord {
  reason: string
  failedAt: number
  unavailableResult: ProviderQuotaResult
}

interface QuotaCacheBucket {
  loaded: boolean
  providers: Map<string, ProviderQuotaResult>
  failures: Map<string, QuotaFailureRecord>
  inFlight: Map<string, Promise<ProviderQuotaResult>>
  writeChain: Promise<void>
}

const cacheBuckets = new Map<string, QuotaCacheBucket>()

export function resolveQuotasCachePath(overridePath?: string | null): string | null {
  if (overridePath === null) return null
  if (typeof overridePath === 'string' && overridePath.trim() !== '') return overridePath.trim()
  const fromEnv = process.env.DSH_PERSONA_QUOTAS_CACHE_FILE
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv.trim()
  return QUOTAS_CACHE_FILE
}

function getCacheBucketKey(filePath: string | null): string {
  return filePath ?? '__memory__'
}

function getOrCreateCacheBucket(filePath: string | null): QuotaCacheBucket {
  const key = getCacheBucketKey(filePath)
  let bucket = cacheBuckets.get(key)
  if (!bucket) {
    bucket = {
      loaded: filePath === null,
      providers: new Map<string, ProviderQuotaResult>(),
      failures: new Map<string, QuotaFailureRecord>(),
      inFlight: new Map<string, Promise<ProviderQuotaResult>>(),
      writeChain: Promise.resolve(),
    }
    cacheBuckets.set(key, bucket)
  }
  return bucket
}

export function clearQuotasCache(options: { cachePath?: string | null } = {}): void {
  if (options.cachePath !== undefined) {
    const filePath = resolveQuotasCachePath(options.cachePath)
    cacheBuckets.delete(getCacheBucketKey(filePath))
    return
  }
  cacheBuckets.clear()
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
  const { builtinIds = BUILTIN_PROVIDER_IDS } = options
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
  if (/weekly|7\s*d|seven[-_\s]*day|7[-_\s]*day|每周|7\s*天|七天|周额度|本周/iu.test(label)) return 'weekly'
  if (/(?:five[-_\s]*hour|\b5\s*h\b|5[-_\s]*hour|5\s*小时|五小时)/iu.test(label)) return 'five-hour'
  return null
}

function usageBucketWindowId(bucket: Record<string, unknown> | null | undefined): string | null {
  const win = typeof bucket?.window === 'string' ? bucket.window.trim() : ''
  if (/^(?:weekly|7d|seven[-_\s]*day)$/iu.test(win)) return 'weekly'
  if (/^(?:5h|five[-_\s]*hour|5[-_\s]*hour)$/iu.test(win)) return 'five-hour'
  const byName = usageWindowId(typeof bucket?.name === 'string' ? bucket.name : '')
  if (byName) return byName
  const byLabel = usageWindowId(typeof bucket?.label === 'string' ? bucket.label : '')
  if (byLabel) return byLabel
  const rawId = typeof bucket?.id === 'string' ? bucket.id.trim() : ''
  if (/(?:^|[-_])(?:weekly|7d)$/iu.test(rawId)) return 'weekly'
  if (/(?:^|[-_])(?:5h|five[-_]?hour)$/iu.test(rawId)) return 'five-hour'
  const mins = finiteNumber(bucket?.window_minutes ?? bucket?.windowDurationMins)
  if (mins === 300) return 'five-hour'
  if (mins === 10080) return 'weekly'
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

function isAntigravityQuotaOwner(obj: Record<string, unknown> | null | undefined, keyHint = ''): boolean {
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
    if (
      trimmed === 'agy' ||
      trimmed === 'antigravity' ||
      trimmed.startsWith('agy-') ||
      trimmed.startsWith('agy_') ||
      trimmed.includes('antigravity')
    ) {
      return true
    }
    if (classifySource({ agent: trimmed, launcher: trimmed }, { autoDiscover: false }) === 'agy') {
      return true
    }
  }
  return false
}

function normalizeHubAgyReset(value: unknown): string | number | undefined {
  if (isValidIsoTimestamp(value)) return value.trim()
  const epoch = normalizeResetEpoch(value)
  if (epoch !== null) return epoch
  return undefined
}

function normalizeHubAgyWindow(
  value: unknown,
  fallbackId = '',
  groupHint = '',
): QuotaWindowItem | null {
  const obj = asRecord(value)
  if (!obj) return null

  let remainingPercent: number | null = null
  if (obj.exhausted === true) {
    remainingPercent = 0
  } else {
    const rawRemFrac = finiteNumber(obj.remaining_fraction ?? obj.remaining_ratio ?? obj.remainingRatio)
    if (rawRemFrac !== null && rawRemFrac >= 0 && rawRemFrac <= 1) {
      remainingPercent = fractionToRemainingPercent(rawRemFrac)
    } else {
      const rawRemPct = finiteNumber(obj.remaining_percent ?? obj.remainingPercent)
      if (rawRemPct !== null && rawRemPct >= 0 && rawRemPct <= 100) {
        remainingPercent = rawRemPct === 0 ? 0 : (rawRemPct < 1 ? 1 : Math.round(rawRemPct))
      } else {
        const rawUsedRatio = finiteNumber(obj.used_ratio ?? obj.usedRatio)
        if (rawUsedRatio !== null && rawUsedRatio >= 0) {
          const frac = rawUsedRatio <= 1 ? Math.max(0, 1 - rawUsedRatio) : Math.max(0, 1 - rawUsedRatio / 100)
          remainingPercent = fractionToRemainingPercent(frac)
        } else {
          const rawUsedPct = finiteNumber(obj.used_percent ?? obj.usedPercent ?? obj.used_percentage ?? obj.utilization)
          if (rawUsedPct !== null && rawUsedPct >= 0 && rawUsedPct <= 100) {
            remainingPercent = Math.max(0, Math.min(100, Math.round(100 - rawUsedPct)))
          } else {
            const rawUsed = finiteNumber(obj.used)
            const rawLimit = finiteNumber(obj.limit)
            if (rawUsed !== null && rawUsed >= 0 && rawLimit !== null && rawLimit > 0) {
              const frac = Math.max(0, Math.min(1, 1 - rawUsed / rawLimit))
              remainingPercent = fractionToRemainingPercent(frac)
            }
          }
        }
      }
    }
  }

  if (remainingPercent === null) return null

  const id = usageBucketWindowId(obj) || usageWindowId(fallbackId) || 'five-hour'
  const resetsAt = normalizeHubAgyReset(obj.reset_time ?? obj.resets_at ?? obj.resetsAt ?? obj.reset_at)
  const rawGroup = [obj.group, obj.pool, obj.model, obj.scoped_model, groupHint]
    .find((v): v is string => typeof v === 'string' && v.trim() !== '')
    ?.trim() || 'Antigravity'

  return {
    group: rawGroup,
    id,
    remainingPercent,
    ...(resetsAt !== undefined ? { resetsAt } : {}),
  }
}

export function parsePersonaAntigravityQuota(
  payload: unknown,
  options: { assumeAntigravity?: boolean } = {},
): ProviderQuotaResult {
  const root = asRecord(payload)
  if (!root) return unavailable('antigravity', 'bad-response')

  if (
    root.unsupported === true ||
    (typeof root.error === 'string' && root.error.trim() !== '' && !asRecord(root.quota))
  ) {
    return unavailable('antigravity', root.unsupported === true ? 'unsupported' : 'unavailable')
  }

  // First try direct agy usage --json format
  const directJson = parseAntigravityUsageJson(root)
  if (directJson.available) {
    return { ...directJson, source: 'HUB' }
  }

  const assumeAgy = options.assumeAntigravity === true
  const collected: QuotaWindowItem[] = []

  const pushWindow = (win: unknown, fallbackId = '', groupHint = ''): void => {
    const normalized = normalizeHubAgyWindow(win, fallbackId, groupHint)
    if (normalized) collected.push(normalized)
  }

  const collectFromQuotaBlock = (block: Record<string, unknown>, groupHint = ''): void => {
    const effectiveHint =
      [groupHint, block.gateway_name, block.key_name, block.gateway]
        .find((v): v is string => typeof v === 'string' && v.trim() !== '')
        ?.trim() || ''
    const nestedJson = parseAntigravityUsageJson(block)
    if (nestedJson.available && Array.isArray(nestedJson.windows)) {
      collected.push(...nestedJson.windows)
    }
    for (const grp of asRecordList(block.groups)) {
      const grpName = typeof grp.name === 'string' && grp.name.trim() ? grp.name.trim() : effectiveHint
      for (const bucket of asRecordList(grp.buckets)) pushWindow(bucket, '', grpName)
      for (const win of asRecordList(grp.windows)) pushWindow(win, '', grpName)
    }
    for (const pool of asRecordList(block.pools)) {
      const poolGroup = typeof pool.name === 'string' && pool.name.trim() !== '' ? pool.name.trim() : effectiveHint
      for (const w of asRecordList(pool.windows)) pushWindow(w, '', poolGroup)
      for (const model of asRecordList(pool.models)) {
        const modelGroup =
          [model.model, model.name, model.id]
            .find((v): v is string => typeof v === 'string' && v.trim() !== '')
            ?.trim() || poolGroup
        for (const w of asRecordList(model.windows)) pushWindow(w, '', modelGroup)
      }
    }
    for (const w of asRecordList(block.windows)) pushWindow(w, '', effectiveHint)
    for (const w of asRecordList(block.usage_windows)) pushWindow(w, '', effectiveHint)
    for (const w of asRecordList(block.budget)) pushWindow(w, '', effectiveHint)
    if (asRecord(block.five_hour)) pushWindow(block.five_hour, 'five-hour', effectiveHint)
    if (asRecord(block.weekly)) pushWindow(block.weekly, 'weekly', effectiveHint)
    if (asRecord(block.seven_day)) pushWindow(block.seven_day, 'weekly', effectiveHint)
  }

  const collectFromContainer = (container: Record<string, unknown>, isAgyScoped: boolean): void => {
    for (const key of ['antigravity', 'agy']) {
      const sub = asRecord(container[key])
      if (sub) collectFromQuotaBlock(sub)
    }
    const quotaObj = asRecord(container.quota)
    if (quotaObj && (isAgyScoped || isAntigravityQuotaOwner(container) || isAntigravityQuotaOwner(quotaObj))) {
      collectFromQuotaBlock(quotaObj)
    }
    for (const field of ['accounts', 'providers']) {
      const rawField = container[field]
      if (Array.isArray(rawField)) {
        for (const entry of asRecordList(rawField)) {
          if (isAgyScoped || isAntigravityQuotaOwner(entry)) {
            collectFromQuotaBlock(entry)
          }
        }
      } else {
        const mapObj = asRecord(rawField)
        if (mapObj) {
          for (const [k, v] of Object.entries(mapObj)) {
            const entry = asRecord(v)
            if (entry && (isAgyScoped || isAntigravityQuotaOwner(entry, k))) {
              collectFromQuotaBlock(entry)
            }
          }
        }
      }
    }
    for (const machine of asRecordList(container.machines)) {
      collectFromContainer(machine, isAgyScoped)
    }
    if (isAgyScoped || isAntigravityQuotaOwner(container)) {
      collectFromQuotaBlock(container)
    } else {
      for (const w of [...asRecordList(container.windows), ...asRecordList(container.usage_windows)]) {
        if (isAntigravityQuotaOwner(w)) pushWindow(w)
      }
    }
  }

  collectFromContainer(root, assumeAgy)

  if (collected.length === 0) {
    return unavailable('antigravity', 'unavailable')
  }

  const deduped = new Map<string, QuotaWindowItem>()
  for (const win of collected) {
    const key = `${win.group || ''}::${win.id}`
    const existing = deduped.get(key)
    if (!existing || win.remainingPercent < existing.remainingPercent) {
      deduped.set(key, win)
    }
  }

  return {
    available: true,
    provider: 'antigravity',
    kind: 'windows',
    source: 'HUB',
    windows: [...deduped.values()],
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

function runLocalCommand(
  command: string,
  args: string[],
  timeoutMs = CLI_TIMEOUT_MS,
  signal?: AbortSignal,
): Promise<CommandRunResult> {
  if (signal?.aborted) {
    return Promise.resolve({ ok: false, reason: 'aborted', stdout: '', stderr: '' })
  }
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
    const onAbort = (): void => {
      try { child.kill('SIGTERM') } catch {}
      finish({ ok: false, reason: 'aborted', stdout, stderr })
    }
    const finish = (value: CommandRunResult): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (signal) {
        try { signal.removeEventListener('abort', onAbort) } catch {}
      }
      resolve(value)
    }
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true })
    }
    const timer = setTimeout(() => {
      try { child.kill('SIGTERM') } catch {}
      finish({ ok: false, reason: 'timeout', stdout, stderr })
    }, Math.max(1, Math.floor(timeoutMs)))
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
  timeoutMs = BALANCE_FETCH_TIMEOUT_MS,
  signal?: AbortSignal,
): Promise<ProviderQuotaResult> {
  if (signal?.aborted) return unavailable('dsh', 'aborted')
  const deadline = Date.now() + Math.max(1, Math.floor(timeoutMs))
  try {
    const account = ctx?.get?.('deepseekAccount') as { getBalance?(opts: Record<string, unknown>): Promise<unknown> } | undefined
    if (typeof account?.getBalance === 'function') {
      const remForAccount = Math.max(1, deadline - Date.now())
      const balancePromise = account.getBalance({
        version: '1.1.2',
        locale: 'zh-CN',
        timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
      })
      const rawBalance = await new Promise<unknown>((resolve, reject) => {
        let done = false
        const onAbort = () => {
          if (done) return
          done = true
          clearTimeout(t)
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
        }
        const t = setTimeout(() => {
          if (done) return
          done = true
          if (signal) {
            try { signal.removeEventListener('abort', onAbort) } catch {}
          }
          reject(Object.assign(new Error('timeout'), { name: 'TimeoutError' }))
        }, remForAccount)
        if (signal) {
          if (signal.aborted) {
            onAbort()
            return
          }
          signal.addEventListener('abort', onAbort, { once: true })
        }
        balancePromise.then(
          (val) => {
            if (done) return
            done = true
            clearTimeout(t)
            if (signal) {
              try { signal.removeEventListener('abort', onAbort) } catch {}
            }
            resolve(val)
          },
          (err) => {
            if (done) return
            done = true
            clearTimeout(t)
            if (signal) {
              try { signal.removeEventListener('abort', onAbort) } catch {}
            }
            reject(err)
          },
        )
      })
      const parsed = parseAccountBalance(rawBalance)
      if (parsed !== null) return parsed
    }
  } catch (err) {
    if (signal?.aborted) return unavailable('dsh', 'aborted')
    const errName = err && typeof err === 'object' && 'name' in err ? (err as { name?: unknown }).name : undefined
    if (errName === 'TimeoutError' && Date.now() >= deadline) {
      return unavailable('dsh', 'timeout')
    }
  }

  try {
    if (signal?.aborted) return unavailable('dsh', 'aborted')
    const keys = await resolveDeepSeekKeys(ctx)
    if (keys.length === 0) return unavailable('dsh', 'not-configured')
    let lastReason = 'unavailable'
    for (const key of keys) {
      if (signal?.aborted) return unavailable('dsh', 'aborted')
      const rem = deadline - Date.now()
      if (rem <= 0) return unavailable('dsh', 'timeout')
      const res = await fetchImpl('https://api.deepseek.com/user/balance', {
        headers: {
          authorization: `Bearer ${key}`,
          accept: 'application/json',
        },
        signal: composeQuotaSignal(Math.min(timeoutMs, rem), signal),
      })
      if (res.ok) return parsePlatformBalance(await res.json())
      lastReason = `http-${res.status}`
    }
    return unavailable('dsh', lastReason)
  } catch (err) {
    if (signal?.aborted) return unavailable('dsh', 'aborted')
    const errName = err && typeof err === 'object' && 'name' in err ? (err as { name?: unknown }).name : undefined
    return unavailable('dsh', errName === 'TimeoutError' ? 'timeout' : 'unreachable')
  }
}

function readCodexQuota(timeoutMs = CLI_TIMEOUT_MS, signal?: AbortSignal): Promise<ProviderQuotaResult> {
  if (signal?.aborted) return Promise.resolve(unavailable('codex', 'aborted'))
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
    const onAbort = (): void => finish(unavailable('codex', 'aborted'))
    const finish = (value: ProviderQuotaResult): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (signal) {
        try { signal.removeEventListener('abort', onAbort) } catch {}
      }
      try { child.kill('SIGTERM') } catch {}
      resolve(value)
    }
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true })
    }
    const timer = setTimeout(() => finish(unavailable('codex', 'timeout')), Math.max(1, Math.floor(timeoutMs)))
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

async function readAntigravityQuotaFromHub(
  options: ReadAntigravityQuotaOptions = {},
  hubDeadline?: number,
): Promise<ProviderQuotaResult | null> {
  if (options.signal?.aborted) return null
  const nowFn = options.nowFn ?? Date.now
  const remainingHubMs = (): number => (hubDeadline === undefined ? AGY_HUB_TIMEOUT_MS : hubDeadline - nowFn())
  if (remainingHubMs() <= 0) return null

  const cfg = options.config || await (options.readConfig || readLocalPersonaConfig)()
  if (!cfg || cfg.remoteBlocked || !cfg.token) return null
  if (options.signal?.aborted || remainingHubMs() <= 0) return null

  const fetchImpl = options.fetchImpl ?? fetch
  const perReqTimeoutMs = typeof options.hubTimeoutMs === 'number' && options.hubTimeoutMs > 0
    ? options.hubTimeoutMs
    : AGY_HUB_TIMEOUT_MS
  const headers = {
    ...personaHeaders,
    authorization: `Bearer ${cfg.token}`,
    accept: 'application/json',
  }

  async function getHubJson(apiPath: string): Promise<Record<string, unknown> | null> {
    if (options.signal?.aborted) return null
    const rem = remainingHubMs()
    if (rem <= 0) return null
    const effTimeout = Math.max(1, Math.min(perReqTimeoutMs, Math.floor(rem)))
    try {
      const res = await fetchImpl(`${cfg.baseUrl}/api/v1${apiPath}`, {
        headers,
        redirect: 'error',
        signal: composeQuotaSignal(effTimeout, options.signal),
      })
      if (!res.ok) return null
      return asRecord(await res.json())
    } catch {
      return null
    }
  }

  // Direct real Persona Hub route: GET /api/v1/machines -> GET /api/v1/launchers/{name}/quota?machine={machineId}
  async function tryLauncherQuota(launcherName: string, encodedMachineId = ''): Promise<ProviderQuotaResult | null> {
    if (remainingHubMs() <= 0) return null
    const query = encodedMachineId ? `?machine=${encodedMachineId}` : ''
    const quotaBody = await getHubJson(`/launchers/${encodeURIComponent(launcherName)}/quota${query}`)
    if (!quotaBody || quotaBody.unsupported === true) return null
    if (typeof quotaBody.error === 'string' && quotaBody.error.trim() !== '' && !asRecord(quotaBody.quota)) {
      return null
    }
    const parsed = parsePersonaAntigravityQuota(quotaBody, { assumeAntigravity: true })
    return parsed.available ? parsed : null
  }

  const machinesBody = await getHubJson('/machines')
  if (remainingHubMs() <= 0) return null
  const onlineMachines = asRecordList(machinesBody?.machines)
    .filter((m) => m.online === true && typeof m.id === 'string' && m.id && m.id !== '.' && m.id !== '..')
    .slice(0, 4)

  if (onlineMachines.length === 0) {
    return tryLauncherQuota('agy')
  }

  for (const machine of onlineMachines) {
    if (remainingHubMs() <= 0) return null
    const machineId = encodeURIComponent(String(machine.id))

    // 1. Fast path: directly try standard `agy` launcher on this online machine
    const directAgy = await tryLauncherQuota('agy', machineId)
    if (directAgy) return directAgy
    if (remainingHubMs() <= 0) return null

    // 2. Discover custom/aliased Antigravity launchers on this machine
    const [catalogBody, profilesBody] = await Promise.all([
      getHubJson(`/machines/${machineId}/launchers`),
      getHubJson(`/machines/${machineId}/agy-profiles`),
    ])
    if (remainingHubMs() <= 0) return null

    const launcherNames: string[] = []
    const pushLauncher = (rawName: string) => {
      const clean = rawName.trim()
      if (!clean || clean === 'agy' || !/^[\w][\w.:-]{0,127}$/u.test(clean)) return
      if (!launcherNames.includes(clean)) launcherNames.push(clean)
    }

    for (const item of asRecordList(catalogBody?.launchers)) {
      const name = typeof item.name === 'string' ? item.name.trim() : ''
      const agent = typeof item.agent === 'string' ? item.agent.trim() : ''
      if (
        name &&
        (classifySource({ agent, launcher: name }, { autoDiscover: false }) === 'agy' ||
          name.toLowerCase().includes('antigravity'))
      ) {
        pushLauncher(name)
      }
    }
    for (const p of asRecordList(profilesBody?.profiles)) {
      if (p.signed_in !== true) continue
      const explicitLauncher = typeof p.launcher === 'string' ? p.launcher.trim() : ''
      const fallbackName = typeof p.name === 'string' ? p.name.trim() : ''
      if (explicitLauncher) {
        pushLauncher(explicitLauncher)
      } else if (
        fallbackName &&
        (classifySource({ agent: fallbackName, launcher: fallbackName }, { autoDiscover: false }) === 'agy' ||
          fallbackName.toLowerCase().includes('antigravity'))
      ) {
        pushLauncher(fallbackName)
      }
    }

    for (const launcherName of launcherNames.slice(0, 4)) {
      if (remainingHubMs() <= 0) return null
      const found = await tryLauncherQuota(launcherName, machineId)
      if (found) return found
    }
  }

  return null
}

export async function readAntigravityQuota(
  optionsOrRunCmd?: ReadAntigravityQuotaOptions | RunCommandFn,
): Promise<ProviderQuotaResult> {
  const isLegacyFn = typeof optionsOrRunCmd === 'function'
  const opts: ReadAntigravityQuotaOptions = isLegacyFn ? { runCommandImpl: optionsOrRunCmd, skipHub: true } : (optionsOrRunCmd || {})
  const nowFn = opts.nowFn ?? Date.now
  const cliTimeoutMs = typeof opts.cliTimeoutMs === 'number' && opts.cliTimeoutMs > 0
    ? opts.cliTimeoutMs
    : AGY_CLI_TIMEOUT_MS
  const totalBudgetMs = typeof opts.totalBudgetMs === 'number' && opts.totalBudgetMs > 0
    ? opts.totalBudgetMs
    : Math.max(AGY_TOTAL_BUDGET_MS, cliTimeoutMs)
  const startedAt = nowFn()
  const deadline = startedAt + totalBudgetMs
  const defaultHubPhaseBudget = Math.min(6_000, Math.max(1, Math.floor(totalBudgetMs * 0.4)))
  const hubBudgetMs = typeof opts.hubBudgetMs === 'number' && opts.hubBudgetMs > 0
    ? Math.min(opts.hubBudgetMs, totalBudgetMs)
    : defaultHubPhaseBudget
  const hubDeadline = Math.min(deadline, startedAt + hubBudgetMs)

  if (opts.signal?.aborted) {
    return unavailable('antigravity', 'aborted')
  }

  // 1. Prefer fast local Persona Hub query bounded by hubDeadline before falling back to local agy CLI
  if (!opts.skipHub) {
    try {
      const fromHub = await readAntigravityQuotaFromHub(opts, hubDeadline)
      if (fromHub && fromHub.available) return fromHub
    } catch {
      // Ignore hub errors and fall back to CLI within remaining overall budget
    }
  }

  if (opts.signal?.aborted) {
    return unavailable('antigravity', 'aborted')
  }

  // 2. Fallback: local `agy usage --json` capped by remaining overall deadline
  const runCommandImpl = opts.runCommandImpl ?? runLocalCommand
  const remForJson = Math.floor(deadline - nowFn())
  if (remForJson <= 0) {
    return unavailable('antigravity', 'timeout')
  }

  const jsonResult = await runCommandImpl('agy', ['usage', '--json'], Math.min(cliTimeoutMs, remForJson), opts.signal)
  if (jsonResult.reason === 'not-installed' || jsonResult.reason === 'timeout' || jsonResult.reason === 'aborted') {
    return unavailable('antigravity', jsonResult.reason)
  }
  if (jsonResult.stdout && jsonResult.stdout.trim() !== '') {
    const parsedJson = parseAntigravityUsage(jsonResult.stdout)
    if (parsedJson.available) return parsedJson
  }

  if (opts.signal?.aborted) {
    return unavailable('antigravity', 'aborted')
  }

  const remForTsv = Math.floor(deadline - nowFn())
  if (remForTsv <= 0) {
    return unavailable('antigravity', 'timeout')
  }

  const tsvResult = await runCommandImpl('agy', ['usage'], Math.min(cliTimeoutMs, remForTsv), opts.signal)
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
  if (helpers.signal?.aborted) return unavailable(def.id, 'aborted')
  const fetchImpl = helpers.fetchImpl ?? fetch
  const timeoutMs = typeof helpers.budgetMs === 'number' && helpers.budgetMs > 0
    ? Math.min(BALANCE_FETCH_TIMEOUT_MS, Math.floor(helpers.budgetMs))
    : BALANCE_FETCH_TIMEOUT_MS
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
      signal: composeQuotaSignal(timeoutMs, helpers.signal),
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
    if (helpers.signal?.aborted) return unavailable(def.id, 'aborted')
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
        typeof helpers.readAntigravity === 'function'
          ? helpers.readAntigravity()
          : readAntigravityQuota({
              fetchImpl: helpers.fetchImpl ?? fetch,
              readConfig: helpers.readPersonaConfig ?? undefined,
              signal: helpers.signal,
              ...(typeof helpers.budgetMs === 'number' && helpers.budgetMs > 0
                ? {
                    totalBudgetMs: helpers.budgetMs,
                    cliTimeoutMs: Math.min(AGY_CLI_TIMEOUT_MS, helpers.budgetMs),
                    hubBudgetMs: Math.min(AGY_HUB_TIMEOUT_MS, Math.max(1, Math.floor(helpers.budgetMs * 0.4))),
                  }
                : {}),
            }),
    },
    {
      id: 'codex',
      label: 'OpenAI Codex',
      accentColor: '#a78bfa',
      kind: 'windows',
      order: 20,
      builtin: true,
      read: (_ctx, helpers = {}) =>
        typeof helpers.readCodex === 'function'
          ? helpers.readCodex()
          : readCodexQuota(
              typeof helpers.budgetMs === 'number' && helpers.budgetMs > 0
                ? Math.min(CLI_TIMEOUT_MS, helpers.budgetMs)
                : CLI_TIMEOUT_MS,
              helpers.signal,
            ),
    },
    {
      id: 'dsh',
      label: 'DeepSeek API',
      accentColor: '#60a5fa',
      kind: 'money',
      order: 30,
      builtin: true,
      read: (ctx, helpers = {}) =>
        typeof helpers.readDsh === 'function'
          ? helpers.readDsh()
          : readDshBalance(
              ctx,
              helpers.fetchImpl ?? fetch,
              typeof helpers.budgetMs === 'number' && helpers.budgetMs > 0
                ? Math.min(BALANCE_FETCH_TIMEOUT_MS, helpers.budgetMs)
                : BALANCE_FETCH_TIMEOUT_MS,
              helpers.signal,
            ),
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
      ? [...new Set(
          parsed.erasedIds
            .filter((id): id is string => validateProviderId(id))
            .map((id) => id.trim().toLowerCase())
            .filter((id) => id !== 'claude'),
        )]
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
    erasedIds: Array.isArray(config?.erasedIds)
      ? [...new Set(config.erasedIds.filter((id) => id !== 'claude'))]
      : [],
    hideUnavailable: config?.hideUnavailable === true,
    customProviders: Array.isArray(config?.customProviders) ? config.customProviders : [],
  }
  await mkdir(path.dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  await rename(tmpPath, filePath)
}

function sanitizeCachedProviderResult(id: string, value: unknown): ProviderQuotaResult | null {
  const obj = asRecord(value)
  if (!obj || typeof obj.available !== 'boolean') return null
  if (id === 'claude') return null
  const updatedAt = finiteNumber(obj.updatedAt)
  return {
    ...(obj as unknown as ProviderQuotaResult),
    id,
    provider: id,
    ...(updatedAt !== null && updatedAt > 0 ? { updatedAt: Math.floor(updatedAt) } : {}),
  }
}

async function ensureCacheBucketLoaded(
  filePath: string | null,
  logger: typeof logWarn = logWarn,
): Promise<QuotaCacheBucket> {
  const bucket = getOrCreateCacheBucket(filePath)
  if (bucket.loaded || !filePath) {
    bucket.loaded = true
    return bucket
  }
  bucket.loaded = true
  try {
    const raw = await readFile(filePath, 'utf8')
    const decoded = asRecord(JSON.parse(raw))
    const providersObj = asRecord(decoded?.providers)
    if (providersObj) {
      for (const [rawKey, rawVal] of Object.entries(providersObj)) {
        const key = rawKey.trim().toLowerCase()
        if (!validateProviderId(key) || key === 'claude') continue
        const clean = sanitizeCachedProviderResult(key, rawVal)
        if (clean && clean.available) {
          bucket.providers.set(key, clean)
        }
      }
    }
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? (err as { code?: unknown }).code : undefined
    if (code !== 'ENOENT') {
      logger('quotas.cache', 'Failed to load quotas-cache.json, starting with empty cache', {
        code: extractErrorCode(err),
      })
    }
  }
  return bucket
}

async function writeQuotasCacheFileAtomic(
  filePath: string,
  payload: PersistedQuotasCacheFile,
): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 })
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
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

function persistCacheBucket(
  filePath: string | null,
  bucket: QuotaCacheBucket,
  now: number,
  logger: typeof logWarn = logWarn,
): Promise<void> {
  if (!filePath) return Promise.resolve()
  const writeOp = bucket.writeChain.then(async () => {
    const providers: Record<string, ProviderQuotaResult> = {}
    for (const [id, item] of bucket.providers.entries()) {
      if (id === 'claude' || !item?.available) continue
      const { refreshing: _r, cached: _c, stale: _s, lastError: _e, ...clean } = item
      providers[id] = clean
    }
    const payload: PersistedQuotasCacheFile = {
      version: 1,
      updatedAt: now,
      providers,
    }
    try {
      await writeQuotasCacheFileAtomic(filePath, payload)
    } catch (err) {
      logger('quotas.cache', 'Failed to persist quotas-cache.json', {
        code: extractErrorCode(err),
      })
    }
  })
  bucket.writeChain = writeOp.catch(() => {})
  return writeOp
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

function decorateProviderQuota(
  def: InternalQuotaProviderEntry,
  raw: ProviderQuotaResult,
  extra: Partial<ProviderQuotaResult> = {},
): ProviderQuotaResult {
  return {
    ...raw,
    id: def.id,
    provider: def.id,
    label: def.label,
    accentColor: def.accentColor,
    builtin: Boolean(def.builtin),
    kind: raw.kind || def.kind,
    ...extra,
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
  const onChange = typeof options.onChange === 'function' ? options.onChange : () => {}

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
    combinedErased.delete('claude')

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
    return {
      ok: true,
      status: 200,
      ...registry.listQuotaProviders(persisted),
    }
  }

  return { ok: false, status: 400, error: `不支持的 action: ${action || '(empty)'}` }
}

function racePromiseWithBudget<T>(
  promise: Promise<T>,
  budgetMs: number,
  signal: AbortSignal | undefined,
  onTimeout: () => T,
  onAbort: () => T,
): Promise<T> {
  if (signal?.aborted) return Promise.resolve(onAbort())
  return new Promise<T>((resolve, reject) => {
    let settled = false
    const cleanup = () => {
      clearTimeout(timer)
      if (signal) {
        try { signal.removeEventListener('abort', handleAbort) } catch {}
      }
    }
    const handleAbort = () => {
      if (settled) return
      settled = true
      cleanup()
      resolve(onAbort())
    }
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      cleanup()
      resolve(onTimeout())
    }, Math.max(1, Math.floor(budgetMs)))
    if (signal) {
      signal.addEventListener('abort', handleAbort, { once: true })
    }
    promise.then(
      (val) => {
        if (settled) return
        settled = true
        cleanup()
        resolve(val)
      },
      (err) => {
        if (settled) return
        settled = true
        cleanup()
        reject(err)
      },
    )
  })
}

async function executeProviderRefresh(
  def: InternalQuotaProviderEntry,
  bucket: QuotaCacheBucket,
  filePath: string | null,
  ctx: QuotaHostContextLike | null,
  helpers: QuotaReadHelpers,
  now: number,
  logger: typeof logWarn,
): Promise<ProviderQuotaResult> {
  const effectiveBudgetMs = typeof helpers.budgetMs === 'number' && helpers.budgetMs > 0
    ? Math.floor(helpers.budgetMs)
    : DEFAULT_QUOTA_REFRESH_BUDGET_MS
  const callerSignal = helpers.signal
  if (callerSignal?.aborted) {
    return decorateProviderQuota(def, unavailable(def.id, 'aborted'), {
      updatedAt: now,
      cached: false,
      refreshing: false,
    })
  }

  const existingTask = bucket.inFlight.get(def.id)
  if (existingTask) {
    return racePromiseWithBudget(
      existingTask,
      effectiveBudgetMs,
      callerSignal,
      () => {
        const prev = bucket.providers.get(def.id)
        if (prev && prev.available) {
          return decorateProviderQuota(def, prev, { cached: true, refreshing: false, stale: true, lastError: 'timeout' })
        }
        return decorateProviderQuota(def, unavailable(def.id, 'timeout'), { updatedAt: now, cached: false, refreshing: false })
      },
      () => decorateProviderQuota(def, unavailable(def.id, 'aborted'), { updatedAt: now, cached: false, refreshing: false }),
    )
  }

  const taskController = new AbortController()
  const onCallerAbort = () => {
    if (!taskController.signal.aborted) taskController.abort(callerSignal?.reason)
  }
  if (callerSignal) {
    callerSignal.addEventListener('abort', onCallerAbort, { once: true })
  }
  const budgetTimer = setTimeout(() => {
    if (!taskController.signal.aborted) taskController.abort(new Error('budget-timeout'))
  }, effectiveBudgetMs)
  const taskHelpers: QuotaReadHelpers = {
    ...helpers,
    budgetMs: effectiveBudgetMs,
    signal: taskController.signal,
  }

  const task = (async (): Promise<ProviderQuotaResult> => {
    let fresh: ProviderQuotaResult
    try {
      const raw = await racePromiseWithBudget(
        def.read(ctx, taskHelpers),
        effectiveBudgetMs,
        callerSignal,
        () => unavailable(def.id, 'timeout'),
        () => unavailable(def.id, 'aborted'),
      )
      const base = raw && typeof raw === 'object' ? raw : unavailable(def.id, 'bad-response')
      fresh = decorateProviderQuota(def, base)
    } catch (err) {
      if (callerSignal?.aborted) {
        fresh = decorateProviderQuota(def, unavailable(def.id, 'aborted'))
      } else {
        logger('quotas.read', `Quota reader failed for ${def.id}`, {
          provider: def.id,
          code: extractErrorCode(err),
        })
        fresh = decorateProviderQuota(def, unavailable(def.id, 'unreachable'))
      }
    } finally {
      clearTimeout(budgetTimer)
      if (callerSignal) {
        try { callerSignal.removeEventListener('abort', onCallerAbort) } catch {}
      }
    }

    const refreshedAt = typeof fresh.updatedAt === 'number' && Number.isFinite(fresh.updatedAt) && fresh.updatedAt > 0
      ? Math.floor(fresh.updatedAt)
      : now

    if (fresh.available) {
      const stored: ProviderQuotaResult = {
        ...fresh,
        updatedAt: refreshedAt,
        cached: false,
        refreshing: false,
        stale: false,
      }
      delete stored.lastError
      bucket.failures.delete(def.id)
      bucket.providers.set(def.id, stored)
      await persistCacheBucket(filePath, bucket, refreshedAt, logger)
      return stored
    }

    if (fresh.reason === 'aborted' || callerSignal?.aborted) {
      return decorateProviderQuota(def, unavailable(def.id, 'aborted'), {
        updatedAt: refreshedAt,
        cached: false,
        refreshing: false,
      })
    }

    const failureReason = fresh.reason || 'unavailable'
    const unavailableResult = decorateProviderQuota(def, fresh, {
      updatedAt: refreshedAt,
      cached: false,
      refreshing: false,
    })
    bucket.failures.set(def.id, {
      reason: failureReason,
      failedAt: refreshedAt,
      unavailableResult,
    })

    // Refresh failed or unavailable: keep last valid cached snapshot if present, while preserving failure marker
    const prev = bucket.providers.get(def.id)
    if (prev && prev.available) {
      return decorateProviderQuota(def, prev, {
        cached: true,
        refreshing: false,
        stale: true,
        lastError: failureReason,
      })
    }

    return unavailableResult
  })()

  bucket.inFlight.set(def.id, task)
  try {
    return await task
  } finally {
    if (bucket.inFlight.get(def.id) === task) {
      bucket.inFlight.delete(def.id)
    }
  }
}

export async function getProviderQuotaSnapshot(
  providerId: string,
  options: RefreshProviderQuotaOptions = {},
): Promise<ProviderQuotaRefreshResult> {
  const normalizedId = typeof providerId === 'string' ? providerId.trim().toLowerCase() : ''
  if (!validateProviderId(normalizedId)) {
    return { ok: false, status: 400, providerId: normalizedId, error: '无效的额度源 id' }
  }
  const {
    logger = logWarn,
    registry = defaultRegistry,
    configPath = undefined,
    cachePath = undefined,
  } = options

  const persisted = configPath === null ? null : await loadQuotaProvidersConfig({ configPath })
  const state = registry.buildActiveEntries(persisted)
  const def = state.ordered.find((entry) => entry.id === normalizedId)
  if (!def) {
    return { ok: false, status: 404, providerId: normalizedId, error: `未找到启用的额度源: ${normalizedId}` }
  }

  const filePath = resolveQuotasCachePath(cachePath)
  const bucket = await ensureCacheBucketLoaded(filePath, logger)
  const cached = bucket.providers.get(def.id)
  const lastFailure = bucket.failures.get(def.id)
  const refreshing = bucket.inFlight.has(def.id)

  if (cached && cached.available) {
    const hasRecentFailure = Boolean(lastFailure && lastFailure.failedAt >= (cached.updatedAt || 0))
    const quota = decorateProviderQuota(def, cached, {
      cached: true,
      refreshing,
      ...(hasRecentFailure && lastFailure
        ? { stale: true, lastError: lastFailure.reason }
        : {}),
    })
    return {
      ok: true,
      status: 200,
      providerId: def.id,
      quota,
      updatedAt: quota.updatedAt,
      cached: true,
      ...(hasRecentFailure && lastFailure ? { refreshFailed: true, reason: lastFailure.reason } : {}),
    }
  }

  if (lastFailure) {
    const failedQuota = decorateProviderQuota(def, lastFailure.unavailableResult, {
      updatedAt: lastFailure.failedAt,
      cached: false,
      refreshing,
    })
    return {
      ok: true,
      status: 200,
      providerId: def.id,
      quota: failedQuota,
      updatedAt: lastFailure.failedAt,
      cached: false,
      refreshFailed: true,
      reason: lastFailure.reason,
    }
  }

  const placeholder = decorateProviderQuota(def, unavailable(def.id, 'pending'), {
    cached: false,
    refreshing,
  })
  return {
    ok: true,
    status: 200,
    providerId: def.id,
    quota: placeholder,
    cached: false,
  }
}

export async function refreshProviderQuota(
  providerId: string,
  options: RefreshProviderQuotaOptions = {},
): Promise<ProviderQuotaRefreshResult> {
  const normalizedId = typeof providerId === 'string' ? providerId.trim().toLowerCase() : ''
  if (!validateProviderId(normalizedId)) {
    return { ok: false, status: 400, providerId: normalizedId, error: '无效的额度源 id' }
  }

  const {
    ctx = null,
    now = Date.now(),
    fetchImpl = fetch,
    readDsh = null,
    readCodex = null,
    readAntigravity = null,
    readPersonaConfig = null,
    logger = logWarn,
    registry = defaultRegistry,
    configPath = undefined,
    cachePath = undefined,
    signal = undefined,
    budgetMs = DEFAULT_QUOTA_REFRESH_BUDGET_MS,
  } = options

  if (signal?.aborted) {
    return { ok: false, status: 499, providerId: normalizedId, error: 'request-aborted', reason: 'aborted' }
  }

  const persisted = configPath === null ? null : await loadQuotaProvidersConfig({ configPath })
  const state = registry.buildActiveEntries(persisted)
  const def = state.ordered.find((entry) => entry.id === normalizedId)
  if (!def) {
    return { ok: false, status: 404, providerId: normalizedId, error: `未找到启用的额度源: ${normalizedId}` }
  }

  const filePath = resolveQuotasCachePath(cachePath)
  const bucket = await ensureCacheBucketLoaded(filePath, logger)
  const helpers: QuotaReadHelpers = {
    fetchImpl,
    readDsh,
    readCodex,
    readAntigravity,
    readPersonaConfig,
    signal,
    budgetMs,
  }

  const quota = await executeProviderRefresh(def, bucket, filePath, ctx, helpers, now, logger)
  if (signal?.aborted || (!quota.available && quota.reason === 'aborted')) {
    return {
      ok: false,
      status: 499,
      providerId: def.id,
      quota,
      updatedAt: quota.updatedAt ?? now,
      cached: false,
      refreshFailed: true,
      reason: 'aborted',
      error: 'request-aborted',
    }
  }
  const refreshFailed = Boolean(quota.stale || !quota.available)
  return {
    ok: true,
    status: 200,
    providerId: def.id,
    quota,
    updatedAt: quota.updatedAt ?? now,
    cached: Boolean(quota.cached),
    refreshFailed,
    ...(quota.lastError
      ? { reason: quota.lastError }
      : (!quota.available && quota.reason ? { reason: quota.reason } : {})),
  }
}

export async function getQuotasSnapshot(options: GetQuotasSnapshotOptions = {}): Promise<QuotasSnapshot> {
  const {
    ctx = null,
    bypassCache = false,
    now = Date.now(),
    fetchImpl = fetch,
    readDsh = null,
    readCodex = null,
    readAntigravity = null,
    readPersonaConfig = null,
    logger = logWarn,
    registry = defaultRegistry,
    configPath = undefined,
    cachePath = undefined,
    signal = undefined,
    budgetMs = DEFAULT_QUOTA_REFRESH_BUDGET_MS,
  } = options

  const persisted = configPath === null
    ? null
    : await loadQuotaProvidersConfig({ configPath })
  const state = registry.buildActiveEntries(persisted)
  const filePath = resolveQuotasCachePath(cachePath)
  const bucket = await ensureCacheBucketLoaded(filePath, logger)
  const helpers: QuotaReadHelpers = {
    fetchImpl,
    readDsh,
    readCodex,
    readAntigravity,
    readPersonaConfig,
    signal,
    budgetMs,
  }

  let providers: ProviderQuotaResult[]

  if (bypassCache) {
    const settled = await Promise.allSettled(
      state.ordered.map((def) => executeProviderRefresh(def, bucket, filePath, ctx, helpers, now, logger)),
    )
    providers = settled.map((item, idx) => {
      if (item.status === 'fulfilled') return item.value
      const def = state.ordered[idx]
      logger('quotas.read', `Quota reader rejected for ${def.id}`, {
        provider: def.id,
        code: extractErrorCode(item.reason),
      })
      const prev = bucket.providers.get(def.id)
      if (prev && prev.available) {
        return decorateProviderQuota(def, prev, { cached: true, stale: true, lastError: 'unreachable' })
      }
      return decorateProviderQuota(def, unavailable(def.id, 'unreachable'))
    })
  } else {
    // Instant snapshot return from persisted/memory cache (preserving recent failure markers per provider)
    providers = state.ordered.map((def) => {
      const cached = bucket.providers.get(def.id)
      const lastFailure = bucket.failures.get(def.id)
      const refreshing = bucket.inFlight.has(def.id)
      if (cached && cached.available) {
        const hasRecentFailure = Boolean(lastFailure && lastFailure.failedAt >= (cached.updatedAt || 0))
        return decorateProviderQuota(def, cached, {
          cached: true,
          refreshing,
          ...(hasRecentFailure && lastFailure
            ? { stale: true, lastError: lastFailure.reason }
            : {}),
        })
      }
      if (lastFailure) {
        return decorateProviderQuota(def, lastFailure.unavailableResult, {
          updatedAt: lastFailure.failedAt,
          cached: false,
          refreshing,
        })
      }
      return decorateProviderQuota(def, unavailable(def.id, 'pending'), {
        cached: false,
        refreshing,
      })
    })
  }

  const byId = new Map(providers.map((p) => [p.id || p.provider, p]))
  const builtinSnapshot = (id: string): ProviderQuotaResult => {
    const hit = byId.get(id)
    if (hit) return hit
    return { available: false, provider: id, reason: 'erased', erased: true }
  }

  let latestUpdatedAt = 0
  for (const p of providers) {
    if (typeof p.updatedAt === 'number' && p.updatedAt > latestUpdatedAt) {
      latestUpdatedAt = p.updatedAt
    }
  }

  return {
    ok: true,
    generatedAt: latestUpdatedAt > 0 ? latestUpdatedAt : now,
    hideUnavailable: state.hideUnavailable,
    erasedIds: state.erasedIds,
    providers,
    dsh: builtinSnapshot('dsh'),
    codex: builtinSnapshot('codex'),
    antigravity: builtinSnapshot('antigravity'),
    anyAvailable: providers.some((p) => Boolean(p?.available)),
  }
}
