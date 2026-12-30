import type * as ReactNS from 'react'
import type { GlassPreset } from '../../shared/types'
import type { TranslateFn } from '../globals'
import type { ClientRuntime } from '../runtime'
import { isNativeTabRoute, trimPreviewTabsLru } from '../frame-host'
import {
  ANALYTICS_ROUTE,
  DEFAULT_CLIENT_SETTINGS,
  DOCS_ROUTE,
  FILE_PATH,
  MAX_PREVIEW_TABS,
  NS,
  PREVIEW_CHUNK_LINES,
  ROUTES,
  TELEMETRY_PATH,
  TODOS_ROUTE,
} from '../constants'
import {
  buildContextTooltip,
  extractDocsRouteTargetPath,
  formatMs,
  formatSourceLabel,
  getRoutePathname,
  normalizeClientGlassPreset,
  resolveEngineStyle,
  formatTokens,
  parseFileUri,
  readPreviewWidth,
  savePreviewWidth,
} from '../utils'
import { renderMarkdown } from '../markdown'
import { AnalyticsDashboard } from './AnalyticsDashboard'
import { DocsCenter } from './DocsCenter'
import { PluginSettingsModal } from './PluginSettingsModal'
import { TodoProjectionView } from './TodoProjectionView'

export interface PersonaPageProps {
  runtime: ClientRuntime
  t?: TranslateFn
  preview?: any
}

const TelemetryBar = React.memo(function TelemetryBar({ telemetry, t }: { telemetry: any; t: TranslateFn }) {
  const turn = telemetry?.turn || null
  const live = Boolean(telemetry?.hasSession && (telemetry.status === 'working' || turn?.live))
  const [nowTick, setNowTick] = React.useState(() => Date.now())

  React.useEffect(() => {
    if (!live) return
    setNowTick(Date.now())
    const ticker = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      setNowTick(Date.now())
    }, 250)
    return () => window.clearInterval(ticker)
  }, [live, telemetry?.turn?.ts])

  if (!telemetry || !telemetry.hasSession) return null
  const src = typeof telemetry.source === 'string' && telemetry.source ? telemetry.source : 'persona'
  const srcLabel = formatSourceLabel(src)
  const liveElapsedMs = live && turn?.ts ? Math.max(turn.elapsedMs || 0, nowTick - turn.ts) : turn?.totalMs ?? null
  const ctxPct = typeof telemetry.contextPercent === 'number' ? telemetry.contextPercent : null
  const ctxLevel = ctxPct !== null && ctxPct >= 85 ? 'high' : ctxPct !== null && ctxPct >= 70 ? 'warn' : 'ok'
  const metricNodes: any[] = []
  const pushMetric = (key: string, label: string | null, value: string, accent?: string) => {
    if (metricNodes.length > 0) metricNodes.push(h('span', { key: `sep-${key}`, className: 'dsh-persona-tel-sep', 'aria-hidden': 'true' }))
    metricNodes.push(
      h(
        'span',
        { key, className: 'dsh-persona-tel-metric', 'data-accent': accent || undefined },
        label ? h('span', null, label) : null,
        h('strong', null, value),
      ),
    )
  }

  if (turn) {
    if (turn.ttftMs !== null && turn.ttftMs !== undefined) {
      pushMetric('ttft', t('tel.ttft'), formatMs(turn.ttftMs))
    } else if (live && liveElapsedMs !== null) {
      pushMetric('thinking', t('tel.thinking'), formatMs(liveElapsedMs), 'live')
    }
    if (typeof turn.tokPerSec === 'number' && turn.tokPerSec > 0) {
      pushMetric('tps', null, `${turn.tokPerSec.toFixed(1)} tok/s`, 'speed')
    }
    if (live && turn.ttftMs !== null && liveElapsedMs !== null) {
      pushMetric('elapsed', t('tel.running'), formatMs(liveElapsedMs), 'live')
    } else if (!live && typeof turn.totalMs === 'number' && turn.totalMs > 0) {
      pushMetric('total', null, formatMs(turn.totalMs))
    }
    if (typeof turn.deltaTokens === 'number' && turn.deltaTokens > 0) {
      pushMetric('delta', null, `+${formatTokens(turn.deltaTokens)} tok`)
    }
  } else if (telemetry.outputTokens > 0) {
    pushMetric('totalOut', t('tel.totalOut'), formatTokens(telemetry.outputTokens))
  }

  return h(
    'div',
    { className: 'dsh-persona-telemetry', role: 'status', 'aria-live': 'polite' },
    h(
      'div',
      { className: 'dsh-persona-tel-group' },
      h('span', { className: 'dsh-persona-tel-dot', 'data-live': live ? 'true' : 'false', 'aria-hidden': 'true' }),
      h('span', { className: 'dsh-unified-ws-badge', 'data-source': src, style: resolveEngineStyle(src) }, srcLabel),
      telemetry.model && h('span', { className: 'dsh-persona-tel-model', title: telemetry.model }, telemetry.model),
    ),
    h(
      'div',
      { className: 'dsh-persona-tel-group' },
      metricNodes,
      ctxPct !== null &&
        metricNodes.length > 0 &&
        h('span', { className: 'dsh-persona-tel-sep', 'aria-hidden': 'true' }),
      ctxPct !== null &&
        h(
          'span',
          { className: 'dsh-persona-tel-ctx', title: buildContextTooltip(t, telemetry) },
          h('span', null, `${t('tel.context')} ${ctxPct}%`),
          h(
            'span',
            { className: 'dsh-persona-tel-bar', 'aria-hidden': 'true' },
            h('span', {
              className: 'dsh-persona-tel-bar-fill',
              'data-level': ctxLevel,
              style: { width: `${Math.max(2, Math.min(100, ctxPct))}%` },
            }),
          ),
          telemetry.contextWindow > 0 &&
            h('span', null, `(${formatTokens(telemetry.contextTokens)} / ${formatTokens(telemetry.contextWindow)})`),
        ),
    ),
  )
})

