import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import tls from 'node:tls'
import path from 'node:path'
import { homedir, hostname } from 'node:os'
import { realpathSync } from 'node:fs'
import { appendFile, mkdir, readdir, readFile, realpath, rename, stat } from 'node:fs/promises'

export const name = 'dsh-persona-panel-host'
export const LAUNCH_PATH = '/api/dsh-persona-panel/launch'
export const SESSIONS_PATH = '/api/dsh-persona-panel/sessions'
export const FILE_PATH = '/api/dsh-persona-panel/file'
export const TELEMETRY_PATH = '/api/dsh-persona-panel/telemetry'
export const ARCHIVE_PATH = '/api/dsh-persona-panel/archive'
export const ANALYTICS_PATH = '/api/dsh-persona-panel/analytics'

const DEFAULT_UPSTREAM_HOST = '127.0.0.1'
const DEFAULT_UPSTREAM_PORT = 18660
const DEFAULT_PROXY_PORT = 18661
const DEFAULT_PROXY_PORT_MAX = 18680
const DEFAULT_MACHINE_ID = hostname() || 'local'
const PERSONA_HUB_CONFIG = path.join(homedir(), '.persona', 'hub.json')
const TELEMETRY_DIR = path.join(homedir(), '.dsh', 'data', 'dsh-persona-panel')
const TELEMETRY_FILE = path.join(TELEMETRY_DIR, 'telemetry.jsonl')
const DSH_LEDGER_FILE = path.join(homedir(), '.dsh', 'data', 'dsh-home', 'ledger.json')
const MAX_TEXT_BYTES = 1024 * 1024
const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const DEFAULT_GHOST_GRACE_MS = 30_000
const DEFAULT_MAX_SNAPSHOTS = 500
const DEFAULT_MAX_LAST_TURNS = 500
const DEFAULT_SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1000
const DEFAULT_MAX_TELEMETRY_BYTES = 5 * 1024 * 1024
const DEFAULT_MAX_PROXY_HTML_BYTES = 5 * 1024 * 1024
const DEFAULT_PROXY_HTTP_TIMEOUT_MS = 30_000
const DEFAULT_PROXY_WS_CONNECT_TIMEOUT_MS = 15_000
const DEFAULT_PROXY_WS_IDLE_TIMEOUT_MS = 300_000
const DEFAULT_HUB_CONFIG_CACHE_TTL_MS = 2_000
const MAX_PARSE_CACHE_ENTRIES = 32
const IMAGE_MIME = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
  ['.svg', 'image/svg+xml'],
  ['.avif', 'image/avif'],
])

export function normalizeHttpOrigin(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return ''
  try {
    const u = new URL(raw.trim())
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return ''
    return u.origin
  } catch {
    return ''
  }
}

export function buildDarkBootScript(parentOrigin = '') {
  const safeOrigin = normalizeHttpOrigin(parentOrigin)
  return `<script>(function(){try{var TARGET_ORIGIN=${JSON.stringify(safeOrigin)};function postToParent(msg){if(!TARGET_ORIGIN||!window.parent||window.parent===window)return false;try{window.parent.postMessage(msg,TARGET_ORIGIN);return true;}catch{return false;}}localStorage.setItem("persona.theme","dark");localStorage.removeItem("persona.surface-style");var d=document.documentElement;d.classList.add("dark");delete d.dataset.surfaceStyle;delete d.dataset.desktopGlass;function applyGlassVars(){var s=d.style;var vars=[["color-scheme","dark"],["background","transparent"],["background-color","transparent"],["--page","transparent"],["--canvas","transparent"],["--tone-page","transparent"],["--tone-canvas","transparent"],["--startup-light-canvas","transparent"],["--startup-dark-canvas","transparent"],["--surface","rgba(18, 20, 26, 0.34)"],["--inset","rgba(14, 16, 22, 0.26)"],["--field","rgba(18, 20, 26, 0.46)"],["--hover","rgba(255, 255, 255, 0.08)"],["--hover-2","rgba(255, 255, 255, 0.13)"],["--line","rgba(255, 255, 255, 0.11)"],["--line-strong","rgba(255, 255, 255, 0.18)"],["--sidebar-group-bg","rgba(16, 18, 24, 0.28)"],["--stripe-bg","rgba(18, 20, 26, 0.32)"],["--ink","rgba(241, 243, 247, 0.94)"],["--ink-2","rgba(224, 229, 238, 0.78)"],["--ink-3","rgba(206, 213, 226, 0.6)"]];for(var i=0;i<vars.length;i++)s.setProperty(vars[i][0],vars[i][1],"important");}applyGlassVars();function syncSidebar(){var p=location.pathname||"/";var hide=p.startsWith("/s/")||p.startsWith("/t/");d.dataset.dshHideSidebar=hide?"1":"0";postToParent({type:"dsh-persona-route",pathname:p});}syncSidebar();["pushState","replaceState"].forEach(function(k){var orig=history[k];if(typeof orig==="function"){history[k]=function(){var r=orig.apply(this,arguments);syncSidebar();applyGlassVars();return r;};}});addEventListener("popstate",function(){syncSidebar();applyGlassVars();});addEventListener("DOMContentLoaded",applyGlassVars);var FILE_EXT_RE=/\\.(md|mdx|txt|ts|tsx|js|jsx|mjs|cjs|json|jsonc|yml|yaml|toml|ini|conf|cfg|css|scss|less|html|htm|xml|svg|py|go|rs|java|kt|swift|c|cc|cpp|h|hpp|rb|php|sh|zsh|bash|fish|sql|graphql|proto|tf|vue|svelte|csv|log|png|jpg|jpeg|webp|gif|avif)$/i;var NAMED_FILE_RE=/^(?:Makefile|Dockerfile|Containerfile|Jenkinsfile|Procfile|README|LICENSE|CHANGELOG|AGENTS\\.md|CLAUDE\\.md|\\.[A-Za-z0-9_.-]+)$/i;var PERSONA_ROUTE_RE=/^\\/(?:$|a(?:\\/|$)|s\\/|t\\/|j\\/|inbox(?:\\/|$)|todos?(?:\\/|$)|persona(?:\\/|$)|settings?(?:\\/|$)|terminal(?:\\/|$)|api\\/|assets\\/|static\\/|login(?:\\/|$)|auth(?:\\/|$)|__analytics__(?:\\/|$))/i;var LOCAL_ABS_PREFIX_RE=/^\\/(?:Users|home|tmp|var|opt|etc|Volumes|private|mnt|srv|workspace|workspaces|root|Applications|Library)\\//;function stripLineRange(text){var line=null,endLine=null;var hm=text.match(/^(.*?)#L(\\d+)(?:-L?(\\d+))?$/i);if(hm){text=hm[1];line=Number(hm[2]);endLine=hm[3]?Number(hm[3]):line;}else{var cm=text.match(/^(.*?):(\\d+)(?:-(\\d+))?(?::\\d+)?$/);if(cm){text=cm[1];line=Number(cm[2]);endLine=cm[3]?Number(cm[3]):line;}}return{text:text,line:line,endLine:endLine};}function hasFileShape(p){var base=p.split(/[\\/]/).pop()||p;return FILE_EXT_RE.test(base)||NAMED_FILE_RE.test(base);}function parseHref(href,labelText){if(!href||typeof href!=="string")return null;var raw=href.trim();if(!raw||raw.startsWith("#")||/^(?:javascript|mailto|tel|data|blob):/i.test(raw))return null;if(/^file:\\/\\//i.test(raw)){try{var fu=new URL(raw);var fp=decodeURIComponent(fu.pathname);if(/^\\/[A-Za-z]:\\//.test(fp))fp=fp.slice(1);var hm=(fu.hash||"").match(/^#L(\\d+)(?:-L?(\\d+))?$/i);var l=hm?Number(hm[1]):null,el=hm?(hm[2]?Number(hm[2]):l):null;return fp?{path:fp,line:l,endLine:el,cwd:""}:null;}catch{return null;}}try{var u=new URL(raw,location.origin);if(u.pathname.indexOf("/file/download")>=0||u.pathname.indexOf("/file/raw")>=0){var qp=u.searchParams.get("path")||"";var qcwd=u.searchParams.get("cwd")||"";if(qp){var fromLbl=stripLineRange(String(labelText||"").trim());return{path:qp,cwd:qcwd,line:fromLbl.line,endLine:fromLbl.endLine};}}if(/^https?:\\/\\//i.test(raw))return null;if(raw.startsWith("/")){if(PERSONA_ROUTE_RE.test(u.pathname))return null;var stripped=stripLineRange(raw);var pathOnly=stripped.text.split("?")[0];if(!hasFileShape(pathOnly)&&!LOCAL_ABS_PREFIX_RE.test(pathOnly))return null;if(!hasFileShape(pathOnly))return null;return{path:pathOnly,cwd:"",line:stripped.line,endLine:stripped.endLine};}}catch{}if(/^https?:\\/\\//i.test(raw))return null;return parseTextPath(raw);}function parseTextPath(raw){if(!raw||typeof raw!=="string")return null;var text=raw.trim().replace(/^["'\`(\\[<]+|["'\`)\\]>,.;:]+$/g,"");if(!text||text.length>512||/[\\r\\n]/.test(text))return null;if(text.startsWith("#")||/^(?:https?:|mailto:|tel:|javascript:|data:|blob:)/i.test(text))return null;var parsed=stripLineRange(text);text=parsed.text;if(!text)return null;if(text.startsWith("/")&&PERSONA_ROUTE_RE.test(text))return null;var looksLikePath=text.startsWith("/")||text.startsWith("~/")||text.startsWith("./")||text.startsWith("../")||/^[A-Za-z]:[\\/]/.test(text)||(/[\\/]/.test(text)&&!/\\s{2,}/.test(text));var looksLikeFile=hasFileShape(text);if(!looksLikeFile&&!(text.startsWith("/")&&LOCAL_ABS_PREFIX_RE.test(text)))return null;if(!looksLikePath&&/\\s/.test(text))return null;return{path:text,cwd:"",line:parsed.line,endLine:parsed.endLine};}function emitPreview(spec){if(!spec||!spec.path)return false;return postToParent({type:"dsh-persona-preview",path:spec.path,cwd:spec.cwd||"",line:spec.line||null,endLine:spec.endLine||null});}document.addEventListener("click",function(ev){if(ev.defaultPrevented||ev.metaKey||ev.ctrlKey||ev.shiftKey||ev.altKey||ev.button!==0)return;var target=ev.target&&ev.target.nodeType===1?ev.target:ev.target&&ev.target.parentElement;if(!target)return;if(target.closest("input,textarea,select,[contenteditable=true]"))return;var link=target.closest("a");if(link){var href=link.getAttribute("href")||"";var hint=link.getAttribute("title")||link.getAttribute("aria-label")||link.textContent||"";var spec=parseHref(href,hint)||(!href?parseTextPath(hint)||parseTextPath(link.textContent||""):null);if(spec&&emitPreview(spec)){ev.preventDefault();ev.stopPropagation();return;}}var refBtn=target.closest("button.inline-reference,.inline-reference");if(refBtn){var rHint=refBtn.getAttribute("data-path")||refBtn.getAttribute("title")||refBtn.getAttribute("aria-label")||refBtn.textContent||"";var rSpec=parseTextPath(rHint);if(rSpec&&emitPreview(rSpec)){ev.preventDefault();ev.stopPropagation();return;}}var code=target.closest("code");if(code&&!code.closest("pre")){var cSpec=parseTextPath(code.textContent||"");if(cSpec&&emitPreview(cSpec)){ev.preventDefault();ev.stopPropagation();return;}}},true);}catch{}})();</script>`
}

