import type { GlassPreset } from '../shared/types'
import { normalizeParentOrigin } from './security'
import {
  PROXY_AUTH_PLACEHOLDER_TOKEN,
  PROXY_CLIENT_TOKEN_PREFIX,
  PROXY_LAUNCH_QUERY_PARAM,
} from './constants'
import { GLASS_PRESETS, getEffectiveSettingsSync } from './settings'

export interface GlassPresetTokens {
  surface: string
  inset: string
  field: string
  line: string
  lineStrong: string
  sidebarGroupBg: string
  stripeBg: string
  l1Blur: string
  l2Bg: string
  l2Blur: string
  dockBg: string
  l3Surface: string
  l3Inset: string
  l3Field: string
  l3Blur: string
}

export interface BootScriptOptions {
  glassPreset?: string
  hidePersonaPixel?: boolean
  env?: NodeJS.ProcessEnv
  settingsFile?: string
  nonce?: string
  proxyClientToken?: string
  bridgeToken?: string
  allowedParentOrigins?: readonly string[]
}

const VALID_NONCE_RE = /^[A-Za-z0-9+/=_-]{16,128}$/

function formatNonceAttr(nonce: unknown): string {
  return typeof nonce === 'string' && VALID_NONCE_RE.test(nonce) ? ` nonce="${nonce}"` : ''
}

export const GLASS_THEME_PRESETS: Readonly<Record<GlassPreset, Readonly<GlassPresetTokens>>> = Object.freeze({
  smoky: Object.freeze({
    surface: 'rgba(18, 20, 26, 0.36)',
    inset: 'rgba(14, 16, 22, 0.28)',
    field: 'rgba(18, 20, 26, 0.56)',
    line: 'rgba(255, 255, 255, 0.11)',
    lineStrong: 'rgba(255, 255, 255, 0.18)',
    sidebarGroupBg: 'rgba(16, 18, 24, 0.3)',
    stripeBg: 'rgba(18, 20, 26, 0.34)',
    l1Blur: 'blur(16px) saturate(135%)',
    l2Bg: 'rgba(15, 17, 23, 0.74)',
    l2Blur: 'blur(20px) saturate(140%)',
    dockBg: 'rgba(15, 17, 23, 0.78)',
    l3Surface: 'rgba(20, 22, 29, 0.92)',
    l3Inset: 'rgba(28, 31, 40, 0.88)',
    l3Field: 'rgba(28, 31, 40, 0.92)',
    l3Blur: 'blur(24px) saturate(150%)',
  }),
  clear: Object.freeze({
    surface: 'rgba(18, 20, 26, 0.28)',
    inset: 'rgba(14, 16, 22, 0.22)',
    field: 'rgba(18, 20, 26, 0.48)',
    line: 'rgba(255, 255, 255, 0.13)',
    lineStrong: 'rgba(255, 255, 255, 0.20)',
    sidebarGroupBg: 'rgba(16, 18, 24, 0.24)',
    stripeBg: 'rgba(18, 20, 26, 0.26)',
    l1Blur: 'blur(10px) saturate(125%)',
    l2Bg: 'rgba(15, 17, 23, 0.64)',
    l2Blur: 'blur(14px) saturate(130%)',
    dockBg: 'rgba(15, 17, 23, 0.68)',
    l3Surface: 'rgba(20, 22, 29, 0.86)',
    l3Inset: 'rgba(28, 31, 40, 0.80)',
    l3Field: 'rgba(28, 31, 40, 0.86)',
    l3Blur: 'blur(18px) saturate(140%)',
  }),
  solid: Object.freeze({
    surface: 'rgba(18, 20, 26, 0.76)',
    inset: 'rgba(14, 16, 22, 0.68)',
    field: 'rgba(18, 20, 26, 0.84)',
    line: 'rgba(255, 255, 255, 0.12)',
    lineStrong: 'rgba(255, 255, 255, 0.19)',
    sidebarGroupBg: 'rgba(16, 18, 24, 0.72)',
    stripeBg: 'rgba(18, 20, 26, 0.74)',
    l1Blur: 'blur(10px) saturate(110%)',
    l2Bg: 'rgba(15, 17, 23, 0.92)',
    l2Blur: 'blur(12px) saturate(112%)',
    dockBg: 'rgba(15, 17, 23, 0.94)',
    l3Surface: 'rgba(20, 22, 29, 0.96)',
    l3Inset: 'rgba(28, 31, 40, 0.94)',
    l3Field: 'rgba(28, 31, 40, 0.96)',
    l3Blur: 'blur(14px) saturate(115%)',
  }),
  midnight: Object.freeze({
    surface: 'rgba(12, 20, 34, 0.44)',
    inset: 'rgba(9, 15, 27, 0.34)',
    field: 'rgba(12, 20, 34, 0.60)',
    line: 'rgba(148, 197, 255, 0.16)',
    lineStrong: 'rgba(186, 224, 255, 0.24)',
    sidebarGroupBg: 'rgba(10, 17, 30, 0.36)',
    stripeBg: 'rgba(12, 20, 34, 0.40)',
    l1Blur: 'blur(18px) saturate(138%)',
    l2Bg: 'rgba(11, 18, 31, 0.78)',
    l2Blur: 'blur(22px) saturate(142%)',
    dockBg: 'rgba(11, 18, 31, 0.82)',
    l3Surface: 'rgba(13, 21, 36, 0.94)',
    l3Inset: 'rgba(19, 30, 49, 0.90)',
    l3Field: 'rgba(19, 30, 49, 0.94)',
    l3Blur: 'blur(24px) saturate(150%)',
  }),
  obsidian: Object.freeze({
    surface: 'rgba(22, 19, 17, 0.44)',
    inset: 'rgba(17, 14, 13, 0.34)',
    field: 'rgba(22, 19, 17, 0.62)',
    line: 'rgba(245, 228, 210, 0.13)',
    lineStrong: 'rgba(255, 238, 220, 0.21)',
    sidebarGroupBg: 'rgba(19, 16, 14, 0.36)',
    stripeBg: 'rgba(22, 19, 17, 0.40)',
    l1Blur: 'blur(18px) saturate(128%)',
    l2Bg: 'rgba(19, 16, 15, 0.78)',
    l2Blur: 'blur(22px) saturate(132%)',
    dockBg: 'rgba(19, 16, 15, 0.82)',
    l3Surface: 'rgba(24, 20, 18, 0.94)',
    l3Inset: 'rgba(34, 29, 26, 0.90)',
    l3Field: 'rgba(34, 29, 26, 0.94)',
    l3Blur: 'blur(24px) saturate(138%)',
  }),
  flat: Object.freeze({
    surface: 'rgba(20, 22, 28, 0.94)',
    inset: 'rgba(15, 17, 23, 0.92)',
    field: 'rgba(24, 27, 35, 0.96)',
    line: 'rgba(255, 255, 255, 0.11)',
    lineStrong: 'rgba(255, 255, 255, 0.18)',
    sidebarGroupBg: 'rgba(17, 19, 25, 0.94)',
    stripeBg: 'rgba(20, 22, 28, 0.94)',
    l1Blur: 'none',
    l2Bg: 'rgba(17, 19, 25, 0.97)',
    l2Blur: 'none',
    dockBg: 'rgba(17, 19, 25, 0.98)',
    l3Surface: 'rgba(22, 24, 32, 0.99)',
    l3Inset: 'rgba(30, 33, 43, 0.98)',
    l3Field: 'rgba(30, 33, 43, 0.99)',
    l3Blur: 'none',
  }),
})

export function normalizeGlassPreset(preset: unknown): GlassPreset {
  const clean = typeof preset === 'string' ? preset.trim().toLowerCase() : ''
  return (GLASS_PRESETS as readonly string[]).includes(clean) ? (clean as GlassPreset) : 'smoky'
}