const PreviewMarkdownView = React.memo(function PreviewMarkdownView({
  tabId,
  content,
  onLink,
  t,
}: {
  tabId: string
  content: string
  onLink: (href: string) => void
  t: TranslateFn
}) {
  const allLines = React.useMemo(
    () => String(content || '').replace(/\r\n/g, '\n').split('\n'),
    [content],
  )
  const [visibleLimit, setVisibleLimit] = React.useState(PREVIEW_CHUNK_LINES)

  React.useEffect(() => {
    setVisibleLimit(PREVIEW_CHUNK_LINES)
  }, [tabId])

  const isTruncated = allLines.length > visibleLimit
  const displayContent = React.useMemo(
    () => (isTruncated ? allLines.slice(0, visibleLimit).join('\n') : String(content || '')),
    [allLines, content, isTruncated, visibleLimit],
  )
  const renderedNodes = React.useMemo(
    () => renderMarkdown(displayContent, onLink),
    [displayContent, onLink],
  )

  return h(
    'div',
    { className: 'dsh-persona-md' },
    renderedNodes,
    isTruncated &&
      h(
        'div',
        { className: 'dsh-persona-preview-more' },
        h(
          'span',
          null,
          t('preview.truncated')
            .replace('{shown}', String(visibleLimit))
            .replace('{total}', String(allLines.length)),
        ),
        h(
          'div',
          { className: 'dsh-persona-preview-more-actions' },
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-persona-preview-btn',
              onClick: () => setVisibleLimit(v => Math.min(allLines.length, v + PREVIEW_CHUNK_LINES)),
            },
            t('preview.loadMore'),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-persona-preview-btn',
              onClick: () => setVisibleLimit(allLines.length),
            },
            t('preview.showAll'),
          ),
        ),
      ),
  )
})

const PreviewCodeView = React.memo(function PreviewCodeView({
  tabId,
  content,
  line,
  endLine,
  codeBodyRef,
  t,
}: {
  tabId: string
  content: string
  line: number | null
  endLine: number | null
  codeBodyRef: ReactNS.RefObject<HTMLDivElement | null>
  t: TranslateFn
}) {
  const lines = React.useMemo(
    () => String(content || '').replace(/\r\n/g, '\n').split('\n'),
    [content],
  )
  const [visibleLimit, setVisibleLimit] = React.useState(() =>
    line && line > PREVIEW_CHUNK_LINES ? Math.min(lines.length, line + 200) : PREVIEW_CHUNK_LINES,
  )

  React.useEffect(() => {
    const targetLimit = line && line > PREVIEW_CHUNK_LINES ? Math.min(lines.length, line + 200) : PREVIEW_CHUNK_LINES
    setVisibleLimit(targetLimit)
  }, [tabId, line, lines.length])

  const isTruncated = lines.length > visibleLimit
  const shownLines = React.useMemo(
    () => (isTruncated ? lines.slice(0, visibleLimit) : lines),
    [lines, isTruncated, visibleLimit],
  )
  const hlStart = line || 0
  const hlEnd = endLine || hlStart

  return h(
    'div',
    { className: 'dsh-persona-code', ref: codeBodyRef },
    shownLines.map((ln, idx) => {
      const num = idx + 1
      const hl = hlStart > 0 && num >= hlStart && num <= hlEnd
      return h(
        'div',
        { key: num, className: 'dsh-persona-code-line', 'data-ln': num, 'data-hl': hl ? 'true' : 'false' },
        h('span', { className: 'dsh-persona-code-ln' }, String(num)),
        h('span', { className: 'dsh-persona-code-txt' }, ln || ' '),
      )
    }),
    isTruncated &&
      h(
        'div',
        { className: 'dsh-persona-preview-more' },
        h(
          'span',
          null,
          t('preview.truncated')
            .replace('{shown}', String(visibleLimit))
            .replace('{total}', String(lines.length)),
        ),
        h(
          'div',
          { className: 'dsh-persona-preview-more-actions' },
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-persona-preview-btn',
              onClick: () => setVisibleLimit(v => Math.min(lines.length, v + PREVIEW_CHUNK_LINES)),
            },
            t('preview.loadMore'),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-persona-preview-btn',
              onClick: () => setVisibleLimit(lines.length),
            },
            t('preview.showAll'),
          ),
        ),
      ),
  )
})

