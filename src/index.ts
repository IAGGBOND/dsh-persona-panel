import { readHubOverview } from './server/hub-overview'
import {
  ANALYTICS_PATH,
  ARCHIVE_PATH,
  ATTENTION_PATH,
  CLAUDE_QUOTA_CACHE_FILE,
  CLAUDE_QUOTA_REFRESH_PATH,
  DEFAULT_MACHINE_ID,
  FILE_PATH,
  LAUNCH_PATH,
  PLUGIN_NAME,
  PLUGIN_VERSION,
  PROMOTE_PATH,
  PROXY_AUTH_PLACEHOLDER_TOKEN,
  QUOTAS_PATH,
  QUOTA_PROVIDERS_FILE,
  QUOTA_PROVIDERS_PATH,
  SESSIONS_PATH,
  SETTINGS_FILE,
  SETTINGS_PATH,
  TOKEN_PATH,
  TELEMETRY_PATH,
  classifySource,
  folderName,
} from './server/constants'
import {
  BUILTIN_ENGINES,
  LEGACY_SOURCE_IDS,
  addEngineAdapter,
  createEngineRegistry,
  eraseEngineAdapter,
  getEngineMeta,
  listEngineAdapters,
  normalizeDynamicEngineId,
  pickDeterministicColor,
  resetDefaultEngineRegistry,
  restoreEngineAdapter,
  syncEngineRegistryFromSettings,
  validateCustomEngine,
} from './server/engines'
import {
  DEFAULT_HOME_SECTIONS,
  DEFAULT_ROUTES,
  DEFAULT_SETTINGS,
  DEFAULT_STALE_SESSION_ARCHIVE_DAYS,
  GLASS_PRESETS,
  MAX_STALE_SESSION_ARCHIVE_DAYS,
  MIN_STALE_SESSION_ARCHIVE_DAYS,
  clearSettingsCache,
  getEffectiveSettings,
  getEffectiveSettingsState,
  getEffectiveSettingsSync,
  getPluginConfig,
  handleSettingsMutation,
  loadPersistedSettings,
  mergeSettingsLayers,
  savePersistedSettings,
  setPluginConfig,
  validateRoutePath,
  validateSettingsPatch,
} from './server/settings'
import {
  formatHostHeader,
  isLoopbackHost,
  normalizeHttpOrigin,
  normalizeParentOrigin,
  parsePersonaUrl,
  validateExternalBase,
  validateReadRequest,
  validateWriteRequest,
} from './server/security'
import {
  clearPersonaConfigCache,
  environmentToken,
  probePersonaHealth,
  readLocalPersonaConfig,
  readTokenStatus,
  writePersonaToken,
} from './server/config'
import {
  GLASS_THEME_INJECT,
  GLASS_THEME_PRESETS,
  GLASS_THEME_VARS,
  buildDarkBootScript,
  buildGlassThemeInject,
  getGlassThemeVars,
  injectGlassThemeHtml,
  normalizeGlassPreset,
} from './server/boot-inject'
import {
  MAX_PLAUSIBLE_TPS,
  computeEffectiveTurnMetrics,
  createTelemetryTracker,
  extractSendTarget,
} from './server/telemetry'
import {
  archiveStalePersonaSessions,
  filterStaleSessions,
  isInternalAssistantSession,
  isNoiseExternalSession,
  isSessionStaleForArchive,
  isSubagentSession,
  normalizeExternalItem,
  readExternalSessions,
  togglePersonaArchive,
} from './server/sessions'
import {
  buildCrossEngineAnalytics,
  clearAnalyticsCache,
} from './server/analytics'
import {
  buildPromoteDraft,
  clearAttentionCache,
  getAttentionSnapshot,
  promoteDshSession,
} from './server/attention'
import {
  addQuotaProvider,
  clearQuotasCache,
  createQuotaRegistry,
  eraseQuotaProvider,
  extractSafeJsonPath,
  getQuotaProvidersState,
  getQuotasSnapshot,
  handleQuotaProvidersMutation,
  listQuotaProviders,
  loadQuotaProvidersConfig,
  parseAccountBalance,
  parseAntigravityUsage,
  parseAntigravityUsageJson,
  parseCodexRateLimits,
  parsePersonaClaudeQuota,
  parsePlatformBalance,
  readAntigravityQuota,
  readClaudeQuota,
  readClaudeQuotaCache,
  refreshClaudeQuota,
  resetClaudeRefreshCooldown,
  resolveClaudeQuotaCachePath,
  resolveDeepSeekKeys,
  restoreQuotaProvider,
  saveQuotaProvidersConfig,
  validateCustomHttpProvider,
  validateSanitizedClaudeQuotaPayload,
  type QuotaHostContextLike,
} from './server/quotas'
import { rewriteUpstreamPathWithToken, startGlassProxy } from './server/proxy'
import {
  isSensitivePath,
  readDshLedgerCwds,
  resolveAllowedRoots,
  serveLocalFile,
} from './server/file-preview'
import { extractErrorCode, logWarn } from './server/logger'

