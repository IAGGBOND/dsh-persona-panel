import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import vm from 'node:vm'
import { readFile } from 'node:fs/promises'

import {
  DEFAULT_IFRAME_IDLE_HIBERNATE_MINUTES,
  DEFAULT_SETTINGS,
  GLASS_PRESETS,
  GLASS_THEME_PRESETS,
  buildDarkBootScript,
  buildGlassThemeInject,
  mergeSettingsLayers,
  validateSettingsPatch,
} from '../index.mjs'

const ROOT_DIR = path.resolve(process.cwd())

function extractBlurPx(blurExpr) {
  const m = String(blurExpr || '').match(/blur\((\d+)px\)/)
  return m ? Number(m[1]) : 0
}

test('glass presets preserve obsidian frost, trim per-block/capsule backdrop-filter, fix solid blur below obsidian, and offer zero-blur flat preset', async () => {
  assert.equal(DEFAULT_SETTINGS.glassPreset, 'smoky')
  assert.ok(GLASS_PRESETS.includes('obsidian'))
  assert.ok(GLASS_PRESETS.includes('flat'))

  // solid blur radius is strictly smaller than obsidian; flat has zero blur
  assert.ok(
    extractBlurPx(GLASS_THEME_PRESETS.solid.l1Blur) < extractBlurPx(GLASS_THEME_PRESETS.obsidian.l1Blur),
    'solid l1Blur must be lighter than obsidian l1Blur',
  )
  assert.ok(
    extractBlurPx(GLASS_THEME_PRESETS.solid.l2Blur) < extractBlurPx(GLASS_THEME_PRESETS.obsidian.l2Blur),
    'solid l2Blur must be lighter than obsidian l2Blur',
  )
  assert.equal(GLASS_THEME_PRESETS.flat.l1Blur, 'none')
  assert.equal(GLASS_THEME_PRESETS.flat.l2Blur, 'none')
  assert.equal(GLASS_THEME_PRESETS.flat.l3Blur, 'none')

  // Settings validation accepts flat and idle hibernate minutes (0..240)
  assert.equal(DEFAULT_IFRAME_IDLE_HIBERNATE_MINUTES, 10)
  assert.equal(DEFAULT_SETTINGS.iframeIdleHibernateMinutes, 10)
  assert.equal(validateSettingsPatch({ glassPreset: 'flat', iframeIdleHibernateMinutes: 0 }).ok, true)
  assert.equal(validateSettingsPatch({ iframeIdleHibernateMinutes: 15 }).ok, true)
  assert.equal(validateSettingsPatch({ iframeIdleHibernateMinutes: -1 }).ok, false)
  assert.equal(validateSettingsPatch({ iframeIdleHibernateMinutes: 241 }).ok, false)

  const envMerged = mergeSettingsLayers({
    persisted: { iframeIdleHibernateMinutes: 10 },
    env: { DSH_PERSONA_IFRAME_IDLE_HIBERNATE_MINUTES: '20' },
  })
  assert.equal(envMerged.settings.iframeIdleHibernateMinutes, 20)
  assert.ok(envMerged.lockedByEnv.includes('iframeIdleHibernateMinutes'))

  // Injected CSS removes backdrop-filter on .prose-j pre, .code-block, [data-code-block], .turn-capsule while keeping L2 background color
  const obsidianCss = buildGlassThemeInject('obsidian')
  assert.match(
    obsidianCss,
    /\.prose-j pre,\s*\.code-block,\s*\[data-code-block\],\s*\.turn-capsule:not\(\[data-surface="plain"\]\),\s*\.turn-capsule\.sticky\s*\{[^}]*background-color:\s*var\(--dsh-l2-bg[^}]*backdrop-filter:\s*none\s*!important;/,
  )
  assert.ok(obsidianCss.includes('html[data-dsh-anim-paused="1"]'))

  // Client stylesheet defines zero-blur flat preset (including confirm dialog) and animation-pause rules
  const clientSrc = await readFile(path.join(ROOT_DIR, 'client.js'), 'utf8')
  assert.ok(clientSrc.includes('[data-glass-preset="flat"]'))
  assert.ok(clientSrc.includes('.dsh-confirm-backdrop[data-glass-preset="flat"]'))
  assert.ok(clientSrc.includes('.dsh-confirm-dialog'))
  assert.ok(clientSrc.includes('--dsh-glass-blur: 0px;'))
  assert.ok(clientSrc.includes('html[data-dsh-anim-paused="1"]'))
  assert.ok(clientSrc.includes('animation-play-state: paused !important;'))
})

