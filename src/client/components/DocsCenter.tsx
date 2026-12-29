import type { DocFavoriteItem, GlassPreset } from '../../shared/types'
import type { TranslateFn } from '../globals'
import { DOCS_PATH } from '../constants'
import { renderMarkdown } from '../markdown'
import { normalizeClientGlassPreset } from '../utils'

export interface DocsCenterProps {
  t: TranslateFn
  onOpenLocalLink?: (href: string, basePath: string) => void
  initialItems?: DocFavoriteItem[]
  initialContent?: string
  requestedPath?: string
  glassPreset?: GlassPreset
}

export type DropPosition = 'before' | 'after'

export function computeReorderedDocs(
  list: DocFavoriteItem[],
  fromPath: string,
  toPath: string,
  position: DropPosition,
): DocFavoriteItem[] | null {
  if (!fromPath || !toPath || fromPath === toPath) return null
  const fromIdx = list.findIndex((it) => it.path === fromPath)
  const toIdx = list.findIndex((it) => it.path === toPath)
  if (fromIdx < 0 || toIdx < 0) return null
  const remaining = list.filter((it) => it.path !== fromPath)
  const targetIdx = remaining.findIndex((it) => it.path === toPath)
  if (targetIdx < 0) return null
  const insertAt = position === 'before' ? targetIdx : targetIdx + 1
  const next = [...remaining]
  next.splice(insertAt, 0, list[fromIdx])
  if (next.every((it, idx) => it.path === list[idx]?.path)) return null
  return next
}