const GLASS_THEME_INJECT = `<style id="dsh-persona-glass-theme">
:root,
:root.dark,
html.dark,
:root.dark[data-surface-style="liquid-glass"] {
  color-scheme: dark !important;
  --page: transparent !important;
  --canvas: transparent !important;
  --tone-page: transparent !important;
  --tone-canvas: transparent !important;
  --startup-light-canvas: transparent !important;
  --startup-dark-canvas: transparent !important;
  /* L1: base translucent containers over wallpaper */
  --surface: rgba(18, 20, 26, 0.36) !important;
  --inset: rgba(14, 16, 22, 0.28) !important;
  --field: rgba(18, 20, 26, 0.56) !important;
  --hover: rgba(255, 255, 255, 0.08) !important;
  --hover-2: rgba(255, 255, 255, 0.13) !important;
  --line: rgba(255, 255, 255, 0.11) !important;
  --line-strong: rgba(255, 255, 255, 0.18) !important;
  --sidebar-group-bg: rgba(16, 18, 24, 0.3) !important;
  --stripe-bg: rgba(18, 20, 26, 0.34) !important;
  --ink: rgba(241, 243, 247, 0.94) !important;
  --ink-2: rgba(224, 229, 238, 0.78) !important;
  --ink-3: rgba(206, 213, 226, 0.6) !important;
}
/* L0: pure transparent canvas */
html,
body,
#root,
[data-app-shell],
main,
.bg-page,
.bg-canvas,
.bg-page\\/50,
.bg-page\\/80,
.bg-page\\/85,
.bg-page\\/95,
.bg-canvas\\/90 {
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
  backdrop-filter: blur(16px) saturate(135%);
  -webkit-backdrop-filter: blur(16px) saturate(135%);
}
/* Anti-double-blur: nested cards inside a frosted container drop inner blur to prevent double-glass seams */
:is(aside, .bg-surface, [role="dialog"], [role="menu"], [role="listbox"], .shadow-overlay, .p-frosted-panel) :is(.bg-surface, [data-surface], [class*="bg-[var(--surface)]"]) {
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
  background-color: rgba(255, 255, 255, 0.045) !important;
}
/* L2: sticky headers, composer dock & code blocks — higher opacity so scrolling text/wallpaper never bleeds through */
header,
[data-chat-dock],
.prose-j pre,
.code-block,
[data-code-block] {
  background-color: rgba(15, 17, 23, 0.74) !important;
  backdrop-filter: blur(20px) saturate(140%) !important;
  -webkit-backdrop-filter: blur(20px) saturate(140%) !important;
}
/* L3: dialogs, task detail modals, model pickers, dropdowns & context menus — solid high-opacity frosted glass */
[role="dialog"],
[role="menu"],
[role="listbox"],
.shadow-overlay,
.p-frosted-panel {
  --surface: rgba(20, 22, 29, 0.92) !important;
  --inset: rgba(28, 31, 40, 0.88) !important;
  --field: rgba(28, 31, 40, 0.92) !important;
  background-color: rgba(20, 22, 29, 0.92) !important;
  backdrop-filter: blur(24px) saturate(150%) !important;
  -webkit-backdrop-filter: blur(24px) saturate(150%) !important;
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.14), 0 18px 48px rgba(0, 0, 0, 0.56) !important;
}
html[data-dsh-hide-sidebar="1"] [data-sidebar-column],
html[data-dsh-hide-sidebar="1"] [data-sidebar-root],
html[data-dsh-hide-sidebar="1"] [class*="--sidebar-w"] {
  display: none !important;
  width: 0 !important;
}
</style>`

export function isLoopbackHost(host) {
  if (typeof host !== 'string' || !host.trim()) return false
  const normalized = host.trim().replace(/^\[|\]$/g, '').toLowerCase()
  return normalized === '127.0.0.1' || normalized === 'localhost' || normalized === '::1'
}

function formatHostForUrl(host) {
  const clean = String(host || '').replace(/^\[|\]$/g, '')
  return clean.includes(':') ? `[${clean}]` : clean
}

export function formatHostHeader(host, port, protocol = 'http:') {
  const formattedHost = formatHostForUrl(host)
  const isDefaultPort = (protocol === 'http:' && port === 80) || (protocol === 'https:' && port === 443)
  return isDefaultPort ? formattedHost : `${formattedHost}:${port}`
}

export function parsePersonaUrl(rawUrl, options = {}) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { ok: false, error: 'empty-url' }
  }
  const allowRemote = options.allowRemote ?? (process.env.DSH_PERSONA_ALLOW_REMOTE === '1')
  let u
  try {
    u = new URL(rawUrl.trim())
  } catch {
    return { ok: false, error: 'invalid-url' }
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    return { ok: false, error: 'unsupported-protocol' }
  }
  if (u.username || u.password) {
    return { ok: false, error: 'credentials-in-url' }
  }
  const host = u.hostname.replace(/^\[|\]$/g, '')
  if (!host) {
    return { ok: false, error: 'missing-host' }
  }
  const port = u.port ? Number(u.port) : (u.protocol === 'https:' ? 443 : 80)
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    return { ok: false, error: 'invalid-port' }
  }
  if (!allowRemote && !isLoopbackHost(host)) {
    return { ok: false, error: 'remote-upstream-blocked', protocol: u.protocol, host, port }
  }
  const hostHeader = formatHostHeader(host, port, u.protocol)
  return {
    ok: true,
    protocol: u.protocol,
    host,
    port,
    baseUrl: `${u.protocol}//${hostHeader}`,
  }
}

export function validateExternalBase(rawExternalBase, cfgBaseUrl) {
  if (rawExternalBase === undefined || rawExternalBase === null || rawExternalBase === '') {
    return { ok: true, baseUrl: cfgBaseUrl }
  }
  if (typeof rawExternalBase !== 'string') {
    return { ok: false, status: 400, error: '无效的 externalBase 地址' }
  }
  const trimmed = rawExternalBase.trim()
  if (!trimmed) {
    return { ok: true, baseUrl: cfgBaseUrl }
  }
  let parsed
  try {
    parsed = new URL(trimmed)
  } catch {
    return { ok: false, status: 400, error: '无效的 externalBase 地址' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, status: 400, error: 'externalBase 仅支持 http/https 协议' }
  }
  if (parsed.username || parsed.password) {
    return { ok: false, status: 400, error: 'externalBase 不允许包含凭据' }
  }
  let cfgOrigin = ''
  try {
    cfgOrigin = new URL(cfgBaseUrl).origin
  } catch {}
  if (!isLoopbackHost(parsed.hostname) && parsed.origin !== cfgOrigin) {
    return { ok: false, status: 400, error: 'externalBase 仅允许本机 loopback 或 Persona 同源地址' }
  }
  return { ok: true, baseUrl: parsed.origin }
}

export function validateWriteRequest(request) {
  const contentType = String(request.headers.get('content-type') || '').toLowerCase()
  if (!contentType.includes('application/json')) {
    return { ok: false, status: 415, error: 'Content-Type 必须为 application/json' }
  }
  const secFetchSite = String(request.headers.get('sec-fetch-site') || '').trim().toLowerCase()
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return { ok: false, status: 403, error: '拒绝跨站写入请求' }
  }
  const originHeader = String(request.headers.get('origin') || '').trim()
  if (originHeader) {
    let requestOrigin = ''
    try {
      requestOrigin = new URL(request.url).origin
    } catch {}
    if (!requestOrigin || originHeader !== requestOrigin) {
      return { ok: false, status: 403, error: '拒绝非同源写入请求' }
    }
  }
  return { ok: true }
}

function parseListenAddress(listen) {
  if (typeof listen !== 'string' || !listen.trim()) return null
  const raw = listen.trim()
  const idx = raw.lastIndexOf(':')
  if (idx < 0) return null
  const hostPart = raw.slice(0, idx).replace(/^\[|\]$/g, '').trim()
  const portNum = Number(raw.slice(idx + 1))
  if (!Number.isInteger(portNum) || portNum <= 0 || portNum > 65535) return null
  const host = !hostPart || hostPart === '0.0.0.0' || hostPart === '::' ? DEFAULT_UPSTREAM_HOST : hostPart
  return { host, port: portNum }
}

const hubConfigCache = new Map()

export function clearPersonaConfigCache() {
  hubConfigCache.clear()
}

export async function readLocalPersonaConfig(options = {}) {
  const env = options.env || process.env
  const configPath = options.configPath || PERSONA_HUB_CONFIG
  const statImpl = options.statImpl || stat
  const readFileImpl = options.readFileImpl || readFile
  const bypassCache = options.bypassCache === true
  const cacheTtlMs = typeof options.cacheTtlMs === 'number' && options.cacheTtlMs >= 0
    ? options.cacheTtlMs
    : DEFAULT_HUB_CONFIG_CACHE_TTL_MS
  const now = typeof options.now === 'number' ? options.now : Date.now()

  let protocol = 'http:'
  let host = DEFAULT_UPSTREAM_HOST
  let port = DEFAULT_UPSTREAM_PORT
  let token = null
  let remoteBlocked = false

  try {
    let parsed = null
    const cached = !bypassCache ? hubConfigCache.get(configPath) : null
    if (cached && cacheTtlMs > 0 && now - cached.checkedAt < cacheTtlMs) {
      parsed = cached.parsed
    } else {
      const info = await statImpl(configPath)
      if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
        cached.checkedAt = now
        parsed = cached.parsed
      } else {
        const raw = await readFileImpl(configPath, 'utf8')
        parsed = JSON.parse(raw)
        if (!bypassCache) {
          if (hubConfigCache.size >= MAX_PARSE_CACHE_ENTRIES && !hubConfigCache.has(configPath)) {
            const firstKey = hubConfigCache.keys().next().value
            if (firstKey !== undefined) hubConfigCache.delete(firstKey)
          }
          hubConfigCache.set(configPath, {
            mtimeMs: info.mtimeMs,
            size: info.size,
            checkedAt: now,
            parsed,
          })
        }
      }
    }
    if (typeof parsed?.token === 'string' && parsed.token.trim()) {
      token = parsed.token.trim()
    }
    const listen = parseListenAddress(parsed?.listen)
    if (listen) {
      host = listen.host
      port = listen.port
    }
  } catch {
    if (!bypassCache) hubConfigCache.delete(configPath)
  }

  const envUrl = typeof env.PERSONA_URL === 'string' ? env.PERSONA_URL.trim() : ''
  if (envUrl) {
    const parsed = parsePersonaUrl(envUrl, { allowRemote: env.DSH_PERSONA_ALLOW_REMOTE === '1' })
    if (parsed.ok) {
      protocol = parsed.protocol
      host = parsed.host
      port = parsed.port
    } else if (parsed.error === 'remote-upstream-blocked') {
      remoteBlocked = true
    }
  }

  const baseUrl = `${protocol}//${formatHostHeader(host, port, protocol)}`
  return { protocol, host, port, baseUrl, token, remoteBlocked }
}

async function probePersonaHealth(cfg) {
  if (cfg?.remoteBlocked) return false
  try {
    const res = await fetch(`${cfg.baseUrl}/api/v1/health`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(1_500),
    })
    return res.ok
  } catch {
    return false
  }
}

async function readLocalPersonaToken() {
  const cfg = await readLocalPersonaConfig()
  return cfg.token
}

function classifySource(item) {
  const agent = String(item?.agent ?? item?.source_instance_id ?? '').toLowerCase()
  if (agent === 'codex' || agent.startsWith('codex-')) return 'codex'
  if (agent === 'antigravity-desktop' || agent === 'agy' || agent.includes('antigravity')) return 'agy'
  if (agent === 'claude' || agent.startsWith('claude-')) return 'claude'
  if (item?.assistant === true) return 'persona'
  return null
}

function classifySidebarSource(item) {
  const agent = String(item?.agent ?? item?.source_instance_id ?? '').toLowerCase()
  if (agent === 'codex' || agent.startsWith('codex-')) return 'codex'
  if (agent === 'antigravity-desktop' || agent === 'agy' || agent.includes('antigravity')) return 'agy'
  if (agent === 'claude' || agent.startsWith('claude-')) return 'claude'
  return null
}

function workspaceNameFromCwd(cwd) {
  if (typeof cwd !== 'string' || cwd.trim() === '') return '未分组'
  const cleaned = cwd.replace(/[\\/]+$/, '')
  const parts = cleaned.split(/[\\/]/).filter(Boolean)
  return parts.length > 0 ? parts[parts.length - 1] : cleaned
}

function toPositiveInt(v) {
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0
}

function normalizeBreakdown(raw) {
  if (!raw || typeof raw !== 'object') return null
  return {
    source: typeof raw.source === 'string' ? raw.source : 'estimated',
    systemAndRules: toPositiveInt(raw.system_and_rules),
    toolsAndMcp: toPositiveInt(raw.tools_and_mcp),
    conversation: toPositiveInt(raw.conversation),
    toolOutputs: toPositiveInt(raw.tool_outputs),
    free: toPositiveInt(raw.free),
  }
}

