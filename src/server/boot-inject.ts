import type { GlassPreset } from '../shared/types'
import { normalizeParentOrigin } from './security'
import { PROXY_AUTH_PLACEHOLDER_TOKEN } from './constants'
import { GLASS_PRESETS, getEffectiveSettingsSync } from './settings'

export interface GlassPresetTokens {
  surface: string
  inset: string
  field: string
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
  env?: NodeJS.ProcessEnv
  settingsFile?: string
}

export const GLASS_THEME_PRESETS: Readonly<Record<GlassPreset, Readonly<GlassPresetTokens>>> = Object.freeze({
  smoky: Object.freeze({
    surface: 'rgba(18, 20, 26, 0.36)',
    inset: 'rgba(14, 16, 22, 0.28)',
    field: 'rgba(18, 20, 26, 0.56)',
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
    surface: 'rgba(18, 20, 26, 0.22)',
    inset: 'rgba(14, 16, 22, 0.16)',
    field: 'rgba(18, 20, 26, 0.42)',
    sidebarGroupBg: 'rgba(16, 18, 24, 0.18)',
    stripeBg: 'rgba(18, 20, 26, 0.20)',
    l1Blur: 'blur(10px) saturate(125%)',
    l2Bg: 'rgba(15, 17, 23, 0.56)',
    l2Blur: 'blur(14px) saturate(130%)',
    dockBg: 'rgba(15, 17, 23, 0.62)',
    l3Surface: 'rgba(20, 22, 29, 0.84)',
    l3Inset: 'rgba(28, 31, 40, 0.78)',
    l3Field: 'rgba(28, 31, 40, 0.84)',
    l3Blur: 'blur(18px) saturate(140%)',
  }),
  solid: Object.freeze({
    surface: 'rgba(18, 20, 26, 0.76)',
    inset: 'rgba(14, 16, 22, 0.68)',
    field: 'rgba(18, 20, 26, 0.84)',
    sidebarGroupBg: 'rgba(16, 18, 24, 0.72)',
    stripeBg: 'rgba(18, 20, 26, 0.74)',
    l1Blur: 'blur(24px) saturate(145%)',
    l2Bg: 'rgba(15, 17, 23, 0.92)',
    l2Blur: 'blur(26px) saturate(145%)',
    dockBg: 'rgba(15, 17, 23, 0.94)',
    l3Surface: 'rgba(20, 22, 29, 0.96)',
    l3Inset: 'rgba(28, 31, 40, 0.94)',
    l3Field: 'rgba(28, 31, 40, 0.96)',
    l3Blur: 'blur(28px) saturate(155%)',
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
    ['--line', 'rgba(255, 255, 255, 0.11)'],
    ['--line-strong', 'rgba(255, 255, 255, 0.18)'],
    ['--sidebar-group-bg', p.sidebarGroupBg],
    ['--stripe-bg', p.stripeBg],
    ['--ink', 'rgba(241, 243, 247, 0.94)'],
    ['--ink-2', 'rgba(224, 229, 238, 0.78)'],
    ['--ink-3', 'rgba(206, 213, 226, 0.6)'],
    ['--assistant-dock-open-max', 'min(74vh, 680px)'],
    ['--assistant-dock-verify-preview-max', 'min(78vh, 740px)'],
  ] as const)
}

// Single source of truth for L0/L1 glass theme variables shared by both boot script and injected stylesheet
export const GLASS_THEME_VARS = getGlassThemeVars('smoky')

export function buildGlassThemeInject(preset: unknown = 'smoky'): string {
  const normalized = normalizeGlassPreset(preset)
  const p = GLASS_THEME_PRESETS[normalized]
  const rootDecls = getGlassThemeVars(normalized)
    .map(([prop, value]) => `  ${prop}: ${value} !important;`)
    .join('\n')
  return `<style id="dsh-persona-glass-theme" data-glass-preset="${normalized}">
:root,
:root.dark,
html.dark,
:root.dark[data-surface-style="liquid-glass"] {
${rootDecls}
}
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
  backdrop-filter: ${p.l1Blur};
  -webkit-backdrop-filter: ${p.l1Blur};
}
/* Anti-double-blur: nested cards inside a frosted container drop inner blur to prevent double-glass seams */
:is(aside, .bg-surface, [data-side-panel], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [aria-modal="true"], .shadow-overlay, .p-frosted-panel) :is(.bg-surface, [data-surface], [class*="bg-[var(--surface)]"]) {
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
  background-color: rgba(255, 255, 255, 0.045) !important;
}
/* L2: sticky headers, sticky status/progress bars & code blocks — higher opacity so scrolling text/wallpaper never bleeds through */
header,
.prose-j pre,
.code-block,
[data-code-block],
.sticky:is(.bg-page, .bg-canvas, .bg-page\\/50, .bg-page\\/80, .bg-page\\/85, .bg-page\\/95, .bg-canvas\\/90, [class*="bg-page/"], [class*="bg-canvas/"]) {
  background-color: ${p.l2Bg} !important;
  backdrop-filter: ${p.l2Blur} !important;
  -webkit-backdrop-filter: ${p.l2Blur} !important;
}
/* Live thinking/turn progress capsule (Persona v0.22 TurnStatusCapsule): use L2 opacity so underlying scrolling "Thinking..." lines never ghost through */
.turn-capsule:not([data-surface="plain"]),
.turn-capsule.sticky {
  background-color: ${p.l2Bg} !important;
  backdrop-filter: ${p.l2Blur} !important;
  -webkit-backdrop-filter: ${p.l2Blur} !important;
}
.turn-capsule[data-surface="glow"][data-tone="warm"] {
  background-color: color-mix(in srgb, var(--status-working) 10%, ${p.l2Bg}) !important;
}
/* Anti-double-blur for nested surfaces/capsules inside an already-frosted sticky bar, header, or chat dock */
:is(header, .sticky, [data-chat-dock]) :is(.turn-capsule, .bg-surface, [data-surface], [class*="bg-[var(--surface)]"]) {
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
}
/* Sticky work-group progress/step headers (Persona WorkGroup pin/stuck bar in main chat & subagent side-panel) */
[data-chat-scroll] [data-work-group][data-pin] {
  --work-head-fill: ${p.l2Bg} !important;
}
[data-side-panel] [data-chat-scroll] [data-work-group][data-pin],
[role="dialog"] [data-chat-scroll] [data-work-group][data-pin],
[role="alertdialog"] [data-chat-scroll] [data-work-group][data-pin],
[aria-modal="true"] [data-chat-scroll] [data-work-group][data-pin] {
  --work-head-fill: ${p.l3Surface} !important;
}
[data-chat-scroll] [data-work-group][data-pin] > :is(button, [data-work-head]),
[data-chat-scroll] [data-work-group][data-stuck] > :is(button, [data-work-head]),
[data-chat-scroll] [data-work-group][data-stuck] > button.turn-capsule:is(*, :hover, :active) {
  background: var(--work-head-fill, ${p.l2Bg}) !important;
  background-color: var(--work-head-fill, ${p.l2Bg}) !important;
  z-index: 12 !important;
}
[data-chat-scroll] [data-work-group][data-stuck] > :is(button, [data-work-head]) {
  box-shadow: 0 6px 0 var(--work-head-fill, ${p.l2Bg}), 0 7px 0 var(--line) !important;
}
/* Any sticky progress/step header inside L3 overlays/side-panels keeps opaque L3 surface & z-index without double-blur seams */
:is([data-side-panel], [role="dialog"], [role="alertdialog"], [aria-modal="true"], .p-frosted-panel) :is(.sticky, [data-work-head], .turn-capsule.sticky, .turn-capsule[data-surface="plain"].sticky) {
  background-color: ${p.l3Surface} !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
  z-index: 12 !important;
}
/* v0.17 conversation header. DSH owns the surrounding navigation, so the
   embedded shell keeps its title ([data-chat-title-row]) and actions while
   dropping duplicate sidebar/split switchers and the eyebrow task breadcrumb. */
html[data-dsh-hide-sidebar="1"] header[data-chat-header] {
  background-color: ${p.l2Bg} !important;
  backdrop-filter: ${p.l2Blur} !important;
  -webkit-backdrop-filter: ${p.l2Blur} !important;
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
  background-color: ${p.dockBg} !important;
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
  --page: ${p.l3Surface} !important;
  --canvas: ${p.l3Surface} !important;
  --surface: ${p.l3Surface} !important;
  --inset: ${p.l3Inset} !important;
  --field: ${p.l3Field} !important;
  background: ${p.l3Surface} !important;
  background-color: ${p.l3Surface} !important;
  backdrop-filter: ${p.l3Blur} !important;
  -webkit-backdrop-filter: ${p.l3Blur} !important;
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
</style>`
}

export const GLASS_THEME_INJECT = buildGlassThemeInject('smoky')

export function buildDarkBootScript(parentOrigin = '', options: BootScriptOptions = {}): string {
  const safeOrigin = normalizeParentOrigin(parentOrigin)
  const preset = normalizeGlassPreset(
    options?.glassPreset !== undefined
      ? options.glassPreset
      : getEffectiveSettingsSync({ env: options?.env, settingsFile: options?.settingsFile }).glassPreset,
  )
  const bootStyleVars = [
    ['background', 'transparent'],
    ['background-color', 'transparent'],
    ...getGlassThemeVars(preset),
  ]
  const serializedVars = JSON.stringify(bootStyleVars)
  const serializedPlaceholder = JSON.stringify(PROXY_AUTH_PLACEHOLDER_TOKEN)
  const serializedPreset = JSON.stringify(preset)
  const scriptBody = `(function(){try{
var TARGET_ORIGIN=${JSON.stringify(safeOrigin)};
var PLACEHOLDER_TOKEN=${serializedPlaceholder};
var GLASS_PRESET=${serializedPreset};
function postToParent(msg){if(!TARGET_ORIGIN||!window.parent||window.parent===window)return false;try{window.parent.postMessage(msg,TARGET_ORIGIN);return true;}catch{return false;}}
try{
  var existingToken=String(localStorage.getItem("persona.token")||"").trim();
  var legacyToken=String(localStorage.getItem("jarvis.token")||"").trim();
  if(!existingToken&&!legacyToken){localStorage.setItem("persona.token",PLACEHOLDER_TOKEN);}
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
function applyGlassVars(){var s=d.style;var vars=${serializedVars};for(var i=0;i<vars.length;i++)s.setProperty(vars[i][0],vars[i][1],"important");}
applyGlassVars();
function currentRouteInfo(){var p=location.pathname||"/";var q=location.search||"";return{pathname:p,search:q,path:p+q};}
function syncSidebar(){d.dataset.dshHideSidebar="1";
d.dataset.dshGlassPreset=GLASS_PRESET;var info=currentRouteInfo();postToParent({type:"dsh-persona-route",pathname:info.pathname,search:info.search,path:info.path});}
function notifyReady(){var info=currentRouteInfo();postToParent({type:"dsh-persona-ready",pathname:info.pathname,search:info.search,path:info.path});}
syncSidebar();
notifyReady();
var origPushState=typeof history.pushState==="function"?history.pushState.bind(history):null;
["pushState","replaceState"].forEach(function(k){var orig=history[k];if(typeof orig==="function"){history[k]=function(){var r=orig.apply(this,arguments);syncSidebar();applyGlassVars();return r;};}});
addEventListener("popstate",function(){syncSidebar();applyGlassVars();});
addEventListener("DOMContentLoaded",function(){applyGlassVars();syncSidebar();notifyReady();});
addEventListener("message",function(ev){
  if(!TARGET_ORIGIN||ev.source!==window.parent||ev.origin!==TARGET_ORIGIN)return;
  var msg=ev.data;
  if(!msg||typeof msg!=="object")return;
  if(msg.type==="dsh-persona-ping"){
    var pInfo=currentRouteInfo();
    postToParent({type:"dsh-persona-pong",pathname:pInfo.pathname,search:pInfo.search,path:pInfo.path});
    return;
  }
  if(msg.type==="dsh-persona-navigate"){
    var nextPath=typeof msg.path==="string"?msg.path.trim():"";
    if(!nextPath||!nextPath.startsWith("/")||nextPath.startsWith("//")||nextPath.length>2048)return;
    var cur=(location.pathname||"/")+(location.search||"")+(location.hash||"");
    if(cur!==nextPath){
      try{
        if(origPushState){origPushState(null,"",nextPath);}
        else if(typeof history.pushState==="function"){history.pushState(null,"",nextPath);}
        var popEv=typeof PopStateEvent==="function"?new PopStateEvent("popstate",{state:null}):(typeof Event==="function"?new Event("popstate"):null);
        if(popEv&&typeof dispatchEvent==="function"){dispatchEvent(popEv);}
      }catch{}
    }
    syncSidebar();
    applyGlassVars();
  }
});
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
  return `<script>${scriptBody.replace(/\n\s*/g, '')}</script>`
}

export function injectGlassThemeHtml(
  rawHtml: unknown,
  parentOrigin = '',
  options: BootScriptOptions = {},
): string {
  const preset = normalizeGlassPreset(
    options?.glassPreset !== undefined
      ? options.glassPreset
      : getEffectiveSettingsSync({ env: options?.env, settingsFile: options?.settingsFile }).glassPreset,
  )
  const darkBootScript = buildDarkBootScript(parentOrigin, { ...options, glassPreset: preset })
  const glassThemeInject = buildGlassThemeInject(preset)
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
