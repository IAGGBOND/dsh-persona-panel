import type { GlassPreset } from '../../shared/types'
import type { TranslateFn } from '../globals'
import type { ClientSettingsState, ClientTokenStatus } from '../runtime'
import {
  ARCHIVE_PATH,
  BUILTIN_ENGINE_META,
  DEFAULT_CLIENT_SETTINGS,
  DEFAULT_IFRAME_IDLE_HIBERNATE_MINUTES,
  DEFAULT_STALE_SESSION_ARCHIVE_DAYS,
  GLASS_PRESET_OPTIONS,
  QUOTAS_REFRESH_INTERVAL_MS,
  ROUTES,
  TOKEN_PATH,
} from '../constants'
import { normalizeClientGlassPreset, normalizeHomeSections, resolveRouteLabel } from '../utils'
import { ArchiveStaleConfirm } from './ArchiveStaleConfirm'

const TOKEN_ERROR_CODES = new Set([
  'method-not-allowed',
  'invalid-host',
  'invalid-origin',
  'unsupported-content-type',
  'token-locked-by-env',
  'invalid-token',
  'invalid-persona-url',
  'remote-https-required',
  'invalid-url',
  'unsupported-protocol',
  'credentials-in-url',
  'missing-host',
  'invalid-port',
  'token-write-failed',
])

let settingsDrawerOwnerSeq = 0

