import type { AttentionHealthSummary, HubOverview } from '../../shared/types'
import type { TranslateFn } from '../globals'
import { QUOTAS_PATH } from '../constants'
import { formatSourceLabel } from '../utils'

export interface HubToolsProps {
  health: AttentionHealthSummary
  open: (path: string) => void
  t: TranslateFn
}

export function HubTools({ health, open, t }: HubToolsProps) {
  const [summary, setSummary] = React.useState<HubOverview | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [failed, setFailed] = React.useState(false)

  if (health.upgrade) {
    return h('div', { role: 'alert' }, t(`hub.upgrade.${health.upgrade}`))
  }

  const hasCapability = (key: string) => Boolean(health.capabilities?.includes(key))

  const renderShortcutButton = (path: string, key: string, count?: number) =>
    h(
      'button',
      {
        type: 'button',
        className: 'dsh-home-quotas-manage-btn',
        onClick: () => open(path),
      },
      t(key),
      count === undefined ? '' : ` · ${count}`,
    )

  const handleRefreshOverview = async () => {
    setBusy(true)
    setFailed(false)
    setSummary(null)
    try {
      const res = await fetch(`${QUOTAS_PATH}?hub=1`, {
        cache: 'no-store',
        credentials: 'same-origin',
      })
      const data: HubOverview = await res.json()
      const hasAnyMetric =
        Array.isArray(data.launchers) &&
        (data.launchers.length > 0 ||
          Boolean(data.profiles) ||
          data.tasksOpen != null ||
          data.personalOpen != null)
      if (!res.ok || !hasAnyMetric) {
        throw new Error('empty-hub-overview')
      }
      setSummary(data)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return h(
    'div',
    { className: 'dsh-home-health-pills', 'data-module': 'hub-tools' },
    hasCapability('tasks_contracts_v1') && renderShortcutButton('/tasks', 'hub.tasks', summary?.tasksOpen),
    hasCapability('module.personal-todos') && renderShortcutButton('/personal-todos', 'hub.personal', summary?.personalOpen),
    renderShortcutButton('/settings?tab=models', 'hub.models'),
    renderShortcutButton('/settings?tab=interface-layout', 'hub.layout'),
    renderShortcutButton('/settings?tab=automation&sub=admission', 'hub.admission'),
    h(
      'button',
      {
        type: 'button',
        className: 'dsh-home-quotas-refresh-btn',
        disabled: busy,
        onClick: handleRefreshOverview,
      },
      busy ? '…' : t('hub.refresh'),
    ),
    failed && h('span', { role: 'status' }, t('hub.unavailable')),
    summary &&
      h(
        'div',
        {
          className: 'dsh-home-health-pills',
          role: 'status',
          style: { flexBasis: '100%' },
        },
        summary.needsYou != null && h('span', null, t('hub.needs'), ' ', summary.needsYou),
        summary.profiles &&
          h(
            'span',
            null,
            'AGY · ',
            t('hub.signed'),
            ' ',
            `${summary.profiles.signedIn}/${summary.profiles.total}`,
          ),
        summary.launchers.length > 0 && h('span', null, t('hub.scope')),
        summary.launchers.map(({ engine, modelCount, peakUsed }, idx) =>
          h(
            'span',
            { key: idx, className: 'dsh-home-health-pill' },
            formatSourceLabel(engine),
            ' #',
            idx + 1,
            ' · ',
            modelCount ?? '—',
            ' / ',
            peakUsed == null ? '—' : `${peakUsed}%`,
          ),
        ),
      ),
  )
}
