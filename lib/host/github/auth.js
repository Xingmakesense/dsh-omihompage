/**
 * GitHub OAuth Device Flow: the only login this plugin offers, because it
 * needs no Client Secret and no redirect server.
 *
 * The flow: `start()` asks GitHub for a device code, shows the user code,
 * then polls the token endpoint until the user authorizes (or the code
 * expires). One login runs at a time; `cancel()` aborts it. A refresh token,
 * when GitHub returns one, is renewed one minute before expiry and after a
 * 401, so a long-lived install stays signed in without a timer: every
 * renewal is triggered by a request that needed the token.
 *
 * The OAuth App Client ID is public, not a secret. It is read from the
 * plugin's storage (`oauth.json`), else from `DSH_GITHUB_CLIENT_ID`.
 *
 * @module dsh-omihompage/host/github/auth
 */
import { setTimeout as delay } from 'node:timers/promises'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { credentialStore } from './credentials.js'

let authTmpSeq = 0

const AUTHORIZE_URL = 'https://github.com/login/device'
const DEVICE_CODE_URL = 'https://github.com/login/device/code'
const ACCESS_TOKEN_URL = 'https://github.com/login/oauth/access_token'
const SCOPE = 'repo offline_access'
const ACTIVE = new Set(['preparing', 'waiting'])
/** How long a small file read (the Client ID, the credential's presence) is reused. */
const GhCacheMs = 5000

export class GitHubAuth {
  /**
   * @param root - the plugin's GitHub storage directory.
   * @param options - `{ fetch, store, sleep, now }`; test seams.
   */
  constructor(root, options = {}) {
    this.root = root
    this.fetch = options.fetch || fetch
    this.store = options.store || credentialStore(root, options.storeOptions)
    this.sleep = options.sleep || ((ms, signal) => delay(ms, undefined, { signal }))
    this.now = options.now || Date.now
    this.login = { state: 'idle' }
    this.epoch = 0
    /** `{ value, at }` for the Client ID and the credential presence, or null. */
    this.clientIdCache = null
    this.credentialCache = null
    this.task = null
    this.mutation = null
    this.refreshing = null
  }

  /** @returns the configured OAuth App Client ID, or ''. */
  async clientId() {
    var cached = this.clientIdCache
    if (cached !== null && Date.now() - cached.at < GhCacheMs) return cached.value
    var value = ''
    try { value = JSON.parse(await readFile(path.join(this.root, 'oauth.json'), 'utf8')).clientId } catch { /* fall through */ }
    if (!value && process.env.DSH_GITHUB_CLIENT_ID) value = process.env.DSH_GITHUB_CLIENT_ID
    this.clientIdCache = { value: value, at: Date.now() }
    return value
  }

  /** Persist the Client ID. @param clientId - the OAuth App's public Client ID. */
  async configure(clientId) {
    if (!/^[A-Za-z0-9_.-]{5,120}$/.test(clientId)) throw new Error('Enter a valid OAuth App Client ID.')
    if (ACTIVE.has(this.login.state)) throw new Error('Finish or cancel the current login first.')
    await mkdir(this.root, { recursive: true })
    const target = path.join(this.root, 'oauth.json')
    const temp = target + '.' + process.pid + '.' + (++authTmpSeq) + '.tmp'
    await writeFile(temp, JSON.stringify({ clientId }), { mode: 0o600 })
    try { await rename(temp, target) }
    catch (error) {
      await unlink(temp).catch(() => {})
      throw error
    }
    this.clientIdCache = { value: clientId, at: Date.now() }
  }

  /** @returns whether a credential file exists at all. */
  async hasCredential() {
    var cached = this.credentialCache
    if (cached !== null && Date.now() - cached.at < GhCacheMs) return cached.value
    var value = false
    try { value = await this.store.exists() } catch { value = false }
    this.credentialCache = { value: value, at: Date.now() }
    return value
  }

  /** @returns the parsed credential document; rejects with status 401 when absent. */
  async credential() {
    let plain
    try { plain = await this.store.read() } catch (error) {
      throw error.status ? error : Object.assign(new Error('The local GitHub credential cannot be read.'), { status: 503 })
    }
    if (plain === null) throw Object.assign(new Error('Sign in to GitHub first.'), { status: 401 })
    if (typeof plain !== 'string' || !plain.trim()) {
      throw Object.assign(new Error('The local GitHub credential is empty. Sign in again.'), { status: 401 })
    }
    let data
    if (plain.startsWith('{')) {
      try { data = JSON.parse(plain) } catch { throw Object.assign(new Error('The local GitHub credential is damaged. Sign in again.'), { status: 401 }) }
    } else data = { access_token: plain }
    if (typeof data?.access_token !== 'string' || !data.access_token.trim()) {
      throw Object.assign(new Error('The local GitHub credential is invalid. Sign in again.'), { status: 401 })
    }
    return data
  }