export interface CordisRouteConfig {
  path: string
  methods: string[]
  requestBody?: string
  fetch: (request: Request) => Promise<Response>
}

export interface CordisConnectionService {
  fetch?: {
    register?: (route: CordisRouteConfig) => (() => void) | void
    add?: (route: CordisRouteConfig) => (() => void) | void
  }
}

export interface CordisContextLike extends QuotaHostContextLike {
  effect(fn: () => (() => void) | void, label?: string): void
  inject(deps: string[], fn: (scoped: CordisContextLike) => void): void
  get(name: 'connection'): CordisConnectionService | undefined
  get(name: string): unknown
}

export const name = PLUGIN_NAME
export {
  PLUGIN_VERSION,
  LAUNCH_PATH,
  SESSIONS_PATH,
  FILE_PATH,
  TELEMETRY_PATH,
  ARCHIVE_PATH,
  ANALYTICS_PATH,
  ATTENTION_PATH,
  PROMOTE_PATH,
  QUOTAS_PATH,
  QUOTA_PROVIDERS_FILE,
  QUOTA_PROVIDERS_PATH,
  CLAUDE_QUOTA_CACHE_FILE,
  CLAUDE_QUOTA_REFRESH_PATH,
  SETTINGS_FILE,
  SETTINGS_PATH,
  TOKEN_PATH,
  PROXY_AUTH_PLACEHOLDER_TOKEN,
  classifySource,
  folderName,
  BUILTIN_ENGINES,
  LEGACY_SOURCE_IDS,
  createEngineRegistry,
  addEngineAdapter,
  eraseEngineAdapter,
  restoreEngineAdapter,
  listEngineAdapters,
  getEngineMeta,
  syncEngineRegistryFromSettings,
  resetDefaultEngineRegistry,
  normalizeDynamicEngineId,
  pickDeterministicColor,
  validateCustomEngine,
  DEFAULT_SETTINGS,
  DEFAULT_HOME_SECTIONS,
  DEFAULT_ROUTES,
  DEFAULT_STALE_SESSION_ARCHIVE_DAYS,
  MIN_STALE_SESSION_ARCHIVE_DAYS,
  MAX_STALE_SESSION_ARCHIVE_DAYS,
  GLASS_PRESETS,
  clearSettingsCache,
  setPluginConfig,
  getPluginConfig,
  loadPersistedSettings,
  savePersistedSettings,
  mergeSettingsLayers,
  getEffectiveSettings,
  getEffectiveSettingsSync,
  getEffectiveSettingsState,
  handleSettingsMutation,
  validateSettingsPatch,
  validateRoutePath,
  normalizeHttpOrigin,
  isLoopbackHost,
  formatHostHeader,
  parsePersonaUrl,
  validateExternalBase,
  validateReadRequest,
  validateWriteRequest,
  clearPersonaConfigCache,
  readLocalPersonaConfig,
  GLASS_THEME_VARS,
  GLASS_THEME_PRESETS,
  GLASS_THEME_INJECT,
  getGlassThemeVars,
  buildGlassThemeInject,
  normalizeGlassPreset,
  buildDarkBootScript,
  injectGlassThemeHtml,
  extractSendTarget,
  MAX_PLAUSIBLE_TPS,
  computeEffectiveTurnMetrics,
  createTelemetryTracker,
  isSubagentSession,
  isInternalAssistantSession,
  isNoiseExternalSession,
  isSessionStaleForArchive,
  filterStaleSessions,
  normalizeExternalItem,
  archiveStalePersonaSessions,
  togglePersonaArchive,
  clearAnalyticsCache,
  buildCrossEngineAnalytics,
  clearAttentionCache,
  getAttentionSnapshot,
  buildPromoteDraft,
  promoteDshSession,
  addQuotaProvider,
  clearQuotasCache,
  createQuotaRegistry,
  eraseQuotaProvider,
  extractSafeJsonPath,
  getQuotaProvidersState,
  getQuotasSnapshot,
  handleQuotaProvidersMutation,
  listQuotaProviders,
  loadQuotaProvidersConfig,
  parseAccountBalance,
  parsePlatformBalance,
  parseCodexRateLimits,
  parsePersonaClaudeQuota,
  parseAntigravityUsage,
  parseAntigravityUsageJson,
  readAntigravityQuota,
  readClaudeQuota,
  readClaudeQuotaCache,
  refreshClaudeQuota,
  resetClaudeRefreshCooldown,
  resolveClaudeQuotaCachePath,
  resolveDeepSeekKeys,
  restoreQuotaProvider,
  saveQuotaProvidersConfig,
  validateCustomHttpProvider,
  validateSanitizedClaudeQuotaPayload,
  rewriteUpstreamPathWithToken,
  startGlassProxy,
  isSensitivePath,
  resolveAllowedRoots,
  serveLocalFile,
}