function PersonaTokenField({
  t,
  isPreview,
  settingsState,
  personaUrlDraft,
  onTokenStatusChange,
}: {
  t: TranslateFn
  isPreview: boolean
  settingsState: ClientSettingsState
  personaUrlDraft: string
  onTokenStatusChange: (status: ClientTokenStatus) => void
}) {
  const { tokenSource: source, loaded, loadError } = settingsState
  const [value, setValue] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [message, setMessage] = React.useState('')

  const disabled = isPreview || busy || source === 'env' || loaded !== true
  const update = async (clear: boolean) => {
    if (disabled || (clear ? source !== 'file' : !value.trim())) return
    setBusy(true)
    setMessage('')
    setValue('')
    try {
      const res = await fetch(TOKEN_PATH, {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          token: clear ? '' : value.trim(),
          ...(!clear && personaUrlDraft.trim() ? { personaUrl: personaUrlDraft.trim() } : {}),
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.ok) {
        const error = data?.error
        if (res.status === 409 && error === 'token-locked-by-env') {
          onTokenStatusChange({ tokenSource: 'env', tokenConfigured: true })
        }
        const reason = TOKEN_ERROR_CODES.has(error) ? ` (${error})` : ''
        setMessage(`${t('settings.tokenFailed')} HTTP ${res.status}${reason}`)
        return
      }
      onTokenStatusChange({ tokenSource: data.tokenSource, tokenConfigured: data.tokenConfigured })
      setMessage(t(clear ? 'settings.tokenCleared' : 'settings.tokenSaved'))
    } catch {
      setMessage(`${t('settings.tokenFailed')} network-error`)
    } finally {
      setBusy(false)
    }
  }

  return h('div', { className: 'dsh-settings-col' },
    h('label', { className: 'dsh-settings-col' },
      h('span', null, t('settings.token'), ' ',
        source && h('span', { className: 'dsh-settings-env-badge' }, t('settings.tokenSource.' + source))),
      h('input', {
        type: 'password', autoComplete: 'off', className: 'dsh-settings-input', disabled, value,
        onChange: (e) => { setValue(e.target.value); setMessage('') },
      }),
    ),
    h('div', { className: 'dsh-settings-row' },
      h('button', {
        type: 'button', className: 'dsh-settings-mini-btn',
        disabled: disabled || !value.trim(), onClick: () => update(false),
      }, t('settings.tokenSave')),
      h('button', {
        type: 'button', className: 'dsh-settings-mini-btn',
        disabled: disabled || source !== 'file', onClick: () => update(true),
      }, t('settings.tokenClear')),
    ),
    !isPreview && loaded !== true && loadError
      ? h('div', { className: 'dsh-home-feedback', role: 'status' }, `${t('settings.tokenLoadFailed')} (${loadError})`)
      : message && h('div', { className: 'dsh-home-feedback', role: 'status' }, message),
  )
}

export interface PluginSettingsModalProps {
  open: boolean
  onClose: () => void
  settingsState: ClientSettingsState
  onRefresh?: () => Promise<ClientSettingsState>
  onTokenStatusChange: (status: ClientTokenStatus) => void
  onMutate: (payload: Record<string, any>) => Promise<{ ok: boolean; data?: any; error?: string }>
  onPreviewGlassPreset?: (preset: GlassPreset | null, ownerId?: string) => void
  t: TranslateFn
  isPreview?: boolean
}

export function PluginSettingsModal({ open, onClose, settingsState, onRefresh, onTokenStatusChange, onMutate, onPreviewGlassPreset, t, isPreview = false }: PluginSettingsModalProps) {
  const current = settingsState?.settings || DEFAULT_CLIENT_SETTINGS
  const lockedSet = new Set(Array.isArray(settingsState?.lockedByEnv) ? settingsState.lockedByEnv : [])
  const enginesState = settingsState?.engines || { activeEngines: Object.values(BUILTIN_ENGINE_META), erasedBuiltins: [] }
  const [draft, setDraft] = React.useState(() => ({
    personaUrl: current.personaUrl || '',
    allowRemote: Boolean(current.allowRemote),
    allowedRootsText: Array.isArray(current.allowedRoots) ? current.allowedRoots.join('\n') : '',
    extraBlockedText: Array.isArray(current.extraBlockedPatterns) ? current.extraBlockedPatterns.join('\n') : '',
    autoLanding: current.autoLanding !== false,
    autoHidePersonaSectionsWhenOffline: current.autoHidePersonaSectionsWhenOffline !== false,
    hidePersonaPixel: Boolean(current.hidePersonaPixel),
    iframeIdleHibernateMinutes:
      typeof current.iframeIdleHibernateMinutes === 'number' && Number.isFinite(current.iframeIdleHibernateMinutes)
        ? current.iframeIdleHibernateMinutes
        : DEFAULT_IFRAME_IDLE_HIBERNATE_MINUTES,
    quotasRefreshSec: Math.round((current.quotasRefreshIntervalMs || QUOTAS_REFRESH_INTERVAL_MS) / 1000),
    staleSessionArchiveDays: Number(current.staleSessionArchiveDays) || DEFAULT_STALE_SESSION_ARCHIVE_DAYS,
    glassPreset: normalizeClientGlassPreset(current.glassPreset),
    homeSections: normalizeHomeSections(current.homeSections),
    routes: Array.isArray(current.routes) && current.routes.length > 0
      ? current.routes.map((r) => ({ ...r }))
      : DEFAULT_CLIENT_SETTINGS.routes.map((r) => ({ ...r })),
  }))
  const [newRoute, setNewRoute] = React.useState({ id: '', path: '', labelZh: '', labelEn: '' })
  const [draftSource, setDraftSource] = React.useState(current)
  const [newEngine, setNewEngine] = React.useState({ id: '', label: '', color: '#34d399', matchPatterns: '' })
  const [saving, setSaving] = React.useState(false)
  const [archivingStale, setArchivingStale] = React.useState(false)
  const [statusMsg, setStatusMsg] = React.useState('')
  const [archivePreview, setArchivePreview] = React.useState<any>(null)
  const previewOwnerRef = React.useRef<string>('')
  const onPreviewRef = React.useRef(onPreviewGlassPreset)
  onPreviewRef.current = onPreviewGlassPreset

  const needsSettings = !isPreview && settingsState.loaded !== true
  const canMutate = !isPreview && !needsSettings && draftSource === current && !saving
  React.useEffect(() => {
    if (open && needsSettings) void onRefresh?.()
  }, [open, needsSettings, onRefresh])

  React.useEffect(() => {
    if (!open) return () => {}
    const ownerId = `settings-drawer-${++settingsDrawerOwnerSeq}`
    previewOwnerRef.current = ownerId
    return () => {
      if (previewOwnerRef.current === ownerId) {
        previewOwnerRef.current = ''
      }
      onPreviewRef.current?.(null, ownerId)
    }
  }, [open])

  React.useEffect(() => {
    if (!open || Boolean(archivePreview)) return () => {}
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && !ev.defaultPrevented) {
        ev.preventDefault()
        const activeOwner = previewOwnerRef.current
        if (activeOwner) onPreviewRef.current?.(null, activeOwner)
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, archivePreview, onClose])

  React.useEffect(() => {
    if (!open) return
    setDraft({
      personaUrl: current.personaUrl || '',
      allowRemote: Boolean(current.allowRemote),
      allowedRootsText: Array.isArray(current.allowedRoots) ? current.allowedRoots.join('\n') : '',
      extraBlockedText: Array.isArray(current.extraBlockedPatterns) ? current.extraBlockedPatterns.join('\n') : '',
      autoLanding: current.autoLanding !== false,
      autoHidePersonaSectionsWhenOffline: current.autoHidePersonaSectionsWhenOffline !== false,
      hidePersonaPixel: Boolean(current.hidePersonaPixel),
      iframeIdleHibernateMinutes:
        typeof current.iframeIdleHibernateMinutes === 'number' && Number.isFinite(current.iframeIdleHibernateMinutes)
          ? current.iframeIdleHibernateMinutes
          : DEFAULT_IFRAME_IDLE_HIBERNATE_MINUTES,
      quotasRefreshSec: Math.round((current.quotasRefreshIntervalMs || QUOTAS_REFRESH_INTERVAL_MS) / 1000),
      staleSessionArchiveDays: Number(current.staleSessionArchiveDays) || DEFAULT_STALE_SESSION_ARCHIVE_DAYS,
      glassPreset: normalizeClientGlassPreset(current.glassPreset),
      homeSections: normalizeHomeSections(current.homeSections),
      routes: Array.isArray(current.routes) && current.routes.length > 0
        ? current.routes.map((r) => ({ ...r }))
        : DEFAULT_CLIENT_SETTINGS.routes.map((r) => ({ ...r })),
    })
    setDraftSource(current)
    setStatusMsg('')
  }, [open, current])

  if (!open) return null

  const activeDraftPreset = normalizeClientGlassPreset(draft.glassPreset)
  const isEnglishLocale = t('settings.open') === 'Settings'
  const releaseActivePreview = (ownerId = previewOwnerRef.current) => {
    if (ownerId) {
      onPreviewGlassPreset?.(null, ownerId)
    } else {
      onPreviewGlassPreset?.(null)
    }
  }
  const handleDismiss = () => {
    releaseActivePreview()
    onClose()
  }

  const moveSection = (index: number, delta: number) => {
    const target = index + delta
    if (target < 0 || target >= draft.homeSections.length) return
    const next = [...draft.homeSections]
    const tmp = next[index]
    next[index] = next[target]
    next[target] = tmp
    setDraft((prev) => ({ ...prev, homeSections: next }))
  }

  const toggleSection = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      homeSections: prev.homeSections.map((s) => (s.id === id ? { ...s, enabled: !s.enabled } : s)),
    }))
  }

  const toggleRoute = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      routes: prev.routes.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r)),
    }))
  }

  const removeRoute = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      routes: prev.routes.filter((r) => r.id !== id),
    }))
  }

  const addRouteToDraft = () => {
    const id = newRoute.id.trim().toLowerCase()
    const p = newRoute.path.trim()
    if (!id || !p.startsWith('/') || p.startsWith('//')) {
      setStatusMsg(t('settings.saveFailed'))
      return
    }
    if (draft.routes.some((r) => r.id === id)) return
    setDraft((prev) => ({
      ...prev,
      routes: [
        ...prev.routes,
        {
          id,
          path: p,
          labelZh: newRoute.labelZh.trim() || newRoute.labelEn.trim() || id,
          labelEn: newRoute.labelEn.trim() || newRoute.labelZh.trim() || id,
          enabled: true,
          builtin: false,
        },
      ],
    }))
    setNewRoute({ id: '', path: '', labelZh: '', labelEn: '' })
  }

  const handleSave = async () => {
    if (!canMutate) return
    const staleDays = Number(draft.staleSessionArchiveDays)
    if (!Number.isInteger(staleDays) || staleDays < 1 || staleDays > 90) {
      setStatusMsg(t('settings.staleArchiveInvalid'))
      return
    }
    const idleHibernateMins = Number(draft.iframeIdleHibernateMinutes)
    if (!Number.isInteger(idleHibernateMins) || idleHibernateMins < 0 || idleHibernateMins > 240) {
      setStatusMsg(t('settings.idleHibernateInvalid'))
      return
    }
    const saveOwnerId = previewOwnerRef.current
    setSaving(true)
    setStatusMsg('')
    const allowedRoots = draft.allowedRootsText.split('\n').map((s) => s.trim()).filter(Boolean)
    const extraBlockedPatterns = draft.extraBlockedText.split('\n').map((s) => s.trim()).filter(Boolean)
    const intervalMs = Math.max(15_000, Math.min(3_600_000, Math.round(Number(draft.quotasRefreshSec) || 120) * 1000))
    const res = await onMutate({
      personaUrl: draft.personaUrl.trim(),
      allowRemote: Boolean(draft.allowRemote),
      allowedRoots,
      extraBlockedPatterns,
      autoLanding: Boolean(draft.autoLanding),
      autoHidePersonaSectionsWhenOffline: Boolean(draft.autoHidePersonaSectionsWhenOffline),
      hidePersonaPixel: Boolean(draft.hidePersonaPixel),
      iframeIdleHibernateMinutes: idleHibernateMins,
      quotasRefreshIntervalMs: intervalMs,
      staleSessionArchiveDays: staleDays,
      glassPreset: draft.glassPreset,
      homeSections: draft.homeSections,
      routes: draft.routes,
    })
    setSaving(false)
    if (res?.ok) {
      releaseActivePreview(saveOwnerId)
    }
    setStatusMsg(res?.ok ? t('settings.saved') : (res?.error || t('settings.saveFailed')))
  }

  const executeArchiveStale = async () => {
    const staleDays = Number(archivePreview?.days) || Number(draft.staleSessionArchiveDays)
    setArchivePreview(null)
    setArchivingStale(true)
    try {
      const res = await fetch(ARCHIVE_PATH, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'archiveStale', days: staleDays }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data?.ok) {
        setStatusMsg(data?.error || t('settings.staleArchiveFailed'))
      } else if (Number(data.archivedCount) > 0) {
        setStatusMsg(
          t('settings.staleArchiveDone')
            .replace('{archived}', String(data.archivedCount))
            .replace('{days}', String(data.days || staleDays)),
        )
      } else {
        setStatusMsg(
          t('settings.staleArchiveEmpty').replace('{days}', String(data.days || staleDays)),
        )
      }
    } catch {
      setStatusMsg(t('settings.staleArchiveFailed'))
    } finally {
      setArchivingStale(false)
    }
  }

  const handleArchiveStale = async () => {
    if (isPreview || saving || archivingStale) return
    const staleDays = Number(draft.staleSessionArchiveDays)
    if (!Number.isInteger(staleDays) || staleDays < 1 || staleDays > 90) {
      setStatusMsg(t('settings.staleArchiveInvalid'))
      return
    }
    setArchivingStale(true)
    setStatusMsg('')
    try {
      const res = await fetch(ARCHIVE_PATH, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'archiveStale', days: staleDays, dryRun: true }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data?.ok) {
        setStatusMsg(data?.error || t('settings.staleArchiveFailed'))
      } else if (Number(data.matchedCount) > 0) setArchivePreview({ ...data, days: Number(data.days) || staleDays })
      else setStatusMsg(t('settings.staleArchiveEmpty').replace('{days}', String(data.days || staleDays)))
    } catch {
      setStatusMsg(t('settings.staleArchiveFailed'))
    } finally {
      setArchivingStale(false)
    }
  }

  const handleReset = async () => {
    if (!canMutate) return
    const resetOwnerId = previewOwnerRef.current
    setSaving(true)
    const res = await onMutate({ action: 'reset' })
    setSaving(false)
    if (res?.ok) {
      releaseActivePreview(resetOwnerId)
    }
    setStatusMsg(res?.ok ? t('settings.resetDone') : (res?.error || t('settings.saveFailed')))
  }

  const handleAddEngine = async () => {
    if (!canMutate) return
    const id = newEngine.id.trim().toLowerCase()
    if (!id) return
    setSaving(true)
    const res = await onMutate({
      action: 'addEngine',
      engine: {
        id,
        label: newEngine.label.trim() || id,
        color: newEngine.color.trim() || '#34d399',
        matchPatterns: newEngine.matchPatterns.split(',').map((s) => s.trim()).filter(Boolean),
      },
    })
    setSaving(false)
    if (res?.ok) {
      setNewEngine({ id: '', label: '', color: '#34d399', matchPatterns: '' })
      setStatusMsg(t('settings.saved'))
    } else {
      setStatusMsg(res?.error || t('settings.saveFailed'))
    }
  }

  const handleEraseEngine = async (id: string) => {
    if (!canMutate) return
    const opOwnerId = previewOwnerRef.current
    setSaving(true)
    const res = await onMutate({ action: 'eraseEngine', id })
    setSaving(false)
    if (res?.ok) {
      releaseActivePreview(opOwnerId)
    }
    setStatusMsg(res?.ok ? t('settings.saved') : (res?.error || t('settings.saveFailed')))
  }

  const handleRestoreEngine = async (id: string) => {
    if (!canMutate) return
    const opOwnerId = previewOwnerRef.current
    setSaving(true)
    const res = await onMutate({ action: 'restoreEngine', id })
    setSaving(false)
    if (res?.ok) {
      releaseActivePreview(opOwnerId)
    }
    setStatusMsg(res?.ok ? t('settings.saved') : (res?.error || t('settings.saveFailed')))
  }

  const envBadge = (key: string) => lockedSet.has(key)
    ? h('span', { className: 'dsh-settings-env-badge' }, t('settings.lockedByEnv'))
    : null

  return h(
    'div',
    {
      className: 'dsh-settings-backdrop',
      'data-panel': 'plugin-settings',
      'data-glass-preset': activeDraftPreset,
      role: 'dialog',
      'aria-label': t('settings.title'),
    },
    h(
      'div',
      { className: 'dsh-settings-drawer', 'data-glass-preset': activeDraftPreset },
      h(
        'div',
        { className: 'dsh-settings-head' },
        h('span', { className: 'dsh-settings-title' }, `⚙ ${t('settings.title')}`),
        h(
          'button',
          { type: 'button', className: 'dsh-settings-mini-btn', onClick: handleDismiss },
          t('settings.close'),
        ),
      ),
      h(
        'div',
        { className: 'dsh-settings-body' },
        needsSettings && h('div', { className: 'dsh-settings-row' },
          h('div', { className: 'dsh-home-feedback', role: 'status' },
            settingsState.loadError
              ? `${t('settings.loadFailed')} (${settingsState.loadError})`
              : t('settings.loading'),
          ),
          h('button', {
            type: 'button', className: 'dsh-settings-mini-btn', 'data-action': 'retry-settings',
            onClick: () => void onRefresh?.(),
          }, t('settings.retryLoad')),
        ),
        // 1. Basic & Glass
        h(
          'section',
          { className: 'dsh-settings-section', 'data-settings-section': 'basic' },
          h('div', { className: 'dsh-settings-section-title' }, t('settings.secBasic')),
          h(
            'label',
            { className: 'dsh-settings-row' },
            h('span', null, t('settings.autoLanding'), ' ', envBadge('autoLanding')),
            h('input', {
              type: 'checkbox',
              checked: draft.autoLanding,
              disabled: lockedSet.has('autoLanding'),
              onChange: (e) => setDraft((p) => ({ ...p, autoLanding: e.target.checked })),
            }),
          ),
          h(
            'label',
            { className: 'dsh-settings-row' },
            h('span', null, t('settings.autoHideOffline'), ' ', envBadge('autoHidePersonaSectionsWhenOffline')),
            h('input', {
              type: 'checkbox',
              checked: draft.autoHidePersonaSectionsWhenOffline,
              disabled: lockedSet.has('autoHidePersonaSectionsWhenOffline'),
              onChange: (e) => setDraft((p) => ({ ...p, autoHidePersonaSectionsWhenOffline: e.target.checked })),
            }),
          ),
          h(
            'label',
            { className: 'dsh-settings-row', title: t('settings.hidePersonaPixelHint') },
            h('span', null, t('settings.hidePersonaPixel'), ' ', envBadge('hidePersonaPixel')),
            h('input', {
              type: 'checkbox',
              'data-setting': 'hidePersonaPixel',
              checked: draft.hidePersonaPixel,
              disabled: lockedSet.has('hidePersonaPixel'),
              onChange: (e) => setDraft((p) => ({ ...p, hidePersonaPixel: e.target.checked })),
            }),
          ),
          h(
            'div',
            { className: 'dsh-settings-col dsh-settings-glass-field' },
            h('span', null, t('settings.glassPreset'), ' ', envBadge('glassPreset')),
            h(
              'div',
              { className: 'dsh-settings-segmented', 'data-role': 'glass-preset-picker', role: 'group' },
              GLASS_PRESET_OPTIONS.map((opt) =>
                h(
                  'button',
                  {
                    key: opt.id,
                    type: 'button',
                    className: 'dsh-settings-seg-btn',
                    'data-glass-option': opt.id,
                    'aria-pressed': activeDraftPreset === opt.id,
                    title: t(opt.descKey),
                    disabled: lockedSet.has('glassPreset'),
                    onClick: () => {
                      setDraft((p) => ({ ...p, glassPreset: opt.id }))
                      onPreviewGlassPreset?.(opt.id, previewOwnerRef.current || undefined)
                    },
                  },
                  h('span', { className: 'dsh-settings-glass-swatch', 'data-swatch': opt.id, 'aria-hidden': 'true' }),
                  h('span', { className: 'dsh-settings-seg-label' }, t(opt.labelKey)),
                  !isEnglishLocale && h('span', { className: 'dsh-settings-seg-sub' }, opt.enTag),
                ),
              ),
            ),
          ),
          h(
            'label',
            { className: 'dsh-settings-row', title: t('settings.idleHibernateHint') },
            h('span', null, t('settings.idleHibernateMinutes'), ' ', envBadge('iframeIdleHibernateMinutes')),
            h('input', {
              type: 'number',
              min: 0,
              max: 240,
              step: 1,
              className: 'dsh-settings-input',
              'data-setting': 'iframeIdleHibernateMinutes',
              style: { width: '90px' },
              value: draft.iframeIdleHibernateMinutes,
              disabled: lockedSet.has('iframeIdleHibernateMinutes'),
              onChange: (e) => setDraft((p) => ({ ...p, iframeIdleHibernateMinutes: Number(e.target.value) })),
            }),
          ),
          h(
            'label',
            { className: 'dsh-settings-row' },
            h('span', null, t('settings.quotasInterval'), ' ', envBadge('quotasRefreshIntervalMs')),
            h('input', {
              type: 'number',
              min: 15,
              max: 3600,
              className: 'dsh-settings-input',
              style: { width: '90px' },
              value: draft.quotasRefreshSec,
              disabled: lockedSet.has('quotasRefreshIntervalMs'),
              onChange: (e) => setDraft((p) => ({ ...p, quotasRefreshSec: Number(e.target.value) })),
            }),
          ),
          h(
            'div',
            { className: 'dsh-settings-row' },
            h('span', null, t('settings.staleArchiveDays'), ' ', envBadge('staleSessionArchiveDays')),
            h(
              'div',
              { style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } },
              h('input', {
                type: 'number',
                min: 1,
                max: 90,
                step: 1,
                className: 'dsh-settings-input',
                'data-setting': 'staleSessionArchiveDays',
                style: { width: '74px' },
                value: draft.staleSessionArchiveDays,
                disabled: lockedSet.has('staleSessionArchiveDays'),
                onChange: (e) => setDraft((p) => ({ ...p, staleSessionArchiveDays: Number(e.target.value) })),
              }),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-settings-mini-btn',
                  'data-action': 'archive-stale-sessions',
                  disabled: saving || archivingStale,
                  onClick: () => void handleArchiveStale(),
                },
                archivingStale ? t('settings.staleArchiveRunning') : t('settings.staleArchiveAction'),
              ),
            ),
          ),
        ),
        // 2. Home Sections
        h(
          'section',
          { className: 'dsh-settings-section', 'data-settings-section': 'homeSections' },
          h('div', { className: 'dsh-settings-section-title' }, t('settings.secHomeSections')),
          draft.homeSections.map((sec, idx) =>
            h(
              'div',
              { key: sec.id, className: 'dsh-settings-row', 'data-home-section-row': sec.id },
              h(
                'label',
                { style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } },
                h('input', {
                  type: 'checkbox',
                  'data-action': 'toggle-home-section',
                  checked: sec.enabled !== false,
                  onChange: () => toggleSection(sec.id),
                }),
                t(`settings.section.${sec.id}`),
              ),
              h(
                'div',
                { style: { display: 'inline-flex', gap: '4px' } },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-settings-mini-btn',
                    'data-action': 'move-section-up',
                    disabled: idx === 0,
                    onClick: () => moveSection(idx, -1),
                  },
                  `↑ ${t('settings.moveUp')}`,
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-settings-mini-btn',
                    'data-action': 'move-section-down',
                    disabled: idx === draft.homeSections.length - 1,
                    onClick: () => moveSection(idx, 1),
                  },
                  `↓ ${t('settings.moveDown')}`,
                ),
              ),
            ),
          ),
        ),
        // 3. Top Navigation Routes
        h(
          'section',
          { className: 'dsh-settings-section', 'data-settings-section': 'routes' },
          h('div', { className: 'dsh-settings-section-title' }, t('settings.secRoutes')),
          draft.routes.map((rt) =>
            h(
              'div',
              { key: rt.id, className: 'dsh-settings-row', 'data-route-row': rt.id },
              h(
                'label',
                { style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } },
                h('input', {
                  type: 'checkbox',
                  checked: rt.enabled !== false,
                  onChange: () => toggleRoute(rt.id),
                }),
                h('span', null, `${resolveRouteLabel(rt, t)} (${rt.path})`),
              ),
              !rt.builtin &&
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-settings-mini-btn',
                    'data-action': 'remove-custom-route',
                    onClick: () => removeRoute(rt.id),
                  },
                  t('settings.routeDelete'),
                ),
            ),
          ),
          h(
            'div',
            { className: 'dsh-settings-inline-grid' },
            h('input', {
              type: 'text',
              className: 'dsh-settings-input',
              placeholder: t('settings.routeId'),
              value: newRoute.id,
              onChange: (e) => setNewRoute((p) => ({ ...p, id: e.target.value })),
            }),
            h('input', {
              type: 'text',
              className: 'dsh-settings-input',
              placeholder: t('settings.routePath'),
              value: newRoute.path,
              onChange: (e) => setNewRoute((p) => ({ ...p, path: e.target.value })),
            }),
            h('input', {
              type: 'text',
              className: 'dsh-settings-input',
              placeholder: t('settings.routeLabelZh'),
              value: newRoute.labelZh,
              onChange: (e) => setNewRoute((p) => ({ ...p, labelZh: e.target.value })),
            }),
            h('input', {
              type: 'text',
              className: 'dsh-settings-input',
              placeholder: t('settings.routeLabelEn'),
              value: newRoute.labelEn,
              onChange: (e) => setNewRoute((p) => ({ ...p, labelEn: e.target.value })),
            }),
          ),
          h(
            'button',
            { type: 'button', className: 'dsh-settings-mini-btn', 'data-action': 'add-custom-route', onClick: addRouteToDraft },
            `+ ${t('settings.routeAdd')}`,
          ),
        ),
        // 4. Connection & Preview
        h(
          'section',
          { className: 'dsh-settings-section', 'data-settings-section': 'connection' },
          h('div', { className: 'dsh-settings-section-title' }, t('settings.secConnection')),
          h(
            'label',
            { className: 'dsh-settings-col' },
            h('span', null, t('settings.personaUrl'), ' ', envBadge('personaUrl')),
            h('input', {
              type: 'text',
              className: 'dsh-settings-input',
              value: draft.personaUrl,
              disabled: lockedSet.has('personaUrl'),
              onChange: (e) => setDraft((p) => ({ ...p, personaUrl: e.target.value })),
            }),
          ),
          h(
            'label',
            { className: 'dsh-settings-row' },
            h('span', null, t('settings.allowRemote'), ' ', envBadge('allowRemote')),
            h('input', {
              type: 'checkbox',
              checked: draft.allowRemote,
              disabled: lockedSet.has('allowRemote'),
              onChange: (e) => setDraft((p) => ({ ...p, allowRemote: e.target.checked })),
            }),
          ),
          h(PersonaTokenField, {
            t,
            isPreview,
            settingsState,
            personaUrlDraft: draft.personaUrl,
            onTokenStatusChange,
          }),
          h(
            'label',
            { className: 'dsh-settings-col' },
            h('span', null, t('settings.allowedRoots'), ' ', envBadge('allowedRoots')),
            h('textarea', {
              className: 'dsh-settings-textarea',
              value: draft.allowedRootsText,
              disabled: lockedSet.has('allowedRoots'),
              onChange: (e: any) => setDraft((p) => ({ ...p, allowedRootsText: e.target.value })),
            }),
          ),
          h(
            'label',
            { className: 'dsh-settings-col' },
            h('span', null, t('settings.extraBlocked'), ' ', envBadge('extraBlockedPatterns')),
            h('textarea', {
              className: 'dsh-settings-textarea',
              value: draft.extraBlockedText,
              disabled: lockedSet.has('extraBlockedPatterns'),
              onChange: (e: any) => setDraft((p) => ({ ...p, extraBlockedText: e.target.value })),
            }),
          ),
        ),
        // 5. Engines Registry
        h(
          'section',
          { className: 'dsh-settings-section', 'data-settings-section': 'engines' },
          h('div', { className: 'dsh-settings-section-title' }, t('settings.secEngines')),
          h(
            'div',
            { className: 'dsh-settings-chip-list' },
            (enginesState.activeEngines || []).map((eng) =>
              h(
                'span',
                { key: eng.id, className: 'dsh-settings-chip', 'data-engine-chip': eng.id },
                h('span', { className: 'dsh-settings-dot', style: { background: eng.color || '#94a3b8' } }),
                h('span', null, eng.label || eng.id),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-settings-mini-btn',
                    'data-action': 'erase-engine',
                    'data-engine-id': eng.id,
                    disabled: !canMutate,
                    onClick: () => void handleEraseEngine(eng.id),
                  },
                  '×',
                ),
              ),
            ),
          ),
          Array.isArray(enginesState.erasedBuiltins) &&
            enginesState.erasedBuiltins.length > 0 &&
            h(
              'div',
              { className: 'dsh-settings-col' },
              h('span', { style: { fontSize: '11px', opacity: 0.75 } }, t('settings.engineErasedLabel')),
              h(
                'div',
                { className: 'dsh-settings-chip-list' },
                enginesState.erasedBuiltins.map((eng) =>
                  h(
                    'button',
                    {
                      key: eng.id,
                      type: 'button',
                      className: 'dsh-settings-mini-btn',
                      'data-action': 'restore-engine',
                      'data-engine-id': eng.id,
                      disabled: !canMutate,
                      onClick: () => void handleRestoreEngine(eng.id),
                    },
                    `+ ${eng.label || eng.id}`,
                  ),
                ),
              ),
            ),
          h(
            'div',
            { className: 'dsh-settings-inline-grid' },
            h('input', {
              type: 'text',
              className: 'dsh-settings-input',
              placeholder: t('settings.engineId'),
              value: newEngine.id,
              onChange: (e) => setNewEngine((p) => ({ ...p, id: e.target.value })),
            }),
            h('input', {
              type: 'text',
              className: 'dsh-settings-input',
              placeholder: t('settings.engineLabel'),
              value: newEngine.label,
              onChange: (e) => setNewEngine((p) => ({ ...p, label: e.target.value })),
            }),
            h('input', {
              type: 'text',
              className: 'dsh-settings-input',
              placeholder: t('settings.engineColor'),
              value: newEngine.color,
              onChange: (e) => setNewEngine((p) => ({ ...p, color: e.target.value })),
            }),
            h('input', {
              type: 'text',
              className: 'dsh-settings-input',
              placeholder: t('settings.enginePatterns'),
              value: newEngine.matchPatterns,
              onChange: (e) => setNewEngine((p) => ({ ...p, matchPatterns: e.target.value })),
            }),
          ),
          h(
            'button',
            { type: 'button', className: 'dsh-settings-mini-btn', 'data-action': 'add-engine', disabled: !canMutate, onClick: () => void handleAddEngine() },
            `+ ${t('settings.engineAdd')}`,
          ),
        ),
        statusMsg && h('div', { className: 'dsh-home-feedback', role: 'status' }, statusMsg),
      ),
      h(
        'div',
        { className: 'dsh-settings-foot' },
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-settings-mini-btn',
            'data-action': 'reset-settings',
            disabled: !canMutate,
            onClick: () => void handleReset(),
          },
          t('settings.reset'),
        ),
        h(
          'div',
          { style: { display: 'inline-flex', gap: '6px' } },
          h(
            'button',
            { type: 'button', className: 'dsh-settings-mini-btn', onClick: handleDismiss },
            t('settings.close'),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-home-launch-btn',
              'data-primary': 'true',
              'data-action': 'save-settings',
              disabled: !canMutate,
              onClick: () => void handleSave(),
            },
            saving ? t('settings.saving') : t('settings.save'),
          ),
        ),
      ),
    ),
    h(ArchiveStaleConfirm, {
      open: Boolean(archivePreview),
      days: Number(archivePreview?.days) || Number(draft.staleSessionArchiveDays),
      preview: archivePreview,
      glassPreset: activeDraftPreset,
      t,
      onCancel: () => setArchivePreview(null),
      onConfirm: () => void executeArchiveStale(),
    }),
  )
}