export function DocsCenter({ t, onOpenLocalLink, initialItems, initialContent, requestedPath = '', glassPreset }: DocsCenterProps) {
  const [items, setItems] = React.useState<DocFavoriteItem[]>(() => (Array.isArray(initialItems) ? initialItems : []))
  const [loadingList, setLoadingList] = React.useState(() => !Array.isArray(initialItems))
  const [selectedPath, setSelectedPath] = React.useState<string>(() => {
    const preferred = typeof requestedPath === 'string' ? requestedPath.trim() : ''
    if (Array.isArray(initialItems) && initialItems.length > 0) {
      if (preferred && initialItems.some((x) => x.path === preferred)) return preferred
      const firstExisting = initialItems.find((x) => x.exists)
      return (firstExisting || initialItems[0]).path
    }
    return preferred
  })
  const [filterQuery, setFilterQuery] = React.useState('')
  const [docSearchQuery, setDocSearchQuery] = React.useState('')
  const [newPathInput, setNewPathInput] = React.useState('')
  const [mutating, setMutating] = React.useState(false)
  const [feedback, setFeedback] = React.useState<{ text: string; tone: 'info' | 'error' } | null>(null)
  const [draggingPath, setDraggingPath] = React.useState<string | null>(null)
  const [dropTarget, setDropTarget] = React.useState<{ path: string; position: DropPosition } | null>(null)
  const [docContent, setDocContent] = React.useState<string>(() => (typeof initialContent === 'string' ? initialContent : ''))
  const [docRevision, setDocRevision] = React.useState<string>('')
  const [loadedPath, setLoadedPath] = React.useState<string>(() =>
    typeof initialContent === 'string' && Array.isArray(initialItems) && initialItems.length > 0
      ? ((requestedPath && initialItems.some((x) => x.path === requestedPath.trim()))
          ? requestedPath.trim()
          : ((initialItems.find((x) => x.exists) || initialItems[0])?.path || ''))
      : '',
  )
  const [docLoading, setDocLoading] = React.useState(false)
  const [checkboxBusy, setCheckboxBusy] = React.useState(false)
  const [docError, setDocError] = React.useState('')
  const [docMissing, setDocMissing] = React.useState(false)
  const [showSource, setShowSource] = React.useState(false)
  const [copiedPath, setCopiedPath] = React.useState(false)
  const mountedRef = React.useRef(true)
  const readSeqRef = React.useRef(0)
  const readAbortRef = React.useRef<AbortController | null>(null)
  const selectedPathRef = React.useRef(selectedPath)
  const docRevisionRef = React.useRef('')
  const checkboxBusyRef = React.useRef(false)
  const dragPathRef = React.useRef<string | null>(null)
  const feedbackTimerRef = React.useRef<number | null>(null)
  const copiedTimerRef = React.useRef<number | null>(null)

  selectedPathRef.current = selectedPath
  docRevisionRef.current = docRevision

  React.useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (readAbortRef.current) {
        try {
          readAbortRef.current.abort()
        } catch {}
      }
      if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current)
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
    }
  }, [])

  const showFeedback = React.useCallback((msg: string, tone: 'info' | 'error' = 'info') => {
    setFeedback({ text: msg, tone })
    if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current)
    feedbackTimerRef.current = window.setTimeout(() => {
      feedbackTimerRef.current = null
      if (mountedRef.current) setFeedback(null)
    }, tone === 'error' ? 3600 : 2400)
  }, [])

  const fetchDocList = React.useCallback(async (preferredPath = '') => {
    setLoadingList(true)
    try {
      const res = await fetch(DOCS_PATH, { credentials: 'same-origin', cache: 'no-store' })
      const data = await res.json().catch(() => null)
      if (!mountedRef.current) return
      if (!res.ok || !data?.ok || !Array.isArray(data.items)) {
        setDocError(data?.error || t('docs.readFailed'))
        return
      }
      const nextItems: DocFavoriteItem[] = data.items
      setItems(nextItems)
      setSelectedPath((prev) => {
        const target = preferredPath || prev
        if (target && nextItems.some((x) => x.path === target)) return target
        const firstExisting = nextItems.find((x) => x.exists)
        return firstExisting ? firstExisting.path : (nextItems[0]?.path || '')
      })
    } catch {
      if (mountedRef.current) setDocError(t('docs.readFailed'))
    } finally {
      if (mountedRef.current) setLoadingList(false)
    }
  }, [t])

  const fetchDocContent = React.useCallback(async (targetPath: string) => {
    if (!targetPath) {
      setDocContent('')
      setDocRevision('')
      setLoadedPath('')
      setDocError('')
      setDocMissing(false)
      return
    }
    const seq = ++readSeqRef.current
    if (readAbortRef.current) {
      try {
        readAbortRef.current.abort()
      } catch {}
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
    readAbortRef.current = controller
    setDocLoading(true)
    setDocError('')
    setDocMissing(false)
    try {
      const qs = new URLSearchParams({ path: targetPath })
      const res = await fetch(`${DOCS_PATH}?${qs.toString()}`, {
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller?.signal,
      })
      const data = await res.json().catch(() => null)
      if (!mountedRef.current || seq !== readSeqRef.current || selectedPathRef.current !== targetPath) return
      if (!res.ok || !data?.ok) {
        setDocContent('')
        setDocRevision('')
        setLoadedPath(targetPath)
        if (res.status === 404) {
          setDocMissing(true)
          setDocError('')
          setItems((prev) => prev.map((it) => (it.path === targetPath ? { ...it, exists: false } : it)))
        } else {
          setDocError(data?.error || t('docs.readFailed'))
        }
        return
      }
      setDocContent(typeof data.content === 'string' ? data.content : '')
      setDocRevision(typeof data.revision === 'string' ? data.revision : '')
      setLoadedPath(targetPath)
      setDocMissing(false)
      setDocError('')
      setItems((prev) =>
        prev.map((it) =>
          it.path === targetPath
            ? { ...it, exists: true, size: data.size ?? it.size, mtimeMs: data.mtimeMs ?? it.mtimeMs }
            : it,
        ),
      )
    } catch (err: any) {
      if (err?.name === 'AbortError' || !mountedRef.current || seq !== readSeqRef.current || selectedPathRef.current !== targetPath) return
      setDocContent('')
      setDocRevision('')
      setLoadedPath(targetPath)
      setDocError(t('docs.readFailed'))
    } finally {
      if (mountedRef.current && seq === readSeqRef.current && selectedPathRef.current === targetPath) {
        setDocLoading(false)
      }
    }
  }, [t])

  React.useEffect(() => {
    const preferred = typeof requestedPath === 'string' ? requestedPath.trim() : ''
    if (Array.isArray(initialItems)) {
      if (preferred && initialItems.some((x) => x.path === preferred)) {
        setSelectedPath(preferred)
      }
      return
    }
    void fetchDocList(preferred)
  }, [fetchDocList, initialItems, requestedPath])

  React.useEffect(() => {
    if (typeof initialContent === 'string' && selectedPath && initialItems?.some((x) => x.path === selectedPath)) {
      setLoadedPath(selectedPath)
      return
    }
    if (!selectedPath) {
      setDocContent('')
      setDocRevision('')
      setLoadedPath('')
      setDocError('')
      setDocMissing(false)
      return
    }
    void fetchDocContent(selectedPath)
  }, [selectedPath, fetchDocContent, initialContent, initialItems])

  const filteredItems = React.useMemo(() => {
    const q = filterQuery.trim().toLowerCase()
    if (!q) return items
    return items.filter(
      (it) =>
        it.title.toLowerCase().includes(q) ||
        it.name.toLowerCase().includes(q) ||
        it.path.toLowerCase().includes(q),
    )
  }, [items, filterQuery])

  const selectedItem = React.useMemo(
    () => items.find((x) => x.path === selectedPath) || null,
    [items, selectedPath],
  )

  const handleAddDoc = async (ev?: { preventDefault?: () => void }) => {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault()
    const clean = newPathInput.trim()
    if (!clean || mutating) return
    setMutating(true)
    try {
      const res = await fetch(DOCS_PATH, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'add', path: clean }),
      })
      const data = await res.json().catch(() => null)
      if (!mountedRef.current) return
      if (!res.ok || !data?.ok || !Array.isArray(data.items)) {
        showFeedback(data?.error || t('docs.mutateFailed'), 'error')
        return
      }
      const nextItems: DocFavoriteItem[] = data.items
      setItems(nextItems)
      setNewPathInput('')
      const added = nextItems.find((x) => x.path === clean || x.path.endsWith(clean.replace(/^~[\\/]/, '')))
      if (added) {
        setSelectedPath(added.path)
        void fetchDocContent(added.path)
      }
    } catch {
      if (mountedRef.current) showFeedback(t('docs.mutateFailed'), 'error')
    } finally {
      if (mountedRef.current) setMutating(false)
    }
  }

  const handleRemoveDoc = async (targetPath: string) => {
    if (!targetPath || mutating) return
    setMutating(true)
    try {
      const res = await fetch(DOCS_PATH, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'remove', path: targetPath }),
      })
      const data = await res.json().catch(() => null)
      if (!mountedRef.current) return
      if (!res.ok || !data?.ok || !Array.isArray(data.items)) {
        showFeedback(data?.error || t('docs.mutateFailed'), 'error')
        return
      }
      const nextItems: DocFavoriteItem[] = data.items
      setItems(nextItems)
      if (selectedPath === targetPath) {
        const firstExisting = nextItems.find((x) => x.exists)
        setSelectedPath(firstExisting ? firstExisting.path : (nextItems[0]?.path || ''))
      }
    } catch {
      if (mountedRef.current) showFeedback(t('docs.mutateFailed'), 'error')
    } finally {
      if (mountedRef.current) setMutating(false)
    }
  }

  const handleResetDefaults = async () => {
    if (mutating) return
    setMutating(true)
    try {
      const res = await fetch(DOCS_PATH, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'reset' }),
      })
      const data = await res.json().catch(() => null)
      if (!mountedRef.current) return
      if (!res.ok || !data?.ok || !Array.isArray(data.items)) {
        showFeedback(data?.error || t('docs.mutateFailed'), 'error')
        return
      }
      const nextItems: DocFavoriteItem[] = data.items
      setItems(nextItems)
      const firstExisting = nextItems.find((x) => x.exists)
      setSelectedPath(firstExisting ? firstExisting.path : (nextItems[0]?.path || ''))
    } catch {
      if (mountedRef.current) showFeedback(t('docs.mutateFailed'), 'error')
    } finally {
      if (mountedRef.current) setMutating(false)
    }
  }

  const isFiltered = filterQuery.trim().length > 0
  const canDrag = !isFiltered && !mutating && items.length > 1

  const clearDragState = React.useCallback(() => {
    dragPathRef.current = null
    setDraggingPath(null)
    setDropTarget(null)
  }, [])

  const handleReorderDocs = React.useCallback(
    async (fromPath: string, toPath: string, position: DropPosition) => {
      if (isFiltered || mutating) return
      const nextItems = computeReorderedDocs(items, fromPath, toPath, position)
      if (!nextItems) return
      const previousItems = items
      setItems(nextItems)
      setMutating(true)
      try {
        const res = await fetch(DOCS_PATH, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'reorder',
            paths: nextItems.map((it) => it.path),
          }),
        })
        const data = await res.json().catch(() => null)
        if (!mountedRef.current) return
        if (!res.ok || !data?.ok || !Array.isArray(data.items)) {
          setItems(previousItems)
          showFeedback(data?.error || t('docs.reorderFailed'), 'error')
          return
        }
        setItems(data.items)
        showFeedback(t('docs.reorderSaved'), 'info')
      } catch {
        if (!mountedRef.current) return
        setItems(previousItems)
        showFeedback(t('docs.reorderFailed'), 'error')
      } finally {
        if (mountedRef.current) setMutating(false)
      }
    },
    [isFiltered, items, mutating, showFeedback, t],
  )

  const handleToggleCheckbox = React.useCallback(
    async (lineIndex: number, checked: boolean) => {
      const targetPath = selectedPathRef.current
      if (!targetPath || docLoading || loadedPath !== targetPath || checkboxBusyRef.current) return
      const expectedRevision = docRevisionRef.current
      checkboxBusyRef.current = true
      setCheckboxBusy(true)
      try {
        const res = await fetch(DOCS_PATH, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'toggleCheckbox',
            path: targetPath,
            lineIndex,
            checked,
            ...(expectedRevision ? { expectedRevision } : {}),
          }),
        })
        const data = await res.json().catch(() => null)
        if (!mountedRef.current) return
        const stillOnTarget = selectedPathRef.current === targetPath
        if (!res.ok || !data?.ok) {
          if (stillOnTarget && res.status === 409 && typeof data?.content === 'string') {
            readSeqRef.current += 1
            setDocContent(data.content)
            setDocRevision(typeof data.revision === 'string' ? data.revision : '')
            setLoadedPath(targetPath)
            showFeedback(t('docs.checkboxConflict'), 'error')
            return
          }
          if (stillOnTarget) {
            showFeedback(data?.error || t('docs.checkboxFailed'), 'error')
          }
          return
        }
        if (!stillOnTarget) {
          return
        }
        readSeqRef.current += 1
        if (readAbortRef.current) {
          try {
            readAbortRef.current.abort()
          } catch {}
        }
        if (typeof data.content === 'string') {
          setDocContent(data.content)
        }
        if (typeof data.revision === 'string') {
          setDocRevision(data.revision)
        }
        setLoadedPath(targetPath)
        setItems((prev) =>
          prev.map((it) =>
            it.path === targetPath
              ? { ...it, exists: true, size: data.size ?? it.size, mtimeMs: data.mtimeMs ?? it.mtimeMs }
              : it,
          ),
        )
        showFeedback(t('docs.checkboxSaved'), 'info')
      } catch {
        if (mountedRef.current && selectedPathRef.current === targetPath) {
          showFeedback(t('docs.checkboxFailed'), 'error')
        }
      } finally {
        checkboxBusyRef.current = false
        if (mountedRef.current) setCheckboxBusy(false)
      }
    },
    [docLoading, loadedPath, showFeedback, t],
  )

  const handleRefreshDoc = () => {
    if (selectedPath) {
      void fetchDocContent(selectedPath)
    } else {
      void fetchDocList()
    }
  }

  const handleCopyPath = () => {
    if (!selectedPath) return
    try {
      void navigator.clipboard.writeText(selectedPath)
      setCopiedPath(true)
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
      copiedTimerRef.current = window.setTimeout(() => {
        copiedTimerRef.current = null
        if (mountedRef.current) setCopiedPath(false)
      }, 1400)
    } catch {}
  }

  const handleMdLink = React.useCallback(
    (href: string) => {
      if (!href) return
      if (onOpenLocalLink && selectedPath) {
        onOpenLocalLink(href, selectedPath)
      }
    },
    [onOpenLocalLink, selectedPath],
  )

  const isCurrentDocReady = Boolean(selectedPath && loadedPath === selectedPath && !docLoading)

  const searchResult = React.useMemo(() => {
    const q = docSearchQuery.trim().toLowerCase()
    if (!q || !docContent || !isCurrentDocReady) return null
    const lines = docContent.replace(/\r\n/g, '\n').split('\n')
    const matched: Array<{ lineNum: number; text: string }> = []
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].toLowerCase().includes(q)) {
        matched.push({ lineNum: i + 1, text: lines[i] })
      }
    }
    return matched
  }, [docContent, docSearchQuery, isCurrentDocReady])

  const renderedMarkdown = React.useMemo(
    () =>
      renderMarkdown(isCurrentDocReady ? docContent : '', handleMdLink, {
        onToggleCheckbox: handleToggleCheckbox,
        checkboxDisabled: !isCurrentDocReady || checkboxBusy,
      }),
    [checkboxBusy, docContent, handleMdLink, handleToggleCheckbox, isCurrentDocReady],
  )

  return h(
    'div',
    {
      className: 'dsh-docs-center',
      'data-panel': 'docs-center',
      ...(glassPreset !== undefined ? { 'data-glass-preset': normalizeClientGlassPreset(glassPreset) } : {}),
    },
    h(
      'aside',
      { className: 'dsh-docs-sidebar' },
      h(
        'div',
        { className: 'dsh-docs-sidebar-head' },
        h('span', { className: 'dsh-docs-sidebar-title' }, t('docs.title')),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-persona-preview-btn',
            'data-action': 'reset-docs',
            disabled: mutating,
            onClick: () => void handleResetDefaults(),
          },
          t('docs.resetDefaults'),
        ),
      ),
      h('input', {
        type: 'search',
        className: 'dsh-docs-input',
        'data-role': 'docs-filter',
        placeholder: t('docs.filterPlaceholder'),
        value: filterQuery,
        onChange: (ev) => setFilterQuery(ev.target.value),
      }),
      h(
        'form',
        { className: 'dsh-docs-add-form', onSubmit: (ev) => void handleAddDoc(ev) },
        h('input', {
          type: 'text',
          className: 'dsh-docs-input',
          'data-role': 'docs-add-input',
          placeholder: t('docs.addPlaceholder'),
          value: newPathInput,
          disabled: mutating,
          onChange: (ev) => setNewPathInput(ev.target.value),
        }),
        h(
          'button',
          {
            type: 'submit',
            className: 'dsh-persona-preview-btn',
            'data-action': 'add-doc',
            disabled: mutating || !newPathInput.trim(),
          },
          mutating ? t('docs.adding') : t('docs.addBtn'),
        ),
      ),
      isFiltered && items.length > 1 &&
        h(
          'div',
          { className: 'dsh-docs-reorder-hint', 'data-role': 'docs-reorder-hint', role: 'note' },
          t('docs.reorderDisabledFiltered'),
        ),
      h(
        'div',
        {
          className: 'dsh-docs-list',
          role: 'list',
          onDragLeave: (ev) => {
            const related = ev.relatedTarget as Node | null
            if (!related || !ev.currentTarget.contains(related)) {
              setDropTarget(null)
            }
          },
        },
        loadingList && items.length === 0
          ? h('div', { className: 'dsh-docs-empty' }, t('docs.loading'))
          : filteredItems.length === 0
            ? h('div', { className: 'dsh-docs-empty' }, t('docs.emptyList'))
            : filteredItems.map((item) => {
                const isDragging = draggingPath === item.path
                const dropPos = dropTarget?.path === item.path ? dropTarget.position : undefined
                return h(
                  'div',
                  {
                    key: item.path,
                    className: 'dsh-docs-item',
                    role: 'listitem',
                    draggable: canDrag,
                    'data-active': item.path === selectedPath ? 'true' : 'false',
                    'data-exists': item.exists ? 'true' : 'false',
                    'data-dragging': isDragging ? 'true' : 'false',
                    'data-drop-position': dropPos,
                    onDragStart: (ev) => {
                      if (!canDrag) {
                        ev.preventDefault()
                        return
                      }
                      const targetEl = ev.target as HTMLElement | null
                      if (targetEl?.closest?.('[data-action="remove-doc"]')) {
                        ev.preventDefault()
                        return
                      }
                      dragPathRef.current = item.path
                      setDraggingPath(item.path)
                      setDropTarget(null)
                      try {
                        ev.dataTransfer.effectAllowed = 'move'
                        ev.dataTransfer.setData('text/plain', item.path)
                      } catch {}
                    },
                    onDragOver: (ev) => {
                      const activeFrom = dragPathRef.current
                      if (!canDrag || !activeFrom) return
                      ev.preventDefault()
                      try {
                        ev.dataTransfer.dropEffect = 'move'
                      } catch {}
                      if (activeFrom === item.path) {
                        if (dropTarget !== null) setDropTarget(null)
                        return
                      }
                      const rect = ev.currentTarget.getBoundingClientRect()
                      const nextPos: DropPosition = ev.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
                      if (dropTarget?.path !== item.path || dropTarget.position !== nextPos) {
                        setDropTarget({ path: item.path, position: nextPos })
                      }
                    },
                    onDrop: (ev) => {
                      ev.preventDefault()
                      let fromPath = dragPathRef.current || ''
                      if (!fromPath) {
                        try {
                          fromPath = ev.dataTransfer.getData('text/plain') || ''
                        } catch {}
                      }
                      const rect = ev.currentTarget.getBoundingClientRect()
                      const pos: DropPosition =
                        dropTarget?.path === item.path
                          ? dropTarget.position
                          : (ev.clientY < rect.top + rect.height / 2 ? 'before' : 'after')
                      clearDragState()
                      if (!canDrag || !fromPath || fromPath === item.path) return
                      void handleReorderDocs(fromPath, item.path, pos)
                    },
                    onDragEnd: () => {
                      clearDragState()
                    },
                  },
                  h(
                    'span',
                    {
                      className: 'dsh-docs-drag-handle',
                      'data-role': 'docs-drag-handle',
                      'data-disabled': canDrag ? 'false' : 'true',
                      title: isFiltered ? t('docs.reorderDisabledFiltered') : t('docs.dragHandle'),
                      'aria-label': t('docs.dragHandle'),
                    },
                    '⋮⋮',
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-docs-item-main',
                      title: item.path,
                      onClick: () => setSelectedPath(item.path),
                    },
                    h(
                      'div',
                      { className: 'dsh-docs-item-title-row' },
                      h('span', { className: 'dsh-docs-item-title' }, item.title),
                      !item.exists &&
                        h('span', { className: 'dsh-docs-missing-badge' }, t('docs.missingBadge')),
                    ),
                    h('div', { className: 'dsh-docs-item-path' }, item.path),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-docs-item-remove',
                      'data-action': 'remove-doc',
                      draggable: false,
                      title: t('docs.remove'),
                      'aria-label': t('docs.remove'),
                      disabled: mutating,
                      onMouseDown: (ev) => ev.stopPropagation(),
                      onDragStart: (ev) => ev.preventDefault(),
                      onClick: (ev) => {
                        ev.stopPropagation()
                        void handleRemoveDoc(item.path)
                      },
                    },
                    '×',
                  ),
                )
              }),
      ),
    ),
    h(
      'section',
      { className: 'dsh-docs-reader' },
      h(
        'div',
        { className: 'dsh-docs-reader-head' },
        h(
          'div',
          { className: 'dsh-docs-reader-meta' },
          h(
            'div',
            { className: 'dsh-docs-reader-title', title: selectedItem?.title || '' },
            selectedItem ? selectedItem.title : t('docs.title'),
          ),
          selectedPath &&
            h('div', { className: 'dsh-docs-reader-path', title: selectedPath }, selectedPath),
        ),
        h(
          'div',
          { className: 'dsh-docs-reader-tools' },
          h('input', {
            type: 'search',
            className: 'dsh-docs-search-in-doc',
            'data-role': 'docs-in-doc-search',
            placeholder: t('docs.searchInDocPlaceholder'),
            value: docSearchQuery,
            onChange: (ev) => setDocSearchQuery(ev.target.value),
          }),
          docSearchQuery.trim() &&
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-persona-preview-btn',
                onClick: () => setDocSearchQuery(''),
              },
              t('docs.clearSearch'),
            ),
          selectedPath &&
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-persona-preview-btn',
                'data-action': 'toggle-doc-mode',
                onClick: () => setShowSource((v) => !v),
              },
              showSource ? t('preview.rendered') : t('preview.source'),
            ),
          selectedPath &&
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-persona-preview-btn',
                onClick: handleCopyPath,
              },
              copiedPath ? t('preview.copied') : t('preview.copyPath'),
            ),
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-persona-preview-btn',
              'data-action': 'refresh-doc',
              disabled: docLoading,
              onClick: handleRefreshDoc,
            },
            docLoading ? t('docs.refreshing') : t('docs.refresh'),
          ),
        ),
      ),
      feedback &&
        h(
          'div',
          {
            className: 'dsh-docs-feedback',
            'data-tone': feedback.tone,
            role: feedback.tone === 'error' ? 'alert' : 'status',
          },
          feedback.text,
        ),
      searchResult !== null &&
        h(
          'div',
          { className: 'dsh-docs-search-results' },
          h(
            'div',
            { className: 'dsh-docs-search-summary' },
            searchResult.length > 0
              ? t('docs.searchMatches').replace('{count}', String(searchResult.length))
              : t('docs.searchNoMatch'),
          ),
          searchResult.slice(0, 40).map((m) =>
            h(
              'div',
              { key: m.lineNum, className: 'dsh-docs-search-hit' },
              h('span', { className: 'dsh-docs-search-ln' }, `L${m.lineNum}`),
              h('span', { className: 'dsh-docs-search-line' }, m.text),
            ),
          ),
        ),
      h(
        'div',
        { className: 'dsh-docs-reader-body' },
        !selectedPath
          ? h('div', { className: 'dsh-docs-state' }, t('docs.selectPrompt'))
          : docLoading || loadedPath !== selectedPath
            ? h('div', { className: 'dsh-docs-state' }, t('docs.loading'))
            : docMissing
              ? h('div', { className: 'dsh-docs-state' }, t('docs.notFound'))
              : docError
                ? h('div', { className: 'dsh-docs-state' }, docError)
                : showSource
                  ? h('pre', { className: 'dsh-docs-source' }, h('code', null, docContent))
                  : h('div', { className: 'dsh-persona-md dsh-docs-md' }, renderedMarkdown),
      ),
    ),
  )
}
