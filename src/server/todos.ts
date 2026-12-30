import { randomUUID } from 'node:crypto'
import {
  buildSessionStatusIndex,
  clearAttentionCache,
  clipText,
  computeTodoProgress,
  parseTimestamp,
  pickTodoRoute,
  resolveTodoStatus,
  todoNeedsAttention,
  type ResolvedTodoAgent,
} from './attention'
import { readLocalPersonaConfig, type PersonaConfig } from './config'
import {
  DEFAULT_TODOS_CACHE_TTL_MS,
  MAX_PARSE_CACHE_ENTRIES,
  classifySource,
  folderName,
} from './constants'
import { extractErrorCode, logWarn, type LogOptions } from './logger'
import { personaHeaders, supportsTasksKernel } from './protocol'
import { sanitizeHttpUrl } from './security'
import {
  clearRawSessionsCache,
  fetchRawPersonaSessions,
  type RawPersonaSession,
  type SessionTrackerLike,
} from './sessions'
import type {
  ProjectedTodoItem,
  TodoAgentStatusBadge,
  TodoCompletedGroup,
  TodoDueGroup,
  TodoDueKind,
  TodoMutationResult,
  TodoProjectGroup,
  TodoProjectionHealth,
  TodoProjectionSnapshot,
} from '../shared/types'

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/
const SAFE_TODO_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/
const DAY_MS = 24 * 60 * 60 * 1000
const NON_PROJECT_COLON_PREFIXES = new Set([
  'http',
  'https',
  'file',
  're',
  'fw',
  'fwd',
  'todo',
  'wip',
  'note',
  'fix',
  'feat',
  'chore',
  'docs',
  'test',
  'refactor',
  'bug',
])

export interface GetTodoProjectionOptions extends LogOptions {
  config?: PersonaConfig
  now?: number
  timeZone?: string
  cacheTtlMs?: number
  bypassCache?: boolean
  includeMarkdown?: boolean
  fetchImpl?: typeof fetch
  timeoutMs?: number
  tracker?: SessionTrackerLike | null
}

export interface ProjectTodosInput {
  rawTodos: Record<string, unknown>[]
  rawSessions?: RawPersonaSession[]
  sessionsAvailable?: boolean
  personalSections?: Map<string, string>
  now?: number
  timeZone?: string
  tasksKernel?: boolean
  personalTodosModule?: boolean
  includeMarkdown?: boolean
  health?: Partial<TodoProjectionHealth>
  stale?: boolean
  degraded?: boolean
  degradedReason?: string
  cachedAt?: number | null
}

export interface RenderTodoMarkdownLabels {
  heading?: string
  generatedAtLabel?: string
  needsYouHeading?: string
  dueHeadingPrefix?: string
  todaySuffix?: string
  tomorrowSuffix?: string
  overdueTag?: string
  projectsHeading?: string
  ungroupedHeading?: string
  completedHeadingPrefix?: string
  completedHeadingSuffix?: string
  aiDoneTag?: string
  emptyHint?: string
}

export interface HandleTodosMutationOptions extends GetTodoProjectionOptions {
  includeSnapshot?: boolean
  postWriteTimeoutMs?: number
}

interface FetchJsonOut {
  ok: boolean
  status: number
  data: Record<string, unknown> | null
  error?: string
}

interface TodosCacheEntry {
  fetchedAt: number
  epoch: number
  seq: number
  snapshot: TodoProjectionSnapshot
}

let todosMutationEpoch = 0
let todosFetchSeq = 0
const todosSnapshotCache = new Map<string, TodosCacheEntry>()
const lastValidTodosSnapshots = new Map<string, TodosCacheEntry>()

function putBoundedCache(
  map: Map<string, TodosCacheEntry>,
  key: string,
  entry: TodosCacheEntry,
): void {
  if (map.has(key)) {
    map.delete(key)
  } else if (map.size >= MAX_PARSE_CACHE_ENTRIES) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) map.delete(oldest)
  }
  map.set(key, entry)
}

export function clearTodosCache(): void {
  todosMutationEpoch += 1
  todosSnapshotCache.clear()
  lastValidTodosSnapshots.clear()
  clearRawSessionsCache()
}

export function isValidTimeZone(candidate: unknown): candidate is string {
  if (typeof candidate !== 'string') return false
  const trimmed = candidate.trim()
  if (!trimmed || trimmed.length > 80) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed })
    return true
  } catch {
    return false
  }
}

export function resolveSafeTimeZone(preferred?: unknown, fallback?: unknown): string {
  if (isValidTimeZone(preferred)) return preferred.trim()
  if (isValidTimeZone(fallback)) return fallback.trim()
  try {
    const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (isValidTimeZone(localTz)) return localTz
  } catch {}
  return 'UTC'
}

