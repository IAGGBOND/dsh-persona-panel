import type {
  ProjectedTodoItem,
  TodoCompletedGroup,
  TodoDueGroup,
  TodoProjectGroup,
  TodoProjectionSnapshot,
} from '../shared/types'
import type { TranslateFn } from './globals'
import { TODOS_PATH } from './constants'

export interface TodoUndoRecord {
  opId: number
  kind: 'toggle' | 'snooze'
  todoId: string
  title: string
  prevDone?: boolean
  prevDueAt?: string
  prevDueDate?: string
  message: string
}

export interface TodoBannerState {
  text: string
  tone: 'info' | 'error'
}

export function detectClientTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (typeof tz === 'string' && tz.trim()) return tz.trim()
  } catch {}
  return 'UTC'
}

function addCalendarDays(dateKey: string, deltaDays: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return ''
  const [y, m, d] = dateKey.split('-').map(Number)
  const shifted = new Date(Date.UTC(y, m - 1, d + Math.trunc(deltaDays)))
  const yy = String(shifted.getUTCFullYear()).padStart(4, '0')
  const mm = String(shifted.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(shifted.getUTCDate()).padStart(2, '0')
  return `${yy}-${mm}-${dd}`
}

function recomputeSnapshotCounts(
  base: TodoProjectionSnapshot,
  needsYouItems: ProjectedTodoItem[],
  dueGroups: TodoDueGroup[],
  projectGroups: TodoProjectGroup[],
  completedGroups: TodoCompletedGroup[],
): TodoProjectionSnapshot {
  let dueScheduled = 0
  let overdue = 0
  for (const item of needsYouItems) {
    if (item.isOverdue) overdue += 1
  }
  for (const grp of dueGroups) {
    dueScheduled += grp.items.length
    for (const item of grp.items) {
      if (item.isOverdue) overdue += 1
    }
  }
  let unscheduled = 0
  for (const grp of projectGroups) {
    unscheduled += grp.items.length
  }
  let completedTotal = 0
  let completedToday = 0
  for (const grp of completedGroups) {
    completedTotal += grp.items.length
    if (grp.isToday || grp.dateKey === base.todayDateKey) {
      completedToday += grp.items.length
    }
  }
  const totalOpen = needsYouItems.length + dueScheduled + unscheduled
  return {
    ...base,
    needsYouItems,
    dueGroups,
    projectGroups,
    completedGroups,
    counts: {
      totalOpen,
      needsYou: needsYouItems.length,
      overdue,
      dueScheduled,
      unscheduled,
      completedTotal,
      completedToday,
    },
  }
}

function removeTodoFromAllBuckets(snap: TodoProjectionSnapshot, todoId: string): {
  found: ProjectedTodoItem | null
  needsYouItems: ProjectedTodoItem[]
  dueGroups: TodoDueGroup[]
  projectGroups: TodoProjectGroup[]
  completedGroups: TodoCompletedGroup[]
} {
  let found: ProjectedTodoItem | null = null
  const needsYouItems = snap.needsYouItems.filter((it) => {
    if (it.id === todoId) {
      found = it
      return false
    }
    return true
  })
  const dueGroups: TodoDueGroup[] = []
  for (const grp of snap.dueGroups) {
    const items = grp.items.filter((it) => {
      if (it.id === todoId) {
        found = it
        return false
      }
      return true
    })
    if (items.length > 0) {
      dueGroups.push({
        ...grp,
        overdueCount: items.filter((x) => x.isOverdue).length,
        items,
      })
    }
  }
  const projectGroups: TodoProjectGroup[] = []
  for (const grp of snap.projectGroups) {
    const items = grp.items.filter((it) => {
      if (it.id === todoId) {
        found = it
        return false
      }
      return true
    })
    if (items.length > 0) {
      projectGroups.push({ ...grp, items })
    }
  }
  const completedGroups: TodoCompletedGroup[] = []
  for (const grp of snap.completedGroups) {
    const items = grp.items.filter((it) => {
      if (it.id === todoId) {
        found = it
        return false
      }
      return true
    })
    if (items.length > 0) {
      completedGroups.push({ ...grp, items })
    }
  }
  return { found, needsYouItems, dueGroups, projectGroups, completedGroups }
}

function placeOpenTodoItem(
  base: TodoProjectionSnapshot,
  item: ProjectedTodoItem,
  buckets: {
    needsYouItems: ProjectedTodoItem[]
    dueGroups: TodoDueGroup[]
    projectGroups: TodoProjectGroup[]
    completedGroups: TodoCompletedGroup[]
  },
): TodoProjectionSnapshot {
  const needsYouItems = [...buckets.needsYouItems]
  const dueGroups = buckets.dueGroups.map((g) => ({ ...g, items: [...g.items] }))
  const projectGroups = buckets.projectGroups.map((g) => ({ ...g, items: [...g.items] }))
  const completedGroups = buckets.completedGroups

  if (item.needsYou) {
    needsYouItems.unshift(item)
    return recomputeSnapshotCounts(base, needsYouItems, dueGroups, projectGroups, completedGroups)
  }

  if (item.dueDateKey) {
    const existing = dueGroups.find((g) => g.dateKey === item.dueDateKey)
    if (existing) {
      existing.items.unshift(item)
      existing.overdueCount = existing.items.filter((x) => x.isOverdue).length
    } else {
      dueGroups.push({
        dateKey: item.dueDateKey,
        isToday: item.dueDateKey === base.todayDateKey,
        isTomorrow: item.dueDateKey === base.tomorrowDateKey,
        isPastDay: item.dueDateKey < base.todayDateKey,
        overdueCount: item.isOverdue ? 1 : 0,
        items: [item],
      })
      dueGroups.sort((a, b) => a.dateKey.localeCompare(b.dateKey))
    }
    return recomputeSnapshotCounts(base, needsYouItems, dueGroups, projectGroups, completedGroups)
  }

  if (item.project) {
    const existing = projectGroups.find((g) => !g.isUngrouped && g.project === item.project)
    if (existing) {
      existing.items.unshift(item)
    } else {
      const ungroupedIdx = projectGroups.findIndex((g) => g.isUngrouped)
      const nextGroup: TodoProjectGroup = { project: item.project, isUngrouped: false, items: [item] }
      if (ungroupedIdx >= 0) projectGroups.splice(ungroupedIdx, 0, nextGroup)
      else projectGroups.push(nextGroup)
    }
  } else {
    const ungrouped = projectGroups.find((g) => g.isUngrouped)
    if (ungrouped) {
      ungrouped.items.unshift(item)
    } else {
      projectGroups.push({ project: '', isUngrouped: true, items: [item] })
    }
  }
  return recomputeSnapshotCounts(base, needsYouItems, dueGroups, projectGroups, completedGroups)
}

export function applyOptimisticTodoToggle(
  snap: TodoProjectionSnapshot | null,
  todoId: string,
  nextDone: boolean,
): TodoProjectionSnapshot | null {
  if (!snap) return snap
  const extracted = removeTodoFromAllBuckets(snap, todoId)
  if (!extracted.found) return snap
  const now = Date.now()
  if (nextDone) {
    const completedItem: ProjectedTodoItem = {
      ...extracted.found,
      done: true,
      doneAt: now,
      doneDateKey: snap.todayDateKey,
      doneBy: 'user',
      isOverdue: false,
      overdueDays: 0,
      agentBadge: 'done',
    }
    const completedGroups = extracted.completedGroups.map((g) => ({ ...g, items: [...g.items] }))
    const todayGroup = completedGroups.find((g) => g.dateKey === snap.todayDateKey || g.isToday)
    if (todayGroup) {
      todayGroup.items.unshift(completedItem)
    } else {
      completedGroups.unshift({
        dateKey: snap.todayDateKey,
        isToday: true,
        defaultExpanded: true,
        items: [completedItem],
      })
    }
    return recomputeSnapshotCounts(
      snap,
      extracted.needsYouItems,
      extracted.dueGroups,
      extracted.projectGroups,
      completedGroups,
    )
  }

  const isPast = Boolean(extracted.found.dueDateKey && extracted.found.dueDateKey < snap.todayDateKey)
  const reopenedItem: ProjectedTodoItem = {
    ...extracted.found,
    done: false,
    doneAt: 0,
    doneDateKey: '',
    doneTimeLabel: '',
    doneBy: 'unknown',
    isOverdue: isPast,
    agentBadge: extracted.found.needsYou ? 'needs_you' : 'idle',
  }
  return placeOpenTodoItem(snap, reopenedItem, extracted)
}

export function applyOptimisticTodoDue(
  snap: TodoProjectionSnapshot | null,
  todoId: string,
  targetDateKey: string,
  targetDueAt = '',
): TodoProjectionSnapshot | null {
  if (!snap) return snap
  const extracted = removeTodoFromAllBuckets(snap, todoId)
  if (!extracted.found) return snap
  const effectiveDateKey = targetDateKey || (targetDueAt ? targetDueAt.slice(0, 10) : '')
  const isOverdue = Boolean(effectiveDateKey && effectiveDateKey < snap.todayDateKey)
  const updated: ProjectedTodoItem = {
    ...extracted.found,
    dueAt: targetDueAt,
    dueDate: targetDueAt ? '' : effectiveDateKey,
    dueDateKey: effectiveDateKey,
    dueTimeLabel: targetDueAt ? extracted.found.dueTimeLabel : '',
    dueKind: targetDueAt ? 'due_at' : (effectiveDateKey ? 'due_date' : 'none'),
    isOverdue,
    overdueDays: isOverdue ? Math.max(1, extracted.found.overdueDays) : 0,
  }
  return placeOpenTodoItem(snap, updated, extracted)
}

// Module-level shared live store so HomeTodosCard and TodoProjectionView share optimistic state & 8s Undo across remounts
interface SharedTodoLiveStore {
  snapshot: TodoProjectionSnapshot | null
  undoRecord: TodoUndoRecord | null
  undoBusy: boolean
  undoTimer: number | null
  mutationGen: number
  opSeq: number
  snapshotListeners: Set<(snap: TodoProjectionSnapshot | null) => void>
  undoListeners: Set<(rec: TodoUndoRecord | null, busy: boolean) => void>
}

const sharedStore: SharedTodoLiveStore = {
  snapshot: null,
  undoRecord: null,
  undoBusy: false,
  undoTimer: null,
  mutationGen: 0,
  opSeq: 0,
  snapshotListeners: new Set(),
  undoListeners: new Set(),
}

function broadcastSharedSnapshot(next: TodoProjectionSnapshot | null): void {
  let effective = next
  const prev = sharedStore.snapshot
  if (
    effective &&
    effective.markdownSnapshot === '' &&
    prev &&
    prev.markdownSnapshot &&
    prev.updatedAt === effective.updatedAt &&
    prev.counts?.totalOpen === effective.counts?.totalOpen &&
    prev.counts?.completedTotal === effective.counts?.completedTotal
  ) {
    effective = { ...effective, markdownSnapshot: prev.markdownSnapshot }
  }
  sharedStore.snapshot = effective
  for (const fn of sharedStore.snapshotListeners) {
    try {
      fn(effective)
    } catch {}
  }
}

function broadcastSharedUndo(rec: TodoUndoRecord | null, busy: boolean): void {
  sharedStore.undoRecord = rec
  sharedStore.undoBusy = busy
  for (const fn of sharedStore.undoListeners) {
    try {
      fn(rec, busy)
    } catch {}
  }
}

function clearSharedUndoTimer(): void {
  if (sharedStore.undoTimer !== null && typeof window !== 'undefined' && typeof window.clearTimeout === 'function') {
    window.clearTimeout(sharedStore.undoTimer)
  }
  sharedStore.undoTimer = null
}

function scheduleSharedUndoExpiry(opId: number, durationMs = 8_000): void {
  clearSharedUndoTimer()
  if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
    sharedStore.undoTimer = window.setTimeout(() => {
      sharedStore.undoTimer = null
      if (sharedStore.undoRecord && sharedStore.undoRecord.opId === opId && !sharedStore.undoBusy) {
        broadcastSharedUndo(null, false)
      }
    }, durationMs)
  }
}