export function getGlassThemeVars(preset: unknown = 'smoky'): readonly (readonly [string, string])[] {
  const p = GLASS_THEME_PRESETS[normalizeGlassPreset(preset)]
  return Object.freeze([
    ['color-scheme', 'dark'],
    ['--page', 'transparent'],
    ['--canvas', 'transparent'],
    ['--tone-page', 'transparent'],
    ['--tone-canvas', 'transparent'],
    ['--startup-light-canvas', 'transparent'],
    ['--startup-dark-canvas', 'transparent'],
    ['--surface', p.surface],
    ['--inset', p.inset],
    ['--field', p.field],
    ['--hover', 'rgba(255, 255, 255, 0.08)'],
    ['--hover-2', 'rgba(255, 255, 255, 0.13)'],
    ['--line', p.line],
    ['--line-strong', p.lineStrong],
    ['--sidebar-group-bg', p.sidebarGroupBg],
    ['--stripe-bg', p.stripeBg],
    ['--ink', 'rgba(241, 243, 247, 0.94)'],
    ['--ink-2', 'rgba(224, 229, 238, 0.78)'],
    ['--ink-3', 'rgba(206, 213, 226, 0.6)'],
    ['--assistant-dock-open-max', 'min(74vh, 680px)'],
    ['--assistant-dock-verify-preview-max', 'min(78vh, 740px)'],
  ] as const)
}

function getAllPresetLayerVars(preset: GlassPreset): readonly (readonly [string, string])[] {
  const p = GLASS_THEME_PRESETS[preset]
  return [
    ...getGlassThemeVars(preset),
    ['--dsh-l1-blur', p.l1Blur],
    ['--dsh-l2-bg', p.l2Bg],
    ['--dsh-l2-blur', p.l2Blur],
    ['--dsh-dock-bg', p.dockBg],
    ['--dsh-l3-surface', p.l3Surface],
    ['--dsh-l3-inset', p.l3Inset],
    ['--dsh-l3-field', p.l3Field],
    ['--dsh-l3-blur', p.l3Blur],
  ]
}

// Single source of truth for L0/L1 glass theme variables shared by both boot script and injected stylesheet
export const GLASS_THEME_VARS = getGlassThemeVars('smoky')