export function extractSendTarget(method, rawUrl) {
  if (String(method || '').toUpperCase() !== 'POST' || typeof rawUrl !== 'string') return null
  const pathname = rawUrl.split('?')[0]
  const m0 = pathname.match(/^\/api\/v1\/sessions\/[^/]+\/([^/]+)\/(?:messages|send|prompt|input)(?:\/|$)/)
  if (m0) {
    try {
      return { kind: 'session', sessionId: decodeURIComponent(m0[1]) }
    } catch {
      return { kind: 'session', sessionId: m0[1] }
    }
  }
  const m1 = pathname.match(/^\/api\/v1\/machines\/[^/]+\/sessions\/([^/]+)\/(?:messages|send|prompt|input)(?:\/|$)/)
  if (m1) {
    try {
      return { kind: 'session', sessionId: decodeURIComponent(m1[1]) }
    } catch {
      return { kind: 'session', sessionId: m1[1] }
    }
  }
  const m2 = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/(?:messages|send|prompt|input)(?:\/|$)/)
  if (m2) {
    try {
      return { kind: 'session', sessionId: decodeURIComponent(m2[1]) }
    } catch {
      return { kind: 'session', sessionId: m2[1] }
    }
  }
  if (/^\/api\/v1\/assistant\/(?:turns|conversations)(?:\/|$)/.test(pathname)) {
    return { kind: 'main', sessionId: '__main__' }
  }
  return null
}

function pruneMapByTtlAndCap(map, maxEntries, ttlMs, now, getTs, protectedKeys = null) {
  if (ttlMs > 0) {
    for (const [k, v] of map.entries()) {
      if (protectedKeys && protectedKeys.has(k)) continue
      const ts = Number(getTs(v)) || 0
      if (ts > 0 && now - ts > ttlMs) {
        map.delete(k)
      }
    }
  }
  if (maxEntries > 0 && map.size > maxEntries) {
    const entries = []
    for (const [k, v] of map.entries()) {
      if (protectedKeys && protectedKeys.has(k)) continue
      entries.push([k, Number(getTs(v)) || 0])
    }
    entries.sort((a, b) => a[1] - b[1])
    let toRemove = map.size - maxEntries
    for (const [k] of entries) {
      if (toRemove <= 0) break
      map.delete(k)
      toRemove -= 1
    }
  }
}

export function createTelemetryTracker(options = {}) {
  const telemetryFile = options.telemetryFile || TELEMETRY_FILE
  const telemetryDir = path.dirname(telemetryFile)
  const fetchRaw = options.fetchRaw || fetchRawPersonaSessions
  const ghostGraceMs = typeof options.ghostGraceMs === 'number' && options.ghostGraceMs >= 0
    ? options.ghostGraceMs
    : DEFAULT_GHOST_GRACE_MS
  const maxSnapshots = typeof options.maxSnapshots === 'number' && options.maxSnapshots > 0
    ? options.maxSnapshots
    : DEFAULT_MAX_SNAPSHOTS
  const maxLastTurns = typeof options.maxLastTurns === 'number' && options.maxLastTurns > 0
    ? options.maxLastTurns
    : DEFAULT_MAX_LAST_TURNS
  const snapshotTtlMs = typeof options.snapshotTtlMs === 'number' && options.snapshotTtlMs >= 0
    ? options.snapshotTtlMs
    : DEFAULT_SNAPSHOT_TTL_MS
  const maxTelemetryBytes = typeof options.maxTelemetryBytes === 'number' && options.maxTelemetryBytes > 0
    ? options.maxTelemetryBytes
    : DEFAULT_MAX_TELEMETRY_BYTES

  const snapshots = new Map()
  const activeTurns = new Map()
  const lastTurnBySession = new Map()
  const pendingSends = new Map()
  let mainSessionId = null
  let pollTimer = null
  let polling = false
  let closed = false
  let lastFetchAt = 0
  let persistChain = Promise.resolve()

  async function loadPersistedHistory() {
    try {
      const content = await readFile(telemetryFile, 'utf8')
      const lines = content.trim().split('\n').slice(-Math.min(maxLastTurns, 200))
      for (const line of lines) {
        if (!line.trim()) continue
        try {
          const rec = JSON.parse(line)
          if (rec && typeof rec.sessionId === 'string' && rec.sessionId) {
            lastTurnBySession.set(rec.sessionId, rec)
            if (rec.isMain === true) lastTurnBySession.set('__main__', rec)
          }
        } catch {}
      }
      const protectedTurnKeys = new Set(['__main__'])
      if (mainSessionId) protectedTurnKeys.add(mainSessionId)
      pruneMapByTtlAndCap(lastTurnBySession, maxLastTurns, 0, Date.now(), r => r?.ts || 0, protectedTurnKeys)
    } catch {}
  }

  function persistTurn(record) {
    const task = persistChain.then(async () => {
      try {
        await mkdir(telemetryDir, { recursive: true })
        try {
          const info = await stat(telemetryFile)
          if (info.size >= maxTelemetryBytes) {
            await rename(telemetryFile, `${telemetryFile}.1`)
          }
        } catch {}
        await appendFile(telemetryFile, `${JSON.stringify(record)}\n`, 'utf8')
      } catch {}
    })
    persistChain = task.catch(() => {})
    return task
  }

  function clearPoll() {
    if (pollTimer !== null) {
      clearTimeout(pollTimer)
      pollTimer = null
    }
  }

  function schedulePoll(delayMs) {
    if (closed) return
    clearPoll()
    pollTimer = setTimeout(async () => {
      pollTimer = null
      await pollNow()
    }, delayMs)
  }

  function noteSend(target) {
    if (!target || !target.sessionId) return
    const now = Date.now()
    const snap = target.kind === 'main' && mainSessionId
      ? snapshots.get(mainSessionId)
      : snapshots.get(target.sessionId)
    pendingSends.set(target.sessionId, {
      t0: now,
      startTokens: snap ? snap.outputTokens : null,
      baselineText: snap ? snap.lastText : null,
    })
    schedulePoll(500)
  }

  function finalizeTurn(sessionId, turn, snap, now, ghostClosed = false) {
    const tEnd = now
    const totalMs = Math.max(1, tEnd - turn.t0)
    const outputTokens = snap ? snap.outputTokens : turn.startTokens
    const deltaTokens = Math.max(0, outputTokens - turn.startTokens)
    const decodeMs = turn.t1 !== null ? Math.max(1, tEnd - turn.t1) : totalMs
    const tokPerSec = deltaTokens > 0 ? Number((deltaTokens / (decodeMs / 1000)).toFixed(1)) : null
    const record = {
      ts: tEnd,
      source: turn.source || snap?.source || 'persona',
      sessionId,
      machineId: snap?.machineId || turn.machineId || DEFAULT_MACHINE_ID,
      title: snap?.title || turn.title || sessionId.slice(0, 20),
      model: snap?.model || turn.model || '',
      isMain: Boolean(snap?.isMain || turn.isMain),
      ttftMs: turn.ttftMs,
      totalMs,
      decodeMs,
      deltaTokens,
      tokPerSec,
      outputTokens,
      contextTokens: snap?.contextTokens ?? 0,
      contextWindow: snap?.contextWindow ?? 0,
      contextPercent: snap?.contextPercent ?? null,
      ...(ghostClosed ? { ghostClosed: true } : {}),
    }
    lastTurnBySession.set(sessionId, record)
    if (record.isMain) lastTurnBySession.set('__main__', record)
    void persistTurn(record)
    return record
  }

  function ingestRawSessions(rawList, now = Date.now()) {
    if (!Array.isArray(rawList)) return
    // Purge stale pending sends (> 20s without becoming working)
    for (const [k, p] of pendingSends.entries()) {
      if (now - p.t0 > 20_000) pendingSends.delete(k)
    }

    let fallbackMainId = null
    let fallbackMainUpdated = -1
    const seenIds = new Set()

    for (const item of rawList) {
      const sessionId = typeof item?.session_id === 'string' ? item.session_id : ''
      if (!sessionId) continue
      seenIds.add(sessionId)
      const rawTitle = typeof item?.title === 'string' ? item.title.trim() : ''
      const isPrimaryMain = item?.assistant === true && rawTitle === 'Persona'
      const updatedMs = Date.parse(item?.updated_at ?? item?.seen_at ?? '') || 0
      if (isPrimaryMain) {
        mainSessionId = sessionId
      } else if (item?.assistant === true && updatedMs > fallbackMainUpdated) {
        fallbackMainId = sessionId
        fallbackMainUpdated = updatedMs
      }

      const prev = snapshots.get(sessionId) || null
      const outputTokens = toPositiveInt(item?.output_tokens)
      const contextTokens = toPositiveInt(item?.context_tokens)
      const contextWindow = toPositiveInt(item?.context_window)
      const contextPercent = contextWindow > 0
        ? Math.min(100, Number(((contextTokens / contextWindow) * 100).toFixed(1)))
        : null
      const status = typeof item?.status === 'string' ? item.status : 'idle'
      const model = typeof item?.model === 'string' ? item.model.trim() : ''
      const source = classifySource(item) || (isPrimaryMain ? 'persona' : 'other')
      const machineId = typeof item?.machine_id === 'string' && item.machine_id ? item.machine_id : DEFAULT_MACHINE_ID
      const cwd = typeof item?.workspace_cwd === 'string' && item.workspace_cwd.trim()
        ? item.workspace_cwd.trim()
        : (typeof item?.cwd === 'string' ? item.cwd.trim() : '')
      const lastText = typeof item?.last_text === 'string' ? item.last_text : ''
      const stateSinceMs = Date.parse(item?.state_since ?? '') || 0

      const snap = {
        sessionId,
        machineId,
        source,
        assistant: item?.assistant === true,
        cwd,
        title: rawTitle || sessionId.slice(0, 20),
        model,
        status,
        isMain: isPrimaryMain,
        outputTokens,
        contextTokens,
        contextWindow,
        contextPercent,
        contextBreakdown: normalizeBreakdown(item?.context_breakdown),
        lastText,
        stateSinceMs,
        updatedAt: updatedMs,
        lastSeenAt: now,
      }
      snapshots.set(sessionId, snap)

      if (status === 'working') {
        let turn = activeTurns.get(sessionId)
        if (!turn) {
          const pending = pendingSends.get(sessionId) || (isPrimaryMain ? pendingSends.get('__main__') : null)
          if (pending) {
            pendingSends.delete(sessionId)
            if (isPrimaryMain) pendingSends.delete('__main__')
          }
          let t0 = now
          if (pending && now - pending.t0 <= 20_000) {
            t0 = pending.t0
          } else if (stateSinceMs > 0 && stateSinceMs <= now && now - stateSinceMs <= 120_000) {
            t0 = stateSinceMs
          }
          const startTokens = pending?.startTokens ?? prev?.outputTokens ?? outputTokens
          const baselineText = pending?.baselineText ?? prev?.lastText ?? lastText
          turn = {
            t0,
            t1: null,
            ttftMs: null,
            startTokens,
            baselineText,
            model,
            source,
            title: snap.title,
            machineId,
            isMain: isPrimaryMain,
            lastSeenAt: now,
            missingSince: null,
          }
          activeTurns.set(sessionId, turn)
        } else {
          turn.lastSeenAt = now
          turn.missingSince = null
          if (!turn.model && model) {
            turn.model = model
          }
        }

        if (turn.t1 === null) {
          const tokenAdvanced = outputTokens > turn.startTokens
          const textAdvanced = Boolean(lastText) && lastText !== turn.baselineText
          if (tokenAdvanced || textAdvanced) {
            turn.t1 = now
            turn.ttftMs = Math.max(0, turn.t1 - turn.t0)
          }
        }
      } else if (activeTurns.has(sessionId)) {
        const turn = activeTurns.get(sessionId)
        activeTurns.delete(sessionId)
        finalizeTurn(sessionId, turn, snap, now, false)
      }
    }

    // P1-1: Auto-close ghost active turns missing from seenIds past grace period
    for (const [sessionId, turn] of Array.from(activeTurns.entries())) {
      if (seenIds.has(sessionId)) continue
      if (turn.missingSince === null || turn.missingSince === undefined) {
        turn.missingSince = now
      }
      if (now - turn.missingSince >= ghostGraceMs) {
        activeTurns.delete(sessionId)
        const snap = snapshots.get(sessionId) || null
        if (snap) snap.status = 'idle'
        finalizeTurn(sessionId, turn, snap, now, true)
      }
    }

    if (!mainSessionId && fallbackMainId) {
      mainSessionId = fallbackMainId
    }

    // P1-1: Evict expired/overflow entries from snapshots & lastTurnBySession
    const protectedSnapKeys = new Set(activeTurns.keys())
    if (mainSessionId) protectedSnapKeys.add(mainSessionId)
    pruneMapByTtlAndCap(snapshots, maxSnapshots, snapshotTtlMs, now, s => s?.lastSeenAt || s?.updatedAt || 0, protectedSnapKeys)

    const protectedTurnKeys = new Set(['__main__'])
    if (mainSessionId) protectedTurnKeys.add(mainSessionId)
    pruneMapByTtlAndCap(lastTurnBySession, maxLastTurns, snapshotTtlMs, now, r => r?.ts || 0, protectedTurnKeys)

    if (activeTurns.size > 0 || pendingSends.size > 0) {
      let youngestMs = Infinity
      for (const turn of activeTurns.values()) {
        youngestMs = Math.min(youngestMs, Math.max(0, now - turn.t0))
      }
      for (const pending of pendingSends.values()) {
        youngestMs = Math.min(youngestMs, Math.max(0, now - pending.t0))
      }
      schedulePoll(youngestMs < 15_000 ? 600 : 1200)
    } else {
      clearPoll()
    }
  }

  async function pollNow() {
    if (closed || polling) return
    polling = true
    try {
      const result = await fetchRaw()
      lastFetchAt = Date.now()
      if (Array.isArray(result?.rawList)) {
        ingestRawSessions(result.rawList, lastFetchAt)
      }
    } finally {
      polling = false
    }
  }

  function resolveSessionIdFromRoute(route) {
    if (typeof route !== 'string') return null
    const pathname = route.split('?')[0].split('#')[0]
    if (pathname === '/' || pathname === '/a') {
      return mainSessionId || '__main__'
    }
    const sm = pathname.match(/^\/s\/[^/]+\/([^/]+)/)
    if (sm) {
      try {
        return decodeURIComponent(sm[1])
      } catch {
        return sm[1]
      }
    }
    const pm = pathname.match(/^\/persona\/([^/]+)/)
    if (pm) {
      try {
        return decodeURIComponent(pm[1])
      } catch {
        return pm[1]
      }
    }
    return null
  }

  async function getRouteTelemetry(route) {
    const now = Date.now()
    if (now - lastFetchAt > 1200 || snapshots.size === 0) {
      await pollNow()
    }
    const resolvedId = resolveSessionIdFromRoute(route)
    if (!resolvedId) {
      return { ok: true, hasSession: false }
    }
    const snap = resolvedId === '__main__'
      ? (mainSessionId ? snapshots.get(mainSessionId) : null)
      : snapshots.get(resolvedId)
    const lastRec = lastTurnBySession.get(resolvedId) || (resolvedId === mainSessionId ? lastTurnBySession.get('__main__') : null) || null

    if (!snap) {
      if (lastRec) {
        return {
          ok: true,
          hasSession: true,
          sessionId: lastRec.sessionId,
          source: lastRec.source,
          title: lastRec.title,
          model: lastRec.model,
          status: 'idle',
          outputTokens: lastRec.outputTokens || 0,
          contextTokens: lastRec.contextTokens || 0,
          contextWindow: lastRec.contextWindow || 0,
          contextPercent: lastRec.contextPercent ?? null,
          contextBreakdown: null,
          turn: {
            live: false,
            ttftMs: lastRec.ttftMs ?? null,
            totalMs: lastRec.totalMs ?? null,
            deltaTokens: lastRec.deltaTokens ?? 0,
            tokPerSec: lastRec.tokPerSec ?? null,
            ts: lastRec.ts ?? null,
          },
        }
      }
      return { ok: true, hasSession: false }
    }

    const active = activeTurns.get(snap.sessionId) || null
    let turn = null
    if (active) {
      const elapsedMs = Math.max(0, Date.now() - active.t0)
      const deltaTokens = Math.max(0, snap.outputTokens - active.startTokens)
      const decodeMs = active.t1 !== null ? Math.max(1, Date.now() - active.t1) : Math.max(1, elapsedMs)
      const tokPerSec = deltaTokens > 0 ? Number((deltaTokens / (decodeMs / 1000)).toFixed(1)) : null
      turn = {
        live: true,
        elapsedMs,
        ttftMs: active.ttftMs,
        deltaTokens,
        tokPerSec,
        totalMs: null,
        ts: active.t0,
      }
    } else if (lastRec) {
      turn = {
        live: false,
        elapsedMs: null,
        ttftMs: lastRec.ttftMs ?? null,
        deltaTokens: lastRec.deltaTokens ?? 0,
        tokPerSec: lastRec.tokPerSec ?? null,
        totalMs: lastRec.totalMs ?? null,
        ts: lastRec.ts ?? null,
      }
    }

    return {
      ok: true,
      hasSession: true,
      sessionId: snap.sessionId,
      source: snap.source,
      title: snap.title,
      model: snap.model,
      status: snap.status,
      outputTokens: snap.outputTokens,
      contextTokens: snap.contextTokens,
      contextWindow: snap.contextWindow,
      contextPercent: snap.contextPercent,
      contextBreakdown: snap.contextBreakdown,
      turn,
    }
  }

  function getKnownCwds() {
    const cwds = new Set()
    for (const snap of snapshots.values()) {
      if (snap?.cwd && path.isAbsolute(snap.cwd)) {
        cwds.add(snap.cwd)
      }
    }
    return Array.from(cwds)
  }

  function hasKnownSession(sessionId, machineId = '', isAssistant = false) {
    if (!sessionId) return false
    const snap = snapshots.get(sessionId)
    if (!snap) return false
    if (Boolean(snap.assistant) !== Boolean(isAssistant)) return false
    if (!isAssistant && machineId && snap.machineId !== machineId) return false
    return true
  }

  void loadPersistedHistory()

  return {
    noteSend,
    ingestRawSessions,
    getRouteTelemetry,
    getKnownCwds,
    hasKnownSession,
    pollNow,
    flushPersisted: () => persistChain,
    getStats: () => ({
      snapshotsSize: snapshots.size,
      activeTurnsSize: activeTurns.size,
      lastTurnsSize: lastTurnBySession.size,
      hasPollTimer: pollTimer !== null,
    }),
    close: () => {
      closed = true
      clearPoll()
    },
  }
}

