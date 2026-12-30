import type { ClientRuntime } from '../runtime'
import {
  ARCHIVE_PATH,
  BUILTIN_ENGINE_META,
  DEFAULT_STALE_SESSION_ARCHIVE_DAYS,
  NS,
  SESSIONS_PATH,
  SIDEBAR_PAGE_SIZE,
  SIDEBAR_TASKS_DEFAULT_LIMIT,
  SOURCES,
} from '../constants'
import {
  buildSidebarActiveTasks,
  buildQuickChatSessions,
  folderName,
  formatDeliveryQuote,
  formatRelative,
  formatSourceLabel,
  isClientSessionStale,
  isSidebarNoiseSession,
  normalizeClientGlassPreset,
  readSavedSidebarMode,
  readSavedSource,
  resolveEngineStyle,
  saveSidebarMode,
  saveSource,
} from '../utils'
import { ArchiveStaleConfirm } from './ArchiveStaleConfirm'

export interface UnifiedWorkspacesProps {
  runtime: ClientRuntime
}

export function UnifiedWorkspaces({ runtime }: UnifiedWorkspacesProps) {
  const { ctx, nav, useAttention, refreshAttention, usePluginSettings, usePreviewGlassPreset, openExternalSession, promoteToPersonaTask, quoteDeliveryToDsh } = runtime
  const t = ctx.locale.bind(NS)
  const [sidebarMode, setSidebarMode] = React.useState(readSavedSidebarMode)
  const [source, setSource] = React.useState(readSavedSource)
  const [query, setQuery] = React.useState('')
  const [showArchived, setShowArchived] = React.useState(false)
  const [showHiddenNoise, setShowHiddenNoise] = React.useState(false)
  const [deliveriesOpen, setDeliveriesOpen] = React.useState(false)
  const [tasksExpanded, setTasksExpanded] = React.useState(false)
  const [dshList, setDshList] = React.useState(() => runtime.getDshSessions())
  const [extList, setExtList] = React.useState<any[]>([])
  const [extArchived, setExtArchived] = React.useState<any[]>([])
  const [enginesMeta, setEnginesMeta] = React.useState<any>(null)
  const [mainWorking, setMainWorking] = React.useState(false)
  const [offline, setOffline] = React.useState(false)
  const [selectedKey, setSelectedKey] = React.useState(() => runtime.getActiveKey())
  const [busyKey, setBusyKey] = React.useState('')
  const [toastMsg, setToastMsg] = React.useState('')
  const [visibleCount, setVisibleCount] = React.useState(SIDEBAR_PAGE_SIZE)
  const [archivePreview, setArchivePreview] = React.useState<any>(null)
  const toastTimerRef = React.useRef<number | null>(null)
  const mountedRef = React.useRef(true)
  const sessionsReqSeqRef = React.useRef(0)
  const sessionsAbortRef = React.useRef<AbortController | null>(null)
  const attention = useAttention(false)
  const settingsState = usePluginSettings(false)
  const previewGlass = usePreviewGlassPreset(false)
  const activeGlassPreset = normalizeClientGlassPreset(previewGlass || settingsState?.settings?.glassPreset)
  const staleArchiveDays = Number(settingsState?.settings?.staleSessionArchiveDays) || DEFAULT_STALE_SESSION_ARCHIVE_DAYS

  const changeSidebarMode = (next: 'dispatch' | 'workspaces') => {
    setSidebarMode(next)
    saveSidebarMode(next)
  }

  React.useEffect(() => {
    runtime.frameHost.setModalOverlayOpen('archive-stale-confirm', Boolean(archivePreview))
    return () => {
      runtime.frameHost.setModalOverlayOpen('archive-stale-confirm', false)
    }
  }, [runtime.frameHost, Boolean(archivePreview)])

  React.useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current)
        toastTimerRef.current = null
      }
      if (sessionsAbortRef.current) {
        try {
          sessionsAbortRef.current.abort()
        } catch {}
        sessionsAbortRef.current = null
      }
    }
  }, [])

  const showToast = React.useCallback((msg: string) => {
    setToastMsg(msg)
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null
      if (mountedRef.current) setToastMsg('')
    }, 3200)
  }, [])

  const changeSource = (next: string) => {
    setSource(next)
    saveSource(next)
  }

  React.useEffect(() => {
    const onDsh = (list: any) => setDshList(list)
    setDshList(runtime.getDshSessions())
    return runtime.subscribeDsh(onDsh)
  }, [])

  React.useEffect(() => {
    const onRoute = (_path: string, key: string) => setSelectedKey(key)
    return runtime.subscribeRoute(onRoute)
  }, [])

  const extListRef = React.useRef(extList)
  const extArchivedRef = React.useRef(extArchived)
  const attentionRef = React.useRef(attention)
  extListRef.current = extList
  extArchivedRef.current = extArchived
  attentionRef.current = attention

  React.useEffect(() => {
    const onObserved = (nextPath: string) => {
      if (!nextPath || typeof nextPath !== 'string') return
      const pathnameOnly = nextPath.split('?')[0]
      if (pathnameOnly === '/') {
        runtime.setActiveKey('persona:main')
        setSelectedKey('persona:main')
        return
      }
      if (pathnameOnly === '/j/new' || pathnameOnly === '/persona/new') {
        runtime.setActiveKey('persona:new')
        setSelectedKey('persona:new')
        return
      }
      const pool = [...extListRef.current, ...extArchivedRef.current]
      const matched = pool.find((item: any) => item.route === nextPath || item.route === pathnameOnly)
      if (matched) {
        runtime.setActiveKey(matched.key)
        runtime.setActiveCwd(matched.cwd || '')
        setSelectedKey(matched.key)
        return
      }
      const att = attentionRef.current
      const attTasks = Array.isArray(att?.activeTasks) ? att.activeTasks : []
      const attNeeds = Array.isArray(att?.needsYou) ? att.needsYou : []
      const matchedAtt = [...attNeeds, ...attTasks].find(
        (item: any) => item?.route === nextPath || item?.route === pathnameOnly || (item?.sessionRoute && (item.sessionRoute === nextPath || item.sessionRoute === pathnameOnly)),
      )
      if (matchedAtt) {
        runtime.setActiveKey(matchedAtt.id)
        if ('cwd' in matchedAtt && matchedAtt.cwd) runtime.setActiveCwd(matchedAtt.cwd)
        setSelectedKey(matchedAtt.id)
      }
    }
    return runtime.subscribeObservedRoute(onObserved)
  }, [])

  const [defaultMachineId, setDefaultMachineId] = React.useState('')

  const mapExt = (s: any, archived: boolean, fallbackMachineId = '') => {
    const machineId = s.machineId || fallbackMachineId || ''
    return {
      key: `${s.source}:${machineId}:${s.id}`,
      id: s.id,
      machineId,
      source: s.source,
      assistant: Boolean(s.assistant),
      ...(typeof s.origin === 'string' && s.origin.trim() ? { origin: s.origin.trim() } : {}),
      isSubagent: Boolean(s.isSubagent),
      foldedUnder: typeof s.foldedUnder === 'string' ? s.foldedUnder : '',
      internalAssistant: Boolean(s.internalAssistant),
      parentRoute: s.parentRoute,
      title: s.title,
      cwd: s.cwd || '',
      workspace: s.workspace || folderName(s.cwd || '', t('ws.ungrouped')),
      status: s.status || 'done',
      updatedAt: Number(s.updatedAt) || 0,
      route: s.route,
      archived: Boolean(archived || s.archived),
      canArchive: s.canArchive !== false,
    }
  }

  const loadExternal = React.useCallback(async (opts: { includeArchived?: boolean } = {}) => {
    const includeArchived = opts?.includeArchived === true
    const seq = ++sessionsReqSeqRef.current
    if (sessionsAbortRef.current) {
      try {
        sessionsAbortRef.current.abort()
      } catch {}
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
    sessionsAbortRef.current = controller
    try {
      const url = includeArchived ? `${SESSIONS_PATH}?includeArchived=1` : SESSIONS_PATH
      const res = await fetch(url, {
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller?.signal,
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      if (!mountedRef.current || seq !== sessionsReqSeqRef.current) return
      const serverMachineId = typeof data?.machineId === 'string' ? data.machineId : ''
      if (serverMachineId) setDefaultMachineId(serverMachineId)
      const items = Array.isArray(data?.sessions) ? data.sessions.map((s: any) => mapExt(s, false, serverMachineId)) : []
      setExtList(items)
      if (data?.enginesMeta && typeof data.enginesMeta === 'object') {
        setEnginesMeta(data.enginesMeta)
      }
      if (includeArchived || data?.archivedLoaded === true) {
        const archItems = Array.isArray(data?.archivedSessions) ? data.archivedSessions.map((s: any) => mapExt(s, true, serverMachineId)) : []
        setExtArchived(archItems)
      }
      setMainWorking(Boolean(data?.mainWorking))
      setOffline(Boolean(data?.error))
    } catch (err: any) {
      if (err?.name === 'AbortError' || !mountedRef.current || seq !== sessionsReqSeqRef.current) return
      setOffline(true)
    }
  }, [])

  const hasWorkingExternal = mainWorking || extList.some(item => item.status === 'working')

  React.useEffect(() => {
    const intervalMs = hasWorkingExternal ? 5_000 : 20_000
    let timer: number | null = null
    const isHidden = () =>
      typeof document !== 'undefined' && (document.hidden === true || document.visibilityState === 'hidden')
    const startPolling = () => {
      if (timer !== null) return
      timer = window.setInterval(() => {
        if (isHidden()) return
        void loadExternal({ includeArchived: showArchived })
      }, intervalMs)
    }
    const stopPolling = () => {
      if (timer !== null) {
        window.clearInterval(timer)
        timer = null
      }
    }
    const onVisibility = () => {
      if (isHidden()) {
        stopPolling()
      } else {
        void loadExternal({ includeArchived: showArchived })
        startPolling()
      }
    }
    const onOnline = () => {
      void loadExternal({ includeArchived: showArchived })
      startPolling()
    }
    if (!isHidden()) {
      void loadExternal({ includeArchived: showArchived })
      startPolling()
    }
    window.addEventListener('online', onOnline)
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility)
    }
    return () => {
      stopPolling()
      window.removeEventListener('online', onOnline)
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility)
      }
    }
  }, [loadExternal, hasWorkingExternal, showArchived])

  const visibleSources = React.useMemo(() => {
    const list: Array<{ id: string; labelKey?: string; label?: string }> = [SOURCES[0], SOURCES[1]]
    const seen = new Set<string>(['all', 'dsh'])
    const presentIds = new Set<string>()
    for (const item of extList) {
      if (item?.source) presentIds.add(item.source)
    }
    for (const item of extArchived) {
      if (item?.source) presentIds.add(item.source)
    }
    const preferredOrder = ['agy', 'codex', 'pi', 'omp', 'cursor', 'trae']
    for (const id of preferredOrder) {
      if (presentIds.has(id) && !seen.has(id)) {
        seen.add(id)
        const staticEntry = SOURCES.find((s) => s.id === id)
        list.push(staticEntry || { id, label: formatSourceLabel(id, enginesMeta) })
      }
    }
    for (const id of presentIds) {
      if (!seen.has(id)) {
        seen.add(id)
        list.push({ id, label: formatSourceLabel(id, enginesMeta) })
      }
    }
    return list
  }, [extList, extArchived, enginesMeta])
  const effectiveSource = visibleSources.some(s => s.id === source) ? source : 'all'

  const archivedCount = React.useMemo(() => {
    const dshArchCount = dshList.filter(item => item.archived === true).length
    return dshArchCount + extArchived.length
  }, [dshList, extArchived])

  const staleExtCount = React.useMemo(() => {
    const now = Date.now()
    return extList.filter((item) => isClientSessionStale(item, staleArchiveDays, now)).length
  }, [extList, staleArchiveDays])

  const hiddenNoiseCount = React.useMemo(() => {
    if (showArchived) return 0
    return extList.filter((item) => isSidebarNoiseSession(item)).length
  }, [extList, showArchived])

  // Merge all sources into ONE clean reverse-chronological timeline (active or archived)
  const merged = React.useMemo(() => {
    const combined: any[] = []
    if (effectiveSource === 'all' || effectiveSource === 'dsh') {
      for (const item of dshList) {
        if (Boolean(item.archived) !== showArchived) continue
        combined.push(item)
      }
    }
    if (effectiveSource === 'all' || effectiveSource !== 'dsh') {
      const pool = showArchived ? extArchived : extList
      for (const item of pool) {
        if (effectiveSource !== 'all' && item.source !== effectiveSource) continue
        if (!showArchived && !showHiddenNoise && isSidebarNoiseSession(item)) continue
        combined.push(item)
      }
    }
    const q = query.trim().toLowerCase()
    const filtered = q
      ? combined.filter(
          (item) =>
            item.title.toLowerCase().includes(q) ||
            item.workspace.toLowerCase().includes(q) ||
            item.source.includes(q),
        )
      : combined
    filtered.sort((a, b) => {
      if (!showArchived) {
        const aLive = a.status === 'working' ? 1 : 0
        const bLive = b.status === 'working' ? 1 : 0
        if (aLive !== bLive) return bLive - aLive
      }
      return (b.updatedAt || 0) - (a.updatedAt || 0)
    })
    return filtered
  }, [dshList, extList, extArchived, effectiveSource, query, showArchived, showHiddenNoise])

  React.useEffect(() => {
    setVisibleCount(SIDEBAR_PAGE_SIZE)
  }, [effectiveSource, query, showArchived])

  const visibleItems = React.useMemo(
    () => merged.slice(0, visibleCount),
    [merged, visibleCount],
  )
  const remainingCount = Math.max(0, merged.length - visibleItems.length)

  const handleOpen = (item: any) => {
    if (item.source === 'dsh') {
      setSelectedKey(item.key)
      runtime.setActiveKey(item.key)
      nav.openDshSession(item.id)
    } else {
      openExternalSession(item.route, item.key, item.cwd || '')
    }
  }

  const handleToggleArchive = async (ev: any, item: any) => {
    ev.stopPropagation()
    ev.preventDefault()
    if (busyKey) return
    const nextArchived = !item.archived
    setBusyKey(item.key)
    try {
      if (item.source === 'dsh') {
        const res = nextArchived
          ? await nav.archiveDshSession(item.id, false)
          : await nav.unarchiveDshSession(item.id)
        if (!res?.ok) showToast(res?.error || t('ws.actionFailed'))
      } else {
        const res = await fetch(ARCHIVE_PATH, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            machineId: item.machineId || defaultMachineId || '',
            sessionId: item.id,
            archived: nextArchived,
            assistant: Boolean(item.assistant),
          }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok || !data?.ok) {
          showToast(data?.error || t('ws.archiveHttpError').replace('{status}', String(res.status)))
        } else {
          await loadExternal({ includeArchived: true })
        }
      }
    } catch {
      showToast(t('ws.archiveRequestFailed'))
    } finally {
      setBusyKey('')
    }
  }

  const executeArchiveStale = async () => {
    const usedDays = Number(archivePreview?.days) || staleArchiveDays
    setArchivePreview(null)
    setBusyKey('archive-stale')
    try {
      const res = await fetch(ARCHIVE_PATH, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'archiveStale', days: usedDays }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data?.ok) {
        showToast(data?.error || t('ws.archiveHttpError').replace('{status}', String(res.status)))
      } else if (Number(data.archivedCount) > 0) {
        showToast(
          t('ws.archiveStaleDone')
            .replace('{archived}', String(data.archivedCount))
            .replace('{days}', String(data.days || usedDays)),
        )
        await loadExternal({ includeArchived: true })
        void refreshAttention({ fresh: true })
      } else {
        showToast(t('ws.archiveStaleEmpty').replace('{days}', String(data.days || usedDays)))
      }
    } catch {
      showToast(t('ws.archiveRequestFailed'))
    } finally {
      setBusyKey('')
    }
  }

  const handleArchiveStaleSessions = async () => {
    if (busyKey || offline) return
    setBusyKey('archive-stale')
    try {
      const res = await fetch(ARCHIVE_PATH, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'archiveStale',
          days: staleArchiveDays,
          dryRun: true,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data?.ok) {
        showToast(data?.error || t('ws.archiveHttpError').replace('{status}', String(res.status)))
      } else {
        const usedDays = Number(data.days) || staleArchiveDays
        const matched = Number(data.matchedCount) || 0
        if (matched > 0) setArchivePreview({ ...data, days: usedDays })
        else showToast(t('ws.archiveStaleEmpty').replace('{days}', String(usedDays)))
      }
    } catch {
      showToast(t('ws.archiveRequestFailed'))
    } finally {
      setBusyKey('')
    }
  }

  const handleNewDsh = () => {
    nav.startDshSession()
  }

  const handleNewPersonaTask = () => {
    if (offline) return
    openExternalSession('/j/new', 'persona:new')
  }

  const handlePromoteDsh = async (ev: any, item: any) => {
    ev.stopPropagation()
    ev.preventDefault()
    if (busyKey) return
    setBusyKey(`promote:${item.key}`)
    try {
      const res = await promoteToPersonaTask({
        sessionId: item.id,
        title: item.title,
        cwd: item.cwd || '',
      }, t)
      showToast(res.message)
    } finally {
      setBusyKey('')
    }
  }

  const handleQuoteDelivery = async (ev: any, item: any) => {
    ev.stopPropagation()
    ev.preventDefault()
    const res = await quoteDeliveryToDsh(item, t)
    showToast(res.message)
  }

  const qLower = query.trim().toLowerCase()
  const matchesQuery = (titleStr: unknown, subStr = '') => {
    if (!qLower) return true
    return String(titleStr || '').toLowerCase().includes(qLower) || String(subStr || '').toLowerCase().includes(qLower)
  }

  const attHealth = attention?.health || null
  const attNeedsYou = React.useMemo(() => {
    const list = Array.isArray(attention?.needsYou) ? attention.needsYou : []
    return list.filter((it: any) => matchesQuery(it.title, `${it.project || ''} ${it.summary || ''}`))
  }, [attention?.needsYou, qLower])

  const attActiveTasks = React.useMemo(
    () => buildSidebarActiveTasks(attention?.activeTasks, extList, query),
    [attention?.activeTasks, extList, query],
  )

  const visibleSidebarTasks = React.useMemo(
    () => (tasksExpanded ? attActiveTasks : attActiveTasks.slice(0, SIDEBAR_TASKS_DEFAULT_LIMIT)),
    [attActiveTasks, tasksExpanded],
  )
  const hiddenSidebarTasksCount = Math.max(0, attActiveTasks.length - SIDEBAR_TASKS_DEFAULT_LIMIT)

  const attDeliveries = React.useMemo(() => {
    const list = Array.isArray(attention?.recentDeliveries) ? attention.recentDeliveries : []
    return list.filter((it: any) => matchesQuery(it.title, `${it.project || ''} ${it.summary || ''}`))
  }, [attention?.recentDeliveries, qLower])

  const activeDshQuick = React.useMemo(
    () => buildQuickChatSessions(dshList, extList, attActiveTasks, query),
    [dshList, extList, attActiveTasks, query],
  )

  const visibleQuickDsh = React.useMemo(
    () => activeDshQuick.slice(0, visibleCount),
    [activeDshQuick, visibleCount],
  )
  const remainingQuickCount = Math.max(0, activeDshQuick.length - visibleQuickDsh.length)

  const workspaceGroups = React.useMemo(() => {
    const map = new Map()
    for (const item of merged) {
      const folder = item.workspace || t('ws.ungrouped')
      if (!map.has(folder)) map.set(folder, [])
      map.get(folder).push(item)
    }
    return Array.from(map.entries())
  }, [merged, t])

  const heroState = attHealth?.online
    ? 'online'
    : (attention?.stale ? 'stale' : (offline ? 'offline' : 'online'))
  const heroStatusText = heroState === 'online'
    ? t('att.heroOnline')
    : (heroState === 'stale' ? t('att.heroStale') : t('att.heroOffline'))
  const effectiveMainWorking = Boolean(mainWorking || attention?.mainWorking)

  const kindLabel = (kind: string) => {
    if (kind === 'interaction') return t('att.kindInteraction')
    if (kind === 'inbox') return t('att.kindInbox')
    return t('att.kindTodo')
  }

  const taskStatusLabel = (st: string) => {
    if (st === 'working') return t('att.statusWorking')
    if (st === 'waiting') return t('att.statusWaiting')
    return t('att.statusOpen')
  }

  const renderSessionRow = (item: any, showPromote = false) =>
    h(
      'div',
      { key: item.key, className: 'dsh-unified-ws-row-wrap' },
      h(
        'button',
        {
          type: 'button',
          className: 'dsh-unified-ws-row',
          'data-active': selectedKey === item.key ? 'true' : 'false',
          'data-offline': item.status === 'offline' ? 'true' : 'false',
          title: `${item.title}\n${item.cwd || item.workspace}`,
          onClick: () => handleOpen(item),
        },
        item.status === 'working' && h('span', { className: 'dsh-unified-ws-spinner', 'aria-hidden': 'true' }),
        h('span', { className: 'dsh-unified-ws-badge', 'data-source': item.source, style: resolveEngineStyle(item.source, enginesMeta) }, formatSourceLabel(item.source, enginesMeta)),
        h(
          'div',
          { className: 'dsh-unified-ws-row-main' },
          h('span', { className: 'dsh-unified-ws-row-title' }, item.title),
          h('span', { className: 'dsh-unified-ws-row-sub' }, item.workspace),
        ),
        h('span', { className: 'dsh-unified-ws-row-time' }, formatRelative(item.updatedAt, t)),
      ),
      item.parentRoute && h('button', {
        type: 'button', className: 'dsh-home-quotas-manage-btn',
        title: t('hub.parent'), 'aria-label': t('hub.parent'),
        onClick: () => openExternalSession(item.parentRoute),
      }, '↰'),
      ((showPromote && item.source === 'dsh') || item.canArchive) &&
        h(
          'div',
          { className: 'dsh-unified-ws-row-actions' },
          showPromote && item.source === 'dsh' &&
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-unified-ws-row-actbtn',
                'data-tone': 'promote',
                disabled: busyKey === `promote:${item.key}`,
                title: t('att.promote'),
                'aria-label': t('att.promote'),
                onClick: (ev) => void handlePromoteDsh(ev, item),
              },
              '↗',
            ),
          item.canArchive &&
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-unified-ws-row-actbtn',
                disabled: busyKey === item.key,
                title: item.archived ? t('ws.unarchive') : t('ws.archive'),
                'aria-label': item.archived ? t('ws.unarchive') : t('ws.archive'),
                onClick: (ev) => void handleToggleArchive(ev, item),
              },
              item.archived ? '↩' : '▤',
            ),
        ),
    )

  return h(
    'div',
    { className: 'dsh-unified-ws', 'data-glass-preset': activeGlassPreset },
    h(
      'div',
      { className: 'dsh-att-mode-tabs', role: 'tablist' },
      h(
        'button',
        {
          type: 'button',
          className: 'dsh-att-mode-btn',
          'aria-pressed': sidebarMode === 'dispatch',
          onClick: () => changeSidebarMode('dispatch'),
        },
        t('att.modeDispatch'),
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'dsh-att-mode-btn',
          'aria-pressed': sidebarMode === 'workspaces',
          onClick: () => changeSidebarMode('workspaces'),
        },
        t('att.modeWorkspaces'),
      ),
    ),
    h('input', {
      type: 'search',
      className: 'dsh-unified-ws-search',
      value: query,
      placeholder: t('ws.searchPlaceholder'),
      onChange: (e) => setQuery(e.target.value),
    }),
    h(
      'div',
      { className: 'dsh-unified-ws-head' },
      h(
        'span',
        null,
        showArchived
          ? `${t('ws.archivedHeading')} (${merged.length})`
          : (sidebarMode === 'workspaces' ? `${t('att.modeWorkspaces')} (${merged.length})` : t('att.heroTitle')),
      ),
      h(
        'div',
        { className: 'dsh-unified-ws-actions' },
        !offline &&
          staleExtCount > 0 &&
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-unified-ws-iconbtn',
              'data-action': 'archive-stale-sessions',
              disabled: busyKey === 'archive-stale',
              onClick: () => void handleArchiveStaleSessions(),
              title: t('ws.archiveStaleBtn')
                .replace('{days}', String(staleArchiveDays))
                .replace('{count}', String(staleExtCount)),
              'aria-label': t('ws.archiveStaleBtn')
                .replace('{days}', String(staleArchiveDays))
                .replace('{count}', String(staleExtCount)),
            },
            '⌫',
            h('span', { className: 'dsh-unified-ws-archcount' }, String(staleExtCount)),
          ),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-unified-ws-iconbtn',
            'aria-pressed': showArchived,
            onClick: () => setShowArchived(v => !v),
            title: showArchived ? t('ws.backActive') : t('ws.toggleArchived'),
          },
          '▤',
          archivedCount > 0 && h('span', { className: 'dsh-unified-ws-archcount' }, String(archivedCount)),
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-unified-ws-iconbtn',
            onClick: handleNewDsh,
            title: t('action.newDshChat'),
            'aria-label': t('action.newDshChat'),
          },
          '+',
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-unified-ws-iconbtn dsh-unified-ws-persona-btn',
            disabled: offline,
            onClick: handleNewPersonaTask,
            title: t('action.newPersonaTask'),
            'aria-label': t('action.newPersonaTask'),
          },
          '✦',
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-unified-ws-iconbtn',
            onClick: () => {
              void loadExternal({ includeArchived: showArchived })
              void refreshAttention({ fresh: true })
            },
            title: t('action.reload'),
          },
          '↻',
        ),
      ),
    ),
    toastMsg && h('div', { className: 'dsh-unified-ws-toast', role: 'alert' }, toastMsg),
    h(ArchiveStaleConfirm, {
      open: Boolean(archivePreview),
      days: Number(archivePreview?.days) || staleArchiveDays,
      preview: archivePreview,
      glassPreset: activeGlassPreset,
      t,
      onCancel: () => setArchivePreview(null),
      onConfirm: () => void executeArchiveStale(),
    }),
    showArchived
      ? h(
          React.Fragment,
          null,
          visibleSources.length > 2 &&
            h(
              'div',
              {
                className: 'dsh-unified-ws-filter',
                role: 'group',
                'aria-label': t('ws.sourceFilter'),
                style: { gridTemplateColumns: `repeat(${visibleSources.length}, minmax(0, 1fr))` },
              },
              visibleSources.map(item =>
                h(
                  'button',
                  {
                    key: item.id,
                    type: 'button',
                    className: 'dsh-unified-ws-pill',
                    'aria-pressed': effectiveSource === item.id,
                    onClick: () => changeSource(item.id),
                  },
                  item.label || (item.labelKey ? t(item.labelKey) : item.id),
                ),
              ),
            ),
          h(
            'div',
            { className: 'dsh-unified-ws-scroll' },
            merged.length === 0
              ? h('div', { className: 'dsh-unified-ws-empty' }, t('ws.emptyArchived'))
              : h(
                  React.Fragment,
                  null,
                  visibleItems.map(item => renderSessionRow(item, false)),
                  remainingCount > 0 &&
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'dsh-unified-ws-loadmore',
                        onClick: () => setVisibleCount(c => c + SIDEBAR_PAGE_SIZE),
                      },
                      t('ws.loadMore').replace('{remaining}', String(remainingCount)),
                    ),
                ),
          ),
        )
      : sidebarMode === 'workspaces'
        ? h(
            React.Fragment,
            null,
            visibleSources.length > 2 &&
              h(
                'div',
                {
                  className: 'dsh-unified-ws-filter',
                  role: 'group',
                  'aria-label': t('ws.sourceFilter'),
                  style: { gridTemplateColumns: `repeat(${visibleSources.length}, minmax(0, 1fr))` },
                },
                visibleSources.map(item =>
                  h(
                    'button',
                    {
                      key: item.id,
                      type: 'button',
                      className: 'dsh-unified-ws-pill',
                      'aria-pressed': effectiveSource === item.id,
                      onClick: () => changeSource(item.id),
                    },
                    item.label || (item.labelKey ? t(item.labelKey) : item.id),
                  ),
                ),
              ),
            h(
              'div',
              { className: 'dsh-unified-ws-scroll' },
              workspaceGroups.length === 0
                ? h('div', { className: 'dsh-unified-ws-empty' }, t('att.workspacesEmpty'))
                : workspaceGroups.map(([folder, items]) =>
                    h(
                      'div',
                      { key: folder, className: 'dsh-att-ws-group' },
                      h(
                        'div',
                        { className: 'dsh-att-ws-folder' },
                        h('span', null, folder),
                        h('span', { className: 'dsh-att-sec-badge' }, String(items.length)),
                      ),
                      items.map((item: any) => renderSessionRow(item, item.source === 'dsh')),
                    ),
                  ),
              hiddenNoiseCount > 0 &&
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-att-expand-btn',
                    'data-action': 'toggle-hidden-noise',
                    'aria-expanded': showHiddenNoise,
                    onClick: () => setShowHiddenNoise((v) => !v),
                  },
                  showHiddenNoise
                    ? t('ws.hiddenNoiseHide')
                    : t('ws.hiddenNoiseToggle').replace('{n}', String(hiddenNoiseCount)),
                ),
            ),
          )
        : h(
            'div',
            { className: 'dsh-unified-ws-scroll' },
            // 1) Persona Command Header Card
            h(
              'div',
              { className: 'dsh-att-hero', 'data-state': heroState },
              h(
                'div',
                { className: 'dsh-att-hero-top' },
                h(
                  'span',
                  { className: 'dsh-att-hero-brand' },
                  h('span', { className: 'dsh-att-dot', 'data-state': heroState }),
                  h('span', null, t('att.heroTitle')),
                ),
                h('span', { className: 'dsh-att-hero-status' }, heroStatusText),
              ),
              h(
                'div',
                { className: 'dsh-att-hero-stats' },
                h(
                  'div',
                  { className: 'dsh-att-hero-chips' },
                  h(
                    'span',
                    { className: 'dsh-att-chip' },
                    t('att.heroActive').replace('{n}', String(attActiveTasks.length)),
                  ),
                  h(
                    'span',
                    { className: 'dsh-att-chip', 'data-alert': attNeedsYou.length > 0 ? 'true' : 'false' },
                    t('att.heroNeeds').replace('{n}', String(attNeedsYou.length)),
                  ),
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-att-hero-btn',
                    'data-active': selectedKey === 'persona:main' ? 'true' : 'false',
                    onClick: () => openExternalSession('/', 'persona:main'),
                  },
                  effectiveMainWorking && h('span', { className: 'dsh-unified-ws-spinner', 'aria-hidden': 'true' }),
                  t('att.heroEnterMain'),
                ),
              ),
            ),
            // 2) Needs You (pinned & highlighted when > 0)
            attNeedsYou.length > 0 &&
              h(
                'div',
                { className: 'dsh-att-section', 'data-section': 'needs-you' },
                h(
                  'div',
                  { className: 'dsh-att-sec-head' },
                  h('span', null, t('att.secNeeds')),
                  h('span', { className: 'dsh-att-sec-badge', 'data-alert': 'true' }, String(attNeedsYou.length)),
                ),
                attNeedsYou.map((item: any) =>
                  h(
                    'button',
                    {
                      key: item.id,
                      type: 'button',
                      className: 'dsh-unified-ws-row dsh-att-needs-row',
                      'data-active': selectedKey === item.id ? 'true' : 'false',
                      title: `${item.title}\n${item.summary || ''}`,
                      onClick: () => openExternalSession(item.route, item.id),
                    },
                    h('span', { className: 'dsh-unified-ws-badge', 'data-source': 'persona' }, kindLabel(item.kind)),
                    h(
                      'div',
                      { className: 'dsh-unified-ws-row-main' },
                      h('span', { className: 'dsh-unified-ws-row-title' }, item.title),
                      (item.summary || item.project) &&
                        h('span', { className: 'dsh-unified-ws-row-sub' }, item.summary || item.project),
                    ),
                    item.updatedAt > 0 &&
                      h('span', { className: 'dsh-unified-ws-row-time' }, formatRelative(item.updatedAt, t)),
                  ),
                ),
              ),
            // 3) Long Tasks · In Progress
            h(
              'div',
              { className: 'dsh-att-section', 'data-section': 'active-tasks' },
              h(
                'div',
                { className: 'dsh-att-sec-head' },
                h('span', null, t('att.secTasks')),
                h('span', { className: 'dsh-att-sec-badge' }, String(attActiveTasks.length)),
              ),
              offline && h('div', { className: 'dsh-unified-ws-notice' }, t('ws.offline')),
              attActiveTasks.length === 0
                ? h('div', { className: 'dsh-unified-ws-empty' }, t('att.emptyTasks'))
                : h(
                    React.Fragment,
                    null,
                    visibleSidebarTasks.map((task) =>
                      h(
                        'button',
                        {
                          key: task.id,
                          type: 'button',
                          className: 'dsh-unified-ws-row',
                          'data-active': selectedKey === task.id ? 'true' : 'false',
                          'data-status': task.status,
                          title: `${task.title}\n${task.project || task.cwd || ''}`,
                          onClick: () => openExternalSession(task.route, task.id, task.cwd || ''),
                        },
                        task.status === 'working' &&
                          h('span', { className: 'dsh-unified-ws-spinner', 'aria-hidden': 'true' }),
                        h('span', { className: 'dsh-unified-ws-badge', 'data-source': task.source || 'persona' }, formatSourceLabel(task.source || 'persona')),
                        h(
                          'div',
                          { className: 'dsh-unified-ws-row-main' },
                          h('span', { className: 'dsh-unified-ws-row-title' }, task.title),
                          h(
                            'span',
                            { className: 'dsh-unified-ws-row-sub' },
                            [task.project, taskStatusLabel(task.status), task.stage].filter(Boolean).join(' · '),
                          ),
                          typeof task.progress === 'number' &&
                            h(
                              'div',
                              { className: 'dsh-att-progress' },
                              h('div', { className: 'dsh-att-progress-fill', style: { width: `${task.progress}%` } }),
                            ),
                        ),
                        task.updatedAt > 0 &&
                          h('span', { className: 'dsh-unified-ws-row-time' }, formatRelative(task.updatedAt, t)),
                      ),
                    ),
                    hiddenSidebarTasksCount > 0 &&
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'dsh-att-expand-btn',
                          'data-action': 'toggle-sidebar-tasks',
                          'aria-expanded': tasksExpanded,
                          onClick: () => setTasksExpanded(v => !v),
                        },
                        tasksExpanded
                          ? t('att.collapseTasks')
                          : t('att.expandMoreTasks').replace('{n}', String(hiddenSidebarTasksCount)),
                      ),
                  ),
            ),
            // 4) Quick Chat · Today (DSH Local Sessions)
            h(
              'div',
              { className: 'dsh-att-section', 'data-section': 'quick-chat' },
              h(
                'div',
                { className: 'dsh-att-sec-head' },
                h('span', null, t('att.secQuick')),
                h('span', { className: 'dsh-att-sec-badge' }, String(activeDshQuick.length)),
              ),
              activeDshQuick.length === 0
                ? h('div', { className: 'dsh-unified-ws-empty' }, t('att.emptyQuick'))
                : h(
                    React.Fragment,
                    null,
                    visibleQuickDsh.map(item => renderSessionRow(item, true)),
                    remainingQuickCount > 0 &&
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'dsh-unified-ws-loadmore',
                          onClick: () => setVisibleCount(c => c + SIDEBAR_PAGE_SIZE),
                        },
                        t('ws.loadMore').replace('{remaining}', String(remainingQuickCount)),
                      ),
                  ),
            ),
            // 5) Recent Deliveries (Collapsible)
            h(
              'div',
              { className: 'dsh-att-section', 'data-section': 'recent-deliveries' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-att-sec-head-btn',
                  'aria-expanded': deliveriesOpen,
                  onClick: () => setDeliveriesOpen(v => !v),
                },
                h('span', null, `${deliveriesOpen ? '▾' : '▸'} ${t('att.secDeliveries')}`),
                h('span', { className: 'dsh-att-sec-badge' }, String(attDeliveries.length)),
              ),
              deliveriesOpen &&
                (attDeliveries.length === 0
                  ? h('div', { className: 'dsh-unified-ws-empty' }, t('att.emptyDeliveries'))
                  : attDeliveries.map((deliv: any) =>
                      h(
                        'div',
                        { key: deliv.id, className: 'dsh-unified-ws-row-wrap' },
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'dsh-unified-ws-row',
                            title: `${deliv.title}\n${deliv.summary || ''}`,
                            onClick: () => openExternalSession(deliv.route, deliv.id),
                          },
                          h(
                            'div',
                            { className: 'dsh-unified-ws-row-main' },
                            h('span', { className: 'dsh-unified-ws-row-title' }, deliv.title),
                            (deliv.summary || deliv.project) &&
                              h('span', { className: 'dsh-unified-ws-row-sub' }, deliv.summary || deliv.project),
                          ),
                          deliv.doneAt > 0 &&
                            h('span', { className: 'dsh-unified-ws-row-time' }, formatRelative(deliv.doneAt, t)),
                        ),
                        h(
                          'div',
                          { className: 'dsh-unified-ws-row-actions' },
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'dsh-unified-ws-row-actbtn',
                              title: t('att.insertToDsh'),
                              'aria-label': t('att.insertToDsh'),
                              onClick: (ev) => void handleQuoteDelivery(ev, deliv),
                            },
                            '↩',
                          ),
                        ),
                      ),
                    )),
            ),
          ),
  )
}