export function buildGlassThemeInject(
  preset: unknown = 'smoky',
  options: { nonce?: string } = {},
): string {
  const normalized = normalizeGlassPreset(preset)
  const p = GLASS_THEME_PRESETS[normalized]
  const nonceAttr = formatNonceAttr(options.nonce)

  const rootDecls = getAllPresetLayerVars(normalized)
    .map(([prop, value]) => `  ${prop}: ${value} !important;`)
    .join('\n')

  const presetOverrideBlocks = GLASS_PRESETS.map((id) => {
    const decls = getAllPresetLayerVars(id)
      .filter(([prop]) => prop.startsWith('--surface') || prop.startsWith('--inset') || prop.startsWith('--field') || prop.startsWith('--line') || prop.startsWith('--sidebar-') || prop.startsWith('--stripe-') || prop.startsWith('--dsh-l') || prop.startsWith('--dsh-dock-'))
      .map(([prop, value]) => `  ${prop}: ${value} !important;`)
      .join('\n')
    return `html[data-dsh-glass-preset="${id}"],
html.dark[data-dsh-glass-preset="${id}"],
:root.dark[data-dsh-glass-preset="${id}"][data-surface-style="liquid-glass"] {
${decls}
}`
  }).join('\n')

  return `<style id="dsh-persona-glass-theme"${nonceAttr} data-glass-preset="${normalized}">
:root,
:root.dark,
html.dark,
:root.dark[data-surface-style="liquid-glass"] {
${rootDecls}
}
${presetOverrideBlocks}
/* L0: pure transparent canvas (excluding sticky overlays/status bars and L3 panels/dialogs so scrolling text never bleeds through) */
html,
body,
#root,
[data-app-shell],
main,
.bg-page:not(.sticky):not([data-side-panel]):not([role="dialog"]):not([role="alertdialog"]):not([aria-modal="true"]):not(.shadow-overlay):not(.p-frosted-panel),
.bg-canvas:not(.sticky):not([data-side-panel]):not([role="dialog"]):not([role="alertdialog"]):not([aria-modal="true"]):not(.shadow-overlay):not(.p-frosted-panel),
.bg-page\\/50:not(.sticky):not([data-side-panel]):not([role="dialog"]):not([role="alertdialog"]):not([aria-modal="true"]):not(.shadow-overlay):not(.p-frosted-panel),
.bg-page\\/80:not(.sticky):not([data-side-panel]):not([role="dialog"]):not([role="alertdialog"]):not([aria-modal="true"]):not(.shadow-overlay):not(.p-frosted-panel),
.bg-page\\/85:not(.sticky):not([data-side-panel]):not([role="dialog"]):not([role="alertdialog"]):not([aria-modal="true"]):not(.shadow-overlay):not(.p-frosted-panel),
.bg-page\\/95:not(.sticky):not([data-side-panel]):not([role="dialog"]):not([role="alertdialog"]):not([aria-modal="true"]):not(.shadow-overlay):not(.p-frosted-panel),
.bg-canvas\\/90:not(.sticky):not([data-side-panel]):not([role="dialog"]):not([role="alertdialog"]):not([aria-modal="true"]):not(.shadow-overlay):not(.p-frosted-panel) {
  background: transparent !important;
  background-color: transparent !important;
}
/* L1: frosted glass only on top-level surfaces */
aside,
nav,
[data-surface],
[data-sidebar-column],
.bg-surface,
[class*="bg-[var(--surface)]"],
[class*="bg-[var(--sidebar-group-bg)]"] {
  backdrop-filter: var(--dsh-l1-blur, ${p.l1Blur});
  -webkit-backdrop-filter: var(--dsh-l1-blur, ${p.l1Blur});
}
/* Anti-double-blur: nested cards inside a frosted container drop inner blur to prevent double-glass seams */
:is(aside, .bg-surface, [data-side-panel], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [aria-modal="true"], .shadow-overlay, .p-frosted-panel) :is(.bg-surface, [data-surface], [class*="bg-[var(--surface)]"]) {
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
  background-color: rgba(255, 255, 255, 0.045) !important;
}
/* L2: sticky headers & sticky status/progress bars — frosted higher opacity so scrolling text/wallpaper never bleeds through */
header,
.sticky:is(.bg-page, .bg-canvas, .bg-page\\/50, .bg-page\\/80, .bg-page\\/85, .bg-page\\/95, .bg-canvas\\/90, [class*="bg-page/"], [class*="bg-canvas/"]) {
  background-color: var(--dsh-l2-bg, ${p.l2Bg}) !important;
  backdrop-filter: var(--dsh-l2-blur, ${p.l2Blur}) !important;
  -webkit-backdrop-filter: var(--dsh-l2-blur, ${p.l2Blur}) !important;
}
/* Code blocks & turn capsules in long threads: keep opaque L2 backdrop for legibility without per-item GPU backdrop-filter layers */
.prose-j pre,
.code-block,
[data-code-block],
.turn-capsule:not([data-surface="plain"]),
.turn-capsule.sticky {
  background-color: var(--dsh-l2-bg, ${p.l2Bg}) !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
}
.turn-capsule[data-surface="glow"][data-tone="warm"] {
  background-color: color-mix(in srgb, var(--status-working) 10%, var(--dsh-l2-bg, ${p.l2Bg})) !important;
}
/* Anti-double-blur for nested surfaces/capsules inside an already-frosted sticky bar, header, or chat dock */
:is(header, .sticky, [data-chat-dock]) :is(.turn-capsule, .bg-surface, [data-surface], [class*="bg-[var(--surface)]"]) {
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
}
/* Sticky work-group progress/step headers (Persona WorkGroup pin/stuck bar in main chat & subagent side-panel) */
[data-chat-scroll] [data-work-group][data-pin] {
  --work-head-fill: var(--dsh-l2-bg, ${p.l2Bg}) !important;
}
[data-side-panel] [data-chat-scroll] [data-work-group][data-pin],
[role="dialog"] [data-chat-scroll] [data-work-group][data-pin],
[role="alertdialog"] [data-chat-scroll] [data-work-group][data-pin],
[aria-modal="true"] [data-chat-scroll] [data-work-group][data-pin] {
  --work-head-fill: var(--dsh-l3-surface, ${p.l3Surface}) !important;
}
[data-chat-scroll] [data-work-group][data-pin] > :is(button, [data-work-head]),
[data-chat-scroll] [data-work-group][data-stuck] > :is(button, [data-work-head]),
[data-chat-scroll] [data-work-group][data-stuck] > button.turn-capsule:is(*, :hover, :active) {
  background: var(--work-head-fill, var(--dsh-l2-bg, ${p.l2Bg})) !important;
  background-color: var(--work-head-fill, var(--dsh-l2-bg, ${p.l2Bg})) !important;
  z-index: 12 !important;
}
[data-chat-scroll] [data-work-group][data-stuck] > :is(button, [data-work-head]) {
  box-shadow: 0 6px 0 var(--work-head-fill, var(--dsh-l2-bg, ${p.l2Bg})), 0 7px 0 var(--line) !important;
}
/* Any sticky progress/step header inside L3 overlays/side-panels keeps opaque L3 surface & z-index without double-blur seams */
:is([data-side-panel], [role="dialog"], [role="alertdialog"], [aria-modal="true"], .p-frosted-panel) :is(.sticky, [data-work-head], .turn-capsule.sticky, .turn-capsule[data-surface="plain"].sticky) {
  background-color: var(--dsh-l3-surface, ${p.l3Surface}) !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
  z-index: 12 !important;
}
/* v0.17 conversation header. DSH owns the surrounding navigation, so the
   embedded shell keeps its title ([data-chat-title-row]) and actions while
   dropping duplicate sidebar/split switchers and the eyebrow task breadcrumb. */
html[data-dsh-hide-sidebar="1"] header[data-chat-header] {
  background-color: var(--dsh-l2-bg, ${p.l2Bg}) !important;
  backdrop-filter: var(--dsh-l2-blur, ${p.l2Blur}) !important;
  -webkit-backdrop-filter: var(--dsh-l2-blur, ${p.l2Blur}) !important;
  padding-left: 12px !important;
}
html[data-dsh-hide-sidebar="1"] header[data-chat-header] [data-sidebar-collapse],
html[data-dsh-hide-sidebar="1"] header[data-chat-header] [data-split-sidebar-toggle],
html[data-dsh-hide-sidebar="1"] header[data-chat-header] [data-header-divider],
html[data-dsh-hide-sidebar="1"] header[data-chat-header] [data-chat-eyebrow-stack] > :not([data-chat-title-row]),
html[data-dsh-hide-sidebar="1"] header[data-chat-header] span:has(> button[aria-label*="侧边栏"]),
html[data-dsh-hide-sidebar="1"] header[data-chat-header] span:has(> button[aria-label*="sidebar" i]),
html[data-dsh-hide-sidebar="1"] header[data-chat-header] span:has(> button[aria-label*="サイドバー"]),
html[data-dsh-hide-sidebar="1"] header[data-chat-header] button[aria-label*="侧边栏"],
html[data-dsh-hide-sidebar="1"] header[data-chat-header] button[aria-label*="sidebar" i],
html[data-dsh-hide-sidebar="1"] header[data-chat-header] button[aria-label*="サイドバー"] {
  display: none !important;
}
/* Keep [data-chat-dock] free of backdrop-filter so position:fixed popovers/menus inside it are never trapped by a containing block */
[data-chat-dock] {
  background: transparent !important;
  background-color: transparent !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
}
[data-chat-dock]:has([data-chat-dock-above]:not(:empty)) {
  max-height: min(74vh, 680px) !important;
}
/* Apply L2 smoked glass individually to the composer box and open drawer cards inside the dock */
[data-chat-dock] > :not([data-chat-dock-above]),
[data-chat-dock-above] > * {
  background-color: var(--dsh-dock-bg, ${p.dockBg}) !important;
  border-radius: 14px;
}
[data-chat-dock-above] {
  scrollbar-width: thin;
  scrollbar-color: rgba(255, 255, 255, 0.24) transparent;
  padding-right: 6px !important;
}
[data-chat-dock-above]::-webkit-scrollbar {
  width: 5px;
}
[data-chat-dock-above]::-webkit-scrollbar-track {
  background: transparent;
}
[data-chat-dock-above]::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.24);
  border-radius: 999px;
}
[data-chat-dock-above]::-webkit-scrollbar-thumb:hover {
  background: rgba(255, 255, 255, 0.42);
}
/* L3: dialogs, subagent side-panels, task detail modals, model pickers, dropdowns & context menus — solid high-opacity frosted glass */
[data-side-panel],
[role="dialog"],
[role="alertdialog"],
[role="menu"],
[role="listbox"],
[aria-modal="true"],
.shadow-overlay,
.p-frosted-panel {
  --page: var(--dsh-l3-surface, ${p.l3Surface}) !important;
  --canvas: var(--dsh-l3-surface, ${p.l3Surface}) !important;
  --surface: var(--dsh-l3-surface, ${p.l3Surface}) !important;
  --inset: var(--dsh-l3-inset, ${p.l3Inset}) !important;
  --field: var(--dsh-l3-field, ${p.l3Field}) !important;
  background: var(--dsh-l3-surface, ${p.l3Surface}) !important;
  background-color: var(--dsh-l3-surface, ${p.l3Surface}) !important;
  backdrop-filter: var(--dsh-l3-blur, ${p.l3Blur}) !important;
  -webkit-backdrop-filter: var(--dsh-l3-blur, ${p.l3Blur}) !important;
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.14), 0 18px 48px rgba(0, 0, 0, 0.56) !important;
}
html[data-dsh-hide-sidebar="1"] [data-sidebar-column],
html[data-dsh-hide-sidebar="1"] [data-sidebar-column] + div[aria-hidden],
html[data-dsh-hide-sidebar="1"] [data-sidebar-root],
html[data-dsh-hide-sidebar="1"] aside[data-sidebar],
html[data-dsh-hide-sidebar="1"] aside[data-sidebar-rail],
html[data-dsh-hide-sidebar="1"] [data-mac-bay-tools],
html[data-dsh-hide-sidebar="1"] [class*="--sidebar-w"] {
  display: none !important;
  width: 0 !important;
  opacity: 0 !important;
  pointer-events: none !important;
}
html[data-dsh-hide-sidebar="1"] [data-sidebar-collapse],
html[data-dsh-hide-sidebar="1"] [data-split-sidebar-toggle],
html[data-dsh-hide-sidebar="1"] header span:has(> button[aria-label*="侧边栏"]),
html[data-dsh-hide-sidebar="1"] header span:has(> button[aria-label*="sidebar" i]),
html[data-dsh-hide-sidebar="1"] header span:has(> button[aria-label*="サイドバー"]),
html[data-dsh-hide-sidebar="1"] button[aria-label="侧边栏"],
html[data-dsh-hide-sidebar="1"] button[aria-label="切换侧边栏"],
html[data-dsh-hide-sidebar="1"] button[aria-label="展开侧边栏"],
html[data-dsh-hide-sidebar="1"] button[aria-label="收起侧边栏"],
html[data-dsh-hide-sidebar="1"] button[aria-label="Sidebar" i],
html[data-dsh-hide-sidebar="1"] button[aria-label="Toggle sidebar" i],
html[data-dsh-hide-sidebar="1"] button[aria-label="Expand sidebar" i],
html[data-dsh-hide-sidebar="1"] button[aria-label="Collapse sidebar" i],
html[data-dsh-hide-sidebar="1"] header button[aria-label*="侧边栏"],
html[data-dsh-hide-sidebar="1"] header button[aria-label*="sidebar" i],
html[data-dsh-hide-sidebar="1"] header button[aria-label*="サイドバー"] {
  display: none !important;
}
/* Pause infinite CSS animations when window is hidden or unfocused */
html[data-dsh-anim-paused="1"] *,
html[data-dsh-anim-paused="1"] *::before,
html[data-dsh-anim-paused="1"] *::after {
  animation-play-state: paused !important;
}
/* Optional user toggle: hide bottom-right persona-pixel floating character/widget when enabled */
html[data-dsh-hide-pixel="1"] #persona-pixel,
html[data-dsh-hide-pixel="1"] .persona-pixel,
html[data-dsh-hide-pixel="1"] [data-persona-pixel],
html[data-dsh-hide-pixel="1"] [data-pixel-pet],
html[data-dsh-hide-pixel="1"] [data-pixel-mascot],
html[data-dsh-hide-pixel="1"] [data-widget="persona-pixel"],
html[data-dsh-hide-pixel="1"] [data-extension="persona-pixel"],
html[data-dsh-hide-pixel="1"] [class*="persona-pixel"],
html[data-dsh-hide-pixel="1"] iframe[src*="persona-pixel"] {
  display: none !important;
  visibility: hidden !important;
  pointer-events: none !important;
}
</style>`
}

