import type { DocFavoriteItem } from '../../shared/types'
import type { TranslateFn } from '../globals'
import { DOCS_PATH, HOME_DOCS_DEFAULT_LIMIT } from '../constants'
import { shortenDocPath } from '../utils'
import { RelativeTime } from './RelativeTime'

export interface HomeDocsCardProps {
  t: TranslateFn
  isPreview?: boolean
  previewDocs?: DocFavoriteItem[] | null
  onOpenDoc: (docPath?: string) => void
}

function buildPreviewDocs(): DocFavoriteItem[] {
  const now = Date.now()
  return [
    {
      path: '/Users/demo/.persona/assistant/project-roadmap.md',
      name: 'project-roadmap.md',
      title: 'Project Roadmap',
      exists: true,
      mtimeMs: now - 15 * 60_000,
    },
    {
      path: '/Users/demo/.persona/assistant/architecture-notes.md',
      name: 'architecture-notes.md',
      title: 'Architecture Notes',
      exists: true,
      mtimeMs: now - 3 * 3600_000,
    },
  ]
}

export function HomeDocsCard({
  t,
  isPreview = false,
  previewDocs = null,
  onOpenDoc,
}: HomeDocsCardProps) {
  const [liveItems, setLiveItems] = React.useState<DocFavoriteItem[]>(() =>
    Array.isArray(previewDocs) ? previewDocs : [],
  )
  const [loading, setLoading] = React.useState<boolean>(() => !isPreview && !Array.isArray(previewDocs))
  const [expanded, setExpanded] = React.useState(false)
  const mountedRef = React.useRef(true)
  const reqSeqRef = React.useRef(0)

  React.useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const loadDocs = React.useCallback(async () => {
    if (isPreview) return
    const seq = ++reqSeqRef.current
    try {
      const res = await fetch(DOCS_PATH, {
        credentials: 'same-origin',
        cache: 'no-store',
      })
      const data = await res.json().catch(() => null)
      if (!mountedRef.current || seq !== reqSeqRef.current) return
      if (res.ok && data?.ok && Array.isArray(data.items)) {
        setLiveItems(data.items as DocFavoriteItem[])
      }
    } catch {
      // Preserve last loaded favorites list on transient error
    } finally {
      if (mountedRef.current && seq === reqSeqRef.current) {
        setLoading(false)
      }
    }
  }, [isPreview])

  React.useEffect(() => {
    if (isPreview || Array.isArray(previewDocs)) return () => {}
    void loadDocs()
    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void loadDocs()
      }
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility)
    }
    return () => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility)
      }
    }
  }, [isPreview, loadDocs, previewDocs])

  const items = React.useMemo(() => {
    if (Array.isArray(previewDocs)) return previewDocs
    if (isPreview) return buildPreviewDocs()
    return liveItems
  }, [isPreview, liveItems, previewDocs])

  const visibleItems = expanded ? items : items.slice(0, HOME_DOCS_DEFAULT_LIMIT)
  const hiddenCount = Math.max(0, items.length - HOME_DOCS_DEFAULT_LIMIT)

  return h(
    'section',
    {
      key: 'docs',
      className: 'dsh-home-glass dsh-home-panel',
      'data-module': 'home-docs',
      'data-section-id': 'docs',
    },
    h(
      'div',
      { className: 'dsh-home-panel-head' },
      h(
        'span',
        { className: 'dsh-home-panel-title' },
        h('span', { className: 'dsh-home-panel-dot', 'data-tone': 'docs' }),
        h('span', null, t('home.docsTitle')),
        h('span', { className: 'dsh-att-sec-badge' }, String(items.length)),
      ),
      h(
        'span',
        { className: 'dsh-home-panel-head-right' },
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-home-todo-link',
            'data-action': 'open-all-docs',
            onClick: () => !isPreview && onOpenDoc(),
          },
          `${t('home.docsAllLink')} ↗`,
        ),
      ),
    ),
    h(
      'div',
      { className: 'dsh-home-stack' },
      loading && items.length === 0
        ? h('div', { className: 'dsh-home-empty-clean' }, t('docs.loading'))
        : items.length === 0
          ? h('div', { className: 'dsh-home-empty-clean' }, t('home.docsEmpty'))
          : h(
              React.Fragment,
              null,
              visibleItems.map((doc) =>
                h(
                  'button',
                  {
                    key: doc.path,
                    type: 'button',
                    className: 'dsh-home-doc-row',
                    'data-action': 'open-home-doc',
                    'data-doc-path': doc.path,
                    'data-exists': doc.exists ? 'true' : 'false',
                    title: doc.path,
                    onClick: () => !isPreview && onOpenDoc(doc.path),
                  },
                  h(
                    'div',
                    { className: 'dsh-home-item-main' },
                    h(
                      'div',
                      { className: 'dsh-home-item-top' },
                      h('span', { className: 'dsh-home-item-title' }, doc.title),
                      !doc.exists &&
                        h('span', { className: 'dsh-docs-missing-badge' }, t('docs.missingBadge')),
                    ),
                    h('span', { className: 'dsh-home-item-sub' }, shortenDocPath(doc.path)),
                  ),
                  doc.exists &&
                    typeof doc.mtimeMs === 'number' &&
                    doc.mtimeMs > 0 &&
                    h(RelativeTime, { ts: doc.mtimeMs, t, isPreview }),
                ),
              ),
              hiddenCount > 0 &&
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-home-more-btn',
                    'data-action': 'toggle-home-docs',
                    'aria-expanded': expanded,
                    onClick: () => setExpanded((v) => !v),
                  },
                  expanded
                    ? t('home.docsCollapse')
                    : t('home.docsExpandMore').replace('{n}', String(hiddenCount)),
                ),
            ),
    ),
  )
}