test('boot script pauses animations on blur/hidden, reports draft state, and blocks persona-pixel iframe/canvas at script level only when hidePersonaPixel is enabled', () => {
  const createBootEnv = (hidePersonaPixel) => {
    const html = buildDarkBootScript('http://127.0.0.1:3000', {
      glassPreset: 'obsidian',
      hidePersonaPixel,
    })
    const code = html.match(/^<script>([\s\S]*)<\/script>$/)[1]
    const posted = []
    const winListeners = new Map()
    const docListeners = new Map()
    const observers = []

    class FakeNode {
      constructor(tagName, props = {}) {
        this.nodeType = 1
        this.tagName = String(tagName || 'DIV').toUpperCase()
        this.id = props.id || ''
        this.className = props.className || ''
        this.src = props.src || ''
        this.width = props.width ?? 100
        this.height = props.height ?? 100
        this.attrs = new Map(Object.entries(props.attrs || {}))
        this.children = []
        this.parentNode = null
        this.value = props.value || ''
      }
      getAttribute(k) {
        if (k === 'src') return this.src || null
        return this.attrs.has(k) ? this.attrs.get(k) : null
      }
      appendChild(child) {
        child.parentNode = this
        this.children.push(child)
        return child
      }
      insertBefore(child) {
        child.parentNode = this
        this.children.push(child)
        return child
      }
      removeChild(child) {
        const idx = this.children.indexOf(child)
        if (idx >= 0) {
          this.children.splice(idx, 1)
          child.parentNode = null
        }
        return child
      }
      remove() {
        if (this.parentNode) this.parentNode.removeChild(this)
      }
      querySelectorAll(sel) {
        const out = []
        const walk = (node) => {
          for (const ch of node.children) {
            if (sel === 'iframe' && ch.tagName === 'IFRAME') out.push(ch)
            else if (sel === 'canvas' && ch.tagName === 'CANVAS') out.push(ch)
            else if (sel.includes('persona-pixel') && (ch.id.includes('persona-pixel') || ch.className.includes('persona-pixel') || ch.src.includes('persona-pixel'))) out.push(ch)
            else if (sel.includes('textarea') && ch.tagName === 'TEXTAREA') out.push(ch)
            walk(ch)
          }
        }
        walk(this)
        return out
      }
    }

    class FakeMO {
      constructor(cb) {
        this.cb = cb
        this.disconnected = false
        observers.push(this)
      }
      observe() { this.disconnected = false }
      disconnect() { this.disconnected = true }
    }

    const docEl = new FakeNode('html')
    docEl.classList = { add() {} }
    docEl.dataset = {}
    docEl.style = { setProperty() {} }
    const body = new FakeNode('body')
    docEl.appendChild(body)

    const existingPixelIframe = new FakeNode('iframe', { id: 'persona-pixel', src: '/extensions/persona-pixel/index.html' })
    const existingPixelCanvas = new FakeNode('canvas', { className: 'persona-pixel-canvas', width: 320, height: 240 })
    const composer = new FakeNode('textarea', { value: '' })
    body.appendChild(existingPixelIframe)
    body.appendChild(existingPixelCanvas)
    body.appendChild(composer)

    const doc = {
      hidden: false,
      visibilityState: 'visible',
      documentElement: docEl,
      body,
      querySelectorAll: (sel) => docEl.querySelectorAll(sel),
      addEventListener(type, fn) {
        if (!docListeners.has(type)) docListeners.set(type, new Set())
        docListeners.get(type).add(fn)
      },
    }

    const parentWin = { postMessage(msg) { posted.push(JSON.parse(JSON.stringify(msg))) } }
    const sandbox = {
      URL,
      Node: FakeNode,
      Element: FakeNode,
      MutationObserver: FakeMO,
      window: null,
      parent: parentWin,
      localStorage: { setItem() {}, removeItem() {}, getItem: () => null },
      document: doc,
      location: { origin: 'http://127.0.0.1:18661', pathname: '/a', search: '', hash: '' },
      history: { pushState() {}, replaceState() {} },
      addEventListener(type, fn) {
        if (!winListeners.has(type)) winListeners.set(type, new Set())
        winListeners.get(type).add(fn)
      },
      removeEventListener() {},
    }
    sandbox.window = sandbox
    vm.runInNewContext(code, sandbox)

    return {
      FakeNode,
      docEl,
      doc,
      body,
      composer,
      existingPixelIframe,
      existingPixelCanvas,
      posted,
      winListeners,
      docListeners,
      observers,
      parentWin,
    }
  }

  // 1. Default hidePersonaPixel=false: existing pixel iframe & canvas remain untouched and no pixel observer runs
  const offEnv = createBootEnv(false)
  assert.equal(offEnv.body.children.includes(offEnv.existingPixelIframe), true)
  assert.equal(offEnv.body.children.includes(offEnv.existingPixelCanvas), true)
  assert.equal(offEnv.existingPixelIframe.src, '/extensions/persona-pixel/index.html')
  assert.equal(offEnv.observers.length, 0)

  // Window blur pauses animations; focus resumes
  for (const fn of offEnv.winListeners.get('blur') || []) fn()
  assert.equal(offEnv.docEl.dataset.dshAnimPaused, '1')
  for (const fn of offEnv.winListeners.get('focus') || []) fn()
  assert.equal(offEnv.docEl.dataset.dshAnimPaused, undefined)

  // Typing in composer emits draft-state true, clearing emits false
  offEnv.composer.value = 'unsent draft message'
  for (const fn of offEnv.docListeners.get('input') || []) fn()
  assert.ok(offEnv.posted.some((m) => m.type === 'dsh-persona-draft-state' && m.hasDraft === true))
  offEnv.composer.value = ''
  for (const fn of offEnv.docListeners.get('input') || []) fn()
  assert.ok(offEnv.posted.some((m) => m.type === 'dsh-persona-draft-state' && m.hasDraft === false))

  // 2. hidePersonaPixel=true: immediately neutralizes & removes existing pixel iframe/canvas AND blocks subsequent mounts
  const onEnv = createBootEnv(true)
  assert.equal(onEnv.body.children.includes(onEnv.existingPixelIframe), false)
  assert.equal(onEnv.body.children.includes(onEnv.existingPixelCanvas), false)
  assert.equal(onEnv.existingPixelIframe.src, 'about:blank')
  assert.equal(onEnv.existingPixelCanvas.width, 0)
  assert.equal(onEnv.existingPixelCanvas.height, 0)

  const lateIframe = new onEnv.FakeNode('iframe', { src: 'http://127.0.0.1:18661/persona-pixel/pet.html' })
  onEnv.body.appendChild(lateIframe)
  assert.equal(onEnv.body.children.includes(lateIframe), false, 'appendChild must block new persona-pixel iframe')
  assert.equal(lateIframe.src, 'about:blank')

  const lateCanvas = new onEnv.FakeNode('canvas', { className: 'persona-pixel-stage', width: 200, height: 200 })
  onEnv.body.insertBefore(lateCanvas, null)
  assert.equal(onEnv.body.children.includes(lateCanvas), false, 'insertBefore must block new persona-pixel canvas')
  assert.equal(lateCanvas.width, 0)

  // Normal non-pixel elements still mount normally
  const normalDiv = new onEnv.FakeNode('div', { id: 'chat-message' })
  onEnv.body.appendChild(normalDiv)
  assert.equal(onEnv.body.children.includes(normalDiv), true)

  // Toggling hidePersonaPixel from true -> false via dsh-persona-prefs disconnects observer and allows pixel nodes again
  assert.ok(onEnv.observers.length >= 1)
  assert.equal(onEnv.observers[0].disconnected, false)
  for (const fn of onEnv.winListeners.get('message') || []) {
    fn({
      source: onEnv.parentWin,
      origin: 'http://127.0.0.1:3000',
      data: { type: 'dsh-persona-prefs', hidePersonaPixel: false },
    })
  }
  assert.equal(onEnv.docEl.dataset.dshHidePixel, undefined)
  assert.equal(onEnv.observers[0].disconnected, true, 'disabling hidePersonaPixel must disconnect the pixel MutationObserver')
  const resumedPixel = new onEnv.FakeNode('iframe', { id: 'persona-pixel', src: '/extensions/persona-pixel/index.html' })
  onEnv.body.appendChild(resumedPixel)
  assert.equal(onEnv.body.children.includes(resumedPixel), true, 'after disabling hidePersonaPixel, new pixel iframe mounts normally')
  assert.equal(resumedPixel.src, '/extensions/persona-pixel/index.html')

  // Image/attachment-only draft detection and hibernate-probe reply
  const dock = new onEnv.FakeNode('div', { attrs: { 'data-chat-dock': '1' } })
  const blobPreview = new onEnv.FakeNode('img', { src: 'blob:http://127.0.0.1:18661/img-1' })
  dock.appendChild(blobPreview)
  onEnv.body.appendChild(dock)
  // Extend FakeNode.querySelectorAll in-place for data-chat-dock blob image matching
  const origQsa = onEnv.doc.querySelectorAll
  onEnv.doc.querySelectorAll = (sel) => {
    if (sel.includes('blob:')) return [blobPreview]
    return origQsa(sel)
  }
  for (const fn of onEnv.winListeners.get('message') || []) {
    fn({
      source: onEnv.parentWin,
      origin: 'http://127.0.0.1:3000',
      data: { type: 'dsh-persona-hibernate-probe', probeId: 7 },
    })
  }
  const probeReply = onEnv.posted.find((m) => m.type === 'dsh-persona-hibernate-probe-reply' && m.probeId === 7)
  assert.ok(probeReply, 'boot script must reply to dsh-persona-hibernate-probe')
  assert.equal(probeReply.hasDraft, true, 'blob image preview without text must count as unsent draft')
  assert.equal(probeReply.hasAttachments, true)
  assert.equal(probeReply.isGenerating, false)
})
