import type { AttentionSnapshot, GlassPreset, RouteTabConfig, TokenSource } from '../shared/types'
import type { DshPluginContext, TranslateFn } from './globals'
import { createPersonaFrameHost, type PersonaFrameHost } from './frame-host'
import {
  ATTENTION_PATH,
  AUTO_LANDING_KEY,
  BUILTIN_ENGINE_META,
  DEFAULT_CLIENT_SETTINGS,
  NS,
  PANEL_ID,
  PROMOTE_PATH,
  ROUTES,
  SETTINGS_PATH,
  TELEMETRY_PATH,
  type ClientPluginSettings,
} from './constants'
import {
  folderName,
  formatDeliveryQuote,
  insertTextIntoDshComposer,
  normalizeClientGlassPreset,
  readSavedRoute,
  saveRoute,
} from './utils'

export interface DshSessionRecord {
  key: string
  id: string
  source: string
  title: string
  cwd: string
  workspace: string
  status: string
  updatedAt: number
  archived: boolean
  canArchive: boolean
}

export interface ClientSettingsState {
  settings: ClientPluginSettings
  persisted: Record<string, any>
  sources: Record<string, string>
  lockedByEnv: string[]
  engines: {
    activeEngines: Array<Record<string, any>>
    customEngines: Array<Record<string, any>>
    erasedBuiltins: Array<Record<string, any>>
    erasedIds: string[]
  }
  loaded?: boolean
  loadError?: string
  tokenConfigured?: boolean
  tokenSource?: TokenSource
}

export type ClientTokenStatus = Pick<ClientSettingsState, 'tokenConfigured' | 'tokenSource'>

const SETTINGS_READ_ERRORS = new Set([
  'invalid-host',
  'invalid-origin',
  '拒绝无效的读取请求地址',
  '拒绝非同源读取请求',
  '拒绝无效的读取请求 Host',
  '拒绝跨站读取请求',
])
const SETTINGS_READ_DIAGNOSTIC = / \[site=(?:cross-site|same-site|same-origin|none|invalid|missing), origin=(?:missing|(?:origin|referer)-(?:unchecked|invalid|trusted|untrusted)), host=(?:missing|unchecked|trusted|untrusted)\]$/

export interface ClientRuntime {
  ctx: DshPluginContext
  frameHost: PersonaFrameHost
  dispose: () => void
  getT: () => TranslateFn
  getDshSessions: () => DshSessionRecord[]
  subscribeDsh: (fn: (sessions: DshSessionRecord[]) => void) => () => void
  nav: {
    openDshSession: (id: string) => void
    startDshSession: (promptText?: string) => void
    archiveDshSession: (id: string, stopActivity?: boolean) => Promise<{ ok: boolean; error?: string }>
    unarchiveDshSession: (id: string) => Promise<{ ok: boolean; error?: string }>
  }
  getActiveRoute: () => string
  getActiveKey: () => string
  getActiveCwd: () => string
  setActiveKey: (key: string) => void
  setActiveCwd: (cwd: string) => void
  hasUserNavigated: () => boolean
  subscribeRoute: (fn: (nextPath: string, nextKey: string) => void) => () => void
  subscribeObservedRoute: (fn: (nextPath: string) => void) => () => void
  setSharedRoute: (nextPath: string, nextKey?: string, nextCwd?: string, opts?: { userInitiated?: boolean }) => void
  notifyObservedRoute: (nextPath: string) => void
  openExternalSession: (routePath: string, key?: string, cwd?: string, opts?: { userInitiated?: boolean }) => void
  refreshAttention: (opts?: { fresh?: boolean }) => Promise<AttentionSnapshot | null>
  useAttention: (disabled?: boolean) => AttentionSnapshot | null
  refreshPluginSettings: () => Promise<ClientSettingsState>
  updatePluginTokenStatus: (status: ClientTokenStatus) => void
  mutatePluginSettings: (payload: Record<string, any>) => Promise<{ ok: boolean; data?: any; error?: string }>
  usePluginSettings: (disabled?: boolean) => ClientSettingsState
  setPreviewGlassPreset: (preset: GlassPreset | null, ownerId?: string) => void
  usePreviewGlassPreset: (disabled?: boolean) => GlassPreset | null
  resolveRouteLabel: (item: Partial<RouteTabConfig> & { id: string }, t: TranslateFn) => string
  promoteToPersonaTask: (payload: any, t: TranslateFn) => Promise<{ ok: boolean; mode?: string; message: string }>
  quoteDeliveryToDsh: (delivery: any, t: TranslateFn) => Promise<{ ok: boolean; inserted?: boolean; message: string }>
}

