import type { GlassPreset } from '../shared/types'
import {
  ANALYTICS_ROUTE,
  DEFAULT_IFRAME_IDLE_HIBERNATE_MINUTES,
  DOCS_ROUTE,
  LAUNCH_PATH,
  MAX_PREVIEW_TABS,
  TODOS_ROUTE,
} from './constants'
import {
  getRoutePathname,
  normalizeClientGlassPreset,
  normalizeClientSafePath,
  resolveTrustedProxyOrigin,
  saveRoute,
} from './utils'

const NAV_CONFIRM_TIMEOUT_MS = 380
const HANDSHAKE_RETRY_MS = 180
const WAKE_PROBE_DEBOUNCE_MS = 2000
const WAKE_PING_TIMEOUT_MS = 2500
const WAKE_OFFLINE_CONFIRM_MS = 1500
const LAUNCH_RETRY_DELAYS_MS = [1_000, 3_000] as const
const HUB_ONLINE_RECOVER_COOLDOWN_MS = 5_000
const DEFAULT_HOST_WIDTH = 960
const DEFAULT_HOST_HEIGHT = 640
const IDLE_DEFER_RECHECK_MS = 60_000
const HIBERNATE_PROBE_TIMEOUT_MS = 800
const MODAL_OVERLAY_SELECTOR = '.dsh-settings-backdrop, .dsh-confirm-backdrop, [aria-modal="true"], [role="alertdialog"], [role="dialog"]'

const SAFE_LAUNCH_ERROR_CODES = new Set([
  'invalid-origin',
  'invalid-host',
  'origin-rejected',
  'unsupported-content-type',
  'invalid-launch-target',
  'invalid-path',
  'plugin-disposed',
  'unauthenticated',
  'remote-upstream-blocked',
  'upstream-unavailable',
  'network-error',
  'timeout',
])

export function sanitizeLaunchError(status: number | null, rawError?: unknown): string {
  const candidate = typeof rawError === 'string' ? rawError.trim().toLowerCase() : ''
  const safeCode = SAFE_LAUNCH_ERROR_CODES.has(candidate) ? candidate : ''
  if (typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599) {
    if (safeCode) return `HTTP ${status} (${safeCode})`
    if (status === 415) return 'HTTP 415 (unsupported-content-type)'
    return `HTTP ${status}`
  }
  return safeCode || 'network-error'
}

function isDocumentHidden(): boolean {
  return typeof document !== 'undefined' && (document.hidden === true || document.visibilityState === 'hidden')
}

function unloadTabContent(tab: any): any {
  if (!tab || typeof tab !== 'object') return tab
  if (typeof tab.content !== 'string') return tab
  const clone = { ...tab, contentUnloaded: true }
  delete clone.content
  return clone
}

export function trimPreviewTabsLru(
  tabs: any[],
  activeTabId: string | null,
  options: { maxTabs?: number; unloadInactive?: boolean; unloadAll?: boolean } = {},
): { tabs: any[]; activeTabId: string | null } {
  const maxTabs = typeof options.maxTabs === 'number' && options.maxTabs > 0 ? Math.floor(options.maxTabs) : MAX_PREVIEW_TABS
  const list = Array.isArray(tabs) ? tabs.filter((x) => x && typeof x === 'object') : []
  let resolvedActiveId = list.some((x) => x.id === activeTabId)
    ? activeTabId
    : (list.length > 0 ? list[list.length - 1].id : null)

  let kept = list
  if (kept.length > maxTabs) {
    const ranked = kept.map((tab, idx) => ({
      id: tab.id,
      idx,
      isActive: tab.id === resolvedActiveId,
      ts: typeof tab.lastAccessedAt === 'number' && Number.isFinite(tab.lastAccessedAt) ? tab.lastAccessedAt : idx,
    }))
    ranked.sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? 1 : -1
      if (a.ts !== b.ts) return a.ts - b.ts
      return a.idx - b.idx
    })
    const evictIds = new Set<string>()
    const toEvict = kept.length - maxTabs
    for (let i = 0; i < ranked.length && evictIds.size < toEvict; i++) {
      if (!ranked[i].isActive) {
        evictIds.add(ranked[i].id)
      }
    }
    kept = kept.filter((tab) => !evictIds.has(tab.id))
    if (resolvedActiveId && !kept.some((x) => x.id === resolvedActiveId)) {
      resolvedActiveId = kept.length > 0 ? kept[kept.length - 1].id : null
    }
  }

  if (options.unloadAll) {
    kept = kept.map((tab) => unloadTabContent(tab))
  } else if (options.unloadInactive) {
    kept = kept.map((tab) => (tab.id === resolvedActiveId ? tab : unloadTabContent(tab)))
  }

  return { tabs: kept, activeTabId: resolvedActiveId }
}

export function isNativeTabRoute(path: string): boolean {
  const pathname = getRoutePathname(path)
  return pathname === ANALYTICS_ROUTE || pathname === TODOS_ROUTE || pathname === DOCS_ROUTE
}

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

function detectPersistentDomSupport(): boolean {
  return (
    typeof document !== 'undefined' &&
    Boolean(document?.body) &&
    typeof document.createElement === 'function' &&
    typeof document.body.appendChild === 'function'
  )
}

function parseEffectivePositiveZIndex(zIndex: unknown): boolean {
  if (typeof zIndex !== 'string') return false
  const trimmed = zIndex.trim()
  if (!trimmed || trimmed === 'auto') return false
  const num = Number(trimmed)
  return Number.isFinite(num) && num > 0
}

function elementCreatesStackingContext(el: HTMLElement): boolean {
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') return false
  try {
    const cs = window.getComputedStyle(el)
    if (!cs) return false
    const parentEl = el.parentElement
    const parentDisplay = parentEl ? String(window.getComputedStyle(parentEl)?.display || '') : ''
    const isFlexOrGridChild = /\b(?:flex|inline-flex|grid|inline-grid)\b/.test(parentDisplay)
    const hasZIndexStacking = cs.zIndex !== 'auto' && cs.zIndex !== '' && (cs.position !== 'static' || isFlexOrGridChild)
    const backdropFilter = String((cs as any).backdropFilter || (cs as any).webkitBackdropFilter || 'none')
    const willChange = String((cs as any).willChange || 'auto')
    return (
      cs.isolation === 'isolate' ||
      hasZIndexStacking ||
      (cs.opacity !== '' && cs.opacity !== '1') ||
      (Boolean(cs.transform) && cs.transform !== 'none') ||
      (Boolean(cs.filter) && cs.filter !== 'none') ||
      (Boolean(backdropFilter) && backdropFilter !== 'none') ||
      (Boolean((cs as any).perspective) && (cs as any).perspective !== 'none') ||
      (Boolean((cs as any).clipPath) && (cs as any).clipPath !== 'none') ||
      (Boolean((cs as any).mixBlendMode) && (cs as any).mixBlendMode !== 'normal') ||
      /\b(?:paint|layout|strict|content)\b/.test(cs.contain || '') ||
      /\b(?:transform|opacity|filter|backdrop-filter|-webkit-backdrop-filter|perspective|isolation|clip-path|mix-blend-mode)\b/.test(willChange)
    )
  } catch {
    return false
  }
}

function rectsIntersect(
  a: { left: number; top: number; width: number; height: number },
  b: { left: number; top: number; width: number; height: number },
): boolean {
  const aRight = a.left + a.width
  const aBottom = a.top + a.height
  const bRight = b.left + b.width
  const bBottom = b.top + b.height
  return a.left < bRight && aRight > b.left && a.top < bBottom && aBottom > b.top
}

function isElementVisiblyOpen(el: HTMLElement): boolean {
  if (el.getAttribute?.('aria-hidden') === 'true' || el.hasAttribute?.('hidden')) return false
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    try {
      const cs = window.getComputedStyle(el)
      if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0')) {
        return false
      }
    } catch {}
  }
  return true
}

