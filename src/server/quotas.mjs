import { spawn } from 'node:child_process'
import { accessSync, constants as fsConstants } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

import { DEFAULT_QUOTAS_CACHE_TTL_MS } from './constants.mjs'
import { extractErrorCode, logWarn } from './logger.mjs'

const CLI_TIMEOUT_MS = 8_000
const BALANCE_FETCH_TIMEOUT_MS = 8_000

let quotasCache = null
let inFlightQuotas = null

export function clearQuotasCache() {
  quotasCache = null
  inFlightQuotas = null
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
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
  if (/five\s+hour/iu.test(label)) return 'five-hour'
  return null
}

/**
 * 解析 `agy usage` 制表符输出
 */
export function parseAntigravityUsage(text) {
  if (typeof text !== 'string') return unavailable('antigravity', 'bad-response')
  const windows = []
  for (const line of text.split(/\r?\n/u)) {
    const parts = line.split('\t')
    if (parts.length < 4) continue
    const group = parts[0].trim()
    const id = usageWindowId(parts[1].trim())
    const remainingMatch = /^\s*(\d+(?:\.\d+)?)%\s*$/u.exec(parts[2])
    const resetsAt = parts[3].trim()
    if (!group || !id || !remainingMatch || !/^\d{4}-\d{2}-\d{2}T/u.test(resetsAt)) continue
    const remainingPercent = Number(remainingMatch[1])
    if (!Number.isFinite(remainingPercent) || remainingPercent < 0 || remainingPercent > 100) continue
    windows.push({
      group,
      id,
      remainingPercent: Math.round(remainingPercent),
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

async function resolveDeepSeekKeys(ctx) {
  const preferred = []
  const fallback = []
  const pushUnique = (list, value) => {
    if (typeof value !== 'string') return
    const trimmed = value.trim()
    if (trimmed !== '' && !preferred.includes(trimmed) && !fallback.includes(trimmed)) {
      list.push(trimmed)
    }
  }
  try {
    const settings = ctx?.get?.('settings')
    const credentials = ctx?.get?.('credentials')
    const rows = typeof settings?.describe === 'function' ? settings.describe() : []
    for (const row of Array.isArray(rows) ? rows : []) {
      const ref = row?.apiKeyEnv
      if (typeof ref !== 'string' || ref === '') continue
      if (typeof credentials?.resolve !== 'function') continue
      const resolved = await credentials.resolve(ref)
      const hint = `${row?.id ?? ''} ${row?.name ?? ''} ${row?.provider ?? ''} ${row?.baseUrl ?? ''} ${ref}`.toLowerCase()
      pushUnique(hint.includes('deepseek') ? preferred : fallback, resolved?.value)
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
            clientInfo: { name: 'dsh-persona-panel', version: '0.11.0' },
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

async function readAntigravityQuota() {
  const result = await runLocalCommand('agy', ['usage'])
  if (!result.ok && result.stdout.trim() === '') {
    return unavailable('antigravity', result.reason || 'unavailable')
  }
  const parsed = parseAntigravityUsage(result.stdout)
  return parsed.available ? parsed : unavailable('antigravity', parsed.reason ?? result.reason ?? 'unavailable')
}

/**
 * 聚合 DSH 余额与 Codex / Antigravity 额度（带 TTL 缓存与优雅降级）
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
  } = options

  if (!bypassCache && quotasCache !== null && now - quotasCache.at < cacheTtlMs) {
    return quotasCache.value
  }
  if (!bypassCache && inFlightQuotas !== null) {
    return inFlightQuotas
  }

  const run = (async () => {
    const safeRead = async (provider, fn) => {
      try {
        return await fn()
      } catch (err) {
        logger('quotas.read', `Quota reader failed for ${provider}`, {
          provider,
          code: extractErrorCode(err),
        })
        return unavailable(provider, 'unreachable')
      }
    }

    const [dsh, codex, antigravity] = await Promise.all([
      safeRead('dsh', () => (typeof readDsh === 'function' ? readDsh() : readDshBalance(ctx, fetchImpl))),
      safeRead('codex', () => (typeof readCodex === 'function' ? readCodex() : readCodexQuota())),
      safeRead('antigravity', () =>
        typeof readAntigravity === 'function' ? readAntigravity() : readAntigravityQuota(),
      ),
    ])

    const value = {
      ok: true,
      generatedAt: now,
      dsh,
      codex,
      antigravity,
      anyAvailable: Boolean(dsh?.available || codex?.available || antigravity?.available),
    }
    quotasCache = { at: now, value }
    return value
  })()

  inFlightQuotas = run
  try {
    return await run
  } finally {
    if (inFlightQuotas === run) inFlightQuotas = null
  }
}