function extractDateTimeParts(
  ms: number,
  timeZone: string,
): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
  let year = 1970
  let month = 1
  let day = 1
  let hour = 0
  let minute = 0
  let second = 0
  for (const p of dtf.formatToParts(new Date(ms))) {
    if (p.type === 'year') year = Number(p.value)
    else if (p.type === 'month') month = Number(p.value)
    else if (p.type === 'day') day = Number(p.value)
    else if (p.type === 'hour') hour = Number(p.value) % 24
    else if (p.type === 'minute') minute = Number(p.value)
    else if (p.type === 'second') second = Number(p.value)
  }
  return { year, month, day, hour, minute, second }
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function formatDateKeyInTimeZone(ms: number, timeZone: string): string {
  if (!Number.isFinite(ms) || ms <= 0) return ''
  const tz = resolveSafeTimeZone(timeZone)
  const { year, month, day } = extractDateTimeParts(ms, tz)
  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`
}

export function formatClockInTimeZone(ms: number, timeZone: string): string {
  if (!Number.isFinite(ms) || ms <= 0) return ''
  const tz = resolveSafeTimeZone(timeZone)
  const { hour, minute } = extractDateTimeParts(ms, tz)
  return `${pad2(hour)}:${pad2(minute)}`
}

export function isValidDateKey(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_KEY_RE.test(value.trim())) return false
  const [y, m, d] = value.trim().split('-').map(Number)
  if (m < 1 || m > 12 || d < 1 || d > 31) return false
  const probe = new Date(Date.UTC(y, m - 1, d))
  return (
    probe.getUTCFullYear() === y &&
    probe.getUTCMonth() === m - 1 &&
    probe.getUTCDate() === d
  )
}

export function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  if (!isValidDateKey(dateKey)) return ''
  const [y, m, d] = dateKey.split('-').map(Number)
  const shifted = new Date(Date.UTC(y, m - 1, d + Math.trunc(deltaDays)))
  return `${String(shifted.getUTCFullYear()).padStart(4, '0')}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`
}

export function diffCalendarDays(fromDateKey: string, toDateKey: string): number {
  if (!isValidDateKey(fromDateKey) || !isValidDateKey(toDateKey)) return 0
  const [fy, fm, fd] = fromDateKey.split('-').map(Number)
  const [ty, tm, td] = toDateKey.split('-').map(Number)
  const fromUtc = Date.UTC(fy, fm - 1, fd)
  const toUtc = Date.UTC(ty, tm - 1, td)
  return Math.round((toUtc - fromUtc) / DAY_MS)
}

function localPartsAsUtcMs(utcMs: number, timeZone: string): number {
  const { year, month, day, hour, minute, second } = extractDateTimeParts(utcMs, timeZone)
  return Date.UTC(year, month - 1, day, hour, minute, second, 0)
}

export function endOfDayInTimeZone(dateKey: string, timeZone: string): number {
  if (!isValidDateKey(dateKey)) return 0
  const tz = resolveSafeTimeZone(timeZone)
  const [y, m, d] = dateKey.split('-').map(Number)
  const targetAsUtc = Date.UTC(y, m - 1, d, 23, 59, 59, 0)
  const offset1 = localPartsAsUtcMs(targetAsUtc, tz) - targetAsUtc
  const guess1 = targetAsUtc - offset1
  const offset2 = localPartsAsUtcMs(guess1, tz) - guess1
  return targetAsUtc - offset2 + 999
}

export function inferProjectFromTitle(rawTitle: string): string {
  const trimmed = typeof rawTitle === 'string' ? rawTitle.trim() : ''
  if (!trimmed) return ''
  const bracketMatch = trimmed.match(/^(?:\[([^[\]\r\n]{1,24})\]|【([^【】\r\n]{1,24})】)\s*\S/)
  if (bracketMatch) {
    return (bracketMatch[1] || bracketMatch[2] || '').trim()
  }
  const colonMatch = trimmed.match(/^([^\s:/\\[\]【】]{2,18})\s*[:：]\s+\S/)
  if (colonMatch) {
    const candidate = colonMatch[1].trim()
    if (!NON_PROJECT_COLON_PREFIXES.has(candidate.toLowerCase())) {
      return candidate
    }
  }
  return ''
}

function cleanFirstMeaningfulLine(rawText: unknown, titleToSkip = ''): string {
  if (typeof rawText !== 'string' || !rawText.trim()) return ''
  const normTitle = titleToSkip.replace(/\s+/g, ' ').trim().toLowerCase()
  for (const rawLine of rawText.split(/\r?\n/)) {
    let line = rawLine.trim()
    if (!line) continue
    line = line
      .replace(/^#{1,6}\s+/, '')
      .replace(/^[-*+>]\s+(\[[ xX]\]\s+)?/, '')
      .trim()
    if (!line) continue
    if (normTitle && line.toLowerCase() === normTitle) continue
    return clipText(line, 180)
  }
  return ''
}

export function extractTodoSummary(todo: Record<string, unknown>, isDone: boolean): string {
  const title = typeof todo?.title === 'string' ? todo.title : ''
  const resultReport = todo?.result_report as Record<string, unknown> | undefined
  const supervision = todo?.supervision as Record<string, unknown> | undefined
  const reviews = Array.isArray(supervision?.reviews)
    ? (supervision.reviews as Array<Record<string, unknown>>)
    : []
  const lastReview = reviews.length > 0 ? reviews[reviews.length - 1] : undefined

  if (isDone) {
    const doneCandidates = [
      todo?.done_reason,
      resultReport?.summary,
      lastReview?.note,
      lastReview?.reason,
      todo?.notes_preview,
    ]
    for (const c of doneCandidates) {
      const cleaned = cleanFirstMeaningfulLine(c, title)
      if (cleaned) return cleaned
    }
    return cleanFirstMeaningfulLine(todo?.notes, title)
  }

  const progress = supervision?.progress as Record<string, unknown> | undefined
  const parked = supervision?.parked as Record<string, unknown> | undefined
  const waitObj = (todo?.primary_wait || todo?.wait) as Record<string, unknown> | undefined
  const openCandidates = [
    progress?.text,
    parked?.reason,
    waitObj && !waitObj.resolved_at && waitObj.active !== false
      ? (waitObj.reason || waitObj.summary || waitObj.label)
      : '',
    todo?.notes_preview,
  ]
  for (const c of openCandidates) {
    const cleaned = cleanFirstMeaningfulLine(c, title)
    if (cleaned) return cleaned
  }
  return cleanFirstMeaningfulLine(todo?.notes, title)
}

function extractWaitUntilMs(todo: Record<string, unknown>): number {
  for (const candidate of [todo?.primary_wait, todo?.wait]) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) continue
    const obj = candidate as Record<string, unknown>
    if (obj.resolved_at || obj.active === false) continue
    const ms = parseTimestamp(obj.until)
    if (ms > 0) return ms
  }
  const supervision = todo?.supervision as Record<string, unknown> | undefined
  const parked = supervision?.parked as Record<string, unknown> | undefined
  if (parked) {
    const ms = parseTimestamp(parked.until)
    if (ms > 0) return ms
  }
  return 0
}

function classifyDoneBy(todo: Record<string, unknown>): 'ai' | 'user' | 'unknown' {
  const rawDoneBy = typeof todo?.done_by === 'string' ? todo.done_by.trim().toLowerCase() : ''
  const hasAiFootprint = Boolean(
    todo?.result_report ||
      todo?.supervision ||
      (Array.isArray(todo?.agents) && todo.agents.length > 0) ||
      (Array.isArray(todo?.lineage) && todo.lineage.length > 0),
  )
  if (rawDoneBy === 'agent' || rawDoneBy === 'assistant' || rawDoneBy === 'supervisor' || rawDoneBy === 'auto') {
    return 'ai'
  }
  if (rawDoneBy === 'user' || rawDoneBy === 'owner' || rawDoneBy === 'human') {
    return hasAiFootprint && Boolean(todo?.result_report) ? 'ai' : 'user'
  }
  if (hasAiFootprint) return 'ai'
  if (todo?.item_type === 'personal') return 'user'
  return 'unknown'
}

function resolveAgentBadge({
  todo,
  isDone,
  attn,
  boundAgents,
  sessionsAvailable,
  now,
}: {
  todo: Record<string, unknown>
  isDone: boolean
  attn: { kind: string; reason: string } | null
  boundAgents: ResolvedTodoAgent[]
  sessionsAvailable: boolean
  now: number
}): TodoAgentStatusBadge {
  if (isDone) return 'done'
  if (attn) {
    if (attn.kind === 'todo-blocked') return 'paused'
    return 'needs_you'
  }
  const phase = typeof todo?.phase === 'string' ? todo.phase.trim().toLowerCase() : ''
  const supervision = todo?.supervision as Record<string, unknown> | undefined
  const parked = supervision?.parked as Record<string, unknown> | undefined
  const somedayMs = parseTimestamp(todo?.someday_until)
  if (
    phase === 'paused' ||
    phase === 'stopped' ||
    phase === 'blocked' ||
    parked?.watch_stopped === true ||
    (somedayMs > now)
  ) {
    return 'paused'
  }
  if (supervision?.auto_review_running === true) {
    return 'working'
  }
  const baseStatus = resolveTodoStatus({ todo, attn: null, boundAgents, sessionsAvailable })
  if (baseStatus === 'working') return 'working'
  if (baseStatus === 'waiting') return 'waiting_external'
  return 'idle'
}

function mapNeedsYouKind(attnKind: string): string {
  if (attnKind === 'todo-ask') return 'ask'
  if (attnKind === 'todo-review') return 'review'
  if (attnKind === 'todo-wait') return 'approval'
  if (attnKind === 'todo-blocked') return 'blocked'
  return attnKind
}

export function renderTodoProjectionMarkdown(
  snapshot: Pick<
    TodoProjectionSnapshot,
    | 'todayDateKey'
    | 'tomorrowDateKey'
    | 'timeZone'
    | 'needsYouItems'
    | 'dueGroups'
    | 'projectGroups'
    | 'completedGroups'
  >,
  labels: RenderTodoMarkdownLabels = {},
): string {
  const heading = labels.heading || '# 每日 TODO（只读快照）'
  const generatedLabel = labels.generatedAtLabel || `> 快照日期：${snapshot.todayDateKey}（${snapshot.timeZone}）`
  const needsYouHeading = labels.needsYouHeading || '## 需你拍板'
  const duePrefix = labels.dueHeadingPrefix || '## 截止 · '
  const todaySuffix = labels.todaySuffix || '（今天）'
  const tomorrowSuffix = labels.tomorrowSuffix || '（明天）'
  const overdueTag = labels.overdueTag || '已逾期'
  const projectsHeading = labels.projectsHeading || '## 按项目待办'
  const ungroupedHeading = labels.ungroupedHeading || '未分组'
  const completedPrefix = labels.completedHeadingPrefix || '## 已完成（'
  const completedSuffix = labels.completedHeadingSuffix || '）'
  const aiDoneTag = labels.aiDoneTag || 'AI'
  const emptyHint = labels.emptyHint || '_当前暂无待办事项_'

  const lines: string[] = [heading, '', generatedLabel]
  let hasAnyContent = false

  if (snapshot.needsYouItems.length > 0) {
    hasAnyContent = true
    lines.push('', needsYouHeading)
    for (const item of snapshot.needsYouItems) {
      const tags: string[] = []
      if (item.project) tags.push(`[${item.project}]`)
      if (item.dueDateKey) {
        tags.push(`DDL ${item.dueDateKey}${item.dueTimeLabel ? ` ${item.dueTimeLabel}` : ''}`)
      }
      if (item.isOverdue) tags.push(overdueTag)
      const suffix = tags.length > 0 ? ` (${tags.join(' · ')})` : ''
      const reason = item.needsYouReason ? ` — ${item.needsYouReason}` : ''
      lines.push(`- [ ] **${item.title}**${suffix}${reason}`)
    }
  }

  for (const group of snapshot.dueGroups) {
    if (group.items.length === 0) continue
    hasAnyContent = true
    const dayTag = group.isToday ? todaySuffix : (group.isTomorrow ? tomorrowSuffix : '')
    lines.push('', `${duePrefix}${group.dateKey}${dayTag}`)
    for (const item of group.items) {
      const meta: string[] = []
      if (item.dueTimeLabel) meta.push(item.dueTimeLabel)
      if (item.project) meta.push(item.project)
      if (item.isOverdue) meta.push(overdueTag)
      const metaText = meta.length > 0 ? `（${meta.join(' · ')}）` : ''
      lines.push(`- [ ] ${item.title}${metaText}`)
    }
  }

  const nonEmptyProjects = snapshot.projectGroups.filter((g) => g.items.length > 0)
  if (nonEmptyProjects.length > 0) {
    hasAnyContent = true
    lines.push('', projectsHeading)
    for (const group of nonEmptyProjects) {
      const groupTitle = group.isUngrouped ? ungroupedHeading : group.project
      lines.push('', `### ${groupTitle}`)
      for (const item of group.items) {
        lines.push(`- [ ] ${item.title}`)
      }
    }
  }

  for (const group of snapshot.completedGroups) {
    if (group.items.length === 0) continue
    hasAnyContent = true
    lines.push('', `${completedPrefix}${group.dateKey}${completedSuffix}`)
    for (const item of group.items) {
      const meta: string[] = []
      if (item.doneTimeLabel) meta.push(item.doneTimeLabel)
      if (item.doneBy === 'ai') meta.push(aiDoneTag)
      if (item.project) meta.push(item.project)
      const metaText = meta.length > 0 ? `（${meta.join(' · ')}）` : ''
      const summaryText = item.summary ? ` — ${item.summary}` : ''
      lines.push(`- [x] ${item.title}${metaText}${summaryText}`)
    }
  }

  if (!hasAnyContent) {
    lines.push('', emptyHint)
  }

  return lines.join('\n') + '\n'
}

