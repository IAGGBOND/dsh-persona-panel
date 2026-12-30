import type * as ReactNS from 'react'
import type { TranslateFn } from '../globals'
import {
  formatClockTime,
  formatCodexWindowLabel,
  formatCurrencyAmount,
  formatQuotaResetDetail,
  formatQuotaUnavailableReason,
  getQuotaTone,
  groupAntigravityWindows,
} from '../utils'
import { useSharedRelativeClock } from './RelativeTime'
import {
  QuotaProviderIcon,
  QuotaRefreshIcon,
  QuotaStatusIcon,
  type QuotaStatusIconKind,
} from '../markdown'

export interface CustomQuotaFormState {
  label: string
  displayMode: string
  url: string
  apiKeyEnv: string
  valuePath: string
  currency: string
  accentColor: string
}

export interface HomeQuotasCardProps {
  t: TranslateFn
  isPreview: boolean
  effectiveQuotas: any
  quotasLoading: boolean
  refreshingProviders: Record<string, boolean>
  nowTick?: number
  quotaManageOpen: boolean
  setQuotaManageOpen: ReactNS.Dispatch<ReactNS.SetStateAction<boolean>>
  quotaAddFormOpen: boolean
  setQuotaAddFormOpen: ReactNS.Dispatch<ReactNS.SetStateAction<boolean>>
  quotaMutating: boolean
  quotaFormError: string
  setQuotaFormError: ReactNS.Dispatch<ReactNS.SetStateAction<string>>
  customForm: CustomQuotaFormState
  setCustomForm: ReactNS.Dispatch<ReactNS.SetStateAction<CustomQuotaFormState>>
  onRefreshSingleProvider: (providerId: string) => void
  onRefreshAllProviders: (providerIds: string[]) => void
  onLoadQuotas: (triggerRefresh?: boolean) => void
  onMutateQuotaProviders: (payload: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>
  onSubmitCustomQuota: (ev: any) => Promise<void>
}

function worstWindowsTone(windows: any[]): 'normal' | 'low' | 'exhausted' {
  let worst: 'normal' | 'low' | 'exhausted' = 'normal'
  for (const win of Array.isArray(windows) ? windows : []) {
    const tone = getQuotaTone(win?.remainingPercent)
    if (tone === 'exhausted') return 'exhausted'
    if (tone === 'low') worst = 'low'
  }
  return worst
}

function renderIconAccentStyle(accentColor: unknown): Record<string, string> | undefined {
  if (typeof accentColor === 'string' && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/u.test(accentColor)) {
    return { color: accentColor, filter: `drop-shadow(0 0 6px ${accentColor}59)` }
  }
  return undefined
}

function resolveUnavailableIconKind(reason: unknown): QuotaStatusIconKind {
  if (reason === 'timeout') return 'timeout'
  if (reason === 'not-configured' || reason === 'http-401' || reason === 'http-403') return 'unconfigured'
  if (reason === 'not-installed') return 'not-installed'
  return 'unavailable'
}

export function HomeQuotasCard({
  t,
  isPreview,
  effectiveQuotas,
  quotasLoading,
  refreshingProviders,
  nowTick,
  quotaManageOpen,
  setQuotaManageOpen,
  quotaAddFormOpen,
  setQuotaAddFormOpen,
  quotaMutating,
  quotaFormError,
  setQuotaFormError,
  customForm,
  setCustomForm,
  onRefreshSingleProvider,
  onRefreshAllProviders,
  onLoadQuotas,
  onMutateQuotaProviders,
  onSubmitCustomQuota,
}: HomeQuotasCardProps) {
  const sharedClockNow = useSharedRelativeClock(isPreview || typeof nowTick === 'number')
  const effectiveNow = typeof nowTick === 'number' ? nowTick : sharedClockNow
  const initialLoading = !effectiveQuotas && quotasLoading
  const anyProviderRefreshing = Object.keys(refreshingProviders).length > 0
  const builtinMeta: Record<string, { id: string; label: string; accentColor: string; builtin: boolean; kind: string }> = {
    antigravity: { id: 'antigravity', label: t('home.quotaAntigravity'), accentColor: '#5eead4', builtin: true, kind: 'windows' },
    codex: { id: 'codex', label: t('home.quotaCodex'), accentColor: '#a78bfa', builtin: true, kind: 'windows' },
    dsh: { id: 'dsh', label: t('home.quotaDsh'), accentColor: '#60a5fa', builtin: true, kind: 'money' },
  }

  const rawProviders = Array.isArray(effectiveQuotas?.providers)
    ? effectiveQuotas.providers.filter((item: any) => (item?.id || item?.provider) !== 'claude')
    : [
        { ...builtinMeta.antigravity, ...(effectiveQuotas?.antigravity || { available: false, provider: 'antigravity' }) },
        { ...builtinMeta.codex, ...(effectiveQuotas?.codex || { available: false, provider: 'codex' }) },
        { ...builtinMeta.dsh, ...(effectiveQuotas?.dsh || { available: false, provider: 'dsh' }) },
      ]

  const hideUnavailable = effectiveQuotas?.hideUnavailable === true
  const erasedIds = Array.isArray(effectiveQuotas?.erasedIds) ? effectiveQuotas.erasedIds : []
  const erasedBuiltins = ['antigravity', 'codex', 'dsh']
    .filter((id) => erasedIds.includes(id))
    .map((id) => builtinMeta[id])

  let hiddenUnconfiguredCount = 0
  const visibleProviders = initialLoading
    ? rawProviders
    : rawProviders.filter((item: any) => {
        const isUnconfigured = !item?.available && (item?.reason === 'not-installed' || item?.reason === 'not-configured')
        if (hideUnavailable && isUnconfigured) {
          hiddenUnconfiguredCount += 1
          return false
        }
        return true
      })

  const computeItemTone = (item: any): 'normal' | 'low' | 'exhausted' => {
    if (!item?.available) return 'normal'
    if (Array.isArray(item.windows) && item.windows.length > 0) {
      return worstWindowsTone(item.windows)
    }
    if (item.kind === 'money' && typeof item.total === 'number') {
      return item.total <= 0 ? 'exhausted' : (item.total < 5 ? 'low' : 'normal')
    }
    if (item.kind === 'percent' && typeof item.remainingPercent === 'number') {
      return getQuotaTone(item.remainingPercent)
    }
    return 'normal'
  }

  const renderQuotaWindowRow = (key: string, label: string, remainingPercent: unknown, resetsAt: unknown) => {
    const pct = Math.max(0, Math.min(100, Number.isFinite(Number(remainingPercent)) ? Number(remainingPercent) : 0))
    const tone = getQuotaTone(pct)
    const exhausted = tone === 'exhausted'
    const resetDetail = formatQuotaResetDetail(resetsAt, t, { now: effectiveNow, exhausted })
    const barWidth = exhausted ? 0 : (tone === 'low' ? Math.max(4, pct) : pct)
    return h(
      'div',
      { key, className: 'dsh-home-quota-win', 'data-tone': tone },
      h(
        'div',
        { className: 'dsh-home-quota-win-head' },
        h(
          'span',
          { className: 'dsh-home-quota-win-label' },
          h('span', null, label),
          exhausted &&
            h(
              'span',
              { className: 'dsh-home-quota-pill', 'data-tone': 'exhausted' },
              h(QuotaStatusIcon, { kind: 'exhausted', size: 10 }),
              h('span', null, t('home.quotaExhausted')),
            ),
          tone === 'low' &&
            h(
              'span',
              { className: 'dsh-home-quota-pill', 'data-tone': 'low' },
              h(QuotaStatusIcon, { kind: 'low', size: 10 }),
              h('span', null, t('home.quotaLow')),
            ),
        ),
        h(
          'span',
          { className: 'dsh-home-quota-win-meta' },
          resetDetail && h('span', { className: 'dsh-home-quota-reset' }, resetDetail),
          h('span', { className: 'dsh-home-quota-pct' }, t('home.quotaRemaining').replace('{percent}', String(pct))),
        ),
      ),
      h(
        'div',
        {
          className: 'dsh-home-quota-bar',
          'data-tone': tone,
          'data-low': pct <= 20 ? 'true' : 'false',
          'data-exhausted': exhausted ? 'true' : 'false',
        },
        h('span', { style: { width: `${barWidth}%` } }),
      ),
    )
  }

  const itemTones = visibleProviders.map(computeItemTone)
  const sectionDotTone = itemTones.includes('exhausted')
    ? 'alert'
    : (itemTones.includes('low') ? 'warn' : 'quota')

  const renderProviderCard = (item: any, idx: number) => {
    const id = String(item?.id || item?.provider || `provider-${idx}`)
    const isCardRefreshing = Boolean(refreshingProviders[id] || item?.refreshing)
    const tone = computeItemTone(item)
    const displayLabel = builtinMeta[id]?.label || item?.label || id
    const kind = item?.kind || builtinMeta[id]?.kind || 'metric'
    const isAntigravity = id === 'antigravity'
    const isCodex = id === 'codex'
    const hasWindows = Boolean(item?.available && Array.isArray(item.windows) && item.windows.length > 0)
    const isMoney = Boolean(item?.available && kind === 'money' && typeof item.total === 'number')
    const isPercent = Boolean(item?.available && kind === 'percent' && typeof item.remainingPercent === 'number')
    const isMetric = Boolean(item?.available && !hasWindows && !isMoney && !isPercent && typeof item.value === 'number')

    const isUnavailableTimeout = !initialLoading && !isCardRefreshing && !item?.available && item?.reason === 'timeout'
    const lowStatusKey = kind === 'money' ? 'home.quotaLowBalance' : 'home.quotaLow'
    const lowStatusAttr = kind === 'money' ? 'low-balance' : 'low-quota'
    const statusBadgeNode = tone === 'exhausted'
      ? h(
          'span',
          { className: 'dsh-home-quota-pill', 'data-tone': 'exhausted', 'data-status-badge': 'exhausted' },
          h(QuotaStatusIcon, { kind: 'exhausted', size: 11 }),
          h('span', null, t('home.quotaExhausted')),
        )
      : tone === 'low'
        ? h(
            'span',
            { className: 'dsh-home-quota-pill', 'data-tone': 'low', 'data-status-badge': lowStatusAttr },
            h(QuotaStatusIcon, { kind: 'low', size: 11 }),
            h('span', null, t(lowStatusKey)),
          )
        : isUnavailableTimeout
          ? h(
              'span',
              { className: 'dsh-home-quota-pill', 'data-tone': 'timeout', 'data-status-badge': 'timeout' },
              h(QuotaStatusIcon, { kind: 'timeout', size: 11 }),
              h('span', null, t('home.quotaTimeoutShort')),
            )
          : null

    let badgeNode = null
    if (isAntigravity) {
      const sourceTag = item?.source === 'HUB' ? 'HUB' : 'AGY'
      badgeNode = h(
        React.Fragment,
        null,
        statusBadgeNode,
        (!statusBadgeNode || item?.source === 'HUB') &&
          h('span', { className: 'dsh-home-quota-pill' }, sourceTag),
      )
    } else if (isCodex) {
      const planBadge = item?.plan ? String(item.plan).trim().toUpperCase() : ''
      badgeNode = h(
        React.Fragment,
        null,
        statusBadgeNode,
        planBadge
          ? h('span', { className: 'dsh-home-quota-pill', 'data-tone': 'plan' }, planBadge)
          : h('span', { className: 'dsh-home-quota-pill' }, 'CLI'),
      )
    } else if (kind === 'money') {
      badgeNode = h(
        React.Fragment,
        null,
        statusBadgeNode,
        h(
          'span',
          { className: 'dsh-home-quota-pill' },
          isMoney && item.currency ? item.currency : (id === 'dsh' ? 'API' : t('home.quotasCustomBadge')),
        ),
      )
    } else {
      badgeNode = h(
        React.Fragment,
        null,
        statusBadgeNode,
        h('span', { className: 'dsh-home-quota-pill' }, item.unit || t('home.quotasCustomBadge')),
      )
    }

    let bodyContent = null
    if (initialLoading || (!item?.available && (item?.reason === 'pending' || isCardRefreshing))) {
      bodyContent = h(
        'div',
        { className: 'dsh-home-quota-empty', 'data-empty-reason': 'loading' },
        h(QuotaStatusIcon, { kind: 'loading', size: 13 }),
        h('span', null, t('home.quotaCardLoading')),
      )
    } else if (!item?.available) {
      const reasonCode = typeof item?.reason === 'string' && item.reason ? item.reason : 'unavailable'
      bodyContent = h(
        'div',
        { className: 'dsh-home-quota-empty', 'data-empty-reason': reasonCode },
        h(QuotaStatusIcon, { kind: resolveUnavailableIconKind(reasonCode), size: 13 }),
        h('span', null, formatQuotaUnavailableReason(item?.reason, t)),
      )
    } else if (isAntigravity && hasWindows) {
      const agyGroups = groupAntigravityWindows(item.windows)
      bodyContent = agyGroups.map((grp) =>
        h(
          'div',
          { key: grp.group, className: 'dsh-home-quota-group' },
          h('div', { className: 'dsh-home-quota-group-title' }, grp.group),
          grp.windows.map((win: any, wIdx: number) =>
            renderQuotaWindowRow(
              `${grp.group}-${win.id}-${wIdx}`,
              win.id === 'weekly' ? t('home.windowWeekly') : t('home.windowFiveHour'),
              win.remainingPercent,
              win.resetsAt,
            ),
          ),
        ),
      )
    } else if (hasWindows) {
      bodyContent = item.windows.map((win: any, wIdx: number) =>
        renderQuotaWindowRow(
          `${win.id || wIdx}-${wIdx}`,
          isCodex ? formatCodexWindowLabel(win, t) : (win.label || win.id || String(wIdx + 1)),
          win.remainingPercent,
          win.resetsAt,
        ),
      )
    } else if (isMoney) {
      const toppedUp = typeof item.toppedUp === 'number' && Number.isFinite(item.toppedUp) ? item.toppedUp : null
      const granted = typeof item.granted === 'number' && Number.isFinite(item.granted) ? item.granted : null
      const hasWalletBreakdown = toppedUp !== null || granted !== null
      const walletSum = Math.max(0, (toppedUp ?? 0) + (granted ?? 0))
      const topupRatio = walletSum > 0 ? Math.round(((toppedUp ?? 0) / walletSum) * 100) : 0
      const grantRatio = walletSum > 0 ? Math.max(0, 100 - topupRatio) : 0
      bodyContent = h(
        React.Fragment,
        null,
        h(
          'div',
          { className: 'dsh-home-quota-balance-hero' },
          h('span', { className: 'dsh-home-quota-balance-caption' }, t('home.quotaAvailableTotal')),
          h('span', { className: 'dsh-home-quota-amount' }, formatCurrencyAmount(item.currency, item.total)),
        ),
        hasWalletBreakdown && walletSum > 0 &&
          h(
            'div',
            { className: 'dsh-home-quota-wallet-bar', 'aria-hidden': 'true' },
            topupRatio > 0 && h('span', { className: 'dsh-home-quota-wallet-seg-topup', style: { width: `${topupRatio}%` } }),
            grantRatio > 0 && h('span', { className: 'dsh-home-quota-wallet-seg-grant', style: { width: `${grantRatio}%` } }),
          ),
        hasWalletBreakdown &&
          h(
            'div',
            { className: 'dsh-home-quota-sub' },
            `${t('home.quotaToppedUp')} ${formatCurrencyAmount(item.currency, toppedUp ?? 0)} · ${t('home.quotaGranted')} ${formatCurrencyAmount(item.currency, granted ?? 0)}`,
          ),
        !hasWalletBreakdown && typeof item.secondaryValue === 'number' &&
          h(
            'div',
            { className: 'dsh-home-quota-sub' },
            `${t('home.quotasMetricSecondary')} ${formatCurrencyAmount(item.currency, item.secondaryValue)}`,
          ),
      )
    } else if (isPercent) {
      const pct = Math.max(0, Math.min(100, Math.round(item.remainingPercent)))
      bodyContent = h(
        React.Fragment,
        null,
        renderQuotaWindowRow(`${id}-pct`, item.unit || displayLabel, pct, item.resetsAt),
        typeof item.secondaryValue === 'number' &&
          h(
            'div',
            { className: 'dsh-home-quota-sub' },
            `${t('home.quotasMetricSecondary')}: ${item.secondaryValue}${item.unit ? ` ${item.unit}` : ''}`,
          ),
      )
    } else if (isMetric) {
      bodyContent = h(
        React.Fragment,
        null,
        h(
          'div',
          { className: 'dsh-home-quota-balance-hero' },
          item.unit && h('span', { className: 'dsh-home-quota-balance-caption' }, item.unit),
          h('span', { className: 'dsh-home-quota-amount' }, `${item.value}${item.unit ? ` ${item.unit}` : ''}`),
        ),
        typeof item.secondaryValue === 'number' &&
          h(
            'div',
            { className: 'dsh-home-quota-sub' },
            `${t('home.quotasMetricSecondary')}: ${item.secondaryValue}${item.unit ? ` ${item.unit}` : ''}`,
          ),
      )
    } else {
      const reasonCode = typeof item?.reason === 'string' && item.reason ? item.reason : 'unavailable'
      bodyContent = h(
        'div',
        { className: 'dsh-home-quota-empty', 'data-empty-reason': reasonCode },
        h(QuotaStatusIcon, { kind: resolveUnavailableIconKind(reasonCode), size: 13 }),
        h('span', null, formatQuotaUnavailableReason(item?.reason, t)),
      )
    }

    return h(
      'article',
      {
        key: id,
        className: 'dsh-home-quota-card',
        'data-provider': id,
        'data-kind': kind,
        'data-tone': tone,
        'data-refreshing': isCardRefreshing ? 'true' : 'false',
      },
      h(
        'div',
        { className: 'dsh-home-quota-top' },
        h(
          'span',
          { className: 'dsh-home-quota-brand' },
          h(
            'span',
            {
              className: 'dsh-home-quota-icon',
              'data-provider': id,
              'data-role': 'quota-provider-icon',
              style: !builtinMeta[id] ? renderIconAccentStyle(item?.accentColor) : undefined,
            },
            h(QuotaProviderIcon, { provider: id, size: 14 }),
          ),
          h('span', { className: 'dsh-home-quota-name' }, displayLabel),
        ),
        h(
          'span',
          { className: 'dsh-home-quota-badges' },
          badgeNode,
          !quotaManageOpen &&
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-home-quota-card-refresh-btn',
                'data-action': 'refresh-provider-quota',
                'data-provider-id': id,
                'data-loading': isCardRefreshing ? 'true' : 'false',
                title: isCardRefreshing ? t('home.quotaCardRefreshing') : t('home.quotaCardRefresh'),
                'aria-label': isCardRefreshing ? t('home.quotaCardRefreshing') : t('home.quotaCardRefresh'),
                disabled: isPreview || isCardRefreshing,
                onClick: () => onRefreshSingleProvider(id),
              },
              h(QuotaRefreshIcon, { spinning: isCardRefreshing }),
            ),
          quotaManageOpen &&
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-home-quota-erase-btn',
                'data-action': 'erase-quota-provider',
                'data-provider-id': id,
                title: t('home.quotasEraseTitle'),
                disabled: isPreview || quotaMutating,
                onClick: () => void onMutateQuotaProviders({ action: 'erase', id }),
              },
              t('home.quotasErase'),
            ),
        ),
      ),
      h(
        'div',
        { className: 'dsh-home-quota-body' },
        bodyContent,
        (item?.updatedAt || isCardRefreshing || item?.stale) &&
          h(
            'div',
            { className: 'dsh-home-quota-card-foot', 'data-role': 'provider-quota-footer' },
            item?.updatedAt &&
              h(
                'span',
                { className: 'dsh-home-quota-card-updated' },
                t('home.quotasUpdatedAt').replace('{time}', formatClockTime(item.updatedAt)),
              ),
            isCardRefreshing &&
              h('span', { className: 'dsh-home-quota-card-notice', 'data-tone': 'info' }, t('home.quotaCardRefreshing')),
            !isCardRefreshing &&
              item?.stale &&
              h(
                'span',
                { className: 'dsh-home-quota-card-notice', 'data-tone': 'warn' },
                h(QuotaStatusIcon, {
                  kind: item?.lastError === 'timeout' ? 'timeout' : 'unavailable',
                  size: 11,
                }),
                h('span', null, item?.lastError === 'timeout' ? t('home.quotaTimeoutShort') : t('home.healthStale')),
              ),
          ),
      ),
    )
  }

  const renderedCards = visibleProviders.map(renderProviderCard)
  const countAttr = renderedCards.length <= 4 ? String(renderedCards.length) : 'many'

  const updatedClock = effectiveQuotas?.generatedAt ? formatClockTime(effectiveQuotas.generatedAt) : ''
  const isAnyRefreshing = quotasLoading || anyProviderRefreshing
  const updatedLabel = isAnyRefreshing
    ? t('home.quotasRefreshing')
    : (updatedClock ? t('home.quotasUpdatedAt').replace('{time}', updatedClock) : '')

  const handleRefreshAllClick = () => {
    if (isPreview) return
    const ids = rawProviders.map((p: any) => String(p?.id || p?.provider || '')).filter(Boolean)
    if (effectiveQuotas && ids.length > 0) {
      onRefreshAllProviders(ids)
    } else {
      onLoadQuotas(true)
    }
  }

  return h(
    'section',
    {
      key: 'quotas',
      className: 'dsh-home-glass dsh-home-quotas-section',
      'data-module': 'provider-quotas',
      'data-section-id': 'quotas',
    },
    h(
      'div',
      { className: 'dsh-home-quotas-head' },
      h(
        'span',
        { className: 'dsh-home-quotas-title' },
        h('span', { className: 'dsh-home-panel-dot', 'data-tone': sectionDotTone }),
        h('span', null, t('home.quotasTitle')),
        hiddenUnconfiguredCount > 0 &&
          h(
            'span',
            { className: 'dsh-home-quotas-hidden-pill', 'data-hidden-count': String(hiddenUnconfiguredCount) },
            t('home.quotasHiddenCount').replace('{count}', String(hiddenUnconfiguredCount)),
          ),
      ),
      h(
        'div',
        { className: 'dsh-home-quotas-tools' },
        updatedLabel && h('span', { className: 'dsh-home-quotas-updated' }, updatedLabel),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-home-quotas-manage-btn',
            'data-action': 'toggle-manage-quotas',
            'data-active': quotaManageOpen ? 'true' : 'false',
            onClick: () => {
              setQuotaManageOpen((prev) => !prev)
              setQuotaFormError('')
            },
          },
          quotaManageOpen ? t('home.quotasManageDone') : t('home.quotasManage'),
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-home-quotas-refresh-btn',
            'data-action': 'refresh-quotas',
            disabled: isPreview || isAnyRefreshing,
            onClick: handleRefreshAllClick,
          },
          h(QuotaRefreshIcon, { spinning: isAnyRefreshing }),
          h('span', null, t('home.quotasRefresh')),
        ),
      ),
    ),
    quotaManageOpen &&
      h(
        'div',
        { className: 'dsh-home-quotas-manage-bar', 'data-panel': 'quota-manage' },
        h(
          'div',
          { className: 'dsh-home-quotas-manage-row' },
          h(
            'label',
            { className: 'dsh-home-quotas-switch' },
            h('input', {
              type: 'checkbox',
              'data-action': 'toggle-hide-unavailable',
              checked: hideUnavailable,
              disabled: isPreview || quotaMutating,
              onChange: (ev) =>
                void onMutateQuotaProviders({
                  action: 'set-preferences',
                  hideUnavailable: Boolean(ev.target.checked),
                }),
            }),
            h('span', null, t('home.quotasAutoHide')),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-home-quotas-manage-btn',
              'data-action': 'toggle-add-quota-form',
              'data-active': quotaAddFormOpen ? 'true' : 'false',
              onClick: () => {
                setQuotaAddFormOpen((prev) => !prev)
                setQuotaFormError('')
              },
            },
            t('home.quotasAddCustomToggle'),
          ),
        ),
        erasedBuiltins.length > 0 &&
          h(
            'div',
            { className: 'dsh-home-quotas-restore-row', 'data-panel': 'quota-restore' },
            h('span', null, `${t('home.quotasRestoreBuiltins')}:`),
            erasedBuiltins.map((meta) =>
              h(
                'button',
                {
                  key: meta.id,
                  type: 'button',
                  className: 'dsh-home-quotas-restore-chip',
                  'data-action': 'restore-quota-provider',
                  'data-provider-id': meta.id,
                  disabled: isPreview || quotaMutating,
                  onClick: () => void onMutateQuotaProviders({ action: 'add', id: meta.id }),
                },
                `+ ${meta.label}`,
              ),
            ),
          ),
        quotaAddFormOpen &&
          h(
            'form',
            {
              className: 'dsh-home-quotas-form',
              'data-panel': 'quota-add-form',
              onSubmit: onSubmitCustomQuota,
            },
            h(
              'div',
              { className: 'dsh-home-quotas-field' },
              h('label', null, t('home.quotasFormLabel')),
              h('input', {
                type: 'text',
                className: 'dsh-home-quotas-input',
                value: customForm.label,
                placeholder: t('home.quotasFormLabelPh'),
                onChange: (ev: any) => setCustomForm((prev) => ({ ...prev, label: ev.target.value })),
              }),
            ),
            h(
              'div',
              { className: 'dsh-home-quotas-field' },
              h('label', null, t('home.quotasFormMode')),
              h(
                'select',
                {
                  className: 'dsh-home-quotas-input',
                  value: customForm.displayMode,
                  onChange: (ev: any) => setCustomForm((prev) => ({ ...prev, displayMode: ev.target.value })),
                },
                h('option', { value: 'money' }, t('home.quotasModeMoney')),
                h('option', { value: 'percent' }, t('home.quotasModePercent')),
                h('option', { value: 'metric' }, t('home.quotasModeMetric')),
              ),
            ),
            h(
              'div',
              { className: 'dsh-home-quotas-field', 'data-wide': 'true' },
              h('label', null, t('home.quotasFormUrl')),
              h('input', {
                type: 'url',
                className: 'dsh-home-quotas-input',
                value: customForm.url,
                placeholder: t('home.quotasFormUrlPh'),
                onChange: (ev: any) => setCustomForm((prev) => ({ ...prev, url: ev.target.value })),
              }),
            ),
            h(
              'div',
              { className: 'dsh-home-quotas-field' },
              h('label', null, t('home.quotasFormEnv')),
              h('input', {
                type: 'text',
                className: 'dsh-home-quotas-input',
                value: customForm.apiKeyEnv,
                placeholder: t('home.quotasFormEnvPh'),
                onChange: (ev: any) => setCustomForm((prev) => ({ ...prev, apiKeyEnv: ev.target.value })),
              }),
            ),
            h(
              'div',
              { className: 'dsh-home-quotas-field' },
              h('label', null, t('home.quotasFormValuePath')),
              h('input', {
                type: 'text',
                className: 'dsh-home-quotas-input',
                value: customForm.valuePath,
                placeholder: t('home.quotasFormValuePathPh'),
                onChange: (ev: any) => setCustomForm((prev) => ({ ...prev, valuePath: ev.target.value })),
              }),
            ),
            h(
              'div',
              { className: 'dsh-home-quotas-field' },
              h('label', null, t('home.quotasFormCurrency')),
              h('input', {
                type: 'text',
                className: 'dsh-home-quotas-input',
                value: customForm.currency,
                placeholder: t('home.quotasFormCurrencyPh'),
                onChange: (ev: any) => setCustomForm((prev) => ({ ...prev, currency: ev.target.value })),
              }),
            ),
            h(
              'div',
              { className: 'dsh-home-quotas-field' },
              h('label', null, t('home.quotasFormColor')),
              h('input', {
                type: 'text',
                className: 'dsh-home-quotas-input',
                value: customForm.accentColor,
                placeholder: '#f472b6',
                onChange: (ev: any) => setCustomForm((prev) => ({ ...prev, accentColor: ev.target.value })),
              }),
            ),
            h(
              'div',
              { className: 'dsh-home-quotas-form-actions' },
              quotaFormError && h('span', { className: 'dsh-home-quotas-form-error' }, quotaFormError),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-home-quotas-manage-btn',
                  onClick: () => {
                    setQuotaAddFormOpen(false)
                    setQuotaFormError('')
                  },
                },
                t('home.quotasFormCancel'),
              ),
              h(
                'button',
                {
                  type: 'submit',
                  className: 'dsh-home-quotas-refresh-btn',
                  'data-action': 'submit-custom-quota',
                  disabled: isPreview || quotaMutating,
                },
                quotaMutating ? t('home.quotasFormSubmitting') : t('home.quotasFormSubmit'),
              ),
            ),
          ),
      ),
    renderedCards.length === 0
      ? h(
          'div',
          { className: 'dsh-home-quotas-empty-bar', 'data-count': '0' },
          h(
            'span',
            null,
            hiddenUnconfiguredCount > 0
              ? t('home.quotasEmptyHidden').replace('{count}', String(hiddenUnconfiguredCount))
              : t('home.quotasEmptyTitle'),
          ),
          h(
            'div',
            { className: 'dsh-home-quotas-empty-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-home-quotas-manage-btn',
                'data-action': 'empty-manage-quotas',
                onClick: () => setQuotaManageOpen(true),
              },
              t('home.quotasManage'),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-home-quotas-refresh-btn',
                'data-action': 'empty-add-quota',
                onClick: () => {
                  setQuotaManageOpen(true)
                  setQuotaAddFormOpen(true)
                },
              },
              t('home.quotasAddSource'),
            ),
          ),
        )
      : h(
          'div',
          {
            className: 'dsh-home-quotas-grid',
            'data-count': countAttr,
            'data-visible-count': String(renderedCards.length),
          },
          renderedCards,
        ),
  )
}
