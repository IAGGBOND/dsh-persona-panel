import type {
  GlassPreset,
  ProjectedTodoItem,
  TodoCompletedGroup,
  TodoDueGroup,
  TodoProjectGroup,
  TodoProjectionSnapshot,
} from '../../shared/types'
import type { TranslateFn } from '../globals'
import { QuotaRefreshIcon, sanitizeClientHttpUrl } from '../markdown'
import { useTodoProjectionController } from '../todo-controller'
import { formatSourceLabel, normalizeClientGlassPreset, resolveEngineStyle } from '../utils'

export interface TodoProjectionViewProps {
  t: TranslateFn
  onOpenPersonaRoute?: (routePath: string, key?: string, cwd?: string) => void
  onOpenSettings?: () => void
  onMutationSynced?: () => void
  initialSnapshot?: TodoProjectionSnapshot | null
  isPreview?: boolean
  glassPreset?: GlassPreset
}

type DuePresetChoice = 'none' | 'today' | 'tomorrow' | 'custom'

export function TodoProjectionView({
  t,
  onOpenPersonaRoute,
  onOpenSettings,
  onMutationSynced,
  initialSnapshot = null,
  isPreview = false,
  glassPreset,
}: TodoProjectionViewProps) {
  const {
    snapshot,
    loading,
    loadError,
    refreshing,
    creating,
    busyIds,
    undoRecord,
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
  } = useTodoProjectionController({
    t,
    isPreview,
    initialSnapshot,
    onMutationSynced,
  })
  const [newTitle, setNewTitle] = React.useState('')
  const [dueChoice, setDueChoice] = React.useState<DuePresetChoice>('none')
  const [customDueDate, setCustomDueDate] = React.useState('')
  const [expandedCompleted, setExpandedCompleted] = React.useState<Record<string, boolean>>({})
  const [allHistoryExpanded, setAllHistoryExpanded] = React.useState(false)
  const [copiedMd, setCopiedMd] = React.useState(false)
  const copyTimerRef = React.useRef<number | null>(null)

  React.useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    }
  }, [])

  const handleCreateSubmit = async (ev: { preventDefault?: () => void }) => {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault()
    const clean = newTitle.trim()
    if (!clean || creating || isPreview) return
    let dueDate = ''
    if (dueChoice === 'today' && snapshot?.todayDateKey) {
      dueDate = snapshot.todayDateKey
    } else if (dueChoice === 'tomorrow' && snapshot?.tomorrowDateKey) {
      dueDate = snapshot.tomorrowDateKey
    } else if (dueChoice === 'custom' && customDueDate.trim()) {
      dueDate = customDueDate.trim()
    }
    const ok = await createTodo(clean, dueDate)
    if (ok && mountedRef.current) {
      setNewTitle('')
      if (dueChoice === 'custom') setCustomDueDate('')
    }
  }

  const handleToggleDone = (item: ProjectedTodoItem) => toggleTodoDone(item)
  const handleSnooze = (item: ProjectedTodoItem, preset: 'today' | 'tomorrow' | 'nextWeek') => snoozeTodo(item, preset)
  const handleUndoClick = () => performUndo()

  const handleCopyMarkdown = async () => {
    const md = snapshot?.markdownSnapshot || ''
    if (!md) return
    let copied = false
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(md)
        copied = true
      }
    } catch {}
    if (!copied && typeof document !== 'undefined') {
      try {
        const ta = document.createElement('textarea')
        ta.value = md
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        document.execCommand('copy')
        document.body.removeChild(ta)
        copied = true
      } catch {}
    }
    if (copied && mountedRef.current) {
      setCopiedMd(true)
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null
        if (mountedRef.current) setCopiedMd(false)
      }, 1800)
    }
  }

  const handleDownloadMarkdown = () => {
    const md = snapshot?.markdownSnapshot || ''
    if (!md || typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return
    }
    try {
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `todo-snapshot-${snapshot?.todayDateKey || 'latest'}.md`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      showBanner(t('todos.exportedMd'), 'info')
    } catch {}
  }

  const navigateToItem = (item: ProjectedTodoItem, preferSession = false) => {
    if (!onOpenPersonaRoute || isPreview) return
    const targetRoute = preferSession && item.sessionRoute ? item.sessionRoute : item.route
    if (!targetRoute) return
    onOpenPersonaRoute(targetRoute, `todo:${item.id}`, item.cwd || '')
  }

  const writeDisabled = isPreview || Boolean(snapshot && (!snapshot.health?.online || !snapshot.health?.authenticated))

  const renderAgentBadge = (item: ProjectedTodoItem) => {
    if (item.done) {
      if (item.doneBy === 'ai') {
        return h(
          'span',
          { className: 'dsh-todos-badge', 'data-badge': 'done_ai' },
          t('todos.badgeDoneAi'),
        )
      }
      if (item.doneBy === 'user') {
        return h('span', { className: 'dsh-todos-badge' }, t('todos.badgeDoneUser'))
      }
      return null
    }
    if (item.agentBadge === 'idle') return null

    const labelMap: Record<string, string> = {
      working: t('todos.badgeWorking'),
      waiting_external: t('todos.badgeWaitingExt'),
      needs_you: t('todos.badgeNeedsYou'),
      paused: t('todos.badgePaused'),
    }
    const label = labelMap[item.agentBadge]
    if (!label) return null
    const progressSuffix = typeof item.progress === 'number' && item.progress > 0 && item.progress < 100
      ? ` ${item.progress}%`
      : ''

    return h(
      'button',
      {
        type: 'button',
        className: 'dsh-todos-badge dsh-todos-badge-btn',
        'data-badge': item.agentBadge,
        'data-action': 'jump-agent-status',
        onClick: () => navigateToItem(item, item.agentBadge === 'working'),
      },
      item.agentBadge === 'working' && h('span', { className: 'dsh-todos-pulse-dot', 'aria-hidden': 'true' }),
      h('span', null, `${label}${progressSuffix}`),
    )
  }

  const renderTodoRow = (
    item: ProjectedTodoItem,
    context: 'needs-you' | 'due' | 'project' | 'completed',
  ) => {
    const isBusy = Boolean(busyIds[item.id])
    const showProjectTag = Boolean(item.project && context !== 'project')
    const overdueLabel = item.isOverdue
      ? (item.overdueDays > 0
          ? t('todos.overdueDays').replace('{n}', String(item.overdueDays))
          : t('todos.overdueToday'))
      : ''

    return h(
      'div',
      {
        key: item.id,
        className: 'dsh-todos-item',
        'data-todo-id': item.id,
        'data-done': item.done ? 'true' : 'false',
        'data-overdue': item.isOverdue ? 'true' : 'false',
        'data-context': context,
      },
      h(
        'div',
        { className: 'dsh-todos-item-left' },
        h('input', {
          type: 'checkbox',
          className: 'dsh-todos-checkbox',
          checked: item.done,
          disabled: writeDisabled || isBusy,
          'data-action': 'toggle-todo',
          onChange: () => handleToggleDone(item),
        }),
        h(
          'div',
          { className: 'dsh-todos-item-body' },
          h(
            'div',
            { className: 'dsh-todos-item-top' },
            context === 'completed' &&
              item.doneTimeLabel &&
              h('span', { className: 'dsh-todos-time-tag' }, item.doneTimeLabel),
            context !== 'completed' &&
              item.dueTimeLabel &&
              h(
                'span',
                { className: 'dsh-todos-time-tag' },
                item.dueKind === 'wait_until'
                  ? `${t('todos.waitUntilPrefix')} ${item.dueTimeLabel}`
                  : item.dueTimeLabel,
              ),
            context === 'needs-you' &&
              item.dueDateKey &&
              h('span', { className: 'dsh-todos-time-tag' }, item.dueDateKey),
            h('span', { className: 'dsh-todos-item-title' }, item.title),
            item.priority === 'high' &&
              !item.done &&
              h('span', { className: 'dsh-todos-badge', 'data-badge': 'priority_high' }, t('todos.priorityHigh')),
            overdueLabel &&
              h('span', { className: 'dsh-todos-badge', 'data-badge': 'overdue' }, overdueLabel),
            renderAgentBadge(item),
            item.agentSource &&
              h(
                'span',
                {
                  className: 'dsh-unified-ws-badge',
                  'data-source': item.agentSource,
                  style: resolveEngineStyle(item.agentSource),
                },
                formatSourceLabel(item.agentSource),
              ),
            showProjectTag && h('span', { className: 'dsh-todos-project-tag' }, item.project),
          ),
          context === 'needs-you' && item.needsYouReason
            ? h('div', { className: 'dsh-todos-item-summary' }, item.needsYouReason)
            : (item.summary && h('div', { className: 'dsh-todos-item-summary' }, item.summary)),
        ),
      ),
      h(
        'div',
        { className: 'dsh-todos-item-actions' },
        !item.done &&
          context === 'project' &&
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-todos-mini-btn',
              'data-action': 'snooze-today',
              disabled: writeDisabled || isBusy,
              onClick: () => void handleSnooze(item, 'today'),
            },
            t('todos.snoozeToday'),
          ),
        !item.done &&
          (item.isOverdue || context === 'due') &&
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-todos-mini-btn',
              'data-action': 'snooze-tomorrow',
              disabled: writeDisabled || isBusy,
              onClick: () => void handleSnooze(item, 'tomorrow'),
            },
            t('todos.snoozeTomorrow'),
          ),
        !item.done &&
          item.isOverdue &&
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-todos-mini-btn',
              'data-action': 'snooze-next-week',
              disabled: writeDisabled || isBusy,
              onClick: () => void handleSnooze(item, 'nextWeek'),
            },
            t('todos.snoozeNextWeek'),
          ),
        (() => {
          const safePrUrl = sanitizeClientHttpUrl(item.prUrl)
          return (
            safePrUrl &&
            h(
              'a',
              {
                className: 'dsh-todos-mini-btn',
                'data-action': 'open-todo-pr',
                href: safePrUrl,
                target: '_blank',
                rel: 'noopener noreferrer',
              },
              `${t('todos.openPr')} ↗`,
            )
          )
        })(),
        item.sessionRoute &&
          !item.done &&
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-todos-mini-btn',
              'data-action': 'open-todo-session',
              onClick: () => navigateToItem(item, true),
            },
            `${t('todos.openSession')} ↗`,
          ),
        item.route &&
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-todos-mini-btn',
              'data-action': 'open-todo-route',
              'data-accent': context === 'needs-you' ? 'amber' : undefined,
              onClick: () => navigateToItem(item, false),
            },
            context === 'needs-you'
              ? `${t('todos.handleNow')} ↗`
              : (item.isOverdue ? `${t('todos.askAiFollow')} ↗` : `${t('todos.openTask')} ↗`),
          ),
      ),
    )
  }

  const renderDegradedEmpty = (snap: TodoProjectionSnapshot) => {
    const status = snap.health.status
    const title = status === 'unauthenticated'
      ? t('todos.unauthTitle')
      : (status === 'blocked' ? t('todos.blockedTitle') : t('todos.offlineTitle'))
    const desc = status === 'unauthenticated'
      ? t('todos.unauthDesc')
      : (status === 'blocked' ? t('todos.blockedDesc') : t('todos.offlineDesc'))

    return h(
      'div',
      { className: 'dsh-todos-glass dsh-todos-degraded-card', 'data-degraded-status': status },
      h('div', { className: 'dsh-todos-degraded-title' }, title),
      h('div', { className: 'dsh-todos-degraded-desc' }, desc),
      h(
        'div',
        { className: 'dsh-todos-degraded-actions' },
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-todos-btn',
            'data-primary': 'true',
            'data-action': 'retry-todos-sync',
            disabled: refreshing,
            onClick: () => void loadSnapshot(true),
          },
          t('todos.retry'),
        ),
        onOpenSettings &&
          (status === 'unauthenticated' || status === 'blocked') &&
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-todos-btn',
              'data-action': 'todos-open-settings',
              onClick: onOpenSettings,
            },
            t('todos.openSettings'),
          ),
      ),
    )
  }

  const isCompletedGroupOpen = (group: TodoCompletedGroup): boolean => {
    if (Object.prototype.hasOwnProperty.call(expandedCompleted, group.dateKey)) {
      return Boolean(expandedCompleted[group.dateKey])
    }
    if (allHistoryExpanded) return true
    return group.defaultExpanded
  }

  const toggleCompletedGroup = (group: TodoCompletedGroup) => {
    const cur = isCompletedGroupOpen(group)
    setExpandedCompleted((prev) => ({ ...prev, [group.dateKey]: !cur }))
  }

  const toggleAllHistory = () => {
    const next = !allHistoryExpanded
    setAllHistoryExpanded(next)
    setExpandedCompleted({})
  }

  const hasAnyItems = Boolean(
    snapshot &&
      (snapshot.needsYouItems.length > 0 ||
        snapshot.dueGroups.length > 0 ||
        snapshot.projectGroups.length > 0 ||
        snapshot.completedGroups.length > 0),
  )

  const olderCompletedCount = snapshot
    ? snapshot.completedGroups.filter((g) => !g.isToday).length
    : 0

  return h(
    'div',
    {
      className: 'dsh-todos-root',
      'data-view': 'todo-projection',
      ...(glassPreset !== undefined ? { 'data-glass-preset': normalizeClientGlassPreset(glassPreset) } : {}),
    },
    h(
      'div',
      { className: 'dsh-todos-inner' },
      // 1. Header & Stats & Markdown Read-only Snapshot Export
      h(
        'header',
        { className: 'dsh-todos-glass dsh-todos-header' },
        h(
          'div',
          { className: 'dsh-todos-title-wrap' },
          h(
            'div',
            { className: 'dsh-todos-title-row' },
            h('span', { className: 'dsh-todos-title' }, t('todos.title')),
            snapshot &&
              h(
                'div',
                { className: 'dsh-todos-stats' },
                h(
                  'span',
                  { className: 'dsh-todos-stat-pill' },
                  t('todos.statOpen').replace('{n}', String(snapshot.counts.totalOpen)),
                ),
                snapshot.counts.needsYou > 0 &&
                  h(
                    'span',
                    { className: 'dsh-todos-stat-pill', 'data-tone': 'needs' },
                    t('todos.statNeedsYou').replace('{n}', String(snapshot.counts.needsYou)),
                  ),
                snapshot.counts.overdue > 0 &&
                  h(
                    'span',
                    { className: 'dsh-todos-stat-pill', 'data-tone': 'overdue' },
                    t('todos.statOverdue').replace('{n}', String(snapshot.counts.overdue)),
                  ),
                h(
                  'span',
                  { className: 'dsh-todos-stat-pill', 'data-tone': 'done' },
                  t('todos.statDoneToday').replace('{n}', String(snapshot.counts.completedToday)),
                ),
              ),
          ),
          h('span', { className: 'dsh-todos-subtitle' }, t('todos.subtitle')),
        ),
        h(
          'div',
          { className: 'dsh-todos-toolbar' },
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-todos-btn',
              'data-action': 'copy-todo-markdown',
              disabled: !snapshot?.markdownSnapshot,
              onClick: () => void handleCopyMarkdown(),
            },
            copiedMd ? t('todos.copiedMd') : t('todos.copyMd'),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-todos-btn',
              'data-action': 'export-todo-markdown',
              disabled: !snapshot?.markdownSnapshot,
              onClick: handleDownloadMarkdown,
            },
            t('todos.exportMd'),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-todos-btn',
              'data-action': 'refresh-todos',
              disabled: isPreview || refreshing,
              onClick: () => void loadSnapshot(true),
            },
            h(QuotaRefreshIcon, { spinning: refreshing }),
            h('span', null, refreshing ? t('todos.refreshing') : t('todos.refresh')),
          ),
        ),
      ),

      // 2. Quick One-line Create Personal To-do Bar
      h(
        'form',
        {
          className: 'dsh-todos-glass dsh-todos-create-bar',
          'data-module': 'todo-quick-create',
          onSubmit: handleCreateSubmit,
        },
        h('input', {
          type: 'text',
          className: 'dsh-todos-create-input',
          value: newTitle,
          placeholder: t('todos.createPlaceholder'),
          disabled: writeDisabled || creating,
          onChange: (ev: any) => setNewTitle(ev.target.value),
        }),
        h(
          'div',
          { className: 'dsh-todos-due-pills', role: 'group' },
          (['none', 'today', 'tomorrow', 'custom'] as DuePresetChoice[]).map((choice) => {
            const labelKey = choice === 'none'
              ? 'todos.dueNone'
              : choice === 'today'
                ? 'todos.dueToday'
                : choice === 'tomorrow'
                  ? 'todos.dueTomorrow'
                  : 'todos.dueCustom'
            return h(
              'button',
              {
                key: choice,
                type: 'button',
                className: 'dsh-todos-due-pill',
                'data-due-choice': choice,
                'aria-pressed': dueChoice === choice,
                disabled: writeDisabled || creating,
                onClick: () => setDueChoice(choice),
              },
              t(labelKey),
            )
          }),
        ),
        dueChoice === 'custom' &&
          h('input', {
            type: 'date',
            className: 'dsh-todos-date-input',
            value: customDueDate,
            disabled: writeDisabled || creating,
            onChange: (ev: any) => setCustomDueDate(ev.target.value),
          }),
        h(
          'button',
          {
            type: 'submit',
            className: 'dsh-todos-btn',
            'data-primary': 'true',
            'data-action': 'submit-quick-todo',
            disabled: writeDisabled || creating || !newTitle.trim(),
          },
          creating ? t('todos.creating') : t('todos.createBtn'),
        ),
      ),

      // 3. Stale / Feedback / Floating Undo Bar
      snapshot?.stale &&
        h(
          'div',
          { className: 'dsh-todos-banner', 'data-banner': 'stale-cache', role: 'status' },
          h('span', null, t('todos.staleBanner')),
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-todos-mini-btn',
              onClick: () => void loadSnapshot(true),
            },
            t('todos.retry'),
          ),
        ),

      banner &&
        h(
          'div',
          { className: 'dsh-todos-banner', 'data-tone': banner.tone, role: 'status' },
          h('span', null, banner.text),
        ),

      undoRecord &&
        h(
          'div',
          { className: 'dsh-todos-undo-bar', 'data-panel': 'todo-undo', role: 'status' },
          h('span', null, undoRecord.message),
          h(
            'div',
            { className: 'dsh-todos-undo-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-todos-btn',
                'data-primary': 'true',
                'data-action': 'undo-todo-mutation',
                disabled: undoBusy || Boolean(busyIds[undoRecord.todoId]),
                onClick: () => handleUndoClick(),
              },
              t('todos.undoBtn'),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-todos-mini-btn',
                onClick: clearUndo,
              },
              t('todos.undoDismiss'),
            ),
          ),
        ),

      // 4. Loading, Cold-Start Load Error, or Offline Degraded Empty State
      loading && !snapshot &&
        h('div', { className: 'dsh-todos-glass dsh-todos-empty-box', role: 'status' }, t('todos.loading')),

      !loading && !snapshot && loadError &&
        h(
          'div',
          { className: 'dsh-todos-glass dsh-todos-degraded-card', 'data-degraded-status': 'load-error', role: 'alert' },
          h('div', { className: 'dsh-todos-degraded-title' }, t('todos.loadErrorTitle')),
          h('div', { className: 'dsh-todos-degraded-desc' }, t('todos.loadErrorDesc')),
          h(
            'div',
            { className: 'dsh-todos-degraded-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-todos-btn',
                'data-primary': 'true',
                'data-action': 'retry-todos-sync',
                disabled: refreshing,
                onClick: () => void loadSnapshot(true),
              },
              t('todos.retry'),
            ),
          ),
        ),

      !loading && snapshot && snapshot.degraded && !hasAnyItems && renderDegradedEmpty(snapshot),

      !loading && snapshot && !snapshot.degraded && !hasAnyItems &&
        h('div', { className: 'dsh-todos-glass dsh-todos-empty-box' }, t('todos.emptyAll')),

      // 5. Top Pinned Alert Zone: Needs Your Decision / Review
      snapshot &&
        snapshot.needsYouItems.length > 0 &&
        h(
          'section',
          {
            className: 'dsh-todos-glass dsh-todos-section',
            'data-section': 'needs-you',
          },
          h(
            'div',
            { className: 'dsh-todos-sec-head' },
            h(
              'div',
              { className: 'dsh-todos-sec-title' },
              h('span', { className: 'dsh-home-panel-dot', 'data-tone': 'alert' }),
              h('span', null, t('todos.secNeedsYou')),
              h('span', { className: 'dsh-att-sec-badge', 'data-alert': 'true' }, String(snapshot.needsYouItems.length)),
            ),
            h('span', { className: 'dsh-todos-sec-sub' }, t('todos.secNeedsYouHint')),
          ),
          h(
            'div',
            { className: 'dsh-todos-list' },
            snapshot.needsYouItems.map((item) => renderTodoRow(item, 'needs-you')),
          ),
        ),

      // 6. Pinned Chronological DDL / Review Dates Zone
      snapshot &&
        snapshot.dueGroups.length > 0 &&
        h(
          'section',
          {
            className: 'dsh-todos-glass dsh-todos-section',
            'data-section': 'due-groups',
          },
          h(
            'div',
            { className: 'dsh-todos-sec-head' },
            h(
              'div',
              { className: 'dsh-todos-sec-title' },
              h('span', { className: 'dsh-home-panel-dot', 'data-tone': 'active' }),
              h('span', null, t('todos.secDue')),
              h('span', { className: 'dsh-att-sec-badge' }, String(snapshot.counts.dueScheduled)),
            ),
          ),
          h(
            'div',
            { className: 'dsh-todos-due-groups' },
            snapshot.dueGroups.map((group: TodoDueGroup) => {
              const headingText = group.isToday
                ? t('todos.dayToday').replace('{date}', group.dateKey)
                : group.isTomorrow
                  ? t('todos.dayTomorrow').replace('{date}', group.dateKey)
                  : group.isPastDay
                    ? t('todos.dayPast').replace('{date}', group.dateKey)
                    : group.dateKey
              return h(
                'div',
                {
                  key: group.dateKey,
                  className: 'dsh-todos-due-group',
                  'data-due-date': group.dateKey,
                },
                h(
                  'div',
                  {
                    className: 'dsh-todos-group-label',
                    'data-today': group.isToday ? 'true' : 'false',
                    'data-past': group.isPastDay ? 'true' : 'false',
                  },
                  h('span', null, headingText),
                  h('span', { className: 'dsh-att-sec-badge' }, String(group.items.length)),
                ),
                h(
                  'div',
                  { className: 'dsh-todos-list' },
                  group.items.map((item) => renderTodoRow(item, 'due')),
                ),
              )
            }),
          ),
        ),

      // 7. Undated Open Items Grouped by Project
      snapshot &&
        snapshot.projectGroups.length > 0 &&
        h(
          'section',
          {
            className: 'dsh-todos-glass dsh-todos-section',
            'data-section': 'project-groups',
          },
          h(
            'div',
            { className: 'dsh-todos-sec-head' },
            h(
              'div',
              { className: 'dsh-todos-sec-title' },
              h('span', { className: 'dsh-home-panel-dot', 'data-tone': 'quota' }),
              h('span', null, t('todos.secProjects')),
              h('span', { className: 'dsh-att-sec-badge' }, String(snapshot.counts.unscheduled)),
            ),
          ),
          h(
            'div',
            { className: 'dsh-todos-projects-grid' },
            snapshot.projectGroups.map((group: TodoProjectGroup) => {
              const titleText = group.isUngrouped ? t('todos.ungrouped') : group.project
              return h(
                'div',
                {
                  key: group.isUngrouped ? '__ungrouped__' : group.project,
                  className: 'dsh-todos-project-card',
                  'data-project': group.isUngrouped ? '__ungrouped__' : group.project,
                },
                h(
                  'div',
                  { className: 'dsh-todos-project-head' },
                  h('span', null, titleText),
                  h('span', { className: 'dsh-att-sec-badge' }, String(group.items.length)),
                ),
                h(
                  'div',
                  { className: 'dsh-todos-list' },
                  group.items.map((item) => renderTodoRow(item, 'project')),
                ),
              )
            }),
          ),
        ),

      // Clean open-zero message when all items are already completed
      snapshot &&
        !snapshot.degraded &&
        hasAnyItems &&
        snapshot.counts.totalOpen === 0 &&
        h('div', { className: 'dsh-todos-glass dsh-todos-empty-box' }, t('todos.emptyOpen')),

      // 8. Bottom Daily Completion Archive (Newest Date First, Today Expanded, Older Collapsed)
      snapshot &&
        snapshot.completedGroups.length > 0 &&
        h(
          'section',
          {
            className: 'dsh-todos-glass dsh-todos-section',
            'data-section': 'completed-groups',
          },
          h(
            'div',
            { className: 'dsh-todos-sec-head' },
            h(
              'div',
              { className: 'dsh-todos-sec-title' },
              h('span', { className: 'dsh-home-panel-dot', 'data-tone': 'done' }),
              h('span', null, t('todos.secCompleted')),
              h('span', { className: 'dsh-att-sec-badge' }, String(snapshot.counts.completedTotal)),
            ),
            olderCompletedCount > 0 &&
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-todos-mini-btn',
                  'data-action': 'toggle-all-completed-history',
                  onClick: toggleAllHistory,
                },
                allHistoryExpanded ? t('todos.collapseHistory') : t('todos.expandAllHistory'),
              ),
          ),
          h(
            'div',
            { className: 'dsh-todos-completed-groups' },
            snapshot.completedGroups.map((group: TodoCompletedGroup) => {
              const expanded = isCompletedGroupOpen(group)
              return h(
                'div',
                {
                  key: group.dateKey,
                  className: 'dsh-todos-completed-group',
                  'data-completed-date': group.dateKey,
                  'data-expanded': expanded ? 'true' : 'false',
                },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-todos-completed-toggle',
                    'aria-expanded': expanded,
                    'data-action': 'toggle-completed-date',
                    onClick: () => toggleCompletedGroup(group),
                  },
                  h(
                    'span',
                    { className: 'dsh-todos-completed-toggle-left' },
                    h('span', { 'aria-hidden': 'true' }, expanded ? '▾' : '▸'),
                    h('span', null, t('todos.completedGroupTitle').replace('{date}', group.dateKey)),
                    group.isToday &&
                      h('span', { className: 'dsh-todos-badge', 'data-badge': 'done_ai' }, t('todos.todayTag')),
                  ),
                  h('span', { className: 'dsh-att-sec-badge' }, String(group.items.length)),
                ),
                expanded &&
                  h(
                    'div',
                    { className: 'dsh-todos-completed-body' },
                    group.items.map((item) => renderTodoRow(item, 'completed')),
                  ),
              )
            }),
          ),
        ),
    ),
  )
}