export const GLASS_THEME_INJECT = buildGlassThemeInject('smoky')

export function buildDarkBootScript(parentOrigin = '', options: BootScriptOptions = {}): string {
  const safeOrigin = normalizeParentOrigin(parentOrigin)
  const effectiveSettings =
    options?.glassPreset !== undefined && options?.hidePersonaPixel !== undefined
      ? null
      : getEffectiveSettingsSync({ env: options?.env, settingsFile: options?.settingsFile })
  const preset = normalizeGlassPreset(
    options?.glassPreset !== undefined ? options.glassPreset : effectiveSettings?.glassPreset,
  )
  const hidePersonaPixel = Boolean(
    options?.hidePersonaPixel !== undefined ? options.hidePersonaPixel : effectiveSettings?.hidePersonaPixel,
  )
  const nonceAttr = formatNonceAttr(options.nonce)
  const clientProxyToken =
    typeof options.proxyClientToken === 'string' && options.proxyClientToken.trim()
      ? options.proxyClientToken.trim()
      : PROXY_AUTH_PLACEHOLDER_TOKEN
  const bridgeToken =
    typeof options.bridgeToken === 'string' && options.bridgeToken.trim()
      ? options.bridgeToken.trim()
      : ''
  const allowedOriginsList: string[] = []
  if (safeOrigin) allowedOriginsList.push(safeOrigin)
  if (Array.isArray(options.allowedParentOrigins)) {
    for (const candidate of options.allowedParentOrigins) {
      const norm = normalizeParentOrigin(candidate)
      if (norm && !allowedOriginsList.includes(norm)) {
        allowedOriginsList.push(norm)
      }
    }
  }
  const bootStyleVars = [
    ['background', 'transparent'],
    ['background-color', 'transparent'],
    ...getAllPresetLayerVars(preset),
  ]
  const serializedVars = JSON.stringify(bootStyleVars)
  const serializedPresets = JSON.stringify(GLASS_THEME_PRESETS)
  const serializedPlaceholder = JSON.stringify(PROXY_AUTH_PLACEHOLDER_TOKEN)
  const serializedClientToken = JSON.stringify(clientProxyToken)
  const serializedBridgeToken = JSON.stringify(bridgeToken)
  const serializedAllowedOrigins = JSON.stringify(allowedOriginsList)
  const serializedTokenPrefix = JSON.stringify(PROXY_CLIENT_TOKEN_PREFIX)
  const serializedLaunchParam = JSON.stringify(PROXY_LAUNCH_QUERY_PARAM)
  const serializedPreset = JSON.stringify(preset)
  const serializedHidePixel = hidePersonaPixel ? 'true' : 'false'
  const scriptBody = `(function(){try{
var TARGET_ORIGIN=${JSON.stringify(safeOrigin)};
var ALLOWED_ORIGINS=${serializedAllowedOrigins};
var BRIDGE_TOKEN=${serializedBridgeToken};
var IS_HTTP_TARGET=/^https?:\\/\\//i.test(TARGET_ORIGIN)&&TARGET_ORIGIN!=="http://dsh.internal"&&TARGET_ORIGIN!=="https://dsh.internal";
var BRIDGE_PORT=null;
var BRIDGE_GEN=0;
var LAST_NAV_SEQ=0;
var APP_POPSTATE_COUNT=0;
var APP_HISTORY_TOUCHED=false;
var PENDING_NAV_CONFIRM=null;
var LAST_AUTH_NOTIFY_AT=0;
var PLACEHOLDER_TOKEN=${serializedPlaceholder};
var CLIENT_PROXY_TOKEN=${serializedClientToken};
var PROXY_TOKEN_PREFIX=${serializedTokenPrefix};
var LAUNCH_PARAM=${serializedLaunchParam};
var GLASS_PRESET=${serializedPreset};
var HIDE_PIXEL=${serializedHidePixel};
var BOOT_VARS=${serializedVars};
var PRESET_TOKENS=${serializedPresets};
var HAS_OWN=Object.prototype.hasOwnProperty;
function hasPreset(k){return typeof k==="string"&&HAS_OWN.call(PRESET_TOKENS,k);}
var origReplaceState=typeof history.replaceState==="function"?history.replaceState.bind(history):null;
var origPushState=typeof history.pushState==="function"?history.pushState.bind(history):null;
try{
  if(location.search&&location.search.indexOf(LAUNCH_PARAM+"=")>=0&&origReplaceState){
    var cleanUrl=new URL(location.href);
    if(cleanUrl.searchParams.has(LAUNCH_PARAM)){
      cleanUrl.searchParams.delete(LAUNCH_PARAM);
      var cleanSearch=cleanUrl.searchParams.toString();
      origReplaceState(history.state,"",(cleanUrl.pathname||"/")+(cleanSearch?"?"+cleanSearch:"")+(cleanUrl.hash||""));
    }
  }
}catch{}
function postToParent(msg){
  var payload=msg;
  if(msg&&typeof msg==="object"){
    payload={};
    for(var k in msg){if(HAS_OWN.call(msg,k))payload[k]=msg[k];}
    if(BRIDGE_TOKEN&&payload.bridgeToken===undefined)payload.bridgeToken=BRIDGE_TOKEN;
    if(BRIDGE_GEN>0&&payload.bridgeGen===undefined)payload.bridgeGen=BRIDGE_GEN;
  }
  if(BRIDGE_PORT){try{BRIDGE_PORT.postMessage(payload);return true;}catch{}}
  if(!IS_HTTP_TARGET||!window.parent||window.parent===window)return false;
  try{window.parent.postMessage(payload,TARGET_ORIGIN);return true;}catch{return false;}
}
function isSafeNavPath(raw){
  if(typeof raw!=="string")return false;
  var p=raw.trim();
  if(!p||p.length>2048||/[\\x00-\\x1f\\x7f\\\\]/.test(p)||!p.startsWith("/")||p.startsWith("//"))return false;
  try{
    var u=new URL(p,location.origin||"http://127.0.0.1:1");
    return u.origin===(location.origin||"http://127.0.0.1:1")&&!u.username&&!u.password;
  }catch{return false;}
}
function isSameOriginUrl(u){
  try{return new URL(String(u||""),location.href||location.origin||"http://127.0.0.1:1").origin===(location.origin||"");}catch{return false;}
}
function notifyAuthExpired(status,source){
  var now=Date.now();
  if(now-LAST_AUTH_NOTIFY_AT<3000)return;
  LAST_AUTH_NOTIFY_AT=now;
  postToParent({type:"dsh-persona-auth-expired",status:status||403,source:source||"fetch"});
}
try{
  var origAddEv=typeof window.addEventListener==="function"?window.addEventListener.bind(window):(typeof addEventListener==="function"?addEventListener:null);
  var origRemoveEv=typeof window.removeEventListener==="function"?window.removeEventListener.bind(window):(typeof removeEventListener==="function"?removeEventListener:null);
  if(origAddEv&&typeof window.addEventListener==="function"){
    window.addEventListener=function(type,listener,opts){
      if(type==="popstate"&&typeof listener==="function")APP_POPSTATE_COUNT++;
      return origAddEv(type,listener,opts);
    };
  }
  if(origRemoveEv&&typeof window.removeEventListener==="function"){
    window.removeEventListener=function(type,listener,opts){
      if(type==="popstate"&&typeof listener==="function"&&APP_POPSTATE_COUNT>0)APP_POPSTATE_COUNT--;
      return origRemoveEv(type,listener,opts);
    };
  }
}catch{}
try{
  var origFetch=typeof window.fetch==="function"?window.fetch.bind(window):null;
  if(origFetch){
    window.fetch=function(input,init){
      var reqUrl=typeof input==="string"?input:(input&&typeof input==="object"&&typeof input.url==="string"?input.url:"");
      var sameOrigin=reqUrl?isSameOriginUrl(reqUrl):true;
      return origFetch(input,init).then(function(res){
        if(sameOrigin&&res){
          var st=res.status;
          var proxyAuthErr=res.headers&&typeof res.headers.get==="function"&&res.headers.get("x-dsh-proxy-auth-error")==="1";
          var isPlain403=st===403&&res.headers&&typeof res.headers.get==="function"&&String(res.headers.get("content-type")||"").toLowerCase().indexOf("text/plain")===0;
          if(st===401||proxyAuthErr||isPlain403){notifyAuthExpired(st,"fetch");}
        }
        return res;
      });
    };
  }
}catch{}
try{
  var OrigWS=typeof window.WebSocket==="function"?window.WebSocket:null;
  if(OrigWS){
    var WrappedWS=function(url,protocols){
      var ws=protocols!==undefined?new OrigWS(url,protocols):new OrigWS(url);
      var wsUrl=String(url||"");
      var sameWs=false;
      try{
        var wu=new URL(wsUrl,location.href||location.origin||"http://127.0.0.1:1");
        sameWs=(wu.protocol==="ws:"||wu.protocol==="wss:")&&wu.host===(location.host||new URL(location.origin||"http://127.0.0.1:1").host);
      }catch{}
      if(sameWs&&typeof ws.addEventListener==="function"){
        var opened=false;
        ws.addEventListener("open",function(){opened=true;});
        ws.addEventListener("close",function(cev){
          var code=cev&&typeof cev.code==="number"?cev.code:0;
          if(code===4401||code===4403||code===1008){notifyAuthExpired(code===4401?401:403,"ws");return;}
          if(!opened&&typeof origFetch==="function"){
            origFetch(location.pathname||"/",{method:"HEAD",credentials:"same-origin",cache:"no-store"}).then(function(r){
              if(r&&(r.status===401||r.status===403))notifyAuthExpired(r.status,"ws");
            }).catch(function(){});
          }else if(!opened){notifyAuthExpired(403,"ws");}
        });
      }
      return ws;
    };
    WrappedWS.prototype=OrigWS.prototype;
    WrappedWS.CONNECTING=OrigWS.CONNECTING;
    WrappedWS.OPEN=OrigWS.OPEN;
    WrappedWS.CLOSING=OrigWS.CLOSING;
    WrappedWS.CLOSED=OrigWS.CLOSED;
    window.WebSocket=WrappedWS;
  }
}catch{}
try{
  var existingToken=String(localStorage.getItem("persona.token")||"").trim();
  var legacyToken=String(localStorage.getItem("jarvis.token")||"").trim();
  var isProxyManaged=!existingToken||existingToken===PLACEHOLDER_TOKEN||existingToken.indexOf(PROXY_TOKEN_PREFIX)===0;
  if(isProxyManaged&&!legacyToken){localStorage.setItem("persona.token",CLIENT_PROXY_TOKEN);}
}catch{}
try{
  if(typeof navigator!=="undefined"&&navigator.serviceWorker){
    var sw=navigator.serviceWorker;
    if(typeof sw.getRegistrations==="function"){
      sw.getRegistrations().then(function(regs){
        for(var i=0;i<regs.length;i++){try{regs[i].unregister();}catch{}}
      }).catch(function(){});
    }
    var blockSw=function(){return Promise.reject(new Error("ServiceWorker disabled in DSH proxy"));};
    try{Object.defineProperty(sw,"register",{value:blockSw,configurable:true,writable:true});}catch{try{sw.register=blockSw;}catch{}}
  }
}catch{}
localStorage.setItem("persona.theme","dark");
localStorage.removeItem("persona.surface-style");
var d=document.documentElement;
d.classList.add("dark");
delete d.dataset.surfaceStyle;
delete d.dataset.desktopGlass;
d.dataset.dshHideSidebar="1";
d.dataset.dshGlassPreset=GLASS_PRESET;
var PIXEL_SEL="#persona-pixel,.persona-pixel,[data-persona-pixel],[data-pixel-pet],[data-pixel-mascot],[data-widget='persona-pixel'],[data-extension='persona-pixel'],[class*='persona-pixel'],iframe[src*='persona-pixel']";
var PIXEL_OBSERVER=null;
var PIXEL_PATCHED=false;
function isPixelNode(node){
  if(!node||node.nodeType!==1)return false;
  try{if(typeof node.matches==="function"&&node.matches(PIXEL_SEL))return true;}catch{}
  var nid=String(node.id||"").toLowerCase();
  if(nid==="persona-pixel"||nid.indexOf("persona-pixel")>=0)return true;
  var ncls=typeof node.className==="string"?node.className.toLowerCase():"";
  if(ncls.indexOf("persona-pixel")>=0)return true;
  var ntag=String(node.tagName||"").toUpperCase();
  if(ntag==="IFRAME"){
    var nsrc=String((typeof node.getAttribute==="function"?node.getAttribute("src"):"")||node.src||"").toLowerCase();
    if(nsrc.indexOf("persona-pixel")>=0)return true;
  }
  if(ntag==="CANVAS"){
    var ctxt=nid+" "+ncls;
    if(ctxt.indexOf("pixel")>=0&&(ctxt.indexOf("persona")>=0||ctxt.indexOf("pet")>=0||ctxt.indexOf("mascot")>=0))return true;
    if(typeof node.getAttribute==="function"&&(node.getAttribute("data-persona-pixel")!==null||node.getAttribute("data-pixel-pet")!==null||node.getAttribute("data-pixel-mascot")!==null))return true;
  }
  return false;
}
function neuterPixelNode(node){
  if(!node||node.nodeType!==1)return;
  try{
    var ntag=String(node.tagName||"").toUpperCase();
    if(ntag==="IFRAME"){try{node.src="about:blank";}catch{}}
    if(ntag==="CANVAS"){try{node.width=0;node.height=0;}catch{}}
    if(typeof node.querySelectorAll==="function"){
      var frames=node.querySelectorAll("iframe");
      for(var i=0;i<frames.length;i++){try{frames[i].src="about:blank";}catch{}}
      var canvases=node.querySelectorAll("canvas");
      for(var j=0;j<canvases.length;j++){try{canvases[j].width=0;canvases[j].height=0;}catch{}}
    }
    if(typeof node.remove==="function"){node.remove();}
    else if(node.parentNode&&typeof node.parentNode.removeChild==="function"){node.parentNode.removeChild(node);}
  }catch{}
}
function purgePixelNodes(root){
  var scope=root||document;
  if(!scope||typeof scope.querySelectorAll!=="function")return;
  try{
    var found=scope.querySelectorAll(PIXEL_SEL);
    for(var i=0;i<found.length;i++)neuterPixelNode(found[i]);
    var canvases=scope.querySelectorAll("canvas");
    for(var j=0;j<canvases.length;j++){if(isPixelNode(canvases[j]))neuterPixelNode(canvases[j]);}
  }catch{}
}
function ensurePixelDomBlockPatched(){
  if(PIXEL_PATCHED)return;
  PIXEL_PATCHED=true;
  try{
    var proto=typeof Node!=="undefined"&&Node.prototype?Node.prototype:(typeof Element!=="undefined"&&Element.prototype?Element.prototype:null);
    if(!proto)return;
    var origAppend=proto.appendChild;
    if(typeof origAppend==="function"){
      proto.appendChild=function(child){
        if(HIDE_PIXEL&&isPixelNode(child)){neuterPixelNode(child);return child;}
        return origAppend.call(this,child);
      };
    }
    var origInsert=proto.insertBefore;
    if(typeof origInsert==="function"){
      proto.insertBefore=function(child,ref){
        if(HIDE_PIXEL&&isPixelNode(child)){neuterPixelNode(child);return child;}
        return origInsert.call(this,child,ref);
      };
    }
  }catch{}
}
function disconnectPixelObserver(){
  if(PIXEL_OBSERVER){try{PIXEL_OBSERVER.disconnect();}catch{}PIXEL_OBSERVER=null;}
}
function applyHidePixel(hide){
  if(hide){
    d.dataset.dshHidePixel="1";
    ensurePixelDomBlockPatched();
    purgePixelNodes(document);
    if(!PIXEL_OBSERVER&&typeof MutationObserver==="function"){
      try{
        PIXEL_OBSERVER=new MutationObserver(function(records){
          if(!HIDE_PIXEL)return;
          for(var i=0;i<records.length;i++){
            var added=records[i]&&records[i].addedNodes;
            if(!added)continue;
            for(var j=0;j<added.length;j++){
              var n=added[j];
              if(isPixelNode(n)){neuterPixelNode(n);}
              else if(n&&n.nodeType===1){purgePixelNodes(n);}
            }
          }
        });
        PIXEL_OBSERVER.observe(d,{childList:true,subtree:true});
      }catch{PIXEL_OBSERVER=null;}
    }
  }else{
    delete d.dataset.dshHidePixel;
    disconnectPixelObserver();
  }
}
applyHidePixel(HIDE_PIXEL);
function syncIframeAnimPause(paused){if(paused){d.dataset.dshAnimPaused="1";}else{delete d.dataset.dshAnimPaused;}}
var LAST_DRAFT_STATE=false;
var LAST_DRAFT_ATTACHMENTS=false;
var DRAFT_CHECK_TIMER=null;
function isVisibleNode(el){
  if(!el)return false;
  try{
    if(el.hidden||el.getAttribute&&el.getAttribute("aria-hidden")==="true")return false;
    if(typeof getComputedStyle==="function"){
      var cs=getComputedStyle(el);
      if(cs&&(cs.display==="none"||cs.visibility==="hidden"||cs.opacity==="0"))return false;
    }
  }catch{}
  return true;
}
function checkDraftState(){
  var hasText=false;
  var hasAttachments=false;
  try{
    if(typeof document.querySelectorAll==="function"){
      var inputs=document.querySelectorAll("textarea,[contenteditable='true']");
      for(var i=0;i<inputs.length;i++){
        var el=inputs[i];
        if(!el||el.disabled||el.readOnly)continue;
        var val=typeof el.value==="string"?el.value:(el.textContent||"");
        if(val&&val.trim().length>0){hasText=true;break;}
      }
      var fileInputs=document.querySelectorAll("input[type='file']");
      for(var f=0;f<fileInputs.length;f++){
        var fi=fileInputs[f];
        if(fi&&fi.files&&fi.files.length>0){hasAttachments=true;break;}
      }
      if(!hasAttachments){
        var attachNodes=document.querySelectorAll(
          "[data-chat-dock] img[src^='blob:'],[data-chat-dock] img[src^='data:'],form img[src^='blob:'],form img[src^='data:'],[data-composer] img[src^='blob:'],[data-composer] img[src^='data:'],[data-composer-attachment],[data-composer-image],[data-draft-attachment],[data-image-preview],[data-pasted-block],[data-attachment-state='preparing'],[data-image-preparing='true'],[data-chat-dock] button[aria-label*='移除'],[data-chat-dock] button[aria-label*='remove' i],[data-composer] button[aria-label*='移除'],[data-composer] button[aria-label*='remove' i]"
        );
        for(var a=0;a<attachNodes.length;a++){
          if(isVisibleNode(attachNodes[a])){hasAttachments=true;break;}
        }
      }
    }
  }catch{}
  return {hasText:hasText,hasAttachments:hasAttachments,hasDraft:Boolean(hasText||hasAttachments)};
}
function checkIsGenerating(){
  try{
    if(typeof document.querySelectorAll!=="function")return false;
    var activeNodes=document.querySelectorAll(
      "[data-turn-status='working'],[data-status='working'],.turn-capsule[data-tone='warm'],button[aria-label*='停止生成'],button[aria-label*='Stop' i][aria-label*='generat' i],button[data-action='stop-turn']"
    );
    for(var i=0;i<activeNodes.length;i++){
      if(isVisibleNode(activeNodes[i]))return true;
    }
  }catch{}
  return false;
}
function reportDraftStateNow(force){
  var st=checkDraftState();
  if(force||st.hasDraft!==LAST_DRAFT_STATE||st.hasAttachments!==LAST_DRAFT_ATTACHMENTS){
    LAST_DRAFT_STATE=st.hasDraft;
    LAST_DRAFT_ATTACHMENTS=st.hasAttachments;
    postToParent({type:"dsh-persona-draft-state",hasDraft:st.hasDraft,hasAttachments:st.hasAttachments});
  }
  return st;
}
function scheduleDraftReport(){
  if(DRAFT_CHECK_TIMER!==null)return;
  var run=function(){
    DRAFT_CHECK_TIMER=null;
    reportDraftStateNow(false);
  };
  if(typeof setTimeout==="function"){DRAFT_CHECK_TIMER=setTimeout(run,350);}else{run();}
}
try{
  if(typeof document.addEventListener==="function"){
    document.addEventListener("visibilitychange",function(){syncIframeAnimPause(Boolean(document.hidden||document.visibilityState==="hidden"));});
    document.addEventListener("input",scheduleDraftReport,true);
    document.addEventListener("change",scheduleDraftReport,true);
    document.addEventListener("paste",scheduleDraftReport,true);
    document.addEventListener("drop",scheduleDraftReport,true);
    document.addEventListener("click",scheduleDraftReport,true);
  }
  if(typeof origAddEv==="function"){
    origAddEv("blur",function(){syncIframeAnimPause(true);});
    origAddEv("focus",function(){syncIframeAnimPause(Boolean(document.hidden||document.visibilityState==="hidden"));});
  }
}catch{}
function applyGlassVars(){
  var s=d.style;
  for(var i=0;i<BOOT_VARS.length;i++)s.setProperty(BOOT_VARS[i][0],BOOT_VARS[i][1],"important");
  var tok=hasPreset(GLASS_PRESET)?PRESET_TOKENS[GLASS_PRESET]:null;
  if(tok){
    s.setProperty("--surface",tok.surface,"important");
    s.setProperty("--inset",tok.inset,"important");
    s.setProperty("--field",tok.field,"important");
    s.setProperty("--line",tok.line,"important");
    s.setProperty("--line-strong",tok.lineStrong,"important");
    s.setProperty("--sidebar-group-bg",tok.sidebarGroupBg,"important");
    s.setProperty("--stripe-bg",tok.stripeBg,"important");
    s.setProperty("--dsh-l1-blur",tok.l1Blur,"important");
    s.setProperty("--dsh-l2-bg",tok.l2Bg,"important");
    s.setProperty("--dsh-l2-blur",tok.l2Blur,"important");
    s.setProperty("--dsh-dock-bg",tok.dockBg,"important");
    s.setProperty("--dsh-l3-surface",tok.l3Surface,"important");
    s.setProperty("--dsh-l3-inset",tok.l3Inset,"important");
    s.setProperty("--dsh-l3-field",tok.l3Field,"important");
    s.setProperty("--dsh-l3-blur",tok.l3Blur,"important");
  }
  var baseEl=typeof document.getElementById==="function"?document.getElementById("dsh-persona-glass-theme"):null;
  if(baseEl&&typeof baseEl.setAttribute==="function")baseEl.setAttribute("data-glass-preset",GLASS_PRESET);
}
applyGlassVars();
function currentRouteInfo(){var p=location.pathname||"/";var q=location.search||"";return{pathname:p,search:q,path:p+q};}
function syncSidebar(extra){
  d.dataset.dshHideSidebar="1";
  d.dataset.dshGlassPreset=GLASS_PRESET;
  var info=currentRouteInfo();
  var payload={type:"dsh-persona-route",pathname:info.pathname,search:info.search,path:info.path};
  if(extra&&typeof extra==="object"){for(var k in extra){if(HAS_OWN.call(extra,k))payload[k]=extra[k];}}
  postToParent(payload);
}
function notifyReady(){var info=currentRouteInfo();postToParent({type:"dsh-persona-ready",pathname:info.pathname,search:info.search,path:info.path});}
function clearPendingNavConfirm(){
  if(PENDING_NAV_CONFIRM){
    try{if(PENDING_NAV_CONFIRM.observer)PENDING_NAV_CONFIRM.observer.disconnect();}catch{}
    try{if(PENDING_NAV_CONFIRM.timer)clearTimeout(PENDING_NAV_CONFIRM.timer);}catch{}
    PENDING_NAV_CONFIRM=null;
  }
}
function confirmPendingNav(reason){
  if(!PENDING_NAV_CONFIRM)return;
  var req=PENDING_NAV_CONFIRM;
  clearPendingNavConfirm();
  if(req.seq>0&&req.seq!==LAST_NAV_SEQ)return;
  syncSidebar({navSeq:req.seq,navConfirmed:true,navConfirmSource:reason||"app"});
  applyGlassVars();
}
syncSidebar();
notifyReady();
["pushState","replaceState"].forEach(function(k){var orig=history[k];if(typeof orig==="function"){history[k]=function(){var r=orig.apply(this,arguments);APP_HISTORY_TOUCHED=true;if(PENDING_NAV_CONFIRM){confirmPendingNav("history");}else{syncSidebar({navConfirmed:true});}applyGlassVars();return r;};}});
if(typeof origAddEv==="function"){
  origAddEv("popstate",function(){if(!PENDING_NAV_CONFIRM){syncSidebar();}applyGlassVars();});
  origAddEv("DOMContentLoaded",function(){applyGlassVars();if(HIDE_PIXEL){purgePixelNodes(document);}syncSidebar();notifyReady();});
}else{
  addEventListener("popstate",function(){if(!PENDING_NAV_CONFIRM){syncSidebar();}applyGlassVars();});
  addEventListener("DOMContentLoaded",function(){applyGlassVars();if(HIDE_PIXEL){purgePixelNodes(document);}syncSidebar();notifyReady();});
}
function applyPrefsPayload(msg){
  if(typeof msg.hidePersonaPixel==="boolean"){HIDE_PIXEL=msg.hidePersonaPixel;applyHidePixel(HIDE_PIXEL);}
  if(typeof msg.glassPreset==="string"){
    var np=msg.glassPreset.trim().toLowerCase();
    if(hasPreset(np)){GLASS_PRESET=np;d.dataset.dshGlassPreset=GLASS_PRESET;applyGlassVars();}
  }
}
function handleHostMessage(msg){
  if(!msg||typeof msg!=="object")return;
  if(msg.type==="dsh-persona-ping"){
    var pInfo=currentRouteInfo();
    postToParent({type:"dsh-persona-pong",pathname:pInfo.pathname,search:pInfo.search,path:pInfo.path});
    return;
  }
  if(msg.type==="dsh-persona-hibernate-probe"){
    var st=reportDraftStateNow(false);
    var gen=checkIsGenerating();
    postToParent({
      type:"dsh-persona-hibernate-probe-reply",
      probeId:msg.probeId,
      hasDraft:st.hasDraft,
      hasAttachments:st.hasAttachments,
      isGenerating:gen,
    });
    return;
  }
  if(msg.type==="dsh-persona-prefs"){
    applyPrefsPayload(msg);
    return;
  }
  if(msg.type==="dsh-persona-navigate"){
    var nextPath=typeof msg.path==="string"?msg.path.trim():"";
    if(!isSafeNavPath(nextPath))return;
    var reqSeq=(typeof msg.navSeq==="number"&&Number.isInteger(msg.navSeq)&&msg.navSeq>0)?msg.navSeq:0;
    if(reqSeq>0&&reqSeq<LAST_NAV_SEQ)return;
    if(reqSeq>0)LAST_NAV_SEQ=reqSeq;
    clearPendingNavConfirm();
    var hasAppRouter=APP_POPSTATE_COUNT>0||typeof window.onpopstate==="function";
    var cur=(location.pathname||"/")+(location.search||"")+(location.hash||"");
    if(cur===nextPath){
      syncSidebar({navSeq:reqSeq,navConfirmed:hasAppRouter});
      applyGlassVars();
      return;
    }
    var rootEl=typeof document.getElementById==="function"?document.getElementById("root"):null;
    var useObserver=Boolean(hasAppRouter&&rootEl&&typeof MutationObserver==="function");
    if(useObserver){
      var obs=new MutationObserver(function(){confirmPendingNav("dom");});
      PENDING_NAV_CONFIRM={seq:reqSeq,observer:obs,timer:null};
      try{obs.observe(rootEl,{childList:true,subtree:true,attributes:true,characterData:true});}catch{clearPendingNavConfirm();useObserver=false;}
      if(PENDING_NAV_CONFIRM&&typeof setTimeout==="function"){
        PENDING_NAV_CONFIRM.timer=setTimeout(function(){clearPendingNavConfirm();},260);
      }
    }
    var dispatchedOk=false;
    try{
      if(origPushState){origPushState(null,"",nextPath);}
      else if(typeof history.pushState==="function"){history.pushState(null,"",nextPath);}
      var popEv=typeof PopStateEvent==="function"?new PopStateEvent("popstate",{state:null}):(typeof Event==="function"?new Event("popstate"):null);
      if(popEv&&typeof dispatchEvent==="function"){dispatchEvent(popEv);dispatchedOk=true;}
    }catch{dispatchedOk=false;}
    applyGlassVars();
    if(useObserver){
      if(!dispatchedOk){clearPendingNavConfirm();}
      return;
    }
    if(hasAppRouter&&dispatchedOk){
      if(typeof Promise==="function"&&typeof Promise.resolve==="function"){
        Promise.resolve().then(function(){
          if(reqSeq>0&&reqSeq!==LAST_NAV_SEQ)return;
          syncSidebar({navSeq:reqSeq,navConfirmed:true,navConfirmSource:"router"});
        });
      }else{
        syncSidebar({navSeq:reqSeq,navConfirmed:true,navConfirmSource:"router"});
      }
      return;
    }
    syncSidebar({navSeq:reqSeq,navConfirmed:false});
  }
}
function isOpaqueOrCustomOrigin(evOrigin){
  return typeof evOrigin!=="string"||evOrigin==="null"||!/^https?:\\/\\//i.test(evOrigin);
}
function isAllowedMessageOrigin(evOrigin){
  if(typeof evOrigin!=="string")return false;
  for(var i=0;i<ALLOWED_ORIGINS.length;i++){
    var ao=ALLOWED_ORIGINS[i];
    if(!ao)continue;
    if(/^https?:\\/\\//i.test(ao)){
      if(evOrigin===ao)return true;
      if((ao==="http://dsh.internal"||ao==="https://dsh.internal")&&(evOrigin==="null"||/^(?:file|dsh-app|dsh|app|electron):/i.test(evOrigin)))return true;
    }else if(/^(?:file|dsh-app|dsh|app|electron):/i.test(ao)){
      var proto=ao.split(":")[0]+":";
      if(evOrigin==="null"||evOrigin.indexOf(ao)===0||evOrigin.indexOf(proto)===0)return true;
    }
  }
  return false;
}
function onHostWindowMessage(ev){
  if(!window.parent||window.parent===window||ev.source!==window.parent)return;
  var msg=ev.data;
  if(!msg||typeof msg!=="object")return;
  var originAuthed=isAllowedMessageOrigin(ev.origin);
  if(!originAuthed)return;
  var tokenRequired=Boolean(BRIDGE_TOKEN)||isOpaqueOrCustomOrigin(ev.origin);
  var tokenAuthed=Boolean(BRIDGE_TOKEN&&typeof msg.bridgeToken==="string"&&msg.bridgeToken===BRIDGE_TOKEN);
  if(tokenRequired&&!tokenAuthed)return;
  if(msg.type==="dsh-persona-connect"&&ev.ports&&ev.ports[0]){
    var nextGen=(typeof msg.bridgeGen==="number"&&Number.isInteger(msg.bridgeGen)&&msg.bridgeGen>0)?msg.bridgeGen:(BRIDGE_GEN+1);
    if(nextGen<BRIDGE_GEN)return;
    clearPendingNavConfirm();
    if(BRIDGE_PORT){
      try{BRIDGE_PORT.onmessage=null;}catch{}
      if(typeof BRIDGE_PORT.close==="function"){try{BRIDGE_PORT.close();}catch{}}
    }
    BRIDGE_GEN=nextGen;
    var boundPort=ev.ports[0];
    var boundGen=BRIDGE_GEN;
    BRIDGE_PORT=boundPort;
    boundPort.onmessage=function(pev){
      if(boundPort!==BRIDGE_PORT||boundGen!==BRIDGE_GEN)return;
      var pmsg=pev&&pev.data;
      if(!pmsg||typeof pmsg!=="object")return;
      if(BRIDGE_TOKEN&&(typeof pmsg.bridgeToken!=="string"||pmsg.bridgeToken!==BRIDGE_TOKEN))return;
      if(pmsg.bridgeGen!==undefined&&pmsg.bridgeGen!==boundGen)return;
      handleHostMessage(pmsg);
    };
    if(typeof boundPort.start==="function"){try{boundPort.start();}catch{}}
    applyPrefsPayload(msg);
    syncSidebar();
    notifyReady();
    return;
  }
  if(BRIDGE_GEN>0&&msg.bridgeGen!==undefined&&msg.bridgeGen!==BRIDGE_GEN)return;
  handleHostMessage(msg);
}
if(typeof origAddEv==="function"){origAddEv("message",onHostWindowMessage);}else{addEventListener("message",onHostWindowMessage);}
var FILE_EXT_RE=/\\.(md|mdx|txt|ts|tsx|js|jsx|mjs|cjs|json|jsonc|yml|yaml|toml|ini|conf|cfg|css|scss|less|html|htm|xml|svg|py|go|rs|java|kt|swift|c|cc|cpp|h|hpp|rb|php|sh|zsh|bash|fish|sql|graphql|proto|tf|vue|svelte|csv|log|png|jpg|jpeg|webp|gif|avif)$/i;
var NAMED_FILE_RE=/^(?:Makefile|Dockerfile|Containerfile|Jenkinsfile|Procfile|README|LICENSE|CHANGELOG|AGENTS\\.md|CLAUDE\\.md|\\.[A-Za-z0-9_.-]+)$/i;
var LOCAL_ABS_PREFIX_RE=/^\\/(?:Users|home|tmp|var|opt|etc|Volumes|private|mnt|srv|workspace|workspaces|root|Applications|Library)\\//;
function stripLineRange(text){var line=null,endLine=null;var hm=text.match(/^(.*?)#L(\\d+)(?:-L?(\\d+))?$/i);if(hm){text=hm[1];line=Number(hm[2]);endLine=hm[3]?Number(hm[3]):line;}else{var cm=text.match(/^(.*?):(\\d+)(?:-(\\d+))?(?::\\d+)?$/);if(cm){text=cm[1];line=Number(cm[2]);endLine=cm[3]?Number(cm[3]):line;}}return{text:text,line:line,endLine:endLine};}
function hasFileShape(p){var base=p.split(/[\\/]/).pop()||p;return FILE_EXT_RE.test(base)||NAMED_FILE_RE.test(base);}
function parseHref(href,labelText){
  if(!href||typeof href!=="string")return null;
  var raw=href.trim();
  if(!raw||raw.startsWith("#")||/^(?:javascript|mailto|tel|data|blob):/i.test(raw))return null;
  if(/^file:\\/\\//i.test(raw)){
    try{
      var fu=new URL(raw);
      var fp=decodeURIComponent(fu.pathname);
      if(/^\\/[A-Za-z]:\\//.test(fp))fp=fp.slice(1);
      var hm=(fu.hash||"").match(/^#L(\\d+)(?:-L?(\\d+))?$/i);
      var l=hm?Number(hm[1]):null,el=hm?(hm[2]?Number(hm[2]):l):null;
      return fp?{path:fp,line:l,endLine:el,cwd:""}:null;
    }catch{return null;}
  }
  try{
    var u=new URL(raw,location.origin);
    if(u.pathname.indexOf("/file/download")>=0||u.pathname.indexOf("/file/raw")>=0){
      var qp=u.searchParams.get("path")||"";
      var qcwd=u.searchParams.get("cwd")||"";
      if(qp){
        var fromLbl=stripLineRange(String(labelText||"").trim());
        return{path:qp,cwd:qcwd,line:fromLbl.line,endLine:fromLbl.endLine};
      }
      return null;
    }
    if(/^https?:\\/\\//i.test(raw))return null;
    if(raw.startsWith("/")){
      var stripped=stripLineRange(raw);
      var pathOnly=stripped.text.split("?")[0];
      if(!LOCAL_ABS_PREFIX_RE.test(pathOnly)||!hasFileShape(pathOnly))return null;
      return{path:pathOnly,cwd:"",line:stripped.line,endLine:stripped.endLine};
    }
  }catch{}
  if(/^https?:\\/\\//i.test(raw))return null;
  return parseTextPath(raw);
}
function parseTextPath(raw){
  if(!raw||typeof raw!=="string")return null;
  var text=raw.trim().replace(/^["'\`(\\[<]+|["'\`)\\]>,.;:]+$/g,"");
  if(!text||text.length>512||/[\\r\\n]/.test(text))return null;
  if(text.startsWith("#")||/^(?:https?:|mailto:|tel:|javascript:|data:|blob:)/i.test(text))return null;
  var parsed=stripLineRange(text);
  text=parsed.text;
  if(!text)return null;
  if(text.startsWith("/")){
    if(!LOCAL_ABS_PREFIX_RE.test(text)||!hasFileShape(text))return null;
    return{path:text,cwd:"",line:parsed.line,endLine:parsed.endLine};
  }
  var looksLikePath=text.startsWith("~/")||text.startsWith("./")||text.startsWith("../")||/^[A-Za-z]:[\\/]/.test(text)||(/[\\/]/.test(text)&&!/\\s{2,}/.test(text));
  var looksLikeFile=hasFileShape(text);
  if(!looksLikeFile)return null;
  if(!looksLikePath&&/\\s/.test(text))return null;
  return{path:text,cwd:"",line:parsed.line,endLine:parsed.endLine};
}
function emitPreview(spec){if(!spec||!spec.path)return false;return postToParent({type:"dsh-persona-preview",path:spec.path,cwd:spec.cwd||"",line:spec.line||null,endLine:spec.endLine||null});}
document.addEventListener("click",function(ev){
  if(ev.defaultPrevented||ev.metaKey||ev.ctrlKey||ev.shiftKey||ev.altKey||ev.button!==0)return;
  var target=ev.target&&ev.target.nodeType===1?ev.target:ev.target&&ev.target.parentElement;
  if(!target)return;
  if(target.closest("input,textarea,select,[contenteditable=true]"))return;
  var link=target.closest("a");
  if(link){
    var href=link.getAttribute("href")||"";
    var hint=link.getAttribute("title")||link.getAttribute("aria-label")||link.textContent||"";
    var spec=parseHref(href,hint)||(!href?parseTextPath(hint)||parseTextPath(link.textContent||""):null);
    if(spec&&emitPreview(spec)){ev.preventDefault();ev.stopPropagation();return;}
    if(href)return;
  }
  var refBtn=target.closest("button.inline-reference,.inline-reference");
  if(refBtn){var rHint=refBtn.getAttribute("data-path")||refBtn.getAttribute("title")||refBtn.getAttribute("aria-label")||refBtn.textContent||"";var rSpec=parseTextPath(rHint);if(rSpec&&emitPreview(rSpec)){ev.preventDefault();ev.stopPropagation();return;}}
  var code=target.closest("code");
  if(code&&!code.closest("pre")){var cSpec=parseTextPath(code.textContent||"");if(cSpec&&emitPreview(cSpec)){ev.preventDefault();ev.stopPropagation();return;}}
},true);
}catch{}})();`
  return `<script${nonceAttr}>${scriptBody.replace(/\n\s*/g, '')}</script>`
}