  /** Serialize credential writes so two logins cannot interleave. */
  mutate(fn) {
    const task = (this.mutation ?? Promise.resolve()).catch(() => {}).then(fn)
    this.mutation = task
    return task
  }

  /** Store a token response. @returns the access token. */
  async save(response, epoch, clientId) {
    if (typeof response.access_token !== 'string' || !response.access_token.trim()) throw new Error('GitHub returned no usable credential. Sign in again.')
    const data = {
      access_token: response.access_token,
      clientId,
      ...(typeof response.refresh_token === 'string' ? { refresh_token: response.refresh_token } : {}),
      ...(Number(response.expires_in) > 0 ? { expiresAt: this.now() + Number(response.expires_in) * 1000 } : {}),
      ...(Number(response.refresh_token_expires_in) > 0 ? { refreshExpiresAt: this.now() + Number(response.refresh_token_expires_in) * 1000 } : {}),
    }
    const checkCurrent = () => { if (epoch !== this.epoch) throw new DOMException('The login was cancelled.', 'AbortError') }
    await this.mutate(async () => {
      checkCurrent()
      await this.store.write(JSON.stringify(data), checkCurrent)
    })
    this.credentialCache = null
    return data.access_token
  }

  /** @returns a valid access token, renewing an expiring one first. */
  async token() {
    const data = await this.credential()
    if (!ACTIVE.has(this.login.state) && data.refresh_token && data.expiresAt && this.now() >= data.expiresAt - 60000) return this.refresh(data)
    return data.access_token
  }

  /**
   * Called by the client after a 401: renew when the rejected token is still
   * the stored one, so a request is retried once with a fresh token.
   * @returns the renewed token, or null when renewal is not possible.
   */
  async refreshAfter401(rejected) {
    if (ACTIVE.has(this.login.state)) return null
    const data = await this.credential()
    if (data.access_token !== rejected) return data.access_token
    if (!data.refresh_token) return null
    return this.refresh(data)
  }

  /** Renew the access token with the stored refresh token; never replayed blindly. */
  refresh(data) {
    if (this.refreshing) return this.refreshing
    const epoch = this.epoch
    const controller = new AbortController()
    const run = (async () => {
      if (data.refreshExpiresAt && this.now() >= data.refreshExpiresAt) {
        throw Object.assign(new Error('The GitHub refresh credential has expired. Sign in again.'), { status: 401 })
      }
      const response = await this.request(ACCESS_TOKEN_URL, {
        client_id: data.clientId ?? await this.clientId(), grant_type: 'refresh_token', refresh_token: data.refresh_token,
      }, { signal: controller.signal, attempts: 1 })
      if (response.error || !response.refresh_token) {
        throw Object.assign(new Error('The GitHub login has expired. Sign in again.'), { status: 401 })
      }
      return this.save(response, epoch, data.clientId ?? await this.clientId())
    })()
    this.refreshing = run.finally(() => { this.refreshing = null })
    return this.refreshing
  }

  /**
   * One OAuth endpoint call with bounded retries.
   * @param url - the GitHub OAuth endpoint.
   * @param fields - form fields.
   * @param options - `{ signal, attempts, deadline, onRetry }`.
   * @returns the JSON response.
   */
  async request(url, fields, { signal, attempts = 3, deadline = Infinity, onRetry = () => {} } = {}) {
    for (let attempt = 0; ; attempt += 1) {
      signal?.throwIfAborted()
      const remaining = deadline - this.now()
      if (remaining <= 0) throw Object.assign(new Error('The device authorization has expired. Sign in again.'), { reason: 'expired_token' })
      try {
        const timeout = AbortSignal.timeout(Math.max(1, Math.min(30000, Math.ceil(remaining))))
        const response = await this.fetch(url, {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams(fields),
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
          redirect: 'error',
        })
        if (!response.ok) {
          await response.body?.cancel()
          throw Object.assign(new Error('The GitHub authorization service is unavailable (' + response.status + ').'), {
            status: response.status, retryable: response.status === 429 || response.status >= 500,
            retryAfter: Number(response.headers.get('retry-after')) || 0,
          })
        }
        try { return await response.json() } catch {
          throw Object.assign(new Error('GitHub returned incomplete authorization data.'), { retryable: true })
        }
      } catch (error) {
        if (signal?.aborted) throw signal.reason
        const failure = error.reason || error.status ? error : Object.assign(error, { retryable: error.name === 'TypeError' || error.name === 'TimeoutError' })
        if (!failure.retryable || attempt + 1 >= attempts) throw failure
        const wait = Math.max(1000 * 2 ** Math.min(attempt, 4), (failure.retryAfter ?? 0) * 1000)
        if (this.now() + wait >= deadline) throw Object.assign(new Error('The device authorization has expired. Sign in again.'), { reason: 'expired_token' })
        onRetry(failure)
        await this.sleep(wait, signal)
      }
    }
  }

