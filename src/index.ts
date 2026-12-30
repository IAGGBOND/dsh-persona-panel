import { readHubOverview } from './server/hub-overview'
import {
  ANALYTICS_PATH,
  ARCHIVE_PATH,
  ATTENTION_PATH,
  DEFAULT_MACHINE_ID,
  DOCS_FILE,
  DOCS_PATH,
  FILE_PATH,
  LAUNCH_PATH,
  PLUGIN_NAME,
  PLUGIN_VERSION,
  PERSONA_TOKEN_FILE,
  PERSONA_TOKEN_ORIGIN_FILE,
  PROMOTE_PATH,
  PROXY_AUTH_PLACEHOLDER_TOKEN,
  PROXY_CLIENT_TOKEN_PREFIX,
  PROXY_LAUNCH_QUERY_PARAM,
  PROXY_SESSION_COOKIE_NAME,
  QUOTAS_CACHE_FILE,
  QUOTAS_PATH,
  QUOTA_PROVIDERS_FILE,
  QUOTA_PROVIDERS_PATH,
  QUOTA_REFRESH_PATH,
  SESSIONS_PATH,
  SETTINGS_FILE,
  SETTINGS_PATH,
  TODOS_PATH,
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
  DEFAULT_IFRAME_IDLE_HIBERNATE_MINUTES,
  DEFAULT_ROUTES,
  DEFAULT_SETTINGS,
  DEFAULT_STALE_SESSION_ARCHIVE_DAYS,
  GLASS_PRESETS,
  MAX_IFRAME_IDLE_HIBERNATE_MINUTES,
  MAX_STALE_SESSION_ARCHIVE_DAYS,
  MIN_IFRAME_IDLE_HIBERNATE_MINUTES,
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
  buildFrameAncestorsCsp,
  buildProxyHtmlCsp,
  formatHostHeader,
  isAllowedProxyHttpSource,
  isLoopbackHost,
  normalizeHttpOrigin,
  normalizeParentOrigin,
  normalizeSafeRelativePath,
  parsePersonaUrl,
  resolveTrustedParentOriginsFromRequest,
  sanitizeHttpUrl,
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
  resolveCanonicalTokenScope,
  resolveEnvTokenScope,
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
  truncateTelemetryText,
} from './server/telemetry'
import {
  archiveStalePersonaSessions,
  clearRawSessionsCache,
  fetchRawPersonaSessions,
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
  getAnalyticsCacheStats,
} from './server/analytics'
import {
  buildPromoteDraft,
  clearAttentionCache,
  getAttentionCacheSize,
  getAttentionSnapshot,
  promoteDshSession,
} from './server/attention'
import {
  AGY_CLI_TIMEOUT_MS,
  AGY_HUB_TIMEOUT_MS,
  AGY_TOTAL_BUDGET_MS,
  addQuotaProvider,
  clearQuotasCache,
  createQuotaRegistry,
  eraseQuotaProvider,
  extractSafeJsonPath,
  getProviderQuotaSnapshot,
  getQuotaProvidersState,
  getQuotasSnapshot,
  handleQuotaProvidersMutation,
  listQuotaProviders,
  loadQuotaProvidersConfig,
  parseAccountBalance,
  parseAntigravityUsage,
  parseAntigravityUsageJson,
  parseCodexRateLimits,
  parsePersonaAntigravityQuota,
  parsePlatformBalance,
  readAntigravityQuota,
  refreshProviderQuota,
  resolveDeepSeekKeys,
  resolveQuotasCachePath,
  restoreQuotaProvider,
  saveQuotaProvidersConfig,
  validateCustomHttpProvider,
  type QuotaHostContextLike,
} from './server/quotas'
import { rewriteUpstreamPathWithToken, startGlassProxy, type GlassProxyHandle } from './server/proxy'
import {
  clearFilePreviewCache,
  isSensitivePath,
  readDshLedgerCwds,
  resolveAllowedRoots,
  serveLocalFile,
} from './server/file-preview'
import {
  DEFAULT_DOC_FAVORITES,
  computeDocRevision,
  handleDocsMutation,
  listFavoriteDocs,
  loadFavoriteDocsConfig,
  readFavoriteDoc,
  reorderFavoriteDocs,
  resolveDocsFilePath,
  saveFavoriteDocsConfig,
  toggleFavoriteDocCheckbox,
  validateFavoriteDocPath,
} from './server/docs'
import {
  addDaysToDateKey,
  clearTodosCache,
  diffCalendarDays,
  endOfDayInTimeZone,
  extractTodoSummary,
  formatClockInTimeZone,
  formatDateKeyInTimeZone,
  getTodoProjectionSnapshot,
  handleTodosMutation,
  inferProjectFromTitle,
  isValidDateKey,
  isValidTimeZone,
  projectTodosPayload,
  renderTodoProjectionMarkdown,
  resolveSafeTimeZone,
  validateTodoId,
} from './server/todos'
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
  QUOTAS_CACHE_FILE,
  QUOTAS_PATH,
  QUOTA_PROVIDERS_FILE,
  QUOTA_PROVIDERS_PATH,
  QUOTA_REFRESH_PATH,
  SETTINGS_FILE,
  SETTINGS_PATH,
  DOCS_FILE,
  DOCS_PATH,
  TODOS_PATH,
  TOKEN_PATH,
  PERSONA_TOKEN_FILE,
  PERSONA_TOKEN_ORIGIN_FILE,
  PROXY_AUTH_PLACEHOLDER_TOKEN,
  PROXY_CLIENT_TOKEN_PREFIX,
  PROXY_LAUNCH_QUERY_PARAM,
  PROXY_SESSION_COOKIE_NAME,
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
  DEFAULT_IFRAME_IDLE_HIBERNATE_MINUTES,
  DEFAULT_ROUTES,
  DEFAULT_STALE_SESSION_ARCHIVE_DAYS,
  MIN_IFRAME_IDLE_HIBERNATE_MINUTES,
  MAX_IFRAME_IDLE_HIBERNATE_MINUTES,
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
  normalizeSafeRelativePath,
  sanitizeHttpUrl,
  buildFrameAncestorsCsp,
  buildProxyHtmlCsp,
  resolveTrustedParentOriginsFromRequest,
  isAllowedProxyHttpSource,
  isLoopbackHost,
  formatHostHeader,
  parsePersonaUrl,
  validateExternalBase,
  validateReadRequest,
  validateWriteRequest,
  clearPersonaConfigCache,
  readLocalPersonaConfig,
  resolveCanonicalTokenScope,
  resolveEnvTokenScope,
  writePersonaToken,
  GLASS_THEME_VARS,
  GLASS_THEME_PRESETS,
  GLASS_THEME_INJECT,
  getGlassThemeVars,
  buildGlassThemeInject,
  normalizeGlassPreset,
  buildDarkBootScript,
  injectGlassThemeHtml,
  extractSendTarget,
  truncateTelemetryText,
  MAX_PLAUSIBLE_TPS,
  computeEffectiveTurnMetrics,
  createTelemetryTracker,
  clearRawSessionsCache,
  fetchRawPersonaSessions,
  isSubagentSession,
  isInternalAssistantSession,
  isNoiseExternalSession,
  isSessionStaleForArchive,
  filterStaleSessions,
  normalizeExternalItem,
  archiveStalePersonaSessions,
  togglePersonaArchive,
  clearAnalyticsCache,
  getAnalyticsCacheStats,
  buildCrossEngineAnalytics,
  clearAttentionCache,
  getAttentionCacheSize,
  getAttentionSnapshot,
  buildPromoteDraft,
  promoteDshSession,
  AGY_CLI_TIMEOUT_MS,
  AGY_HUB_TIMEOUT_MS,
  AGY_TOTAL_BUDGET_MS,
  addQuotaProvider,
  clearQuotasCache,
  createQuotaRegistry,
  eraseQuotaProvider,
  extractSafeJsonPath,
  getProviderQuotaSnapshot,
  getQuotaProvidersState,
  getQuotasSnapshot,
  handleQuotaProvidersMutation,
  listQuotaProviders,
  loadQuotaProvidersConfig,
  parseAccountBalance,
  parsePlatformBalance,
  parseCodexRateLimits,
  parseAntigravityUsage,
  parseAntigravityUsageJson,
  parsePersonaAntigravityQuota,
  readAntigravityQuota,
  refreshProviderQuota,
  resolveDeepSeekKeys,
  resolveQuotasCachePath,
  restoreQuotaProvider,
  saveQuotaProvidersConfig,
  validateCustomHttpProvider,
  rewriteUpstreamPathWithToken,
  startGlassProxy,
  clearFilePreviewCache,
  readDshLedgerCwds,
  isSensitivePath,
  resolveAllowedRoots,
  serveLocalFile,
  DEFAULT_DOC_FAVORITES,
  computeDocRevision,
  resolveDocsFilePath,
  validateFavoriteDocPath,
  loadFavoriteDocsConfig,
  saveFavoriteDocsConfig,
  listFavoriteDocs,
  readFavoriteDoc,
  reorderFavoriteDocs,
  toggleFavoriteDocCheckbox,
  handleDocsMutation,
  addDaysToDateKey,
  clearTodosCache,
  diffCalendarDays,
  endOfDayInTimeZone,
  extractTodoSummary,
  formatClockInTimeZone,
  formatDateKeyInTimeZone,
  getTodoProjectionSnapshot,
  handleTodosMutation,
  inferProjectFromTitle,
  isValidDateKey,
  isValidTimeZone,
  projectTodosPayload,
  renderTodoProjectionMarkdown,
  resolveSafeTimeZone,
  validateTodoId,
}