async function fetchRawPersonaSessions() {
  const cfg = await readLocalPersonaConfig()
  if (cfg.remoteBlocked) return { rawList: [], authenticated: false, error: 'remote-upstream-blocked' }
  if (cfg.token === null) return { rawList: [], authenticated: false }
  try {
    const response = await fetch(`${cfg.baseUrl}/api/v1/sessions`, {
      headers: { authorization: `Bearer ${cfg.token}`, accept: 'application/json' },
      signal: AbortSignal.timeout(4_000),
    })
    if (!response.ok) return { rawList: [], authenticated: true, error: `http-${response.status}` }
    const data = await response.json()
    const rawList = Array.isArray(data?.sessions) ? data.sessions : []
    return { rawList, authenticated: true }
  } catch (err) {
    return { rawList: [], authenticated: true, error: err?.name === 'TimeoutError' ? 'timeout' : 'offline' }
  }
}

function normalizeExternalItem(item, archived = false) {
  const rawTitle = typeof item?.title === 'string' ? item.title.trim() : ''
  const isAssistant = item?.assistant === true
  let source = classifySidebarSource(item)
  if (source === null && isAssistant) {
    const sid = String(item?.session_id ?? '').toLowerCase()
    if (sid.startsWith('agy-') || sid.startsWith('desktop-agy-')) source = 'agy'
    else source = 'codex'
  }
  if (source === null) return null
  const machineId = typeof item?.machine_id === 'string' && item.machine_id ? item.machine_id : DEFAULT_MACHINE_ID
  const sessionId = typeof item?.session_id === 'string' ? item.session_id : ''
  if (!sessionId) return null
  const cwd = typeof item?.workspace_cwd === 'string' && item.workspace_cwd
    ? item.workspace_cwd
    : (typeof item?.cwd === 'string' ? item.cwd : '')
  const updatedMs = Date.parse(item?.updated_at ?? item?.seen_at ?? '') || 0
  const route = isAssistant
    ? `/persona/${encodeURIComponent(sessionId)}`
    : `/s/${encodeURIComponent(machineId)}/${encodeURIComponent(sessionId)}`
  return {
    id: sessionId,
    machineId,
    source,
    assistant: isAssistant,
    title: rawTitle || sessionId.slice(0, 20),
    cwd,
    workspace: workspaceNameFromCwd(cwd),
    status: typeof item?.status === 'string' ? item.status : 'idle',
    updatedAt: updatedMs,
    route,
    archived: Boolean(archived || item?.archived === true),
    canArchive: true,
  }
}

async function fetchArchivedPersonaSessions(cfg) {
  const headers = { authorization: `Bearer ${cfg.token}`, accept: 'application/json' }
  const [agentRes, assistantRes] = await Promise.allSettled([
    fetch(`${cfg.baseUrl}/api/v1/sessions/archived`, {
      headers,
      signal: AbortSignal.timeout(4_000),
    }).then(r => (r.ok ? r.json() : null)),
    fetch(`${cfg.baseUrl}/api/v1/assistant?archived=1`, {
      headers,
      signal: AbortSignal.timeout(4_000),
    }).then(r => (r.ok ? r.json() : null)),
  ])
  const out = []
  const seen = new Set()
  if (agentRes.status === 'fulfilled' && Array.isArray(agentRes.value?.sessions)) {
    for (const s of agentRes.value.sessions) {
      if (s?.session_id && !seen.has(s.session_id)) {
        seen.add(s.session_id)
        out.push(s)
      }
    }
  }
  if (assistantRes.status === 'fulfilled' && Array.isArray(assistantRes.value?.conversations)) {
    for (const c of assistantRes.value.conversations) {
      if (c?.archived === true && c?.session_id && !seen.has(c.session_id)) {
        seen.add(c.session_id)
        out.push({ ...c, assistant: true, archived: true })
      }
    }
  }
  return out
}

async function readExternalSessions(tracker = null, options = {}) {
  const includeArchived = options.includeArchived === true
  const cfg = await readLocalPersonaConfig()
  if (cfg.remoteBlocked) {
    return {
      sessions: [],
      archivedSessions: [],
      archivedLoaded: includeArchived,
      authenticated: false,
      online: false,
      error: 'remote-upstream-blocked',
      baseUrl: cfg.baseUrl,
      machineId: DEFAULT_MACHINE_ID,
    }
  }
  if (cfg.token === null) {
    return {
      sessions: [],
      archivedSessions: [],
      archivedLoaded: includeArchived,
      authenticated: false,
      online: false,
      error: 'unauthenticated',
      baseUrl: cfg.baseUrl,
      machineId: DEFAULT_MACHINE_ID,
    }
  }
  const fetched = await fetchRawPersonaSessions()
  if (fetched.error) {
    return {
      sessions: [],
      archivedSessions: [],
      archivedLoaded: includeArchived,
      authenticated: true,
      online: false,
      error: fetched.error,
      baseUrl: cfg.baseUrl,
      machineId: DEFAULT_MACHINE_ID,
    }
  }
  const rawList = fetched.rawList
  if (tracker) tracker.ingestRawSessions(rawList)
  const sessions = []
  let mainWorking = false
  for (const item of rawList) {
    const rawTitle = typeof item?.title === 'string' ? item.title.trim() : ''
    if (item?.assistant === true && rawTitle === 'Persona') {
      if (item?.status === 'working') mainWorking = true
      continue
    }
    if (item?.archived === true) continue
    const norm = normalizeExternalItem(item, false)
    if (norm) sessions.push(norm)
  }
  const archivedSessions = []
  if (includeArchived) {
    const rawArchived = await fetchArchivedPersonaSessions(cfg)
    for (const item of rawArchived) {
      const norm = normalizeExternalItem(item, true)
      if (norm) archivedSessions.push(norm)
    }
    archivedSessions.sort((a, b) => b.updatedAt - a.updatedAt)
  }
  sessions.sort((a, b) => b.updatedAt - a.updatedAt)
  return {
    sessions,
    archivedSessions,
    archivedLoaded: includeArchived,
    mainWorking,
    authenticated: true,
    online: true,
    baseUrl: cfg.baseUrl,
    machineId: DEFAULT_MACHINE_ID,
  }
}

function matchSessionIdentity(item, machineId, sessionId, isAssistant) {
  const itemSessionId = typeof item?.session_id === 'string' ? item.session_id : (typeof item?.id === 'string' ? item.id : '')
  if (!itemSessionId || itemSessionId !== sessionId) return false
  const itemAssistant = item?.assistant === true
  if (itemAssistant !== Boolean(isAssistant)) return false
  if (!isAssistant) {
    const itemMachineId = typeof item?.machine_id === 'string' && item.machine_id
      ? item.machine_id
      : (typeof item?.machineId === 'string' && item.machineId ? item.machineId : DEFAULT_MACHINE_ID)
    if (itemMachineId !== machineId) return false
  }
  return true
}

