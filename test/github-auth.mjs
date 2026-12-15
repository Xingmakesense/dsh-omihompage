/**
 * github-auth: the Device Flow login and the credential store contract, driven
 * with a fake GitHub and an in-memory store. No network, no real token.
 *
 * Run: node test/github-auth.mjs
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GitHubAuth } from '../lib/host/github/auth.js'
import { parseWindowsProxy, windowsProxyFor } from '../lib/host/github/transport.js'

let failures = 0
async function check(name, fn) {
  try { await fn(); console.log('ok   ' + name) } catch (error) { failures += 1; console.error('FAIL ' + name + ': ' + error.message) }
}

/** An in-memory credential store with the four-method contract. */
function memoryStore() {
  let plain = null
  return {
    exists: async () => plain !== null,
    read: async () => plain,
    write: async (value, beforeCommit = () => {}) => { beforeCommit(); plain = value },
    remove: async () => { plain = null },
  }
}

/** A fake GitHub OAuth + API: records every request and answers from scripts. */
function fakeGitHub(script) {
  const calls = []
  const fetch = async (url, init = {}) => {
    const body = init.body instanceof URLSearchParams ? Object.fromEntries(init.body) : {}
    calls.push({ url, body })
    const answer = script(url, body, calls.length)
    if (answer instanceof Error) throw answer
    return { ok: answer.ok !== false, status: answer.status || 200, headers: { get: () => null }, json: async () => answer.json ?? {} }
  }
  return { fetch, calls }
}

const root = await mkdtemp(join(tmpdir(), 'dsh-omihompage-auth-'))
const sleep = async () => {}

await check('clientId is read from oauth.json, else the environment, else empty', async () => {
  const auth = new GitHubAuth(root, { store: memoryStore(), fetch: async () => { throw new Error('unused') } })
  assert.equal(await auth.clientId(), '')
  await auth.configure('Iv1.abcdef123456')
  assert.equal(JSON.parse(await readFile(join(root, 'oauth.json'), 'utf8')).clientId, 'Iv1.abcdef123456')
  assert.equal(await auth.clientId(), 'Iv1.abcdef123456')
})

await check('the Client ID and credential presence caches are dropped by the writes that change them', async () => {
  const store = memoryStore()
  const auth = new GitHubAuth(root, { store, fetch: async () => { throw new Error('unused') }, sleep })
  assert.equal(await auth.hasCredential(), false)
  await store.write('{"access_token":"x"}')
  // The store changed behind the cache's back; a write through the auth does not.
  assert.equal(await auth.hasCredential(), false, 'a cached "absent" answer is reused')
  await auth.logout()
  assert.equal(await auth.hasCredential(), false, 'log out drops the cache and re-reads')
  await auth.configure('Iv1.abcdef123456')
  assert.equal(await auth.clientId(), 'Iv1.abcdef123456', 'a fresh configure is visible at once')
})

await check('configure rejects a malformed Client ID and refuses during a login', async () => {
  const auth = new GitHubAuth(root, { store: memoryStore(), fetch: async () => { throw new Error('unused') } })
  await assert.rejects(auth.configure('bad id!'), /valid OAuth App Client ID/)
  auth.login = { state: 'waiting', code: 'ABC' }
  await assert.rejects(auth.configure('Iv1.abcdef123456'), /Finish or cancel/)
})

await check('a login without a Client ID fails before any request', async () => {
  const empty = await mkdtemp(join(tmpdir(), 'dsh-omihompage-auth-empty-'))
  const gh = fakeGitHub(() => ({ json: {} }))
  const auth = new GitHubAuth(empty, { store: memoryStore(), fetch: gh.fetch })
  await assert.rejects(auth.start(), /Client ID/)
  assert.equal(gh.calls.length, 0)
  assert.equal(auth.login.state, 'error')
})

await check('the device flow stores the token and reports the waiting state with the code', async () => {
  const gh = fakeGitHub((url, body, n) => {
    if (url.endsWith('/device/code')) return { json: { device_code: 'd', user_code: 'ABCD-1234', interval: 1, expires_in: 600 } }
    if (url.endsWith('/access_token')) return n < 3 ? { json: { error: 'authorization_pending' } }
      : { json: { access_token: 'gho_test', refresh_token: 'ghr_test', expires_in: 28800, refresh_token_expires_in: 15897600 } }
    return { json: {} }
  })
  const store = memoryStore()
  const auth = new GitHubAuth(root, { store, fetch: gh.fetch, sleep })
  const state = await auth.start()
  assert.equal(state.state, 'waiting')
  assert.equal(state.code, 'ABCD-1234')
  await auth.task
  assert.equal(auth.login.state, 'complete')
  const saved = JSON.parse(await store.read())
  assert.equal(saved.access_token, 'gho_test')
  assert.equal(saved.refresh_token, 'ghr_test')
  assert.equal(saved.clientId, 'Iv1.abcdef123456')
  assert.equal(await auth.token(), 'gho_test')
  assert.ok(gh.calls.every((call) => call.body.client_id === 'Iv1.abcdef123456'))
  assert.equal(gh.calls[0].body.scope, 'repo offline_access')
})