export function projectTodosPayload(input: ProjectTodosInput): TodoProjectionSnapshot {
  const now = typeof input.now === 'number' && Number.isFinite(input.now) ? input.now : Date.now()
  const timeZone = resolveSafeTimeZone(input.timeZone)
  const todayDateKey = formatDateKeyInTimeZone(now, timeZone)
  const tomorrowDateKey = addDaysToDateKey(todayDateKey, 1)
  const tasksKernel = input.tasksKernel === true
  const personalTodosModule = input.personalTodosModule === true
  const rawSessions = Array.isArray(input.rawSessions) ? input.rawSessions : []
  const sessionStatusIndex = buildSessionStatusIndex(rawSessions)
  const sessionsAvailable = input.sessionsAvailable === true
  const personalSections = input.personalSections || new Map<string, string>()

  const needsYouItems: ProjectedTodoItem[] = []
  const dueBucketMap = new Map<string, ProjectedTodoItem[]>()
  const projectBucketMap = new Map<string, ProjectedTodoItem[]>()
  const ungroupedItems: ProjectedTodoItem[] = []
  const completedBucketMap = new Map<string, ProjectedTodoItem[]>()

  let totalOpen = 0
  let overdueCount = 0
  let dueScheduledCount = 0
  let unscheduledCount = 0
  let completedTotal = 0

  const rawTodos = Array.isArray(input.rawTodos) ? input.rawTodos : []

  for (const todo of rawTodos) {
    if (!todo || typeof todo !== 'object' || Array.isArray(todo)) continue
    const id = typeof todo.id === 'string' ? todo.id.trim() : ''
    if (!id) continue
    if (todo.cancelled_at) continue
    if (todo.schedule_only === true) continue

    const title = clipText(todo.title || id, 160) || id
    const createdAt = parseTimestamp(todo.created_at)
    const updatedAt = parseTimestamp(todo.updated_at) || createdAt
    const doneAtRaw = parseTimestamp(todo.done_at)
    const isDone = Boolean(todo.done_at) || doneAtRaw > 0
    const doneAt = isDone ? (doneAtRaw || updatedAt || now) : 0

    const { todoRoute, sessionRoute, activeAgent, boundAgents } = pickTodoRoute(
      todo,
      sessionStatusIndex,
      tasksKernel,
    )

    const lineage = Array.isArray(todo.lineage) ? (todo.lineage as Array<Record<string, unknown>>) : []
    const currentWorker = lineage.find((w) => w && w.current === true)
    const rawAgentName = activeAgent?.agent || (typeof currentWorker?.agent === 'string' ? currentWorker.agent : '')
    const agentSource = rawAgentName
      ? (classifySource({ agent: rawAgentName }, { includePersona: false }) || 'persona')
      : (boundAgents.length > 0 || todo.supervision ? 'persona' : '')

    const explicitProject = clipText(
      todo.project ||
        personalSections.get(id) ||
        todo.effective_direction_name ||
        (activeAgent?.cwd ? folderName(activeAgent.cwd, '') : '') ||
        '',
      48,
    )
    const project = explicitProject || clipText(inferProjectFromTitle(title), 48)

    const rawDueAtStr = typeof todo.due_at === 'string' && parseTimestamp(todo.due_at) > 0
      ? todo.due_at.trim()
      : ''
    const rawDueDateStr = typeof todo.due_date === 'string' && isValidDateKey(todo.due_date)
      ? todo.due_date.trim()
      : ''

    let dueKind: TodoDueKind = 'none'
    let effectiveDueMs = 0
    let dueDateKey = ''
    let dueTimeLabel = ''

    if (rawDueAtStr) {
      dueKind = 'due_at'
      effectiveDueMs = parseTimestamp(rawDueAtStr)
      dueDateKey = formatDateKeyInTimeZone(effectiveDueMs, timeZone)
      dueTimeLabel = formatClockInTimeZone(effectiveDueMs, timeZone)
    } else if (rawDueDateStr) {
      dueKind = 'due_date'
      dueDateKey = rawDueDateStr
      effectiveDueMs = endOfDayInTimeZone(rawDueDateStr, timeZone)
      dueTimeLabel = ''
    } else if (!isDone) {
      const waitUntilMs = extractWaitUntilMs(todo)
      if (waitUntilMs > 0) {
        dueKind = 'wait_until'
        effectiveDueMs = waitUntilMs
        dueDateKey = formatDateKeyInTimeZone(waitUntilMs, timeZone)
        dueTimeLabel = formatClockInTimeZone(waitUntilMs, timeZone)
      }
    }

    const isOverdue = !isDone && effectiveDueMs > 0 && now > effectiveDueMs
    const overdueDays = isOverdue && dueDateKey
      ? Math.max(0, diffCalendarDays(dueDateKey, todayDateKey))
      : 0

    const attn = !isDone ? todoNeedsAttention(todo) : null
    const agentBadge = resolveAgentBadge({
      todo,
      isDone,
      attn,
      boundAgents,
      sessionsAvailable,
      now,
    })
    const isNeedsYou = !isDone && Boolean(attn)
    const summary = extractTodoSummary(todo, isDone)
    const doneDateKey = isDone ? formatDateKeyInTimeZone(doneAt, timeZone) : ''
    const doneTimeLabel = isDone ? formatClockInTimeZone(doneAt, timeZone) : ''
    const doneBy = isDone ? classifyDoneBy(todo) : 'unknown'

    const item: ProjectedTodoItem = {
      id,
      title,
      done: isDone,
      doneAt,
      doneDateKey,
      doneTimeLabel,
      doneBy,
      summary,
      project,
      dueAt: rawDueAtStr,
      dueDate: rawDueDateStr,
      effectiveDueMs,
      dueDateKey,
      dueTimeLabel,
      dueKind,
      isOverdue,
      overdueDays,
      priority: typeof todo.priority === 'string' ? todo.priority.trim().toLowerCase() : '',
      itemType: typeof todo.item_type === 'string' ? todo.item_type.trim().toLowerCase() : '',
      needsYou: isNeedsYou,
      needsYouKind: attn ? mapNeedsYouKind(attn.kind) : '',
      needsYouReason: attn ? attn.reason : '',
      agentBadge,
      agentSource,
      stage: typeof todo.stage === 'string' ? todo.stage.trim() : '',
      progress: computeTodoProgress(todo),
      prUrl: sanitizeHttpUrl(todo.pr_url),
      route: todoRoute,
      sessionRoute,
      cwd: activeAgent?.cwd || '',
      createdAt,
      updatedAt,
    }

    if (isDone) {
      completedTotal += 1
      const key = doneDateKey || todayDateKey
      const bucket = completedBucketMap.get(key)
      if (bucket) bucket.push(item)
      else completedBucketMap.set(key, [item])
      continue
    }

    totalOpen += 1
    if (isOverdue) overdueCount += 1

    if (isNeedsYou) {
      needsYouItems.push(item)
      continue
    }

    if (dueDateKey && effectiveDueMs > 0) {
      dueScheduledCount += 1
      const bucket = dueBucketMap.get(dueDateKey)
      if (bucket) bucket.push(item)
      else dueBucketMap.set(dueDateKey, [item])
    } else {
      unscheduledCount += 1
      if (project) {
        const bucket = projectBucketMap.get(project)
        if (bucket) bucket.push(item)
        else projectBucketMap.set(project, [item])
      } else {
        ungroupedItems.push(item)
      }
    }
  }

  // 1. Sort needsYouItems: urgent/ask first, then overdue, then updatedAt desc
  const priorityRank = (p: string): number => (p === 'high' ? 2 : p === 'low' ? -1 : 0)
  needsYouItems.sort((a, b) => {
    const aAsk = a.needsYouKind === 'ask' ? 1 : 0
    const bAsk = b.needsYouKind === 'ask' ? 1 : 0
    if (aAsk !== bAsk) return bAsk - aAsk
    const ap = priorityRank(a.priority)
    const bp = priorityRank(b.priority)
    if (ap !== bp) return bp - ap
    const ao = a.isOverdue ? 1 : 0
    const bo = b.isOverdue ? 1 : 0
    if (ao !== bo) return bo - ao
    if (a.effectiveDueMs > 0 && b.effectiveDueMs > 0 && a.effectiveDueMs !== b.effectiveDueMs) {
      return a.effectiveDueMs - b.effectiveDueMs
    }
    return (b.updatedAt || 0) - (a.updatedAt || 0)
  })

  // 2. Sort dueGroups: chronological ascending by dateKey (earliest/overdue at top)
  const dueGroups: TodoDueGroup[] = Array.from(dueBucketMap.entries())
    .sort(([dateA], [dateB]) => dateA.localeCompare(dateB))
    .map(([dateKey, items]) => {
      // Within same day: all-day (due_date) vs timed: timed/sooner effectiveDueMs first, high priority, then updatedAt
      items.sort((a, b) => {
        const aTimed = a.dueTimeLabel ? 0 : 1
        const bTimed = b.dueTimeLabel ? 0 : 1
        if (aTimed !== bTimed) return aTimed - bTimed
        if (a.effectiveDueMs !== b.effectiveDueMs) return a.effectiveDueMs - b.effectiveDueMs
        const ap = priorityRank(a.priority)
        const bp = priorityRank(b.priority)
        if (ap !== bp) return bp - ap
        return (b.updatedAt || 0) - (a.updatedAt || 0)
      })
      return {
        dateKey,
        isToday: dateKey === todayDateKey,
        isTomorrow: dateKey === tomorrowDateKey,
        isPastDay: dateKey < todayDateKey,
        overdueCount: items.filter((it) => it.isOverdue).length,
        items,
      }
    })

  // 3. Sort projectGroups: named projects sorted by active working count / recent update, ungrouped last
  const sortProjectItems = (items: ProjectedTodoItem[]) => {
    const badgeRank = (b: TodoAgentStatusBadge): number =>
      b === 'working' ? 3 : b === 'waiting_external' ? 2 : b === 'paused' ? 1 : 0
    items.sort((a, b) => {
      const br = badgeRank(b.agentBadge) - badgeRank(a.agentBadge)
      if (br !== 0) return br
      const pr = priorityRank(b.priority) - priorityRank(a.priority)
      if (pr !== 0) return pr
      return (b.updatedAt || 0) - (a.updatedAt || 0)
    })
  }

  const projectGroups: TodoProjectGroup[] = Array.from(projectBucketMap.entries())
    .map(([project, items]) => {
      sortProjectItems(items)
      return { project, isUngrouped: false, items }
    })
    .sort((a, b) => {
      const aWorking = a.items.some((x) => x.agentBadge === 'working') ? 1 : 0
      const bWorking = b.items.some((x) => x.agentBadge === 'working') ? 1 : 0
      if (aWorking !== bWorking) return bWorking - aWorking
      const aLatest = Math.max(0, ...a.items.map((x) => x.updatedAt))
      const bLatest = Math.max(0, ...b.items.map((x) => x.updatedAt))
      if (aLatest !== bLatest) return bLatest - aLatest
      return a.project.localeCompare(b.project)
    })

  if (ungroupedItems.length > 0) {
    sortProjectItems(ungroupedItems)
    projectGroups.push({
      project: '',
      isUngrouped: true,
      items: ungroupedItems,
    })
  }

  // 4. Sort completedGroups: newest dateKey first! Today expanded by default, older dates collapsed by default
  const completedGroups: TodoCompletedGroup[] = Array.from(completedBucketMap.entries())
    .sort(([dateA], [dateB]) => dateB.localeCompare(dateA))
    .map(([dateKey, items]) => {
      items.sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0))
      const isToday = dateKey === todayDateKey
      return {
        dateKey,
        isToday,
        defaultExpanded: isToday,
        items,
      }
    })

  const completedToday = completedBucketMap.get(todayDateKey)?.length || 0

  const health: TodoProjectionHealth = {
    online: input.health?.online ?? true,
    authenticated: input.health?.authenticated ?? true,
    status: input.health?.status ?? 'online',
    tasksKernel,
    personalTodosModule,
    baseUrl: input.health?.baseUrl ?? '',
    ...(input.health?.error ? { error: input.health.error } : {}),
  }

  const partialSnapshot = {
    todayDateKey,
    tomorrowDateKey,
    timeZone,
    needsYouItems,
    dueGroups,
    projectGroups,
    completedGroups,
  }

  return {
    ok: true,
    stale: input.stale === true,
    degraded: input.degraded === true,
    ...(input.degradedReason ? { degradedReason: input.degradedReason } : {}),
    updatedAt: now,
    cachedAt: input.cachedAt !== undefined ? input.cachedAt : now,
    timeZone,
    todayDateKey,
    tomorrowDateKey,
    counts: {
      totalOpen,
      needsYou: needsYouItems.length,
      overdue: overdueCount,
      dueScheduled: dueScheduledCount,
      unscheduled: unscheduledCount,
      completedTotal,
      completedToday,
    },
    needsYouItems,
    dueGroups,
    projectGroups,
    completedGroups,
    markdownSnapshot: input.includeMarkdown === false ? '' : renderTodoProjectionMarkdown(partialSnapshot),
    health,
  }
}