export function apply(ctx: CordisContextLike, pluginConfig: Record<string, unknown> = {}): void {
  setPluginConfig(pluginConfig)
  syncEngineRegistryFromSettings(getEffectiveSettingsSync())
  const tracker = createTelemetryTracker()
  let proxy: GlassProxyHandle | null = null
  let disposed = false
  const ensureProxy = (): GlassProxyHandle => {
    if (!proxy) {
      proxy = startGlassProxy(tracker)
    }
    return proxy
  }
  ctx.effect(() => () => {
    disposed = true
    tracker.close()
    if (proxy) {
      proxy.close()
      proxy = null
    }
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
          methods: ['GET', 'POST'],
          requestBody: 'buffered',
          fetch: async (request) => {
            // Read-only health & proxy-origin probe (never mints launch tickets or consumes session slots)
            if (request.method === 'GET') {
              const readCheck = validateReadRequest(request)
              if (!readCheck.ok) {
                return Response.json(
                  { ok: false, error: readCheck.error },
                  { status: readCheck.status, headers: { 'cache-control': 'no-store' } },
                )
              }
              const cfg = await readLocalPersonaConfig()
              const online = await probePersonaHealth(cfg)
              const listenPort = proxy && !disposed ? await proxy.getPort() : null
              const proxyOrigin = listenPort !== null ? `http://127.0.0.1:${listenPort}` : ''
              return Response.json(
                {
                  ok: true,
                  probeOnly: true,
                  authenticated: cfg.token !== null,
                  online,
                  proxyOrigin,
                  baseUrl: cfg.baseUrl,
                  upstreamBase: cfg.baseUrl,
                  machineId: DEFAULT_MACHINE_ID,
                },
                { headers: { 'cache-control': 'no-store' } },
              )
            }

            const writeCheck = validateWriteRequest(request, { strictLoopbackPort: true })
            if (!writeCheck.ok) {
              return Response.json(
                { ok: false, error: writeCheck.error },
                { status: writeCheck.status, headers: { 'cache-control': 'no-store' } },
              )
            }
            const cfg = await readLocalPersonaConfig()
            let targetPath = '/a'
            let rawExternalBase: unknown = ''
            let probeOnly = false
            try {
              const body = await request.json() as Record<string, unknown>
              if (body?.probeOnly === true) {
                probeOnly = true
              }
              if (body?.path !== undefined && body?.path !== null && body?.path !== '') {
                const safe = normalizeSafeRelativePath(body.path)
                if (!safe) {
                  return Response.json(
                    { ok: false, error: '无效的启动路径' },
                    { status: 400, headers: { 'cache-control': 'no-store' } },
                  )
                }
                targetPath = safe
              }
              if (body?.externalBase !== undefined) {
                rawExternalBase = body.externalBase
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

            const token = cfg.token
            const online = await probePersonaHealth(cfg)
            if (probeOnly) {
              const listenPort = proxy ? await proxy.getPort() : null
              const proxyOrigin = listenPort !== null ? `http://127.0.0.1:${listenPort}` : ''
              return Response.json(
                {
                  ok: true,
                  probeOnly: true,
                  authenticated: token !== null,
                  online,
                  proxyOrigin,
                  baseUrl: cfg.baseUrl,
                  upstreamBase: cfg.baseUrl,
                  machineId: DEFAULT_MACHINE_ID,
                },
                { headers: { 'cache-control': 'no-store' } },
              )
            }

            if (disposed) {
              return Response.json(
                { ok: false, error: '插件已卸载' },
                { status: 503, headers: { 'cache-control': 'no-store' } },
              )
            }
            const activeProxy = ensureProxy()
            for (const trustedOrigin of resolveTrustedParentOriginsFromRequest(request)) {
              activeProxy.registerParentOrigin(trustedOrigin)
            }

            const suffix = targetPath === '/' ? '' : targetPath
            const listenPort = await activeProxy.getPort()
            if (disposed) {
              return Response.json(
                { ok: false, error: '插件已卸载' },
                { status: 503, headers: { 'cache-control': 'no-store' } },
              )
            }
            const expectedProxyOrigin = listenPort !== null ? `http://127.0.0.1:${listenPort}` : ''
            const launchSession = await activeProxy.issueLaunchSession(targetPath)
            if (disposed) {
              return Response.json(
                { ok: false, error: '插件已卸载' },
                { status: 503, headers: { 'cache-control': 'no-store' } },
              )
            }
            let verifiedProxyUrl = ''
            if (launchSession?.url && expectedProxyOrigin) {
              try {
                const parsedLaunch = new URL(launchSession.url)
                if (parsedLaunch.origin === expectedProxyOrigin) {
                  verifiedProxyUrl = parsedLaunch.toString()
                }
              } catch {}
            }
            const embedUrl = verifiedProxyUrl || `${externalBase}${suffix}`

            return Response.json(
              {
                url: embedUrl,
                ...(verifiedProxyUrl && launchSession?.bridgeToken ? { bridgeToken: launchSession.bridgeToken } : {}),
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
                signal: request.signal,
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
            const result = await togglePersonaArchive(machineId, sessionId, archived, isAssistant, {
              tracker,
              signal: request.signal,
            })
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
            const proxyOnline = proxy ? (await proxy.getPort()) !== null : true
            const data = await getAttentionSnapshot({
              bypassCache,
              proxyOnline,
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
            if (url.searchParams.get('hub') === '1') {
              const data = await readHubOverview(await readLocalPersonaConfig())
              return Response.json(data, { headers: { 'cache-control': 'no-store' } })
            }
            const providerId = url.searchParams.get('provider')?.trim() || ''
            if (providerId) {
              const result = await getProviderQuotaSnapshot(providerId, { ctx })
              return Response.json(result, {
                status: result.status || (result.ok ? 200 : 400),
                headers: { 'cache-control': 'no-store' },
              })
            }
            const data = await getQuotasSnapshot({ ctx, bypassCache: false })
            return Response.json(data, { headers: { 'cache-control': 'no-store' } })
          },
        }),
      'dsh-persona-panel: quotas route',
    )

    scoped.effect(
      () =>
        register.call(fetchRegistry, {
          path: QUOTA_REFRESH_PATH,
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
            const url = new URL(request.url)
            let providerId = url.searchParams.get('provider')?.trim() || ''
            if (!providerId) {
              try {
                const body = await request.json() as Record<string, unknown>
                providerId = typeof body?.provider === 'string'
                  ? body.provider.trim()
                  : (typeof body?.id === 'string' ? body.id.trim() : '')
              } catch {}
            }
            const result = await refreshProviderQuota(providerId, { ctx, signal: request.signal })
            return Response.json(result, {
              status: result.status || (result.ok ? 200 : 400),
              headers: { 'cache-control': 'no-store' },
            })
          },
        }),
      'dsh-persona-panel: quota refresh route',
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
            const body = await request.json().catch(() => null) as { token?: unknown; personaUrl?: unknown } | null
            if (typeof body?.token !== 'string' || /[^\x21-\x7e]/.test(body.token.trim())) {
              return fail(400, 'invalid-token')
            }
            if (body?.personaUrl !== undefined && typeof body.personaUrl !== 'string') {
              return fail(400, 'invalid-persona-url')
            }
            const boundOrigin = typeof body?.personaUrl === 'string' ? body.personaUrl.trim() : undefined
            try {
              await writePersonaToken(body.token, boundOrigin !== undefined ? { boundOrigin } : {})
              clearPersonaConfigCache()
              clearRawSessionsCache()
              clearAttentionCache()
              clearTodosCache()
              clearQuotasCache()
              const statusOpts = boundOrigin !== undefined
                ? { settings: { ...getEffectiveSettingsSync(), personaUrl: boundOrigin, ...(boundOrigin ? { allowRemote: true } : {}) } }
                : {}
              return Response.json({ ok: true, ...await readTokenStatus(statusOpts) }, { headers })
            } catch (err) {
              const code = extractErrorCode(err)
              if (code === 'remote-https-required' || code === 'invalid-url' || code === 'unsupported-protocol' || code === 'credentials-in-url' || code === 'missing-host' || code === 'invalid-port') {
                return fail(400, code)
              }
              logWarn('route.token', 'Failed to write Persona credential', { code })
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
                clearRawSessionsCache()
                clearAttentionCache()
                clearTodosCache()
                clearAnalyticsCache()
                clearFilePreviewCache()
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
          path: DOCS_PATH,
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
              const url = new URL(request.url)
              const docPath = url.searchParams.get('path')
              if (docPath !== null && docPath.trim() !== '') {
                const res = await readFavoriteDoc(docPath, { getAllowedRoots })
                return Response.json(res, {
                  status: res.ok ? 200 : res.status,
                  headers: { 'cache-control': 'no-store' },
                })
              }
              const list = await listFavoriteDocs({ getAllowedRoots })
              return Response.json(list, { headers: { 'cache-control': 'no-store' } })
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
              let docPath = url.searchParams.get('path') || ''
              if (!docPath) {
                try {
                  const body = await request.json() as Record<string, unknown>
                  docPath = typeof body?.path === 'string' ? body.path : ''
                } catch {}
              }
              const result = await handleDocsMutation({ action: 'remove', path: docPath }, { getAllowedRoots })
              return Response.json(result, {
                status: ('status' in result && result.status) ? result.status : (result.ok ? 200 : 400),
                headers: { 'cache-control': 'no-store' },
              })
            }

            let body: Record<string, unknown> | null = null
            try {
              body = await request.json() as Record<string, unknown>
            } catch (err) {
              logWarn('route.docs', 'Rejected malformed JSON body on docs route', {
                route: DOCS_PATH,
                code: extractErrorCode(err),
              })
              return Response.json(
                { ok: false, error: '无效的 JSON 请求体' },
                { status: 400, headers: { 'cache-control': 'no-store' } },
              )
            }
            const result = await handleDocsMutation(body || {}, { getAllowedRoots })
            return Response.json(result, {
              status: ('status' in result && result.status) ? result.status : (result.ok ? 200 : 400),
              headers: { 'cache-control': 'no-store' },
            })
          },
        }),
      'dsh-persona-panel: docs route',
    )

    scoped.effect(
      () =>
        register.call(fetchRegistry, {
          path: TODOS_PATH,
          methods: ['GET', 'POST'],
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
              const url = new URL(request.url)
              const bypassCache = url.searchParams.get('fresh') === '1'
              const tzParam = url.searchParams.get('tz') || undefined
              const lightweight =
                url.searchParams.get('lite') === '1' ||
                url.searchParams.get('lightweight') === '1' ||
                url.searchParams.get('markdown') === '0'
              const data = await getTodoProjectionSnapshot({
                bypassCache,
                timeZone: tzParam,
                includeMarkdown: !lightweight,
                tracker,
              })
              return Response.json(data, { headers: { 'cache-control': 'no-store' } })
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
              logWarn('route.todos', 'Rejected malformed JSON body on todos route', {
                route: TODOS_PATH,
                code: extractErrorCode(err),
              })
              return Response.json(
                { ok: false, error: '无效的 JSON 请求体' },
                { status: 400, headers: { 'cache-control': 'no-store' } },
              )
            }
            const result = await handleTodosMutation(body || {}, { tracker })
            return Response.json(result, {
              status: result.status || (result.ok ? 200 : 400),
              headers: { 'cache-control': 'no-store' },
            })
          },
        }),
      'dsh-persona-panel: todos route',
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