export function apply(ctx: CordisContextLike, pluginConfig: Record<string, unknown> = {}): void {
  setPluginConfig(pluginConfig)
  syncEngineRegistryFromSettings(getEffectiveSettingsSync())
  const tracker = createTelemetryTracker()
  const proxy = startGlassProxy(tracker)
  ctx.effect(() => () => {
    tracker.close()
    proxy.close()
  }, 'dsh-persona-panel: glass proxy and telemetry')

  const getAllowedRoots = async (): Promise<string[]> => {
    let cwds = tracker.getKnownCwds()
    if (cwds.length === 0) {
      await tracker.pollNow()
      cwds = tracker.getKnownCwds()
    }
    const ledgerCwds = await readDshLedgerCwds()
    return [...cwds, ...ledgerCwds]
  }

  ctx.inject(['connection'], (scoped) => {
    const connection = scoped.get('connection')
    const register = connection?.fetch?.register ?? connection?.fetch?.add
    if (typeof register !== 'function' || !connection?.fetch) return
    const fetchRegistry = connection.fetch

    scoped.effect(
      () =>
        register.call(fetchRegistry, {
          path: LAUNCH_PATH,
          methods: ['POST'],
          requestBody: 'buffered',
          fetch: async (request) => {
            const writeCheck = validateWriteRequest(request)
            if (!writeCheck.ok) {
              return Response.json(
                { ok: false, error: writeCheck.error },
                { status: writeCheck.status, headers: { 'cache-control': 'no-store' } },
              )
            }
            const cfg = await readLocalPersonaConfig()
            let targetPath = '/a'
            let rawExternalBase: unknown = ''
            let rawParentOrigin = ''
            try {
              const body = await request.json() as Record<string, unknown>
              if (typeof body?.path === 'string' && body.path.startsWith('/') && !body.path.startsWith('//')) {
                targetPath = body.path
              }
              if (body?.externalBase !== undefined) {
                rawExternalBase = body.externalBase
              }
              if (typeof body?.parentOrigin === 'string') {
                rawParentOrigin = body.parentOrigin
              }
            } catch (err) {
              logWarn('route.launch', 'Ignored malformed JSON body on launch route', {
                route: LAUNCH_PATH,
                code: extractErrorCode(err),
              })
            }

            const extCheck = validateExternalBase(rawExternalBase, cfg.baseUrl)
            if (!extCheck.ok) {
              return Response.json(
                { ok: false, error: extCheck.error },
                { status: extCheck.status, headers: { 'cache-control': 'no-store' } },
              )
            }
            const externalBase = extCheck.baseUrl

            const reqOrigin = normalizeParentOrigin(request.headers.get('origin') || '') || normalizeParentOrigin(request.url)
            if (reqOrigin) {
              proxy.registerParentOrigin(reqOrigin)
            }
            const clientParentOrigin = normalizeParentOrigin(rawParentOrigin)
            if (clientParentOrigin) {
              proxy.registerParentOrigin(clientParentOrigin)
            }

            const token = cfg.token
            const online = await probePersonaHealth(cfg)
            const proxyPort = await proxy.getPort()
            const embedBase = proxyPort !== null ? `http://127.0.0.1:${proxyPort}` : externalBase
            const suffix = targetPath === '/' ? '' : targetPath

            return Response.json(
              {
                url: `${embedBase}${suffix}`,
                externalUrl: `${externalBase}${suffix}`,
                authenticated: token !== null,
                online,
                baseUrl: cfg.baseUrl,
                upstreamBase: cfg.baseUrl,
                machineId: DEFAULT_MACHINE_ID,
              },
              { headers: { 'cache-control': 'no-store' } },
            )
          },
        }),
      'dsh-persona-panel: launch route',
    )

    scoped.effect(
      () =>
        register.call(fetchRegistry, {
          path: SESSIONS_PATH,
          methods: ['GET'],
          requestBody: 'buffered',
          fetch: async (request) => {
            const url = new URL(request.url)
            const includeArchived = url.searchParams.get('includeArchived') === '1'
            return Response.json(
              await readExternalSessions(tracker, { includeArchived }),
              { headers: { 'cache-control': 'no-store' } },
            )
          },
        }),
      'dsh-persona-panel: sessions route',
    )

    scoped.effect(
      () =>
        register.call(fetchRegistry, {
          path: TELEMETRY_PATH,
          methods: ['GET'],
          requestBody: 'buffered',
          fetch: async (request) => {
            const url = new URL(request.url)
            const route = url.searchParams.get('route') ?? '/'
            const data = await tracker.getRouteTelemetry(route)
            return Response.json(data, { headers: { 'cache-control': 'no-store' } })
          },
        }),
      'dsh-persona-panel: telemetry route',
    )

    scoped.effect(
      () =>
        register.call(fetchRegistry, {
          path: ARCHIVE_PATH,
          methods: ['POST'],
          requestBody: 'buffered',
          fetch: async (request) => {
            const writeCheck = validateWriteRequest(request)
            if (!writeCheck.ok) {
              return Response.json(
                { ok: false, error: writeCheck.error },
                { status: writeCheck.status, headers: { 'cache-control': 'no-store' } },
              )
            }
            let body: Record<string, unknown> | null = null
            try {
              body = await request.json() as Record<string, unknown>
            } catch (err) {
              logWarn('route.archive', 'Rejected malformed JSON body on archive route', {
                route: ARCHIVE_PATH,
                code: extractErrorCode(err),
              })
              return Response.json(
                { ok: false, error: '无效的 JSON 请求体' },
                { status: 400, headers: { 'cache-control': 'no-store' } },
              )
            }
            if (body?.action === 'archiveStale') {
              const days = body?.days !== undefined ? Number(body.days) : undefined
              const dryRun = body?.dryRun === true
              const result = await archiveStalePersonaSessions({
                ...(days !== undefined ? { days } : {}),
                dryRun,
                tracker,
              })
              return Response.json(result, {
                status: result.status || (result.ok ? 200 : 500),
                headers: { 'cache-control': 'no-store' },
              })
            }
            const machineId = typeof body?.machineId === 'string' ? body.machineId.trim() : ''
            const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : ''
            const archived = body?.archived !== false
            const isAssistant = body?.assistant === true
            const result = await togglePersonaArchive(machineId, sessionId, archived, isAssistant, { tracker })
            return Response.json(result, {
              status: result.status || (result.ok ? 200 : 500),
              headers: { 'cache-control': 'no-store' },
            })
          },
        }),
      'dsh-persona-panel: archive route',
    )

    scoped.effect(
      () =>
        register.call(fetchRegistry, {
          path: ANALYTICS_PATH,
          methods: ['GET'],
          requestBody: 'buffered',
          fetch: async (request) => {
            const url = new URL(request.url)
            const range = url.searchParams.get('range') ?? '7d'
            const data = await buildCrossEngineAnalytics(range)
            return Response.json(data, { headers: { 'cache-control': 'no-store' } })
          },
        }),
      'dsh-persona-panel: analytics route',
    )

    scoped.effect(
      () =>
        register.call(fetchRegistry, {
          path: ATTENTION_PATH,
          methods: ['GET'],
          requestBody: 'buffered',
          fetch: async (request) => {
            const readCheck = validateReadRequest(request)
            if (!readCheck.ok) {
              return Response.json(
                { ok: false, error: readCheck.error },
                { status: readCheck.status, headers: { 'cache-control': 'no-store' } },
              )
            }
            const url = new URL(request.url)
            const bypassCache = url.searchParams.get('fresh') === '1'
            const proxyPort = await proxy.getPort()
            const data = await getAttentionSnapshot({
              bypassCache,
              proxyOnline: proxyPort !== null,
              tracker,
            })
            return Response.json(data, { headers: { 'cache-control': 'no-store' } })
          },
        }),
      'dsh-persona-panel: attention route',
    )

    scoped.effect(
      () =>
        register.call(fetchRegistry, {
          path: PROMOTE_PATH,
          methods: ['POST'],
          requestBody: 'buffered',
          fetch: async (request) => {
            const writeCheck = validateWriteRequest(request)
            if (!writeCheck.ok) {
              return Response.json(
                { ok: false, error: writeCheck.error },
                { status: writeCheck.status, headers: { 'cache-control': 'no-store' } },
              )
            }
            let body: Record<string, unknown> | null = null
            try {
              body = await request.json() as Record<string, unknown>
            } catch (err) {
              logWarn('route.promote', 'Rejected malformed JSON body on promote route', {
                route: PROMOTE_PATH,
                code: extractErrorCode(err),
              })
              return Response.json(
                { ok: false, error: '无效的 JSON 请求体' },
                { status: 400, headers: { 'cache-control': 'no-store' } },
              )
            }
            const result = await promoteDshSession(body || {})
            return Response.json(result, {
              status: result.status || (result.ok ? 200 : 500),
              headers: { 'cache-control': 'no-store' },
            })
          },
        }),
      'dsh-persona-panel: promote route',
    )

    scoped.effect(
      () =>
        register.call(fetchRegistry, {
          path: QUOTAS_PATH,
          methods: ['GET'],
          requestBody: 'buffered',
          fetch: async (request) => {
            const readCheck = validateReadRequest(request)
            if (!readCheck.ok) {
              return Response.json(
                { ok: false, error: readCheck.error },
                { status: readCheck.status, headers: { 'cache-control': 'no-store' } },
              )
            }
            const url = new URL(request.url)
            const bypassCache = url.searchParams.get('fresh') === '1'
            const data = url.searchParams.get('hub') === '1'
              ? await readHubOverview(await readLocalPersonaConfig())
              : await getQuotasSnapshot({ ctx, bypassCache })
            return Response.json(data, { headers: { 'cache-control': 'no-store' } })
          },
        }),
      'dsh-persona-panel: quotas route',
    )

    scoped.effect(
      () =>
        register.call(fetchRegistry, {
          path: CLAUDE_QUOTA_REFRESH_PATH,
          methods: ['POST'],
          requestBody: 'buffered',
          fetch: async (request) => {
            const writeCheck = validateWriteRequest(request)
            if (!writeCheck.ok) {
              return Response.json(
                { ok: false, error: writeCheck.error },
                { status: writeCheck.status, headers: { 'cache-control': 'no-store' } },
              )
            }
            const result = await refreshClaudeQuota()
            const status = result.ok ? 200 : (result.reason === 'timeout' ? 504 : 502)
            return Response.json(result, {
              status,
              headers: { 'cache-control': 'no-store' },
            })
          },
        }),
      'dsh-persona-panel: claude quota refresh route',
    )

    scoped.effect(
      () =>
        register.call(fetchRegistry, {
          path: QUOTA_PROVIDERS_PATH,
          methods: ['GET', 'POST', 'DELETE'],
          requestBody: 'buffered',
          fetch: async (request) => {
            if (request.method === 'GET') {
              const readCheck = validateReadRequest(request)
              if (!readCheck.ok) {
                return Response.json(
                  { ok: false, error: readCheck.error },
                  { status: readCheck.status, headers: { 'cache-control': 'no-store' } },
                )
              }
              const data = await getQuotaProvidersState()
              return Response.json(data, { headers: { 'cache-control': 'no-store' } })
            }

            const writeCheck = validateWriteRequest(request)
            if (!writeCheck.ok) {
              return Response.json(
                { ok: false, error: writeCheck.error },
                { status: writeCheck.status, headers: { 'cache-control': 'no-store' } },
              )
            }

            if (request.method === 'DELETE') {
              const url = new URL(request.url)
              let id = url.searchParams.get('id') || ''
              if (!id) {
                try {
                  const body = await request.json() as Record<string, unknown>
                  id = typeof body?.id === 'string' ? body.id : ''
                } catch {}
              }
              const result = await handleQuotaProvidersMutation({ action: 'erase', id })
              return Response.json(result, {
                status: result.status || (result.ok ? 200 : 400),
                headers: { 'cache-control': 'no-store' },
              })
            }

            let body: Record<string, unknown> | null = null
            try {
              body = await request.json() as Record<string, unknown>
            } catch (err) {
              logWarn('route.quotaProviders', 'Rejected malformed JSON body on quota providers route', {
                route: QUOTA_PROVIDERS_PATH,
                code: extractErrorCode(err),
              })
              return Response.json(
                { ok: false, error: '无效的 JSON 请求体' },
                { status: 400, headers: { 'cache-control': 'no-store' } },
              )
            }
            const result = await handleQuotaProvidersMutation(body || {})
            return Response.json(result, {
              status: result.status || (result.ok ? 200 : 400),
              headers: { 'cache-control': 'no-store' },
            })
          },
        }),
      'dsh-persona-panel: quota providers route',
    )

    scoped.effect(
      () =>
        register.call(fetchRegistry, {
          path: TOKEN_PATH,
          methods: ['POST', 'PUT'],
          requestBody: 'buffered',
          fetch: async (request) => {
            const headers = { 'cache-control': 'no-store' }
            const fail = (status: number, error: string) => Response.json({ ok: false, error }, { status, headers })
            if (!['POST', 'PUT'].includes(request.method)) return fail(405, 'method-not-allowed')
            const check = validateWriteRequest(request)
            if (!check.ok) return fail(check.status, check.status === 415 ? 'unsupported-content-type' : 'invalid-origin')
            if (environmentToken()) return fail(409, 'token-locked-by-env')
            const body = await request.json().catch(() => null) as { token?: unknown } | null
            if (typeof body?.token !== 'string' || /[^\x21-\x7e]/.test(body.token.trim())) {
              return fail(400, 'invalid-token')
            }
            try {
              await writePersonaToken(body.token)
              clearPersonaConfigCache()
              clearAttentionCache()
              clearQuotasCache()
              return Response.json({ ok: true, ...await readTokenStatus() }, { headers })
            } catch (err) {
              logWarn('route.token', 'Failed to write Persona credential', { code: extractErrorCode(err) })
              return fail(500, 'token-write-failed')
            }
          },
        }),
      'dsh-persona-panel: token route',
    )

    scoped.effect(
      () =>
        register.call(fetchRegistry, {
          path: SETTINGS_PATH,
          methods: ['GET', 'POST', 'PUT'],
          requestBody: 'buffered',
          fetch: async (request) => {
            if (request.method === 'GET') {
              const readCheck = validateReadRequest(request)
              if (!readCheck.ok) {
                return Response.json(
                  { ok: false, error: readCheck.error },
                  { status: readCheck.status, headers: { 'cache-control': 'no-store' } },
                )
              }
              const data = await getEffectiveSettingsState()
              return Response.json({ ...data, ...await readTokenStatus() }, { headers: { 'cache-control': 'no-store' } })
            }

            const writeCheck = validateWriteRequest(request)
            if (!writeCheck.ok) {
              return Response.json(
                { ok: false, error: writeCheck.error },
                { status: writeCheck.status, headers: { 'cache-control': 'no-store' } },
              )
            }

            let body: Record<string, unknown> | null = null
            try {
              body = await request.json() as Record<string, unknown>
            } catch (err) {
              logWarn('route.settings', 'Rejected malformed JSON body on settings route', {
                route: SETTINGS_PATH,
                code: extractErrorCode(err),
              })
              return Response.json(
                { ok: false, error: '无效的 JSON 请求体' },
                { status: 400, headers: { 'cache-control': 'no-store' } },
              )
            }

            const result = await handleSettingsMutation(body || {}, {
              onChange: () => {
                clearPersonaConfigCache()
                clearAttentionCache()
                clearAnalyticsCache()
                clearQuotasCache()
              },
            })
            return Response.json(result, {
              status: ('status' in result && result.status) ? result.status : (result.ok ? 200 : 400),
              headers: { 'cache-control': 'no-store' },
            })
          },
        }),
      'dsh-persona-panel: settings route',
    )

    scoped.effect(
      () =>
        register.call(fetchRegistry, {
          path: FILE_PATH,
          methods: ['GET'],
          requestBody: 'buffered',
          fetch: async (request) => serveLocalFile(request, { getAllowedRoots }),
        }),
      'dsh-persona-panel: file preview route',
    )
  })
}

export default { name, apply }