export async function togglePersonaArchive(machineId, sessionId, archived, isAssistant = false, options = {}) {
  const cfg = options.config || await readLocalPersonaConfig()
  if (cfg.remoteBlocked) return { ok: false, status: 403, error: '已阻止非本机 Persona 上游地址' }
  if (cfg.token === null) return { ok: false, status: 401, error: 'Persona 未登录' }
  const effectiveMachineId = machineId || DEFAULT_MACHINE_ID
  if (!sessionId || (!isAssistant && !effectiveMachineId)) return { ok: false, status: 400, error: '缺少会话标识' }

  // 在服务端核验目标会话存在于当前可见/已知会话列表中
  const tracker = options.tracker || null
  let verified = false
  if (archived && tracker?.hasKnownSession?.(sessionId, effectiveMachineId, isAssistant)) {
    verified = true
  } else {
    const fetchActive = options.fetchActive || fetchRawPersonaSessions
    const fetchArchived = options.fetchArchived || fetchArchivedPersonaSessions
    if (archived) {
      const activeRes = await fetchActive()
      const rawList = Array.isArray(activeRes?.rawList) ? activeRes.rawList : []
      if (tracker && rawList.length > 0) tracker.ingestRawSessions(rawList)
      verified = rawList.some(item => item?.archived !== true && matchSessionIdentity(item, effectiveMachineId, sessionId, isAssistant))
    } else {
      const archivedList = await fetchArchived(cfg)
      verified = Array.isArray(archivedList) && archivedList.some(item => matchSessionIdentity(item, effectiveMachineId, sessionId, isAssistant))
    }
  }
  if (!verified) {
    return { ok: false, status: 404, error: '目标会话不存在或不在当前可见会话列表中' }
  }

  const action = archived ? 'archive' : 'unarchive'
  const url = isAssistant
    ? `${cfg.baseUrl}/api/v1/assistant/conversations/${encodeURIComponent(sessionId)}/${action}`
    : `${cfg.baseUrl}/api/v1/sessions/${encodeURIComponent(effectiveMachineId)}/${encodeURIComponent(sessionId)}/${action}`
  const fetchImpl = options.fetchImpl || fetch
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${cfg.token}`,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: '{}',
      signal: AbortSignal.timeout(5_000),
    })
    if (res.status === 409) {
      return { ok: false, status: 409, error: '会话正在运行，暂无法归档' }
    }
    if (!res.ok) {
      return { ok: false, status: res.status, error: `Persona 返回 HTTP ${res.status}` }
    }
    return { ok: true, status: 200 }
  } catch (err) {
    return { ok: false, status: 502, error: err?.name === 'TimeoutError' ? 'Persona 响应超时' : '无法连接 Persona' }
  }
}

function localDateKey(ms) {
  const d = new Date(ms)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function startOfLocalDay(ms) {
  const d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

function percentile(sortedNums, p) {
  if (!sortedNums || sortedNums.length === 0) return null
  const idx = Math.min(sortedNums.length - 1, Math.max(0, Math.ceil((p / 100) * sortedNums.length) - 1))
  return Math.round(sortedNums[idx])
}

const telemetryParseCache = new Map()
const ledgerParseCache = new Map()

export function clearAnalyticsCache() {
  telemetryParseCache.clear()
  ledgerParseCache.clear()
}

function setBoundedCache(cache, key, value) {
  if (cache.size >= MAX_PARSE_CACHE_ENTRIES && !cache.has(key)) {
    const firstKey = cache.keys().next().value
    if (firstKey !== undefined) cache.delete(firstKey)
  }
  cache.set(key, value)
}

async function readCachedTelemetryRecords(telemetryFile, statImpl, readFileImpl) {
  try {
    const info = await statImpl(telemetryFile)
    const cached = telemetryParseCache.get(telemetryFile)
    if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
      return cached.records
    }
    const raw = await readFileImpl(telemetryFile, 'utf8')
    const lines = raw.trim().split('\n')
    const records = []
    for (const line of lines) {
      if (!line.trim()) continue
      try {
        const rec = JSON.parse(line)
        if (rec && typeof rec === 'object') records.push(rec)
      } catch {}
    }
    setBoundedCache(telemetryParseCache, telemetryFile, {
      mtimeMs: info.mtimeMs,
      size: info.size,
      records,
    })
    return records
  } catch {
    telemetryParseCache.delete(telemetryFile)
    return []
  }
}

async function readCachedLedger(ledgerFile, statImpl, readFileImpl) {
  try {
    const info = await statImpl(ledgerFile)
    const cached = ledgerParseCache.get(ledgerFile)
    if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
      return cached.ledger
    }
    const rawLedger = await readFileImpl(ledgerFile, 'utf8')
    const ledger = JSON.parse(rawLedger)
    setBoundedCache(ledgerParseCache, ledgerFile, {
      mtimeMs: info.mtimeMs,
      size: info.size,
      ledger,
    })
    return ledger
  } catch {
    ledgerParseCache.delete(ledgerFile)
    return null
  }
}

export async function buildCrossEngineAnalytics(range = '7d', options = {}) {
  const telemetryFile = options.telemetryFile || TELEMETRY_FILE
  const ledgerFile = options.ledgerFile || DSH_LEDGER_FILE
  const statImpl = options.statImpl || stat
  const readFileImpl = options.readFileImpl || readFile
  const now = typeof options.now === 'number' ? options.now : Date.now()
  const normalizedRange = ['today', '7d', '30d', 'all'].includes(range) ? range : '7d'

  let cutoffMs = 0
  let cutoffDate = ''
  if (normalizedRange === 'today') {
    cutoffMs = startOfLocalDay(now)
    cutoffDate = localDateKey(cutoffMs)
  } else if (normalizedRange === '7d') {
    cutoffMs = startOfLocalDay(now - 6 * 86_400_000)
    cutoffDate = localDateKey(cutoffMs)
  } else if (normalizedRange === '30d') {
    cutoffMs = startOfLocalDay(now - 29 * 86_400_000)
    cutoffDate = localDateKey(cutoffMs)
  }

  const bySource = {
    dsh: { turns: 0, outputTokens: 0, inputTokens: 0, cacheReadTokens: 0 },
    agy: { turns: 0, outputTokens: 0, inputTokens: 0, cacheReadTokens: 0 },
    codex: { turns: 0, outputTokens: 0, inputTokens: 0, cacheReadTokens: 0 },
    claude: { turns: 0, outputTokens: 0, inputTokens: 0, cacheReadTokens: 0 },
    persona: { turns: 0, outputTokens: 0, inputTokens: 0, cacheReadTokens: 0 },
  }
  const dailyMap = new Map()
  const ensureDay = (date) => {
    let row = dailyMap.get(date)
    if (!row) {
      row = {
        date,
        dshTokens: 0,
        agyTokens: 0,
        codexTokens: 0,
        claudeTokens: 0,
        personaTokens: 0,
        totalTokens: 0,
        totalTurns: 0,
      }
      dailyMap.set(date, row)
    }
    return row
  }

  const modelMap = new Map()
  const ensureModel = (source, model) => {
    const key = `${source}::${model}`
    let entry = modelMap.get(key)
    if (!entry) {
      entry = {
        source,
        model,
        turns: 0,
        ttfts: [],
        tokPerSecs: [],
        totalOutputTokens: 0,
        totalMsSum: 0,
        ctxPcts: [],
      }
      modelMap.set(key, entry)
    }
    return entry
  }

  const allTtfts = []
  const allTokPerSecs = []
  const recentTurns = []

  // 1. Read Persona/AGY/Codex/Claude telemetry JSONL (cached by mtimeMs + size)
  const telemetryRecords = await readCachedTelemetryRecords(telemetryFile, statImpl, readFileImpl)
  for (const rec of telemetryRecords) {
    const ts = Number(rec?.ts) || 0
    if (cutoffMs > 0 && ts < cutoffMs) continue
    const src = ['agy', 'codex', 'claude', 'persona'].includes(rec?.source) ? rec.source : 'persona'
    const model = typeof rec?.model === 'string' && rec.model.trim() ? rec.model.trim() : src.toUpperCase()
    const deltaTokens = toPositiveInt(rec?.deltaTokens)
    const totalMs = toPositiveInt(rec?.totalMs)
    const ttftMs = typeof rec?.ttftMs === 'number' && Number.isFinite(rec.ttftMs) && rec.ttftMs >= 0 ? rec.ttftMs : null
    const tokPerSec = typeof rec?.tokPerSec === 'number' && Number.isFinite(rec.tokPerSec) && rec.tokPerSec > 0 ? rec.tokPerSec : null
    const ctxPct = typeof rec?.contextPercent === 'number' && Number.isFinite(rec.contextPercent) ? rec.contextPercent : null

    bySource[src].turns += 1
    bySource[src].outputTokens += deltaTokens

    const m = ensureModel(src, model)
    m.turns += 1
    m.totalOutputTokens += deltaTokens
    m.totalMsSum += totalMs
    if (ttftMs !== null) {
      m.ttfts.push(ttftMs)
      allTtfts.push(ttftMs)
    }
    if (tokPerSec !== null) {
      m.tokPerSecs.push(tokPerSec)
      allTokPerSecs.push(tokPerSec)
    }
    if (ctxPct !== null) m.ctxPcts.push(ctxPct)

    if (ts > 0) {
      const day = ensureDay(localDateKey(ts))
      day.totalTurns += 1
      day.totalTokens += deltaTokens
      if (src === 'agy') day.agyTokens += deltaTokens
      else if (src === 'codex') day.codexTokens += deltaTokens
      else if (src === 'claude') day.claudeTokens += deltaTokens
      else day.personaTokens += deltaTokens
    }

    recentTurns.push({
      ts,
      source: src,
      title: typeof rec?.title === 'string' ? rec.title : '',
      model,
      ttftMs,
      tokPerSec,
      totalMs,
      deltaTokens,
      contextPercent: ctxPct,
    })
  }

  // 2. Read DSH native ledger.json (cached by mtimeMs + size)
  const ledger = await readCachedLedger(ledgerFile, statImpl, readFileImpl)
  if (ledger && typeof ledger === 'object') {
    const sessionsObj = ledger?.sessions && typeof ledger.sessions === 'object' ? ledger.sessions : {}
    let dshTurns = 0
    let dshOutput = 0
    let dshInput = 0
    let dshCacheRead = 0
    let dshActiveMs = 0
    for (const sess of Object.values(sessionsObj)) {
      if (!sess || typeof sess !== 'object') continue
      const days = sess.days && typeof sess.days === 'object' ? sess.days : {}
      for (const [dateStr, dayData] of Object.entries(days)) {
        if (cutoffDate && dateStr < cutoffDate) continue
        const turns = toPositiveInt(dayData?.turns)
        const outTok = toPositiveInt(dayData?.tokens?.output)
        const inTok = toPositiveInt(dayData?.tokens?.input)
        const cacheTok = toPositiveInt(dayData?.tokens?.cacheRead)
        const activeMs = toPositiveInt(dayData?.activeMs)
        if (turns === 0 && outTok === 0) continue
        dshTurns += turns
        dshOutput += outTok
        dshInput += inTok
        dshCacheRead += cacheTok
        dshActiveMs += activeMs

        const day = ensureDay(dateStr)
        day.totalTurns += turns
        day.dshTokens += outTok
        day.totalTokens += outTok
      }
    }
    if (dshTurns > 0 || dshOutput > 0) {
      bySource.dsh.turns += dshTurns
      bySource.dsh.outputTokens += dshOutput
      bySource.dsh.inputTokens += dshInput
      bySource.dsh.cacheReadTokens += dshCacheRead
      const dshModel = ensureModel('dsh', 'DeepSeek (DSH)')
      dshModel.turns += dshTurns
      dshModel.totalOutputTokens += dshOutput
      dshModel.totalMsSum += dshActiveMs
    }
  }

  const models = Array.from(modelMap.values())
    .map((m) => {
      const sortedTtfts = [...m.ttfts].sort((a, b) => a - b)
      const avgTtftMs = sortedTtfts.length > 0
        ? Math.round(sortedTtfts.reduce((acc, v) => acc + v, 0) / sortedTtfts.length)
        : null
      const p95TtftMs = percentile(sortedTtfts, 95)
      const avgTokPerSec = m.tokPerSecs.length > 0
        ? Number((m.tokPerSecs.reduce((acc, v) => acc + v, 0) / m.tokPerSecs.length).toFixed(1))
        : null
      const avgContextPercent = m.ctxPcts.length > 0
        ? Number((m.ctxPcts.reduce((acc, v) => acc + v, 0) / m.ctxPcts.length).toFixed(1))
        : null
      return {
        source: m.source,
        model: m.model,
        turns: m.turns,
        avgTtftMs,
        p95TtftMs,
        avgTokPerSec,
        totalOutputTokens: m.totalOutputTokens,
        avgContextPercent,
      }
    })
    .sort((a, b) => b.turns - a.turns || b.totalOutputTokens - a.totalOutputTokens)

  const sortedAllTtft = [...allTtfts].sort((a, b) => a - b)
  const totalTurns =
    bySource.dsh.turns +
    bySource.agy.turns +
    bySource.codex.turns +
    bySource.claude.turns +
    bySource.persona.turns
  const totalOutputTokens =
    bySource.dsh.outputTokens +
    bySource.agy.outputTokens +
    bySource.codex.outputTokens +
    bySource.claude.outputTokens +
    bySource.persona.outputTokens

  const daily = Array.from(dailyMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))

  recentTurns.sort((a, b) => b.ts - a.ts)

  return {
    ok: true,
    range: normalizedRange,
    generatedAt: now,
    summary: {
      totalTurns,
      totalOutputTokens,
      avgTtftMs: sortedAllTtft.length > 0 ? Math.round(sortedAllTtft.reduce((a, b) => a + b, 0) / sortedAllTtft.length) : null,
      p95TtftMs: percentile(sortedAllTtft, 95),
      avgTokPerSec: allTokPerSecs.length > 0 ? Number((allTokPerSecs.reduce((a, b) => a + b, 0) / allTokPerSecs.length).toFixed(1)) : null,
      bySource,
    },
    models,
    daily,
    recentTurns: recentTurns.slice(0, 20),
  }
}

function isAllowedProxyHost(hostHeader, listenPort) {
  if (typeof hostHeader !== 'string' || !listenPort) return false
  const normalized = hostHeader.trim().toLowerCase()
  return (
    normalized === `127.0.0.1:${listenPort}` ||
    normalized === `localhost:${listenPort}` ||
    normalized === `[::1]:${listenPort}`
  )
}

function isAllowedUpgradeOrigin(originHeader, listenPort, allowedParentOrigins) {
  const origin = normalizeHttpOrigin(originHeader)
  if (!origin || !listenPort) return false
  if (
    origin === `http://127.0.0.1:${listenPort}` ||
    origin === `http://localhost:${listenPort}` ||
    origin === `http://[::1]:${listenPort}`
  ) {
    return true
  }
  return allowedParentOrigins.has(origin)
}

