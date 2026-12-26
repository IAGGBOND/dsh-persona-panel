import { HubTools } from './HubTools'
import type { TranslateFn } from '../globals'
import type { ClientRuntime } from '../runtime'
import {
  ANALYTICS_PATH,
  ANALYTICS_ROUTE,
  BUILTIN_ENGINE_META,
  CLAUDE_QUOTA_REFRESH_PATH,
  DEFAULT_CLIENT_SETTINGS,
  DEFAULT_HOME_SECTIONS,
  HOME_DELIVERIES_DEFAULT_LIMIT,
  HOME_TASKS_DEFAULT_LIMIT,
  PANEL_ID,
  PROMOTE_PATH,
  QUOTA_PROVIDERS_PATH,
  QUOTAS_PATH,
  QUOTAS_REFRESH_INTERVAL_MS,
} from '../constants'
import {
  formatClockTime,
  formatCodexWindowLabel,
  formatCurrencyAmount,
  formatDeliveryQuote,
  formatQuotaResetDetail,
  formatQuotaUnavailableReason,
  formatRelative,
  formatSourceLabel,
  formatTokens,
  getGreetingKey,
  getQuotaTone,
  groupAntigravityWindows,
  resolveEngineStyle,
} from '../utils'
import { QuotaRefreshIcon } from '../markdown'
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
    refreshPluginSettings,
    updatePluginTokenStatus,
    mutatePluginSettings,
    openExternalSession,
    promoteToPersonaTask,
    quoteDeliveryToDsh,
  } = runtime
  const isPreview = Boolean(preview)
  const liveAttention = useAttention(isPreview)
  const pluginSettingsState = usePluginSettings(isPreview)
  const effectiveSettingsState = preview?.settings || preview?.engines
    ? {
        ...pluginSettingsState,
        settings: { ...DEFAULT_CLIENT_SETTINGS, ...(preview?.settings || {}) },
        engines: preview?.engines || pluginSettingsState.engines,
      }
    : pluginSettingsState
  const effectiveSettings = effectiveSettingsState.settings || DEFAULT_CLIENT_SETTINGS
  const [settingsOpen, setSettingsOpen] = React.useState(Boolean(preview?.settingsOpen))
  const [telemetryOpen, setTelemetryOpen] = React.useState(false)
  const [tasksExpanded, setTasksExpanded] = React.useState(false)
  const [deliveriesExpanded, setDeliveriesExpanded] = React.useState(false)
  const [quickInput, setQuickInput] = React.useState('')
  const [dispatching, setDispatching] = React.useState(false)
  const [feedback, setFeedback] = React.useState('')
  const [quotas, setQuotas] = React.useState<any>(null)
  const [quotasLoading, setQuotasLoading] = React.useState(false)
  const [claudeRefreshing, setClaudeRefreshing] = React.useState(false)
  const [claudeNotice, setClaudeNotice] = React.useState<{ tone: 'info' | 'warn' | 'error'; text: string } | null>(null)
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
  const claudeNoticeTimerRef = React.useRef<number | null>(null)
  const mountedRef = React.useRef(true)
  const quotasReqSeqRef = React.useRef(0)

  React.useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current)
        feedbackTimerRef.current = null
      }
      if (claudeNoticeTimerRef.current !== null) {
        window.clearTimeout(claudeNoticeTimerRef.current)
        claudeNoticeTimerRef.current = null
      }
    }
  }, [])

  const loadQuotas = React.useCallback(async (fresh = false) => {
    if (isPreview) return
    const seq = ++quotasReqSeqRef.current
    setQuotasLoading(true)
    try {
      const res = await fetch(fresh ? `${QUOTAS_PATH}?fresh=1` : QUOTAS_PATH, {
        credentials: 'same-origin',
        cache: 'no-store',
      })
      if (!res.ok) return
      const body = await res.json()
      if (mountedRef.current && seq === quotasReqSeqRef.current && body && body.ok === true) {
        setQuotas(body)
        setNowTick(Date.now())
      }
    } catch {
      // Gracefully ignore when quota endpoint is unavailable
    } finally {
      if (mountedRef.current && seq === quotasReqSeqRef.current) {
        setQuotasLoading(false)
      }
    }
  }, [isPreview])

  // Mount-immediate fetch + configurable silent refresh + 30s countdown tick
  const quotasIntervalMs = Math.max(15_000, Math.min(3_600_000, Number(effectiveSettings.quotasRefreshIntervalMs) || QUOTAS_REFRESH_INTERVAL_MS))
  React.useEffect(() => {
    if (isPreview) return () => {}
    void loadQuotas(false)
    const pollTimer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      void loadQuotas(false)
    }, quotasIntervalMs)
    const tickTimer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      setNowTick(Date.now())
    }, 30_000)
    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'hidden') {
        setNowTick(Date.now())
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
        health: { online: true, proxyOnline: true, latencyMs: 14, onlineMachines: 1, totalMachines: 1, activeEngines: { persona: 1, agy: 1, codex: 0, claude: 0 } },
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

  const renderQuotaWindowRow = (key: string, label: string, remainingPercent: unknown, resetsAt: unknown) => {
    const pct = Math.max(0, Math.min(100, Number.isFinite(Number(remainingPercent)) ? Number(remainingPercent) : 0))
    const tone = getQuotaTone(pct)
    const exhausted = tone === 'exhausted'
    const resetDetail = formatQuotaResetDetail(resetsAt, t, { now: nowTick, exhausted })
    const barWidth = exhausted ? 0 : (tone === 'low' ? Math.max(4, pct) : pct)
    return h(
      'div',
      { key, className: 'dsh-home-quota-win', 'data-tone': tone },
      h(
        'div',
        { className: 'dsh-home-quota-win-head' },
        h(
          'span',
          { className: 'dsh-home-quota-win-label' },
          h('span', null, label),
          exhausted &&
            h('span', { className: 'dsh-home-quota-pill', 'data-tone': 'exhausted' }, t('home.quotaExhausted')),
          tone === 'low' &&
            h('span', { className: 'dsh-home-quota-pill', 'data-tone': 'low' }, t('home.quotaLow')),
        ),
        h(
          'span',
          { className: 'dsh-home-quota-win-meta' },
          resetDetail && h('span', { className: 'dsh-home-quota-reset' }, resetDetail),
          h('span', { className: 'dsh-home-quota-pct' }, t('home.quotaRemaining').replace('{percent}', String(pct))),
        ),
      ),
      h(
        'div',
        {
          className: 'dsh-home-quota-bar',
          'data-tone': tone,
          'data-low': pct <= 20 ? 'true' : 'false',
          'data-exhausted': exhausted ? 'true' : 'false',
        },
        h('span', { style: { width: `${barWidth}%` } }),
      ),
    )
  }

  const worstWindowsTone = (windows: any[]) => {
    let worst = 'normal'
    for (const win of Array.isArray(windows) ? windows : []) {
      const tone = getQuotaTone(win?.remainingPercent)
      if (tone === 'exhausted') return 'exhausted'
      if (tone === 'low') worst = 'low'
    }
    return worst
  }

  const showClaudeNotice = React.useCallback((tone: 'info' | 'warn' | 'error', text: string) => {
    if (!mountedRef.current) return
    setClaudeNotice({ tone, text })
    if (claudeNoticeTimerRef.current !== null) window.clearTimeout(claudeNoticeTimerRef.current)
    claudeNoticeTimerRef.current = window.setTimeout(() => {
      claudeNoticeTimerRef.current = null
      if (mountedRef.current) setClaudeNotice(null)
    }, 5000)
  }, [])

  const handleRefreshClaudeQuota = React.useCallback(async () => {
    if (isPreview || claudeRefreshing) return
    setClaudeRefreshing(true)
    setClaudeNotice(null)
    try {
      const res = await fetch(CLAUDE_QUOTA_REFRESH_PATH, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      })
      const body = await res.json().catch(() => null)
      if (!mountedRef.current) return

      const nextClaude = body?.quota && typeof body.quota === 'object' ? body.quota : null
      if (nextClaude && nextClaude.available) {
        const updatedAt = typeof body?.updatedAt === 'number'
          ? body.updatedAt
          : (typeof nextClaude.updatedAt === 'number' ? nextClaude.updatedAt : Date.now())
        const patchedClaude = {
          id: 'claude',
          provider: 'claude',
          label: t('home.quotaClaude'),
          accentColor: '#f97316',
          builtin: true,
          kind: 'windows',
          ...nextClaude,
          updatedAt,
        }
        setQuotas((prev: any) => {
          if (!prev || typeof prev !== 'object') {
            return {
              ok: true,
              generatedAt: Date.now(),
              anyAvailable: true,
              claude: patchedClaude,
              providers: [patchedClaude],
            }
          }
          const prevProviders = Array.isArray(prev.providers) ? prev.providers : []
          let replaced = false
          const nextProviders = prevProviders.map((item: any) => {
            if ((item?.id || item?.provider) === 'claude') {
              replaced = true
              return { ...item, ...patchedClaude }
            }
            return item
          })
          if (!replaced && prevProviders.length > 0) {
            nextProviders.push(patchedClaude)
          }
          return {
            ...prev,
            claude: { ...(prev.claude || {}), ...patchedClaude },
            ...(Array.isArray(prev.providers) ? { providers: nextProviders } : {}),
            anyAvailable: true,
          }
        })
        setNowTick(Date.now())
      }

      if (typeof body?.cooldownRemainingSec === 'number' && body.cooldownRemainingSec > 0) {
        showClaudeNotice(
          'info',
          t('home.quotaClaudeCooldown').replace('{sec}', String(body.cooldownRemainingSec)),
        )
        return
      }

      if (!res.ok || body?.ok === false) {
        const reason = typeof body?.reason === 'string' ? body.reason : ''
        if (reason === 'timeout') {
          showClaudeNotice('warn', t('home.quotaTimeout'))
        } else if (reason === 'bad-response') {
          showClaudeNotice('error', t('home.quotaClaudeBadResponse'))
        } else {
          showClaudeNotice('warn', t('home.quotaClaudeRefreshFailed'))
        }
      }
    } catch {
      showClaudeNotice('warn', t('home.quotaClaudeRefreshFailed'))
    } finally {
      if (mountedRef.current) setClaudeRefreshing(false)
    }
  }, [claudeRefreshing, isPreview, showClaudeNotice, t])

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

  const renderQuotaCards = () => {
    const initialLoading = !effectiveQuotas && quotasLoading
    const builtinMeta: Record<string, any> = {
      antigravity: { id: 'antigravity', label: t('home.quotaAntigravity'), accentColor: '#5eead4', builtin: true, kind: 'windows' },
      codex: { id: 'codex', label: t('home.quotaCodex'), accentColor: '#a78bfa', builtin: true, kind: 'windows' },
      claude: { id: 'claude', label: t('home.quotaClaude'), accentColor: '#f97316', builtin: true, kind: 'windows' },
      dsh: { id: 'dsh', label: t('home.quotaDsh'), accentColor: '#60a5fa', builtin: true, kind: 'money' },
    }

    const rawProviders = Array.isArray(effectiveQuotas?.providers)
      ? effectiveQuotas.providers
      : [
          { ...builtinMeta.antigravity, ...(effectiveQuotas?.antigravity || { available: false, provider: 'antigravity' }) },
          { ...builtinMeta.codex, ...(effectiveQuotas?.codex || { available: false, provider: 'codex' }) },
          ...(effectiveQuotas?.claude ? [{ ...builtinMeta.claude, ...effectiveQuotas.claude }] : []),
          { ...builtinMeta.dsh, ...(effectiveQuotas?.dsh || { available: false, provider: 'dsh' }) },
        ]

    const hideUnavailable = effectiveQuotas?.hideUnavailable === true
    const erasedIds = Array.isArray(effectiveQuotas?.erasedIds) ? effectiveQuotas.erasedIds : []
    const erasedBuiltins = ['antigravity', 'codex', 'claude', 'dsh']
      .filter((id) => erasedIds.includes(id))
      .map((id) => builtinMeta[id])

    let hiddenUnconfiguredCount = 0
    const visibleProviders = initialLoading
      ? rawProviders
      : rawProviders.filter((item: any) => {
          const isUnconfigured = !item?.available && (item?.reason === 'not-installed' || item?.reason === 'not-configured')
          if (hideUnavailable && isUnconfigured) {
            hiddenUnconfiguredCount += 1
            return false
          }
          return true
        })

    const computeItemTone = (item: any) => {
      if (!item?.available) return 'normal'
      if (Array.isArray(item.windows) && item.windows.length > 0) {
        return worstWindowsTone(item.windows)
      }
      if (item.kind === 'money' && typeof item.total === 'number') {
        return item.total <= 0 ? 'exhausted' : (item.total < 5 ? 'low' : 'normal')
      }
      if (item.kind === 'percent' && typeof item.remainingPercent === 'number') {
        return getQuotaTone(item.remainingPercent)
      }
      return 'normal'
    }

    const itemTones = visibleProviders.map(computeItemTone)
    const sectionDotTone = itemTones.includes('exhausted')
      ? 'alert'
      : (itemTones.includes('low') ? 'warn' : 'quota')

    const renderDotStyle = (accentColor: unknown) => {
      if (typeof accentColor === 'string' && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/u.test(accentColor)) {
        return { background: accentColor, boxShadow: `0 0 8px ${accentColor}8c` }
      }
      return undefined
    }

    const renderProviderCard = (item: any, idx: number) => {
      const id = String(item?.id || item?.provider || `provider-${idx}`)
      const tone = computeItemTone(item)
      const displayLabel = builtinMeta[id]?.label || item?.label || id
      const kind = item?.kind || builtinMeta[id]?.kind || 'metric'
      const isAntigravity = id === 'antigravity'
      const isCodex = id === 'codex'
      const isClaude = id === 'claude'
      const hasWindows = Boolean(item?.available && Array.isArray(item.windows) && item.windows.length > 0)
      const isMoney = Boolean(item?.available && kind === 'money' && typeof item.total === 'number')
      const isPercent = Boolean(item?.available && kind === 'percent' && typeof item.remainingPercent === 'number')
      const isMetric = Boolean(item?.available && !hasWindows && !isMoney && !isPercent && typeof item.value === 'number')

      let badgeNode = null
      if (isAntigravity) {
        badgeNode = tone === 'exhausted'
          ? h('span', { className: 'dsh-home-quota-pill', 'data-tone': 'exhausted' }, t('home.quotaExhausted'))
          : tone === 'low'
            ? h('span', { className: 'dsh-home-quota-pill', 'data-tone': 'low' }, t('home.quotaLow'))
            : h('span', { className: 'dsh-home-quota-pill' }, 'AGY')
      } else if (isCodex || isClaude) {
        const planBadge = item?.plan ? String(item.plan).trim().toUpperCase() : ''
        const sourceBadge = isClaude && typeof item?.source === 'string' && item.source.trim() !== ''
          ? item.source.trim().toUpperCase()
          : ''
        badgeNode = h(
          React.Fragment,
          null,
          tone === 'exhausted' &&
            h('span', { className: 'dsh-home-quota-pill', 'data-tone': 'exhausted' }, t('home.quotaExhausted')),
          planBadge &&
            h('span', { className: 'dsh-home-quota-pill', 'data-tone': 'plan' }, planBadge),
          sourceBadge
            ? h('span', { className: 'dsh-home-quota-pill', 'data-tone': 'source' }, sourceBadge)
            : (!planBadge && h('span', { className: 'dsh-home-quota-pill' }, isClaude ? 'HUB' : 'CLI')),
          isClaude &&
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-home-quota-card-refresh-btn',
                'data-action': 'refresh-claude-quota',
                'data-loading': claudeRefreshing ? 'true' : 'false',
                title: claudeRefreshing ? t('home.quotaClaudeRefreshing') : t('home.quotaClaudeRefresh'),
                'aria-label': claudeRefreshing ? t('home.quotaClaudeRefreshing') : t('home.quotaClaudeRefresh'),
                disabled: isPreview || claudeRefreshing,
                onClick: () => void handleRefreshClaudeQuota(),
              },
              h(QuotaRefreshIcon as any, { spinning: claudeRefreshing }),
            ),
        )
      } else if (kind === 'money') {
        badgeNode = h(
          React.Fragment,
          null,
          tone === 'exhausted' &&
            h('span', { className: 'dsh-home-quota-pill', 'data-tone': 'exhausted' }, t('home.quotaExhausted')),
          h('span', { className: 'dsh-home-quota-pill' }, isMoney && item.currency ? item.currency : (id === 'dsh' ? 'API' : t('home.quotasCustomBadge'))),
        )
      } else {
        badgeNode = h(
          React.Fragment,
          null,
          tone === 'exhausted' &&
            h('span', { className: 'dsh-home-quota-pill', 'data-tone': 'exhausted' }, t('home.quotaExhausted')),
          h('span', { className: 'dsh-home-quota-pill' }, item.unit || t('home.quotasCustomBadge')),
        )
      }

      let bodyContent = null
      if (initialLoading) {
        bodyContent = h('div', { className: 'dsh-home-quota-empty' }, t('home.quotaCardLoading'))
      } else if (!item?.available) {
        bodyContent = h('div', { className: 'dsh-home-quota-empty' }, formatQuotaUnavailableReason(item?.reason, t))
      } else if (isAntigravity && hasWindows) {
        const agyGroups = groupAntigravityWindows(item.windows)
        bodyContent = agyGroups.map((grp) =>
          h(
            'div',
            { key: grp.group, className: 'dsh-home-quota-group' },
            h('div', { className: 'dsh-home-quota-group-title' }, grp.group),
            grp.windows.map((win: any, wIdx: number) =>
              renderQuotaWindowRow(
                `${grp.group}-${win.id}-${wIdx}`,
                win.id === 'weekly' ? t('home.windowWeekly') : t('home.windowFiveHour'),
                win.remainingPercent,
                win.resetsAt,
              ),
            ),
          ),
        )
      } else if (hasWindows) {
        bodyContent = item.windows.map((win: any, wIdx: number) =>
          renderQuotaWindowRow(
            `${win.id || wIdx}-${wIdx}`,
            (isCodex || isClaude) ? formatCodexWindowLabel(win, t) : (win.label || win.id || String(wIdx + 1)),
            win.remainingPercent,
            win.resetsAt,
          ),
        )
      } else if (isMoney) {
        const toppedUp = typeof item.toppedUp === 'number' && Number.isFinite(item.toppedUp) ? item.toppedUp : null
        const granted = typeof item.granted === 'number' && Number.isFinite(item.granted) ? item.granted : null
        const hasWalletBreakdown = toppedUp !== null || granted !== null
        const walletSum = Math.max(0, (toppedUp ?? 0) + (granted ?? 0))
        const topupRatio = walletSum > 0 ? Math.round(((toppedUp ?? 0) / walletSum) * 100) : 0
        const grantRatio = walletSum > 0 ? Math.max(0, 100 - topupRatio) : 0
        bodyContent = h(
          React.Fragment,
          null,
          h(
            'div',
            { className: 'dsh-home-quota-balance-hero' },
            h('span', { className: 'dsh-home-quota-balance-caption' }, t('home.quotaAvailableTotal')),
            h('span', { className: 'dsh-home-quota-amount' }, formatCurrencyAmount(item.currency, item.total)),
          ),
          hasWalletBreakdown && walletSum > 0 &&
            h(
              'div',
              { className: 'dsh-home-quota-wallet-bar', 'aria-hidden': 'true' },
              topupRatio > 0 && h('span', { className: 'dsh-home-quota-wallet-seg-topup', style: { width: `${topupRatio}%` } }),
              grantRatio > 0 && h('span', { className: 'dsh-home-quota-wallet-seg-grant', style: { width: `${grantRatio}%` } }),
            ),
          hasWalletBreakdown &&
            h(
              'div',
              { className: 'dsh-home-quota-sub' },
              `${t('home.quotaToppedUp')} ${formatCurrencyAmount(item.currency, toppedUp ?? 0)} · ${t('home.quotaGranted')} ${formatCurrencyAmount(item.currency, granted ?? 0)}`,
            ),
          !hasWalletBreakdown && typeof item.secondaryValue === 'number' &&
            h(
              'div',
              { className: 'dsh-home-quota-sub' },
              `${t('home.quotasMetricSecondary')} ${formatCurrencyAmount(item.currency, item.secondaryValue)}`,
            ),
        )
      } else if (isPercent) {
        const pct = Math.max(0, Math.min(100, Math.round(item.remainingPercent)))
        bodyContent = h(
          React.Fragment,
          null,
          renderQuotaWindowRow(`${id}-pct`, item.unit || displayLabel, pct, item.resetsAt),
          typeof item.secondaryValue === 'number' &&
            h(
              'div',
              { className: 'dsh-home-quota-sub' },
              `${t('home.quotasMetricSecondary')}: ${item.secondaryValue}${item.unit ? ` ${item.unit}` : ''}`,
            ),
        )
      } else if (isMetric) {
        bodyContent = h(
          React.Fragment,
          null,
          h(
            'div',
            { className: 'dsh-home-quota-balance-hero' },
            item.unit && h('span', { className: 'dsh-home-quota-balance-caption' }, item.unit),
            h('span', { className: 'dsh-home-quota-amount' }, `${item.value}${item.unit ? ` ${item.unit}` : ''}`),
          ),
          typeof item.secondaryValue === 'number' &&
            h(
              'div',
              { className: 'dsh-home-quota-sub' },
              `${t('home.quotasMetricSecondary')}: ${item.secondaryValue}${item.unit ? ` ${item.unit}` : ''}`,
            ),
        )
      } else {
        bodyContent = h('div', { className: 'dsh-home-quota-empty' }, formatQuotaUnavailableReason(item?.reason, t))
      }

      return h(
        'article',
        {
          key: id,
          className: 'dsh-home-quota-card',
          'data-provider': id,
          'data-kind': kind,
          'data-tone': tone,
        },
        h(
          'div',
          { className: 'dsh-home-quota-top' },
          h(
            'span',
            { className: 'dsh-home-quota-brand' },
            h('span', {
              className: 'dsh-home-quota-dot',
              'data-provider': id,
              style: !builtinMeta[id] ? renderDotStyle(item?.accentColor) : undefined,
            }),
            h('span', { className: 'dsh-home-quota-name' }, displayLabel),
          ),
          h(
            'span',
            { className: 'dsh-home-quota-badges' },
            badgeNode,
            quotaManageOpen &&
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-home-quota-erase-btn',
                  'data-action': 'erase-quota-provider',
                  'data-provider-id': id,
                  title: t('home.quotasEraseTitle'),
                  disabled: isPreview || quotaMutating,
                  onClick: () => void mutateQuotaProviders({ action: 'erase', id }),
                },
                t('home.quotasErase'),
              ),
          ),
        ),
        h(
          'div',
          { className: 'dsh-home-quota-body' },
          bodyContent,
          isClaude && (item?.updatedAt || claudeNotice || claudeRefreshing) &&
            h(
              'div',
              { className: 'dsh-home-quota-card-foot', 'data-role': 'claude-quota-footer' },
              item?.updatedAt &&
                h(
                  'span',
                  { className: 'dsh-home-quota-card-updated' },
                  t('home.quotasUpdatedAt').replace('{time}', formatClockTime(item.updatedAt)),
                ),
              claudeRefreshing
                ? h('span', { className: 'dsh-home-quota-card-notice', 'data-tone': 'info' }, t('home.quotaClaudeRefreshing'))
                : (claudeNotice &&
                    h(
                      'span',
                      { className: 'dsh-home-quota-card-notice', 'data-tone': claudeNotice.tone, role: 'status' },
                      claudeNotice.text,
                    )),
            ),
        ),
      )
    }

    const renderedCards = visibleProviders.map(renderProviderCard)
    const countAttr = renderedCards.length <= 4 ? String(renderedCards.length) : 'many'

    const updatedClock = effectiveQuotas?.generatedAt ? formatClockTime(effectiveQuotas.generatedAt) : ''
    const updatedLabel = quotasLoading
      ? t('home.quotasRefreshing')
      : (updatedClock ? t('home.quotasUpdatedAt').replace('{time}', updatedClock) : '')

    return h(
      'section',
      { key: 'quotas', className: 'dsh-home-glass dsh-home-quotas-section', 'data-module': 'provider-quotas', 'data-section-id': 'quotas' },
      h(
        'div',
        { className: 'dsh-home-quotas-head' },
        h(
          'span',
          { className: 'dsh-home-quotas-title' },
          h('span', { className: 'dsh-home-panel-dot', 'data-tone': sectionDotTone }),
          h('span', null, t('home.quotasTitle')),
          hiddenUnconfiguredCount > 0 &&
            h(
              'span',
              { className: 'dsh-home-quotas-hidden-pill', 'data-hidden-count': String(hiddenUnconfiguredCount) },
              t('home.quotasHiddenCount').replace('{count}', String(hiddenUnconfiguredCount)),
            ),
        ),
        h(
          'div',
          { className: 'dsh-home-quotas-tools' },
          updatedLabel && h('span', { className: 'dsh-home-quotas-updated' }, updatedLabel),
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-home-quotas-manage-btn',
              'data-action': 'toggle-manage-quotas',
              'data-active': quotaManageOpen ? 'true' : 'false',
              onClick: () => {
                setQuotaManageOpen((prev) => !prev)
                setQuotaFormError('')
              },
            },
            quotaManageOpen ? t('home.quotasManageDone') : t('home.quotasManage'),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-home-quotas-refresh-btn',
              'data-action': 'refresh-quotas',
              disabled: isPreview || quotasLoading,
              onClick: () => void loadQuotas(true),
            },
            h(QuotaRefreshIcon as any, { spinning: quotasLoading }),
            h('span', null, t('home.quotasRefresh')),
          ),
        ),
      ),
      quotaManageOpen &&
        h(
          'div',
          { className: 'dsh-home-quotas-manage-bar', 'data-panel': 'quota-manage' },
          h(
            'div',
            { className: 'dsh-home-quotas-manage-row' },
            h(
              'label',
              { className: 'dsh-home-quotas-switch' },
              h('input', {
                type: 'checkbox',
                'data-action': 'toggle-hide-unavailable',
                checked: hideUnavailable,
                disabled: isPreview || quotaMutating,
                onChange: (ev) =>
                  void mutateQuotaProviders({
                    action: 'set-preferences',
                    hideUnavailable: Boolean(ev.target.checked),
                  }),
              }),
              h('span', null, t('home.quotasAutoHide')),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-home-quotas-manage-btn',
                'data-action': 'toggle-add-quota-form',
                'data-active': quotaAddFormOpen ? 'true' : 'false',
                onClick: () => {
                  setQuotaAddFormOpen((prev) => !prev)
                  setQuotaFormError('')
                },
              },
              t('home.quotasAddCustomToggle'),
            ),
          ),
          erasedBuiltins.length > 0 &&
            h(
              'div',
              { className: 'dsh-home-quotas-restore-row', 'data-panel': 'quota-restore' },
              h('span', null, `${t('home.quotasRestoreBuiltins')}:`),
              erasedBuiltins.map((meta) =>
                h(
                  'button',
                  {
                    key: meta.id,
                    type: 'button',
                    className: 'dsh-home-quotas-restore-chip',
                    'data-action': 'restore-quota-provider',
                    'data-provider-id': meta.id,
                    disabled: isPreview || quotaMutating,
                    onClick: () => void mutateQuotaProviders({ action: 'add', id: meta.id }),
                  },
                  `+ ${meta.label}`,
                ),
              ),
            ),
          quotaAddFormOpen &&
            h(
              'form',
              {
                className: 'dsh-home-quotas-form',
                'data-panel': 'quota-add-form',
                onSubmit: handleSubmitCustomQuota,
              },
              h(
                'div',
                { className: 'dsh-home-quotas-field' },
                h('label', null, t('home.quotasFormLabel')),
                h('input', {
                  type: 'text',
                  className: 'dsh-home-quotas-input',
                  value: customForm.label,
                  placeholder: t('home.quotasFormLabelPh'),
                  onChange: (ev: any) => setCustomForm((prev) => ({ ...prev, label: ev.target.value })),
                }),
              ),
              h(
                'div',
                { className: 'dsh-home-quotas-field' },
                h('label', null, t('home.quotasFormMode')),
                h(
                  'select',
                  {
                    className: 'dsh-home-quotas-input',
                    value: customForm.displayMode,
                    onChange: (ev: any) => setCustomForm((prev) => ({ ...prev, displayMode: ev.target.value })),
                  },
                  h('option', { value: 'money' }, t('home.quotasModeMoney')),
                  h('option', { value: 'percent' }, t('home.quotasModePercent')),
                  h('option', { value: 'metric' }, t('home.quotasModeMetric')),
                ),
              ),
              h(
                'div',
                { className: 'dsh-home-quotas-field', 'data-wide': 'true' },
                h('label', null, t('home.quotasFormUrl')),
                h('input', {
                  type: 'url',
                  className: 'dsh-home-quotas-input',
                  value: customForm.url,
                  placeholder: t('home.quotasFormUrlPh'),
                  onChange: (ev: any) => setCustomForm((prev) => ({ ...prev, url: ev.target.value })),
                }),
              ),
              h(
                'div',
                { className: 'dsh-home-quotas-field' },
                h('label', null, t('home.quotasFormEnv')),
                h('input', {
                  type: 'text',
                  className: 'dsh-home-quotas-input',
                  value: customForm.apiKeyEnv,
                  placeholder: t('home.quotasFormEnvPh'),
                  onChange: (ev: any) => setCustomForm((prev) => ({ ...prev, apiKeyEnv: ev.target.value })),
                }),
              ),
              h(
                'div',
                { className: 'dsh-home-quotas-field' },
                h('label', null, t('home.quotasFormValuePath')),
                h('input', {
                  type: 'text',
                  className: 'dsh-home-quotas-input',
                  value: customForm.valuePath,
                  placeholder: t('home.quotasFormValuePathPh'),
                  onChange: (ev: any) => setCustomForm((prev) => ({ ...prev, valuePath: ev.target.value })),
                }),
              ),
              h(
                'div',
                { className: 'dsh-home-quotas-field' },
                h('label', null, t('home.quotasFormCurrency')),
                h('input', {
                  type: 'text',
                  className: 'dsh-home-quotas-input',
                  value: customForm.currency,
                  placeholder: t('home.quotasFormCurrencyPh'),
                  onChange: (ev: any) => setCustomForm((prev) => ({ ...prev, currency: ev.target.value })),
                }),
              ),
              h(
                'div',
                { className: 'dsh-home-quotas-field' },
                h('label', null, t('home.quotasFormColor')),
                h('input', {
                  type: 'text',
                  className: 'dsh-home-quotas-input',
                  value: customForm.accentColor,
                  placeholder: '#f472b6',
                  onChange: (ev) => setCustomForm((prev) => ({ ...prev, accentColor: ev.target.value })),
                }),
              ),
              h(
                'div',
                { className: 'dsh-home-quotas-form-actions' },
                quotaFormError && h('span', { className: 'dsh-home-quotas-form-error' }, quotaFormError),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-home-quotas-manage-btn',
                    onClick: () => {
                      setQuotaAddFormOpen(false)
                      setQuotaFormError('')
                    },
                  },
                  t('home.quotasFormCancel'),
                ),
                h(
                  'button',
                  {
                    type: 'submit',
                    className: 'dsh-home-quotas-refresh-btn',
                    'data-action': 'submit-custom-quota',
                    disabled: isPreview || quotaMutating,
                  },
                  quotaMutating ? t('home.quotasFormSubmitting') : t('home.quotasFormSubmit'),
                ),
              ),
            ),
        ),
      renderedCards.length === 0
        ? h(
            'div',
            { className: 'dsh-home-quotas-empty-bar', 'data-count': '0' },
            h(
              'span',
              null,
              hiddenUnconfiguredCount > 0
                ? t('home.quotasEmptyHidden').replace('{count}', String(hiddenUnconfiguredCount))
                : t('home.quotasEmptyTitle'),
            ),
            h(
              'div',
              { className: 'dsh-home-quotas-empty-actions' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-home-quotas-manage-btn',
                  'data-action': 'empty-manage-quotas',
                  onClick: () => setQuotaManageOpen(true),
                },
                t('home.quotasManage'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-home-quotas-refresh-btn',
                  'data-action': 'empty-add-quota',
                  onClick: () => {
                    setQuotaManageOpen(true)
                    setQuotaAddFormOpen(true)
                  },
                },
                t('home.quotasAddSource'),
              ),
            ),
          )
        : h(
            'div',
            {
              className: 'dsh-home-quotas-grid',
              'data-count': countAttr,
              'data-visible-count': String(renderedCards.length),
            },
            renderedCards,
          ),
    )
  }

  const personaOffline = Boolean(
    preview?.attention
      ? preview.attention.online === false
      : (data && (data.online === false || data.health?.online === false)),
  )
  const hidePersonaSections = personaOffline && effectiveSettings.autoHidePersonaSectionsWhenOffline !== false
  const homeSectionsConfig = Array.isArray(effectiveSettings.homeSections) && effectiveSettings.homeSections.length > 0
    ? effectiveSettings.homeSections
    : DEFAULT_HOME_SECTIONS

  const personaOnlyIds = new Set(['needsYou', 'tasks', 'deliveries'])
  const activeHomeSectionIds = homeSectionsConfig
    .filter((s: any) => s && s.enabled !== false && (!hidePersonaSections || !personaOnlyIds.has(s.id)))
    .map((s: any) => s.id)

  return h(
    'div',
    {
      className: 'dsh-home-shell',
      'data-screen': 'command-center',
      'data-standalone': standalone ? 'true' : 'false',
      'data-glass-preset': effectiveSettings.glassPreset || 'smoky',
      'data-persona-offline-compact': hidePersonaSections ? 'true' : 'false',
    },
    h(
      'div',
      { className: 'dsh-home-inner' },
      // Top Command Bar: Greeting + Live Health Pills + Single-Row Dual-Track Launch + Settings
      h(
        'header',
        { className: 'dsh-home-glass dsh-home-topbar' },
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
                typeof health?.latencyMs === 'number' && ` ${t('home.healthLatency').replace('{ms}', String(health.latencyMs))}`,
              ),
            !hidePersonaSections &&
              h(
                'span',
                { className: 'dsh-home-health-pill' },
                h('span', { className: 'dsh-att-dot', 'data-state': health?.proxyOnline !== false ? 'online' : 'offline' }),
                `${t('home.healthProxy')} ${health?.proxyOnline !== false ? t('home.healthOk') : t('home.healthDown')}`,
              ),
            !hidePersonaSections &&
              h(
                'span',
                { className: 'dsh-home-health-pill' },
                `${t('home.healthMachines')} ${health?.onlineMachines ?? 0}/${health?.totalMachines ?? 0}`,
              ),
            h(
              'span',
              { className: 'dsh-home-health-pill' },
              activeEngineNames.join(' · '),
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
      !isPreview && health?.online && (health.upgrade || health.capabilities?.length > 0) &&
        h(HubTools, { health, t, open: openExternalSession }),
      feedback && h('div', { className: 'dsh-home-feedback', role: 'status' }, feedback),
      (() => {
        const renderSectionById = (id: string) => {
          if (id === 'quotas') return renderQuotaCards()
          if (id === 'needsYou') {
            return h(
              'section',
              {
                key: 'needsYou',
                className: 'dsh-home-glass dsh-home-panel',
                'data-module': 'needs-decision',
                'data-section-id': 'needsYou',
                'data-alert': needsYou.length > 0 ? 'true' : 'false',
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
                  { className: 'dsh-att-sec-badge', 'data-alert': needsYou.length > 0 ? 'true' : 'false' },
                  String(needsYou.length),
                ),
              ),
              h(
                'div',
                { className: 'dsh-home-stack' },
                needsYou.length === 0
                  ? h(
                      'div',
                      { className: 'dsh-home-empty-clean' },
                      h('span', { className: 'dsh-home-empty-check', 'aria-hidden': 'true' }, '✓'),
                      h('span', null, t('home.emptyNeedsClean')),
                    )
                  : needsYou.map((item: any) =>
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
                h('span', { className: 'dsh-att-sec-badge' }, String(activeTasks.length)),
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
                h('span', { className: 'dsh-att-sec-badge' }, String(recentDeliveries.length)),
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

        const out = []
        for (let i = 0; i < activeHomeSectionIds.length; i++) {
          const id = activeHomeSectionIds[i]
          if (
            id === 'needsYou' &&
            activeHomeSectionIds[i + 1] === 'tasks' &&
            activeHomeSectionIds[i + 2] === 'deliveries'
          ) {
            out.push(
              h(
                'div',
                { key: 'persona-columns', className: 'dsh-home-columns' },
                renderSectionById('needsYou'),
                h(
                  'div',
                  { className: 'dsh-home-right-col' },
                  renderSectionById('tasks'),
                  renderSectionById('deliveries'),
                ),
              ),
            )
            i += 2
            continue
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
                  h(AnalyticsDashboard, { t, compact: true }),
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
      t,
      isPreview,
    }),
  )
}