function isModalOccludedByHost(modalEl: HTMLElement, hostEl: HTMLElement): boolean {
  if (typeof document === 'undefined' || !document.body) return false
  let cur: HTMLElement | null = modalEl.parentElement
  let topBodyChild: HTMLElement = modalEl
  let trappedInLowAncestor = false

  while (cur && cur !== document.body && cur !== document.documentElement) {
    if (elementCreatesStackingContext(cur)) {
      const cs = typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
        ? window.getComputedStyle(cur)
        : null
      if (!parseEffectivePositiveZIndex(cs?.zIndex)) {
        trappedInLowAncestor = true
      }
    }
    topBodyChild = cur
    cur = cur.parentElement
  }
  if (cur !== document.body) {
    topBodyChild = modalEl
  }
  if (trappedInLowAncestor) return true

  const bodyChildren = Array.from(document.body.children || [])
  const modalTopIdx = bodyChildren.indexOf(topBodyChild)
  const hostIdx = bodyChildren.indexOf(hostEl)
  if (modalTopIdx >= 0 && hostIdx >= 0 && modalTopIdx < hostIdx) {
    const topCs = typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
      ? window.getComputedStyle(topBodyChild)
      : null
    const modalCs = typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
      ? window.getComputedStyle(modalEl)
      : null
    const hasPositiveRootZ =
      (elementCreatesStackingContext(topBodyChild) && parseEffectivePositiveZIndex(topCs?.zIndex)) ||
      (!elementCreatesStackingContext(topBodyChild) && parseEffectivePositiveZIndex(modalCs?.zIndex))
    if (!hasPositiveRootZ) return true
  }
  return false
}

function isBlockedByModalOverlay(stageEl: HTMLElement, hostEl: HTMLElement): boolean {
  if (typeof document === 'undefined' || !document.body || typeof document.body.querySelectorAll !== 'function') {
    return false
  }
  const stageRect = stageEl.getBoundingClientRect()
  if (!stageRect || stageRect.width <= 0 || stageRect.height <= 0) return false
  try {
    const modals = document.body.querySelectorAll(MODAL_OVERLAY_SELECTOR)
    for (const node of Array.from(modals)) {
      const modal = node as HTMLElement
      if (!modal || hostEl.contains(modal)) continue
      if (!isElementVisiblyOpen(modal)) continue
      const rect = modal.getBoundingClientRect?.()
      if (rect && (rect.width <= 0 || rect.height <= 0 || !rectsIntersect(stageRect, rect))) {
        continue
      }
      if (isModalOccludedByHost(modal, hostEl)) {
        return true
      }
    }
  } catch {}
  return false
}

export interface PersonaLaunchTarget {
  url: string
  bridgeToken: string
  externalUrl: string
  externalBase: string
  online: boolean
  upstreamBase: string
  launchNonce: number
  error?: string
  errorStatus?: number | null
  errorKind?: 'offline' | 'auth' | 'http' | 'network'
}

export interface PersonaFrameSnapshot {
  route: string
  iframeRoute: string
  observedRoute: string
  nonce: number
  target: PersonaLaunchTarget | null
  telemetry: any
  savedTabs: any[]
  savedActiveTabId: string | null
  hibernated: boolean
  hibernatedReason: 'idle' | 'manual' | null
  hibernatedAt: number | null
  hasUnsentDraft: boolean
}

export interface AttachedStageState {
  mountToken: number
  stageEl: HTMLDivElement | null
  isNativeRoute: boolean
  isAnalyticsRoute: boolean
  dragging: boolean
  settingsOpen: boolean
  title: string
  onOpenPreviewFile: ((rawPath: string, line: number | null, endLine: number | null, baseCwd: string) => void) | null
}

export interface CreatePersonaFrameHostDeps {
  getInitialRoute: () => string
  getActiveRoute: () => string
  subscribeRoute: (fn: (nextPath: string, nextKey: string) => void) => () => void
  notifyObservedRoute: (nextPath: string) => void
  isPersonaGenerating?: () => boolean
  checkRouteGenerating?: (routePath: string) => Promise<boolean | null>
  getInitialPrefs: () => {
    hidePersonaPixel: boolean
    glassPreset: GlassPreset
    idleHibernateMinutes?: number
  }
}

export interface PersonaFrameHost {
  readonly isPersistentDomSupported: boolean
  readonly iframeRef: { current: HTMLIFrameElement | null }
  getSnapshot: () => PersonaFrameSnapshot
  subscribe: (fn: (snap: PersonaFrameSnapshot) => void) => () => void
  ensureLaunched: (requestedNonce?: number) => void
  navigateIframe: (rawNextPath: string) => void
  triggerFrameRebuild: (nextPath?: string) => void
  hibernate: (reason?: 'idle' | 'manual') => void
  wake: (nextPath?: string) => void
  setModalOverlayOpen: (ownerId: string, open: boolean) => void
  notifyHubOnline: () => void
  notifyUpstreamConfigChanged: () => void
  handleReload: () => void
  handleIframeLoad: () => void
  syncPrefs: (prefs: { hidePersonaPixel?: boolean; glassPreset?: GlassPreset; idleHibernateMinutes?: number }) => void
  setTelemetry: (nextTelemetry: any) => void
  savePreviewTabsSnapshot: (tabs: any[], activeTabId: string | null, opts?: { unloadAll?: boolean }) => void
  attachMount: () => number
  updateStage: (state: AttachedStageState) => void
  detachMount: (mountToken: number) => void
  syncHostLayout: () => void
  dispose: () => void
}

