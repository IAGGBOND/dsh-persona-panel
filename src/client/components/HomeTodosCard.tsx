import type {
  ProjectedTodoItem,
  TodoDueGroup,
  TodoProjectionSnapshot,
} from '../../shared/types'
import type { TranslateFn } from '../globals'
import {
  HOME_TODOS_DUE_DEFAULT_LIMIT,
  HOME_TODOS_PROJECT_DEFAULT_LIMIT,
  TODOS_ROUTE,
} from '../constants'
import { QuotaRefreshIcon } from '../markdown'
import { useTodoProjectionController } from '../todo-controller'
import { formatSourceLabel, resolveEngineStyle } from '../utils'

export interface HomeTodosCardProps {
  t: TranslateFn
  isPreview?: boolean
  previewSnapshot?: TodoProjectionSnapshot | null
  onOpenPersonaRoute: (routePath: string, key?: string, cwd?: string) => void
  onOpenSettings?: () => void
  onMutationSynced?: () => void
}

function buildPreviewTodoSnapshot(): TodoProjectionSnapshot {
  const now = Date.now()
  return {
    ok: true,
    stale: false,
    degraded: false,
    updatedAt: now,
    cachedAt: now,
    timeZone: 'UTC',
    todayDateKey: '2026-12-29',
    tomorrowDateKey: '2026-12-30',
    counts: {
      totalOpen: 3,
      needsYou: 0,
      overdue: 1,
      dueScheduled: 1,
      unscheduled: 2,
      completedTotal: 1,
      completedToday: 1,
    },
    needsYouItems: [],
    dueGroups: [
      {
        dateKey: '2026-12-28',
        isToday: false,
        isTomorrow: false,
        isPastDay: true,
        overdueCount: 1,
        items: [
          {
            id: 'preview-due-1',
            title: 'Verify desktop release bundle',
            done: false,
            doneAt: 0,
            doneDateKey: '',
            doneTimeLabel: '',
            doneBy: 'unknown',
            summary: '',
            project: 'dsh-persona-panel',
            dueAt: '',
            dueDate: '2026-12-28',
            effectiveDueMs: now - 86_400_000,
            dueDateKey: '2026-12-28',
            dueTimeLabel: '',
            dueKind: 'due_date',
            isOverdue: true,
            overdueDays: 1,
            priority: 'high',
            itemType: 'task',
            needsYou: false,
            needsYouKind: '',
            needsYouReason: '',
            agentBadge: 'idle',
            agentSource: '',
            stage: '',
            progress: null,
            prUrl: '',
            route: '/tasks/preview-due-1',
            sessionRoute: '',
            cwd: '',
            createdAt: now - 172_800_000,
            updatedAt: now - 86_400_000,
          },
        ],
      },
    ],
    projectGroups: [
      {
        project: 'dsh-persona-panel',
        isUngrouped: false,
        items: [
          {
            id: 'preview-proj-1',
            title: 'Refine smoky glass & home workspace',
            done: false,
            doneAt: 0,
            doneDateKey: '',
            doneTimeLabel: '',
            doneBy: 'unknown',
            summary: '',
            project: 'dsh-persona-panel',
            dueAt: '',
            dueDate: '',
            effectiveDueMs: 0,
            dueDateKey: '',
            dueTimeLabel: '',
            dueKind: 'none',
            isOverdue: false,
            overdueDays: 0,
            priority: '',
            itemType: 'task',
            needsYou: false,
            needsYouKind: '',
            needsYouReason: '',
            agentBadge: 'working',
            agentSource: 'agy',
            stage: 'develop',
            progress: 75,
            prUrl: '',
            route: '/tasks/preview-proj-1',
            sessionRoute: '/s/local/agy-1',
            cwd: '',
            createdAt: now - 3600_000,
            updatedAt: now - 600_000,
          },
        ],
      },
    ],
    completedGroups: [
      {
        dateKey: '2026-12-29',
        isToday: true,
        defaultExpanded: false,
        items: [
          {
            id: 'preview-done-1',
            title: 'Ship Todo projection view',
            done: true,
            doneAt: now - 1800_000,
            doneDateKey: '2026-12-29',
            doneTimeLabel: '14:20',
            doneBy: 'ai',
            summary: 'All projection tests green',
            project: 'dsh-persona-panel',
            dueAt: '',
            dueDate: '',
            effectiveDueMs: 0,
            dueDateKey: '',
            dueTimeLabel: '',
            dueKind: 'none',
            isOverdue: false,
            overdueDays: 0,
            priority: '',
            itemType: 'task',
            needsYou: false,
            needsYouKind: '',
            needsYouReason: '',
            agentBadge: 'done',
            agentSource: 'persona',
            stage: '',
            progress: 100,
            prUrl: '',
            route: '/tasks/preview-done-1',
            sessionRoute: '',
            cwd: '',
            createdAt: now - 7200_000,
            updatedAt: now - 1800_000,
          },
        ],
      },
    ],
    markdownSnapshot: '',
    health: {
      online: true,
      authenticated: true,
      status: 'online',
      tasksKernel: true,
      personalTodosModule: true,
      baseUrl: 'http://127.0.0.1:18660',
    },
  }
}

