import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { homedir, hostname } from 'node:os'
import { appendFile, mkdir, readdir, readFile, stat } from 'node:fs/promises'

export const name = 'dsh-persona-panel-host'
export const LAUNCH_PATH = '/api/dsh-persona-panel/launch'
export const SESSIONS_PATH = '/api/dsh-persona-panel/sessions'
export const FILE_PATH = '/api/dsh-persona-panel/file'
export const TELEMETRY_PATH = '/api/dsh-persona-panel/telemetry'
export const ARCHIVE_PATH = '/api/dsh-persona-panel/archive'
export const ANALYTICS_PATH = '/api/dsh-persona-panel/analytics'

const DEFAULT_UPSTREAM_HOST = '127.0.0.1'
const DEFAULT_UPSTREAM_PORT = 18660
const DEFAULT_MACHINE_ID = hostname() || 'local'
const PERSONA_HUB_CONFIG = path.join(homedir(), '.persona', 'hub.json')
const TELEMETRY_DIR = path.join(homedir(), '.dsh', 'data', 'dsh-persona-panel')
const TELEMETRY_FILE = path.join(TELEMETRY_DIR, 'telemetry.jsonl')
const DSH_LEDGER_FILE = path.join(homedir(), '.dsh', 'data', 'dsh-home', 'ledger.json')
const MAX_TEXT_BYTES = 1024 * 1024
const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const IMAGE_MIME = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
  ['.svg', 'image/svg+xml'],
  ['.avif', 'image/avif'],
])

