import type { GlassPreset } from '../../shared/types'
import { HubTools } from './HubTools'
import { HomeDocsCard } from './HomeDocsCard'
import { HomeQuotasCard } from './HomeQuotasCard'
import { HomeTodosCard } from './HomeTodosCard'
import type { TranslateFn } from '../globals'
import type { ClientRuntime } from '../runtime'
import { useHasActiveTodoUndo } from '../todo-controller'
import {
  DEFAULT_CLIENT_SETTINGS,
  HOME_DELIVERIES_DEFAULT_LIMIT,
  HOME_TASKS_DEFAULT_LIMIT,
  QUOTA_PROVIDERS_PATH,
  QUOTA_REFRESH_PATH,
  QUOTAS_PATH,
  QUOTAS_REFRESH_INTERVAL_MS,
} from '../constants'
import {
  buildDocsRoute,
  formatRelative,
  formatSourceLabel,
  getGreetingKey,
  normalizeClientGlassPreset,
  normalizeHomeSections,
  resolveEngineStyle,
} from '../utils'
import { AnalyticsDashboard } from './AnalyticsDashboard'
import { PluginSettingsModal } from './PluginSettingsModal'

export interface HomeCommandCenterProps {
  runtime: ClientRuntime
  t: TranslateFn
  preview?: any
  standalone?: boolean
}