function formatCompactDueTag(item: ProjectedTodoItem, group: TodoDueGroup, t: TranslateFn): string {
  const shortDate = item.dueDateKey.length >= 10 ? item.dueDateKey.slice(5) : item.dueDateKey
  const dayPart = group.isToday
    ? t('todos.dueToday')
    : group.isTomorrow
      ? t('todos.dueTomorrow')
      : shortDate
  const timePart = item.dueTimeLabel
    ? (item.dueKind === 'wait_until' ? `${t('todos.waitUntilPrefix')} ${item.dueTimeLabel}` : item.dueTimeLabel)
    : ''
  return [dayPart, timePart].filter(Boolean).join(' ')
}

export function HomeTodosCard({
  t,
  isPreview = false,
  previewSnapshot = null,
  onOpenPersonaRoute,
  onOpenSettings,
  onMutationSynced,
}: HomeTodosCardProps) {
  const {
    snapshot: liveSnapshot,
    loading,
    loadError,
    refreshing,
    creating,
    busyIds,
    undoRecord,
    undoBusy,
    banner,
    mountedRef,
    clearUndo,
    loadSnapshot,
    createTodo,
    toggleTodoDone,
    snoozeTodo,
    performUndo,
  } = useTodoProjectionController({
    t,
    isPreview,
    initialSnapshot: previewSnapshot,
    onMutationSynced,
    bannerInfoMs: 2400,
    bannerErrorMs: 4000,
    lightweight: true,
  })
  const [newTitle, setNewTitle] = React.useState('')
  const [dueToday, setDueToday] = React.useState(false)
  const [dueExpanded, setDueExpanded] = React.useState(false)
  const [projectsExpanded, setProjectsExpanded] = React.useState(false)
  const [todayDoneOpen, setTodayDoneOpen] = React.useState(false)

  const snapshot = React.useMemo(() => {
    if (previewSnapshot) return previewSnapshot
    if (isPreview) return buildPreviewTodoSnapshot()
    return liveSnapshot
  }, [isPreview, liveSnapshot, previewSnapshot])

  const handleQuickCreate = async (ev: { preventDefault?: () => void }) => {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault()
    const clean = newTitle.trim()
    if (!clean || creating || isPreview) return
    const dueDate = dueToday && snapshot?.todayDateKey ? snapshot.todayDateKey : ''
    const ok = await createTodo(clean, dueDate)
    if (ok && mountedRef.current) {
      setNewTitle('')
    }
  }

  const handleToggleDone = (item: ProjectedTodoItem) => toggleTodoDone(item)
  const handleSnooze = (item: ProjectedTodoItem, preset: 'today' | 'tomorrow' | 'nextWeek') => snoozeTodo(item, preset)
  const handleUndo = () => performUndo()

  const jumpToItem = (item: ProjectedTodoItem, preferSession = false) => {
    if (isPreview) return
    const targetRoute = preferSession && item.sessionRoute ? item.sessionRoute : item.route
    if (!targetRoute) return
    onOpenPersonaRoute(targetRoute, `todo:${item.id}`, item.cwd || '')
  }

  const writeDisabled = isPreview || Boolean(snapshot && (!snapshot.health?.online || !snapshot.health?.authenticated))

  const dueEntries = React.useMemo(() => {
    const out: Array<{ item: ProjectedTodoItem; group: TodoDueGroup }> = []
    for (const group of snapshot?.dueGroups || []) {
      for (const item of group.items) {
        out.push({ item, group })
      }
    }
    return out
  }, [snapshot?.dueGroups])

  const projectItems = React.useMemo(() => {
    const out: ProjectedTodoItem[] = []
    for (const group of snapshot?.projectGroups || []) {
      for (const item of group.items) {
        out.push(item)
      }
    }
    return out
  }, [snapshot?.projectGroups])

  const todayGroup = React.useMemo(
    () => (snapshot?.completedGroups || []).find((g) => g.isToday) || null,
    [snapshot?.completedGroups],
  )
  const todayCompletedItems = todayGroup?.items || []
  const todayCompletedCount = snapshot?.counts.completedToday ?? todayCompletedItems.length

  const visibleDueEntries = dueExpanded ? dueEntries : dueEntries.slice(0, HOME_TODOS_DUE_DEFAULT_LIMIT)
  const hiddenDueCount = Math.max(0, dueEntries.length - HOME_TODOS_DUE_DEFAULT_LIMIT)
  const visibleProjectItems = projectsExpanded ? projectItems : projectItems.slice(0, HOME_TODOS_PROJECT_DEFAULT_LIMIT)
  const hiddenProjectCount = Math.max(0, projectItems.length - HOME_TODOS_PROJECT_DEFAULT_LIMIT)

  const hasAnyItems = Boolean(
    snapshot &&
      (snapshot.needsYouItems.length > 0 ||
        dueEntries.length > 0 ||
        projectItems.length > 0 ||
        snapshot.completedGroups.length > 0),
  )

  const dotTone = (snapshot?.counts.needsYou || 0) > 0
    ? 'alert'
    : (snapshot?.counts.overdue || 0) > 0
      ? 'warn'
      : 'active'

  const renderAgentBadge = (item: ProjectedTodoItem) => {
    if (item.done) {
      if (item.doneBy === 'ai') {
        return h('span', { className: 'dsh-todos-badge', 'data-badge': 'done_ai' }, t('todos.badgeDoneAi'))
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
        'data-action': 'home-jump-agent',
        onClick: () => jumpToItem(item, item.agentBadge === 'working'),
      },
      item.agentBadge === 'working' && h('span', { className: 'dsh-todos-pulse-dot', 'aria-hidden': 'true' }),
      h('span', null, `${label}${progressSuffix}`),
    )
  }

  const renderRow = (
    item: ProjectedTodoItem,
    context: 'due' | 'project' | 'completed',
    dueGroup?: TodoDueGroup,
  ) => {
    const isBusy = Boolean(busyIds[item.id])
    const overdueLabel = item.isOverdue
      ? (item.overdueDays > 0
          ? t('todos.overdueDays').replace('{n}', String(item.overdueDays))
          : t('todos.overdueToday'))
      : ''
    const dueTag = context === 'due' && dueGroup ? formatCompactDueTag(item, dueGroup, t) : ''

    return h(
      'div',
      {
        key: item.id,
        className: 'dsh-home-todo-row',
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
          'data-action': 'home-toggle-todo',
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
            dueTag && h('span', { className: 'dsh-todos-time-tag' }, dueTag),
            h('span', { className: 'dsh-todos-item-title' }, item.title),
            item.priority === 'high' &&
              !item.done &&
              h('span', { className: 'dsh-todos-badge', 'data-badge': 'priority_high' }, t('todos.priorityHigh')),
            overdueLabel &&
              h('span', { className: 'dsh-todos-badge', 'data-badge': 'overdue' }, overdueLabel),
            renderAgentBadge(item),
            item.agentSource &&
              !item.done &&
              h(
                'span',
                {
                  className: 'dsh-unified-ws-badge',
                  'data-source': item.agentSource,
                  style: resolveEngineStyle(item.agentSource),
                },
                formatSourceLabel(item.agentSource),
              ),
            item.project && h('span', { className: 'dsh-todos-project-tag' }, item.project),
          ),
          context === 'completed' && item.summary &&
            h('div', { className: 'dsh-todos-item-summary' }, item.summary),
        ),
      ),
      !item.done &&
        h(
          'div',
          { className: 'dsh-todos-item-actions' },
          context === 'due' &&
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-todos-mini-btn',
                'data-action': 'home-snooze-todo',
                'data-accent': item.isOverdue ? 'amber' : undefined,
                disabled: writeDisabled || isBusy,
                onClick: () => void handleSnooze(item, 'tomorrow'),
              },
              t('todos.snoozeTomorrow'),
            ),
          context === 'project' &&
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-todos-mini-btn',
                'data-action': 'home-snooze-today',
                disabled: writeDisabled || isBusy,
                onClick: () => void handleSnooze(item, 'today'),
              },
              t('todos.snoozeToday'),
            ),
          item.route &&
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-todos-mini-btn',
                'data-action': 'home-open-todo',
                title: t('todos.openTask'),
                onClick: () => jumpToItem(item, false),
              },
              '↗',
            ),
        ),
    )
  }

  return h(
    'section',
    {
      key: 'todos',
      className: 'dsh-home-glass dsh-home-panel',
      'data-module': 'home-todos',
      'data-section-id': 'todos',
    },
    h(
      'div',
      { className: 'dsh-home-panel-head' },
      h(
        'span',
        { className: 'dsh-home-panel-title' },
        h('span', { className: 'dsh-home-panel-dot', 'data-tone': dotTone }),
        h('span', null, t('home.todosTitle')),
        snapshot &&
          h(
            'span',
            { className: 'dsh-home-todo-pills', 'data-role': 'home-todo-counts' },
            snapshot.counts.needsYou > 0 &&
              h(
                'span',
                { className: 'dsh-home-todo-pill', 'data-tone': 'needs', 'data-stat': 'needs' },
                t('home.todosStatNeeds').replace('{n}', String(snapshot.counts.needsYou)),
              ),
            snapshot.counts.overdue > 0 &&
              h(
                'span',
                { className: 'dsh-home-todo-pill', 'data-tone': 'overdue', 'data-stat': 'overdue' },
                t('home.todosStatOverdue').replace('{n}', String(snapshot.counts.overdue)),
              ),
            h(
              'span',
              { className: 'dsh-home-todo-pill', 'data-stat': 'active' },
              t('home.todosStatActive').replace('{n}', String(snapshot.counts.totalOpen)),
            ),
            h(
              'span',
              { className: 'dsh-home-todo-pill', 'data-tone': 'done', 'data-stat': 'done-today' },
              t('home.todosStatDoneToday').replace('{n}', String(todayCompletedCount)),
            ),
          ),
      ),
      h(
        'span',
        { className: 'dsh-home-panel-head-right' },
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-home-quota-card-refresh-btn',
            'data-action': 'home-refresh-todos',
            title: refreshing ? t('todos.refreshing') : t('todos.refresh'),
            'aria-label': refreshing ? t('todos.refreshing') : t('todos.refresh'),
            disabled: isPreview || refreshing,
            onClick: () => void loadSnapshot(true),
          },
          h(QuotaRefreshIcon, { spinning: refreshing }),
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-home-todo-link',
            'data-action': 'open-full-todos',
            onClick: () => !isPreview && onOpenPersonaRoute(TODOS_ROUTE, 'persona:todos'),
          },
          `${t('home.todosFullLink')} ↗`,
        ),
      ),
    ),

    // Quick one-line create bar
    h(
      'form',
      {
        className: 'dsh-home-todo-quick',
        'data-module': 'home-todo-quick-add',
        onSubmit: handleQuickCreate,
      },
      h('input', {
        type: 'text',
        className: 'dsh-home-todo-input',
        'data-role': 'home-todo-input',
        value: newTitle,
        placeholder: t('home.todosQuickPh'),
        disabled: writeDisabled || creating,
        onChange: (ev: any) => setNewTitle(ev.target.value),
      }),
      h(
        'button',
        {
          type: 'button',
          className: 'dsh-home-todo-due-toggle',
          'data-action': 'home-todo-due-today',
          'aria-pressed': dueToday,
          disabled: writeDisabled || creating,
          onClick: () => setDueToday((v) => !v),
        },
        t('todos.dueToday'),
      ),
      h(
        'button',
        {
          type: 'submit',
          className: 'dsh-home-todo-add-btn',
          'data-action': 'home-submit-todo',
          disabled: writeDisabled || creating || !newTitle.trim(),
        },
        creating ? t('todos.creating') : t('home.todosQuickAdd'),
      ),
    ),

    snapshot?.stale &&
      h(
        'div',
        { className: 'dsh-todos-banner', 'data-banner': 'home-todo-stale', role: 'status' },
        h('span', null, t('todos.staleBanner')),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-todos-mini-btn',
            'data-action': 'home-retry-todos',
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
        { className: 'dsh-home-todo-undo', 'data-panel': 'home-todo-undo', role: 'status' },
        h('span', null, undoRecord.message),
        h(
          'div',
          { className: 'dsh-todos-undo-actions' },
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-todos-mini-btn',
              'data-accent': 'amber',
              'data-action': 'home-undo-todo',
              disabled: undoBusy || Boolean(busyIds[undoRecord.todoId]),
              onClick: () => handleUndo(),
            },
            t('todos.undoBtn'),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-todos-mini-btn',
              'data-action': 'home-dismiss-undo',
              onClick: clearUndo,
            },
            t('todos.undoDismiss'),
          ),
        ),
      ),

    loading && !snapshot &&
      h('div', { className: 'dsh-home-empty-clean', role: 'status' }, t('todos.loading')),

    !loading && !snapshot && loadError &&
      h(
        'div',
        {
          className: 'dsh-home-empty-clean',
          'data-degraded-status': 'load-error',
          role: 'alert',
          style: { justifyContent: 'space-between', flexWrap: 'wrap' },
        },
        h('span', null, t('todos.loadErrorTitle')),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-todos-mini-btn',
            'data-action': 'home-retry-todos',
            disabled: refreshing,
            onClick: () => void loadSnapshot(true),
          },
          t('todos.retry'),
        ),
      ),

    !loading && snapshot && snapshot.degraded && !hasAnyItems &&
      h(
        'div',
        {
          className: 'dsh-home-empty-clean',
          'data-degraded-status': snapshot.health.status,
          style: { justifyContent: 'space-between', flexWrap: 'wrap' },
        },
        h(
          'span',
          null,
          snapshot.health.status === 'unauthenticated'
            ? t('todos.unauthTitle')
            : snapshot.health.status === 'blocked'
              ? t('todos.blockedTitle')
              : t('todos.offlineTitle'),
        ),
        h(
          'span',
          { style: { display: 'inline-flex', gap: '6px' } },
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-todos-mini-btn',
              'data-action': 'home-retry-todos',
              disabled: refreshing,
              onClick: () => void loadSnapshot(true),
            },
            t('todos.retry'),
          ),
          onOpenSettings &&
            (snapshot.health.status === 'unauthenticated' || snapshot.health.status === 'blocked') &&
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-todos-mini-btn',
                'data-action': 'home-todos-open-settings',
                onClick: onOpenSettings,
              },
              t('todos.openSettings'),
            ),
        ),
      ),

    snapshot &&
      (!snapshot.degraded || hasAnyItems) &&
      h(
        'div',
        { className: 'dsh-home-stack' },
        // 1. Pinned DDL items
        dueEntries.length > 0 &&
          h(
            'div',
            { className: 'dsh-home-stack', 'data-home-todo-group': 'due' },
            h(
              'div',
              { className: 'dsh-home-todo-subhead' },
              h('span', null, t('home.todosGroupDue')),
              h('span', { className: 'dsh-att-sec-badge' }, String(dueEntries.length)),
            ),
            visibleDueEntries.map(({ item, group }) => renderRow(item, 'due', group)),
            hiddenDueCount > 0 &&
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-home-more-btn',
                  'data-action': 'toggle-home-due-todos',
                  'aria-expanded': dueExpanded,
                  onClick: () => setDueExpanded((v) => !v),
                },
                dueExpanded
                  ? t('home.todosCollapse')
                  : t('home.todosExpandMore').replace('{n}', String(hiddenDueCount)),
              ),
          ),

        // 2. Featured project todos
        projectItems.length > 0 &&
          h(
            'div',
            { className: 'dsh-home-stack', 'data-home-todo-group': 'projects' },
            h(
              'div',
              { className: 'dsh-home-todo-subhead' },
              h('span', null, t('home.todosGroupProjects')),
              h('span', { className: 'dsh-att-sec-badge' }, String(projectItems.length)),
            ),
            visibleProjectItems.map((item) => renderRow(item, 'project')),
            hiddenProjectCount > 0 &&
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-home-more-btn',
                  'data-action': 'toggle-home-project-todos',
                  'aria-expanded': projectsExpanded,
                  onClick: () => setProjectsExpanded((v) => !v),
                },
                projectsExpanded
                  ? t('home.todosCollapse')
                  : t('home.todosExpandMore').replace('{n}', String(hiddenProjectCount)),
              ),
          ),

        // Empty open state
        dueEntries.length === 0 &&
          projectItems.length === 0 &&
          !snapshot.degraded &&
          h(
            'div',
            { className: 'dsh-home-empty-clean' },
            h('span', { className: 'dsh-home-empty-check', 'aria-hidden': 'true' }, '✓'),
            h('span', null, t('home.todosEmpty')),
          ),

        // 3. Collapsible Today Completed Footer Summary
        h(
          'div',
          { className: 'dsh-home-todo-done-bar', 'data-home-todo-group': 'completed-today' },
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-home-todo-done-toggle',
              'data-action': 'toggle-home-completed-today',
              'aria-expanded': todayDoneOpen && todayCompletedItems.length > 0,
              disabled: todayCompletedItems.length === 0,
              onClick: () => todayCompletedItems.length > 0 && setTodayDoneOpen((v) => !v),
            },
            h(
              'span',
              null,
              `✓ ${t('home.todosDoneTodaySummary').replace('{n}', String(todayCompletedCount))}`,
            ),
            todayCompletedItems.length > 0 &&
              h('span', { 'aria-hidden': 'true' }, todayDoneOpen ? '▴' : '▾'),
          ),
          todayDoneOpen &&
            todayCompletedItems.length > 0 &&
            h(
              'div',
              { className: 'dsh-home-stack', 'data-role': 'home-completed-today-list' },
              todayCompletedItems.map((item) => renderRow(item, 'completed')),
            ),
        ),
      ),
  )
}