async function fetchJsonSafe(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  stage: string,
  route: string,
  options: LogOptions,
): Promise<FetchJsonOut> {
  try {
    const res = await fetchImpl(url, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) {
      const errBody = await res.json().catch(() => null) as Record<string, unknown> | null
      logWarn(stage, `Upstream ${route} returned non-OK status`, { route, status: res.status }, options)
      const errCode = typeof errBody?.code === 'string' && errBody.code
        ? errBody.code
        : `http-${res.status}`
      return { ok: false, status: res.status, data: errBody, error: errCode }
    }
    if (res.status === 204) {
      return { ok: true, status: 204, data: {} }
    }
    const data = await res.json().catch(() => null) as Record<string, unknown> | null
    return { ok: true, status: res.status, data }
  } catch (err) {
    const code = extractErrorCode(err)
    logWarn(stage, `Failed to reach ${route}`, { route, code }, options)
    const errName = err && typeof err === 'object' && 'name' in err ? (err as { name?: unknown }).name : undefined
    return {
      ok: false,
      status: 0,
      data: null,
      error: errName === 'TimeoutError' ? 'timeout' : 'offline',
    }
  }
}

export async function getTodoProjectionSnapshot(
  options: GetTodoProjectionOptions = {},
): Promise<TodoProjectionSnapshot> {
  const cfg = options.config || await readLocalPersonaConfig()
  const now = typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now()
  const requestedTz = resolveSafeTimeZone(options.timeZone)
  const cacheTtlMs = typeof options.cacheTtlMs === 'number' && options.cacheTtlMs >= 0
    ? options.cacheTtlMs
    : DEFAULT_TODOS_CACHE_TTL_MS
  const bypassCache = options.bypassCache === true
  const includeMarkdown = options.includeMarkdown !== false
  const cacheKey = `${cfg.baseUrl || 'default'}::${requestedTz}`

  const formatForMode = (snap: TodoProjectionSnapshot): TodoProjectionSnapshot => {
    if (!includeMarkdown) {
      return snap.markdownSnapshot ? { ...snap, markdownSnapshot: '' } : snap
    }
    if (!snap.markdownSnapshot) {
      return { ...snap, markdownSnapshot: renderTodoProjectionMarkdown(snap) }
    }
    return snap
  }

  if (cfg.remoteBlocked) {
    return projectTodosPayload({
      rawTodos: [],
      now,
      timeZone: requestedTz,
      includeMarkdown,
      degraded: true,
      degradedReason: 'remote-upstream-blocked',
      cachedAt: null,
      health: {
        online: false,
        authenticated: false,
        status: 'blocked',
        baseUrl: cfg.baseUrl,
        error: 'remote-upstream-blocked',
      },
    })
  }

  if (cfg.token === null) {
    return projectTodosPayload({
      rawTodos: [],
      now,
      timeZone: requestedTz,
      includeMarkdown,
      degraded: true,
      degradedReason: 'unauthenticated',
      cachedAt: null,
      health: {
        online: false,
        authenticated: false,
        status: 'unauthenticated',
        baseUrl: cfg.baseUrl,
        error: 'unauthenticated',
      },
    })
  }

  const cached = todosSnapshotCache.get(cacheKey)
  if (!bypassCache && cached && cacheTtlMs > 0 && now - cached.fetchedAt < cacheTtlMs) {
    if (includeMarkdown && !cached.snapshot.markdownSnapshot) {
      cached.snapshot = { ...cached.snapshot, markdownSnapshot: renderTodoProjectionMarkdown(cached.snapshot) }
    }
    return formatForMode(cached.snapshot)
  }
  const fallbackValid = cached || lastValidTodosSnapshots.get(cacheKey)
  const startEpoch = todosMutationEpoch
  const requestSeq = ++todosFetchSeq

  const fetchImpl = options.fetchImpl || fetch
  const timeoutMs = typeof options.timeoutMs === 'number' && options.timeoutMs > 0 ? options.timeoutMs : 4_500
  const authHeaders = { ...personaHeaders, authorization: `Bearer ${cfg.token}`, accept: 'application/json' }
  const plainHeaders = { ...personaHeaders, accept: 'application/json' }

  const [healthRes, todosRes, rawSessionsRes] = await Promise.all([
    fetchJsonSafe(fetchImpl, `${cfg.baseUrl}/api/v1/health`, { method: 'GET', headers: plainHeaders }, Math.min(timeoutMs, 2_000), 'todos.health', '/api/v1/health', options),
    fetchJsonSafe(fetchImpl, `${cfg.baseUrl}/api/v1/todos?closed_limit=120&fields=list`, { method: 'GET', headers: authHeaders }, timeoutMs, 'todos.list', '/api/v1/todos', options),
    fetchRawPersonaSessions({
      config: cfg,
      fetchImpl,
      timeoutMs,
      bypassCache,
      now,
      logger: options.logger,
    }),
  ])
  const sessionsRes = {
    ok: !rawSessionsRes.error,
    rawList: rawSessionsRes.rawList,
  }

  const todosListPayloadValid = Boolean(
    todosRes.ok &&
      todosRes.data &&
      typeof todosRes.data === 'object' &&
      !Array.isArray(todosRes.data) &&
      Array.isArray(todosRes.data.todos),
  )

  if (!todosListPayloadValid) {
    const reason = !todosRes.ok
      ? (todosRes.error || healthRes.error || 'offline')
      : 'invalid-todos-payload'
    if (todosRes.ok) {
      logWarn('todos.list', 'Rejected malformed 200 payload missing todos array', {
        route: '/api/v1/todos',
        code: reason,
      }, options)
    }
    const newerCached = todosSnapshotCache.get(cacheKey)
    const preserved = newerCached || (todosMutationEpoch === startEpoch ? fallbackValid : undefined)
    if (preserved?.snapshot) {
      return formatForMode({
        ...preserved.snapshot,
        stale: true,
        degraded: true,
        degradedReason: reason,
        updatedAt: now,
        cachedAt: preserved.snapshot.cachedAt || preserved.fetchedAt,
        health: {
          ...preserved.snapshot.health,
          online: false,
          status: 'offline',
          error: reason,
        },
      })
    }
    return projectTodosPayload({
      rawTodos: [],
      now,
      timeZone: requestedTz,
      includeMarkdown,
      degraded: true,
      degradedReason: reason,
      cachedAt: null,
      health: {
        online: false,
        authenticated: true,
        status: 'offline',
        baseUrl: cfg.baseUrl,
        error: reason,
      },
    })
  }

  const features = Array.isArray(healthRes.data?.features) ? (healthRes.data!.features as unknown[]) : []
  const tasksKernel = supportsTasksKernel(healthRes.data)
  const hasPersonalModule = features.includes('module.personal-todos')

  const personalSections = new Map<string, string>()
  if (hasPersonalModule) {
    const personalRes = await fetchJsonSafe(
      fetchImpl,
      `${cfg.baseUrl}/api/v1/modules/personal-todos/items`,
      { method: 'GET', headers: authHeaders },
      Math.min(timeoutMs, 2_500),
      'todos.personal',
      '/api/v1/modules/personal-todos/items',
      options,
    )
    const pItems = Array.isArray(personalRes.data?.items)
      ? (personalRes.data!.items as Array<Record<string, unknown>>)
      : []
    for (const p of pItems) {
      if (!p || typeof p.id !== 'string') continue
      const sec = typeof p.section === 'string' ? p.section.trim() : ''
      if (sec) personalSections.set(p.id.trim(), sec)
    }
  }

  const rawTodos = Array.isArray(todosRes.data?.todos)
    ? (todosRes.data!.todos as Record<string, unknown>[])
    : []
  const rawSessions = Array.isArray(sessionsRes.rawList)
    ? sessionsRes.rawList
    : []

  if (options.tracker && rawSessions.length > 0) {
    options.tracker.ingestRawSessions(rawSessions)
  }

  const upstreamTz = typeof todosRes.data?.timezone === 'string' ? todosRes.data.timezone : undefined
  const effectiveTz = options.timeZone
    ? resolveSafeTimeZone(options.timeZone, upstreamTz)
    : resolveSafeTimeZone(upstreamTz)

  const snapshot = projectTodosPayload({
    rawTodos,
    rawSessions,
    sessionsAvailable: sessionsRes.ok,
    personalSections,
    now,
    timeZone: effectiveTz,
    tasksKernel,
    personalTodosModule: hasPersonalModule,
    includeMarkdown,
    cachedAt: now,
    health: {
      online: true,
      authenticated: true,
      status: 'online',
      tasksKernel,
      personalTodosModule: hasPersonalModule,
      baseUrl: cfg.baseUrl,
    },
  })

  // Only commit to cache if no newer mutation or higher-sequence / newer GET superseded this request while in flight.
  const existingAfter = todosSnapshotCache.get(cacheKey)
  const supersededByNewer = Boolean(
    existingAfter &&
      (existingAfter.epoch > startEpoch ||
        (existingAfter.epoch === startEpoch &&
          (existingAfter.seq > requestSeq || existingAfter.fetchedAt > now))),
  )
  if (todosMutationEpoch === startEpoch && !supersededByNewer) {
    const entry: TodosCacheEntry = { fetchedAt: now, epoch: startEpoch, seq: requestSeq, snapshot }
    putBoundedCache(todosSnapshotCache, cacheKey, entry)
    putBoundedCache(lastValidTodosSnapshots, cacheKey, entry)
    return snapshot
  }
  if (existingAfter && supersededByNewer) {
    return formatForMode(existingAfter.snapshot)
  }
  return snapshot
}