const DARK_BOOT_SCRIPT = `<script>(function(){try{localStorage.setItem("persona.theme","dark");localStorage.removeItem("persona.surface-style");var d=document.documentElement;d.classList.add("dark");delete d.dataset.surfaceStyle;delete d.dataset.desktopGlass;function applyGlassVars(){var s=d.style;var vars=[["color-scheme","dark"],["background","transparent"],["background-color","transparent"],["--page","transparent"],["--canvas","transparent"],["--tone-page","transparent"],["--tone-canvas","transparent"],["--startup-light-canvas","transparent"],["--startup-dark-canvas","transparent"],["--surface","rgba(18, 20, 26, 0.34)"],["--inset","rgba(14, 16, 22, 0.26)"],["--field","rgba(18, 20, 26, 0.46)"],["--hover","rgba(255, 255, 255, 0.08)"],["--hover-2","rgba(255, 255, 255, 0.13)"],["--line","rgba(255, 255, 255, 0.11)"],["--line-strong","rgba(255, 255, 255, 0.18)"],["--sidebar-group-bg","rgba(16, 18, 24, 0.28)"],["--stripe-bg","rgba(18, 20, 26, 0.32)"],["--ink","rgba(241, 243, 247, 0.94)"],["--ink-2","rgba(224, 229, 238, 0.78)"],["--ink-3","rgba(206, 213, 226, 0.6)"]];for(var i=0;i<vars.length;i++)s.setProperty(vars[i][0],vars[i][1],"important");}applyGlassVars();function syncSidebar(){var p=location.pathname||"/";var hide=p.startsWith("/s/")||p.startsWith("/t/");d.dataset.dshHideSidebar=hide?"1":"0";if(window.parent&&window.parent!==window){try{window.parent.postMessage({type:"dsh-persona-route",pathname:p},"*");}catch{}}}syncSidebar();["pushState","replaceState"].forEach(function(k){var orig=history[k];if(typeof orig==="function"){history[k]=function(){var r=orig.apply(this,arguments);syncSidebar();applyGlassVars();return r;};}});addEventListener("popstate",function(){syncSidebar();applyGlassVars();});addEventListener("DOMContentLoaded",applyGlassVars);var FILE_EXT_RE=/\\.(md|mdx|txt|ts|tsx|js|jsx|mjs|cjs|json|jsonc|yml|yaml|toml|ini|conf|cfg|css|scss|less|html|htm|xml|svg|py|go|rs|java|kt|swift|c|cc|cpp|h|hpp|rb|php|sh|zsh|bash|fish|sql|graphql|proto|tf|vue|svelte|csv|log|png|jpg|jpeg|webp|gif|avif)$/i;var NAMED_FILE_RE=/^(?:Makefile|Dockerfile|Containerfile|Jenkinsfile|Procfile|README|LICENSE|CHANGELOG|AGENTS\\.md|CLAUDE\\.md|\\.[A-Za-z0-9_.-]+)$/i;function stripLineRange(text){var line=null,endLine=null;var hm=text.match(/^(.*?)#L(\\d+)(?:-L?(\\d+))?$/i);if(hm){text=hm[1];line=Number(hm[2]);endLine=hm[3]?Number(hm[3]):line;}else{var cm=text.match(/^(.*?):(\\d+)(?:-(\\d+))?(?::\\d+)?$/);if(cm){text=cm[1];line=Number(cm[2]);endLine=cm[3]?Number(cm[3]):line;}}return{text:text,line:line,endLine:endLine};}function parseHref(href,labelText){if(!href||typeof href!=="string")return null;var raw=href.trim();if(!raw||raw==="#"||/^javascript:/i.test(raw)||/^mailto:/i.test(raw))return null;if(raw.startsWith("file://")){try{var fu=new URL(raw);var fp=decodeURIComponent(fu.pathname);var hm=(fu.hash||"").match(/^#L(\\d+)(?:-L?(\\d+))?$/i);var l=hm?Number(hm[1]):null,el=hm?(hm[2]?Number(hm[2]):l):null;return fp?{path:fp,line:l,endLine:el,cwd:""}:null;}catch{return null;}}try{var u=new URL(raw,location.origin);if(u.pathname.indexOf("/file/download")>=0||u.pathname.indexOf("/file/raw")>=0){var qp=u.searchParams.get("path")||"";var qcwd=u.searchParams.get("cwd")||"";if(qp){var fromLbl=stripLineRange(String(labelText||"").trim());return{path:qp,cwd:qcwd,line:fromLbl.line,endLine:fromLbl.endLine};}}}catch{}if(/^https?:\\/\\//i.test(raw))return null;return parseTextPath(raw);}function parseTextPath(raw){if(!raw||typeof raw!=="string")return null;var text=raw.trim().replace(/^["'\`(\\[<]+|["'\`)\\]>,.;:]+$/g,"");if(!text||text.length>512||/[\\r\\n]/.test(text))return null;if(/^https?:\\/\\//i.test(text)||/^mailto:/i.test(text))return null;var parsed=stripLineRange(text);text=parsed.text;if(!text)return null;var base=text.split(/[\\/]/).pop()||text;var looksLikePath=text.startsWith("/")||text.startsWith("~/")||text.startsWith("./")||text.startsWith("../")||/^[A-Za-z]:[\\/]/.test(text)||(/[\\/]/.test(text)&&!/\\s{2,}/.test(text));var looksLikeFile=FILE_EXT_RE.test(base)||NAMED_FILE_RE.test(base);if(!looksLikeFile&&!(looksLikePath&&text.startsWith("/")))return null;if(!looksLikePath&&/\\s/.test(text))return null;return{path:text,cwd:"",line:parsed.line,endLine:parsed.endLine};}function emitPreview(spec){if(!spec||!spec.path||!window.parent||window.parent===window)return false;window.parent.postMessage({type:"dsh-persona-preview",path:spec.path,cwd:spec.cwd||"",line:spec.line||null,endLine:spec.endLine||null},"*");return true;}document.addEventListener("click",function(ev){if(ev.defaultPrevented||ev.metaKey||ev.ctrlKey||ev.shiftKey||ev.altKey||ev.button!==0)return;var target=ev.target&&ev.target.nodeType===1?ev.target:ev.target&&ev.target.parentElement;if(!target)return;if(target.closest("input,textarea,select,[contenteditable=true]"))return;var link=target.closest("a");if(link){var href=link.getAttribute("href")||"";var hint=link.getAttribute("title")||link.getAttribute("aria-label")||link.textContent||"";var spec=parseHref(href,hint)||(!href?parseTextPath(hint)||parseTextPath(link.textContent||""):null);if(spec&&emitPreview(spec)){ev.preventDefault();ev.stopPropagation();return;}}var refBtn=target.closest("button.inline-reference,.inline-reference");if(refBtn){var rHint=refBtn.getAttribute("data-path")||refBtn.getAttribute("title")||refBtn.getAttribute("aria-label")||refBtn.textContent||"";var rSpec=parseTextPath(rHint);if(rSpec&&emitPreview(rSpec)){ev.preventDefault();ev.stopPropagation();return;}}var code=target.closest("code");if(code&&!code.closest("pre")){var cSpec=parseTextPath(code.textContent||"");if(cSpec&&emitPreview(cSpec)){ev.preventDefault();ev.stopPropagation();return;}}},true);}catch{}})();</script>`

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

