import type { GlassPreset } from '../../shared/types'
import type { TranslateFn } from '../globals'
import { ANALYTICS_PATH, ANALYTICS_RANGES } from '../constants'
import { formatMs, formatSourceLabel, formatTokens, normalizeClientGlassPreset, resolveEngineColor, resolveEngineStyle } from '../utils'

export interface AnalyticsDashboardProps {
  t: TranslateFn
  compact?: boolean
  glassPreset?: GlassPreset
}

export function AnalyticsDashboard({ t, compact = false, glassPreset }: AnalyticsDashboardProps) {
  const [range, setRange] = React.useState('7d')
  const [data, setData] = React.useState<any>(null)
  const [loading, setLoading] = React.useState(true)
  const reqSeqRef = React.useRef(0)
  const abortRef = React.useRef<AbortController | null>(null)
  const mountedRef = React.useRef(true)

  React.useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (abortRef.current) {
        try {
          abortRef.current.abort()
        } catch {}
        abortRef.current = null
      }
    }
  }, [])

  const load = React.useCallback(async (r: string) => {
    const seq = ++reqSeqRef.current
    if (abortRef.current) {
      try {
        abortRef.current.abort()
      } catch {}
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
    abortRef.current = controller
    try {
      const res = await fetch(`${ANALYTICS_PATH}?range=${encodeURIComponent(r)}`, {
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller?.signal,
      })
      if (!res.ok) return
      const json = await res.json()
      if (mountedRef.current && seq === reqSeqRef.current && json?.ok) {
        setData(json)
      }
    } catch {} finally {
      if (mountedRef.current && seq === reqSeqRef.current) {
        setLoading(false)
      }
    }
  }, [])

  React.useEffect(() => {
    let timer: number | null = null
    const startPolling = () => {
      if (timer !== null) return
      timer = window.setInterval(() => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
        void load(range)
      }, 20_000)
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
        void load(range)
        startPolling()
      }
    }
    if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
      void load(range)
      startPolling()
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility)
    }
    return () => {
      stopPolling()
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility)
      }
    }
  }, [range, load])

  const summary = data?.summary || null
  const enginesMeta = data?.enginesMeta || null
  const models = Array.isArray(data?.models) ? data.models : []
  const daily = Array.isArray(data?.daily) ? data.daily : []
  const visibleDaily = compact ? daily.slice(-7) : daily
  const recent = Array.isArray(data?.recentTurns) ? data.recentTurns : []
  const maxDayTokens = Math.max(1, ...visibleDaily.map((d: any) => d.totalTokens || 0))
  const maxTps = Math.max(1, ...models.map((m: any) => m.avgTokPerSec || 0))
  const srcLabel = (s: string) => formatSourceLabel(s, enginesMeta)

  const activeTurnParts: string[] = []
  const activeOutParts: string[] = []
  const speedEngines: string[] = []
  if (summary) {
    const bs = (summary.bySource || {}) as Record<string, any>
    for (const [srcId, bucket] of Object.entries(bs)) {
      const lbl = srcLabel(srcId)
      if ((bucket?.turns || 0) > 0) {
        activeTurnParts.push(`${lbl} ${bucket.turns}`)
        if (srcId !== 'dsh') speedEngines.push(lbl)
      }
      if ((bucket?.outputTokens || 0) > 0) {
        activeOutParts.push(`${lbl} ${formatTokens(bucket.outputTokens)}`)
      }
    }
  }
  const getDaySourceTokens = (d: any, srcId: string): number => {
    if (d?.tokensBySource && typeof d.tokensBySource[srcId] === 'number') {
      return d.tokensBySource[srcId]
    }
    if (!d) return 0
    if (srcId === 'dsh') return d.dshTokens || 0
    if (srcId === 'agy') return d.agyTokens || 0
    if (srcId === 'codex') return d.codexTokens || 0
    if (srcId === 'persona') return d.personaTokens || 0
    return 0
  }
  const dailySourceIds: string[] = []
  const dailySourceSeen = new Set<string>()
  for (const d of visibleDaily) {
    const keys = d?.tokensBySource
      ? Object.keys(d.tokensBySource).filter((k) => k !== 'claude' && !k.startsWith('claude-') && !k.startsWith('claude_'))
      : ['dsh', 'agy', 'codex', 'persona']
    for (const k of keys) {
      if (!dailySourceSeen.has(k) && getDaySourceTokens(d, k) > 0) {
        dailySourceSeen.add(k)
        dailySourceIds.push(k)
      }
    }
  }
  const speedLabel = speedEngines.length > 0 ? speedEngines.join(' / ') : 'Persona'

  return h(
    'div',
    {
      className: 'dsh-an-root',
      'data-compact': compact ? 'true' : 'false',
      ...(glassPreset !== undefined ? { 'data-glass-preset': normalizeClientGlassPreset(glassPreset) } : {}),
    },
    h(
      'div',
      { className: 'dsh-an-head' },
      h('span', { className: 'dsh-an-title' }, t('an.title')),
      h(
        'div',
        { className: 'dsh-an-ranges', role: 'group' },
        ANALYTICS_RANGES.map((r) =>
          h(
            'button',
            {
              key: r.id,
              type: 'button',
              className: 'dsh-an-range-btn',
              'aria-pressed': range === r.id,
              onClick: () => setRange(r.id),
            },
            t(r.labelKey),
          ),
        ),
      ),
    ),
    loading && !summary
      ? h('div', { className: 'dsh-an-empty' }, '…')
      : !summary || summary.totalTurns === 0
        ? h('div', { className: 'dsh-an-empty' }, t('an.empty'))
        : h(
            React.Fragment,
            null,
            h(
              'div',
              { className: 'dsh-an-kpis' },
              h(
                'div',
                { className: 'dsh-an-kpi' },
                h('span', { className: 'dsh-an-kpi-label' }, t('an.turns')),
                h('span', { className: 'dsh-an-kpi-val' }, String(summary.totalTurns)),
                activeTurnParts.length > 0 && h('span', { className: 'dsh-an-kpi-sub' }, activeTurnParts.join(' | ')),
              ),
              h(
                'div',
                { className: 'dsh-an-kpi' },
                h('span', { className: 'dsh-an-kpi-label' }, t('an.output')),
                h('span', { className: 'dsh-an-kpi-val' }, `${formatTokens(summary.totalOutputTokens)} tok`),
                activeOutParts.length > 0 && h('span', { className: 'dsh-an-kpi-sub' }, activeOutParts.join(' | ')),
              ),
              h(
                'div',
                { className: 'dsh-an-kpi' },
                h('span', { className: 'dsh-an-kpi-label' }, t('an.avgTtft')),
                h('span', { className: 'dsh-an-kpi-val' }, summary.avgTtftMs !== null ? formatMs(summary.avgTtftMs) : '--'),
                h('span', { className: 'dsh-an-kpi-sub' }, summary.p95TtftMs !== null ? `P95 ${formatMs(summary.p95TtftMs)}` : speedLabel),
              ),
              h(
                'div',
                { className: 'dsh-an-kpi' },
                h('span', { className: 'dsh-an-kpi-label' }, t('an.avgTps')),
                h('span', { className: 'dsh-an-kpi-val' }, summary.avgTokPerSec !== null ? `${summary.avgTokPerSec.toFixed(1)} tok/s` : '--'),
                h('span', { className: 'dsh-an-kpi-sub' }, speedLabel),
              ),
            ),
            visibleDaily.length > 0 &&
              h(
                'div',
                { className: 'dsh-an-card' },
                h(
                  'div',
                  { className: 'dsh-an-card-title' },
                  h('span', null, t('an.dailyTrend')),
                  h(
                    'span',
                    { className: 'dsh-an-legend' },
                    dailySourceIds.map((srcId) =>
                      h(
                        'span',
                        { key: srcId },
                        h('span', { className: 'dsh-an-legend-dot', style: { background: resolveEngineColor(srcId, enginesMeta) } }),
                        srcLabel(srcId),
                      ),
                    ),
                  ),
                ),
                h(
                  'div',
                  { className: 'dsh-an-bars' },
                  visibleDaily.map((d: any) => {
                    const tipLines = [d.date]
                    const segments = []
                    for (const srcId of dailySourceIds) {
                      const tok = getDaySourceTokens(d, srcId)
                      tipLines.push(`${srcLabel(srcId)}: ${formatTokens(tok)}`)
                      const pct = Math.round((tok / maxDayTokens) * 100)
                      if (pct > 0) {
                        segments.push(
                          h('div', {
                            key: srcId,
                            style: { height: `${Math.max(3, pct)}%`, background: resolveEngineColor(srcId, enginesMeta) },
                          }),
                        )
                      }
                    }
                    return h(
                      'div',
                      { key: d.date, className: 'dsh-an-bar-col', title: tipLines.join('\n') },
                      h('div', { className: 'dsh-an-bar-stack' }, segments),
                      h('span', { className: 'dsh-an-bar-lbl' }, d.date.slice(5)),
                    )
                  }),
                ),
              ),
            models.length > 0 &&
              h(
                'div',
                { className: 'dsh-an-card' },
                h('div', { className: 'dsh-an-card-title' }, t('an.modelCompare')),
                h(
                  'table',
                  { className: 'dsh-an-table' },
                  h(
                    'thead',
                    null,
                    h(
                      'tr',
                      null,
                      h('th', null, t('an.colModel')),
                      h('th', null, t('an.colSource')),
                      h('th', null, t('an.colTurns')),
                      h('th', null, t('an.colTtft')),
                      h('th', null, t('an.colTps')),
                      h('th', null, t('an.colOut')),
                      !compact && h('th', null, t('an.colCtx')),
                    ),
                  ),
                  h(
                    'tbody',
                    null,
                    models.slice(0, compact ? 5 : 20).map((m: any) =>
                      h(
                        'tr',
                        { key: `${m.source}:${m.model}` },
                        h('td', { style: { fontFamily: 'ui-monospace, Menlo, monospace' } }, m.model),
                        h('td', null, h('span', { className: 'dsh-unified-ws-badge', 'data-source': m.source, style: resolveEngineStyle(m.source, enginesMeta) }, srcLabel(m.source))),
                        h('td', null, String(m.turns)),
                        h(
                          'td',
                          null,
                          m.avgTtftMs !== null
                            ? `${formatMs(m.avgTtftMs)}${m.p95TtftMs !== null ? ` / ${formatMs(m.p95TtftMs)}` : ''}`
                            : '--',
                        ),
                        h(
                          'td',
                          null,
                          m.avgTokPerSec !== null
                            ? h(
                                React.Fragment,
                                null,
                                `${m.avgTokPerSec.toFixed(1)}`,
                                h(
                                  'span',
                                  { className: 'dsh-an-speed-bar' },
                                  h('span', {
                                    className: 'dsh-an-speed-fill',
                                    style: { width: `${Math.max(8, Math.round((m.avgTokPerSec / maxTps) * 100))}%` },
                                  }),
                                ),
                              )
                            : '--',
                        ),
                        h('td', null, formatTokens(m.totalOutputTokens)),
                        !compact && h('td', null, m.avgContextPercent !== null ? `${m.avgContextPercent}%` : '--'),
                      ),
                    ),
                  ),
                ),
              ),
            !compact &&
              recent.length > 0 &&
              h(
                'div',
                { className: 'dsh-an-card' },
                h('div', { className: 'dsh-an-card-title' }, t('an.recentTurns')),
                h(
                  'table',
                  { className: 'dsh-an-table' },
                  h(
                    'thead',
                    null,
                    h(
                      'tr',
                      null,
                      h('th', null, t('an.colSource')),
                      h('th', null, t('an.colModel')),
                      h('th', null, t('tel.ttft')),
                      h('th', null, 'tok/s'),
                      h('th', null, t('an.colOut')),
                      h('th', null, t('tel.context')),
                    ),
                  ),
                  h(
                    'tbody',
                    null,
                    recent.slice(0, 12).map((r: any, idx: number) =>
                      h(
                        'tr',
                        { key: `${r.ts}-${idx}`, title: r.title || '' },
                        h('td', null, h('span', { className: 'dsh-unified-ws-badge', 'data-source': r.source, style: resolveEngineStyle(r.source, enginesMeta) }, srcLabel(r.source))),
                        h('td', { style: { fontFamily: 'ui-monospace, Menlo, monospace' } }, r.model),
                        h('td', null, r.ttftMs !== null ? formatMs(r.ttftMs) : '--'),
                        h('td', null, r.tokPerSec !== null ? `${r.tokPerSec.toFixed(1)}` : '--'),
                        h('td', null, `+${formatTokens(r.deltaTokens)}`),
                        h('td', null, r.contextPercent !== null ? `${r.contextPercent}%` : '--'),
                      ),
                    ),
                  ),
                ),
              ),
          ),
  )
}

