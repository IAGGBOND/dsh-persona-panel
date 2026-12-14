import type { AttentionHealthSummary, HubOverview } from '../../shared/types'
import type { TranslateFn } from '../globals'
import { QUOTAS_PATH } from '../constants'
import { formatSourceLabel } from '../utils'

interface Props {
  health: AttentionHealthSummary
  open: (path: string) => void
  t: TranslateFn
}

export function HubTools({ health, open, t }: Props) {
  const [summary, setSummary] = React.useState<HubOverview | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [failed, setFailed] = React.useState(false)
  if (health.upgrade) return h('div', { role: 'alert' }, t('hub.upgrade.' + health.upgrade))
  const has = (key: string) => health.capabilities?.includes(key)
  const link = (path: string, key: string, count?: number) =>
    h('button', { type: 'button', className: 'dsh-home-quotas-manage-btn', onClick: () => open(path) },
      t(key), count === undefined ? '' : ` · ${count}`)
  async function refresh() {
    setBusy(true)
    setFailed(false)
    setSummary(null)
    try {
      const res = await fetch(QUOTAS_PATH + '?hub=1', { cache: 'no-store', credentials: 'same-origin' })
      const data: HubOverview = await res.json()
      if (!res.ok || !Array.isArray(data.launchers) ||
        (!data.launchers.length && !data.profiles && data.tasksOpen == null && data.personalOpen == null)) {
        throw new Error()
      }
      setSummary(data)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return h('div', { className: 'dsh-home-health-pills', 'data-module': 'hub-tools' },
    has('tasks_contracts_v1') && link('/tasks', 'hub.tasks', summary?.tasksOpen),
    has('module.personal-todos') && link('/personal-todos', 'hub.personal', summary?.personalOpen),
    link('/settings?tab=models', 'hub.models'),
    link('/settings?tab=interface-layout', 'hub.layout'),
    link('/settings?tab=automation&sub=admission', 'hub.admission'),
    h('button', { type: 'button', className: 'dsh-home-quotas-refresh-btn', disabled: busy, onClick: refresh },
      busy ? '…' : t('hub.refresh')),
    failed && h('span', { role: 'status' }, t('hub.unavailable')),
    summary && h('div', { className: 'dsh-home-health-pills', role: 'status', style: { flexBasis: '100%' } },
      summary.needsYou != null && h('span', null, t('hub.needs'), ' ', summary.needsYou),
      summary.profiles && h('span', null, 'AGY · ', t('hub.signed'), ' ', summary.profiles.signedIn, '/', summary.profiles.total),
      summary.launchers.length > 0 && h('span', null, t('hub.scope')),
      summary.launchers.map(({ engine, modelCount, peakUsed }, i) =>
        h('span', { key: i, className: 'dsh-home-health-pill' },
          formatSourceLabel(engine), ' #', i + 1, ' · ', modelCount ?? '—', ' / ', peakUsed == null ? '—' : peakUsed + '%')),
    ),
  )
}