export function createClientRuntime(ctx: DshPluginContext): ClientRuntime {
  const getT = () => ctx.locale.bind(NS)
  const isDocHidden = () =>
    typeof document !== 'undefined' && (document.hidden === true || document.visibilityState === 'hidden')

  const DSH_REBUILD_DEBOUNCE_MS = 250
  let dshSessions: DshSessionRecord[] = []
  let dshArchivedIds = new Set<string>()
  let latestRawDshById: Record<string, any> = {}
  const dshListeners = new Set<(sessions: DshSessionRecord[]) => void>()
  let dshRebuildTimer: number | null = null
  let dshRebuildDirtyWhileHidden = false
  let dshVisibilityBound = false
  const notifyDsh = () => {
    for (const fn of dshListeners) fn(dshSessions)
  }

  const clearDshRebuildTimer = () => {
    if (dshRebuildTimer !== null && typeof window !== 'undefined' && typeof window.clearTimeout === 'function') {
      window.clearTimeout(dshRebuildTimer)
    }
    dshRebuildTimer = null
  }

  const rebuildDshSessions = () => {
    clearDshRebuildTimer()
    dshRebuildDirtyWhileHidden = false
    const next: DshSessionRecord[] = []
    for (const [id, raw] of Object.entries(latestRawDshById)) {
      if (!raw || typeof raw !== 'object') continue
      if (raw.blank === true) continue
      if (raw.parentId || raw.parentSessionId) continue
      const title =
        typeof raw.displayTitle === 'string' && raw.displayTitle.trim()
          ? raw.displayTitle.trim()
          : typeof raw.title === 'string' && raw.title.trim()
            ? raw.title.trim()
            : id.slice(0, 18)
      const updatedAt =
        typeof raw.updatedAt === 'number'
          ? raw.updatedAt
          : typeof raw.lastMessageTime === 'number'
            ? raw.lastMessageTime
            : typeof raw.createdAt === 'number'
              ? raw.createdAt
              : 0
      const cwd = typeof raw.cwd === 'string' ? raw.cwd : ''
      next.push({
        key: `dsh:${id}`,
        id,
        source: 'dsh',
        title,
        cwd,
        workspace: folderName(cwd, getT()('ws.ungrouped')),
        status: raw.running === true ? 'working' : 'done',
        updatedAt,
        archived: raw.archived === true || dshArchivedIds.has(id),
        canArchive: true,
      })
    }
    next.sort((a, b) => b.updatedAt - a.updatedAt)
    dshSessions = next
    notifyDsh()
  }

  const onDshVisibilityChange = () => {
    if (isDocHidden()) {
      if (dshRebuildTimer !== null) {
        clearDshRebuildTimer()
        dshRebuildDirtyWhileHidden = true
      }
      return
    }
    if (dshRebuildDirtyWhileHidden) {
      dshRebuildDirtyWhileHidden = false
      rebuildDshSessions()
    }
  }

  const ensureDshVisibilityBound = () => {
    if (dshVisibilityBound || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return
    document.addEventListener('visibilitychange', onDshVisibilityChange)
    dshVisibilityBound = true
  }

  const scheduleRebuildDshSessions = () => {
    ensureDshVisibilityBound()
    if (isDocHidden()) {
      clearDshRebuildTimer()
      dshRebuildDirtyWhileHidden = true
      return
    }
    if (typeof window === 'undefined' || typeof window.setTimeout !== 'function') {
      rebuildDshSessions()
      return
    }
    clearDshRebuildTimer()
    dshRebuildTimer = window.setTimeout(() => {
      dshRebuildTimer = null
      if (isDocHidden()) {
        dshRebuildDirtyWhileHidden = true
        return
      }
      rebuildDshSessions()
    }, DSH_REBUILD_DEBOUNCE_MS)
  }

  let activeRoute = readSavedRoute()
  let activeKey = ''
  let activeCwd = ''
  let userNavigated = false

  const nav: ClientRuntime['nav'] = {
    openDshSession: () => {},
    startDshSession: () => {},
    archiveDshSession: async () => ({ ok: false, error: getT()('ws.archiveUnsupported') }),
    unarchiveDshSession: async () => ({ ok: false, error: getT()('ws.unarchiveUnsupported') }),
  }

  ctx.inject(['uiWorkspace'], (scoped) => {
    const ws = scoped.get('uiWorkspace')
    if (!ws) return
    nav.openDshSession = (id) => {
      userNavigated = true
      try {
        ws.openSession(id)
      } catch {}
    }
    nav.startDshSession = (promptText = '') => {
      userNavigated = true
      const cleanPrompt = typeof promptText === 'string' ? promptText.trim() : ''
      try {
        if (cleanPrompt) {
          ws.startSession(undefined, { prompt: cleanPrompt, whenDraftExists: 'append' })
          return
        }
      } catch {}
      try {
        ws.startSession()
        if (cleanPrompt) {
          window.setTimeout(() => {
            insertTextIntoDshComposer(cleanPrompt)
          }, 120)
        }
      } catch {}
    }
    nav.archiveDshSession = async (id, stopActivity = false) => {
      if (typeof ws.archiveSession !== 'function') return { ok: false, error: getT()('ws.archiveUnsupported') }
      try {
        await ws.archiveSession(id, stopActivity ? { stopActivity: true } : {})
        dshArchivedIds.add(id)
        rebuildDshSessions()
        return { ok: true }
      } catch (err: any) {
        return { ok: false, error: err?.message || getT()('ws.archiveFailed') }
      }
    }
    nav.unarchiveDshSession = async (id) => {
      if (typeof ws.unarchiveSession !== 'function') return { ok: false, error: getT()('ws.unarchiveUnsupported') }
      try {
        await ws.unarchiveSession(id)
        dshArchivedIds.delete(id)
        rebuildDshSessions()
        return { ok: true }
      } catch (err: any) {
        return { ok: false, error: err?.message || getT()('ws.unarchiveFailed') }
      }
    }
    scoped.effect(() => () => {
      nav.openDshSession = () => {}
      nav.startDshSession = () => {}
      nav.archiveDshSession = async () => ({ ok: false, error: getT()('ws.archiveUnsupported') })
      nav.unarchiveDshSession = async () => ({ ok: false, error: getT()('ws.unarchiveUnsupported') })
    })
  })

  ctx.inject(['workspaces'], (scoped) => {
    const workspaces = scoped.get('workspaces')
    const list = workspaces?.list
    if (!list || typeof list.getSnapshot !== 'function') return
    const syncArchived = (immediate = false) => {
      const snap = list.getSnapshot()
      const ids = Array.isArray(snap?.archivedSessionIds) ? snap.archivedSessionIds : []
      dshArchivedIds = new Set(ids)
      if (immediate) rebuildDshSessions()
      else scheduleRebuildDshSessions()
    }
    syncArchived(true)
    if (typeof list.subscribe === 'function') {
      scoped.effect(() => list.subscribe(() => syncArchived(false)), 'dsh-persona-panel: dsh archived ids')
    }
  })

  ctx.inject(['sessions'], (scoped) => {
    const list = scoped.get('sessions')?.list
    if (!list || typeof list.getSnapshot !== 'function') return
    const sync = (immediate = false) => {
      const snap = list.getSnapshot()
      latestRawDshById = snap?.byId && typeof snap.byId === 'object' ? snap.byId : {}
      if (immediate) rebuildDshSessions()
      else scheduleRebuildDshSessions()
    }
    sync(true)
    if (typeof list.subscribe === 'function') {
      scoped.effect(() => list.subscribe(() => sync(false)), 'dsh-persona-panel: dsh sessions')
    }
  })

  const routeListeners = new Set<(nextPath: string, nextKey: string) => void>()
  const observedRouteListeners = new Set<(nextPath: string) => void>()

  const setSharedRoute = (nextPath: string, nextKey = '', nextCwd = '', opts: { userInitiated?: boolean } = {}) => {
    if (opts?.userInitiated !== false) userNavigated = true
    activeRoute = nextPath
    activeKey = nextKey
    activeCwd = typeof nextCwd === 'string' ? nextCwd.trim() : ''
    saveRoute(nextPath)
    for (const listener of routeListeners) listener(nextPath, nextKey)
  }

  const notifyObservedRoute = (nextPath: string) => {
    if (typeof nextPath !== 'string' || !nextPath.startsWith('/') || nextPath.startsWith('//')) return
    activeRoute = nextPath
    saveRoute(nextPath)
    for (const listener of observedRouteListeners) listener(nextPath)
  }

  const openExternalSession = (routePath: string, key = '', cwd = '', opts: { userInitiated?: boolean } = {}) => {
    setSharedRoute(routePath, key, cwd, opts)
    try {
      ctx.layout.selectPanel(PANEL_ID)
    } catch {}
  }

  let attentionSnapshot: AttentionSnapshot | null = null
  const attentionListeners = new Set<(snap: AttentionSnapshot | null) => void>()
  let attentionReqSeq = 0
  let attentionAbort: AbortController | null = null
  let attentionInFlight: Promise<AttentionSnapshot | null> | null = null
  let attentionLastFetchAt = 0
  let attentionPollTimer: number | null = null
  let attentionEventsBound = false
  let attentionRefCount = 0

  const notifyAttention = () => {
    for (const fn of attentionListeners) fn(attentionSnapshot)
  }

  const refreshAttention = async (opts: { fresh?: boolean } = {}) => {
    if (!opts?.fresh && attentionInFlight) {
      return attentionInFlight
    }
    const seq = ++attentionReqSeq
    if (attentionAbort) {
      try {
        attentionAbort.abort()
      } catch {}
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
    attentionAbort = controller
    let task: Promise<AttentionSnapshot | null> | null = null
    task = (async (): Promise<AttentionSnapshot | null> => {
      try {
        const url = opts?.fresh ? `${ATTENTION_PATH}?fresh=1` : ATTENTION_PATH
        const res = await fetch(url, {
          credentials: 'same-origin',
          cache: 'no-store',
          signal: controller?.signal,
        })
        if (!res.ok) return attentionSnapshot
        const data = await res.json()
        if (seq !== attentionReqSeq || !data || typeof data !== 'object') return attentionSnapshot
        attentionSnapshot = data
        attentionLastFetchAt = Date.now()
        notifyAttention()
        if (data?.health?.online === true) {
          frameHost.notifyHubOnline()
        }
        return data
      } catch {
        return attentionSnapshot
      } finally {
        if (attentionAbort === controller) {
          attentionAbort = null
        }
        if (attentionInFlight === task) {
          attentionInFlight = null
        }
      }
    })()
    attentionInFlight = task
    return task
  }

  const stopAttentionPolling = () => {
    if (attentionPollTimer !== null && typeof window !== 'undefined' && typeof window.clearInterval === 'function') {
      window.clearInterval(attentionPollTimer)
    }
    attentionPollTimer = null
  }

  const startAttentionPolling = () => {
    if (attentionPollTimer !== null || attentionRefCount <= 0 || isDocHidden()) return
    if (typeof window !== 'undefined' && typeof window.setInterval === 'function') {
      attentionPollTimer = window.setInterval(() => {
        if (isDocHidden()) {
          stopAttentionPolling()
          return
        }
        void refreshAttention()
      }, 10_000)
    }
  }

  const onAttentionVisibility = () => {
    if (isDocHidden()) {
      stopAttentionPolling()
    } else if (attentionRefCount > 0) {
      void refreshAttention()
      startAttentionPolling()
    }
  }

  const onAttentionOnline = () => {
    if (attentionRefCount <= 0) return
    void refreshAttention({ fresh: true })
    if (!isDocHidden()) startAttentionPolling()
  }

  const bindAttentionSharedEvents = () => {
    if (attentionEventsBound) return
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('online', onAttentionOnline)
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onAttentionVisibility)
    }
    attentionEventsBound = true
  }

  const unbindAttentionSharedEvents = () => {
    if (!attentionEventsBound) return
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('online', onAttentionOnline)
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', onAttentionVisibility)
    }
    attentionEventsBound = false
  }

  function useAttention(disabled = false): AttentionSnapshot | null {
    const [snap, setSnap] = React.useState<AttentionSnapshot | null>(() => attentionSnapshot)
    React.useEffect(() => {
      if (disabled) return () => {}
      const onUpdate = (next: AttentionSnapshot | null) => setSnap(next)
      attentionListeners.add(onUpdate)
      attentionRefCount += 1
      if (attentionSnapshot) setSnap(attentionSnapshot)
      if (attentionRefCount === 1) {
        bindAttentionSharedEvents()
        if (!isDocHidden()) {
          const isStale = !attentionSnapshot || (Date.now() - attentionLastFetchAt >= 2_000)
          if (isStale) void refreshAttention()
          startAttentionPolling()
        }
      }
      return () => {
        attentionListeners.delete(onUpdate)
        attentionRefCount = Math.max(0, attentionRefCount - 1)
        if (attentionRefCount === 0) {
          stopAttentionPolling()
          unbindAttentionSharedEvents()
        }
      }
    }, [disabled])
    return snap
  }

  const settingsListeners = new Set<(state: ClientSettingsState) => void>()
  let latestSettingsState: ClientSettingsState = {
    settings: { ...DEFAULT_CLIENT_SETTINGS },
    persisted: {},
    sources: {},
    lockedByEnv: [],
    engines: {
      activeEngines: Object.values(BUILTIN_ENGINE_META),
      customEngines: [],
      erasedBuiltins: [],
      erasedIds: [],
    },
    loaded: false,
  }
  let settingsInFlight: Promise<ClientSettingsState> | null = null

  const syncAutoLandingStorage = (val: boolean) => {
    try {
      window.localStorage.setItem(AUTO_LANDING_KEY, val ? '1' : '0')
    } catch {}
  }

  const syncFrameHostPrefs = () => {
    frameHost.syncPrefs({
      hidePersonaPixel: Boolean(latestSettingsState.settings?.hidePersonaPixel),
      glassPreset: normalizeClientGlassPreset(previewGlassPreset || latestSettingsState.settings?.glassPreset),
      idleHibernateMinutes:
        typeof latestSettingsState.settings?.iframeIdleHibernateMinutes === 'number'
          ? latestSettingsState.settings.iframeIdleHibernateMinutes
          : DEFAULT_CLIENT_SETTINGS.iframeIdleHibernateMinutes,
    })
  }

  const notifySettings = (nextState: ClientSettingsState) => {
    latestSettingsState = nextState
    if (typeof nextState?.settings?.autoLanding === 'boolean') {
      syncAutoLandingStorage(nextState.settings.autoLanding)
    }
    syncFrameHostPrefs()
    for (const fn of settingsListeners) {
      try {
        fn(nextState)
      } catch {}
    }
  }

  const refreshPluginSettings = async (): Promise<ClientSettingsState> => {
    if (settingsInFlight) return settingsInFlight
    settingsInFlight = (async () => {
      try {
        const res = await fetch(SETTINGS_PATH, {
          credentials: 'same-origin',
          cache: 'no-store',
        })
        const data = await res.json().catch(() => null)
        if (!res.ok) {
          const message = typeof data?.error === 'string' ? data.error : ''
          const error = SETTINGS_READ_ERRORS.has(message.replace(SETTINGS_READ_DIAGNOSTIC, '')) ? ` (${message})` : ''
          notifySettings({ ...latestSettingsState, loaded: false, loadError: `HTTP ${res.status}${error}` })
        } else if (data?.ok === true && data.settings && typeof data.settings === 'object' && !Array.isArray(data.settings)) {
          const nextState: ClientSettingsState = {
            settings: { ...DEFAULT_CLIENT_SETTINGS, ...data.settings },
            persisted: data.persisted || {},
            sources: data.sources || {},
            lockedByEnv: Array.isArray(data.lockedByEnv) ? data.lockedByEnv : [],
            engines: data.engines || latestSettingsState.engines,
            loaded: true,
            tokenConfigured: data.tokenConfigured,
            tokenSource: data.tokenSource,
          }
          notifySettings(nextState)
          return nextState
        } else {
          notifySettings({ ...latestSettingsState, loaded: false, loadError: `HTTP ${res.status} (invalid-response)` })
        }
      } catch {
        notifySettings({ ...latestSettingsState, loaded: false, loadError: 'network-error' })
      }
      return latestSettingsState
    })()
    try {
      return await settingsInFlight
    } finally {
      settingsInFlight = null
    }
  }

  const updatePluginTokenStatus = ({ tokenConfigured, tokenSource }: ClientTokenStatus) => {
    notifySettings({ ...latestSettingsState, tokenConfigured, tokenSource })
    frameHost.notifyUpstreamConfigChanged()
  }

  const mutatePluginSettings = async (
    payload: Record<string, any>,
  ): Promise<{ ok: boolean; data?: any; error?: string }> => {
    if (latestSettingsState.loaded !== true) return { ok: false, error: latestSettingsState.loadError }
    const prevSettings = latestSettingsState.settings
    try {
      const res = await fetch(SETTINGS_PATH, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload || {}),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data?.ok) {
        return { ok: false, error: data?.error || `HTTP ${res.status}` }
      }
      if (data.settings) {
        const mergedSettings = { ...DEFAULT_CLIENT_SETTINGS, ...data.settings }
        notifySettings({
          ...latestSettingsState,
          settings: mergedSettings,
          persisted: data.persisted || {},
          sources: data.sources || {},
          lockedByEnv: Array.isArray(data.lockedByEnv) ? data.lockedByEnv : [],
          engines: data.engines || latestSettingsState.engines,
        })
        if (
          prevSettings.personaUrl !== mergedSettings.personaUrl ||
          prevSettings.allowRemote !== mergedSettings.allowRemote ||
          prevSettings.proxyPort !== mergedSettings.proxyPort ||
          prevSettings.proxyPortMax !== mergedSettings.proxyPortMax
        ) {
          frameHost.notifyUpstreamConfigChanged()
        }
      }
      return { ok: true, data }
    } catch (err: any) {
      return { ok: false, error: err?.message || 'network-error' }
    }
  }

  const usePluginSettings = (disabled = false): ClientSettingsState => {
    const [state, setState] = React.useState<ClientSettingsState>(latestSettingsState)
    React.useEffect(() => {
      if (disabled) return () => {}
      const onUpdate = (next: ClientSettingsState) => setState(next)
      settingsListeners.add(onUpdate)
      if (!latestSettingsState.loaded) {
        void refreshPluginSettings()
      } else {
        setState(latestSettingsState)
      }
      return () => {
        settingsListeners.delete(onUpdate)
      }
    }, [disabled])
    return state
  }

  let previewGlassPreset: GlassPreset | null = null
  let previewGlassOwner: string | null = null
  const previewGlassListeners = new Set<(preset: GlassPreset | null) => void>()

  const setPreviewGlassPreset = (preset: GlassPreset | null, ownerId?: string) => {
    if (preset === null) {
      if (ownerId && previewGlassOwner && previewGlassOwner !== ownerId) {
        return
      }
      previewGlassOwner = null
      if (previewGlassPreset === null) return
      previewGlassPreset = null
    } else {
      const next = normalizeClientGlassPreset(preset)
      if (ownerId) {
        previewGlassOwner = ownerId
      }
      if (previewGlassPreset === next) return
      previewGlassPreset = next
    }
    syncFrameHostPrefs()
    for (const fn of previewGlassListeners) {
      try {
        fn(previewGlassPreset)
      } catch {}
    }
  }

  const usePreviewGlassPreset = (disabled = false): GlassPreset | null => {
    const [val, setVal] = React.useState<GlassPreset | null>(() => (disabled ? null : previewGlassPreset))
    React.useEffect(() => {
      if (disabled) return () => {}
      const onUpdate = (next: GlassPreset | null) => setVal(next)
      previewGlassListeners.add(onUpdate)
      setVal(previewGlassPreset)
      return () => {
        previewGlassListeners.delete(onUpdate)
      }
    }, [disabled])
    return val
  }

  const resolveRouteLabel = (item: Partial<RouteTabConfig> & { id: string }, t: TranslateFn): string => {
    const builtin = ROUTES.find((r) => r.id === item.id)
    if (builtin && builtin.labelKey && item.builtin) {
      return t(builtin.labelKey)
    }
    const isEn = t('settings.open') === 'Settings'
    return isEn ? (item.labelEn || item.labelZh || item.id) : (item.labelZh || item.labelEn || item.id)
  }

  const extractDshSessionSummary = (sessionId: string) => {
    const raw = sessionId ? latestRawDshById?.[sessionId] : null
    if (!raw || typeof raw !== 'object') return { summary: '', messages: [] as Array<{ role: string; text: string }> }
    const summary = typeof raw.summary === 'string'
      ? raw.summary
      : (typeof raw.lastMessage === 'string' ? raw.lastMessage : (typeof raw.preview === 'string' ? raw.preview : ''))
    const rawMsgs = Array.isArray(raw.messages) ? raw.messages : (Array.isArray(raw.recentMessages) ? raw.recentMessages : [])
    const messages = rawMsgs.slice(-6).map((m: any) => ({
      role: typeof m?.role === 'string' ? m.role : 'user',
      text: typeof m?.text === 'string' ? m.text : (typeof m?.content === 'string' ? m.content : ''),
    })).filter((m: { role: string; text: string }) => m.text)
    return { summary, messages }
  }

  const promoteToPersonaTask = async (payload: any, t: TranslateFn) => {
    try {
      const extra = payload?.sessionId ? extractDshSessionSummary(payload.sessionId) : { summary: '', messages: [] }
      const res = await fetch(PROMOTE_PATH, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          title: payload?.title || '',
          cwd: payload?.cwd || '',
          sessionId: payload?.sessionId || '',
          summary: payload?.summary || extra.summary || '',
          messages: Array.isArray(payload?.messages) && payload.messages.length > 0 ? payload.messages : extra.messages,
          mode: payload?.mode || 'todo',
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data?.ok) {
        return { ok: false, message: data?.error || t('att.promoteFailed') }
      }
      if (data.draftPrompt && navigator?.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(data.draftPrompt)
        } catch {}
      }
      const nextRoute = typeof data.route === 'string' && data.route.startsWith('/') ? data.route : '/persona/new'
      openExternalSession(nextRoute, data.todoId ? `todo:${data.todoId}` : 'persona:new', payload?.cwd || '')
      void refreshAttention({ fresh: true })
      return {
        ok: true,
        mode: data.mode,
        message: data.mode === 'todo' ? t('att.promoteTodoOk') : t('att.promoteDraftOk'),
      }
    } catch {
      return { ok: false, message: t('att.promoteFailed') }
    }
  }

  const quoteDeliveryToDsh = async (delivery: any, t: TranslateFn) => {
    const baseUrl = attentionSnapshot?.health?.baseUrl || ''
    const text = formatDeliveryQuote(delivery, baseUrl)
    if (!text) return { ok: false, message: t('ws.actionFailed') }
    const inserted = insertTextIntoDshComposer(text)
    if (navigator?.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text)
      } catch {}
    }
    return {
      ok: true,
      inserted,
      message: inserted ? t('att.insertedToDsh') : t('att.copiedDelivery'),
    }
  }

  const frameHost = createPersonaFrameHost({
    getInitialRoute: () => activeRoute,
    getActiveRoute: () => activeRoute,
    subscribeRoute: (fn) => {
      routeListeners.add(fn)
      return () => {
        routeListeners.delete(fn)
      }
    },
    notifyObservedRoute,
    isPersonaGenerating: () => Boolean(attentionSnapshot?.mainWorking),
    checkRouteGenerating: async (routePath: string) => {
      try {
        const qs = new URLSearchParams({ route: routePath || '/' })
        const res = await fetch(`${TELEMETRY_PATH}?${qs.toString()}`, {
          credentials: 'same-origin',
          cache: 'no-store',
        })
        if (!res.ok) return null
        const data = await res.json().catch(() => null)
        if (!data || typeof data !== 'object') return null
        if (!data.hasSession) return false
        return Boolean(data.status === 'working' || data.turn?.live)
      } catch {
        return null
      }
    },
    getInitialPrefs: () => ({
      hidePersonaPixel: Boolean(latestSettingsState.settings?.hidePersonaPixel),
      glassPreset: normalizeClientGlassPreset(previewGlassPreset || latestSettingsState.settings?.glassPreset),
      idleHibernateMinutes:
        typeof latestSettingsState.settings?.iframeIdleHibernateMinutes === 'number'
          ? latestSettingsState.settings.iframeIdleHibernateMinutes
          : DEFAULT_CLIENT_SETTINGS.iframeIdleHibernateMinutes,
    }),
  })

  const dispose = () => {
    clearDshRebuildTimer()
    if (dshVisibilityBound && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', onDshVisibilityChange)
      dshVisibilityBound = false
    }
    stopAttentionPolling()
    unbindAttentionSharedEvents()
    attentionRefCount = 0
    if (attentionAbort) {
      try {
        attentionAbort.abort()
      } catch {}
      attentionAbort = null
    }
    frameHost.dispose()
    dshListeners.clear()
    routeListeners.clear()
    observedRouteListeners.clear()
    attentionListeners.clear()
    settingsListeners.clear()
    previewGlassListeners.clear()
  }

  return {
    ctx,
    frameHost,
    dispose,
    getT,
    getDshSessions: () => dshSessions,
    subscribeDsh: (fn) => {
      dshListeners.add(fn)
      return () => {
        dshListeners.delete(fn)
      }
    },
    nav,
    getActiveRoute: () => activeRoute,
    getActiveKey: () => activeKey,
    getActiveCwd: () => activeCwd,
    setActiveKey: (key: string) => {
      activeKey = key
    },
    setActiveCwd: (cwd: string) => {
      activeCwd = cwd
    },
    hasUserNavigated: () => userNavigated,
    subscribeRoute: (fn) => {
      routeListeners.add(fn)
      return () => {
        routeListeners.delete(fn)
      }
    },
    subscribeObservedRoute: (fn) => {
      observedRouteListeners.add(fn)
      return () => {
        observedRouteListeners.delete(fn)
      }
    },
    setSharedRoute,
    notifyObservedRoute,
    openExternalSession,
    refreshAttention,
    useAttention,
    refreshPluginSettings,
    updatePluginTokenStatus,
    mutatePluginSettings,
    usePluginSettings,
    setPreviewGlassPreset,
    usePreviewGlassPreset,
    resolveRouteLabel,
    promoteToPersonaTask,
    quoteDeliveryToDsh,
  }
}
