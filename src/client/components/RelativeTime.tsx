import type { TranslateFn } from '../globals'
import { formatQuotaResetDetail, formatRelative } from '../utils'

const CLOCK_TICK_INTERVAL_MS = 30_000

const clockListeners = new Set<(now: number) => void>()
let clockTimer: number | null = null
let clockVisibilityBound = false
let latestClockNow = Date.now()

function isDocumentHidden(): boolean {
  return typeof document !== 'undefined' && (document.hidden === true || document.visibilityState === 'hidden')
}

function broadcastClockNow(): void {
  latestClockNow = Date.now()
  for (const fn of clockListeners) {
    try {
      fn(latestClockNow)
    } catch {}
  }
}

function stopClockTimer(): void {
  if (clockTimer !== null && typeof window !== 'undefined' && typeof window.clearInterval === 'function') {
    window.clearInterval(clockTimer)
  }
  clockTimer = null
}

function startClockTimer(): void {
  if (clockTimer !== null || clockListeners.size === 0 || isDocumentHidden()) return
  if (typeof window !== 'undefined' && typeof window.setInterval === 'function') {
    clockTimer = window.setInterval(() => {
      if (isDocumentHidden()) {
        stopClockTimer()
        return
      }
      broadcastClockNow()
    }, CLOCK_TICK_INTERVAL_MS)
  }
}

function onClockVisibilityChange(): void {
  if (isDocumentHidden()) {
    stopClockTimer()
  } else if (clockListeners.size > 0) {
    broadcastClockNow()
    startClockTimer()
  }
}

function subscribeSharedClock(fn: (now: number) => void): () => void {
  clockListeners.add(fn)
  if (clockListeners.size === 1) {
    latestClockNow = Date.now()
    if (!clockVisibilityBound && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onClockVisibilityChange)
      clockVisibilityBound = true
    }
    startClockTimer()
  }
  return () => {
    clockListeners.delete(fn)
    if (clockListeners.size === 0) {
      stopClockTimer()
      if (clockVisibilityBound && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', onClockVisibilityChange)
        clockVisibilityBound = false
      }
    }
  }
}

export function useSharedRelativeClock(disabled = false): number {
  const [now, setNow] = React.useState<number>(() => (disabled ? Date.now() : latestClockNow || Date.now()))
  React.useEffect(() => {
    if (disabled) return () => {}
    setNow(Date.now())
    return subscribeSharedClock(setNow)
  }, [disabled])
  return now
}

export interface RelativeTimeProps {
  ts: number | null | undefined
  t: TranslateFn
  className?: string
  isPreview?: boolean
}

export const RelativeTime = React.memo(function RelativeTime({
  ts,
  t,
  className = 'dsh-home-item-time',
  isPreview = false,
}: RelativeTimeProps) {
  useSharedRelativeClock(isPreview || !ts)
  if (!ts || !Number.isFinite(ts) || ts <= 0) return null
  return h('span', { className }, formatRelative(ts, t))
})

export interface QuotaResetDetailProps {
  resetsAt: unknown
  exhausted: boolean
  t: TranslateFn
  nowOverride?: number
  isPreview?: boolean
}

export const QuotaResetDetail = React.memo(function QuotaResetDetail({
  resetsAt,
  exhausted,
  t,
  nowOverride,
  isPreview = false,
}: QuotaResetDetailProps) {
  const clockNow = useSharedRelativeClock(isPreview || typeof nowOverride === 'number' || !resetsAt)
  const effectiveNow = typeof nowOverride === 'number' ? nowOverride : clockNow
  const text = formatQuotaResetDetail(resetsAt, t, { now: effectiveNow, exhausted })
  if (!text) return null
  return h('span', { className: 'dsh-home-quota-reset' }, text)
})
