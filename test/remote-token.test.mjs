import test from 'node:test'
import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, open, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'

// node:test isolates test files. Set the home before importing path constants.
const home = await mkdtemp(path.join(tmpdir(), 'panel-token-'))
process.env.HOME = process.env.USERPROFILE = home
assert.equal(homedir(), home)
for (const key of ['PERSONA_TOKEN', 'DSH_PERSONA_TOKEN', 'DSH_PERSONA_SETTINGS_FILE', 'PERSONA_URL']) {
  delete process.env[key]
}
test.after(() => rm(home, { recursive: true, force: true }))
const { apply, clearPersonaConfigCache, SETTINGS_PATH, TOKEN_PATH, readLocalPersonaConfig, serveLocalFile } = await import('../index.mjs')
const dir = path.join(home, '.dsh', 'data', 'dsh-persona-panel')
const file = path.join(dir, 'persona-token')
const hub = path.join(home, '.persona', 'hub.json')
const settings = path.join(dir, 'settings.json')

test('token precedence, trimming, live rotation and fallback with cached hub address', async () => {
  await mkdir(path.dirname(hub), { recursive: true })
  await mkdir(dir, { recursive: true })
  await writeFile(hub, JSON.stringify({ token: ' hub-secret ', listen: '127.0.0.1:19000' }))
  await writeFile(file, ' file-secret\n')
  const env = { PERSONA_TOKEN: ' first ', DSH_PERSONA_TOKEN: ' second ' }
  async function expectToken(source, value) {
    const cfg = await readLocalPersonaConfig({ env, cacheTtlMs: 60000 })
    assert.equal(cfg.tokenSource, source)
    assert.equal(cfg.token, value)
    assert.equal(cfg.port, 19000)
  }
  await expectToken('env', 'first')
  env.PERSONA_TOKEN = ' '
  await expectToken('env', 'second')
  delete env.DSH_PERSONA_TOKEN
  await expectToken('file', 'file-secret')
  await writeFile(file, ' next-secret\n')
  await expectToken('file', 'next-secret')
  await writeFile(file, '  ')
  await expectToken('hub.json', 'hub-secret')
  await rm(file)
  await expectToken('hub.json', 'hub-secret')
  await rm(hub)
  clearPersonaConfigCache()
  const missing = await readLocalPersonaConfig({ env })
  assert.equal(missing.token, null)
  assert.equal(missing.tokenSource, 'none')
})