function buildFrameAncestorsCsp(existingCsp, allowedParentOrigins) {
  const ancestors = ["'self'", ...Array.from(allowedParentOrigins)].join(' ')
  const directive = `frame-ancestors ${ancestors}`
  if (typeof existingCsp !== 'string' || !existingCsp.trim()) {
    return directive
  }
  if (/frame-ancestors\b/i.test(existingCsp)) {
    return existingCsp.replace(/frame-ancestors[^;]*/i, directive)
  }
  return `${existingCsp.trim().replace(/;+$/, '')}; ${directive}`
}

export function startGlassProxy(tracker = null, options = {}) {
  const readConfig = options.readConfig || readLocalPersonaConfig
  const maxHtmlBytes = typeof options.maxHtmlBytes === 'number' && options.maxHtmlBytes > 0
    ? options.maxHtmlBytes
    : DEFAULT_MAX_PROXY_HTML_BYTES
  const httpTimeoutMs = typeof options.httpTimeoutMs === 'number' && options.httpTimeoutMs > 0
    ? options.httpTimeoutMs
    : DEFAULT_PROXY_HTTP_TIMEOUT_MS
  const wsConnectTimeoutMs = typeof options.wsConnectTimeoutMs === 'number' && options.wsConnectTimeoutMs > 0
    ? options.wsConnectTimeoutMs
    : DEFAULT_PROXY_WS_CONNECT_TIMEOUT_MS
  const wsIdleTimeoutMs = typeof options.wsIdleTimeoutMs === 'number' && options.wsIdleTimeoutMs > 0
    ? options.wsIdleTimeoutMs
    : DEFAULT_PROXY_WS_IDLE_TIMEOUT_MS
  const env = options.env || process.env
  const envPort = Number(env?.DSH_PERSONA_PROXY_PORT)
  const preferredPort = typeof options.preferredPort === 'number' && Number.isInteger(options.preferredPort) && options.preferredPort >= 0
    ? options.preferredPort
    : (Number.isInteger(envPort) && envPort > 0 && envPort <= 65535 ? envPort : DEFAULT_PROXY_PORT)
  const maxPort = typeof options.maxPort === 'number' && Number.isInteger(options.maxPort) && options.maxPort >= preferredPort
    ? options.maxPort
    : (preferredPort === DEFAULT_PROXY_PORT ? DEFAULT_PROXY_PORT_MAX : Math.min(65535, preferredPort + 19))

  const allowedParentOrigins = new Set()
  const activeUpgradeSockets = new Set()
  let lastParentOrigin = ''
  if (Array.isArray(options.parentOrigins)) {
    for (const origin of options.parentOrigins) {
      const norm = normalizeHttpOrigin(origin)
      if (norm) {
        allowedParentOrigins.add(norm)
        lastParentOrigin = norm
      }
    }
  }

  let port = null

  function registerParentOrigin(origin) {
    const norm = normalizeHttpOrigin(origin)
    if (!norm) return ''
    allowedParentOrigins.add(norm)
    lastParentOrigin = norm
    return norm
  }

  function resolveParentOriginForRequest(req) {
    const refOrigin = normalizeHttpOrigin(req.headers.referer || req.headers.origin || '')
    if (refOrigin && allowedParentOrigins.has(refOrigin)) {
      return refOrigin
    }
    return lastParentOrigin || Array.from(allowedParentOrigins)[0] || ''
  }

  function buildPassthroughHeaders(upstreamHeaders, extraHeaders = null) {
    const outHeaders = { ...upstreamHeaders }
    delete outHeaders['x-frame-options']
    outHeaders['content-security-policy'] = buildFrameAncestorsCsp(
      upstreamHeaders['content-security-policy'],
      allowedParentOrigins,
    )
    if (extraHeaders) Object.assign(outHeaders, extraHeaders)
    return outHeaders
  }

  const server = http.createServer(async (req, res) => {
    if (!isAllowedProxyHost(req.headers.host, port)) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
      res.end('Forbidden host')
      return
    }
    if (tracker) {
      const sendTarget = extractSendTarget(req.method, req.url)
      if (sendTarget) tracker.noteSend(sendTarget)
    }
    const cfg = await readConfig()
    if (cfg.remoteBlocked) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
      res.end('Remote Persona upstream is disabled')
      return
    }

    const upstreamHostHeader = formatHostHeader(cfg.host, cfg.port, cfg.protocol)
    const reqHeaders = { ...req.headers, host: upstreamHostHeader }
    delete reqHeaders.authorization
    if (cfg.token) {
      reqHeaders.authorization = `Bearer ${cfg.token}`
    }
    const accept = String(req.headers.accept ?? '')
    const isHtmlCandidate = req.method === 'GET' && accept.includes('text/html')
    if (isHtmlCandidate) {
      delete reqHeaders['accept-encoding']
      delete reqHeaders['if-modified-since']
      delete reqHeaders['if-none-match']
    }

    const requestFn = cfg.protocol === 'https:' ? https.request : http.request
    const reqOptions = {
      hostname: cfg.host,
      port: cfg.port,
      method: req.method,
      path: req.url,
      headers: reqHeaders,
    }
    if (cfg.protocol === 'https:' && options.tlsOptions) {
      Object.assign(reqOptions, options.tlsOptions)
    }

    let upstreamRes = null
    let settled = false
    const cleanupUpstream = () => {
      if (settled) return
      settled = true
      if (upstreamRes && !upstreamRes.destroyed) upstreamRes.destroy()
      if (!proxyReq.destroyed) proxyReq.destroy()
    }

    const proxyReq = requestFn(
      reqOptions,
      (proxyRes) => {
        upstreamRes = proxyRes
        const contentType = String(proxyRes.headers['content-type'] ?? '')
        const contentEncoding = String(proxyRes.headers['content-encoding'] ?? '').trim().toLowerCase()
        const declaredLen = Number(proxyRes.headers['content-length'] ?? '')
        const isHtml = isHtmlCandidate && contentType.includes('text/html')

        proxyRes.on('error', () => {
          if (!res.headersSent) {
            res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' })
            res.end(`Persona upstream response error (${upstreamHostHeader})`)
          } else if (!res.destroyed) {
            res.destroy()
          }
          cleanupUpstream()
        })

        if (!isHtml) {
          res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers)
          proxyRes.pipe(res)
          return
        }

        // Skip injection if upstream returned compressed content
        if (contentEncoding && contentEncoding !== 'identity') {
          res.writeHead(
            proxyRes.statusCode ?? 200,
            buildPassthroughHeaders(proxyRes.headers, { 'x-dsh-proxy-inject': 'skipped-encoding' }),
          )
          proxyRes.pipe(res)
          return
        }

        // Skip buffering & injection if declared length exceeds maxHtmlBytes
        if (Number.isFinite(declaredLen) && declaredLen > maxHtmlBytes) {
          res.writeHead(
            proxyRes.statusCode ?? 200,
            buildPassthroughHeaders(proxyRes.headers, { 'x-dsh-proxy-inject': 'skipped-size-limit' }),
          )
          proxyRes.pipe(res)
          return
        }

        const chunks = []
        let bufferedBytes = 0
        let passthrough = false

        proxyRes.on('data', (chunk) => {
          if (passthrough) {
            if (!res.writableEnded && !res.destroyed) res.write(chunk)
            return
          }
          bufferedBytes += chunk.length
          if (bufferedBytes > maxHtmlBytes) {
            passthrough = true
            if (!res.headersSent) {
              const outHeaders = buildPassthroughHeaders(proxyRes.headers, {
                'x-dsh-proxy-inject': 'skipped-size-limit',
              })
              res.writeHead(proxyRes.statusCode ?? 200, outHeaders)
            }
            for (const prevChunk of chunks) {
              if (!res.writableEnded && !res.destroyed) res.write(prevChunk)
            }
            chunks.length = 0
            if (!res.writableEnded && !res.destroyed) res.write(chunk)
            return
          }
          chunks.push(chunk)
        })

        proxyRes.on('end', () => {
          if (res.writableEnded || res.destroyed) return
          if (passthrough) {
            res.end()
            return
          }
          const parentOrigin = resolveParentOriginForRequest(req)
          const darkBootScript = buildDarkBootScript(parentOrigin)
          let html = Buffer.concat(chunks).toString('utf8')
          html = html.replace(
            /<meta\s+name="color-scheme"\s+content="[^"]*"\s*\/?>/i,
            '<meta name="color-scheme" content="dark" />',
          )
          if (html.includes('<head>')) {
            html = html.replace('<head>', `<head>\n${darkBootScript}`)
          }
          if (html.includes('</head>')) {
            html = html.replace('</head>', `${GLASS_THEME_INJECT}\n</head>`)
          } else {
            html = `${darkBootScript}\n${GLASS_THEME_INJECT}\n${html}`
          }
          const body = Buffer.from(html, 'utf8')
          const outHeaders = { ...proxyRes.headers }
          delete outHeaders['content-encoding']
          delete outHeaders['content-length']
          delete outHeaders['transfer-encoding']
          delete outHeaders['x-frame-options']
          delete outHeaders['etag']
          delete outHeaders['last-modified']
          outHeaders['content-security-policy'] = buildFrameAncestorsCsp(
            proxyRes.headers['content-security-policy'],
            allowedParentOrigins,
          )
          outHeaders['cache-control'] = 'no-store'
          outHeaders['content-length'] = String(body.length)
          res.writeHead(proxyRes.statusCode ?? 200, outHeaders)
          res.end(body)
        })
      },
    )

    proxyReq.setTimeout(httpTimeoutMs, () => {
      if (!res.headersSent) {
        res.writeHead(504, { 'content-type': 'text/plain; charset=utf-8' })
        res.end(`Persona upstream timeout (${upstreamHostHeader})`)
      }
      cleanupUpstream()
    })

    proxyReq.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' })
      }
      if (!res.writableEnded && !res.destroyed) {
        res.end(`Persona service is offline (${upstreamHostHeader})`)
      }
      cleanupUpstream()
    })

    req.on('aborted', cleanupUpstream)
    req.on('error', cleanupUpstream)
    res.on('close', () => {
      if (!res.writableEnded) cleanupUpstream()
    })

    req.pipe(proxyReq)
  })

  server.requestTimeout = httpTimeoutMs
  server.headersTimeout = Math.min(httpTimeoutMs, 15_000)

  server.on('upgrade', async (req, socket, head) => {
    if (
      !isAllowedProxyHost(req.headers.host, port) ||
      !isAllowedUpgradeOrigin(req.headers.origin, port, allowedParentOrigins)
    ) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      socket.destroy()
      return
    }
    const cfg = await readConfig()
    if (cfg.remoteBlocked) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      socket.destroy()
      return
    }
    activeUpgradeSockets.add(socket)
    const upstreamHostHeader = formatHostHeader(cfg.host, cfg.port, cfg.protocol)
    let upstream = null
    const destroyBoth = () => {
      activeUpgradeSockets.delete(socket)
      if (upstream) activeUpgradeSockets.delete(upstream)
      if (!socket.destroyed) socket.destroy()
      if (upstream && !upstream.destroyed) upstream.destroy()
    }
    const onConnect = () => {
      upstream.setTimeout(wsIdleTimeoutMs)
      socket.setTimeout(wsIdleTimeoutMs)
      const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`]
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const key = req.rawHeaders[i]
        const lower = key.toLowerCase()
        if (lower === 'authorization') continue
        const val = lower === 'host' ? upstreamHostHeader : req.rawHeaders[i + 1]
        lines.push(`${key}: ${val}`)
      }
      if (cfg.token) {
        lines.push(`Authorization: Bearer ${cfg.token}`)
      }
      lines.push('', '')
      upstream.write(lines.join('\r\n'))
      if (head && head.length > 0) upstream.write(head)
      upstream.pipe(socket)
      socket.pipe(upstream)
    }
    upstream = cfg.protocol === 'https:'
      ? tls.connect(
          {
            host: cfg.host,
            port: cfg.port,
            servername: net.isIP(cfg.host) ? undefined : cfg.host,
            ...(options.tlsOptions || {}),
          },
          onConnect,
        )
      : net.connect(cfg.port, cfg.host, onConnect)
    activeUpgradeSockets.add(upstream)
    upstream.setTimeout(wsConnectTimeoutMs)
    socket.setTimeout(wsConnectTimeoutMs)
    upstream.on('timeout', destroyBoth)
    socket.on('timeout', destroyBoth)
    upstream.on('error', destroyBoth)
    socket.on('error', destroyBoth)
    upstream.on('close', destroyBoth)
    socket.on('close', destroyBoth)
  })

  const ready = new Promise((resolve) => {
    const candidates = []
    if (preferredPort > 0) {
      for (let p = preferredPort; p <= maxPort; p++) {
        candidates.push(p)
      }
    }
    candidates.push(0)

    let idx = 0
    const tryListen = () => {
      if (idx >= candidates.length) {
        resolve(null)
        return
      }
      const candidate = candidates[idx++]
      const onError = (err) => {
        server.removeListener('listening', onListening)
        if ((err?.code === 'EADDRINUSE' || err?.code === 'EACCES') && idx < candidates.length) {
          tryListen()
          return
        }
        resolve(null)
      }
      const onListening = () => {
        server.removeListener('error', onError)
        const addr = server.address()
        port = typeof addr === 'object' && addr !== null ? addr.port : null
        resolve(port)
      }
      server.once('error', onError)
      server.once('listening', onListening)
      server.listen(candidate, '127.0.0.1')
    }
    tryListen()
  })

  return {
    getPort: async () => (port !== null ? port : ready),
    registerParentOrigin,
    close: () => {
      for (const s of activeUpgradeSockets) {
        try {
          s.destroy()
        } catch {}
      }
      activeUpgradeSockets.clear()
      try {
        server.closeAllConnections?.()
        server.close()
      } catch {}
    },
  }
}

const DEFAULT_CASE_INSENSITIVE = process.platform === 'darwin' || process.platform === 'win32'

function normalizePathForCompare(targetPath, caseInsensitive = DEFAULT_CASE_INSENSITIVE) {
  const resolved = path.resolve(targetPath)
  const trimmed = resolved.length > 1 ? resolved.replace(/[\\/]+$/, '') : resolved
  return caseInsensitive ? trimmed.toLowerCase() : trimmed
}

function getHomeVariants(homeDirOverride = null) {
  const base = homeDirOverride || homedir()
  const out = [path.resolve(base)]
  try {
    const real = realpathSync(base)
    if (real && !out.includes(real)) out.push(real)
  } catch {}
  return out
}

function isRootOrHomeDir(targetPath, options = {}) {
  const caseInsensitive = options.caseInsensitive ?? DEFAULT_CASE_INSENSITIVE
  const resolved = path.resolve(targetPath)
  if (path.parse(resolved).root === resolved) return true
  const targetNorm = normalizePathForCompare(resolved, caseInsensitive)
  for (const h of getHomeVariants(options.homeDir)) {
    if (targetNorm === normalizePathForCompare(h, caseInsensitive)) return true
  }
  return false
}

const SENSITIVE_HOME_DIRS = [
  ['.ssh'],
  ['.aws'],
  ['.gnupg'],
  ['.kube'],
  ['.claude'],
  ['.gemini'],
  ['.config', 'gcloud'],
  ['Library', 'Keychains'],
]
const SENSITIVE_HOME_FILES = [
  ['.persona', 'hub.json'],
  ['.dsh', '.credentials.yaml'],
  ['.dsh', '.env'],
  ['.npmrc'],
  ['.netrc'],
  ['.config', 'gh', 'hosts.yml'],
  ['.docker', 'config.json'],
  ['.git-credentials'],
  ['.codex', 'auth.json'],
  ['.zsh_history'],
  ['.bash_history'],
]
const SENSITIVE_BASENAME_RE = /^(?:\.env(?:\..+)?|\.envrc|\.zsh_history|\.bash_history|\.git-credentials|id_rsa(?:\.pub)?|id_ecdsa(?:\.pub)?|id_ed25519(?:\.pub)?|id_dsa(?:\.pub)?|.*\.pem|.*\.key|.*\.p12|.*\.pfx)$/i

export function isSensitivePath(targetPath, options = {}) {
  if (typeof targetPath !== 'string' || !targetPath) return true
  const caseInsensitive = options.caseInsensitive ?? DEFAULT_CASE_INSENSITIVE
  const resolved = path.resolve(targetPath)
  const normalized = normalizePathForCompare(resolved, caseInsensitive)
  const homes = getHomeVariants(options.homeDir)
  for (const h of homes) {
    for (const parts of SENSITIVE_HOME_FILES) {
      const exact = normalizePathForCompare(path.join(h, ...parts), caseInsensitive)
      if (normalized === exact) return true
    }
    for (const parts of SENSITIVE_HOME_DIRS) {
      const dir = normalizePathForCompare(path.join(h, ...parts), caseInsensitive)
      if (normalized === dir || normalized.startsWith(`${dir}${path.sep}`)) return true
    }
  }
  const base = path.basename(resolved)
  if (SENSITIVE_BASENAME_RE.test(base)) return true
  return false
}

function hasParentTraversal(rawRelPath) {
  if (typeof rawRelPath !== 'string') return true
  const segments = rawRelPath.split(/[\\/]+/)
  return segments.some(seg => seg === '..')
}

async function canonicalizePathForCheck(targetPath) {
  const resolved = path.resolve(targetPath)
  try {
    return await realpath(resolved)
  } catch {}
  const remainder = []
  let current = resolved
  while (true) {
    const parent = path.dirname(current)
    if (parent === current) {
      return resolved
    }
    remainder.unshift(path.basename(current))
    current = parent
    try {
      const realAncestor = await realpath(current)
      return path.join(realAncestor, ...remainder)
    } catch {}
  }
}

function isPathWithinAnyRoot(targetReal, allowedRoots, caseInsensitive = DEFAULT_CASE_INSENSITIVE) {
  if (!Array.isArray(allowedRoots) || allowedRoots.length === 0) return false
  const targetNorm = normalizePathForCompare(targetReal, caseInsensitive)
  for (const root of allowedRoots) {
    const rootNorm = normalizePathForCompare(root, caseInsensitive)
    if (targetNorm === rootNorm || targetNorm.startsWith(`${rootNorm}${path.sep}`)) {
      return true
    }
  }
  return false
}

export async function resolveAllowedRoots(rawRoots, options = {}) {
  const caseInsensitive = options.caseInsensitive ?? DEFAULT_CASE_INSENSITIVE
  const seen = new Set()
  const roots = []
  for (const candidate of rawRoots || []) {
    if (typeof candidate !== 'string' || !candidate.trim()) continue
    let expanded = candidate.trim()
    if (expanded.startsWith('~/') || expanded.startsWith('~\\')) {
      expanded = path.join(options.homeDir || homedir(), expanded.slice(2))
    }
    if (!path.isAbsolute(expanded)) continue
    let realRoot
    try {
      realRoot = await realpath(expanded)
    } catch {
      continue
    }
    if (isRootOrHomeDir(realRoot, options)) continue
    if (isSensitivePath(realRoot, options)) continue
    const key = normalizePathForCompare(realRoot, caseInsensitive)
    if (!seen.has(key)) {
      seen.add(key)
      roots.push(realRoot)
    }
  }
  return roots
}

function parseConfiguredAllowedRoots(env = process.env) {
  const raw = typeof env?.DSH_PERSONA_ALLOWED_ROOTS === 'string' ? env.DSH_PERSONA_ALLOWED_ROOTS.trim() : ''
  if (!raw) return []
  return raw.split(path.delimiter).map(s => s.trim()).filter(Boolean)
}

async function readDshLedgerCwds(ledgerFile = DSH_LEDGER_FILE) {
  const cwds = []
  try {
    const raw = await readFile(ledgerFile, 'utf8')
    const ledger = JSON.parse(raw)
    const sessionsObj = ledger?.sessions && typeof ledger.sessions === 'object' ? ledger.sessions : {}
    for (const sess of Object.values(sessionsObj)) {
      const cwd = typeof sess?.cwd === 'string' ? sess.cwd.trim() : (typeof sess?.workspaceCwd === 'string' ? sess.workspaceCwd.trim() : '')
      if (cwd && path.isAbsolute(cwd)) cwds.push(cwd)
    }
  } catch {}
  return cwds
}

async function findRelativeMatches(baseDir, relPath, allowedRoots, options = {}) {
  if (hasParentTraversal(relPath)) return []
  const caseInsensitive = options.caseInsensitive ?? DEFAULT_CASE_INSENSITIVE
  const matches = []
  const skip = new Set(['.git', 'node_modules', 'dist', 'build', '.next', '.cache'])
  try {
    const top = await readdir(baseDir, { withFileTypes: true })
    for (const d of top) {
      if (!d.isDirectory() || skip.has(d.name) || d.name.startsWith('.')) continue
      for (const sub of [[d.name, relPath], [d.name, 'src', relPath]]) {
        const candidate = path.join(baseDir, ...sub)
        try {
          const realCandidate = await realpath(candidate)
          if (!isPathWithinAnyRoot(realCandidate, allowedRoots, caseInsensitive)) continue
          if (isSensitivePath(realCandidate, options)) continue
          const s = await stat(realCandidate)
          if (s.isFile()) {
            matches.push({ name: sub.join('/'), path: realCandidate, isDir: false, mtime: s.mtimeMs })
          }
        } catch {}
      }
    }
  } catch {}
  matches.sort((a, b) => b.mtime - a.mtime)
  return matches
}

export async function serveLocalFile(request, options = {}) {
  const url = new URL(request.url)
  const rawPath = (url.searchParams.get('path') ?? '').trim()
  const rawCwd = (url.searchParams.get('cwd') ?? '').trim()
  const wantRaw = url.searchParams.get('raw') === '1'
  if (!rawPath || rawPath.length > 2048 || rawPath.includes('\0')) {
    return Response.json({ ok: false, error: '无效的文件路径' }, { status: 400 })
  }

  const caseInsensitive = options.caseInsensitive ?? DEFAULT_CASE_INSENSITIVE
  const homeDir = options.homeDir || homedir()
  const checkOpts = { caseInsensitive, homeDir }

  const rawRoots = []
  if (Array.isArray(options.allowedRoots)) {
    rawRoots.push(...options.allowedRoots)
  } else {
    if (typeof options.getAllowedRoots === 'function') {
      const dynamicRoots = await options.getAllowedRoots()
      if (Array.isArray(dynamicRoots)) rawRoots.push(...dynamicRoots)
    }
    rawRoots.push(...parseConfiguredAllowedRoots(options.env || process.env))
  }
  const allowedRoots = await resolveAllowedRoots(rawRoots, checkOpts)

  let resolved = rawPath
  let isRelative = false
  let validBaseDir = ''

  if (rawCwd) {
    let expandedCwd = rawCwd
    if (expandedCwd.startsWith('~/') || expandedCwd.startsWith('~\\')) {
      expandedCwd = path.join(homeDir, expandedCwd.slice(2))
    }
    if (path.isAbsolute(expandedCwd)) {
      const realCwd = await canonicalizePathForCheck(expandedCwd)
      if (
        !isRootOrHomeDir(realCwd, checkOpts) &&
        isPathWithinAnyRoot(realCwd, allowedRoots, caseInsensitive) &&
        !isSensitivePath(realCwd, checkOpts)
      ) {
        validBaseDir = realCwd
      }
    }
  }

  if (resolved.startsWith('~/') || resolved.startsWith('~\\')) {
    resolved = path.join(homeDir, resolved.slice(2))
  } else if (!path.isAbsolute(resolved) && !/^[A-Za-z]:[\\/]/.test(resolved)) {
    if (hasParentTraversal(resolved)) {
      return Response.json({ ok: false, error: '相对路径不允许包含 .. 越级访问' }, { status: 403 })
    }
    if (!validBaseDir) {
      return Response.json({ ok: false, error: '相对路径缺少有效的白名单工作目录' }, { status: 403 })
    }
    isRelative = true
    resolved = path.resolve(validBaseDir, resolved)
  } else {
    resolved = path.normalize(resolved)
  }

  let realTarget = await canonicalizePathForCheck(resolved)
  if (
    isRootOrHomeDir(realTarget, checkOpts) ||
    !isPathWithinAnyRoot(realTarget, allowedRoots, caseInsensitive) ||
    isSensitivePath(realTarget, checkOpts)
  ) {
    return Response.json({ ok: false, path: resolved, error: '出于安全限制，该路径不在允许预览的工作目录范围内或属于敏感路径' }, { status: 403 })
  }

  let info
  try {
    info = await stat(realTarget)
  } catch {
    if (isRelative && validBaseDir) {
      const found = await findRelativeMatches(validBaseDir, rawPath, allowedRoots, checkOpts)
      if (found.length === 1) {
        realTarget = found[0].path
        if (
          isRootOrHomeDir(realTarget, checkOpts) ||
          !isPathWithinAnyRoot(realTarget, allowedRoots, caseInsensitive) ||
          isSensitivePath(realTarget, checkOpts)
        ) {
          return Response.json({ ok: false, path: realTarget, error: '出于安全限制，该敏感路径不支持预览' }, { status: 403 })
        }
        info = await stat(realTarget)
      } else if (found.length > 1) {
        return Response.json(
          {
            ok: true,
            kind: 'dir',
            path: validBaseDir,
            name: `找到 ${found.length} 个 ${rawPath}`,
            entries: found.map(({ name, path: p, isDir }) => ({ name, path: p, isDir })),
          },
          { headers: { 'cache-control': 'no-store' } },
        )
      }
    }
    if (!info) {
      return Response.json({ ok: false, path: realTarget, error: '文件不存在或无权限访问' }, { status: 404 })
    }
  }

  if (info.isDirectory()) {
    if (isRootOrHomeDir(realTarget, checkOpts)) {
      return Response.json({ ok: false, path: realTarget, error: '出于安全限制，不允许列举根目录或用户主目录' }, { status: 403 })
    }
    try {
      const dirents = await readdir(realTarget, { withFileTypes: true })
      const entries = []
      for (const d of dirents) {
        if (d.name === '.git' || d.name === 'node_modules') continue
        const full = path.join(realTarget, d.name)
        let entryReal
        try {
          entryReal = await realpath(full)
        } catch {
          continue
        }
        if (
          isRootOrHomeDir(entryReal, checkOpts) ||
          !isPathWithinAnyRoot(entryReal, allowedRoots, caseInsensitive) ||
          isSensitivePath(entryReal, checkOpts)
        ) {
          continue
        }
        let isDir = d.isDirectory()
        if (d.isSymbolicLink()) {
          try {
            const st = await stat(entryReal)
            isDir = st.isDirectory()
          } catch {
            continue
          }
        }
        entries.push({
          name: d.name,
          isDir,
          path: entryReal,
        })
      }
      entries.sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name))
      return Response.json(
        {
          ok: true,
          kind: 'dir',
          path: realTarget,
          name: path.basename(realTarget) || realTarget,
          entries: entries.slice(0, 200),
        },
        { headers: { 'cache-control': 'no-store' } },
      )
    } catch {
      return Response.json({ ok: false, path: realTarget, error: '无法读取目录内容' }, { status: 403 })
    }
  }
  if (!info.isFile()) {
    return Response.json({ ok: false, path: realTarget, error: '目标不是普通文件或目录' }, { status: 400 })
  }

  const ext = path.extname(realTarget).toLowerCase()
  const imageMime = IMAGE_MIME.get(ext)
  if (imageMime) {
    if (info.size > MAX_IMAGE_BYTES) {
      return Response.json({ ok: false, path: realTarget, error: '图片超过 10 MB 预览上限' }, { status: 413 })
    }
    if (wantRaw) {
      const bytes = await readFile(realTarget)
      const headers = {
        'content-type': imageMime,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      }
      if (ext === '.svg') {
        headers['content-security-policy'] = "sandbox; default-src 'none'; style-src 'unsafe-inline'"
        headers['content-disposition'] = 'inline'
      }
      return new Response(bytes, {
        status: 200,
        headers,
      })
    }
    return Response.json(
      {
        ok: true,
        kind: 'image',
        path: realTarget,
        name: path.basename(realTarget),
        ext,
        size: info.size,
        mtime: info.mtimeMs,
        rawUrl: `${FILE_PATH}?path=${encodeURIComponent(realTarget)}&raw=1`,
      },
      { headers: { 'cache-control': 'no-store' } },
    )
  }

  if (info.size > MAX_TEXT_BYTES) {
    return Response.json({ ok: false, path: realTarget, error: '文本文件超过 1 MB 预览上限' }, { status: 413 })
  }
  const bytes = await readFile(realTarget)
  // Reject binary files containing NUL bytes
  const probeLen = Math.min(bytes.length, 4096)
  for (let i = 0; i < probeLen; i++) {
    if (bytes[i] === 0) {
      return Response.json({ ok: false, path: realTarget, error: '二进制文件暂不支持文本预览' }, { status: 415 })
    }
  }
  return Response.json(
    {
      ok: true,
      kind: ext === '.md' || ext === '.mdx' ? 'markdown' : 'code',
      path: realTarget,
      name: path.basename(realTarget),
      ext,
      size: info.size,
      mtime: info.mtimeMs,
      content: bytes.toString('utf8'),
    },
    { headers: { 'cache-control': 'no-store' } },
  )
}

export function apply(ctx) {
  const tracker = createTelemetryTracker()
  const proxy = startGlassProxy(tracker)
  ctx.effect(() => () => {
    tracker.close()
    proxy.close()
  }, 'dsh-persona-panel: glass proxy and telemetry')

  const getAllowedRoots = async () => {
    let cwds = tracker.getKnownCwds()
    if (cwds.length === 0) {
      await tracker.pollNow()
      cwds = tracker.getKnownCwds()
    }
    const ledgerCwds = await readDshLedgerCwds()
    return [...cwds, ...ledgerCwds]
  }

  ctx.inject(['connection'], (scoped) => {
    const connection = scoped.get('connection')
    const register = connection?.fetch?.register ?? connection?.fetch?.add
    if (typeof register !== 'function') return

    scoped.effect(
      () =>
        register.call(connection.fetch, {
          path: LAUNCH_PATH,
          methods: ['POST'],
          requestBody: 'buffered',
          fetch: async (request) => {
            const writeCheck = validateWriteRequest(request)
            if (!writeCheck.ok) {
              return Response.json(
                { ok: false, error: writeCheck.error },
                { status: writeCheck.status, headers: { 'cache-control': 'no-store' } },
              )
            }
            const cfg = await readLocalPersonaConfig()
            let targetPath = '/a'
            let rawExternalBase = ''
            try {
              const body = await request.json()
              if (typeof body?.path === 'string' && body.path.startsWith('/') && !body.path.startsWith('//')) {
                targetPath = body.path
              }
              if (body?.externalBase !== undefined) {
                rawExternalBase = body.externalBase
              }
            } catch {}

            const extCheck = validateExternalBase(rawExternalBase, cfg.baseUrl)
            if (!extCheck.ok) {
              return Response.json(
                { ok: false, error: extCheck.error },
                { status: extCheck.status, headers: { 'cache-control': 'no-store' } },
              )
            }
            const externalBase = extCheck.baseUrl

            const reqOrigin = normalizeHttpOrigin(request.headers.get('origin') || '') || normalizeHttpOrigin(request.url)
            if (reqOrigin) {
              proxy.registerParentOrigin(reqOrigin)
            }

            const token = cfg.token
            const online = await probePersonaHealth(cfg)
            const proxyPort = await proxy.getPort()
            const embedBase = proxyPort !== null ? `http://127.0.0.1:${proxyPort}` : externalBase
            const suffix = targetPath === '/' ? '' : targetPath

            return Response.json(
              {
                url: `${embedBase}${suffix}`,
                externalUrl: `${externalBase}${suffix}`,
                authenticated: token !== null,
                online,
                baseUrl: cfg.baseUrl,
                upstreamBase: cfg.baseUrl,
                machineId: DEFAULT_MACHINE_ID,
              },
              { headers: { 'cache-control': 'no-store' } },
            )
          },
        }),
      'dsh-persona-panel: launch route',
    )

    scoped.effect(
      () =>
        register.call(connection.fetch, {
          path: SESSIONS_PATH,
          methods: ['GET'],
          requestBody: 'buffered',
          fetch: async (request) => {
            const url = new URL(request.url)
            const includeArchived = url.searchParams.get('includeArchived') === '1'
            return Response.json(
              await readExternalSessions(tracker, { includeArchived }),
              { headers: { 'cache-control': 'no-store' } },
            )
          },
        }),
      'dsh-persona-panel: sessions route',
    )

    scoped.effect(
      () =>
        register.call(connection.fetch, {
          path: TELEMETRY_PATH,
          methods: ['GET'],
          requestBody: 'buffered',
          fetch: async (request) => {
            const url = new URL(request.url)
            const route = url.searchParams.get('route') ?? '/'
            const data = await tracker.getRouteTelemetry(route)
            return Response.json(data, { headers: { 'cache-control': 'no-store' } })
          },
        }),
      'dsh-persona-panel: telemetry route',
    )

    scoped.effect(
      () =>
        register.call(connection.fetch, {
          path: ARCHIVE_PATH,
          methods: ['POST'],
          requestBody: 'buffered',
          fetch: async (request) => {
            const writeCheck = validateWriteRequest(request)
            if (!writeCheck.ok) {
              return Response.json(
                { ok: false, error: writeCheck.error },
                { status: writeCheck.status, headers: { 'cache-control': 'no-store' } },
              )
            }
            let body = null
            try {
              body = await request.json()
            } catch {
              return Response.json(
                { ok: false, error: '无效的 JSON 请求体' },
                { status: 400, headers: { 'cache-control': 'no-store' } },
              )
            }
            const machineId = typeof body?.machineId === 'string' ? body.machineId.trim() : ''
            const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : ''
            const archived = body?.archived !== false
            const isAssistant = body?.assistant === true
            const result = await togglePersonaArchive(machineId, sessionId, archived, isAssistant, { tracker })
            return Response.json(result, {
              status: result.status || (result.ok ? 200 : 500),
              headers: { 'cache-control': 'no-store' },
            })
          },
        }),
      'dsh-persona-panel: archive route',
    )

    scoped.effect(
      () =>
        register.call(connection.fetch, {
          path: ANALYTICS_PATH,
          methods: ['GET'],
          requestBody: 'buffered',
          fetch: async (request) => {
            const url = new URL(request.url)
            const range = url.searchParams.get('range') ?? '7d'
            const data = await buildCrossEngineAnalytics(range)
            return Response.json(data, { headers: { 'cache-control': 'no-store' } })
          },
        }),
      'dsh-persona-panel: analytics route',
    )

    scoped.effect(
      () =>
        register.call(connection.fetch, {
          path: FILE_PATH,
          methods: ['GET'],
          requestBody: 'buffered',
          fetch: async (request) => serveLocalFile(request, { getAllowedRoots }),
        }),
      'dsh-persona-panel: file preview route',
    )
  })
}