await check('a refused login ends in the error state with GitHub\'s reason', async () => {
  const gh = fakeGitHub((url) => url.endsWith('/device/code')
    ? { json: { device_code: 'd', user_code: 'X', interval: 1, expires_in: 600 } }
    : { json: { error: 'access_denied' } })
  const auth = new GitHubAuth(root, { store: memoryStore(), fetch: gh.fetch, sleep })
  await auth.start()
  await auth.task
  assert.equal(auth.login.state, 'error')
  assert.match(auth.login.message, /cancelled/)
})

await check('cancel aborts a waiting login and never stores a token', async () => {
  const store = memoryStore()
  const auth = new GitHubAuth(root, { store, fetch: fakeGitHub((url) => url.endsWith('/device/code')
    ? { json: { device_code: 'd', user_code: 'X', interval: 1, expires_in: 600 } }
    : { json: { error: 'authorization_pending' } }).fetch, sleep: async () => { auth.cancel() } })
  await auth.start()
  await auth.task
  assert.equal(auth.login.state, 'idle')
  assert.equal(await store.exists(), false)
})

await check('an expired token is renewed with the refresh token, once', async () => {
  const store = memoryStore()
  await store.write(JSON.stringify({ access_token: 'old', refresh_token: 'r1', clientId: 'Iv1.abcdef123456', expiresAt: Date.now() - 1000 }))
  const gh = fakeGitHub((url, body) => url.endsWith('/access_token') && body.grant_type === 'refresh_token'
    ? { json: { access_token: 'new', refresh_token: 'r2', expires_in: 28800 } }
    : { json: {} })
  const auth = new GitHubAuth(root, { store, fetch: gh.fetch, sleep })
  assert.equal(await auth.token(), 'new')
  assert.equal(JSON.parse(await store.read()).refresh_token, 'r2')
  assert.equal(gh.calls.length, 1)
})

await check('refreshAfter401 renews only when the rejected token is the stored one', async () => {
  const store = memoryStore()
  await store.write(JSON.stringify({ access_token: 'current', refresh_token: 'r' }))
  const auth = new GitHubAuth(root, { store, fetch: fakeGitHub(() => ({ json: {} })).fetch, sleep })
  assert.equal(await auth.refreshAfter401('other'), 'current')
})

await check('logout forgets the credential', async () => {
  const store = memoryStore()
  const auth = new GitHubAuth(root, { store, fetch: async () => { throw new Error('unused') }, sleep })
  await store.write('{"access_token":"x"}')
  await auth.logout()
  assert.equal(await store.exists(), false)
  await assert.rejects(auth.credential(), (error) => error.status === 401)
})

await check('the Windows system proxy parser honours the fixed proxy and the bypass list', async () => {
  const listing = '\r\nHKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings\r\n    ProxyEnable    REG_DWORD    0x1\r\n    ProxyServer    REG_SZ    127.0.0.1:7890\r\n    ProxyOverride    REG_SZ    localhost;127.*;*.internal;<local>\r\n'
  const settings = parseWindowsProxy(listing)
  assert.equal(settings.http, 'http://127.0.0.1:7890/')
  assert.equal(settings.https, 'http://127.0.0.1:7890/')
  assert.equal(windowsProxyFor(settings, 'https://api.github.com/x'), 'http://127.0.0.1:7890/')
  assert.equal(windowsProxyFor(settings, 'https://tools.internal/x'), undefined)
  assert.equal(windowsProxyFor(settings, 'http://localhost:3000/'), undefined)
  assert.equal(parseWindowsProxy(listing.replace('ProxyEnable    REG_DWORD    0x1', 'ProxyEnable    REG_DWORD    0x0')), undefined)
  assert.equal(parseWindowsProxy(listing.replace('ProxyOverride    REG_SZ    localhost;127.*;*.internal;<local>', 'ProxyOverride    REG_SZ    \r\n    AutoConfigURL    REG_SZ    http://pac')), undefined)
})

if (failures > 0) { console.error('github-auth: ' + failures + ' failure(s)'); process.exit(1) }
console.log('github-auth: all assertions passed')