export function PersonaPage({ runtime, t: tProp, preview = null }: PersonaPageProps) {
  const {
    ctx,
    frameHost,
    usePluginSettings,
    usePreviewGlassPreset,
    setPreviewGlassPreset,
    refreshPluginSettings,
    updatePluginTokenStatus,
    mutatePluginSettings,
    resolveRouteLabel,
    setSharedRoute,
  } = runtime
  const t = tProp || ctx.locale.bind(NS)
  const isPreview = Boolean(preview)
  const usePersistentDom = frameHost.isPersistentDomSupported && !isPreview
  const pluginSettingsState = usePluginSettings(isPreview)
  const livePreviewGlass = usePreviewGlassPreset(isPreview)
  const [localPreviewGlass, setLocalPreviewGlass] = React.useState<GlassPreset | null>(null)
  const effectiveSettingsState = preview?.settings
    ? {
        ...pluginSettingsState,
        settings: { ...DEFAULT_CLIENT_SETTINGS, ...preview.settings },
      }
    : pluginSettingsState
  const effectiveSettings = effectiveSettingsState.settings || DEFAULT_CLIENT_SETTINGS
  const activeGlassPreset = normalizeClientGlassPreset(
    (isPreview ? localPreviewGlass : livePreviewGlass) || effectiveSettings.glassPreset,
  )
  const hidePersonaPixel = Boolean(effectiveSettings.hidePersonaPixel)

  const [hostSnap, setHostSnap] = React.useState(() => frameHost.getSnapshot())
  const [nativeReloadNonce, setNativeReloadNonce] = React.useState(0)
  const [settingsOpen, setSettingsOpen] = React.useState(Boolean(preview?.settingsOpen))
  const [confirmHibernateDraft, setConfirmHibernateDraft] = React.useState(false)
  const [telemetry, setTelemetry] = React.useState<any>(() => frameHost.getSnapshot().telemetry)
  const [tabs, setTabs] = React.useState<any[]>(() => (isPreview ? [] : frameHost.getSnapshot().savedTabs))
  const [activeTabId, setActiveTabId] = React.useState<string | null>(() =>
    isPreview ? null : frameHost.getSnapshot().savedActiveTabId,
  )
  const [copiedTag, setCopiedTag] = React.useState('')
  const [previewPct, setPreviewPct] = React.useState(readPreviewWidth)
  const [dragging, setDragging] = React.useState(false)

  const splitRef = React.useRef<HTMLDivElement | null>(null)
  const stageRef = React.useRef<HTMLDivElement | null>(null)
  const previewPanelRef = React.useRef<HTMLDivElement | null>(null)
  const codeBodyRef = React.useRef<HTMLDivElement | null>(null)
  const mountedRef = React.useRef(true)
  const mountTokenRef = React.useRef<number>(0)
  const previewPctRef = React.useRef(previewPct)
  const dragCleanupRef = React.useRef<(() => void) | null>(null)
  const copiedTimerRef = React.useRef<number | null>(null)
  const previewReqSeqRef = React.useRef(0)
  const previewTabReqsRef = React.useRef<Map<string, { seq: number; controller: AbortController | null; rawPath: string; reqKey: string }>>(new Map())
  const closedPreviewGenRef = React.useRef<Map<string, number>>(new Map())
  const tabsRef = React.useRef<any[]>(tabs)
  const activeTabIdRef = React.useRef<string | null>(activeTabId)

  tabsRef.current = tabs
  activeTabIdRef.current = activeTabId

  const { route, iframeRoute, observedRoute, nonce, target, hibernated, hibernatedReason, hasUnsentDraft } = hostSnap

  React.useEffect(() => {
    if (hibernated || !hasUnsentDraft) {
      setConfirmHibernateDraft(false)
    }
  }, [hibernated, hasUnsentDraft])

  React.useEffect(() => {
    setHostSnap(frameHost.getSnapshot())
    return frameHost.subscribe((next) => {
      setHostSnap(next)
    })
  }, [frameHost])

  React.useEffect(() => {
    if (isPreview) return
    frameHost.savePreviewTabsSnapshot(tabs, activeTabId)
  }, [frameHost, isPreview, tabs, activeTabId])

  React.useEffect(() => {
    mountedRef.current = true
    const token = isPreview ? 0 : frameHost.attachMount()
    mountTokenRef.current = token
    return () => {
      mountedRef.current = false
      if (!isPreview && token > 0) {
        frameHost.savePreviewTabsSnapshot(tabsRef.current, activeTabIdRef.current, { unloadAll: true })
        frameHost.detachMount(token)
      }
      if (dragCleanupRef.current) {
        dragCleanupRef.current()
        dragCleanupRef.current = null
      }
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current)
        copiedTimerRef.current = null
      }
      for (const entry of previewTabReqsRef.current.values()) {
        if (entry.controller) {
          try {
            entry.controller.abort()
          } catch {}
        }
      }
      previewTabReqsRef.current.clear()
    }
  }, [frameHost, isPreview])

  React.useEffect(() => {
    if (isPreview) return
    frameHost.ensureLaunched(nonce)
  }, [nonce])

  React.useEffect(() => {
    if (isPreview) return
    frameHost.syncPrefs({
      hidePersonaPixel,
      glassPreset: activeGlassPreset,
      idleHibernateMinutes:
        typeof effectiveSettings.iframeIdleHibernateMinutes === 'number'
          ? effectiveSettings.iframeIdleHibernateMinutes
          : DEFAULT_CLIENT_SETTINGS.iframeIdleHibernateMinutes,
    })
  }, [frameHost, isPreview, hidePersonaPixel, activeGlassPreset, effectiveSettings.iframeIdleHibernateMinutes])

  const openPreviewFile = React.useCallback(async (rawPath: string, line: number | null = null, endLine: number | null = null, baseCwd = '') => {
    const seq = ++previewReqSeqRef.current
    const cwd = baseCwd || runtime.getActiveCwd()
    const reqKey = `${cwd}\0${rawPath}`
    closedPreviewGenRef.current.delete(reqKey)
    closedPreviewGenRef.current.delete(rawPath)

    const prevReq = previewTabReqsRef.current.get(reqKey)
    if (prevReq?.controller) {
      try {
        prevReq.controller.abort()
      } catch {}
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
    previewTabReqsRef.current.set(reqKey, { seq, controller, rawPath, reqKey })

    const existingNow = tabsRef.current.find(x => x.id === reqKey || x.id === rawPath || (x.path === rawPath && (x.baseCwd || '') === cwd))
    const accessNow = Date.now()
    const targetTabId = existingNow ? existingNow.id : reqKey
    setTabs((prev) => {
      const exists = prev.find(x => x.id === reqKey || x.id === rawPath || (x.path === rawPath && (x.baseCwd || '') === cwd))
      let nextList: any[]
      if (exists) {
        closedPreviewGenRef.current.delete(exists.id)
        previewTabReqsRef.current.set(exists.id, { seq, controller, rawPath, reqKey })
        nextList = prev.map(x => (x.id === exists.id ? { ...x, loading: true, error: null, line, endLine, contentUnloaded: false, lastAccessedAt: accessNow } : x))
      } else {
        nextList = [...prev, { id: reqKey, path: rawPath, baseCwd: cwd, name: rawPath.split(/[\\/]/).pop() || rawPath, loading: true, error: null, line, endLine, contentUnloaded: false, lastAccessedAt: accessNow }]
      }
      return trimPreviewTabsLru(nextList, exists ? exists.id : reqKey, {
        maxTabs: MAX_PREVIEW_TABS,
        unloadInactive: true,
      }).tabs
    })
    setActiveTabId(targetTabId)
    try {
      const qs = new URLSearchParams({ path: rawPath })
      if (cwd) qs.set('cwd', cwd)
      const res = await fetch(`${FILE_PATH}?${qs.toString()}`, {
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller?.signal,
      })
      const data = await res.json()
      const currentEntry = previewTabReqsRef.current.get(reqKey)
      const closedReqGen = closedPreviewGenRef.current.get(reqKey) ?? 0
      if (
        !mountedRef.current ||
        closedReqGen > seq ||
        !currentEntry ||
        currentEntry.seq !== seq
      ) {
        return
      }
      previewTabReqsRef.current.delete(reqKey)
      if (!res.ok || !data?.ok) {
        const msg = data?.error || `HTTP ${res.status}`
        setTabs((prev) => prev.map(x => ((x.id === reqKey || (x.path === rawPath && (x.baseCwd || '') === cwd)) ? { ...x, loading: false, error: msg, path: data?.path || x.path } : x)))
        return
      }
      const realId = data.path
      const closedRealGen = closedPreviewGenRef.current.get(realId) ?? 0
      if (closedRealGen > seq) {
        return
      }
      closedPreviewGenRef.current.delete(realId)
      previewTabReqsRef.current.delete(realId)
      setTabs((prev) => {
        const hasPendingSlot = prev.some(x => x.id === reqKey || x.id === realId || (x.path === rawPath && (x.baseCwd || '') === cwd))
        if (!hasPendingSlot) return prev
        const existing = prev.find(x => x.id === realId || x.id === reqKey || (x.path === rawPath && (x.baseCwd || '') === cwd))
        const nextMdMode = data.kind === 'markdown'
          ? (line ? 'source' : (existing?.mdMode || 'rendered'))
          : undefined
        const deduped = prev.filter(x => x.id !== realId && x.id !== reqKey && !(x.path === rawPath && (x.baseCwd || '') === cwd))
        const updated = [
          ...deduped,
          {
            id: realId,
            ...data,
            baseCwd: cwd,
            loading: false,
            error: null,
            contentUnloaded: false,
            lastAccessedAt: Date.now(),
            line,
            endLine,
            ...(nextMdMode ? { mdMode: nextMdMode } : {}),
          },
        ]
        const preferredActive = activeTabIdRef.current === reqKey || activeTabIdRef.current === null ? realId : activeTabIdRef.current
        return trimPreviewTabsLru(updated, preferredActive, {
          maxTabs: MAX_PREVIEW_TABS,
          unloadInactive: true,
        }).tabs
      })
      setActiveTabId((cur) => (cur === reqKey || cur === null ? realId : cur))
    } catch (err: any) {
      const currentEntry = previewTabReqsRef.current.get(reqKey)
      const closedReqGen = closedPreviewGenRef.current.get(reqKey) ?? 0
      if (
        err?.name === 'AbortError' ||
        !mountedRef.current ||
        closedReqGen > seq ||
        !currentEntry ||
        currentEntry.seq !== seq
      ) {
        return
      }
      previewTabReqsRef.current.delete(reqKey)
      setTabs((prev) => prev.map(x => ((x.id === reqKey || (x.path === rawPath && (x.baseCwd || '') === cwd)) ? { ...x, loading: false, error: t('preview.readError') } : x)))
    }
  }, [runtime, t])

  const routePathname = getRoutePathname(route)
  const isAnalyticsRoute = routePathname === ANALYTICS_ROUTE
  const isTodosRoute = routePathname === TODOS_ROUTE
  const isDocsRoute = routePathname === DOCS_ROUTE
  const requestedDocsPath = isDocsRoute ? extractDocsRouteTargetPath(route) : ''
  const isNativeRoute = isAnalyticsRoute || isTodosRoute || isDocsRoute
  const isTelemetryLive = Boolean(!isNativeRoute && telemetry?.hasSession && (telemetry.status === 'working' || telemetry.turn?.live))

  const activeTab = tabs.find(x => x.id === activeTabId) || tabs[tabs.length - 1] || null
  const activeMdMode = activeTab?.mdMode || 'rendered'
  const panelTitle = t('panel.title')
  const hasSessionTelemetry = Boolean(telemetry?.hasSession)

  const selectPreviewTab = React.useCallback((tabId: string) => {
    const accessNow = Date.now()
    setActiveTabId(tabId)
    setTabs((prev) => {
      const touched = prev.map((tab) => (tab.id === tabId ? { ...tab, lastAccessedAt: accessNow } : tab))
      return trimPreviewTabsLru(touched, tabId, {
        maxTabs: MAX_PREVIEW_TABS,
        unloadInactive: true,
      }).tabs
    })
  }, [])

  React.useEffect(() => {
    if (isPreview || !activeTab) return
    if (activeTab.contentUnloaded === true && !activeTab.loading && !activeTab.error && activeTab.path) {
      void openPreviewFile(activeTab.path, activeTab.line ?? null, activeTab.endLine ?? null, activeTab.baseCwd || '')
    }
  }, [isPreview, activeTab?.id, activeTab?.contentUnloaded, activeTab?.loading, activeTab?.error, activeTab?.path, activeTab?.line, activeTab?.endLine, activeTab?.baseCwd, openPreviewFile])

  React.useEffect(() => {
    if (isPreview) return
    frameHost.setModalOverlayOpen('plugin-settings', settingsOpen)
    return () => {
      frameHost.setModalOverlayOpen('plugin-settings', false)
    }
  }, [frameHost, isPreview, settingsOpen])

  React.useEffect(() => {
    if (isPreview) return
    frameHost.updateStage({
      mountToken: mountTokenRef.current,
      stageEl: stageRef.current,
      isNativeRoute,
      isAnalyticsRoute,
      dragging,
      settingsOpen,
      title: panelTitle,
      onOpenPreviewFile: openPreviewFile,
    })
  }, [
    frameHost,
    isPreview,
    isNativeRoute,
    isAnalyticsRoute,
    dragging,
    settingsOpen,
    panelTitle,
    openPreviewFile,
    Boolean(activeTab),
    previewPct,
    hasSessionTelemetry,
    target?.url,
    target?.online,
    nonce,
  ])

  React.useEffect(() => {
    if (isPreview || isNativeRoute || hibernated) return
    let cancelled = false
    let reqSeq = 0
    let controller: AbortController | null = null
    let timer: number | null = null

    const pull = async () => {
      const seq = ++reqSeq
      if (controller) {
        try {
          controller.abort()
        } catch {}
      }
      controller = typeof AbortController !== 'undefined' ? new AbortController() : null
      try {
        const qs = new URLSearchParams({ route: observedRoute || '/' })
        const res = await fetch(`${TELEMETRY_PATH}?${qs.toString()}`, {
          credentials: 'same-origin',
          cache: 'no-store',
          signal: controller?.signal,
        })
        if (!res.ok) return
        const data = await res.json()
        if (!cancelled && seq === reqSeq && data && typeof data === 'object') {
          frameHost.setTelemetry(data)
          setTelemetry(data)
        }
      } catch {}
    }

    const startPolling = () => {
      if (timer !== null) return
      timer = window.setInterval(() => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
        void pull()
      }, isTelemetryLive ? 1200 : 8000)
    }
    const stopPolling = () => {
      if (timer !== null) {
        window.clearInterval(timer)
        timer = null
      }
    }
    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        stopPolling()
      } else {
        void pull()
        startPolling()
      }
    }

    if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
      void pull()
      startPolling()
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility)
    }
    return () => {
      cancelled = true
      stopPolling()
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility)
      }
      if (controller) {
        try {
          controller.abort()
        } catch {}
      }
    }
  }, [frameHost, isPreview, observedRoute, isTelemetryLive, isNativeRoute, hibernated])

  const closeTab = React.useCallback((id: string) => {
    const closeGen = ++previewReqSeqRef.current
    const recordClosed = (key: string) => {
      if (!key) return
      closedPreviewGenRef.current.set(key, closeGen)
      if (closedPreviewGenRef.current.size > 64) {
        const oldest = closedPreviewGenRef.current.keys().next().value
        if (oldest !== undefined) closedPreviewGenRef.current.delete(oldest)
      }
    }
    recordClosed(id)
    const directReq = previewTabReqsRef.current.get(id)
    if (directReq) {
      if (directReq.reqKey) recordClosed(directReq.reqKey)
      if (directReq.controller) {
        try {
          directReq.controller.abort()
        } catch {}
      }
      previewTabReqsRef.current.delete(id)
      if (directReq.reqKey) previewTabReqsRef.current.delete(directReq.reqKey)
    }
    setTabs((prev) => {
      const targetTab = prev.find(x => x.id === id)
      if (targetTab?.path) {
        recordClosed(targetTab.path)
        const tabReqKey = `${targetTab.baseCwd || ''}\0${targetTab.path}`
        recordClosed(tabReqKey)
        const pathReq = previewTabReqsRef.current.get(tabReqKey) || previewTabReqsRef.current.get(targetTab.path)
        if (pathReq?.controller) {
          try {
            pathReq.controller.abort()
          } catch {}
        }
        previewTabReqsRef.current.delete(tabReqKey)
        previewTabReqsRef.current.delete(targetTab.path)
      }
      const next = prev.filter(x => x.id !== id)
      setActiveTabId((cur) => (cur === id ? (next.length > 0 ? next[next.length - 1].id : null) : cur))
      return next
    })
  }, [])

  const toggleActiveMdMode = React.useCallback(() => {
    if (!activeTab) return
    const targetId = activeTab.id
    setTabs((prev) =>
      prev.map((tab) =>
        tab.id === targetId
          ? { ...tab, mdMode: (tab.mdMode || 'rendered') === 'rendered' ? 'source' : 'rendered' }
          : tab,
      ),
    )
  }, [activeTab?.id])

  React.useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || ev.defaultPrevented || !activeTab) return
      const previewEl = previewPanelRef.current
      if (!previewEl) return
      const activeEl = typeof document !== 'undefined' ? document.activeElement : null
      const inPreview = Boolean(activeEl && previewEl.contains(activeEl))
      if (!inPreview) return
      if (typeof document !== 'undefined') {
        const modals = document.querySelectorAll('[role="dialog"], [aria-modal="true"]')
        for (const modal of modals) {
          if (!previewEl.contains(modal)) return
        }
      }
      ev.preventDefault()
      closeTab(activeTab.id)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeTab?.id, closeTab])

  React.useEffect(() => {
    if (!activeTab || !activeTab.line || !codeBodyRef.current) return
    const targetRow = codeBodyRef.current.querySelector(`[data-ln="${activeTab.line}"]`)
    if (targetRow && typeof targetRow.scrollIntoView === 'function') {
      targetRow.scrollIntoView({ block: 'center' })
    }
  }, [activeTab?.id, activeTab?.line, activeTab?.loading, activeMdMode])

  const startDrag = (ev: any) => {
    ev.preventDefault()
    if (dragCleanupRef.current) {
      dragCleanupRef.current()
      dragCleanupRef.current = null
    }
    setDragging(true)
    const onMove = (moveEv: MouseEvent) => {
      const rect = splitRef.current?.getBoundingClientRect()
      if (!rect || rect.width <= 0) return
      const rightPx = rect.right - moveEv.clientX
      const nextPct = Math.max(26, Math.min(72, (rightPx / rect.width) * 100))
      previewPctRef.current = nextPct
      setPreviewPct(nextPct)
    }
    const cleanup = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    const onUp = () => {
      cleanup()
      dragCleanupRef.current = null
      setDragging(false)
      savePreviewWidth(previewPctRef.current)
    }
    dragCleanupRef.current = cleanup
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const copyText = (text: string, tag: string) => {
    try {
      void navigator.clipboard.writeText(text)
      setCopiedTag(tag)
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
      copiedTimerRef.current = window.setTimeout(() => {
        copiedTimerRef.current = null
        if (mountedRef.current) setCopiedTag('')
      }, 1400)
    } catch {}
  }

  const handleReload = () => {
    if (isNativeRoute) {
      setNativeReloadNonce((n) => n + 1)
      return
    }
    if (hibernated) {
      frameHost.wake()
      return
    }
    frameHost.handleReload()
  }

  const activeTabPath = activeTab?.path || ''
  const handlePreviewMdLink = React.useCallback((href: string) => {
    if (!href) return
    let clean = href
    let line = null
    let endLine = null
    const parsedFile = parseFileUri(clean)
    if (parsedFile) {
      clean = parsedFile.path
      line = parsedFile.line
      endLine = parsedFile.endLine
    }
    const dir = activeTabPath ? activeTabPath.replace(/[\\/][^\\/]+$/, '') : runtime.getActiveCwd()
    void openPreviewFile(clean, line, endLine, dir)
  }, [activeTabPath, openPreviewFile, runtime])

  const renderPreviewBody = () => {
    if (!activeTab) return null
    if (activeTab.loading) return h('div', { className: 'dsh-persona-preview-state' }, t('preview.loading'))
    if (activeTab.error) return h('div', { className: 'dsh-persona-preview-state' }, `${activeTab.error}\n${activeTab.path || ''}`)
    if (activeTab.kind === 'image') {
      return h('img', { className: 'dsh-persona-preview-img', src: activeTab.rawUrl, alt: activeTab.name })
    }
    if (activeTab.kind === 'dir') {
      const entries = Array.isArray(activeTab.entries) ? activeTab.entries : []
      return h(
        'div',
        { className: 'dsh-persona-dir' },
        entries.map((entry: any) =>
          h(
            'button',
            {
              key: entry.path,
              type: 'button',
              className: 'dsh-persona-dir-row',
              onClick: () => void openPreviewFile(entry.path, null, null, activeTab.path),
            },
            h('span', { className: 'dsh-persona-dir-kind' }, entry.isDir ? '📁' : '📄'),
            h('span', null, entry.name),
          ),
        ),
      )
    }
    if (activeTab.kind === 'markdown' && activeMdMode === 'rendered') {
      return h(PreviewMarkdownView, {
        tabId: activeTab.id,
        content: activeTab.content || '',
        onLink: handlePreviewMdLink,
        t,
      })
    }
    return h(PreviewCodeView, {
      tabId: activeTab.id,
      content: activeTab.content || '',
      line: activeTab.line || 0,
      endLine: activeTab.endLine || 0,
      codeBodyRef,
      t,
    })
  }

  const visibleRoutes = React.useMemo(() => {
    const raw = Array.isArray(effectiveSettings.routes) && effectiveSettings.routes.length > 0
      ? effectiveSettings.routes
      : ROUTES
    const filtered = raw.filter((r: any) => r && r.enabled !== false && typeof r.path === 'string' && r.path.startsWith('/') && !r.path.startsWith('//'))
    if (isTodosRoute && !filtered.some((r: any) => r.path === TODOS_ROUTE)) {
      const builtinTodos = ROUTES.find((r) => r.path === TODOS_ROUTE)
      if (builtinTodos) return [...filtered, builtinTodos]
    }
    if (isDocsRoute && !filtered.some((r: any) => r.path === DOCS_ROUTE)) {
      const builtinDocs = ROUTES.find((r) => r.path === DOCS_ROUTE)
      if (builtinDocs) return [...filtered, builtinDocs]
    }
    return filtered
  }, [effectiveSettings.routes, isDocsRoute, isTodosRoute])

  const nativeViewKeySuffix = `${nonce}-${nativeReloadNonce}`

  return h(
    'div',
    { className: 'dsh-persona-panel', 'data-glass-preset': activeGlassPreset },
    h(
      'div',
      { className: 'dsh-persona-panel-bar' },
      h(
        'div',
        { className: 'dsh-persona-panel-tabs', role: 'group', 'aria-label': panelTitle },
        visibleRoutes.map((item: any) =>
          h(
            'button',
            {
              key: item.id,
              type: 'button',
              className: 'dsh-persona-panel-tab',
              'data-route-id': item.id,
              'aria-pressed': isNativeRoute ? routePathname === item.path : route === item.path,
              onClick: () => setSharedRoute(item.path, item.path === '/' ? 'persona:main' : ''),
            },
            resolveRouteLabel(item, t),
          ),
        ),
      ),
      h(
        'div',
        { className: 'dsh-persona-panel-actions' },
        !isNativeRoute &&
          !hibernated &&
          target?.online !== false &&
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-persona-panel-btn',
              'data-action': 'hibernate-persona',
              title: t('action.hibernateTitle'),
              onClick: () => {
                if (hasUnsentDraft) {
                  setConfirmHibernateDraft(true)
                } else {
                  frameHost.hibernate('manual')
                }
              },
            },
            t('action.hibernate'),
          ),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-persona-panel-btn',
            'data-action': 'open-plugin-settings',
            onClick: () => setSettingsOpen(true),
          },
          `⚙ ${t('settings.open')}`,
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-persona-panel-btn',
            onClick: handleReload,
          },
          t('action.reload'),
        ),
        !isAnalyticsRoute &&
          !isTodosRoute &&
          !isDocsRoute &&
          target?.externalUrl &&
          h(
            'a',
            {
              className: 'dsh-persona-panel-btn',
              href: target.externalUrl,
              target: '_blank',
              rel: 'noreferrer',
            },
            `${t('action.openExternal')} ↗`,
          ),
      ),
    ),
    !isNativeRoute && h(TelemetryBar, { telemetry, t }),
    !isNativeRoute &&
      !hibernated &&
      confirmHibernateDraft &&
      h(
        'div',
        {
          className: 'dsh-persona-draft-warn',
          'data-panel': 'hibernate-draft-confirm',
          role: 'alert',
        },
        h('span', { className: 'dsh-persona-draft-warn-text' }, t('hibernate.draftConfirm')),
        h(
          'div',
          { className: 'dsh-persona-draft-warn-actions' },
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-persona-panel-btn',
              'data-action': 'confirm-hibernate-persona',
              onClick: () => {
                setConfirmHibernateDraft(false)
                frameHost.hibernate('manual')
              },
            },
            t('hibernate.draftConfirmProceed'),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-persona-panel-btn',
              'data-action': 'cancel-hibernate-persona',
              onClick: () => setConfirmHibernateDraft(false),
            },
            t('hibernate.draftConfirmCancel'),
          ),
        ),
      ),
    h(
      'div',
      { className: 'dsh-persona-panel-split', ref: splitRef },
      h(
        'div',
        { className: 'dsh-persona-panel-stage', ref: stageRef },
        isAnalyticsRoute && h(AnalyticsDashboard, { key: `an-${nativeViewKeySuffix}`, t, compact: false, glassPreset: activeGlassPreset }),
        isTodosRoute &&
          h(TodoProjectionView, {
            key: `todos-${nativeViewKeySuffix}`,
            t,
            isPreview,
            glassPreset: activeGlassPreset,
            initialSnapshot: preview?.todosSnapshot || null,
            onOpenPersonaRoute: (routePath, key = '', cwd = '') => {
              setSharedRoute(routePath, key, cwd)
            },
            onOpenSettings: () => setSettingsOpen(true),
            onMutationSynced: () => {
              void runtime.refreshAttention({ fresh: true })
            },
          }),
        isDocsRoute &&
          h(DocsCenter, {
            key: `docs-${nativeViewKeySuffix}`,
            t,
            glassPreset: activeGlassPreset,
            initialItems: preview?.docsItems,
            initialContent: preview?.docsContent,
            requestedPath: requestedDocsPath,
            onOpenLocalLink: (href, basePath) => {
              const dir = basePath ? basePath.replace(/[\\/][^\\/]+$/, '') : runtime.getActiveCwd()
              const parsed = parseFileUri(href)
              if (parsed) {
                void openPreviewFile(parsed.path, parsed.line, parsed.endLine, dir)
              } else {
                void openPreviewFile(href, null, null, dir)
              }
            },
          }),
        !isNativeRoute &&
          hibernated &&
          h(
            'div',
            {
              className: 'dsh-persona-offline dsh-persona-hibernated',
              'data-state': 'hibernated',
              'data-reason': hibernatedReason || 'manual',
            },
            h(
              'div',
              { className: 'dsh-persona-offline-card' },
              h('div', { className: 'dsh-persona-offline-title' }, t('hibernate.title')),
              h(
                'div',
                { className: 'dsh-persona-offline-desc' },
                t(hibernatedReason === 'idle' ? 'hibernate.descIdle' : 'hibernate.descManual'),
              ),
              h(
                'div',
                { className: 'dsh-persona-offline-meta' },
                `${t('hibernate.savedRoute')}: ${observedRoute || iframeRoute || '/'}`,
              ),
              h(
                'div',
                { className: 'dsh-persona-offline-actions' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-persona-offline-btn',
                    'data-primary': 'true',
                    'data-action': 'wake-persona',
                    onClick: () => frameHost.wake(),
                  },
                  t('hibernate.wake'),
                ),
              ),
            ),
          ),
        !isNativeRoute &&
          !hibernated &&
          target &&
          target.online === false &&
          (() => {
            const isAuthError = target.errorKind === 'auth' || target.errorStatus === 401 || target.errorStatus === 403
            const isHttpError =
              !isAuthError &&
              (target.errorKind === 'http' || (typeof target.errorStatus === 'number' && target.errorStatus >= 400))
            const cardTitle = isAuthError
              ? t('offline.launchErrorTitle')
              : isHttpError
                ? t('offline.httpErrorTitle')
                : t('offline.title')
            const cardDesc = isAuthError
              ? t('offline.launchErrorDesc')
              : isHttpError
                ? t('offline.httpErrorDesc')
                : t('offline.desc')
            return h(
              'div',
              { className: 'dsh-persona-offline' },
              h(
                'div',
                { className: 'dsh-persona-offline-card' },
                h('div', { className: 'dsh-persona-offline-title' }, cardTitle),
                h('div', { className: 'dsh-persona-offline-desc' }, cardDesc),
                target.error &&
                  h(
                    'div',
                    { className: 'dsh-persona-offline-meta', 'data-role': 'launch-error' },
                    `${t('offline.errorLabel')}: ${target.error}`,
                  ),
                target.upstreamBase &&
                  h('div', { className: 'dsh-persona-offline-meta' }, `${t('offline.endpoint')}: ${target.upstreamBase}`),
                h(
                  'div',
                  { className: 'dsh-persona-offline-actions' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-persona-offline-btn',
                      'data-primary': 'true',
                      onClick: () => frameHost.triggerFrameRebuild(),
                    },
                    t('offline.retry'),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-persona-offline-btn',
                      onClick: () => setSharedRoute(ANALYTICS_ROUTE, 'persona:analytics'),
                    },
                    t('offline.openStats'),
                  ),
                ),
              ),
            )
          })(),
        !usePersistentDom &&
          !isPreview &&
          !hibernated &&
          target &&
          target.online !== false &&
          target.url &&
          target.launchNonce === nonce &&
          h('iframe', {
            ref: frameHost.iframeRef,
            key: `persona-frame-${nonce}`,
            className: isDocsRoute || isTodosRoute ? 'dsh-persona-panel-frame dsh-persona-frame-hidden' : 'dsh-persona-panel-frame',
            'data-dragging': dragging ? 'true' : 'false',
            'aria-hidden': isNativeRoute ? 'true' : undefined,
            style: { display: isAnalyticsRoute ? 'none' : undefined },
            src: target.url,
            onLoad: frameHost.handleIframeLoad,
            title: panelTitle,
            referrerPolicy: 'no-referrer',
            allow: 'clipboard-read; clipboard-write; fullscreen',
          }),
        !isNativeRoute &&
          !hibernated &&
          (!target || ((!target.url || target.launchNonce !== nonce) && target.online !== false)) &&
          h('div', { className: 'dsh-persona-panel-loading', role: 'status' }, t('status.loading')),
      ),
      activeTab && h('div', { className: 'dsh-persona-splitter', onMouseDown: startDrag, title: t('preview.resizeHandle') }),
      activeTab &&
        h(
          'div',
          {
            className: 'dsh-persona-preview',
            'data-glass-preset': activeGlassPreset,
            ref: previewPanelRef,
            tabIndex: -1,
            style: { width: `${previewPct}%` },
          },
          tabs.length > 1 &&
            h(
              'div',
              {
                className: 'dsh-persona-preview-tabs',
              },
              tabs.map((tab) =>
                h(
                  'button',
                  {
                    key: tab.id,
                    type: 'button',
                    className: 'dsh-persona-preview-tab',
                    'data-active': tab.id === activeTab.id ? 'true' : 'false',
                    title: tab.path,
                    onClick: () => selectPreviewTab(tab.id),
                  },
                  h('span', { className: 'dsh-persona-preview-tab-name' }, tab.name),
                  h(
                    'span',
                    {
                      className: 'dsh-persona-preview-tab-x',
                      onClick: (ev) => {
                        ev.stopPropagation()
                        closeTab(tab.id)
                      },
                    },
                    '×',
                  ),
                ),
              ),
            ),
          h(
            'div',
            { className: 'dsh-persona-preview-head' },
            h(
              'div',
              { className: 'dsh-persona-preview-meta' },
              h('span', { className: 'dsh-persona-preview-title', title: activeTab.name }, activeTab.name),
              h('span', { className: 'dsh-persona-preview-path', title: activeTab.path }, activeTab.path),
            ),
            h(
              'div',
              { className: 'dsh-persona-preview-tools' },
              activeTab.kind === 'markdown' &&
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-persona-preview-btn',
                    'aria-pressed': activeMdMode === 'rendered',
                    onClick: toggleActiveMdMode,
                  },
                  activeMdMode === 'rendered' ? t('preview.source') : t('preview.rendered'),
                ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-persona-preview-btn',
                  onClick: () => copyText(activeTab.path || '', 'path'),
                },
                copiedTag === 'path' ? t('preview.copied') : t('preview.copyPath'),
              ),
              typeof activeTab.content === 'string' &&
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-persona-preview-btn',
                    onClick: () => copyText(activeTab.content, 'text'),
                  },
                  copiedTag === 'text' ? t('preview.copied') : t('preview.copyText'),
                ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-persona-preview-btn',
                  onClick: () => closeTab(activeTab.id),
                  title: t('preview.close'),
                },
                '×',
              ),
            ),
          ),
          h('div', { className: 'dsh-persona-preview-body' }, renderPreviewBody()),
        ),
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
    }),
  )
}
