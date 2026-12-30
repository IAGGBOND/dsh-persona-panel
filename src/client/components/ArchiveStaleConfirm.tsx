import type { GlassPreset } from '../../shared/types'
import type { TranslateFn } from '../globals'

export interface ArchiveStalePreview {
  matchedCount?: number
  candidates?: Array<{ title?: string; assistant?: boolean }>
}

export interface ArchiveStaleConfirmProps {
  open: boolean
  days: number
  preview: ArchiveStalePreview | null
  glassPreset?: GlassPreset
  t: TranslateFn
  onConfirm: () => void
  onCancel: () => void
}

export function ArchiveStaleConfirm({ open, days, preview, glassPreset, t, onConfirm, onCancel }: ArchiveStaleConfirmProps) {
  React.useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation?.()
        onCancel()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onCancel])
  if (!open || !preview) return null
  const candidates = Array.isArray(preview.candidates) ? preview.candidates : []
  const total = Number(preview.matchedCount) || candidates.length
  const agentCount = candidates.filter((item) => item?.assistant !== true).length
  const assistantCount = candidates.filter((item) => item?.assistant === true).length
  const shown = candidates.slice(0, 8)
  return h(
    'div',
    {
      className: 'dsh-confirm-backdrop',
      'data-modal': 'archive-stale-confirm',
      ...(glassPreset ? { 'data-glass-preset': glassPreset } : {}),
      role: 'presentation',
      onClick: (event: any) => {
        event?.stopPropagation?.()
        onCancel()
      },
    },
    h(
      'div',
      {
        className: 'dsh-confirm-dialog',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': t('archive.confirmTitle'),
        onClick: (event: any) => event?.stopPropagation?.(),
      },
      h('div', { className: 'dsh-settings-head' }, h('span', { className: 'dsh-settings-title' }, t('archive.confirmTitle'))),
      h(
        'div',
        { className: 'dsh-confirm-body' },
        h('p', { className: 'dsh-confirm-summary' }, t('archive.confirmThreshold').replace('{days}', String(days))),
        h('p', { className: 'dsh-confirm-counts' }, t('archive.confirmCounts').replace('{total}', String(total)).replace('{agents}', String(agentCount)).replace('{assistants}', String(assistantCount))),
        shown.length > 0 &&
          h(
            'ul',
            { className: 'dsh-confirm-list' },
            shown.map((item, index) => h('li', { key: `${item.title || 'session'}-${index}`, className: 'dsh-confirm-list-item' }, item.title || '')),
          ),
        total > shown.length && h('p', { className: 'dsh-confirm-more' }, t('archive.confirmMore').replace('{n}', String(total))),
        h('p', { className: 'dsh-confirm-note' }, t('archive.confirmRestore')),
      ),
      h(
        'div',
        { className: 'dsh-confirm-actions' },
        h('button', { type: 'button', className: 'dsh-confirm-btn', 'data-action': 'cancel-archive-stale', onClick: onCancel }, t('archive.cancel')),
        h('button', { type: 'button', className: 'dsh-confirm-btn', 'data-action': 'confirm-archive-stale', 'data-tone': 'danger', onClick: onConfirm }, t('archive.confirm')),
      ),
    ),
  )
}