export function validateTodoId(rawId: unknown): { ok: true; id: string } | { ok: false; error: string } {
  if (typeof rawId !== 'string') {
    return { ok: false, error: '待办 ID 必须为字符串' }
  }
  const trimmed = rawId.trim()
  if (!trimmed || !SAFE_TODO_ID_RE.test(trimmed) || trimmed === '.' || trimmed === '..' || trimmed.includes('..')) {
    return { ok: false, error: '非法的待办 ID' }
  }
  return { ok: true, id: trimmed }
}

function translateUpstreamMutationError(status: number, code?: string): string {
  if (code === 'todo_close_active') {
    return '该任务仍有 AI 会话正在执行中，请点击进入任务详情确认后再关闭'
  }
  if (code === 'outside_decision_pending') {
    return '该任务尚有待确认的决策或审阅项，请先前往任务详情处理'
  }
  if (code === 'todo_workspace_reclaiming') {
    return '任务工作区正在回收中，请稍后再试'
  }
  if (status === 404) return '未找到对应的 Persona 待办事项'
  if (status === 401 || status === 403) return 'Persona 鉴权未通过或当前令牌无写入权限'
  if (status === 409) return '当前待办状态冲突，无法直接完成该操作'
  if (status === 400) return '请求参数未通过 Persona 校验'
  if (status === 0 || code === 'offline' || code === 'timeout') {
    return '无法连接本地 Persona 服务，请确认服务在线后重试'
  }
  return `Persona 待办更新失败 (HTTP ${status})`
}