test('credential route and settings expose only status, enforce write checks and protect preview', async (t) => {
  const routes = new Map()
  const ctx = {
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') t.after(dispose) },
    inject(_, cb) { cb(ctx) },
    get() { return { fetch: { register(route) { routes.set(route.path, route) } } } },
  }
  apply(ctx)
  assert.equal(TOKEN_PATH, '/api/dsh-persona-panel/token')
  async function call(route, method, body, status = 200, headers = {}, requestOrigin = 'http://localhost:3000') {
    const res = await routes.get(route).fetch(new Request(requestOrigin + route, {
      method, headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    }))
    assert.equal(res.status, status)
    assert.equal(res.headers.get('cache-control'), 'no-store')
    const raw = await res.text()
    assert.doesNotMatch(raw, /-secret|"token"\s*:/i)
    return JSON.parse(raw)
  }
  async function check(source) {
    const data = await call(SETTINGS_PATH, 'GET')
    assert.equal(data.tokenConfigured, source !== 'none')
    assert.equal(data.tokenSource, source)
    assert.deepEqual(Object.keys(data).filter(k => /token/i.test(k)).sort(), ['tokenConfigured', 'tokenSource'])
  }
  await check('none')
  const body = { token: ' file-secret ' }
  await call(TOKEN_PATH, 'GET', undefined, 405)
  assert.equal((await call(TOKEN_PATH, 'PUT', body, 403, { origin: 'http://other.test' })).error, 'invalid-origin')
  for (const host of ['other.test:3000', '127.0.0.1:3001']) {
    const headers = { host, origin: 'http://localhost:3000' }
    assert.equal((await call(TOKEN_PATH, 'POST', body, 403, headers)).error, 'invalid-origin')
    await call(SETTINGS_PATH, 'PUT', { autoLanding: false }, 403, headers)
  }
  await call(TOKEN_PATH, 'POST', body, 403, { 'sec-fetch-site': 'cross-site' })
  assert.equal((await call(TOKEN_PATH, 'PUT', body, 415, { 'content-type': 'text/plain' })).error, 'unsupported-content-type')
  await call(TOKEN_PATH, 'PUT', { token: null }, 400)
  await call(TOKEN_PATH, 'PUT', { token: 'bad\r\nheader' }, 400)
  await assert.rejects(stat(file), { code: 'ENOENT' })
  await t.test('Windows Electron origins and loopback aliases work for token writes and settings reads', async () => {
    const ipv4 = 'http://127.0.0.1:51363'
    const localhost = 'http://localhost:51363'
    const internal = 'http://dsh.internal'
    const host = '127.0.0.1:54321'
    await call(SETTINGS_PATH, 'GET', undefined, 200, { host }, internal)
    const cases = [
      [ipv4, { origin: 'http://dsh.internal', host: 'dsh.internal', 'sec-fetch-site': 'cross-site' }, 200],
      [ipv4, { origin: 'https://dsh.internal', 'sec-fetch-site': 'same-site' }, 200],
      [ipv4, { origin: localhost, host: '[::1]:51363', 'sec-fetch-site': 'cross-site' }, 200],
      [localhost, { origin: ipv4, host: '127.0.0.1:51363' }, 200],
      [ipv4, { origin: 'http://[::1]:51363', 'sec-fetch-site': 'same-site' }, 200],
      ['http://[::1]:51363', { origin: localhost }, 200],
      ['http://dsh.internal:51363', { origin: localhost, host: '[::1]:51363' }, 200],
      [internal, { host, origin: 'http://127.0.0.1:54321' }, 200],
      [internal, { host, referer: 'https://localhost:54321/settings' }, 200],
      [internal, { host: 'localhost:54321', origin: 'http://127.0.0.1:54321' }, 200],
      [internal, { host: '[::1]:54321', origin: internal, 'sec-fetch-site': 'cross-site' }, 200],
      [internal, { host: 'dsh.internal:65535', origin: 'https://[::1]:1' }, 200],
      [internal, { host: 'localhost:1', origin: 'http://localhost:65535' }, 200],
      [internal, { host: '[::1]', origin: 'https://localhost' }, 200],
      [internal, { host: '127.0.0.1', origin: 'dsh://desktop' }, 200],
      [internal, { host: '127.0.0.1:52619', origin: 'dsh-app://app' }, 200],
      [internal, { host: '127.0.0.1:52619', referer: 'dsh-app://app/' }, 200],
      [internal, { host: '127.0.0.1:52619', referer: 'dsh-app://app/index.html' }, 200],
      [internal, { host: 'localhost', origin: 'electron://app' }, 200],
      [internal, { host: 'localhost', origin: 'app://desktop' }, 200],
      [internal, { host: '127.0.0.1:52619', referer: 'file:///Users/test/evil.html' }, 403],
      [internal, { host: 'evil.example:54321' }, 403],
      [internal, { host: '127.0.0.1:99999' }, 403],
      [internal, { host: '[::1]:0' }, 403],
      [internal, { host: 'dsh.internal:0' }, 403],
      [internal, { host, origin: 'https://evil.example' }, 403],
      [internal, { host, referer: 'https://evil.example/settings' }, 403],
      [internal, { host, origin: 'http://localhost:0' }, 403],
      [internal, { host, referer: 'http://127.0.0.1:65536/settings' }, 403],
      [ipv4, { origin: 'https://evil.example', 'sec-fetch-site': 'same-origin' }, 403],
      [ipv4, { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }, 403],
      [ipv4, { origin: 'http://localhost:51364', 'sec-fetch-site': 'same-site' }, 403],
      [ipv4, { origin: 'https://localhost:51363' }, 403],
      [ipv4, { origin: 'http://dsh.internal:51363', host: 'dsh.internal:51363' }, 200],
      [ipv4, { origin: localhost, host: 'evil.example:51363' }, 403],
      [ipv4, { origin: 'http://dsh.internal', host: '[::1]:51364', 'sec-fetch-site': 'cross-site' }, 403],
      [ipv4, { host: 'dsh.internal', 'sec-fetch-site': 'cross-site' }, 403],
      [ipv4, { origin: ipv4, 'sec-fetch-site': 'cross-site' }, 200],
      ['https://remote.example', { origin: 'https://dsh.internal', 'sec-fetch-site': 'cross-site' }, 403],
      ['https://remote.example', { host: 'dsh.internal' }, 403],
    ]
    for (const [target, headers, status] of cases) {
      const saved = await call(TOKEN_PATH, 'PUT', body, status, headers, target)
      const settings = await call(SETTINGS_PATH, 'GET', undefined, status, headers, target)
      if (status === 200) {
        assert.deepEqual(saved, { ok: true, tokenConfigured: true, tokenSource: 'file' })
        assert.equal(settings.tokenSource, 'file')
      } else {
        assert.equal(saved.error, 'invalid-origin')
        assert.equal(settings.ok, false)
      }
    }
  })
  await t.test('settings GET falls back to Referer and reports only safe rejection categories', async () => {
    const target = 'http://127.0.0.1:51363'
    const crossSite = { 'sec-fetch-site': 'cross-site' }
    const getSettings = (headers, status = 200) =>
      call(SETTINGS_PATH, 'GET', undefined, status, headers, target)

    await getSettings({ ...crossSite, referer: 'http://dsh.internal/' })
    await getSettings({ origin: 'http://dsh.internal:51363' })
    await getSettings({ referer: 'http://localhost:51363/settings?local=1', 'sec-fetch-site': 'same-site' })
    await getSettings({ ...crossSite, origin: 'dsh://desktop' })
    await getSettings({ ...crossSite, origin: 'dsh-app://app' })
    await getSettings({ referer: 'dsh-app://app/', host: '127.0.0.1:51363' })
    await getSettings({ referer: 'app://desktop/settings', 'sec-fetch-site': 'same-site' })
    await getSettings({ ...crossSite, origin: 'http://dsh.internal', referer: 'https://evil.example/' })

    const failures = [
      [{ ...crossSite, referer: 'https://evil.example/' },
        '拒绝非同源读取请求 [site=cross-site, origin=referer-untrusted, host=missing]'],
      [{ ...crossSite, referer: 'http://dsh.internal/', origin: 'https://evil.example' },
        '拒绝非同源读取请求 [site=cross-site, origin=origin-untrusted, host=missing]'],
      [{ ...crossSite, host: 'dsh.internal:51363' },
        '拒绝跨站读取请求 [site=cross-site, origin=missing, host=trusted]'],
      [{ ...crossSite, referer: 'http://dsh.internal/', host: 'host-secret.example:51363' },
        '拒绝无效的读取请求 Host [site=cross-site, origin=referer-trusted, host=untrusted]'],
      [{ 'sec-fetch-site': 'site-secret', referer: 'https://user-secret:password-secret@host-secret.example/path-secret?token=query-secret#fragment-secret' },
        '拒绝非同源读取请求 [site=invalid, origin=referer-untrusted, host=missing]'],
    ]
    for (const [headers, error] of failures) {
      assert.deepEqual(await getSettings(headers, 403), { ok: false, error })
    }
  })
  for (const [requestHost, host] of [['localhost', '127.0.0.1'], ['127.0.0.1', 'LOCALHOST']]) {
    const origin = `http://${requestHost}:3000`
    assert.deepEqual(await call(TOKEN_PATH, 'PUT', body, 200, { host: `${host}:3000`, origin }, origin),
      { ok: true, tokenConfigured: true, tokenSource: 'file' })
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), {
      version: 1,
      token: 'file-secret',
      origin: 'loopback',
    })
  }
  await check('file')
  // Local loopback-bound file token must NOT leak to a remote upstream
  const remoteUnbound = await readLocalPersonaConfig({ settings: { personaUrl: 'https://hub.example.org', allowRemote: true } })
  assert.equal(remoteUnbound.baseUrl, 'https://hub.example.org')
  assert.equal(remoteUnbound.token, null)
  assert.equal(remoteUnbound.tokenSource, 'none')

  // Saving token bound to https://hub.example.org matches that exact origin only
  assert.deepEqual(
    await call(TOKEN_PATH, 'PUT', { token: ' file-secret ', personaUrl: 'https://hub.example.org' }),
    { ok: true, tokenConfigured: true, tokenSource: 'file' },
  )
  const remote = await readLocalPersonaConfig({ settings: { personaUrl: 'https://hub.example.org', allowRemote: true } })
  assert.equal(remote.baseUrl, 'https://hub.example.org')
  assert.equal(remote.token, 'file-secret')
  assert.equal(remote.tokenSource, 'file')

  // Switching to a different remote origin must NOT reuse hub.example.org's token
  const otherRemote = await readLocalPersonaConfig({ settings: { personaUrl: 'https://hub-two.example.org', allowRemote: true } })
  assert.equal(otherRemote.token, null)
  assert.equal(otherRemote.tokenSource, 'none')

  // Non-HTTPS remote URLs are rejected on token write and never receive tokens
  assert.equal(
    (await call(TOKEN_PATH, 'PUT', { token: 'file-secret', personaUrl: 'http://hub.example.org' }, 400)).error,
    'remote-https-required',
  )
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o777, 0o600)
  if (process.platform !== 'win32') await chmod(file, 0o644)
  await call(TOKEN_PATH, 'POST', { token: 'rotated-secret' })
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o777, 0o600)

  const handle = await open(file, 'r')
  const handlePrototype = Object.getPrototypeOf(handle)
  await handle.close()
  await t.test('Windows saves without calling FileHandle.chmod', async (t) => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')
    const chmodMock = t.mock.method(handlePrototype, 'chmod', async () => {
      throw Object.assign(new Error('chmod unavailable'), { code: 'ENOSYS' })
    })
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' })
    try {
      await call(TOKEN_PATH, 'PUT', { token: 'windows-secret' })
    } finally {
      Object.defineProperty(process, 'platform', platform)
    }
    assert.equal(chmodMock.mock.callCount(), 0)
    assert.equal(JSON.parse(await readFile(file, 'utf8')).token, 'windows-secret')
  })
  for (const code of ['ENOSYS', 'EOPNOTSUPP']) {
    await t.test(`${code} from FileHandle.chmod permits saving`, { skip: process.platform === 'win32' }, async (t) => {
      const chmodMock = t.mock.method(handlePrototype, 'chmod', async () => {
        throw Object.assign(new Error('chmod unavailable'), { code })
      })
      await call(TOKEN_PATH, 'PUT', { token: 'fallback-secret' })
      assert.equal(chmodMock.mock.callCount(), 1)
      assert.equal(JSON.parse(await readFile(file, 'utf8')).token, 'fallback-secret')
      assert.equal((await stat(file)).mode & 0o777, 0o600)
    })
  }
  await call(TOKEN_PATH, 'PUT', { token: 'rotated-secret' })
  await t.test('failed writes log only the error code and return a safe API error', async (t) => {
    const debugLog = process.env.DSH_PERSONA_DEBUG_LOG
    process.env.DSH_PERSONA_DEBUG_LOG = '1'
    t.after(() => {
      if (debugLog === undefined) delete process.env.DSH_PERSONA_DEBUG_LOG
      else process.env.DSH_PERSONA_DEBUG_LOG = debugLog
    })
    const warn = t.mock.method(console, 'warn', () => {})
    t.mock.method(handlePrototype, 'writeFile', async (token) => {
      throw Object.assign(new Error(`Unable to write ${token}`), { code: 'EACCES' })
    })
    assert.deepEqual(await call(TOKEN_PATH, 'PUT', { token: 'unwritable-secret' }, 500),
      { ok: false, error: 'token-write-failed' })
    assert.equal(warn.mock.callCount(), 1)
    assert.deepEqual(JSON.parse(warn.mock.calls[0].arguments[1]), {
      level: 'warn', scope: 'dsh-persona-panel', stage: 'route.token',
      message: 'Failed to write Persona credential', code: 'EACCES',
    })
    assert.equal(JSON.parse(await readFile(file, 'utf8')).token, 'rotated-secret')
    assert.equal((await readdir(dir)).some(name => name.endsWith('.tmp')), false)
  })
  for (const suffix of ['', '.deadbeef.tmp']) {
    const res = await serveLocalFile({ url: 'http://localhost/file?raw=1&path=' + encodeURIComponent(file + suffix) }, { allowedRoots: [dir] })
    assert.equal(res.status, 403)
  }
  await call(SETTINGS_PATH, 'POST', body, 400)
  await call(SETTINGS_PATH, 'PUT', { settings: body }, 400)
  await call(SETTINGS_PATH, 'PUT', { autoLanding: false })
  assert.doesNotMatch(await readFile(settings, 'utf8'), /token|-secret/i)
  for (const key of ['PERSONA_TOKEN', 'DSH_PERSONA_TOKEN']) {
    process.env[key] = 'env-secret'
    await check('env')
    await call(TOKEN_PATH, 'PUT', body, 409)
    await call(TOKEN_PATH, 'PUT', { token: '' }, 409)
    assert.equal(JSON.parse(await readFile(file, 'utf8')).token, 'rotated-secret')
    delete process.env[key]
  }
  await mkdir(path.dirname(hub), { recursive: true })
  await writeFile(hub, JSON.stringify({ token: 'hub-secret' }))
  assert.equal((await call(TOKEN_PATH, 'PUT', { token: '' })).tokenSource, 'hub.json')
  await assert.rejects(stat(file), { code: 'ENOENT' })
  await check('hub.json')
})
