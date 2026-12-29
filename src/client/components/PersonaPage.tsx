import type * as ReactNS from 'react'
import type { GlassPreset } from '../../shared/types'
import type { TranslateFn } from '../globals'
import type { ClientRuntime } from '../runtime'
import {
  ANALYTICS_ROUTE,
  DEFAULT_CLIENT_SETTINGS,
  DOCS_ROUTE,
  FILE_PATH,
  LAUNCH_PATH,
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
  normalizeClientSafePath,
  resolveEngineStyle,
  resolveTrustedProxyOrigin,
  formatTokens,
  parseFileUri,
  readPreviewWidth,
  savePreviewWidth,
  saveRoute,
} from '../utils'
import { renderMarkdown } from '../markdown'
import { AnalyticsDashboard } from './AnalyticsDashboard'
import { DocsCenter } from './DocsCenter'
import { PluginSettingsModal } from './PluginSettingsModal'
import { TodoProjectionView } from './TodoProjectionView'

function isNativeTabRoute(path: string): boolean {
  const pathname = getRoutePathname(path)
  return pathname === ANALYTICS_ROUTE || pathname === TODOS_ROUTE || pathname === DOCS_ROUTE
}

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

const NAV_CONFIRM_TIMEOUT_MS = 380
const HANDSHAKE_RETRY_MS = 180

function normalizeComparablePath(raw: string): string {
  const noHash = String(raw || '').split('#')[0] || '/'
  const qIdx = noHash.indexOf('?')
  const pathname = (qIdx >= 0 ? noHash.slice(0, qIdx) : noHash).replace(/\/+$/, '') || '/'
  const search = qIdx >= 0 ? noHash.slice(qIdx) : ''
  return `${pathname}${search}`
}

function doesRouteConfirmTarget(reportedPath: string, expectedPath: string): boolean {
  if (!reportedPath || !expectedPath) return false
  const rep = normalizeComparablePath(reportedPath)
  const exp = normalizeComparablePath(expectedPath)
  if (rep === exp) return true
  if (!exp.includes('?')) {
    const repPathname = (rep.split('?')[0] || '/').replace(/\/+$/, '') || '/'
    return repPathname === exp
  }
  return false
}