async function readLocalPersonaConfig() {
  let host = DEFAULT_UPSTREAM_HOST
  let port = DEFAULT_UPSTREAM_PORT
  let token = null

  try {
    const raw = await readFile(PERSONA_HUB_CONFIG, 'utf8')
    const parsed = JSON.parse(raw)
    if (typeof parsed?.token === 'string' && parsed.token.trim()) {
      token = parsed.token.trim()
    }
    const listen = parseListenAddress(parsed?.listen)
    if (listen) {
      host = listen.host
      port = listen.port
    }
  } catch {}

  const envUrl = typeof process.env.PERSONA_URL === 'string' ? process.env.PERSONA_URL.trim() : ''
  if (envUrl) {
    try {
      const u = new URL(envUrl)
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        host = u.hostname || host
        port = u.port ? Number(u.port) : (u.protocol === 'https:' ? 443 : 80)
      }
    } catch {}
  }

  return { host, port, baseUrl: `http://${host}:${port}`, token }
}

async function probePersonaHealth(cfg) {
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

export function createTelemetryTracker(options = {}) {
  const telemetryFile = options.telemetryFile || TELEMETRY_FILE
  const telemetryDir = path.dirname(telemetryFile)
  const fetchRaw = options.fetchRaw || fetchRawPersonaSessions
  const snapshots = new Map()
  const activeTurns = new Map()
  const lastTurnBySession = new Map()
  const pendingSends = new Map()
  let mainSessionId = null
  let pollTimer = null
  let polling = false
  let closed = false
  let lastFetchAt = 0

  async function loadPersistedHistory() {
    try {
      const content = await readFile(telemetryFile, 'utf8')
      const lines = content.trim().split('\n').slice(-200)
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
    } catch {}
  }

  async function persistTurn(record) {
    try {
      await mkdir(telemetryDir, { recursive: true })
      await appendFile(telemetryFile, `${JSON.stringify(record)}\n`, 'utf8')
    } catch {}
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
      const lastText = typeof item?.last_text === 'string' ? item.last_text : ''
      const stateSinceMs = Date.parse(item?.state_since ?? '') || 0

      const snap = {
        sessionId,
        machineId,
        source,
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
          }
          activeTurns.set(sessionId, turn)
        } else if (!turn.model && model) {
          turn.model = model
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
        const tEnd = now
        const totalMs = Math.max(1, tEnd - turn.t0)
        const deltaTokens = Math.max(0, outputTokens - turn.startTokens)
        const decodeMs = turn.t1 !== null ? Math.max(1, tEnd - turn.t1) : totalMs
        const tokPerSec = deltaTokens > 0 ? Number((deltaTokens / (decodeMs / 1000)).toFixed(1)) : null
        const record = {
          ts: tEnd,
          source: turn.source || source,
          sessionId,
          machineId,
          title: snap.title || turn.title,
          model: model || turn.model,
          isMain: isPrimaryMain || turn.isMain,
          ttftMs: turn.ttftMs,
          totalMs,
          decodeMs,
          deltaTokens,
          tokPerSec,
          outputTokens,
          contextTokens,
          contextWindow,
          contextPercent,
        }
        lastTurnBySession.set(sessionId, record)
        if (record.isMain) lastTurnBySession.set('__main__', record)
        void persistTurn(record)
      }
    }

    if (!mainSessionId && fallbackMainId) {
      mainSessionId = fallbackMainId
    }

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

  void loadPersistedHistory()

  return {
    noteSend,
    ingestRawSessions,
    getRouteTelemetry,
    pollNow,
    close: () => {
      closed = true
      clearPoll()
    },
  }
}