export function useHasActiveTodoUndo(disabled = false): boolean {
  const [hasUndo, setHasUndo] = React.useState<boolean>(() => (!disabled && Boolean(sharedStore.undoRecord)))
  React.useEffect(() => {
    if (disabled) return () => {}
    const onUndo = (rec: TodoUndoRecord | null) => setHasUndo(Boolean(rec))
    sharedStore.undoListeners.add(onUndo)
    setHasUndo(Boolean(sharedStore.undoRecord))
    return () => {
      sharedStore.undoListeners.delete(onUndo)
    }
  }, [disabled])
  return disabled ? false : (hasUndo || Boolean(sharedStore.undoRecord))
}

export interface UseTodoProjectionControllerOptions {
  t: TranslateFn
  isPreview?: boolean
  initialSnapshot?: TodoProjectionSnapshot | null
  onMutationSynced?: () => void
  bannerInfoMs?: number
  bannerErrorMs?: number
  lightweight?: boolean
}

export function useTodoProjectionController({
  t,
  isPreview = false,
  initialSnapshot = null,
  onMutationSynced,
  bannerInfoMs = 2500,
  bannerErrorMs = 4200,
  lightweight = false,
}: UseTodoProjectionControllerOptions) {
  const isolated = Boolean(isPreview || initialSnapshot)
  const [localSnapshot, setLocalSnapshot] = React.useState<TodoProjectionSnapshot | null>(
    () => initialSnapshot ?? (isPreview ? null : sharedStore.snapshot),
  )
  const [loading, setLoading] = React.useState<boolean>(
    () => !initialSnapshot && !isPreview && !sharedStore.snapshot,
  )
  const [loadError, setLoadError] = React.useState(false)
  const [refreshing, setRefreshing] = React.useState(false)
  const [creating, setCreating] = React.useState(false)
  const [busyIds, setBusyIds] = React.useState<Record<string, boolean>>({})
  const [localUndo, setLocalUndo] = React.useState<TodoUndoRecord | null>(
    () => (isolated ? null : sharedStore.undoRecord),
  )
  const [undoBusy, setUndoBusy] = React.useState<boolean>(() => (isolated ? false : sharedStore.undoBusy))
  const [banner, setBanner] = React.useState<TodoBannerState | null>(null)

  const mountedRef = React.useRef(true)
  const reqSeqRef = React.useRef(0)
  const getAbortRef = React.useRef<AbortController | null>(null)
  const bannerTimerRef = React.useRef<number | null>(null)
  const busyIdsRef = React.useRef<Record<string, boolean>>({})
  const snapshotRef = React.useRef<TodoProjectionSnapshot | null>(localSnapshot)
  const undoRef = React.useRef<TodoUndoRecord | null>(localUndo)
  const clientTz = React.useMemo(detectClientTimeZone, [])

  snapshotRef.current = localSnapshot
  undoRef.current = localUndo

  const abortInFlightGet = React.useCallback(() => {
    if (getAbortRef.current) {
      try {
        getAbortRef.current.abort()
      } catch {}
      getAbortRef.current = null
    }
  }, [])

  const commitSnapshot = React.useCallback(
    (next: TodoProjectionSnapshot | null) => {
      snapshotRef.current = next
      setLocalSnapshot(next)
      if (!isolated) {
        broadcastSharedSnapshot(next)
      }
    },
    [isolated],
  )

  const armUndo = React.useCallback(
    (draft: Omit<TodoUndoRecord, 'opId'>): number => {
      const opId = ++sharedStore.opSeq
      const rec: TodoUndoRecord = { ...draft, opId }
      undoRef.current = rec
      setLocalUndo(rec)
      setUndoBusy(false)
      if (!isolated) {
        broadcastSharedUndo(rec, false)
        scheduleSharedUndoExpiry(opId, 8_000)
      }
      return opId
    },
    [isolated],
  )

  const clearUndo = React.useCallback(() => {
    undoRef.current = null
    setLocalUndo(null)
    setUndoBusy(false)
    if (!isolated) {
      clearSharedUndoTimer()
      broadcastSharedUndo(null, false)
    }
  }, [isolated])

  React.useEffect(() => {
    mountedRef.current = true
    if (!isolated) {
      const onSnap = (next: TodoProjectionSnapshot | null) => {
        snapshotRef.current = next
        setLocalSnapshot(next)
        if (next) {
          setLoading(false)
          setLoadError(false)
        }
      }
      const onUndo = (rec: TodoUndoRecord | null, busy: boolean) => {
        undoRef.current = rec
        setLocalUndo(rec)
        setUndoBusy(busy)
      }
      sharedStore.snapshotListeners.add(onSnap)
      sharedStore.undoListeners.add(onUndo)
      if (sharedStore.snapshot && !snapshotRef.current) {
        setLocalSnapshot(sharedStore.snapshot)
        setLoading(false)
      }
      if (sharedStore.undoRecord !== undoRef.current) {
        setLocalUndo(sharedStore.undoRecord)
        setUndoBusy(sharedStore.undoBusy)
      }
      return () => {
        mountedRef.current = false
        sharedStore.snapshotListeners.delete(onSnap)
        sharedStore.undoListeners.delete(onUndo)
        abortInFlightGet()
        if (bannerTimerRef.current !== null) window.clearTimeout(bannerTimerRef.current)
      }
    }
    return () => {
      mountedRef.current = false
      abortInFlightGet()
      if (bannerTimerRef.current !== null) window.clearTimeout(bannerTimerRef.current)
    }
  }, [abortInFlightGet, isolated])

  const showBanner = React.useCallback(
    (text: string, tone: 'info' | 'error' = 'info') => {
      setBanner({ text, tone })
      if (bannerTimerRef.current !== null) window.clearTimeout(bannerTimerRef.current)
      bannerTimerRef.current = window.setTimeout(
        () => {
          bannerTimerRef.current = null
          if (mountedRef.current) setBanner(null)
        },
        tone === 'error' ? bannerErrorMs : bannerInfoMs,
      )
    },
    [bannerErrorMs, bannerInfoMs],
  )

  const setItemBusy = React.useCallback((id: string, busy: boolean) => {
    setBusyIds((prev) => {
      let next = prev
      if (busy) {
        next = { ...prev, [id]: true }
      } else if (prev[id]) {
        next = { ...prev }
        delete next[id]
      }
      busyIdsRef.current = next
      return next
    })
  }, [])

  const loadSnapshot = React.useCallback(
    async (fresh = false) => {
      if (isPreview) return
      const seq = ++reqSeqRef.current
      const startGen = sharedStore.mutationGen
      abortInFlightGet()
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
      getAbortRef.current = controller
      if (fresh) setRefreshing(true)
      try {
        const qs = new URLSearchParams({ tz: clientTz })
        if (fresh) qs.set('fresh', '1')
        if (lightweight) qs.set('lite', '1')
        const res = await fetch(`${TODOS_PATH}?${qs.toString()}`, {
          credentials: 'same-origin',
          cache: 'no-store',
          signal: controller?.signal,
        })
        const data = await res.json().catch(() => null)
        if (
          !mountedRef.current ||
          seq !== reqSeqRef.current ||
          startGen !== sharedStore.mutationGen
        ) {
          return
        }
        if (res.ok && data && data.ok === true) {
          setLoadError(false)
          commitSnapshot(data as TodoProjectionSnapshot)
        } else if (!snapshotRef.current) {
          setLoadError(true)
        }
      } catch (err: any) {
        if (err?.name === 'AbortError') return
        if (
          mountedRef.current &&
          seq === reqSeqRef.current &&
          startGen === sharedStore.mutationGen &&
          !snapshotRef.current
        ) {
          setLoadError(true)
        }
      } finally {
        if (getAbortRef.current === controller) {
          getAbortRef.current = null
        }
        if (mountedRef.current && seq === reqSeqRef.current) {
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    [abortInFlightGet, clientTz, commitSnapshot, isPreview, lightweight],
  )

  React.useEffect(() => {
    if (isPreview || initialSnapshot) return () => {}
    void loadSnapshot(false)
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      void loadSnapshot(false)
    }, 15_000)
    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void loadSnapshot(false)
      }
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility)
    }
    return () => {
      window.clearInterval(timer)
      abortInFlightGet()
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility)
      }
    }
  }, [abortInFlightGet, initialSnapshot, isPreview, loadSnapshot])

  const postTodoMutation = React.useCallback(
    async (
      payload: Record<string, unknown>,
      optimisticNext?: TodoProjectionSnapshot | null,
    ) => {
      const prevSnap = snapshotRef.current
      const writeGen = ++sharedStore.mutationGen
      reqSeqRef.current += 1
      abortInFlightGet()

      if (optimisticNext) {
        commitSnapshot(optimisticNext)
      }

      try {
        const res = await fetch(TODOS_PATH, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            ...payload,
            timeZone: clientTz,
            ...(lightweight ? { lite: true } : {}),
          }),
        })
        const data = await res.json().catch(() => null)
        if (!res.ok || !data?.ok) {
          if (optimisticNext && sharedStore.mutationGen === writeGen) {
            commitSnapshot(prevSnap)
          }
          return {
            ok: false as const,
            error: (data && typeof data.error === 'string' && data.error) || t('todos.actionFailed'),
          }
        }
        if (sharedStore.mutationGen === writeGen) {
          if (data.snapshot && data.snapshot.ok === true) {
            setLoadError(false)
            commitSnapshot(data.snapshot as TodoProjectionSnapshot)
          } else if (mountedRef.current) {
            void loadSnapshot(true)
          }
        }
        if (onMutationSynced) onMutationSynced()
        return { ok: true as const, data }
      } catch {
        if (optimisticNext && sharedStore.mutationGen === writeGen) {
          commitSnapshot(prevSnap)
        }
        return { ok: false as const, error: t('todos.actionFailed') }
      }
    },
    [abortInFlightGet, clientTz, commitSnapshot, lightweight, loadSnapshot, onMutationSynced, t],
  )

  const createTodo = React.useCallback(
    async (title: string, dueDate = ''): Promise<boolean> => {
      const clean = title.trim()
      if (!clean || creating || isPreview) return false
      setCreating(true)
      try {
        const out = await postTodoMutation({
          action: 'create',
          title: clean,
          ...(dueDate ? { dueDate } : {}),
        })
        if (!mountedRef.current) return out.ok
        if (!out.ok) {
          showBanner(out.error, 'error')
          return false
        }
        showBanner(t('todos.createdFeedback'), 'info')
        return true
      } finally {
        if (mountedRef.current) setCreating(false)
      }
    },
    [creating, isPreview, postTodoMutation, showBanner, t],
  )

  const toggleTodoDone = React.useCallback(
    async (item: ProjectedTodoItem): Promise<void> => {
      if (isPreview || busyIdsRef.current[item.id]) return
      const nextDone = !item.done
      const optimisticSnap = applyOptimisticTodoToggle(snapshotRef.current, item.id, nextDone)
      const opId = armUndo({
        kind: 'toggle',
        todoId: item.id,
        title: item.title,
        prevDone: item.done,
        message: (nextDone ? t('todos.undoDoneMsg') : t('todos.undoReopenMsg')).replace('{title}', item.title),
      })
      setItemBusy(item.id, true)
      try {
        const out = await postTodoMutation(
          {
            action: 'toggle',
            id: item.id,
            done: nextDone,
          },
          optimisticSnap,
        )
        if (!out.ok) {
          if (undoRef.current?.opId === opId) {
            clearUndo()
          }
          if (mountedRef.current) showBanner(out.error, 'error')
        }
      } finally {
        if (mountedRef.current) setItemBusy(item.id, false)
      }
    },
    [armUndo, clearUndo, isPreview, postTodoMutation, setItemBusy, showBanner, t],
  )

  const snoozeTodo = React.useCallback(
    async (item: ProjectedTodoItem, preset: 'today' | 'tomorrow' | 'nextWeek'): Promise<void> => {
      if (isPreview || busyIdsRef.current[item.id]) return
      const baseToday = snapshotRef.current?.todayDateKey || ''
      const delta = preset === 'today' ? 0 : preset === 'nextWeek' ? 7 : 1
      const optimisticDate = baseToday ? addCalendarDays(baseToday, delta) : ''
      const optimisticSnap = optimisticDate
        ? applyOptimisticTodoDue(snapshotRef.current, item.id, optimisticDate, '')
        : null
      const opId = armUndo({
        kind: 'snooze',
        todoId: item.id,
        title: item.title,
        prevDueAt: item.dueAt,
        prevDueDate: item.dueDate,
        message: t('todos.undoSnoozeMsg')
          .replace('{title}', item.title)
          .replace('{date}', optimisticDate || preset),
      })
      setItemBusy(item.id, true)
      try {
        const out = await postTodoMutation(
          {
            action: 'snooze',
            id: item.id,
            preset,
          },
          optimisticSnap,
        )
        if (!out.ok) {
          if (undoRef.current?.opId === opId) {
            clearUndo()
          }
          if (mountedRef.current) showBanner(out.error, 'error')
          return
        }
        const serverDate = typeof out.data?.dueDate === 'string' ? out.data.dueDate : ''
        if (serverDate && serverDate !== optimisticDate && undoRef.current?.opId === opId) {
          const updatedMsg = t('todos.undoSnoozeMsg')
            .replace('{title}', item.title)
            .replace('{date}', serverDate)
          const updatedRec: TodoUndoRecord = { ...undoRef.current, message: updatedMsg }
          undoRef.current = updatedRec
          setLocalUndo(updatedRec)
          if (!isolated) broadcastSharedUndo(updatedRec, false)
        }
      } finally {
        if (mountedRef.current) setItemBusy(item.id, false)
      }
    },
    [armUndo, clearUndo, isolated, isPreview, postTodoMutation, setItemBusy, showBanner, t],
  )

  const performUndo = React.useCallback(async (): Promise<void> => {
    const target = undoRef.current
    if (!target || isPreview || undoBusy || busyIdsRef.current[target.todoId]) return

    // Pause expiry timer while undo request is in flight; keep record on failure so user can retry!
    setUndoBusy(true)
    if (!isolated) {
      clearSharedUndoTimer()
      broadcastSharedUndo(target, true)
    }
    setItemBusy(target.todoId, true)

    const optimisticSnap =
      target.kind === 'toggle'
        ? applyOptimisticTodoToggle(snapshotRef.current, target.todoId, Boolean(target.prevDone))
        : applyOptimisticTodoDue(
            snapshotRef.current,
            target.todoId,
            target.prevDueDate || '',
            target.prevDueAt || '',
          )

    try {
      const out =
        target.kind === 'toggle'
          ? await postTodoMutation(
              {
                action: 'toggle',
                id: target.todoId,
                done: Boolean(target.prevDone),
              },
              optimisticSnap,
            )
          : await postTodoMutation(
              {
                action: 'setDue',
                id: target.todoId,
                dueAt: target.prevDueAt || null,
                dueDate: target.prevDueDate || null,
                ...(!target.prevDueAt && !target.prevDueDate ? { clear: true } : {}),
              },
              optimisticSnap,
            )
      if (!out.ok) {
        setUndoBusy(false)
        if (!isolated && sharedStore.undoRecord?.opId === target.opId) {
          broadcastSharedUndo(target, false)
          scheduleSharedUndoExpiry(target.opId, 8_000)
        }
        if (mountedRef.current) showBanner(out.error, 'error')
        return
      }
      if (undoRef.current?.opId === target.opId) {
        clearUndo()
      } else {
        setUndoBusy(false)
      }
      if (mountedRef.current) showBanner(t('todos.undoRestored'), 'info')
    } finally {
      if (mountedRef.current) setItemBusy(target.todoId, false)
    }
  }, [clearUndo, isolated, isPreview, postTodoMutation, setItemBusy, showBanner, t, undoBusy])

  return {
    snapshot: localSnapshot,
    loading,
    loadError,
    refreshing,
    creating,
    busyIds,
    undoRecord: localUndo,
    undoBusy,
    banner,
    mountedRef,
    showBanner,
    clearUndo,
    loadSnapshot,
    createTodo,
    toggleTodoDone,
    snoozeTodo,
    performUndo,
  }
}