export function createPersonaFrameHost(deps: CreatePersonaFrameHostDeps): PersonaFrameHost {
  const isPersistentDomSupported = detectPersistentDomSupport()
  const initialRoute = deps.getInitialRoute()
  const initialIframeRoute = isNativeTabRoute(initialRoute) ? '/' : initialRoute
  const initialPrefs = deps.getInitialPrefs()

  let disposed = false
  let route = initialRoute
  let iframeRoute = initialIframeRoute
  let observedRoute = initialRoute
  let nonce = 0
  let target: PersonaLaunchTarget | null = null
  let telemetry: any = null
  let savedTabs: any[] = []
  let savedActiveTabId: string | null = null
  let hibernated = false
  let hibernatedReason: 'idle' | 'manual' | null = null
  let hibernatedAt: number | null = null

  const stateListeners = new Set<(snap: PersonaFrameSnapshot) => void>()

  const iframeRef: { current: HTMLIFrameElement | null } = { current: null }
  const bridgePortRef: { current: MessagePort | null } = { current: null }
  const bridgeGenRef = { current: 0 }
  const frameGenRef = { current: 0 }
  const navSeqRef = { current: 0 }
  const frameReadyRef = { current: false }
  const confirmedIframePathRef = { current: '' }
  const pendingNavPathRef = { current: '' }
  const pendingConfirmPathRef = { current: '' }
  const pendingConfirmSeqRef = { current: 0 }
  const navConfirmTimerRef: { current: number | null } = { current: null }
  const handshakeRetryTimerRef: { current: number | null } = { current: null }
  const wakeProbeTimerRef: { current: number | null } = { current: null }
  const wakeOfflineConfirmTimerRef: { current: number | null } = { current: null }
  const launchPathRef = { current: initialIframeRoute }
  const launchedNonceRef = { current: -1 }
  const launchInFlightRef = { current: false }
  const launchControllerRef: { current: AbortController | null } = { current: null }
  const wakeControllerRef: { current: AbortController | null } = { current: null }
  const lastWakeProbeAtRef = { current: 0 }
  const lastAuthReconnectAtRef = { current: 0 }
  const lastHubOnlineRecoverAtRef = { current: 0 }
  const launchRetryTimerRef: { current: number | null } = { current: null }
  const hidePersonaPixelRef = { current: Boolean(initialPrefs.hidePersonaPixel) }
  const activeGlassPresetRef = { current: normalizeClientGlassPreset(initialPrefs.glassPreset) }
  const idleHibernateMinutesRef = {
    current:
      typeof initialPrefs.idleHibernateMinutes === 'number' && Number.isFinite(initialPrefs.idleHibernateMinutes)
        ? Math.max(0, Math.min(240, Math.floor(initialPrefs.idleHibernateMinutes)))
        : DEFAULT_IFRAME_IDLE_HIBERNATE_MINUTES,
  }
  const hasUnsentDraftRef = { current: false }
  const idleHibernateTimerRef: { current: number | null } = { current: null }
  const hibernateProbeSeqRef = { current: 0 }
  const hibernateEvalInFlightRef = { current: false }
  const pendingHibernateProbes = new Map<
    number,
    {
      timer: number | null
      resolve: (res: { hasDraft: boolean; hasAttachments: boolean; isGenerating: boolean } | 'timeout') => void
    }
  >()
  const externalModalsOpen = new Set<string>()

  let hostEl: HTMLDivElement | null = null
  let persistentIframeEl: HTMLIFrameElement | null = null
  let mountedIframeNonce = -1
  let mountedIframeUrl = ''
  let lastValidWidth = DEFAULT_HOST_WIDTH
  let lastValidHeight = DEFAULT_HOST_HEIGHT
  let stageResizeObserver: ResizeObserver | null = null
  let bodyModalObserver: MutationObserver | null = null
  let modalSyncRafId: number | null = null
  let observedStageEl: HTMLElement | null = null
  let viewportListenersBound = false
  let nextMountToken = 1
  let activeStage: AttachedStageState | null = null

  const getSnapshot = (): PersonaFrameSnapshot => ({
    route,
    iframeRoute,
    observedRoute,
    nonce,
    target,
    telemetry,
    savedTabs,
    savedActiveTabId,
    hibernated,
    hibernatedReason,
    hibernatedAt,
    hasUnsentDraft: hasUnsentDraftRef.current,
  })

  const notifyState = () => {
    if (disposed) return
    const snap = getSnapshot()
    for (const fn of stateListeners) {
      try {
        fn(snap)
      } catch {}
    }
  }

  const clearWakeProbeTimer = () => {
    if (wakeProbeTimerRef.current !== null) {
      window.clearTimeout(wakeProbeTimerRef.current)
      wakeProbeTimerRef.current = null
    }
  }

  const clearWakeOfflineConfirmTimer = () => {
    if (wakeOfflineConfirmTimerRef.current !== null) {
      window.clearTimeout(wakeOfflineConfirmTimerRef.current)
      wakeOfflineConfirmTimerRef.current = null
    }
  }

  const clearNavConfirmTimer = () => {
    if (navConfirmTimerRef.current !== null) {
      window.clearTimeout(navConfirmTimerRef.current)
      navConfirmTimerRef.current = null
    }
  }

  const clearHandshakeRetryTimer = () => {
    if (handshakeRetryTimerRef.current !== null) {
      window.clearTimeout(handshakeRetryTimerRef.current)
      handshakeRetryTimerRef.current = null
    }
  }

  const clearIdleHibernateTimer = () => {
    if (idleHibernateTimerRef.current !== null) {
      window.clearTimeout(idleHibernateTimerRef.current)
      idleHibernateTimerRef.current = null
    }
  }

  const clearPendingHibernateProbes = () => {
    for (const [id, entry] of pendingHibernateProbes.entries()) {
      if (entry.timer !== null) {
        window.clearTimeout(entry.timer)
      }
      pendingHibernateProbes.delete(id)
      try {
        entry.resolve('timeout')
      } catch {}
    }
  }

  const clearLaunchRetryTimer = () => {
    if (launchRetryTimerRef.current !== null) {
      window.clearTimeout(launchRetryTimerRef.current)
      launchRetryTimerRef.current = null
    }
  }

  const clearModalSyncRaf = () => {
    if (modalSyncRafId !== null && typeof window !== 'undefined') {
      if (typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(modalSyncRafId)
      } else {
        window.clearTimeout(modalSyncRafId)
      }
      modalSyncRafId = null
    }
  }

  const closeBridgePort = () => {
    if (bridgePortRef.current) {
      try {
        bridgePortRef.current.onmessage = null
        bridgePortRef.current.close()
      } catch {}
      bridgePortRef.current = null
    }
  }

  const disconnectStageObserver = () => {
    if (stageResizeObserver) {
      try {
        stageResizeObserver.disconnect()
      } catch {}
      stageResizeObserver = null
    }
    if (bodyModalObserver) {
      try {
        bodyModalObserver.disconnect()
      } catch {}
      bodyModalObserver = null
    }
    clearModalSyncRaf()
    observedStageEl = null
  }

  const ensureHostContainer = (): HTMLDivElement | null => {
    if (!isPersistentDomSupported || disposed) return null
    if (hostEl && document.body.contains(hostEl)) return hostEl
    const el = document.createElement('div')
    el.className = 'dsh-persona-persistent-host'
    el.setAttribute('data-dsh-persona-host', '1')
    el.style.position = 'fixed'
    el.style.left = '-20000px'
    el.style.top = '-20000px'
    el.style.width = `${lastValidWidth}px`
    el.style.height = `${lastValidHeight}px`
    el.style.zIndex = '0'
    el.style.borderRadius = '16px'
    el.style.overflow = 'hidden'
    el.style.boxSizing = 'border-box'
    el.style.background = 'transparent'
    el.style.visibility = 'hidden'
    el.style.opacity = '0'
    el.style.pointerEvents = 'none'
    el.setAttribute('aria-hidden', 'true')
    try {
      ;(el as any).inert = true
    } catch {}
    document.body.appendChild(el)
    hostEl = el
    return el
  }

  const hideHostContainer = () => {
    if (!hostEl) return
    if (typeof document !== 'undefined' && persistentIframeEl && document.activeElement === persistentIframeEl) {
      try {
        persistentIframeEl.blur()
      } catch {}
    }
    hostEl.style.position = 'fixed'
    hostEl.style.left = '-20000px'
    hostEl.style.top = '-20000px'
    hostEl.style.width = `${lastValidWidth}px`
    hostEl.style.height = `${lastValidHeight}px`
    hostEl.style.visibility = 'hidden'
    hostEl.style.opacity = '0'
    hostEl.style.pointerEvents = 'none'
    hostEl.setAttribute('aria-hidden', 'true')
    try {
      ;(hostEl as any).inert = true
    } catch {}
    if (persistentIframeEl) {
      persistentIframeEl.setAttribute('data-dragging', 'false')
      persistentIframeEl.style.pointerEvents = 'none'
    }
  }

  const destroyPersistentIframeOnly = () => {
    if (persistentIframeEl) {
      try {
        persistentIframeEl.onload = null
        persistentIframeEl.src = 'about:blank'
        persistentIframeEl.removeAttribute('src')
        persistentIframeEl.remove()
      } catch {}
      if (iframeRef.current === persistentIframeEl) {
        iframeRef.current = null
      }
      persistentIframeEl = null
    }
    mountedIframeNonce = -1
    mountedIframeUrl = ''
    hideHostContainer()
  }

  const syncHostLayout = () => {
    if (!isPersistentDomSupported || disposed || !hostEl) return
    const st = activeStage
    const stageEl = st?.stageEl || null
    const canDisplay = Boolean(
      st &&
        stageEl &&
        stageEl.isConnected !== false &&
        !st.isNativeRoute &&
        persistentIframeEl &&
        target &&
        target.online !== false &&
        target.url &&
        target.launchNonce === nonce &&
        externalModalsOpen.size === 0 &&
        !isBlockedByModalOverlay(stageEl, hostEl),
    )
    if (!canDisplay || !stageEl || !st) {
      hideHostContainer()
      return
    }
    const rect = stageEl.getBoundingClientRect()
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      hideHostContainer()
      return
    }
    lastValidWidth = rect.width
    lastValidHeight = rect.height
    const disablePointer = Boolean(st.dragging || st.settingsOpen)
    hostEl.style.position = 'fixed'
    hostEl.style.left = `${rect.left}px`
    hostEl.style.top = `${rect.top}px`
    hostEl.style.width = `${rect.width}px`
    hostEl.style.height = `${rect.height}px`
    hostEl.style.visibility = 'visible'
    hostEl.style.opacity = '1'
    hostEl.style.pointerEvents = disablePointer ? 'none' : 'auto'
    hostEl.removeAttribute('aria-hidden')
    try {
      ;(hostEl as any).inert = false
    } catch {}
    if (persistentIframeEl) {
      if (st.title && persistentIframeEl.title !== st.title) {
        persistentIframeEl.title = st.title
      }
      persistentIframeEl.setAttribute('data-dragging', st.dragging ? 'true' : 'false')
      persistentIframeEl.style.pointerEvents = disablePointer ? 'none' : 'auto'
    }
  }

  const scheduleModalLayoutSync = () => {
    if (disposed || modalSyncRafId !== null || typeof window === 'undefined') return
    const schedule = typeof window.requestAnimationFrame === 'function'
      ? window.requestAnimationFrame.bind(window)
      : (cb: () => void) => window.setTimeout(cb, 16)
    modalSyncRafId = schedule(() => {
      modalSyncRafId = null
      syncHostLayout()
    })
  }

  const syncPersistentIframeDom = () => {
    if (!isPersistentDomSupported || disposed) return
    if (!target || target.online === false || !target.url || target.launchNonce !== nonce) {
      destroyPersistentIframeOnly()
      return
    }
    const container = ensureHostContainer()
    if (!container) return
    if (!persistentIframeEl || mountedIframeNonce !== nonce || mountedIframeUrl !== target.url) {
      destroyPersistentIframeOnly()
      const frame = document.createElement('iframe')
      frame.className = 'dsh-persona-panel-frame'
      frame.referrerPolicy = 'no-referrer'
      frame.allow = 'clipboard-read; clipboard-write; fullscreen'
      frame.title = activeStage?.title || 'Persona'
      frame.setAttribute('data-frame-nonce', String(nonce))
      frame.setAttribute('data-dragging', activeStage?.dragging ? 'true' : 'false')
      frame.onload = () => {
        handleIframeLoad()
      }
      persistentIframeEl = frame
      mountedIframeNonce = nonce
      mountedIframeUrl = target.url
      iframeRef.current = frame
      frame.src = target.url
      container.appendChild(frame)
    }
    syncHostLayout()
  }

  const observeStageElement = (stageEl: HTMLDivElement | null, enabled = true) => {
    if (!isPersistentDomSupported) return
    if (!enabled || !stageEl || hibernated || isDocumentHidden()) {
      disconnectStageObserver()
      return
    }
    if (observedStageEl === stageEl && (stageResizeObserver || bodyModalObserver)) return
    disconnectStageObserver()
    const RO = (typeof ResizeObserver === 'function' ? ResizeObserver : (window as any)?.ResizeObserver) as
      | typeof ResizeObserver
      | undefined
    if (typeof RO === 'function') {
      try {
        const ro = new RO(() => {
          syncHostLayout()
        })
        ro.observe(stageEl)
        if (stageEl.parentElement) {
          ro.observe(stageEl.parentElement)
        }
        if (document.body) {
          ro.observe(document.body)
        }
        stageResizeObserver = ro
      } catch {
        if (stageResizeObserver) {
          try {
            stageResizeObserver.disconnect()
          } catch {}
          stageResizeObserver = null
        }
      }
    }
    const MO = (typeof MutationObserver === 'function' ? MutationObserver : (window as any)?.MutationObserver) as
      | typeof MutationObserver
      | undefined
    if (typeof MO === 'function' && document.body) {
      try {
        const mo = new MO((records) => {
          for (const rec of records) {
            const targetNode = rec?.target as any
            if (hostEl && targetNode && typeof hostEl.contains === 'function' && hostEl.contains(targetNode)) {
              continue
            }
            scheduleModalLayoutSync()
            break
          }
        })
        mo.observe(document.body, {
          childList: true,
          subtree: false,
        })
        const rootEl = typeof document.getElementById === 'function' ? document.getElementById('root') : null
        if (rootEl && rootEl !== document.body) {
          try {
            mo.observe(rootEl, {
              childList: true,
              subtree: false,
            })
          } catch {}
        }
        bodyModalObserver = mo
      } catch {
        if (bodyModalObserver) {
          try {
            bodyModalObserver.disconnect()
          } catch {}
          bodyModalObserver = null
        }
      }
    }
    observedStageEl = stageEl
  }

  const postMessageToIframe = (payload: Record<string, unknown>): boolean => {
    const trustedOrigin = resolveTrustedProxyOrigin(target?.url)
    if (!trustedOrigin) return false
    const bridgeToken = typeof target?.bridgeToken === 'string' ? target.bridgeToken : ''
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
  }

  const syncIframePrefs = () => {
    if (!frameReadyRef.current) return
    postMessageToIframe({
      type: 'dsh-persona-prefs',
      hidePersonaPixel: hidePersonaPixelRef.current,
      glassPreset: activeGlassPresetRef.current,
    })
  }

  const buildExternalUrlForPath = (externalBase: string, nextPath: string) => {
    if (!externalBase) return ''
    const cleanBase = externalBase.replace(/\/+$/, '')
    const suffix = !nextPath || nextPath === '/' ? '' : nextPath
    return `${cleanBase}${suffix}`
  }

  const isNonRetryableLaunchStatus = (status: number | null | undefined): boolean =>
    status === 400 || status === 401 || status === 403 || status === 415

  const ensureLaunched = (requestedNonce = nonce, retryAttempt = 0) => {
    if (disposed || hibernated) return
    if (retryAttempt === 0 && launchedNonceRef.current === requestedNonce) return
    clearLaunchRetryTimer()
    launchedNonceRef.current = requestedNonce
    launchInFlightRef.current = true
    frameReadyRef.current = false
    confirmedIframePathRef.current = ''
    hasUnsentDraftRef.current = false

    if (launchControllerRef.current) {
      try {
        launchControllerRef.current.abort()
      } catch {}
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
    launchControllerRef.current = controller
    const currentNonce = requestedNonce
    const initialPath = normalizeClientSafePath(launchPathRef.current) || '/'

    const load = async () => {
      let launchError = ''
      let launchStatus: number | null = null
      let launchErrorKind: 'offline' | 'auth' | 'http' | 'network' = 'network'
      let shouldRetry = false
      try {
        const res = await fetch(LAUNCH_PATH, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ path: initialPath }),
          signal: controller?.signal,
        })
        if (!res.ok) {
          launchStatus = res.status
          let errCode = ''
          try {
            const errBody = await res.json()
            if (typeof errBody?.code === 'string' && errBody.code.trim()) {
              errCode = errBody.code.trim()
            } else if (typeof errBody?.error === 'string' && errBody.error.trim()) {
              errCode = errBody.error.trim()
            }
          } catch {}
          launchError = sanitizeLaunchError(res.status, errCode)
          launchErrorKind = (res.status === 401 || res.status === 403) ? 'auth' : 'http'
          shouldRetry = !isNonRetryableLaunchStatus(res.status)
        } else {
          const data = await res.json()
          const trustedProxyOrigin = resolveTrustedProxyOrigin(data?.url)
          if (!disposed && currentNonce === nonce && typeof data?.url === 'string' && trustedProxyOrigin) {
            launchInFlightRef.current = false
            const extBase = data.upstreamBase || data.baseUrl || ''
            const isOnline = data.online !== false
            target = {
              url: data.url,
              bridgeToken: typeof data.bridgeToken === 'string' ? data.bridgeToken : '',
              externalUrl: data.externalUrl || data.url,
              externalBase: extBase,
              online: isOnline,
              upstreamBase: extBase,
              launchNonce: currentNonce,
              ...(!isOnline ? { errorKind: 'offline' as const } : {}),
            }
            syncPersistentIframeDom()
            notifyState()
            return
          }
          launchStatus = res.status
          launchError = sanitizeLaunchError(res.status, 'invalid-launch-target')
          launchErrorKind = 'http'
          shouldRetry = true
        }
      } catch (err: any) {
        if (err?.name === 'AbortError') return
        launchError = sanitizeLaunchError(null, err?.name === 'TimeoutError' ? 'timeout' : 'network-error')
        launchErrorKind = 'network'
        shouldRetry = true
      }
      if (!disposed && currentNonce === nonce) {
        launchInFlightRef.current = false
        target = {
          url: '',
          bridgeToken: '',
          externalUrl: '',
          externalBase: '',
          online: false,
          upstreamBase: '',
          launchNonce: -1,
          errorKind: launchErrorKind,
          ...(launchError ? { error: launchError } : {}),
          ...(launchStatus !== null ? { errorStatus: launchStatus } : {}),
        }
        syncPersistentIframeDom()
        notifyState()
        if (
          shouldRetry &&
          !hibernated &&
          retryAttempt < LAUNCH_RETRY_DELAYS_MS.length &&
          (isPersistentDomSupported || activeStage !== null)
        ) {
          const delayMs = LAUNCH_RETRY_DELAYS_MS[retryAttempt]
          launchRetryTimerRef.current = window.setTimeout(() => {
            launchRetryTimerRef.current = null
            if (!disposed && !hibernated && currentNonce === nonce && target?.online === false) {
              ensureLaunched(currentNonce, retryAttempt + 1)
            }
          }, delayMs)
        }
      }
    }
    void load()
  }

  const shouldArmIdleHibernate = (): boolean => {
    if (disposed || hibernated) return false
    if (idleHibernateMinutesRef.current <= 0) return false
    if (launchedNonceRef.current < 0) return false
    return activeStage === null || activeStage.isNativeRoute === true || isDocumentHidden()
  }

  const probeIframeBeforeHibernate = (): Promise<
    { hasDraft: boolean; hasAttachments: boolean; isGenerating: boolean } | 'timeout' | null
  > => {
    if (disposed || hibernated) return Promise.resolve(null)
    if (!bridgePortRef.current && !frameReadyRef.current) {
      return Promise.resolve(null)
    }
    const probeId = ++hibernateProbeSeqRef.current
    return new Promise((resolve) => {
      const timer = typeof window !== 'undefined' && typeof window.setTimeout === 'function'
        ? window.setTimeout(() => {
            if (pendingHibernateProbes.has(probeId)) {
              pendingHibernateProbes.delete(probeId)
              resolve('timeout')
            }
          }, HIBERNATE_PROBE_TIMEOUT_MS)
        : null
      pendingHibernateProbes.set(probeId, { timer, resolve })
      if (!postMessageToIframe({ type: 'dsh-persona-hibernate-probe', probeId })) {
        if (timer !== null) window.clearTimeout(timer)
        pendingHibernateProbes.delete(probeId)
        resolve('timeout')
      }
    })
  }

  const evaluateAndHibernateIfIdle = async (idleMs: number) => {
    if (hibernateEvalInFlightRef.current) return
    if (!shouldArmIdleHibernate()) return
    hibernateEvalInFlightRef.current = true
    const deferRecheck = () => {
      if (shouldArmIdleHibernate()) {
        scheduleIdleHibernateCheck(Math.min(idleMs, IDLE_DEFER_RECHECK_MS))
      }
    }
    try {
      const probeResult = await probeIframeBeforeHibernate()
      if (!shouldArmIdleHibernate()) return
      if (probeResult === 'timeout') {
        deferRecheck()
        return
      }
      if (probeResult !== null) {
        const nextDraft = Boolean(probeResult.hasDraft || probeResult.hasAttachments)
        if (hasUnsentDraftRef.current !== nextDraft) {
          hasUnsentDraftRef.current = nextDraft
          notifyState()
        }
        if (nextDraft || probeResult.isGenerating) {
          deferRecheck()
          return
        }
      }
      if (hasUnsentDraftRef.current) {
        deferRecheck()
        return
      }
      const externalMainWorking = typeof deps.isPersonaGenerating === 'function' && deps.isPersonaGenerating()
      if (externalMainWorking) {
        deferRecheck()
        return
      }
      const localTelemetryWorking = Boolean(
        telemetry?.hasSession && (telemetry.status === 'working' || telemetry.turn?.live),
      )
      if (localTelemetryWorking) {
        if (typeof deps.checkRouteGenerating !== 'function') {
          deferRecheck()
          return
        }
        const liveRoutePath =
          (observedRoute && !isNativeTabRoute(observedRoute) ? observedRoute : '') ||
          (iframeRoute && !isNativeTabRoute(iframeRoute) ? iframeRoute : '') ||
          '/'
        const stillWorking = await deps.checkRouteGenerating(liveRoutePath)
        if (!shouldArmIdleHibernate()) return
        if (stillWorking !== false) {
          deferRecheck()
          return
        }
        if (telemetry && typeof telemetry === 'object') {
          telemetry = {
            ...telemetry,
            status: 'idle',
            ...(telemetry.turn && typeof telemetry.turn === 'object'
              ? { turn: { ...telemetry.turn, live: false } }
              : {}),
          }
        }
      }
      if (!shouldArmIdleHibernate() || hasUnsentDraftRef.current) return
      hibernate('idle')
    } finally {
      hibernateEvalInFlightRef.current = false
    }
  }

  const hibernate = (reason: 'idle' | 'manual' = 'manual') => {
    if (disposed || hibernated) return
    const fallbackObs = normalizeClientSafePath(observedRoute)
    const fallbackIframe = normalizeClientSafePath(iframeRoute)
    const safePath =
      (fallbackObs && !isNativeTabRoute(fallbackObs) ? fallbackObs : null) ||
      (fallbackIframe && !isNativeTabRoute(fallbackIframe) ? fallbackIframe : null) ||
      '/'
    clearIdleHibernateTimer()
    clearPendingHibernateProbes()
    clearLaunchRetryTimer()
    clearNavConfirmTimer()
    clearHandshakeRetryTimer()
    clearWakeProbeTimer()
    clearWakeOfflineConfirmTimer()
    closeBridgePort()
    if (launchControllerRef.current) {
      try {
        launchControllerRef.current.abort()
      } catch {}
      launchControllerRef.current = null
    }
    if (wakeControllerRef.current) {
      try {
        wakeControllerRef.current.abort()
      } catch {}
      wakeControllerRef.current = null
    }
    frameGenRef.current += 1
    bridgeGenRef.current += 1
    frameReadyRef.current = false
    confirmedIframePathRef.current = ''
    hasUnsentDraftRef.current = false
    pendingNavPathRef.current = ''
    pendingConfirmPathRef.current = ''
    pendingConfirmSeqRef.current = 0
    launchPathRef.current = safePath
    if (!isNativeTabRoute(route)) {
      observedRoute = safePath
    }
    iframeRoute = safePath
    launchedNonceRef.current = -1
    launchInFlightRef.current = false
    hibernated = true
    hibernatedReason = reason
    hibernatedAt = Date.now()
    target = null
    nonce += 1
    disconnectStageObserver()
    destroyPersistentIframeOnly()
    notifyState()
  }

  const scheduleIdleHibernateCheck = (delayOverrideMs?: number) => {
    if (!shouldArmIdleHibernate()) {
      clearIdleHibernateTimer()
      return
    }
    if (delayOverrideMs === undefined && idleHibernateTimerRef.current !== null) {
      return
    }
    clearIdleHibernateTimer()
    const idleMs = idleHibernateMinutesRef.current * 60_000
    const delayMs = delayOverrideMs !== undefined ? delayOverrideMs : idleMs
    idleHibernateTimerRef.current = window.setTimeout(() => {
      idleHibernateTimerRef.current = null
      void evaluateAndHibernateIfIdle(idleMs)
    }, delayMs)
  }

  const wake = (nextPath?: string) => {
    if (disposed || !hibernated) return
    clearIdleHibernateTimer()
    const candidatePath = normalizeClientSafePath(nextPath)
    const fallbackObs = normalizeClientSafePath(observedRoute)
    const fallbackLaunch = normalizeClientSafePath(launchPathRef.current)
    const safePath =
      (candidatePath && !isNativeTabRoute(candidatePath) ? candidatePath : null) ||
      (fallbackObs && !isNativeTabRoute(fallbackObs) ? fallbackObs : null) ||
      (fallbackLaunch && !isNativeTabRoute(fallbackLaunch) ? fallbackLaunch : null) ||
      '/'
    hibernated = false
    hibernatedReason = null
    hibernatedAt = null
    launchPathRef.current = safePath
    iframeRoute = safePath
    if (!isNativeTabRoute(route)) {
      observedRoute = safePath
      route = safePath
    }
    notifyState()
    if (isPersistentDomSupported || activeStage !== null) {
      ensureLaunched(nonce)
    }
    if (isPersistentDomSupported && activeStage && !activeStage.isNativeRoute && !isDocumentHidden()) {
      observeStageElement(activeStage.stageEl, true)
      syncHostLayout()
    }
  }

  const triggerFrameRebuild = (nextPath?: string) => {
    if (disposed) return
    hibernated = false
    hibernatedReason = null
    hibernatedAt = null
    const candidatePath = normalizeClientSafePath(nextPath)
    const fallbackObs = normalizeClientSafePath(observedRoute)
    const safePath = candidatePath && !isNativeTabRoute(candidatePath)
      ? candidatePath
      : (fallbackObs && !isNativeTabRoute(fallbackObs) ? fallbackObs : '/')
    frameGenRef.current += 1
    bridgeGenRef.current += 1
    clearIdleHibernateTimer()
    clearPendingHibernateProbes()
    clearLaunchRetryTimer()
    clearNavConfirmTimer()
    clearHandshakeRetryTimer()
    clearWakeProbeTimer()
    clearWakeOfflineConfirmTimer()
    closeBridgePort()
    frameReadyRef.current = false
    confirmedIframePathRef.current = ''
    hasUnsentDraftRef.current = false
    pendingNavPathRef.current = ''
    pendingConfirmPathRef.current = ''
    pendingConfirmSeqRef.current = 0
    launchPathRef.current = safePath
    if (target) {
      target = { ...target, url: '', bridgeToken: '', launchNonce: -1, error: undefined, errorStatus: null }
    }
    nonce += 1
    destroyPersistentIframeOnly()
    notifyState()
    if (isPersistentDomSupported || activeStage !== null) {
      ensureLaunched(nonce)
    }
  }

  const armNavConfirmFallback = (nextPath: string, navSeq: number) => {
    clearNavConfirmTimer()
    pendingConfirmPathRef.current = nextPath
    pendingConfirmSeqRef.current = navSeq
    const expectedFrameGen = frameGenRef.current
    navConfirmTimerRef.current = window.setTimeout(() => {
      navConfirmTimerRef.current = null
      if (disposed || frameGenRef.current !== expectedFrameGen) return
      if (!isPersistentDomSupported && activeStage === null) return
      if (isNativeTabRoute(route)) {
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
  }

  const establishBridgeConnection = (): boolean => {
    if (disposed) return false
    const frameWin = iframeRef.current?.contentWindow
    const origin = resolveTrustedProxyOrigin(target?.url)
    if (!frameWin || !origin) return false
    const bridgeToken = typeof target?.bridgeToken === 'string' ? target.bridgeToken.trim() : ''
    const parentLocOrigin = typeof window !== 'undefined' && window.location ? String(window.location.origin || '') : ''
    const isOpaqueParent = !parentLocOrigin || parentLocOrigin === 'null' || !/^https?:\/\//i.test(parentLocOrigin)
    if (isOpaqueParent && !bridgeToken) return false
    closeBridgePort()
    const gen = ++bridgeGenRef.current
    if (typeof MessageChannel === 'function') {
      try {
        const channel = new MessageChannel()
        channel.port1.onmessage = (ev: MessageEvent) => {
          if (disposed || bridgeGenRef.current !== gen || bridgePortRef.current !== channel.port1) return
          const payload = ev?.data
          if (!payload || typeof payload !== 'object') return
          if (bridgeToken && payload.bridgeToken !== bridgeToken) return
          if (payload.bridgeGen !== undefined && payload.bridgeGen !== gen) return
          handleIframePayload(payload)
        }
        if (typeof channel.port1.start === 'function') {
          channel.port1.start()
        }
        if (typeof (channel.port1 as any).unref === 'function') {
          ;(channel.port1 as any).unref()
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
  }

  const navigateIframe = (rawNextPath: string) => {
    if (disposed) return
    const nextPath = normalizeClientSafePath(rawNextPath)
    if (!nextPath || isNativeTabRoute(nextPath)) return
    if (hibernated) {
      wake(nextPath)
      return
    }
    if (target?.externalBase) {
      const nextExtUrl = buildExternalUrlForPath(target.externalBase, nextPath)
      if (target.externalUrl !== nextExtUrl) {
        target = { ...target, externalUrl: nextExtUrl }
        notifyState()
      }
    }
    // Before first launch has ever started, just store launchPathRef so the upcoming mount launches straight to nextPath
    if (launchedNonceRef.current < 0) {
      launchPathRef.current = nextPath
      return
    }
    if (target && target.online === false) {
      triggerFrameRebuild(nextPath)
      return
    }
    const origin = resolveTrustedProxyOrigin(target?.url)
    const frameWin = iframeRef.current?.contentWindow
    if (target && target.online !== false && target.url && origin) {
      if (
        frameWin &&
        frameReadyRef.current &&
        !pendingConfirmPathRef.current &&
        !pendingNavPathRef.current &&
        confirmedIframePathRef.current &&
        normalizeComparablePath(confirmedIframePathRef.current) === normalizeComparablePath(nextPath)
      ) {
        syncIframePrefs()
        return
      }
      const seq = ++navSeqRef.current
      confirmedIframePathRef.current = ''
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
        establishBridgeConnection()
      }
      armNavConfirmFallback(nextPath, seq)
      return
    }
    const seq = ++navSeqRef.current
    pendingNavPathRef.current = nextPath
    launchPathRef.current = nextPath
    armNavConfirmFallback(nextPath, seq)
  }

  const handleIframePayload = (msg: any) => {
    if (disposed || !msg || typeof msg !== 'object') return
    const isValidLine = (v: unknown) =>
      v === null || v === undefined || (typeof v === 'number' && Number.isInteger(v) && v > 0)
    const activeBridgeToken = typeof target?.bridgeToken === 'string' ? target.bridgeToken : ''
    if (activeBridgeToken && typeof msg.bridgeToken === 'string' && msg.bridgeToken !== activeBridgeToken) return
    if (msg.type === 'dsh-persona-auth-expired') {
      const now = Date.now()
      if (now - lastAuthReconnectAtRef.current >= 3000) {
        lastAuthReconnectAtRef.current = now
        triggerFrameRebuild()
      }
      return
    }
    if (msg.type === 'dsh-persona-draft-state') {
      const nextDraft = Boolean(msg.hasDraft || msg.hasAttachments)
      if (hasUnsentDraftRef.current !== nextDraft) {
        hasUnsentDraftRef.current = nextDraft
        notifyState()
      }
      return
    }
    if (msg.type === 'dsh-persona-hibernate-probe-reply') {
      const pid = typeof msg.probeId === 'number' ? msg.probeId : -1
      const pending = pendingHibernateProbes.get(pid)
      if (pending) {
        pendingHibernateProbes.delete(pid)
        if (pending.timer !== null) window.clearTimeout(pending.timer)
        pending.resolve({
          hasDraft: Boolean(msg.hasDraft || msg.hasAttachments),
          hasAttachments: Boolean(msg.hasAttachments),
          isGenerating: Boolean(msg.isGenerating),
        })
      }
      return
    }
    if (msg.type === 'dsh-persona-pong') {
      frameReadyRef.current = true
      const pongPath = normalizeClientSafePath(msg.path) || normalizeClientSafePath(msg.pathname) || ''
      if (pongPath) confirmedIframePathRef.current = pongPath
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
      if (readyPath) confirmedIframePathRef.current = readyPath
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
        confirmedIframePathRef.current = ''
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
      clearWakeProbeTimer()
      const fullPath = normalizeClientSafePath(msg.path) || safePathname
      confirmedIframePathRef.current = fullPath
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
      iframeRoute = fullPath
      const onNativeTab = isNativeTabRoute(route)
      if (!onNativeTab) {
        observedRoute = fullPath
        route = fullPath
      }
      if (target?.externalBase) {
        const nextExtUrl = buildExternalUrlForPath(target.externalBase, fullPath)
        if (target.externalUrl !== nextExtUrl) {
          target = { ...target, externalUrl: nextExtUrl }
        }
      }
      notifyState()
      // Never hijack persisted native tab routes (/__todos__, /__docs__, /__analytics__) or
      // steal left-sidebar DSH session selection while PersonaPage is unmounted in the background.
      if (!onNativeTab && (!isPersistentDomSupported || activeStage !== null)) {
        deps.notifyObservedRoute(fullPath)
      }
      return
    }
    if (msg.type !== 'dsh-persona-preview') return
    if (typeof msg.path !== 'string' || !msg.path.trim() || msg.path.length > 2048) return
    if (!isValidLine(msg.line) || !isValidLine(msg.endLine)) return
    if (msg.cwd !== undefined && (typeof msg.cwd !== 'string' || msg.cwd.length > 2048)) return
    const previewCb = activeStage?.onOpenPreviewFile
    if (typeof previewCb === 'function') {
      previewCb(msg.path, msg.line ?? null, msg.endLine ?? null, typeof msg.cwd === 'string' ? msg.cwd : '')
    }
  }

  const handleIframeLoad = () => {
    if (disposed) return
    const frameWin = iframeRef.current?.contentWindow
    const origin = resolveTrustedProxyOrigin(target?.url)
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
        if (!disposed && bridgeGenRef.current === expectedGen && !frameReadyRef.current) {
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
  }

  const probeAndReconnect = async (isOfflineConfirmRetry = false) => {
    if (disposed || hibernated) return
    if (activeStage === null) return
    if (launchedNonceRef.current < 0 || launchInFlightRef.current) return

    const now = Date.now()
    if (!isOfflineConfirmRetry) {
      if (now - lastWakeProbeAtRef.current < WAKE_PROBE_DEBOUNCE_MS) return
      lastWakeProbeAtRef.current = now
    }

    if (wakeControllerRef.current) {
      try {
        wakeControllerRef.current.abort()
      } catch {}
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
    wakeControllerRef.current = controller
    clearWakeOfflineConfirmTimer()

    const resumePath = observedRoute && !isNativeTabRoute(observedRoute)
      ? observedRoute
      : (iframeRoute || '/')

    try {
      const res = await fetch(LAUNCH_PATH, {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller?.signal,
      })
      if (!res.ok) {
        let errCode = ''
        try {
          const errBody = await res.json()
          if (typeof errBody?.code === 'string' && errBody.code.trim()) {
            errCode = errBody.code.trim()
          } else if (typeof errBody?.error === 'string' && errBody.error.trim()) {
            errCode = errBody.error.trim()
          }
        } catch {}
        if (disposed || launchInFlightRef.current) return
        // Never flash an already-online loaded target into offline state on a transient wake probe failure
        if (target && target.online !== false && target.url) {
          return
        }
        target = {
          url: target?.url || '',
          bridgeToken: target?.bridgeToken || '',
          externalUrl: target?.externalUrl || '',
          externalBase: target?.externalBase || '',
          online: false,
          upstreamBase: target?.upstreamBase || '',
          launchNonce: target?.launchNonce ?? -1,
          error: sanitizeLaunchError(res.status, errCode),
          errorStatus: res.status,
          errorKind: (res.status === 401 || res.status === 403) ? 'auth' : 'http',
        }
        syncHostLayout()
        notifyState()
        return
      }
      const data = await res.json()
      if (disposed || launchInFlightRef.current) return

      if (data?.online === false) {
        if (target && target.online !== false && target.url && !isOfflineConfirmRetry) {
          // Confirm once after 1.5s so wake-from-sleep jitter never flashes a healthy online target to offline
          wakeOfflineConfirmTimerRef.current = window.setTimeout(() => {
            wakeOfflineConfirmTimerRef.current = null
            if (!disposed && !launchInFlightRef.current) {
              void probeAndReconnect(true)
            }
          }, WAKE_OFFLINE_CONFIRM_MS)
          return
        }
        target = {
          url: target?.url || '',
          bridgeToken: target?.bridgeToken || '',
          externalUrl: target?.externalUrl || '',
          externalBase: target?.externalBase || data?.upstreamBase || data?.baseUrl || '',
          online: false,
          upstreamBase: data?.upstreamBase || data?.baseUrl || target?.upstreamBase || '',
          launchNonce: target?.launchNonce ?? -1,
          errorKind: 'offline',
        }
        syncHostLayout()
        notifyState()
        return
      }

      const nextOrigin = resolveTrustedProxyOrigin(data?.proxyOrigin || data?.url)
      const curTarget = target
      const curOrigin = resolveTrustedProxyOrigin(curTarget?.url)

      // Rebuild ONLY when previously offline, missing target/iframe, or proxyOrigin genuinely changed
      if (
        !curTarget ||
        curTarget.online === false ||
        !curTarget.url ||
        !curOrigin ||
        (nextOrigin && nextOrigin !== curOrigin)
      ) {
        triggerFrameRebuild(resumePath)
        return
      }

      const frameWin = iframeRef.current?.contentWindow
      if (!frameWin) {
        triggerFrameRebuild(resumePath)
        return
      }

      // Healthy iframe with unchanged proxyOrigin: if bridge is not ready yet, silently re-handshake without rebuilding!
      if (!frameReadyRef.current || !bridgePortRef.current) {
        establishBridgeConnection()
        syncIframePrefs()
        return
      }

      // Send non-destructive ping; if throttled / timed out, silently refresh MessageChannel bridge instead of rebuilding DOM
      const expectedFrameGen = frameGenRef.current
      clearWakeProbeTimer()
      wakeProbeTimerRef.current = window.setTimeout(() => {
        wakeProbeTimerRef.current = null
        if (!disposed && frameGenRef.current === expectedFrameGen) {
          frameReadyRef.current = false
          establishBridgeConnection()
        }
      }, WAKE_PING_TIMEOUT_MS)

      if (!postMessageToIframe({ type: 'dsh-persona-ping' })) {
        clearWakeProbeTimer()
        frameReadyRef.current = false
        establishBridgeConnection()
      }
    } catch (err: any) {
      if (err?.name === 'AbortError' || disposed || launchInFlightRef.current) return
      // Never flash an already-online loaded target into offline state on a transient wake probe failure
      if (target && target.online !== false && target.url) {
        return
      }
      if (!target) {
        target = {
          url: '',
          bridgeToken: '',
          externalUrl: '',
          externalBase: '',
          online: false,
          upstreamBase: '',
          launchNonce: -1,
          error: sanitizeLaunchError(null, err?.name === 'TimeoutError' ? 'timeout' : 'network-error'),
          errorStatus: null,
          errorKind: 'network',
        }
        notifyState()
      }
    }
  }

  const handleReload = () => {
    let reloadPath = iframeRoute
    const isNativeRoute = isNativeTabRoute(route)
    if (
      !isNativeRoute &&
      observedRoute &&
      observedRoute.startsWith('/') &&
      !isNativeTabRoute(observedRoute) &&
      observedRoute !== iframeRoute
    ) {
      reloadPath = observedRoute
      route = observedRoute
      iframeRoute = observedRoute
      saveRoute(observedRoute)
      notifyState()
    }
    triggerFrameRebuild(reloadPath)
  }

  const offRoute = deps.subscribeRoute((nextPath: string) => {
    if (disposed) return
    route = nextPath
    if (!isNativeTabRoute(nextPath)) {
      iframeRoute = nextPath
      observedRoute = nextPath
      notifyState()
      navigateIframe(nextPath)
    } else {
      pendingConfirmPathRef.current = ''
      pendingConfirmSeqRef.current = 0
      clearNavConfirmTimer()
      syncHostLayout()
      notifyState()
    }
  })

  const onWindowMessage = (ev: MessageEvent) => {
    if (disposed) return
    const frameWin = iframeRef.current?.contentWindow
    if (!frameWin || ev.source !== frameWin) return
    const expectedProxyOrigin = resolveTrustedProxyOrigin(target?.url)
    if (!expectedProxyOrigin || ev.origin !== expectedProxyOrigin) return
    const activeBridgeToken = typeof target?.bridgeToken === 'string' ? target.bridgeToken : ''
    if (activeBridgeToken && (!ev?.data || ev.data.bridgeToken !== activeBridgeToken)) return
    handleIframePayload(ev?.data)
  }

  const onWindowOnline = () => {
    if (activeStage === null || hibernated) return
    void probeAndReconnect(false)
  }

  const onDocumentVisibility = () => {
    if (disposed) return
    if (isDocumentHidden()) {
      disconnectStageObserver()
      if (shouldArmIdleHibernate()) {
        scheduleIdleHibernateCheck()
      }
      return
    }
    if (activeStage !== null) {
      if (!activeStage.isNativeRoute) {
        if (hibernated && hibernatedReason === 'idle') {
          wake()
          return
        }
        clearIdleHibernateTimer()
        if (isPersistentDomSupported) {
          observeStageElement(activeStage.stageEl, true)
          syncHostLayout()
        }
      }
      if (!hibernated) {
        void probeAndReconnect(false)
      }
    }
  }

  const onViewportChange = () => {
    syncHostLayout()
  }

  const bindViewportListeners = () => {
    if (!isPersistentDomSupported || viewportListenersBound || typeof window === 'undefined') return
    window.addEventListener('resize', onViewportChange)
    window.addEventListener('scroll', onViewportChange, true)
    viewportListenersBound = true
  }

  const unbindViewportListeners = () => {
    if (!viewportListenersBound || typeof window === 'undefined') return
    window.removeEventListener('resize', onViewportChange)
    window.removeEventListener('scroll', onViewportChange, true)
    viewportListenersBound = false
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('message', onWindowMessage)
    window.addEventListener('online', onWindowOnline)
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onDocumentVisibility)
  }

  return {
    isPersistentDomSupported,
    iframeRef,
    getSnapshot,
    subscribe(fn) {
      stateListeners.add(fn)
      return () => {
        stateListeners.delete(fn)
      }
    },
    ensureLaunched,
    navigateIframe,
    triggerFrameRebuild,
    hibernate,
    wake,
    setModalOverlayOpen(ownerId, open) {
      if (!ownerId) return
      const had = externalModalsOpen.has(ownerId)
      if (open) {
        externalModalsOpen.add(ownerId)
      } else {
        externalModalsOpen.delete(ownerId)
      }
      if (had !== open) {
        syncHostLayout()
      }
    },
    notifyHubOnline() {
      if (disposed || hibernated || launchInFlightRef.current) return
      if (activeStage === null || activeStage.isNativeRoute) return
      if (!target || target.online !== false) return
      if (isNonRetryableLaunchStatus(target.errorStatus)) return
      const now = Date.now()
      if (now - lastHubOnlineRecoverAtRef.current < HUB_ONLINE_RECOVER_COOLDOWN_MS) return
      lastHubOnlineRecoverAtRef.current = now
      triggerFrameRebuild()
    },
    notifyUpstreamConfigChanged() {
      if (disposed || hibernated || launchedNonceRef.current < 0) return
      triggerFrameRebuild()
    },
    handleReload,
    handleIframeLoad,
    syncPrefs(prefs) {
      let changed = false
      if (typeof prefs.hidePersonaPixel === 'boolean' && hidePersonaPixelRef.current !== prefs.hidePersonaPixel) {
        hidePersonaPixelRef.current = prefs.hidePersonaPixel
        changed = true
      }
      if (prefs.glassPreset !== undefined) {
        const nextGlass = normalizeClientGlassPreset(prefs.glassPreset)
        if (activeGlassPresetRef.current !== nextGlass) {
          activeGlassPresetRef.current = nextGlass
          changed = true
        }
      }
      if (typeof prefs.idleHibernateMinutes === 'number' && Number.isFinite(prefs.idleHibernateMinutes)) {
        const nextMins = Math.max(0, Math.min(240, Math.floor(prefs.idleHibernateMinutes)))
        if (idleHibernateMinutesRef.current !== nextMins) {
          idleHibernateMinutesRef.current = nextMins
          if (nextMins === 0) {
            clearIdleHibernateTimer()
          } else if (shouldArmIdleHibernate()) {
            scheduleIdleHibernateCheck(nextMins * 60_000)
          }
        }
      }
      if (changed) {
        syncIframePrefs()
      }
    },
    setTelemetry(nextTelemetry) {
      telemetry = nextTelemetry
    },
    savePreviewTabsSnapshot(tabs, activeTabId, opts = {}) {
      const cleanTabs = Array.isArray(tabs) ? tabs.filter((x) => x && !x.loading) : []
      const trimmed = trimPreviewTabsLru(cleanTabs, activeTabId, {
        maxTabs: MAX_PREVIEW_TABS,
        unloadInactive: true,
        unloadAll: opts?.unloadAll === true,
      })
      savedTabs = trimmed.tabs
      savedActiveTabId = trimmed.activeTabId
    },
    attachMount() {
      return nextMountToken++
    },
    updateStage(state) {
      if (disposed) return
      const wasDetached = activeStage === null
      activeStage = state
      if (isPersistentDomSupported) {
        bindViewportListeners()
      }
      if (wasDetached && !state.isNativeRoute) {
        if (hibernated) {
          wake()
        } else if (observedRoute && !isNativeTabRoute(observedRoute)) {
          if (deps.getActiveRoute() !== observedRoute) {
            deps.notifyObservedRoute(observedRoute)
          }
        }
      }
      if (!hibernated && !state.isNativeRoute && !isDocumentHidden()) {
        clearIdleHibernateTimer()
      } else if (shouldArmIdleHibernate()) {
        scheduleIdleHibernateCheck()
      }
      if (isPersistentDomSupported) {
        syncPersistentIframeDom()
        observeStageElement(state.stageEl, !state.isNativeRoute && !hibernated)
        syncHostLayout()
      }
    },
    detachMount(mountToken) {
      if (activeStage && activeStage.mountToken !== mountToken) {
        return
      }
      activeStage = null
      if (isPersistentDomSupported) {
        disconnectStageObserver()
        unbindViewportListeners()
        hideHostContainer()
        if (shouldArmIdleHibernate()) {
          scheduleIdleHibernateCheck()
        }
      } else {
        // In headless virtual-tree test environments without document.body, unmounting PersonaPage destroys the virtual iframe
        clearIdleHibernateTimer()
        clearLaunchRetryTimer()
        clearWakeProbeTimer()
        clearWakeOfflineConfirmTimer()
        clearNavConfirmTimer()
        clearHandshakeRetryTimer()
        closeBridgePort()
      }
    },
    syncHostLayout,
    dispose() {
      if (disposed) return
      disposed = true
      activeStage = null
      offRoute()
      clearIdleHibernateTimer()
      clearPendingHibernateProbes()
      clearLaunchRetryTimer()
      externalModalsOpen.clear()
      clearWakeProbeTimer()
      clearWakeOfflineConfirmTimer()
      clearNavConfirmTimer()
      clearHandshakeRetryTimer()
      closeBridgePort()
      disconnectStageObserver()
      unbindViewportListeners()
      if (launchControllerRef.current) {
        try {
          launchControllerRef.current.abort()
        } catch {}
        launchControllerRef.current = null
      }
      if (wakeControllerRef.current) {
        try {
          wakeControllerRef.current.abort()
        } catch {}
        wakeControllerRef.current = null
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('message', onWindowMessage)
        window.removeEventListener('online', onWindowOnline)
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onDocumentVisibility)
      }
      destroyPersistentIframeOnly()
      if (hostEl) {
        try {
          hostEl.remove()
        } catch {}
        hostEl = null
      }
      stateListeners.clear()
    },
  }
}