export async function handleTodosMutation(
  payload: Record<string, unknown>,
  options: HandleTodosMutationOptions = {},
): Promise<TodoMutationResult> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, status: 400, error: '请求体必须为 JSON 对象' }
  }
  const action = typeof payload.action === 'string' ? payload.action.trim() : ''
  if (!['create', 'toggle', 'snooze', 'setDue'].includes(action)) {
    return { ok: false, status: 400, error: `不支持的待办操作: ${action || 'empty'}` }
  }

  const cfg = options.config || await readLocalPersonaConfig()
  if (cfg.remoteBlocked) {
    return { ok: false, status: 403, error: '已阻止非本机 Persona 上游地址', code: 'remote-upstream-blocked' }
  }
  if (cfg.token === null) {
    return { ok: false, status: 401, error: '未配置 Persona 访问令牌', code: 'unauthenticated' }
  }

  const fetchImpl = options.fetchImpl || fetch
  const timeoutMs = typeof options.timeoutMs === 'number' && options.timeoutMs > 0 ? options.timeoutMs : 5_000
  const now = typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now()
  const timeZone = resolveSafeTimeZone(payload.timeZone ?? options.timeZone)
  const writeHeaders = {
    ...personaHeaders,
    authorization: `Bearer ${cfg.token}`,
    'content-type': 'application/json',
    accept: 'application/json',
  }

  const finishSuccess = async (
    base: Omit<Extract<TodoMutationResult, { ok: true }>, 'snapshot'>,
  ): Promise<TodoMutationResult> => {
    todosMutationEpoch += 1
    todosSnapshotCache.clear()
    clearAttentionCache()
    if (options.includeSnapshot === false) {
      return base
    }
    const postWriteTimeoutMs = typeof options.postWriteTimeoutMs === 'number' && options.postWriteTimeoutMs > 0
      ? options.postWriteTimeoutMs
      : Math.min(timeoutMs, 1_200)
    const includeMarkdown = payload.lite === true || payload.includeMarkdown === false
      ? false
      : options.includeMarkdown
    try {
      const snapshot = await getTodoProjectionSnapshot({
        ...options,
        config: cfg,
        now,
        timeZone,
        includeMarkdown,
        timeoutMs: postWriteTimeoutMs,
        bypassCache: true,
      })
      if (!snapshot.degraded) {
        return { ...base, snapshot }
      }
    } catch {
      // Decoupled: never fail a confirmed upstream write when follow-up projection fails or times out
    }
    return base
  }

  if (action === 'create') {
    const rawTitle = typeof payload.title === 'string' ? payload.title.trim() : ''
    if (!rawTitle || /[\0]/.test(rawTitle)) {
      return { ok: false, status: 400, error: '待办标题不能为空' }
    }
    if (rawTitle.length > 500) {
      return { ok: false, status: 400, error: '待办标题长度不能超过 500 字符' }
    }
    const notes = typeof payload.notes === 'string' ? payload.notes.trim().slice(0, 4_000) : ''
    const section = typeof payload.section === 'string' ? payload.section.trim().slice(0, 64) : ''
    const priorityRaw = typeof payload.priority === 'string' ? payload.priority.trim().toLowerCase() : ''
    if (priorityRaw && !['high', 'normal', 'low'].includes(priorityRaw)) {
      return { ok: false, status: 400, error: '无效的优先级参数' }
    }

    let dueDate = ''
    let dueAt = ''
    if (payload.dueDate !== undefined && payload.dueDate !== null && payload.dueDate !== '') {
      if (!isValidDateKey(payload.dueDate)) {
        return { ok: false, status: 400, error: '截止日期格式必须为 YYYY-MM-DD' }
      }
      dueDate = payload.dueDate.trim()
    }
    if (payload.dueAt !== undefined && payload.dueAt !== null && payload.dueAt !== '') {
      const ms = typeof payload.dueAt === 'string' ? parseTimestamp(payload.dueAt) : 0
      if (ms <= 0) {
        return { ok: false, status: 400, error: '截止时间格式必须为合法的 ISO/RFC3339 时间' }
      }
      dueAt = new Date(ms).toISOString()
    }
    if (dueAt && dueDate) {
      return { ok: false, status: 400, error: 'dueAt 与 dueDate 不能同时指定' }
    }

    const rawIdemKey = typeof payload.idempotencyKey === 'string' && /^[\w.:-]{8,128}$/.test(payload.idempotencyKey.trim())
      ? payload.idempotencyKey.trim()
      : randomUUID()
    const createHeaders = { ...writeHeaders, 'idempotency-key': rawIdemKey }

    // 1. Prefer Persona personal-todos module endpoint (strictly whitelisted fields for DisallowUnknownFields)
    const personalBody: Record<string, unknown> = { title: rawTitle }
    if (notes) personalBody.notes = notes
    if (dueDate) personalBody.due_date = dueDate
    if (dueAt) personalBody.due_at = dueAt
    if (priorityRaw && priorityRaw !== 'normal') personalBody.priority = priorityRaw
    if (section) personalBody.section = section

    const personalRes = await fetchJsonSafe(
      fetchImpl,
      `${cfg.baseUrl}/api/v1/modules/personal-todos/items`,
      { method: 'POST', headers: createHeaders, body: JSON.stringify(personalBody) },
      timeoutMs,
      'todos.create.personal',
      '/api/v1/modules/personal-todos/items',
      options,
    )
    if (personalRes.ok) {
      const itemObj = personalRes.data?.item as Record<string, unknown> | undefined
      const createdId = typeof itemObj?.id === 'string' ? itemObj.id : ''
      return finishSuccess({
        ok: true,
        status: 200,
        action: 'create',
        todoId: createdId,
        mode: 'personal-todos',
        ...(dueDate ? { dueDate } : {}),
        ...(dueAt ? { dueAt } : {}),
      })
    }

    // Fallback to canonical POST /api/v1/todos ONLY on explicit capability absence (404/405/501), never on ambiguous 503/timeout.
    const explicitModuleAbsent =
      [404, 405, 501].includes(personalRes.status) ||
      personalRes.error === 'module_disabled' ||
      personalRes.error === 'not_implemented'
    if (!explicitModuleAbsent) {
      return {
        ok: false,
        status: personalRes.status || 502,
        error: translateUpstreamMutationError(personalRes.status, personalRes.error),
        code: personalRes.error,
      }
    }

    const fallbackBody: Record<string, unknown> = { title: rawTitle }
    if (notes) fallbackBody.notes = notes
    if (dueDate) fallbackBody.due_date = dueDate
    if (dueAt) fallbackBody.due_at = dueAt
    if (priorityRaw && priorityRaw !== 'normal') fallbackBody.priority = priorityRaw

    const todoRes = await fetchJsonSafe(
      fetchImpl,
      `${cfg.baseUrl}/api/v1/todos`,
      { method: 'POST', headers: createHeaders, body: JSON.stringify(fallbackBody) },
      timeoutMs,
      'todos.create.fallback',
      '/api/v1/todos',
      options,
    )
    if (!todoRes.ok) {
      return {
        ok: false,
        status: todoRes.status || 502,
        error: translateUpstreamMutationError(todoRes.status, todoRes.error),
        code: todoRes.error,
      }
    }
    const todoObj = todoRes.data?.todo as Record<string, unknown> | undefined
    const createdId = typeof todoObj?.id === 'string'
      ? todoObj.id
      : (typeof todoRes.data?.id === 'string' ? todoRes.data.id : '')
    return finishSuccess({
      ok: true,
      status: 200,
      action: 'create',
      todoId: createdId,
      mode: 'todos',
      ...(dueDate ? { dueDate } : {}),
      ...(dueAt ? { dueAt } : {}),
    })
  }

  const idCheck = validateTodoId(payload.id)
  if (!idCheck.ok) {
    return { ok: false, status: 400, error: idCheck.error }
  }
  const todoId = idCheck.id
  const patchUrl = `${cfg.baseUrl}/api/v1/todos/${encodeURIComponent(todoId)}`

  if (action === 'toggle') {
    if (typeof payload.done !== 'boolean') {
      return { ok: false, status: 400, error: 'done 参数必须为布尔值' }
    }
    const patchRes = await fetchJsonSafe(
      fetchImpl,
      patchUrl,
      { method: 'PATCH', headers: writeHeaders, body: JSON.stringify({ done: payload.done }) },
      timeoutMs,
      'todos.toggle',
      '/api/v1/todos/{id}',
      options,
    )
    if (!patchRes.ok) {
      return {
        ok: false,
        status: patchRes.status || 502,
        error: translateUpstreamMutationError(patchRes.status, patchRes.error),
        code: patchRes.error,
      }
    }
    return finishSuccess({
      ok: true,
      status: 200,
      action: 'toggle',
      todoId,
      done: payload.done,
    })
  }

  if (action === 'snooze') {
    const preset = typeof payload.preset === 'string' ? payload.preset.trim() : 'tomorrow'
    if (!['today', 'tomorrow', 'nextWeek'].includes(preset)) {
      return { ok: false, status: 400, error: '不支持的顺延预设项' }
    }
    const todayKey = formatDateKeyInTimeZone(now, timeZone)
    const delta = preset === 'today' ? 0 : (preset === 'nextWeek' ? 7 : 1)
    const targetDateKey = addDaysToDateKey(todayKey, delta)
    const patchRes = await fetchJsonSafe(
      fetchImpl,
      patchUrl,
      { method: 'PATCH', headers: writeHeaders, body: JSON.stringify({ due_date: targetDateKey }) },
      timeoutMs,
      'todos.snooze',
      '/api/v1/todos/{id}',
      options,
    )
    if (!patchRes.ok) {
      return {
        ok: false,
        status: patchRes.status || 502,
        error: translateUpstreamMutationError(patchRes.status, patchRes.error),
        code: patchRes.error,
      }
    }
    return finishSuccess({
      ok: true,
      status: 200,
      action: 'snooze',
      todoId,
      dueDate: targetDateKey,
      dueAt: '',
    })
  }

  // action === 'setDue' (strictly validated mutually exclusive modes: set dueAt, set dueDate, or explicit clear)
  const hasDueAtProp = Object.prototype.hasOwnProperty.call(payload, 'dueAt')
  const hasDueDateProp = Object.prototype.hasOwnProperty.call(payload, 'dueDate')
  const hasClearProp = Object.prototype.hasOwnProperty.call(payload, 'clear')
  const rawDueAt = payload.dueAt
  const rawDueDate = payload.dueDate
  const rawClear = payload.clear

  if (hasClearProp && typeof rawClear !== 'boolean') {
    return { ok: false, status: 400, error: 'clear 参数必须为布尔值' }
  }
  if (hasDueAtProp && rawDueAt !== null && rawDueAt !== undefined && typeof rawDueAt !== 'string') {
    return { ok: false, status: 400, error: 'dueAt 参数类型必须为字符串或 null' }
  }
  if (hasDueDateProp && rawDueDate !== null && rawDueDate !== undefined && typeof rawDueDate !== 'string') {
    return { ok: false, status: 400, error: 'dueDate 参数类型必须为 YYYY-MM-DD 字符串或 null' }
  }

  const cleanDueAt = typeof rawDueAt === 'string' ? rawDueAt.trim() : ''
  const cleanDueDate = typeof rawDueDate === 'string' ? rawDueDate.trim() : ''
  const explicitNullClear =
    (hasDueAtProp || hasDueDateProp) &&
    (!hasDueAtProp || rawDueAt === null || cleanDueAt === '') &&
    (!hasDueDateProp || rawDueDate === null || cleanDueDate === '')
  const wantsClear = rawClear === true || (rawClear !== false && explicitNullClear && !cleanDueAt && !cleanDueDate)

  if (rawClear === true && (cleanDueAt !== '' || cleanDueDate !== '')) {
    return { ok: false, status: 400, error: 'clear 与 dueAt/dueDate 不能同时指定' }
  }
  if (cleanDueAt !== '' && cleanDueDate !== '') {
    return { ok: false, status: 400, error: 'dueAt 与 dueDate 不能同时设置非空值' }
  }

  let patchBody: Record<string, unknown>
  let outDueAt = ''
  let outDueDate = ''

  if (cleanDueAt !== '') {
    const ms = parseTimestamp(cleanDueAt)
    if (ms <= 0) {
      return { ok: false, status: 400, error: 'dueAt 必须为合法的时间字符串' }
    }
    outDueAt = new Date(ms).toISOString()
    patchBody = { due_at: outDueAt }
  } else if (cleanDueDate !== '') {
    if (!isValidDateKey(cleanDueDate)) {
      return { ok: false, status: 400, error: 'dueDate 格式必须为 YYYY-MM-DD' }
    }
    outDueDate = cleanDueDate
    patchBody = { due_date: outDueDate }
  } else if (wantsClear) {
    patchBody = { due_at: null, due_date: null }
  } else {
    return { ok: false, status: 400, error: 'setDue 必须提供合法的 dueDate、dueAt 或显式清除标记' }
  }

  const patchRes = await fetchJsonSafe(
    fetchImpl,
    patchUrl,
    { method: 'PATCH', headers: writeHeaders, body: JSON.stringify(patchBody) },
    timeoutMs,
    'todos.setDue',
    '/api/v1/todos/{id}',
    options,
  )
  if (!patchRes.ok) {
    return {
      ok: false,
      status: patchRes.status || 502,
      error: translateUpstreamMutationError(patchRes.status, patchRes.error),
      code: patchRes.error,
    }
  }
  return finishSuccess({
    ok: true,
    status: 200,
    action: 'setDue',
    todoId,
    dueAt: outDueAt,
    dueDate: outDueDate,
  })
}
