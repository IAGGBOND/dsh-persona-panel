import { spawn } from 'node:child_process'
import { accessSync, constants as fsConstants } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'

import {
  DEFAULT_QUOTAS_CACHE_TTL_MS,
  PLUGIN_VERSION,
  QUOTA_PROVIDERS_FILE,
} from './constants.mjs'
import { extractErrorCode, logWarn } from './logger.mjs'

const CLI_TIMEOUT_MS = 8_000
const BALANCE_FETCH_TIMEOUT_MS = 8_000

const PROVIDER_ID_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/u
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/u
const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/u
const HEADER_NAME_RE = /^[A-Za-z0-9-]+$/u
const FORBIDDEN_PATH_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype'])
const FORBIDDEN_SECRET_KEYS = new Set(['apikey', 'api_key', 'token', 'secret', 'password', 'authorization'])
const FORBIDDEN_EXEC_KEYS = new Set(['command', 'cmd', 'exec', 'shell', 'script', 'spawn', 'args'])
const ALLOWED_DISPLAY_MODES = new Set(['money', 'percent', 'metric'])
const DEFAULT_CUSTOM_ACCENT = '#38bdf8'

let quotasCache = null
let inFlightQuotas = null

export function clearQuotasCache() {
  quotasCache = null
  inFlightQuotas = null
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function round2(value) {
  return Math.round(value * 100) / 100
}

function clampPercent(value) {
  const n = finiteNumber(value)
  return n === null || n < 0 || n > 100 ? null : Math.round(n)
}

function normalizeResetEpoch(value) {
  const n = finiteNumber(value)
  return n === null || n <= 0 ? null : Math.floor(n)
}

function unavailable(provider, reason) {
  return { available: false, provider, reason }
}

function normalizeAccentColor(color, fallback = DEFAULT_CUSTOM_ACCENT) {
  if (typeof color === 'string' && HEX_COLOR_RE.test(color.trim())) {
    return color.trim()
  }
  return fallback
}

export function slugifyProviderId(label) {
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

export function validateProviderId(id) {
  return typeof id === 'string' && PROVIDER_ID_RE.test(id.trim())
}

export function validateSafeJsonPath(pathStr) {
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

/**
 * 安全点号路径取值：仅沿对象自身属性（hasOwnProperty）或数组数字下标访问，严禁原型链穿越
 */
export function extractSafeJsonPath(payload, pathStr) {
  const check = validateSafeJsonPath(pathStr)
  if (!check.ok) return undefined
  let current = payload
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
    current = current[seg]
  }
  return current
}

/**
 * 校验并规范化自定义 HTTP JSON 额度源定义（防 RCE、零明文密钥）
 */
export function validateCustomHttpProvider(input, options = {}) {
  const { builtinIds = new Set(['antigravity', 'codex', 'dsh']) } = options
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: '自定义额度源配置必须为对象' }
  }

  for (const key of Object.keys(input)) {
    const lower = key.toLowerCase()
    if (FORBIDDEN_EXEC_KEYS.has(lower)) {
      return { ok: false, error: `安全限制：禁止声明命令执行字段 "${key}"` }
    }
    if (FORBIDDEN_SECRET_KEYS.has(lower)) {
      return { ok: false, error: `安全限制：禁止传入明文密钥字段 "${key}"，请改用 apiKeyEnv 指定环境变量名` }
    }
  }

  const label = typeof input.label === 'string' ? input.label.trim() : ''
  if (!label || label.length > 64) {
    return { ok: false, error: '展示名称 label 不能为空且不超过 64 字符' }
  }

  const rawId = typeof input.id === 'string' && input.id.trim() !== ''
    ? input.id.trim().toLowerCase()
    : slugifyProviderId(label)
  if (!validateProviderId(rawId)) {
    return { ok: false, error: '额度源 id 须匹配 ^[a-z0-9][a-z0-9_-]{0,47}$' }
  }
  if (builtinIds.has(rawId)) {
    return { ok: false, error: `id "${rawId}" 为内置额度源保留标识` }
  }

  const displayMode = typeof input.displayMode === 'string' && input.displayMode.trim() !== ''
    ? input.displayMode.trim().toLowerCase()
    : 'metric'
  if (!ALLOWED_DISPLAY_MODES.has(displayMode)) {
    return { ok: false, error: 'displayMode 仅支持 money / percent / metric' }
  }

  const rawUrl = typeof input.url === 'string' ? input.url.trim() : ''
  if (!rawUrl) {
    return { ok: false, error: '接口 URL 不能为空' }
  }
  let parsedUrl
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

  const method = typeof input.method === 'string' && input.method.trim() !== ''
    ? input.method.trim().toUpperCase()
    : 'GET'
  if (method !== 'GET' && method !== 'POST') {
    return { ok: false, error: 'HTTP method 仅支持 GET 或 POST' }
  }

  let apiKeyEnv = ''
  if (input.apiKeyEnv !== undefined && input.apiKeyEnv !== null && String(input.apiKeyEnv).trim() !== '') {
    const candidate = String(input.apiKeyEnv).trim()
    if (!ENV_NAME_RE.test(candidate)) {
      return { ok: false, error: 'apiKeyEnv 须为合法环境变量名（^[A-Za-z_][A-Za-z0-9_]{0,63}$）' }
    }
    apiKeyEnv = candidate
  }

  let authHeader = 'Authorization'
  if (input.authHeader !== undefined && input.authHeader !== null && String(input.authHeader).trim() !== '') {
    const candidate = String(input.authHeader).trim()
    if (!HEADER_NAME_RE.test(candidate) || candidate.length > 64) {
      return { ok: false, error: 'authHeader 须为合法 HTTP 请求头名称' }
    }
    authHeader = candidate
  }

  const valuePathCheck = validateSafeJsonPath(input.valuePath)
  if (!valuePathCheck.ok) {
    return { ok: false, error: valuePathCheck.error }
  }

  let secondaryValuePath = ''
  if (
    input.secondaryValuePath !== undefined &&
    input.secondaryValuePath !== null &&
    String(input.secondaryValuePath).trim() !== ''
  ) {
    const secCheck = validateSafeJsonPath(String(input.secondaryValuePath))
    if (!secCheck.ok) {
      return { ok: false, error: `secondaryValuePath 无效：${secCheck.error}` }
    }
    secondaryValuePath = secCheck.path
  }

  const currency = typeof input.currency === 'string' ? input.currency.trim().slice(0, 12) : ''
  const unit = typeof input.unit === 'string' ? input.unit.trim().slice(0, 24) : ''
  const accentColor = normalizeAccentColor(input.accentColor, DEFAULT_CUSTOM_ACCENT)
  const order = finiteNumber(input.order)

  const sanitized = {
    id: rawId,
    label,
    accentColor,
    displayMode,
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

/**
 * 解析 DSH 宿主 deepseekAccount.getBalance() 返回值
 */
export function parseAccountBalance(outcome) {
  if (outcome?.status !== 'ready') return null
  const primary = Array.isArray(outcome.value) ? outcome.value : []
  const bonus = Array.isArray(outcome.bonusWallets) ? outcome.bonusWallets : []
  const all = [...primary, ...bonus].filter(
    (w) => typeof w?.currency === 'string' && Number.isFinite(Number(w?.balance)),
  )
  if (all.length === 0) return null
  const currency = all.some((w) => w.currency === 'CNY') ? 'CNY' : all[0].currency
  const sum = (list) =>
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

/**
 * 解析 DeepSeek 平台 /user/balance 响应
 */
export function parsePlatformBalance(body) {
  const infos = Array.isArray(body?.balance_infos) ? body.balance_infos : []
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

function normalizeCodexWindow(id, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const usedPercent = clampPercent(value.usedPercent)
  if (usedPercent === null) return null
  const windowDurationMins = finiteNumber(value.windowDurationMins)
  const resetsAt = normalizeResetEpoch(value.resetsAt)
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

/**
 * 解析 Codex app-server `account/rateLimits/read` 返回值
 */
export function parseCodexRateLimits(body) {
  const source = body?.rateLimitsByLimitId?.codex ?? body?.rateLimits
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    return unavailable('codex', 'bad-response')
  }
  const windows = [
    normalizeCodexWindow('primary', source.primary),
    normalizeCodexWindow('secondary', source.secondary),
  ].filter(Boolean)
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

function usageWindowId(label) {
  if (/weekly/iu.test(label)) return 'weekly'
  if (/(?:five[-_\s]*hour|\b5\s*h\b)/iu.test(label)) return 'five-hour'
  return null
}

function usageBucketWindowId(bucket) {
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

function fractionToRemainingPercent(fraction) {
  const frac = finiteNumber(fraction)
  if (frac === null || frac < 0 || frac > 1) return null
  if (frac === 0) return 0
  if (frac < 0.01) return 1
  return Math.min(100, Math.max(1, Math.round(frac * 100)))
}

function isValidIsoTimestamp(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/u.test(value) && !Number.isNaN(Date.parse(value))
}

/**
 * 解析 `agy usage --json` 结构化输出（提取 groups[].buckets[] 精确 remaining_fraction 与 reset_time）
 */
export function parseAntigravityUsageJson(payload) {
  let obj = payload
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
  const groups = obj?.command?.data?.groups ?? obj?.data?.groups ?? obj?.groups
  if (!Array.isArray(groups)) {
    if (typeof obj?.response === 'string' && obj.response.trim() !== '') {
      return parseAntigravityUsageTsv(obj.response)
    }
    return unavailable('antigravity', 'bad-response')
  }
  const windows = []
  for (const grp of groups) {
    const group = typeof grp?.name === 'string' ? grp.name.trim() : ''
    if (!group || !Array.isArray(grp?.buckets)) continue
    for (const bucket of grp.buckets) {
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
    if (typeof obj?.response === 'string' && obj.response.trim() !== '') {
      return parseAntigravityUsageTsv(obj.response)
    }
    return unavailable('antigravity', 'bad-response')
  }
  return {
    available: true,
    provider: 'antigravity',
    windows,
  }
}

function parseAntigravityUsageTsv(text) {
  if (typeof text !== 'string') return unavailable('antigravity', 'bad-response')
  const windows = []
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

/**
 * 解析 `agy usage --json` 或旧版制表符（TSV）输出
 */
export function parseAntigravityUsage(text) {
  if (typeof text !== 'string') return unavailable('antigravity', 'bad-response')
  if (text.trim().startsWith('{')) {
    const jsonParsed = parseAntigravityUsageJson(text)
    if (jsonParsed.available) return jsonParsed
  }
  return parseAntigravityUsageTsv(text)
}

function resolveLocalCommand(command) {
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

function runLocalCommand(command, args, timeoutMs = CLI_TIMEOUT_MS) {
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
    const finish = (value) => {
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
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.on('error', (err) => finish({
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

async function resolveSecretFromEnvRef(ctx, envName) {
  if (!envName || !ENV_NAME_RE.test(envName)) return null
  try {
    const credentials = ctx?.get?.('credentials')
    if (typeof credentials?.resolve === 'function') {
      const resolved = await credentials.resolve(envName)
      const secret = typeof resolved === 'string' ? resolved : resolved?.value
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

export async function resolveDeepSeekKeys(ctx) {
  const preferred = []
  const fallback = []
  const pushUnique = (list, value) => {
    if (typeof value !== 'string') return
    const trimmed = value.trim()
    if (trimmed !== '' && !preferred.includes(trimmed) && !fallback.includes(trimmed)) {
      list.push(trimmed)
    }
  }
  let credentials = null
  try {
    credentials = ctx?.get?.('credentials')
  } catch {}

  try {
    const settings = ctx?.get?.('settings')
    const rows = typeof settings?.describe === 'function' ? settings.describe() : []
    for (const row of Array.isArray(rows) ? rows : []) {
      const ref = row?.apiKeyEnv
      if (typeof ref !== 'string' || ref === '') continue
      if (typeof credentials?.resolve !== 'function') continue
      try {
        const resolved = await credentials.resolve(ref)
        const secret = typeof resolved === 'string' ? resolved : resolved?.value
        const hint = `${row?.id ?? ''} ${row?.name ?? ''} ${row?.provider ?? ''} ${row?.baseUrl ?? ''} ${ref}`.toLowerCase()
        pushUnique(hint.includes('deepseek') ? preferred : fallback, secret)
      } catch {}
    }
  } catch {}

  // 直接尝试解析 DEEPSEEK_API_KEY（兼容 ~/.dsh/.credentials.yaml 已配置但未出现在 settings.describe() 的场景）
  try {
    if (typeof credentials?.resolve === 'function') {
      const direct = await credentials.resolve('DEEPSEEK_API_KEY')
      const secret = typeof direct === 'string' ? direct : direct?.value
      pushUnique(preferred, secret)
    }
  } catch {}

  pushUnique(preferred, process.env.DEEPSEEK_API_KEY)
  return [...preferred, ...fallback]
}

async function readDshBalance(ctx, fetchImpl = fetch) {
  try {
    const account = ctx?.get?.('deepseekAccount')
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
    return unavailable('dsh', err?.name === 'TimeoutError' ? 'timeout' : 'unreachable')
  }
}

function readCodexQuota() {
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
    const finish = (value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try { child.kill('SIGTERM') } catch {}
      resolve(value)
    }
    const timer = setTimeout(() => finish(unavailable('codex', 'timeout')), CLI_TIMEOUT_MS)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      buffer += chunk
      let newline
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        let msg
        try { msg = JSON.parse(line) } catch { continue }
        if (msg?.id === 2) {
          if (msg.error !== undefined) finish(unavailable('codex', 'unavailable'))
          else finish(parseCodexRateLimits(msg.result))
          return
        }
      }
    })
    child.on('error', (err) => finish(unavailable('codex', err?.code === 'ENOENT' ? 'not-installed' : 'unreachable')))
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

export async function readAntigravityQuota(runCommandImpl = runLocalCommand) {
  const jsonResult = await runCommandImpl('agy', ['usage', '--json'])
  if (jsonResult.reason === 'not-installed') {
    return unavailable('antigravity', 'not-installed')
  }
  if (jsonResult.stdout && jsonResult.stdout.trim() !== '') {
    const parsedJson = parseAntigravityUsage(jsonResult.stdout)
    if (parsedJson.available) return parsedJson
  }

  // 回退兼容不支持 --json 的旧版 `agy usage` TSV 输出
  const tsvResult = await runCommandImpl('agy', ['usage'])
  if (!tsvResult.ok && tsvResult.stdout.trim() === '') {
    return unavailable('antigravity', tsvResult.reason || jsonResult.reason || 'unavailable')
  }
  const parsedTsv = parseAntigravityUsage(tsvResult.stdout)
  return parsedTsv.available
    ? parsedTsv
    : unavailable('antigravity', parsedTsv.reason ?? tsvResult.reason ?? jsonResult.reason ?? 'unavailable')
}

async function readCustomHttpProvider(def, ctx, helpers = {}) {
  const fetchImpl = helpers.fetchImpl ?? fetch
  const headers = { accept: 'application/json' }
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

    let secondaryNum = null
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
    return unavailable(def.id, err?.name === 'TimeoutError' ? 'timeout' : 'unreachable')
  }
}

function createBuiltinDefinitions() {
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

function resolveDefaultConfigPath(overridePath) {
  if (overridePath === null) return null
  if (typeof overridePath === 'string' && overridePath.trim() !== '') return overridePath
  if (typeof process.env.DSH_PERSONA_QUOTA_PROVIDERS_FILE === 'string' && process.env.DSH_PERSONA_QUOTA_PROVIDERS_FILE.trim() !== '') {
    return process.env.DSH_PERSONA_QUOTA_PROVIDERS_FILE.trim()
  }
  return QUOTA_PROVIDERS_FILE
}

function defaultPersistedConfig() {
  return {
    version: 1,
    erasedIds: [],
    hideUnavailable: false,
    customProviders: [],
  }
}

export async function loadQuotaProvidersConfig(options = {}) {
  const filePath = resolveDefaultConfigPath(options.configPath)
  if (!filePath) return defaultPersistedConfig()
  try {
    const raw = await readFile(filePath, 'utf8')
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return defaultPersistedConfig()
    }
    const erasedIds = Array.isArray(parsed.erasedIds)
      ? [...new Set(parsed.erasedIds.filter((id) => validateProviderId(id)).map((id) => id.trim().toLowerCase()))]
      : []
    const hideUnavailable = parsed.hideUnavailable === true
    const customProviders = []
    const seen = new Set()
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
    if (err?.code !== 'ENOENT') {
      logWarn('quotas.config', 'Failed to read quota-providers.json, using defaults', {
        code: extractErrorCode(err),
      })
    }
    return defaultPersistedConfig()
  }
}

export async function saveQuotaProvidersConfig(config, options = {}) {
  const filePath = resolveDefaultConfigPath(options.configPath)
  if (!filePath) return
  const payload = {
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

function toPublicProviderMeta(def) {
  return {
    id: def.id,
    label: def.label,
    accentColor: def.accentColor,
    kind: def.kind,
    order: def.order,
    builtin: Boolean(def.builtin),
    ...(def.customConfig ? { custom: true, displayMode: def.customConfig.displayMode, url: def.customConfig.url, method: def.customConfig.method, apiKeyEnv: def.customConfig.apiKeyEnv || '', authHeader: def.customConfig.authHeader || 'Authorization', valuePath: def.customConfig.valuePath, secondaryValuePath: def.customConfig.secondaryValuePath || '', currency: def.customConfig.currency || '', unit: def.customConfig.unit || '' } : {}),
  }
}

/**
 * 创建有序可扩展的额度提供方注册表（QuotaProviderRegistry）
 */
export function createQuotaRegistry(options = {}) {
  const builtins = new Map()
  for (const def of createBuiltinDefinitions()) {
    builtins.set(def.id, def)
  }

  const programmatic = new Map()
  const memoryErased = new Set()
  let memoryHideUnavailable = false
  let customCounter = 100
  const onChange = typeof options.onChange === 'function' ? options.onChange : clearQuotasCache

  function addQuotaProvider(definition) {
    if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
      throw new Error('Quota provider definition must be an object')
    }
    const id = typeof definition.id === 'string' ? definition.id.trim().toLowerCase() : ''
    if (!validateProviderId(id)) {
      throw new Error(`Invalid quota provider id: ${String(definition.id)}`)
    }
    const label = typeof definition.label === 'string' && definition.label.trim() !== '' ? definition.label.trim() : id
    if (typeof definition.read !== 'function') {
      throw new Error(`Quota provider "${id}" must provide a read(ctx, helpers) function`)
    }
    const existingBuiltin = builtins.get(id)
    const entry = {
      id,
      label,
      accentColor: normalizeAccentColor(definition.accentColor, existingBuiltin?.accentColor ?? DEFAULT_CUSTOM_ACCENT),
      kind: typeof definition.kind === 'string' && definition.kind.trim() !== '' ? definition.kind.trim() : 'metric',
      order: finiteNumber(definition.order) ?? existingBuiltin?.order ?? ++customCounter,
      builtin: definition.builtin === true || Boolean(existingBuiltin),
      read: definition.read,
    }
    programmatic.set(id, entry)
    memoryErased.delete(id)
    onChange()
    return toPublicProviderMeta(entry)
  }

  function eraseQuotaProvider(id) {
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

  function restoreQuotaProvider(id) {
    const normalized = typeof id === 'string' ? id.trim().toLowerCase() : ''
    if (!builtins.has(normalized)) return false
    const removed = memoryErased.delete(normalized)
    if (removed) onChange()
    return removed
  }

  function setHideUnavailable(flag) {
    memoryHideUnavailable = Boolean(flag)
    onChange()
    return memoryHideUnavailable
  }

  function buildActiveEntries(persisted = null) {
    const persistedErased = new Set(Array.isArray(persisted?.erasedIds) ? persisted.erasedIds : [])
    const combinedErased = new Set([...memoryErased, ...persistedErased])

    const activeMap = new Map()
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

  function listQuotaProviders(persisted = null) {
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

  function resetMemoryState() {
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
    hasBuiltin: (id) => builtins.has(id),
  }
}

const defaultRegistry = createQuotaRegistry({ onChange: clearQuotasCache })

export function addQuotaProvider(definition) {
  return defaultRegistry.addQuotaProvider(definition)
}

export function eraseQuotaProvider(id) {
  return defaultRegistry.eraseQuotaProvider(id)
}

export function restoreQuotaProvider(id) {
  return defaultRegistry.restoreQuotaProvider(id)
}

export function listQuotaProviders() {
  return defaultRegistry.listQuotaProviders()
}

export async function getQuotaProvidersState(options = {}) {
  const registry = options.registry ?? defaultRegistry
  const persisted = await loadQuotaProvidersConfig({ configPath: options.configPath })
  return {
    ok: true,
    ...registry.listQuotaProviders(persisted),
  }
}

export async function handleQuotaProvidersMutation(body, options = {}) {
  const registry = options.registry ?? defaultRegistry
  const configPath = options.configPath
  const action = typeof body?.action === 'string' ? body.action.trim().toLowerCase() : ''
  const persisted = await loadQuotaProvidersConfig({ configPath })

  if (action === 'erase') {
    const id = typeof body?.id === 'string' ? body.id.trim().toLowerCase() : ''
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
    // 1. 恢复被移除的内置源：{ action: 'add', id: 'codex' }
    if (typeof body?.id === 'string' && body.id.trim() !== '' && !body.provider) {
      const id = body.id.trim().toLowerCase()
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

    // 2. 新增或更新自定义 HTTP JSON 额度源：{ action: 'add', provider: { ... } }
    const candidate = body?.provider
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
    if (typeof body?.hideUnavailable !== 'boolean') {
      return { ok: false, status: 400, error: 'hideUnavailable 必须为布尔值' }
    }
    persisted.hideUnavailable = body.hideUnavailable
    registry.setHideUnavailable(body.hideUnavailable)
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

/**
 * 聚合所有活跃额度源快照（强容差 Promise.allSettled + TTL 缓存 + 向后兼容顶层字段）
 */
export async function getQuotasSnapshot(options = {}) {
  const {
    ctx = null,
    bypassCache = false,
    cacheTtlMs = DEFAULT_QUOTAS_CACHE_TTL_MS,
    now = Date.now(),
    fetchImpl = fetch,
    readDsh = null,
    readCodex = null,
    readAntigravity = null,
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

  const run = (async () => {
    const persisted = configPath === null
      ? null
      : await loadQuotaProvidersConfig({ configPath })
    const state = registry.buildActiveEntries(persisted)
    const helpers = { fetchImpl, readDsh, readCodex, readAntigravity }

    const settled = await Promise.allSettled(
      state.ordered.map(async (def) => {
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

    const providers = settled.map((item, idx) => {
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

    const byId = new Map(providers.map((p) => [p.id, p]))
    const builtinSnapshot = (id) => {
      if (byId.has(id)) return byId.get(id)
      return { available: false, provider: id, reason: 'erased', erased: true }
    }

    const value = {
      ok: true,
      generatedAt: now,
      hideUnavailable: state.hideUnavailable,
      erasedIds: state.erasedIds,
      providers,
      dsh: builtinSnapshot('dsh'),
      codex: builtinSnapshot('codex'),
      antigravity: builtinSnapshot('antigravity'),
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