  /**
   * Start a device-flow login. Resolves with the `waiting` state as soon as the
   * user code exists; the polling continues in the background and `this.login`
   * reports its progress.
   * @returns the login state: `{ state, code?, url?, message? }`.
   */
  async start() {
    if (ACTIVE.has(this.login.state)) return this.login
    const epoch = ++this.epoch
    this.controller?.abort()
    this.login = { state: 'preparing' }
    let clientId
    try {
      clientId = await this.clientId()
      if (!clientId) throw new Error('Configure a GitHub OAuth App Client ID (with Device Flow enabled) first.')
    } catch (error) {
      this.login = { state: 'error', message: error.message }
      throw error
    }
    // The device code is awaited here so the caller gets the user code in one
    // round-trip; only the polling for the token continues in the background.
    let device
    try {
      device = await this.request(DEVICE_CODE_URL, { client_id: clientId, scope: SCOPE }, { signal: this.controller?.signal })
    } catch (error) {
      if (epoch !== this.epoch) return this.login
      this.login = { state: 'error', message: error.message }
      throw error
    }
    if (epoch !== this.epoch) return this.login
    if (device.error || !device.device_code || !device.user_code) {
      const error = Object.assign(new Error('GitHub refused to start the login. Check the Client ID and that Device Flow is enabled.'), { reason: device.error })
      this.login = { state: 'error', message: error.message }
      throw error
    }
    const controller = new AbortController()
    this.controller = controller
    const signal = controller.signal
    this.login = { state: 'waiting', code: device.user_code, url: AUTHORIZE_URL }
    this.task = (async () => {
      try {
        const notify = (error) => {
          if (epoch === this.epoch) this.login = { ...this.login, message: error.message + ' Retrying automatically…' }
        }
        let interval = Math.max(5, Number(device.interval) || 5)
        let failures = 0
        const deadline = this.now() + Math.min(900, Number(device.expires_in) || 900) * 1000
        while (this.now() < deadline) {
          const wait = Math.max(interval, Math.min(60, interval * 2 ** Math.min(failures, 4))) * 1000
          if (this.now() + wait >= deadline) break
          await this.sleep(wait, signal)
          signal.throwIfAborted()
          if (this.now() >= deadline) break
          let response
          try {
            response = await this.request(ACCESS_TOKEN_URL, {
              client_id: clientId, device_code: device.device_code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
            }, { signal, attempts: 1, deadline })
          } catch (error) {
            if (signal.aborted || !error.retryable) throw error
            failures += 1
            interval = Math.max(interval, error.retryAfter ?? 0)
            notify(error)
            continue
          }
          failures = 0
          this.login = { ...this.login, message: undefined }
          if (response.access_token) {
            await this.save(response, epoch, clientId)
            signal.throwIfAborted()
            this.login = { state: 'complete' }
            return
          }
          if (response.error === 'authorization_pending') continue
          if (response.error === 'slow_down') { interval = Math.max(interval + 5, Number(response.interval) || 0); continue }
          throw Object.assign(new Error(response.error === 'access_denied' ? 'The GitHub authorization was cancelled.' : 'The GitHub authorization expired or was refused. Sign in again.'), { reason: response.error })
        }
        throw Object.assign(new Error('The device authorization has expired. Sign in again.'), { reason: 'expired_token' })
      } catch (error) {
        if (epoch !== this.epoch) return
        this.login = { state: 'error', message: error.message }
      }
    })()
    return this.login
  }

  /** Abort the running login, if any. */
  cancel() {
    this.epoch += 1
    this.controller?.abort()
    this.login = { state: 'idle' }
  }

  /** Forget the stored credential. */
  async logout() {
    this.cancel()
    await this.mutate(() => this.store.remove())
    this.credentialCache = null
    this.clientIdCache = null
  }

  /** Called when the plugin unloads. */
  dispose() { this.cancel() }
}