export function HomeCommandCenter({ runtime, t, preview = null, standalone = true }: HomeCommandCenterProps) {
  const {
    ctx,
    nav,
    useAttention,
    usePluginSettings,
    usePreviewGlassPreset,
    setPreviewGlassPreset,
    refreshPluginSettings,
    updatePluginTokenStatus,
    mutatePluginSettings,
    openExternalSession,
    promoteToPersonaTask,
    quoteDeliveryToDsh,
  } = runtime
  const isPreview = Boolean(preview)
  const liveAttention = useAttention(isPreview)
  const hasActiveTodoUndo = useHasActiveTodoUndo(isPreview)
  const pluginSettingsState = usePluginSettings(isPreview)
  const livePreviewGlass = usePreviewGlassPreset(isPreview)
  const [localPreviewGlass, setLocalPreviewGlass] = React.useState<GlassPreset | null>(null)
  const effectiveSettingsState = preview?.settings || preview?.engines
    ? {
        ...pluginSettingsState,
        settings: { ...DEFAULT_CLIENT_SETTINGS, ...(preview?.settings || {}) },
        engines: preview?.engines || pluginSettingsState.engines,
      }
    : pluginSettingsState
  const effectiveSettings = effectiveSettingsState.settings || DEFAULT_CLIENT_SETTINGS
  const activeGlassPreset = normalizeClientGlassPreset(
    (isPreview ? localPreviewGlass : livePreviewGlass) || effectiveSettings.glassPreset,
  )
  const [settingsOpen, setSettingsOpen] = React.useState(Boolean(preview?.settingsOpen))
  const [hubToolsOpen, setHubToolsOpen] = React.useState(Boolean(preview?.hubToolsOpen))
  const [telemetryOpen, setTelemetryOpen] = React.useState(false)
  const [tasksExpanded, setTasksExpanded] = React.useState(false)
  const [deliveriesExpanded, setDeliveriesExpanded] = React.useState(false)
  const [quickInput, setQuickInput] = React.useState('')
  const [dispatching, setDispatching] = React.useState(false)
  const [feedback, setFeedback] = React.useState('')
  const [quotas, setQuotas] = React.useState<any>(null)
  const [quotasLoading, setQuotasLoading] = React.useState(false)
  const [refreshingProviders, setRefreshingProviders] = React.useState<Record<string, boolean>>({})
  const [quotaManageOpen, setQuotaManageOpen] = React.useState(Boolean(preview?.manageOpen))
  const [quotaAddFormOpen, setQuotaAddFormOpen] = React.useState(Boolean(preview?.addFormOpen))
  const [quotaMutating, setQuotaMutating] = React.useState(false)
  const [quotaFormError, setQuotaFormError] = React.useState('')
  const [customForm, setCustomForm] = React.useState({
    label: '',
    displayMode: 'money',
    url: '',
    apiKeyEnv: '',
    valuePath: '',
    currency: '',
    accentColor: '#f472b6',
  })
  const [nowTick, setNowTick] = React.useState(() => Date.now())
  const feedbackTimerRef = React.useRef<number | null>(null)
  const mountedRef = React.useRef(true)
  const quotasReqSeqRef = React.useRef(0)
  const providerReqSeqRef = React.useRef<Record<string, number>>({})

  React.useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current)
        feedbackTimerRef.current = null
      }
    }
  }, [])

  const mergeIncomingQuotasSnapshot = React.useCallback((prev: any, incoming: any) => {
    if (!prev || !Array.isArray(prev.providers) || !Array.isArray(incoming?.providers)) {
      return incoming
    }
    const prevById = new Map<string, any>()
    for (const item of prev.providers) {
      const id = String(item?.id || item?.provider || '')
      if (id) prevById.set(id, item)
    }
    let maxUpdatedAt = Number(incoming?.generatedAt) || 0
    const mergedProviders = incoming.providers.map((inc: any) => {
      const id = String(inc?.id || inc?.provider || '')
      const prevItem = id ? prevById.get(id) : null
      if (!prevItem) return inc
      if (!inc?.available && inc?.reason === 'pending' && (prevItem.available || prevItem.reason !== 'pending')) {
        const ts = Number(prevItem.updatedAt) || 0
        if (ts > maxUpdatedAt) maxUpdatedAt = ts
        return prevItem
      }
      if (prevItem.available && !inc?.available && !inc?.erased) {
        const ts = Number(prevItem.updatedAt) || 0
        if (ts > maxUpdatedAt) maxUpdatedAt = ts
        return {
          ...prevItem,
          cached: true,
          stale: true,
          refreshing: Boolean(inc?.refreshing),
          lastError: (typeof inc?.reason === 'string' && inc.reason) || prevItem.lastError || 'unavailable',
        }
      }
      const prevTs = Number(prevItem.updatedAt) || 0
      const incTs = Number(inc?.updatedAt) || 0
      if (prevTs > incTs) {
        if (prevTs > maxUpdatedAt) maxUpdatedAt = prevTs
        return prevItem
      }
      if (prevItem.stale && !inc?.stale && prevTs > 0 && prevTs >= incTs) {
        return {
          ...inc,
          stale: true,
          ...(prevItem.lastError ? { lastError: prevItem.lastError } : {}),
        }
      }
      if (incTs > maxUpdatedAt) maxUpdatedAt = incTs
      return inc
    })
    const byId = new Map<string, any>(mergedProviders.map((p: any) => [String(p?.id || p?.provider || ''), p]))
    return {
      ...incoming,
      providers: mergedProviders,
      ...(byId.has('dsh') ? { dsh: byId.get('dsh') } : {}),
      ...(byId.has('codex') ? { codex: byId.get('codex') } : {}),
      ...(byId.has('antigravity') ? { antigravity: byId.get('antigravity') } : {}),
      generatedAt: maxUpdatedAt || incoming.generatedAt,
      anyAvailable: mergedProviders.some((p: any) => Boolean(p?.available)),
    }
  }, [])

  const patchSingleProviderQuota = React.useCallback((providerId: string, nextItem: any) => {
    if (!providerId || !nextItem || typeof nextItem !== 'object') return
    setQuotas((prev: any) => {
      const prevProviders = Array.isArray(prev?.providers) ? prev.providers : []
      let replaced = false
      const nextProviders = prevProviders.map((item: any) => {
        if ((item?.id || item?.provider) === providerId) {
          replaced = true
          if (item?.available && !nextItem?.available && !nextItem?.erased) {
            return {
              ...item,
              cached: true,
              stale: true,
              refreshing: false,
              lastError: (typeof nextItem?.reason === 'string' && nextItem.reason) || item.lastError || 'unavailable',
            }
          }
          const prevTs = Number(item?.updatedAt) || 0
          const nextTs = Number(nextItem?.updatedAt) || 0
          if (prevTs > 0 && nextTs > 0 && nextTs < prevTs) {
            return { ...item, refreshing: false }
          }
          const merged = { ...item, ...nextItem, refreshing: false }
          if (!nextItem.stale && !nextItem.lastError) {
            delete merged.lastError
          }
          return merged
        }
        return item
      })
      if (!replaced) {
        nextProviders.push({ ...nextItem, refreshing: false })
      }
      const matched = nextProviders.find((item: any) => (item?.id || item?.provider) === providerId) || { ...nextItem, refreshing: false }
      const nextTopLevel: Record<string, any> = {}
      if (providerId === 'dsh' || providerId === 'codex' || providerId === 'antigravity') {
        nextTopLevel[providerId] = matched
      }
      const nextUpdatedAt = typeof matched.updatedAt === 'number' && Number.isFinite(matched.updatedAt)
        ? matched.updatedAt
        : Date.now()
      return {
        ...(prev || { ok: true, hideUnavailable: false, erasedIds: [] }),
        ...nextTopLevel,
        providers: nextProviders,
        generatedAt: Math.max(Number(prev?.generatedAt) || 0, nextUpdatedAt),
        anyAvailable: nextProviders.some((p: any) => Boolean(p?.available)),
      }
    })
  }, [])

  const refreshSingleProvider = React.useCallback(async (providerId: string) => {
    if (isPreview || !providerId) return
    const seq = (providerReqSeqRef.current[providerId] || 0) + 1
    providerReqSeqRef.current[providerId] = seq
    setRefreshingProviders((prev) => ({ ...prev, [providerId]: true }))
    try {
      const res = await fetch(QUOTA_REFRESH_PATH, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ provider: providerId }),
      })
      if (!res.ok) return
      const body = await res.json().catch(() => null)
      if (!mountedRef.current || providerReqSeqRef.current[providerId] !== seq) return
      if (body && body.ok === true && body.quota && typeof body.quota === 'object') {
        patchSingleProviderQuota(providerId, body.quota)
        setNowTick(Date.now())
      }
    } catch {
      // Gracefully ignore when single provider refresh fails; backend preserves previous cache
    } finally {
      if (mountedRef.current && providerReqSeqRef.current[providerId] === seq) {
        setRefreshingProviders((prev) => {
          if (!prev[providerId]) return prev
          const next = { ...prev }
          delete next[providerId]
          return next
        })
      }
    }
  }, [isPreview, patchSingleProviderQuota])

  const refreshAllProviders = React.useCallback((providerIds: string[]) => {
    if (isPreview) return
    for (const id of providerIds) {
      if (id) void refreshSingleProvider(id)
    }
  }, [isPreview, refreshSingleProvider])

  const loadQuotas = React.useCallback(async (triggerRefresh = true) => {
    if (isPreview) return
    const seq = ++quotasReqSeqRef.current
    setQuotasLoading(true)
    try {
      // 1. Instant cached snapshot render (no blocking wait for slow providers)
      const res = await fetch(QUOTAS_PATH, {
        credentials: 'same-origin',
        cache: 'no-store',
      })
      if (!res.ok) return
      const body = await res.json()
      if (!mountedRef.current || seq !== quotasReqSeqRef.current) return
      if (body && body.ok === true) {
        setQuotas((prev: any) => mergeIncomingQuotasSnapshot(prev, body))
        setNowTick(Date.now())
        if (triggerRefresh) {
          const ids = Array.isArray(body.providers)
            ? body.providers.map((p: any) => String(p?.id || p?.provider || '')).filter(Boolean)
            : ['antigravity', 'codex', 'dsh']
          refreshAllProviders(ids)
        }
      }
    } catch {
      // Gracefully ignore when quota endpoint is unavailable
    } finally {
      if (mountedRef.current && seq === quotasReqSeqRef.current) {
        setQuotasLoading(false)
      }
    }
  }, [isPreview, mergeIncomingQuotasSnapshot, refreshAllProviders])

  // Mount-immediate snapshot + independent per-provider refresh + visibility return refresh + periodic silent refresh
  const quotasIntervalMs = Math.max(15_000, Math.min(3_600_000, Number(effectiveSettings.quotasRefreshIntervalMs) || QUOTAS_REFRESH_INTERVAL_MS))
  React.useEffect(() => {
    if (isPreview) return () => {}
    void loadQuotas(true)
    const pollTimer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      void loadQuotas(true)
    }, quotasIntervalMs)
    const tickTimer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      setNowTick(Date.now())
    }, 30_000)
    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'hidden') {
        setNowTick(Date.now())
        void loadQuotas(true)
      }
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility)
    }
    return () => {
      window.clearInterval(pollTimer)
      window.clearInterval(tickTimer)
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility)
      }
    }
  }, [isPreview, loadQuotas, quotasIntervalMs])

  const showFeedback = (msg: string) => {
    setFeedback(msg)
    if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current)
    feedbackTimerRef.current = window.setTimeout(() => {
      feedbackTimerRef.current = null
      setFeedback('')
    }, 3200)
  }

  const data = isPreview
    ? (preview?.data || {
        stale: false,
        needsYou: [{ id: 'preview-1', kind: 'interaction', title: 'Approve PR merge', summary: 'dsh-persona-panel', route: '/inbox', updatedAt: Date.now() }],
        activeTasks: [{ id: 'preview-t1', title: 'v0.12.0 Home Quota Cards', project: 'dsh-persona-panel', status: 'working', stage: 'develop', progress: 65, source: 'persona', route: '/todos', updatedAt: Date.now() }],
        recentDeliveries: [{ id: 'preview-d1', title: 'v0.11.1 Native Command Home', summary: 'Glass home & Electron CSP', route: '/todos', doneAt: Date.now() }],
        health: { online: true, proxyOnline: true, latencyMs: 14, onlineMachines: 1, totalMachines: 1, activeEngines: { persona: 1, agy: 1, codex: 0 } },
      })
    : liveAttention

  const effectiveQuotas = React.useMemo(() => {
    if (!isPreview) return quotas
    if (preview?.quotas) return preview.quotas
    const baseNow = Date.now()
    return {
      ok: true,
      generatedAt: baseNow,
      anyAvailable: true,
      antigravity: {
        available: true,
        provider: 'antigravity',
        windows: [
          { group: 'Gemini Models', id: 'five-hour', remainingPercent: 94, resetsAt: new Date(baseNow + 78 * 60_000).toISOString() },
          { group: 'Gemini Models', id: 'weekly', remainingPercent: 91, resetsAt: new Date(baseNow + 4 * 86_400_000 + 6 * 3600_000).toISOString() },
          { group: 'Claude and GPT models', id: 'five-hour', remainingPercent: 0, resetsAt: new Date(baseNow + 105 * 60_000).toISOString() },
          { group: 'Claude and GPT models', id: 'weekly', remainingPercent: 27, resetsAt: new Date(baseNow + 4 * 86_400_000 + 10 * 3600_000).toISOString() },
        ],
      },
      codex: {
        available: true,
        provider: 'codex',
        plan: 'pro',
        windows: [
          { id: 'primary', usedPercent: 18, remainingPercent: 82, windowDurationMins: 300, resetsAt: Math.floor((baseNow + 140 * 60_000) / 1000) },
          { id: 'secondary', usedPercent: 36, remainingPercent: 64, windowDurationMins: 10080, resetsAt: Math.floor((baseNow + 5 * 86_400_000) / 1000) },
        ],
      },
      dsh: {
        available: true,
        provider: 'dsh',
        kind: 'money',
        currency: 'CNY',
        total: 68.5,
        toppedUp: 50,
        granted: 18.5,
      },
    }
  }, [isPreview, preview?.quotas, quotas])

  const needsYou = Array.isArray(data?.needsYou) ? data.needsYou : []
  const activeTasks = React.useMemo(() => {
    const raw = Array.isArray(data?.activeTasks) ? [...data.activeTasks] : []
    raw.sort((a, b) => {
      const rank = (s: string) => (s === 'working' ? 0 : (s === 'waiting' ? 1 : 2))
      const dr = rank(a.status) - rank(b.status)
      if (dr !== 0) return dr
      return (b.updatedAt || 0) - (a.updatedAt || 0)
    })
    return raw
  }, [data?.activeTasks])
  const recentDeliveries = Array.isArray(data?.recentDeliveries) ? data.recentDeliveries : []
  const visibleTasks = tasksExpanded ? activeTasks : activeTasks.slice(0, HOME_TASKS_DEFAULT_LIMIT)
  const hiddenTasksCount = Math.max(0, activeTasks.length - HOME_TASKS_DEFAULT_LIMIT)
  const visibleDeliveries = deliveriesExpanded
    ? recentDeliveries
    : recentDeliveries.slice(0, HOME_DELIVERIES_DEFAULT_LIMIT)
  const hiddenDeliveriesCount = Math.max(0, recentDeliveries.length - HOME_DELIVERIES_DEFAULT_LIMIT)

  const health = data?.health || null
  const hubState = health?.online ? 'online' : (data?.stale ? 'stale' : 'offline')
  const hubStatusLabel = hubState === 'online'
    ? t('home.healthOk')
    : (hubState === 'stale' ? t('home.healthStale') : t('home.healthDown'))

  const activeEngineNames = ['DSH']
  if (health?.activeEngines?.persona > 0 || health?.online) activeEngineNames.push('Persona')
  for (const id of Object.keys(health?.activeEngines || {})) {
    if (!['dsh', 'persona'].includes(id) && health.activeEngines[id] > 0) {
      activeEngineNames.push(formatSourceLabel(id))
    }
  }

  const kindBadgeLabel = (kind: string) => {
    if (kind === 'interaction') return t('att.kindInteraction')
    if (kind === 'inbox') return t('att.kindInbox')
    return t('att.kindTodo')
  }

  // Enter in quick input launches a DSH quick chat directly with the prompt
  const handleQuickDshSubmit = (ev: any) => {
    ev.preventDefault()
    if (isPreview) return
    const trimmed = quickInput.trim()
    setQuickInput('')
    nav.startDshSession(trimmed)
  }

  // Primary button dispatches a Persona long task via /promote (or opens Persona new/main chat when empty)
  const handleDispatchPersonaTask = async () => {
    if (isPreview || dispatching) return
    const trimmed = quickInput.trim()
    if (!trimmed) {
      openExternalSession('/j/new', 'persona:new')
      return
    }
    setDispatching(true)
    try {
      const res = await promoteToPersonaTask({ title: trimmed, cwd: runtime.getActiveCwd() || '' }, t)
      showFeedback(res.message)
      if (res.ok) setQuickInput('')
    } finally {
      setDispatching(false)
    }
  }

  const mutateQuotaProviders = React.useCallback(async (payload: any) => {
    if (isPreview || quotaMutating) return { ok: false }
    setQuotaMutating(true)
    setQuotaFormError('')
    try {
      const res = await fetch(QUOTA_PROVIDERS_PATH, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const body = await res.json().catch(() => null)
      if (!res.ok || !body?.ok) {
        const errMsg = body?.error || t('home.quotasSaveFailed')
        if (mountedRef.current) setQuotaFormError(errMsg)
        showFeedback(errMsg)
        return { ok: false, error: errMsg }
      }
      await loadQuotas(true)
      return { ok: true, data: body }
    } catch {
      const errMsg = t('home.quotasSaveFailed')
      if (mountedRef.current) setQuotaFormError(errMsg)
      showFeedback(errMsg)
      return { ok: false, error: errMsg }
    } finally {
      if (mountedRef.current) setQuotaMutating(false)
    }
  }, [isPreview, loadQuotas, quotaMutating, t])

  const handleSubmitCustomQuota = async (ev: any) => {
    ev.preventDefault()
    const label = customForm.label.trim()
    const url = customForm.url.trim()
    const valuePath = customForm.valuePath.trim()
    if (!label || !url || !valuePath) {
      setQuotaFormError(t('home.quotasFormRequired'))
      return
    }
    const isMoney = customForm.displayMode === 'money'
    const currencyOrUnit = customForm.currency.trim()
    const res = await mutateQuotaProviders({
      action: 'add',
      provider: {
        label,
        displayMode: customForm.displayMode,
        url,
        apiKeyEnv: customForm.apiKeyEnv.trim() || undefined,
        valuePath,
        currency: isMoney ? (currencyOrUnit || 'USD') : undefined,
        unit: !isMoney && currencyOrUnit ? currencyOrUnit : undefined,
        accentColor: customForm.accentColor.trim() || '#38bdf8',
      },
    })
    if (res.ok && mountedRef.current) {
      setQuotaAddFormOpen(false)
      setQuotaFormError('')
      setCustomForm({
        label: '',
        displayMode: 'money',
        url: '',
        apiKeyEnv: '',
        valuePath: '',
        currency: '',
        accentColor: '#f472b6',
      })
    }
  }

  const renderQuotaCards = () =>
    h(HomeQuotasCard, {
      key: 'quotas',
      t,
      isPreview,
      effectiveQuotas,
      quotasLoading,
      refreshingProviders,
      nowTick,
      quotaManageOpen,
      setQuotaManageOpen,
      quotaAddFormOpen,
      setQuotaAddFormOpen,
      quotaMutating,
      quotaFormError,
      setQuotaFormError,
      customForm,
      setCustomForm,
      onRefreshSingleProvider: (id) => void refreshSingleProvider(id),
      onRefreshAllProviders: refreshAllProviders,
      onLoadQuotas: (trigger = true) => void loadQuotas(trigger),
      onMutateQuotaProviders: mutateQuotaProviders,
      onSubmitCustomQuota: handleSubmitCustomQuota,
    })

  const personaOffline = Boolean(
    preview?.attention
      ? preview.attention.online === false
      : (data && ((data as any).online === false || data.health?.online === false)),
  )
  const hidePersonaSections = personaOffline && effectiveSettings.autoHidePersonaSectionsWhenOffline !== false
  const homeSectionsConfig = normalizeHomeSections(effectiveSettings.homeSections)

  const personaOnlyIds = new Set(['needsYou', 'todos', 'tasks', 'deliveries'])
  const activeHomeSectionIds = homeSectionsConfig
    .filter(
      (s) =>
        s &&
        s.enabled !== false &&
        (!hidePersonaSections || !personaOnlyIds.has(s.id) || (s.id === 'todos' && hasActiveTodoUndo)),
    )
    .map((s) => s.id)

  const hasHubTools = Boolean(
    !hidePersonaSections &&
      health?.online &&
      (health.upgrade || (Array.isArray(health.capabilities) && health.capabilities.length > 0)),
  )

  return h(
    'div',
    {
      className: 'dsh-home-shell',
      'data-screen': 'command-center',
      'data-standalone': standalone ? 'true' : 'false',
      'data-glass-preset': activeGlassPreset,
      'data-persona-offline-compact': hidePersonaSections ? 'true' : 'false',
    },
    h(
      'div',
      { className: 'dsh-home-inner' },
      // Top Command Bar: Single-Row Greeting + Compact Health Pills + Collapsible HubTools + Wider Quick Launch + Settings
      h(
        'header',
        { className: 'dsh-home-glass dsh-home-topbar' },
        h(
          'div',
          { className: 'dsh-home-topbar-main' },
          h(
            'div',
            { className: 'dsh-home-topbar-left', 'data-module': 'system-health' },
            h('span', { className: 'dsh-home-greeting' }, `${t(getGreetingKey())} · ${t('home.title')}`),
            h(
              'div',
              { className: 'dsh-home-health-pills' },
              hidePersonaSections &&
                h(
                  'span',
                  { className: 'dsh-home-health-pill dsh-home-local-pill', 'data-pill': 'persona-local-mode' },
                  h('span', { className: 'dsh-att-dot', 'data-state': 'offline' }),
                  t('home.personaOfflineLocalMode'),
                ),
              !hidePersonaSections &&
                h(
                  'span',
                  { className: 'dsh-home-health-pill' },
                  h('span', { className: 'dsh-att-dot', 'data-state': hubState }),
                  `${t('home.healthHub')} ${health?.hubVersion || ''} ${hubStatusLabel}`,
                  typeof health?.latencyMs === 'number' && ` · ${t('home.healthLatency').replace('{ms}', String(health.latencyMs))}`,
                  health?.proxyOnline === false && ` · ${t('home.healthProxy')} ${t('home.healthDown')}`,
                ),
              !hidePersonaSections &&
                (typeof health?.onlineMachines === 'number' || typeof health?.totalMachines === 'number') &&
                h(
                  'span',
                  { className: 'dsh-home-health-pill' },
                  `${health?.onlineMachines ?? 0}/${health?.totalMachines ?? 0} · ${activeEngineNames.join('/')}`,
                ),
              hidePersonaSections &&
                h(
                  'span',
                  { className: 'dsh-home-health-pill' },
                  activeEngineNames.join(' · '),
                ),
              hasHubTools &&
                !health?.upgrade &&
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-home-hub-toggle',
                    'data-action': 'toggle-hub-tools',
                    'aria-expanded': hubToolsOpen,
                    onClick: () => setHubToolsOpen((v) => !v),
                  },
                  `${t('home.hubToolsToggle')} ${hubToolsOpen ? '▴' : '▾'}`,
                ),
            ),
          ),
          h(
            'div',
            { className: 'dsh-home-topbar-right', 'data-module': 'dual-track-launch' },
            h(
              'form',
              { className: 'dsh-home-launch-form', onSubmit: handleQuickDshSubmit },
              h('input', {
                type: 'text',
                className: 'dsh-home-launch-input',
                value: quickInput,
                placeholder: t('home.launchPlaceholder'),
                disabled: isPreview || dispatching,
                onChange: (e: any) => setQuickInput(e.target.value),
              }),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-home-launch-btn',
                  'data-primary': 'true',
                  disabled: isPreview || dispatching,
                  onClick: () => void handleDispatchPersonaTask(),
                },
                t('home.launchSubmit'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-home-settings-btn',
                  'data-action': 'open-plugin-settings',
                  onClick: () => setSettingsOpen(true),
                },
                `⚙ ${t('settings.open')}`,
              ),
            ),
          ),
        ),
        hasHubTools &&
          (hubToolsOpen || Boolean(health?.upgrade)) &&
          h(
            'div',
            { className: 'dsh-home-hub-drawer', 'data-panel': 'hub-tools-drawer' },
            h(HubTools, { health, t, open: openExternalSession }),
          ),
      ),
      feedback && h('div', { className: 'dsh-home-feedback', role: 'status' }, feedback),
      (() => {
        const renderSectionById = (id: string) => {
          if (id === 'quotas') return renderQuotaCards()
          if (id === 'needsYou') {
            if (needsYou.length === 0) {
              return h(
                'section',
                {
                  key: 'needsYou',
                  className: 'dsh-home-glass dsh-home-needs-slim',
                  'data-module': 'needs-decision',
                  'data-section-id': 'needsYou',
                  'data-alert': 'false',
                  'data-clean': 'true',
                },
                h(
                  'span',
                  { className: 'dsh-home-needs-slim-left' },
                  h('span', { className: 'dsh-home-needs-slim-check', 'aria-hidden': 'true' }, '✓'),
                  h('span', null, `${t('home.needsTitle')} · ${t('home.needsAllClear')}`),
                ),
                h('span', { className: 'dsh-home-needs-slim-pill' }, '0'),
              )
            }
            return h(
              'section',
              {
                key: 'needsYou',
                className: 'dsh-home-glass dsh-home-panel dsh-home-needs-banner',
                'data-module': 'needs-decision',
                'data-section-id': 'needsYou',
                'data-alert': 'true',
                'data-clean': 'false',
              },
              h(
                'div',
                { className: 'dsh-home-panel-head' },
                h(
                  'span',
                  { className: 'dsh-home-panel-title' },
                  h('span', { className: 'dsh-home-panel-dot', 'data-tone': 'alert' }),
                  t('home.needsTitle'),
                ),
                h(
                  'span',
                  { className: 'dsh-att-sec-badge', 'data-alert': 'true' },
                  String(needsYou.length),
                ),
              ),
              h(
                'div',
                { className: 'dsh-home-stack' },
                needsYou.map((item: any) =>
                  h(
                    'div',
                    { key: item.id, className: 'dsh-home-needs-card' },
                    h(
                      'div',
                      { className: 'dsh-home-item-main' },
                      h(
                        'div',
                        { className: 'dsh-home-item-top' },
                        h('span', { className: 'dsh-unified-ws-badge', 'data-source': 'persona', style: resolveEngineStyle('persona') }, kindBadgeLabel(item.kind)),
                        h('span', { className: 'dsh-home-item-title' }, item.title),
                      ),
                      (item.summary || item.project) &&
                        h('span', { className: 'dsh-home-item-sub' }, item.summary || item.project),
                    ),
                    item.updatedAt > 0 &&
                      h('span', { className: 'dsh-home-item-time' }, formatRelative(item.updatedAt, t)),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'dsh-home-action-btn',
                        onClick: () => !isPreview && openExternalSession(item.route, item.id),
                      },
                      t('home.handleNow'),
                    ),
                  ),
                ),
              ),
            )
          }
          if (id === 'todos') {
            return h(HomeTodosCard, {
              key: 'todos',
              t,
              isPreview,
              previewSnapshot: preview?.todosSnapshot || null,
              onOpenPersonaRoute: (routePath, key = '', cwd = '') => {
                openExternalSession(routePath, key, cwd)
              },
              onOpenSettings: () => setSettingsOpen(true),
              onMutationSynced: () => {
                void runtime.refreshAttention({ fresh: true })
              },
            })
          }
          if (id === 'tasks') {
            return h(
              'section',
              { key: 'tasks', className: 'dsh-home-glass dsh-home-panel', 'data-module': 'live-tasks', 'data-section-id': 'tasks' },
              h(
                'div',
                { className: 'dsh-home-panel-head' },
                h(
                  'span',
                  { className: 'dsh-home-panel-title' },
                  h('span', { className: 'dsh-home-panel-dot', 'data-tone': 'active' }),
                  t('home.tasksTitle'),
                ),
                h(
                  'span',
                  { className: 'dsh-home-panel-head-right' },
                  h('span', { className: 'dsh-att-sec-badge' }, String(activeTasks.length)),
                ),
              ),
              h(
                'div',
                { className: 'dsh-home-stack' },
                activeTasks.length === 0
                  ? h('div', { className: 'dsh-home-empty-clean' }, t('att.emptyTasks'))
                  : h(
                      React.Fragment,
                      null,
                      visibleTasks.map((task) =>
                        h(
                          'button',
                          {
                            key: task.id,
                            type: 'button',
                            className: 'dsh-home-task-row',
                            'data-status': task.status,
                            onClick: () => !isPreview && openExternalSession(task.route, task.id, task.cwd || ''),
                          },
                          task.status === 'working' &&
                            h('span', { className: 'dsh-unified-ws-spinner', 'aria-hidden': 'true' }),
                          h(
                            'div',
                            { className: 'dsh-home-item-main' },
                            h('span', { className: 'dsh-home-item-title' }, task.title),
                            h(
                              'span',
                              { className: 'dsh-home-item-sub' },
                              [
                                task.project,
                                task.status === 'working'
                                  ? t('att.statusWorking')
                                  : (task.status === 'waiting' ? t('att.statusWaiting') : t('att.statusOpen')),
                                task.stage,
                                typeof task.progress === 'number' ? `${task.progress}%` : '',
                              ]
                                .filter(Boolean)
                                .join(' · '),
                            ),
                            typeof task.progress === 'number' &&
                              h(
                                'div',
                                { className: 'dsh-att-progress' },
                                h('div', { className: 'dsh-att-progress-fill', style: { width: `${task.progress}%` } }),
                              ),
                          ),
                          h(
                            'div',
                            { className: 'dsh-home-task-meta' },
                            task.updatedAt > 0 &&
                              h('span', { className: 'dsh-home-item-time' }, formatRelative(task.updatedAt, t)),
                            h('span', { className: 'dsh-unified-ws-badge', 'data-source': task.source || 'persona', style: resolveEngineStyle(task.source || 'persona') }, formatSourceLabel(task.source || 'persona')),
                          ),
                        ),
                      ),
                      hiddenTasksCount > 0 &&
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'dsh-home-more-btn',
                            'data-action': 'toggle-home-tasks',
                            'aria-expanded': tasksExpanded,
                            onClick: () => setTasksExpanded(v => !v),
                          },
                          tasksExpanded
                            ? t('home.collapseTasks')
                            : t('home.expandAllTasks').replace('{n}', String(hiddenTasksCount)),
                        ),
                    ),
              ),
            )
          }
          if (id === 'docs') {
            return h(HomeDocsCard, {
              key: 'docs',
              t,
              isPreview,
              previewDocs: Array.isArray(preview?.docs) ? preview.docs : null,
              onOpenDoc: (docPath?: string) => {
                openExternalSession(
                  buildDocsRoute(docPath),
                  docPath ? `doc:${docPath}` : 'persona:docs',
                )
              },
            })
          }
          if (id === 'deliveries') {
            return h(
              'section',
              { key: 'deliveries', className: 'dsh-home-glass dsh-home-panel', 'data-module': 'recent-deliveries', 'data-section-id': 'deliveries' },
              h(
                'div',
                { className: 'dsh-home-panel-head' },
                h(
                  'span',
                  { className: 'dsh-home-panel-title' },
                  h('span', { className: 'dsh-home-panel-dot', 'data-tone': 'done' }),
                  t('home.deliveriesTitle'),
                ),
                h(
                  'span',
                  { className: 'dsh-home-panel-head-right' },
                  h('span', { className: 'dsh-att-sec-badge' }, String(recentDeliveries.length)),
                ),
              ),
              h(
                'div',
                { className: 'dsh-home-stack' },
                recentDeliveries.length === 0
                  ? h('div', { className: 'dsh-home-empty-clean' }, t('att.emptyDeliveries'))
                  : h(
                      React.Fragment,
                      null,
                      visibleDeliveries.map((deliv: any) =>
                        h(
                          'div',
                          { key: deliv.id, className: 'dsh-home-delivery-row' },
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'dsh-home-delivery-click',
                              onClick: () => !isPreview && openExternalSession(deliv.route, deliv.id),
                            },
                            h('span', { className: 'dsh-home-item-title' }, deliv.title),
                            (deliv.summary || deliv.project) &&
                              h('span', { className: 'dsh-home-item-sub' }, deliv.summary || deliv.project),
                          ),
                          deliv.doneAt > 0 &&
                            h('span', { className: 'dsh-home-item-time' }, formatRelative(deliv.doneAt, t)),
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'dsh-home-quote-btn',
                              title: t('att.insertToDsh'),
                              onClick: async () => {
                                if (isPreview) return
                                const res = await quoteDeliveryToDsh(deliv, t)
                                showFeedback(res.message)
                              },
                            },
                            `↩ ${t('home.quoteAction')}`,
                          ),
                        ),
                      ),
                      hiddenDeliveriesCount > 0 &&
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'dsh-home-more-btn',
                            'aria-expanded': deliveriesExpanded,
                            onClick: () => setDeliveriesExpanded(v => !v),
                          },
                          deliveriesExpanded
                            ? t('home.collapseTasks')
                            : t('home.expandAllTasks').replace('{n}', String(hiddenDeliveriesCount)),
                        ),
                    ),
              ),
            )
          }
          return null
        }

        const workspaceSet = new Set(['todos', 'tasks', 'docs'])
        const out = []
        for (let i = 0; i < activeHomeSectionIds.length; i++) {
          const id = activeHomeSectionIds[i]
          if (workspaceSet.has(id)) {
            const run: string[] = []
            let j = i
            while (j < activeHomeSectionIds.length && workspaceSet.has(activeHomeSectionIds[j])) {
              run.push(activeHomeSectionIds[j])
              j += 1
            }
            const rightIds = run.filter((x) => x === 'tasks' || x === 'docs')
            if (run[0] === 'todos' && rightIds.length > 0) {
              out.push(
                h(
                  'div',
                  { key: 'main-workspace-columns', className: 'dsh-home-columns', 'data-layout': 'main-workspace' },
                  h('div', { className: 'dsh-home-left-col' }, renderSectionById('todos')),
                  h(
                    'div',
                    { className: 'dsh-home-right-col' },
                    rightIds.map((rid) => renderSectionById(rid)),
                  ),
                ),
              )
              i = j - 1
              continue
            }
          }
          if (id === 'analytics') {
            out.push(
              h(
                'section',
                {
                  key: 'analytics',
                  className: 'dsh-home-glass dsh-home-telemetry-section',
                  'data-screen': 'second-screen-telemetry',
                  'data-section-id': 'analytics',
                },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-home-telemetry-toggle',
                    'aria-expanded': telemetryOpen,
                    onClick: () => setTelemetryOpen(v => !v),
                  },
                  h('span', null, t('home.telemetryToggle')),
                  h(
                    'span',
                    { className: 'dsh-home-telemetry-toggle-hint' },
                    telemetryOpen ? `▴ ${t('home.telemetryCollapse')}` : `▾ ${t('home.telemetryExpand')}`,
                  ),
                ),
                telemetryOpen &&
                  !isPreview &&
                  h(AnalyticsDashboard, { t, compact: true, glassPreset: activeGlassPreset }),
              ),
            )
            continue
          }
          const node = renderSectionById(id)
          if (node) out.push(node)
        }
        return out
      })(),
    ),
    h(PluginSettingsModal, {
      open: settingsOpen,
      onClose: () => setSettingsOpen(false),
      settingsState: effectiveSettingsState,
      onRefresh: refreshPluginSettings,
      onTokenStatusChange: updatePluginTokenStatus,
      onMutate: mutatePluginSettings,
      onPreviewGlassPreset: isPreview ? setLocalPreviewGlass : setPreviewGlassPreset,
      t,
      isPreview,
    }),
  )
}