export function injectGlassThemeHtml(
  rawHtml: unknown,
  parentOrigin = '',
  options: BootScriptOptions = {},
): string {
  const effectiveSettings =
    options?.glassPreset !== undefined && options?.hidePersonaPixel !== undefined
      ? null
      : getEffectiveSettingsSync({ env: options?.env, settingsFile: options?.settingsFile })
  const preset = normalizeGlassPreset(
    options?.glassPreset !== undefined ? options.glassPreset : effectiveSettings?.glassPreset,
  )
  const hidePersonaPixel = Boolean(
    options?.hidePersonaPixel !== undefined ? options.hidePersonaPixel : effectiveSettings?.hidePersonaPixel,
  )
  const darkBootScript = buildDarkBootScript(parentOrigin, { ...options, glassPreset: preset, hidePersonaPixel })
  const glassThemeInject = buildGlassThemeInject(preset, { nonce: options.nonce })
  let html = String(rawHtml ?? '')
  html = html.replace(
    /<meta\s+name="color-scheme"\s+content="[^"]*"\s*\/?>/i,
    () => '<meta name="color-scheme" content="dark" />',
  )
  let injectedBoot = false
  if (/<head\b[^>]*>/i.test(html)) {
    injectedBoot = true
    html = html.replace(/<head\b[^>]*>/i, (match) => `${match}\n${darkBootScript}`)
  }
  if (/<\/head>/i.test(html)) {
    html = html.replace(
      /<\/head>/i,
      (match) => `${injectedBoot ? '' : `${darkBootScript}\n`}${glassThemeInject}\n${match}`,
    )
  } else {
    html = `${injectedBoot ? '' : `${darkBootScript}\n`}${glassThemeInject}\n${html}`
  }
  return html
}