export function PersonaPage({ runtime, t: tProp, preview = null }: PersonaPageProps) {
  const {
    ctx,
    usePluginSettings,
    usePreviewGlassPreset,
    setPreviewGlassPreset,
    refreshPluginSettings,
    updatePluginTokenStatus,
    mutatePluginSettings,
    resolveRouteLabel,
    setSharedRoute,
    notifyObservedRoute,
  } = runtime
  const t = tProp || ctx.locale.bind(NS)
  const isPreview = Boolean(preview)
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
  const [settingsOpen, setSettingsOpen] = React.useState(Boolean(preview?.settingsOpen))
  const [route, setRoute] = React.useState(() => runtime.getActiveRoute())
  const [iframeRoute, setIframeRoute] = React.useState(() => (isNativeTabRoute(runtime.getActiveRoute()) ? '/' : runtime.getActiveRoute()))
  const [observedRoute, setObservedRoute] = React.useState(() => runtime.getActiveRoute())
  const [telemetry, setTelemetry] = React.useState<any>(null)
  const [nonce, setNonce] = React.useState(0)
  const [target, setTarget] = React.useState<any>(null)
  const [tabs, setTabs] = React.useState<any[]>([])
  const [activeTabId, setActiveTabId] = React.useState<string | null>(null)
  const [copiedTag, setCopiedTag] = React.useState('')
  const [previewPct, setPreviewPct] = React.useState(readPreviewWidth)
  const [dragging, setDragging] = React.useState(false)
  const splitRef = React.useRef<HTMLDivElement | null>(null)
  const previewPanelRef = React.useRef<HTMLDivElement | null>(null)
  const codeBodyRef = React.useRef<HTMLDivElement | null>(null)
  const iframeRef = React.useRef<HTMLIFrameElement | null>(null)
  const mountedRef = React.useRef(true)
  const previewPctRef = React.useRef(previewPct)
  const dragCleanupRef = React.useRef<(() => void) | null>(null)
  const copiedTimerRef = React.useRef<number | null>(null)
  const previewReqSeqRef = React.useRef(0)
  const previewTabReqsRef = React.useRef<Map<string, { seq: number; controller: AbortController | null; rawPath: string; reqKey: string }>>(new Map())
  const closedPreviewGenRef = React.useRef<Map<string, number>>(new Map())
  const tabsRef = React.useRef<any[]>(tabs)
  const bridgePortRef = React.useRef<MessagePort | null>(null)
  const bridgeGenRef = React.useRef(0)
  const frameGenRef = React.useRef(0)
  const navSeqRef = React.useRef(0)
  const establishBridgeRef = React.useRef<(() => boolean) | null>(null)
  const frameReadyRef = React.useRef(false)
  const pendingNavPathRef = React.useRef('')
  const pendingConfirmPathRef = React.useRef('')
  const pendingConfirmSeqRef = React.useRef(0)
  const navConfirmTimerRef = React.useRef<number | null>(null)
  const handshakeRetryTimerRef = React.useRef<number | null>(null)
  const launchPathRef = React.useRef(iframeRoute)
  const targetRef = React.useRef<any>(null)
  const iframeRouteRef = React.useRef(iframeRoute)
  const observedRouteRef = React.useRef(observedRoute)
  const routeRef = React.useRef(route)
  const wakeProbeTimerRef = React.useRef<number | null>(null)
  const lastWakeProbeAtRef = React.useRef(0)
  const lastAuthReconnectAtRef = React.useRef(0)
  const expectedProxyOrigin = React.useMemo(() => resolveTrustedProxyOrigin(target?.url), [target?.url])
  const expectedProxyOriginRef = React.useRef(expectedProxyOrigin)

  tabsRef.current = tabs
  targetRef.current = target
  iframeRouteRef.current = iframeRoute
  observedRouteRef.current = observedRoute
  routeRef.current = route
  expectedProxyOriginRef.current = expectedProxyOrigin

  const clearWakeProbeTimer = React.useCallback(() => {
    if (wakeProbeTimerRef.current !== null) {
      window.clearTimeout(wakeProbeTimerRef.current)
      wakeProbeTimerRef.current = null
    }
  }, [])

  const clearNavConfirmTimer = React.useCallback(() => {
    if (navConfirmTimerRef.current !== null) {
      window.clearTimeout(navConfirmTimerRef.current)
      navConfirmTimerRef.current = null
    }
  }, [])

  const clearHandshakeRetryTimer = React.useCallback(() => {
    if (handshakeRetryTimerRef.current !== null) {
      window.clearTimeout(handshakeRetryTimerRef.current)
      handshakeRetryTimerRef.current = null
    }
  }, [])

  const closeBridgePort = React.useCallback(() => {
    if (bridgePortRef.current) {
      try {
        bridgePortRef.current.onmessage = null
        bridgePortRef.current.close()
      } catch {}
      bridgePortRef.current = null
    }
  }, [])

  React.useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clearWakeProbeTimer()
      clearNavConfirmTimer()
      clearHandshakeRetryTimer()
      closeBridgePort()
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
  }, [])

  const postMessageToIframe = React.useCallback((payload: Record<string, unknown>): boolean => {
    const trustedOrigin = resolveTrustedProxyOrigin(targetRef.current?.url)
    if (!trustedOrigin) return false
    const bridgeToken = typeof targetRef.current?.bridgeToken === 'string' ? targetRef.current.bridgeToken : ''
    const gen = bridgeGenRef.current
    const enriched: Record<string, unknown> = {
      ...payload,
      ...(bridgeToken && payload.bridgeToken === undefined ? { bridgeToken } : {}),
      ...(gen > 0 && payload.bridgeGen === undefined ? { bridgeGen: gen } : {}),
    }
    if (bridgePortRef.current) {
      try {
        bridgePortRef.current.postMessage(enriched)
        return true
      } catch {}
    }
    const frameWin = iframeRef.current?.contentWindow
    if (!frameWin) return false
    try {
      frameWin.postMessage(enriched, trustedOrigin)
      return true
    } catch {
      return false
    }
  }, [])

  const buildExternalUrlForPath = React.useCallback((externalBase: string, nextPath: string) => {
    if (!externalBase) return ''
    const cleanBase = externalBase.replace(/\/+$/, '')
    const suffix = !nextPath || nextPath === '/' ? '' : nextPath
    return `${cleanBase}${suffix}`
  }, [])

  const triggerFrameRebuild = React.useCallback((nextPath?: string) => {
    const candidatePath = normalizeClientSafePath(nextPath)
    const fallbackObs = normalizeClientSafePath(observedRouteRef.current)
    const safePath = candidatePath && !isNativeTabRoute(candidatePath)
      ? candidatePath
      : (fallbackObs && !isNativeTabRoute(fallbackObs) ? fallbackObs : '/')
    frameGenRef.current += 1
    bridgeGenRef.current += 1
    clearNavConfirmTimer()
    clearHandshakeRetryTimer()
    clearWakeProbeTimer()
    closeBridgePort()
    frameReadyRef.current = false
    pendingNavPathRef.current = ''
    pendingConfirmPathRef.current = ''
    pendingConfirmSeqRef.current = 0
    launchPathRef.current = safePath
    setTarget((prev: any) =>
      prev
        ? { ...prev, url: '', bridgeToken: '', launchNonce: -1 }
        : null,
    )
    setNonce(n => n + 1)
  }, [clearHandshakeRetryTimer, clearNavConfirmTimer, clearWakeProbeTimer, closeBridgePort])

  const armNavConfirmFallback = React.useCallback((nextPath: string, navSeq: number) => {
    clearNavConfirmTimer()
    pendingConfirmPathRef.current = nextPath
    pendingConfirmSeqRef.current = navSeq
    const expectedFrameGen = frameGenRef.current
    navConfirmTimerRef.current = window.setTimeout(() => {
      navConfirmTimerRef.current = null
      if (!mountedRef.current || frameGenRef.current !== expectedFrameGen) return
      if (isNativeTabRoute(routeRef.current)) {
        pendingConfirmPathRef.current = ''
        pendingConfirmSeqRef.current = 0
        return
      }
      if (pendingConfirmPathRef.current === nextPath && pendingConfirmSeqRef.current === navSeq) {
        pendingConfirmPathRef.current = ''
        pendingConfirmSeqRef.current = 0
        triggerFrameRebuild(nextPath)
      }
    }, NAV_CONFIRM_TIMEOUT_MS)
  }, [clearNavConfirmTimer, triggerFrameRebuild])

  const navigateIframe = React.useCallback((rawNextPath: string) => {
    const nextPath = normalizeClientSafePath(rawNextPath)
    if (!nextPath || isNativeTabRoute(nextPath)) return
    const curTarget = targetRef.current
    if (curTarget?.externalBase) {
      const nextExtUrl = buildExternalUrlForPath(curTarget.externalBase, nextPath)
      setTarget((prev: any) => (prev && prev.externalUrl !== nextExtUrl ? { ...prev, externalUrl: nextExtUrl } : prev))
    }
    if (curTarget && curTarget.online === false) {
      triggerFrameRebuild(nextPath)
      return
    }
    const origin = resolveTrustedProxyOrigin(curTarget?.url)
    const frameWin = iframeRef.current?.contentWindow
    const seq = ++navSeqRef.current
    if (curTarget && curTarget.online !== false && curTarget.url && origin) {
      if (frameWin && frameReadyRef.current) {
        if (postMessageToIframe({ type: 'dsh-persona-navigate', path: nextPath, navSeq: seq })) {
          pendingNavPathRef.current = ''
          armNavConfirmFallback(nextPath, seq)
          return
        }
        triggerFrameRebuild(nextPath)
        return
      }
      pendingNavPathRef.current = nextPath
      if (frameWin && !bridgePortRef.current) {
        establishBridgeRef.current?.()
      }
      armNavConfirmFallback(nextPath, seq)
      return
    }
    pendingNavPathRef.current = nextPath
    launchPathRef.current = nextPath
    armNavConfirmFallback(nextPath, seq)
  }, [armNavConfirmFallback, buildExternalUrlForPath, postMessageToIframe, triggerFrameRebuild])

  React.useEffect(() => {
    const onChange = (nextPath: string) => {
      setRoute(nextPath)
      if (!isNativeTabRoute(nextPath)) {
        setIframeRoute(nextPath)
        setObservedRoute(nextPath)
        navigateIframe(nextPath)
      } else {
        pendingConfirmPathRef.current = ''
        clearNavConfirmTimer()
      }
    }
    const offRoute = runtime.subscribeRoute(onChange)
    return () => {
      offRoute()
    }
  }, [clearNavConfirmTimer, navigateIframe])

  const hidePersonaPixel = Boolean(effectiveSettings.hidePersonaPixel)
  const hidePersonaPixelRef = React.useRef(hidePersonaPixel)
  const activeGlassPresetRef = React.useRef(activeGlassPreset)
  hidePersonaPixelRef.current = hidePersonaPixel
  activeGlassPresetRef.current = activeGlassPreset

  const syncIframePrefs = React.useCallback(() => {
    if (!frameReadyRef.current) return
    postMessageToIframe({
      type: 'dsh-persona-prefs',
      hidePersonaPixel: hidePersonaPixelRef.current,
      glassPreset: activeGlassPresetRef.current,
    })
  }, [postMessageToIframe])

  React.useEffect(() => {
    syncIframePrefs()
  }, [hidePersonaPixel, activeGlassPreset, syncIframePrefs])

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
    setTabs((prev) => {
      const exists = prev.find(x => x.id === reqKey || x.id === rawPath || (x.path === rawPath && (x.baseCwd || '') === cwd))
      if (exists) {
        closedPreviewGenRef.current.delete(exists.id)
        previewTabReqsRef.current.set(exists.id, { seq, controller, rawPath, reqKey })
        return prev.map(x => (x.id === exists.id ? { ...x, loading: true, error: null, line, endLine } : x))
      }
      return [...prev, { id: reqKey, path: rawPath, baseCwd: cwd, name: rawPath.split(/[\\/]/).pop() || rawPath, loading: true, error: null, line, endLine }]
    })
    setActiveTabId(existingNow ? existingNow.id : reqKey)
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
        return [...deduped, { id: realId, ...data, baseCwd: cwd, loading: false, error: null, line, endLine, ...(nextMdMode ? { mdMode: nextMdMode } : {}) }]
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

  const handleIframePayload = React.useCallback((msg: any) => {
    const isValidLine = (v: unknown) => v === null || v === undefined || (typeof v === 'number' && Number.isInteger(v) && v > 0)
    if (!msg || typeof msg !== 'object') return
    const activeBridgeToken = typeof targetRef.current?.bridgeToken === 'string' ? targetRef.current.bridgeToken : ''
    if (activeBridgeToken && typeof msg.bridgeToken === 'string' && msg.bridgeToken !== activeBridgeToken) return
    if (msg.type === 'dsh-persona-auth-expired') {
      const now = Date.now()
      if (now - lastAuthReconnectAtRef.current >= 3000) {
        lastAuthReconnectAtRef.current = now
        triggerFrameRebuild()
      }
      return
    }
    if (msg.type === 'dsh-persona-pong') {
      frameReadyRef.current = true
      clearHandshakeRetryTimer()
      clearWakeProbeTimer()
      return
    }
    if (msg.type === 'dsh-persona-ready') {
      frameReadyRef.current = true
      clearHandshakeRetryTimer()
      clearWakeProbeTimer()
      postMessageToIframe({
        type: 'dsh-persona-prefs',
        hidePersonaPixel: hidePersonaPixelRef.current,
        glassPreset: activeGlassPresetRef.current,
      })
      const readyPath = normalizeClientSafePath(msg.path) || normalizeClientSafePath(msg.pathname) || ''
      if (pendingNavPathRef.current) {
        const queued = pendingNavPathRef.current
        pendingNavPathRef.current = ''
        if (readyPath && doesRouteConfirmTarget(readyPath, queued)) {
          if (pendingConfirmPathRef.current && doesRouteConfirmTarget(readyPath, pendingConfirmPathRef.current)) {
            pendingConfirmPathRef.current = ''
            pendingConfirmSeqRef.current = 0
            clearNavConfirmTimer()
          }
          return
        }
        const seq = ++navSeqRef.current
        if (!postMessageToIframe({ type: 'dsh-persona-navigate', path: queued, navSeq: seq })) {
          triggerFrameRebuild(queued)
        } else {
          armNavConfirmFallback(queued, seq)
        }
      } else if (readyPath && pendingConfirmPathRef.current && doesRouteConfirmTarget(readyPath, pendingConfirmPathRef.current)) {
        pendingConfirmPathRef.current = ''
        pendingConfirmSeqRef.current = 0
        clearNavConfirmTimer()
      }
      return
    }
    if (msg.type === 'dsh-persona-route') {
      const safePathname = normalizeClientSafePath(msg.pathname)
      if (!safePathname) return
      frameReadyRef.current = true
      clearHandshakeRetryTimer()
      const fullPath = normalizeClientSafePath(msg.path) || safePathname
      const expectedSeq = pendingConfirmSeqRef.current
      const msgSeq = typeof msg.navSeq === 'number' && Number.isInteger(msg.navSeq) ? msg.navSeq : 0
      const confirmedByApp = msg.navConfirmed === true
      if (
        pendingConfirmPathRef.current &&
        confirmedByApp &&
        (expectedSeq <= 0 || msgSeq === expectedSeq) &&
        doesRouteConfirmTarget(fullPath, pendingConfirmPathRef.current)
      ) {
        pendingConfirmPathRef.current = ''
        pendingConfirmSeqRef.current = 0
        clearNavConfirmTimer()
      }
      setObservedRoute(fullPath)
      setIframeRoute(fullPath)
      if (!isNativeTabRoute(routeRef.current)) {
        setRoute(fullPath)
      }
      const curTarget = targetRef.current
      if (curTarget?.externalBase) {
        const nextExtUrl = buildExternalUrlForPath(curTarget.externalBase, fullPath)
        setTarget((prev: any) => (prev && prev.externalUrl !== nextExtUrl ? { ...prev, externalUrl: nextExtUrl } : prev))
      }
      notifyObservedRoute(fullPath)
      return
    }
    if (msg.type !== 'dsh-persona-preview') return
    if (typeof msg.path !== 'string' || !msg.path.trim() || msg.path.length > 2048) return
    if (!isValidLine(msg.line) || !isValidLine(msg.endLine)) return
    if (msg.cwd !== undefined && (typeof msg.cwd !== 'string' || msg.cwd.length > 2048)) return
    void openPreviewFile(msg.path, msg.line ?? null, msg.endLine ?? null, typeof msg.cwd === 'string' ? msg.cwd : '')
  }, [armNavConfirmFallback, buildExternalUrlForPath, clearHandshakeRetryTimer, clearNavConfirmTimer, clearWakeProbeTimer, notifyObservedRoute, openPreviewFile, postMessageToIframe, triggerFrameRebuild])

  React.useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const frameWin = iframeRef.current?.contentWindow
      if (!frameWin || ev.source !== frameWin) return
      if (!expectedProxyOrigin || ev.origin !== expectedProxyOrigin) return
      const activeBridgeToken = typeof targetRef.current?.bridgeToken === 'string' ? targetRef.current.bridgeToken : ''
      if (activeBridgeToken && (!ev?.data || ev.data.bridgeToken !== activeBridgeToken)) return
      handleIframePayload(ev?.data)
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [expectedProxyOrigin, handleIframePayload])

  const routePathname = getRoutePathname(route)
  const isAnalyticsRoute = routePathname === ANALYTICS_ROUTE
  const isTodosRoute = routePathname === TODOS_ROUTE
  const isDocsRoute = routePathname === DOCS_ROUTE
  const requestedDocsPath = isDocsRoute ? extractDocsRouteTargetPath(route) : ''
  const isNativeRoute = isAnalyticsRoute || isTodosRoute || isDocsRoute
  const isTelemetryLive = Boolean(!isNativeRoute && telemetry?.hasSession && (telemetry.status === 'working' || telemetry.turn?.live))

  React.useEffect(() => {
    if (isNativeRoute) return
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
  }, [observedRoute, isTelemetryLive, isNativeRoute])

  const activeTab = tabs.find(x => x.id === activeTabId) || tabs[tabs.length - 1] || null
  const activeMdMode = activeTab?.mdMode || 'rendered'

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

  React.useEffect(() => {
    let active = true
    const currentNonce = nonce
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
    const initialPath = normalizeClientSafePath(launchPathRef.current) || '/'
    frameReadyRef.current = false
    const load = async () => {
      try {
        const res = await fetch(LAUNCH_PATH, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ path: initialPath }),
          signal: controller?.signal,
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = await res.json()
        const trustedProxyOrigin = resolveTrustedProxyOrigin(data?.url)
        if (active && typeof data?.url === 'string' && trustedProxyOrigin) {
          const extBase = data.upstreamBase || data.baseUrl || ''
          setTarget({
            url: data.url,
            bridgeToken: typeof data.bridgeToken === 'string' ? data.bridgeToken : '',
            externalUrl: data.externalUrl || data.url,
            externalBase: extBase,
            online: data.online !== false,
            upstreamBase: extBase,
            launchNonce: currentNonce,
          })
          return
        }
      } catch (err: any) {
        if (err?.name === 'AbortError') return
      }
      if (active) {
        setTarget({ url: '', bridgeToken: '', externalUrl: '', externalBase: '', online: false, upstreamBase: '', launchNonce: -1 })
      }
    }
    void load()
    return () => {
      active = false
      if (controller) {
        try {
          controller.abort()
        } catch {}
      }
    }
  }, [nonce])

  React.useEffect(() => {
    let wakeController: AbortController | null = null
    const probeAndReconnect = async () => {
      if (!mountedRef.current) return
      const now = Date.now()
      if (now - lastWakeProbeAtRef.current < 2000) return
      lastWakeProbeAtRef.current = now
      if (wakeController) {
        try {
          wakeController.abort()
        } catch {}
      }
      wakeController = typeof AbortController !== 'undefined' ? new AbortController() : null
      const resumePath = observedRouteRef.current && !isNativeTabRoute(observedRouteRef.current)
        ? observedRouteRef.current
        : (iframeRouteRef.current || '/')
      try {
        const res = await fetch(LAUNCH_PATH, {
          method: 'GET',
          credentials: 'same-origin',
          cache: 'no-store',
          signal: wakeController?.signal,
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = await res.json()
        if (!mountedRef.current) return
        if (data?.online === false) {
          setTarget((prev: any) => ({
            url: prev?.url || '',
            bridgeToken: prev?.bridgeToken || '',
            externalUrl: prev?.externalUrl || '',
            externalBase: prev?.externalBase || data?.upstreamBase || data?.baseUrl || '',
            online: false,
            upstreamBase: data?.upstreamBase || data?.baseUrl || prev?.upstreamBase || '',
            launchNonce: prev?.launchNonce ?? -1,
          }))
          return
        }
        const nextOrigin = resolveTrustedProxyOrigin(data?.proxyOrigin || data?.url)
        const curTarget = targetRef.current
        const curOrigin = expectedProxyOriginRef.current
        if (!curTarget || curTarget.online === false || !curTarget.url || !curOrigin || (nextOrigin && nextOrigin !== curOrigin)) {
          triggerFrameRebuild(resumePath)
          return
        }
        const frameWin = iframeRef.current?.contentWindow
        if (!frameWin || !frameReadyRef.current) {
          triggerFrameRebuild(resumePath)
          return
        }
        const expectedFrameGen = frameGenRef.current
        clearWakeProbeTimer()
        wakeProbeTimerRef.current = window.setTimeout(() => {
          wakeProbeTimerRef.current = null
          if (mountedRef.current && frameGenRef.current === expectedFrameGen) {
            triggerFrameRebuild(resumePath)
          }
        }, 2500)
        if (!postMessageToIframe({ type: 'dsh-persona-ping' })) {
          clearWakeProbeTimer()
          triggerFrameRebuild(resumePath)
        }
      } catch (err: any) {
        if (err?.name === 'AbortError' || !mountedRef.current) return
        setTarget((prev: any) => (prev ? { ...prev, online: false } : { url: '', bridgeToken: '', externalUrl: '', externalBase: '', online: false, upstreamBase: '', launchNonce: -1 }))
      }
    }
    const onOnline = () => {
      void probeAndReconnect()
    }
    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void probeAndReconnect()
      }
    }
    window.addEventListener('online', onOnline)
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility)
    }
    return () => {
      clearWakeProbeTimer()
      window.removeEventListener('online', onOnline)
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility)
      }
      if (wakeController) {
        try {
          wakeController.abort()
        } catch {}
      }
    }
  }, [clearWakeProbeTimer, postMessageToIframe, triggerFrameRebuild])

  const handleReload = () => {
    let reloadPath = iframeRoute
    if (
      !isNativeRoute &&
      observedRoute &&
      observedRoute.startsWith('/') &&
      !isNativeTabRoute(observedRoute) &&
      observedRoute !== iframeRoute
    ) {
      reloadPath = observedRoute
      setRoute(observedRoute)
      setIframeRoute(observedRoute)
      saveRoute(observedRoute)
    }
    triggerFrameRebuild(reloadPath)
  }

  const establishBridgeConnection = React.useCallback(() => {
    const frameWin = iframeRef.current?.contentWindow
    const origin = resolveTrustedProxyOrigin(targetRef.current?.url)
    if (!frameWin || !origin) return false
    const bridgeToken = typeof targetRef.current?.bridgeToken === 'string' ? targetRef.current.bridgeToken.trim() : ''
    const parentLocOrigin = typeof window !== 'undefined' && window.location ? String(window.location.origin || '') : ''
    const isOpaqueParent = !parentLocOrigin || parentLocOrigin === 'null' || !/^https?:\/\//i.test(parentLocOrigin)
    if (isOpaqueParent && !bridgeToken) return false
    closeBridgePort()
    const gen = ++bridgeGenRef.current
    if (typeof MessageChannel === 'function') {
      try {
        const channel = new MessageChannel()
        channel.port1.onmessage = (ev: MessageEvent) => {
          if (bridgeGenRef.current !== gen || bridgePortRef.current !== channel.port1) return
          const payload = ev?.data
          if (!payload || typeof payload !== 'object') return
          if (bridgeToken && payload.bridgeToken !== undefined && payload.bridgeToken !== bridgeToken) return
          if (payload.bridgeGen !== undefined && payload.bridgeGen !== gen) return
          handleIframePayload(payload)
        }
        if (typeof channel.port1.start === 'function') {
          channel.port1.start()
        }
        bridgePortRef.current = channel.port1
        frameWin.postMessage(
          {
            type: 'dsh-persona-connect',
            ...(bridgeToken ? { bridgeToken } : {}),
            bridgeGen: gen,
            hidePersonaPixel: hidePersonaPixelRef.current,
            glassPreset: activeGlassPresetRef.current,
          },
          origin,
          [channel.port2],
        )
        return true
      } catch {
        closeBridgePort()
      }
    }
    return false
  }, [closeBridgePort, handleIframePayload])

  establishBridgeRef.current = establishBridgeConnection

  const handleIframeLoad = React.useCallback(() => {
    const frameWin = iframeRef.current?.contentWindow
    const origin = resolveTrustedProxyOrigin(targetRef.current?.url)
    if (frameWin && origin) {
      establishBridgeConnection()
      postMessageToIframe({
        type: 'dsh-persona-prefs',
        hidePersonaPixel: hidePersonaPixelRef.current,
        glassPreset: activeGlassPresetRef.current,
      })
      const expectedGen = bridgeGenRef.current
      clearHandshakeRetryTimer()
      handshakeRetryTimerRef.current = window.setTimeout(() => {
        handshakeRetryTimerRef.current = null
        if (mountedRef.current && bridgeGenRef.current === expectedGen && !frameReadyRef.current) {
          establishBridgeConnection()
        }
      }, HANDSHAKE_RETRY_MS)
    }
    if (!pendingNavPathRef.current) return
    if (frameWin && origin) {
      const queued = pendingNavPathRef.current
      pendingNavPathRef.current = ''
      const seq = ++navSeqRef.current
      if (!postMessageToIframe({ type: 'dsh-persona-navigate', path: queued, navSeq: seq })) {
        triggerFrameRebuild(queued)
      } else {
        armNavConfirmFallback(queued, seq)
      }
    }
  }, [armNavConfirmFallback, clearHandshakeRetryTimer, establishBridgeConnection, postMessageToIframe, triggerFrameRebuild])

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
  }, [activeTabPath, openPreviewFile])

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

  return h(
    'div',
    { className: 'dsh-persona-panel', 'data-glass-preset': activeGlassPreset },
    h(
      'div',
      { className: 'dsh-persona-panel-bar' },
      h(
        'div',
        { className: 'dsh-persona-panel-tabs', role: 'group', 'aria-label': t('panel.title') },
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
    h(
      'div',
      { className: 'dsh-persona-panel-split', ref: splitRef },
      h(
        'div',
        { className: 'dsh-persona-panel-stage' },
        isAnalyticsRoute && h(AnalyticsDashboard, { key: `an-${nonce}`, t, compact: false, glassPreset: activeGlassPreset }),
        isTodosRoute &&
          h(TodoProjectionView, {
            key: `todos-${nonce}`,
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
            key: `docs-${nonce}`,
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
          target &&
          target.online === false &&
          h(
            'div',
            { className: 'dsh-persona-offline' },
            h(
              'div',
              { className: 'dsh-persona-offline-card' },
              h('div', { className: 'dsh-persona-offline-title' }, t('offline.title')),
              h('div', { className: 'dsh-persona-offline-desc' }, t('offline.desc')),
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
                    onClick: () => triggerFrameRebuild(),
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
          ),
        target &&
          target.online !== false &&
          target.url &&
          target.launchNonce === nonce &&
          h('iframe', {
            ref: iframeRef,
            key: `persona-frame-${nonce}`,
            className: isDocsRoute || isTodosRoute ? 'dsh-persona-panel-frame dsh-persona-frame-hidden' : 'dsh-persona-panel-frame',
            'data-dragging': dragging ? 'true' : 'false',
            'aria-hidden': isNativeRoute ? 'true' : undefined,
            style: { display: isAnalyticsRoute ? 'none' : undefined },
            src: target.url,
            onLoad: handleIframeLoad,
            title: t('panel.title'),
            referrerPolicy: 'no-referrer',
            allow: 'clipboard-read; clipboard-write; fullscreen',
          }),
        !isNativeRoute &&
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
              { className: 'dsh-persona-preview-tabs' },
              tabs.map((tab) =>
                h(
                  'button',
                  {
                    key: tab.id,
                    type: 'button',
                    className: 'dsh-persona-preview-tab',
                    'data-active': tab.id === activeTab.id ? 'true' : 'false',
                    title: tab.path,
                    onClick: () => setActiveTabId(tab.id),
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
      isPreview,
    }),
  )
}