async function fetchRawPersonaSessions() {
  const cfg = await readLocalPersonaConfig()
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

async function readExternalSessions(tracker = null) {
  const cfg = await readLocalPersonaConfig()
  if (cfg.token === null) return { sessions: [], archivedSessions: [], authenticated: false, online: false, error: 'unauthenticated' }
  const fetched = await fetchRawPersonaSessions()
  if (fetched.error) return { sessions: [], archivedSessions: [], authenticated: true, online: false, error: fetched.error }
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
  const rawArchived = await fetchArchivedPersonaSessions(cfg)
  const archivedSessions = []
  for (const item of rawArchived) {
    const norm = normalizeExternalItem(item, true)
    if (norm) archivedSessions.push(norm)
  }
  sessions.sort((a, b) => b.updatedAt - a.updatedAt)
  archivedSessions.sort((a, b) => b.updatedAt - a.updatedAt)
  return { sessions, archivedSessions, mainWorking, authenticated: true, online: true }
}

async function togglePersonaArchive(machineId, sessionId, archived, isAssistant = false) {
  const cfg = await readLocalPersonaConfig()
  if (cfg.token === null) return { ok: false, status: 401, error: 'Persona 未登录' }
  if (!sessionId || (!isAssistant && !machineId)) return { ok: false, status: 400, error: '缺少会话标识' }
  const action = archived ? 'archive' : 'unarchive'
  const url = isAssistant
    ? `${cfg.baseUrl}/api/v1/assistant/conversations/${encodeURIComponent(sessionId)}/${action}`
    : `${cfg.baseUrl}/api/v1/sessions/${encodeURIComponent(machineId)}/${encodeURIComponent(sessionId)}/${action}`
  try {
    const res = await fetch(url, {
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

function percentile(sortedNums, p) {
  if (!sortedNums || sortedNums.length === 0) return null
  const idx = Math.min(sortedNums.length - 1, Math.max(0, Math.ceil((p / 100) * sortedNums.length) - 1))
  return Math.round(sortedNums[idx])
}

export async function buildCrossEngineAnalytics(range = '7d', options = {}) {
  const telemetryFile = options.telemetryFile || TELEMETRY_FILE
  const ledgerFile = options.ledgerFile || DSH_LEDGER_FILE
  const now = typeof options.now === 'number' ? options.now : Date.now()
  const normalizedRange = ['today', '7d', '30d', 'all'].includes(range) ? range : '7d'

  let cutoffMs = 0
  let cutoffDate = ''
  if (normalizedRange === 'today') {
    const d = new Date(now)
    d.setHours(0, 0, 0, 0)
    cutoffMs = d.getTime()
    cutoffDate = localDateKey(now)
  } else if (normalizedRange === '7d') {
    cutoffMs = now - 7 * 86_400_000
    cutoffDate = localDateKey(now - 6 * 86_400_000)
  } else if (normalizedRange === '30d') {
    cutoffMs = now - 30 * 86_400_000
    cutoffDate = localDateKey(now - 29 * 86_400_000)
  }

  const bySource = {
    dsh: { turns: 0, outputTokens: 0, inputTokens: 0, cacheReadTokens: 0 },
    agy: { turns: 0, outputTokens: 0, inputTokens: 0, cacheReadTokens: 0 },
    codex: { turns: 0, outputTokens: 0, inputTokens: 0, cacheReadTokens: 0 },
    persona: { turns: 0, outputTokens: 0, inputTokens: 0, cacheReadTokens: 0 },
  }
  const dailyMap = new Map()
  const ensureDay = (date) => {
    let row = dailyMap.get(date)
    if (!row) {
      row = { date, dshTokens: 0, agyTokens: 0, codexTokens: 0, personaTokens: 0, totalTokens: 0, totalTurns: 0 }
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

  // 1. Read Persona/AGY/Codex telemetry JSONL
  try {
    const raw = await readFile(telemetryFile, 'utf8')
    const lines = raw.trim().split('\n')
    for (const line of lines) {
      if (!line.trim()) continue
      let rec
      try {
        rec = JSON.parse(line)
      } catch {
        continue
      }
      const ts = Number(rec?.ts) || 0
      if (cutoffMs > 0 && ts < cutoffMs) continue
      const src = ['agy', 'codex', 'persona'].includes(rec?.source) ? rec.source : 'persona'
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
  } catch {}

  // 2. Read DSH native ledger.json
  try {
    const rawLedger = await readFile(ledgerFile, 'utf8')
    const ledger = JSON.parse(rawLedger)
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
  } catch {}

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
  const totalTurns = bySource.dsh.turns + bySource.agy.turns + bySource.codex.turns + bySource.persona.turns
  const totalOutputTokens = bySource.dsh.outputTokens + bySource.agy.outputTokens + bySource.codex.outputTokens + bySource.persona.outputTokens

  const daily = Array.from(dailyMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-14)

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

function startGlassProxy(tracker = null) {
  let port = null
  const server = http.createServer(async (req, res) => {
    if (tracker) {
      const sendTarget = extractSendTarget(req.method, req.url)
      if (sendTarget) tracker.noteSend(sendTarget)
    }
    const cfg = await readLocalPersonaConfig()
    const reqHeaders = { ...req.headers, host: `${cfg.host}:${cfg.port}` }
    const accept = String(req.headers.accept ?? '')
    const isHtmlCandidate = req.method === 'GET' && accept.includes('text/html')
    if (isHtmlCandidate) {
      delete reqHeaders['accept-encoding']
      delete reqHeaders['if-modified-since']
      delete reqHeaders['if-none-match']
    }

    const proxyReq = http.request(
      {
        hostname: cfg.host,
        port: cfg.port,
        method: req.method,
        path: req.url,
        headers: reqHeaders,
      },
      (proxyRes) => {
        const contentType = String(proxyRes.headers['content-type'] ?? '')
        const isHtml = isHtmlCandidate && contentType.includes('text/html')
        if (!isHtml) {
          res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers)
          proxyRes.pipe(res)
          return
        }
        const chunks = []
        proxyRes.on('data', chunk => chunks.push(chunk))
        proxyRes.on('end', () => {
          let html = Buffer.concat(chunks).toString('utf8')
          html = html.replace(
            /<meta\s+name="color-scheme"\s+content="[^"]*"\s*\/?>/i,
            '<meta name="color-scheme" content="dark" />',
          )
          if (html.includes('<head>')) {
            html = html.replace('<head>', `<head>\n${DARK_BOOT_SCRIPT}`)
          }
          if (html.includes('</head>')) {
            html = html.replace('</head>', `${GLASS_THEME_INJECT}\n</head>`)
          } else {
            html = `${DARK_BOOT_SCRIPT}\n${GLASS_THEME_INJECT}\n${html}`
          }
          const body = Buffer.from(html, 'utf8')
          const outHeaders = { ...proxyRes.headers }
          delete outHeaders['content-encoding']
          delete outHeaders['content-length']
          delete outHeaders['x-frame-options']
          delete outHeaders['etag']
          delete outHeaders['last-modified']
          outHeaders['cache-control'] = 'no-store'
          outHeaders['content-length'] = String(body.length)
          res.writeHead(proxyRes.statusCode ?? 200, outHeaders)
          res.end(body)
        })
      },
    )

    proxyReq.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' })
      }
      res.end(`Persona service is offline (${cfg.host}:${cfg.port})`)
    })

    req.pipe(proxyReq)
  })

  server.on('upgrade', async (req, socket, head) => {
    const cfg = await readLocalPersonaConfig()
    const upstream = net.connect(cfg.port, cfg.host, () => {
      const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`]
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const key = req.rawHeaders[i]
        const val = key.toLowerCase() === 'host' ? `${cfg.host}:${cfg.port}` : req.rawHeaders[i + 1]
        lines.push(`${key}: ${val}`)
      }
      lines.push('', '')
      upstream.write(lines.join('\r\n'))
      if (head && head.length > 0) upstream.write(head)
      upstream.pipe(socket)
      socket.pipe(upstream)
    })
    upstream.on('error', () => socket.destroy())
    socket.on('error', () => upstream.destroy())
  })

  const ready = new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      port = typeof addr === 'object' && addr !== null ? addr.port : null
      resolve(port)
    })
    server.on('error', () => resolve(null))
  })

  return {
    getPort: async () => (port !== null ? port : ready),
    close: () => {
      try {
        server.close()
      } catch {}
    },
  }
}

async function findRelativeMatches(baseDir, relPath) {
  const matches = []
  const skip = new Set(['.git', 'node_modules', 'dist', 'build', '.next', '.cache'])
  try {
    const top = await readdir(baseDir, { withFileTypes: true })
    for (const d of top) {
      if (!d.isDirectory() || skip.has(d.name) || d.name.startsWith('.')) continue
      const candidate1 = path.join(baseDir, d.name, relPath)
      try {
        const s1 = await stat(candidate1)
        if (s1.isFile()) matches.push({ name: `${d.name}/${relPath}`, path: candidate1, isDir: false, mtime: s1.mtimeMs })
      } catch {}
      const candidate2 = path.join(baseDir, d.name, 'src', relPath)
      try {
        const s2 = await stat(candidate2)
        if (s2.isFile()) matches.push({ name: `${d.name}/src/${relPath}`, path: candidate2, isDir: false, mtime: s2.mtimeMs })
      } catch {}
    }
  } catch {}
  matches.sort((a, b) => b.mtime - a.mtime)
  return matches
}

const SENSITIVE_DIR_PREFIXES = [
  path.join(homedir(), '.ssh'),
  path.join(homedir(), '.aws'),
  path.join(homedir(), '.gnupg'),
  path.join(homedir(), '.kube'),
]
const SENSITIVE_EXACT_FILES = new Set([
  path.join(homedir(), '.persona', 'hub.json'),
  path.join(homedir(), '.dsh', '.credentials.yaml'),
  path.join(homedir(), '.dsh', '.env'),
  path.join(homedir(), '.npmrc'),
  path.join(homedir(), '.netrc'),
])
const SENSITIVE_BASENAME_RE = /^(?:\.env(?:\..+)?|id_rsa(?:\.pub)?|id_ed25519(?:\.pub)?|.*\.pem|.*\.key|.*\.p12|.*\.pfx)$/i

export function isSensitivePath(targetPath) {
  if (typeof targetPath !== 'string' || !targetPath) return true
  const normalized = path.resolve(targetPath)
  if (SENSITIVE_EXACT_FILES.has(normalized)) return true
  for (const dir of SENSITIVE_DIR_PREFIXES) {
    if (normalized === dir || normalized.startsWith(`${dir}${path.sep}`)) return true
  }
  const base = path.basename(normalized)
  if (SENSITIVE_BASENAME_RE.test(base)) return true
  return false
}

async function serveLocalFile(request) {
  const url = new URL(request.url)
  const rawPath = (url.searchParams.get('path') ?? '').trim()
  const rawCwd = (url.searchParams.get('cwd') ?? '').trim()
  const wantRaw = url.searchParams.get('raw') === '1'
  if (!rawPath || rawPath.length > 2048 || rawPath.includes('\0')) {
    return Response.json({ ok: false, error: '无效的文件路径' }, { status: 400 })
  }

  const baseDir = rawCwd && path.isAbsolute(rawCwd) ? rawCwd : homedir()
  let resolved = rawPath
  let isRelative = false
  if (resolved.startsWith('~/') || resolved.startsWith('~\\')) {
    resolved = path.join(homedir(), resolved.slice(2))
  } else if (!path.isAbsolute(resolved) && !/^[A-Za-z]:[\\/]/.test(resolved)) {
    isRelative = true
    resolved = path.resolve(baseDir, resolved)
  } else {
    resolved = path.normalize(resolved)
  }

  if (isSensitivePath(resolved)) {
    return Response.json({ ok: false, path: resolved, error: '出于安全限制，该敏感路径不支持预览' }, { status: 403 })
  }

  let info
  try {
    info = await stat(resolved)
  } catch {
    if (isRelative) {
      const found = await findRelativeMatches(baseDir, rawPath)
      if (found.length === 1) {
        resolved = found[0].path
        if (isSensitivePath(resolved)) {
          return Response.json({ ok: false, path: resolved, error: '出于安全限制，该敏感路径不支持预览' }, { status: 403 })
        }
        info = await stat(resolved)
      } else if (found.length > 1) {
        return Response.json(
          {
            ok: true,
            kind: 'dir',
            path: baseDir,
            name: `找到 ${found.length} 个 ${rawPath}`,
            entries: found.map(({ name, path: p, isDir }) => ({ name, path: p, isDir })),
          },
          { headers: { 'cache-control': 'no-store' } },
        )
      }
    }
    if (!info) {
      return Response.json({ ok: false, path: resolved, error: '文件不存在或无权限访问' }, { status: 404 })
    }
  }
  if (info.isDirectory()) {
    try {
      const dirents = await readdir(resolved, { withFileTypes: true })
      const entries = dirents
        .filter(d => d.name !== '.git' && d.name !== 'node_modules' && !isSensitivePath(path.join(resolved, d.name)))
        .map(d => ({
          name: d.name,
          isDir: d.isDirectory(),
          path: path.join(resolved, d.name),
        }))
        .sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name))
        .slice(0, 200)
      return Response.json(
        {
          ok: true,
          kind: 'dir',
          path: resolved,
          name: path.basename(resolved) || resolved,
          entries,
        },
        { headers: { 'cache-control': 'no-store' } },
      )
    } catch {
      return Response.json({ ok: false, path: resolved, error: '无法读取目录内容' }, { status: 403 })
    }
  }
  if (!info.isFile()) {
    return Response.json({ ok: false, path: resolved, error: '目标不是普通文件或目录' }, { status: 400 })
  }

  const ext = path.extname(resolved).toLowerCase()
  const imageMime = IMAGE_MIME.get(ext)
  if (imageMime) {
    if (info.size > MAX_IMAGE_BYTES) {
      return Response.json({ ok: false, path: resolved, error: '图片超过 10 MB 预览上限' }, { status: 413 })
    }
    if (wantRaw) {
      const bytes = await readFile(resolved)
      return new Response(bytes, {
        status: 200,
        headers: {
          'content-type': imageMime,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        },
      })
    }
    return Response.json(
      {
        ok: true,
        kind: 'image',
        path: resolved,
        name: path.basename(resolved),
        ext,
        size: info.size,
        mtime: info.mtimeMs,
        rawUrl: `${FILE_PATH}?path=${encodeURIComponent(resolved)}&raw=1`,
      },
      { headers: { 'cache-control': 'no-store' } },
    )
  }

  if (info.size > MAX_TEXT_BYTES) {
    return Response.json({ ok: false, path: resolved, error: '文本文件超过 1 MB 预览上限' }, { status: 413 })
  }
  const bytes = await readFile(resolved)
  // Reject binary files containing NUL bytes
  const probeLen = Math.min(bytes.length, 4096)
  for (let i = 0; i < probeLen; i++) {
    if (bytes[i] === 0) {
      return Response.json({ ok: false, path: resolved, error: '二进制文件暂不支持文本预览' }, { status: 415 })
    }
  }
  return Response.json(
    {
      ok: true,
      kind: ext === '.md' || ext === '.mdx' ? 'markdown' : 'code',
      path: resolved,
      name: path.basename(resolved),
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
            const cfg = await readLocalPersonaConfig()
            let targetPath = '/a'
            let externalBase = cfg.baseUrl
            try {
              const body = await request.json()
              if (typeof body?.path === 'string' && body.path.startsWith('/') && !body.path.startsWith('//')) {
                targetPath = body.path
              }
              if (typeof body?.externalBase === 'string') {
                const parsed = new URL(body.externalBase.trim())
                if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
                  externalBase = parsed.toString().replace(/\/+$/, '')
                }
              }
            } catch {}

            const token = cfg.token
            const online = await probePersonaHealth(cfg)
            const hash = token !== null ? `#token=${encodeURIComponent(token)}` : ''
            const proxyPort = await proxy.getPort()
            const embedBase = proxyPort !== null ? `http://127.0.0.1:${proxyPort}` : externalBase
            const suffix = targetPath === '/' ? '' : targetPath

            return Response.json(
              {
                url: `${embedBase}${suffix}${hash}`,
                externalUrl: `${externalBase}${suffix}${hash}`,
                authenticated: token !== null,
                online,
                upstreamBase: cfg.baseUrl,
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
          fetch: async () => Response.json(await readExternalSessions(tracker), { headers: { 'cache-control': 'no-store' } }),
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
            let body = null
            try {
              body = await request.json()
            } catch {}
            const machineId = typeof body?.machineId === 'string' ? body.machineId.trim() : ''
            const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : ''
            const archived = body?.archived !== false
            const isAssistant = body?.assistant === true
            const result = await togglePersonaArchive(machineId, sessionId, archived, isAssistant)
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
          fetch: async (request) => serveLocalFile(request),
        }),
      'dsh-persona-panel: file preview route',
    )
  })
}
