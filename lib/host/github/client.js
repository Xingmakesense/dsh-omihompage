/**
 * The GitHub REST client: one `request()` with the headers, timeout, 401
 * renewal and rate-limit messaging every call shares, plus the handful of
 * calls the cards make. Reads are cached briefly on the host so several
 * cards polling at once cost one API request per window; writes are never
 * cached and never retried.
 *
 * @module dsh-omihompage/host/github/client
 */
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'

const API = 'https://api.github.com'
const UPLOADS = 'https://uploads.github.com'
const USER_AGENT = 'dsh-omihompage'
const MAX_TEXT = 2 * 1024 * 1024
const REPO_TTL_MS = 60000
const USER_TTL_MS = 300000

const enc = encodeURIComponent

/** @returns a validated URL path segment. */
function segment(value, label) {
  if (typeof value !== 'string' || !value || value.length > 100 || !/^[a-zA-Z0-9_.-]+$/.test(value) || ['.', '..'].includes(value)) {
    throw new Error(label + ' is not a valid GitHub name.')
  }
  return value
}

/** @returns a validated repository path. */
export function repoPath(repo) {
  return '/repos/' + enc(segment(repo.owner, 'owner')) + '/' + enc(segment(repo.repo, 'repository'))
}

/** @returns a validated in-repository file path ('' for the root). */
function filePath(value) {
  if (typeof value !== 'string' || value.length > 600 || value.startsWith('/') || value.includes('\\')
    || value.split('/').some((part) => !part || part === '.' || part === '..') || /[\x00-\x1f]/.test(value)) {
    throw new Error('The file path is invalid.')
  }
  return value
}

/** @returns a non-empty string of at most `max` characters. */
function text(value, label, max = 500) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(label + ' must not be empty and must not exceed ' + max + ' characters.')
  return value
}

export class GitHubClient {
  /**
   * @param options - `{ auth, fetch, now }`; `auth` supplies and renews the token.
   */
  constructor(options = {}) {
    this.auth = options.auth
    this.fetch = options.fetch || fetch
    this.now = options.now || Date.now
    this.cache = new Map()
  }

  /** Drop every cached read. */
  invalidate() { this.cache.clear() }

  /** @returns the cached value when it is fresh, else undefined. */
  cached(key) {
    const entry = this.cache.get(key)
    if (!entry) return undefined
    if (this.now() - entry.at > entry.ttl) { this.cache.delete(key); return undefined }
    return entry.value
  }

  /** Remember one read. */
  remember(key, value, ttl) {
    this.cache.set(key, { value, at: this.now(), ttl })
    if (this.cache.size > 64) this.cache.delete(this.cache.keys().next().value)
    return value
  }

  /**
   * One REST call.
   * @param route - path under the API root, with its query string.
   * @param options - `{ method, body, signal, raw, headers, reauthenticated }`.
   * @returns parsed JSON, the raw Response for `raw`, or `{}` for a 204.
   */
  async request(route, options = {}) {
    const method = options.method || 'GET'
    let token = options.token
    if (!token) {
      try { token = await this.auth.token() } catch (error) { error.code = 'auth'; throw error }
    }
    let response
    try {
      response = await this.fetch(API + route, {
        method,
        headers: {
          Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': USER_AGENT,
          Authorization: 'Bearer ' + token, ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}),
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: options.signal ?? AbortSignal.timeout(45000),
        redirect: 'error',
      })
    } catch (error) {
      if (error.code) throw error
      throw Object.assign(new Error('GitHub is unreachable: ' + (error.message || 'network error')), { code: 'network' })
    }
    // A 401 on a read with a renewable token is retried once with the renewed one.
    if (!options.reauthenticated && response.status === 401 && (method === 'GET' || method === 'HEAD') && this.auth.refreshAfter401) {
      const renewed = await this.auth.refreshAfter401(token)
      if (renewed && renewed !== token) {
        await response.body?.cancel()
        return this.request(route, { ...options, token: renewed, reauthenticated: true })
      }
    }
    if (!response.ok) {
      let info = {}
      try { info = await response.json() } catch { /* no body */ }
      const error = new Error('GitHub request failed (' + response.status + '): ' + String(info.message || 'check the authorization and the network').slice(0, 400))
      error.status = response.status
      if (response.status === 401) { error.message = 'The GitHub login has expired (401). Sign in again.'; error.code = 'auth' }
      if (response.status === 429 || (response.status === 403 && (response.headers.get('x-ratelimit-remaining') === '0' || /rate limit/i.test(info.message || '')))) {
        const retry = Number(response.headers.get('retry-after'))
        const reset = Number(response.headers.get('x-ratelimit-reset'))
        const seconds = retry > 0 ? Math.ceil(retry) : reset > 0 ? Math.max(1, Math.ceil(reset - Date.now() / 1000)) : 60
        error.message = 'GitHub is rate-limiting this client. Wait about ' + seconds + ' s before retrying.'
        error.code = 'rate_limit'
      }
      throw error
    }
    if (response.status === 204) return {}
    if (options.raw) return response
    return response.json()
  }

  /** @returns the signed-in user, cached for five minutes. */
  me(options = {}) {
    if (!options.force) {
      const hit = this.cached('user')
      if (hit) return Promise.resolve(hit)
    }
    return this.request('/user').then((user) => this.remember('user', {
      id: user.id, login: user.login, name: user.name, avatar_url: user.avatar_url, html_url: user.html_url,
    }, USER_TTL_MS))
  }

  /**
   * One page of the repositories the user can see.
   * @param page - 1-based page of 30.
   * @returns `{ page, hasMore, repositories }`, cached per page for a minute.
   */
  repos(page = 1, options = {}) {
    page = Number(page)
    if (!Number.isInteger(page) || page < 1 || page > 10000) return Promise.reject(new Error('The page number is invalid.'))
    const key = 'repos:' + page
    if (!options.force) {
      const hit = this.cached(key)
      if (hit) return Promise.resolve(hit)
    }
    return this.request('/user/repos?per_page=30&page=' + page + '&sort=updated&affiliation=owner,collaborator,organization_member')
      .then((rows) => this.remember(key, {
        page, hasMore: rows.length === 30,
        repositories: rows.map((r) => ({
          name: r.name, owner: r.owner.login, full_name: r.full_name, description: r.description, private: r.private,
          default_branch: r.default_branch, html_url: r.html_url, language: r.language, pushed_at: r.pushed_at,
          stars: r.stargazers_count, canPush: r.permissions?.push === true,
        })),
      }, REPO_TTL_MS))
  }

  /**
   * Read one directory or one text file.
   * @param args - `{ owner, repo, path?, ref? }`.
   * @returns `{ kind: 'directory', commit_sha, entries }` or `{ kind: 'file', commit_sha, path, sha, html_url, content }`.
   */
  async contents(args) {
    const prefix = repoPath(args)
    const p = args.path ? filePath(args.path) : ''
    const commit = await this.request(prefix + '/commits/' + enc(text(args.ref ?? 'HEAD', 'branch', 200)))
    const route = prefix + '/contents/' + p.split('/').map(enc).join('/') + '?ref=' + enc(commit.sha)
    const result = await this.request(route)
    if (Array.isArray(result)) {
      return {
        kind: 'directory', commit_sha: commit.sha,
        entries: result.map((f) => ({ name: f.name, path: f.path, type: f.type, size: f.size, html_url: f.html_url })),
      }
    }
    if (result.type !== 'file' || result.size > MAX_TEXT) throw new Error('This file is not suitable for reading here. Choose a text file under 2 MiB.')
    const buffer = result.encoding === 'base64'
      ? Buffer.from(result.content, 'base64')
      : Buffer.from(await (await this.request(route, { raw: true, headers: { Accept: 'application/vnd.github.raw+json' } })).arrayBuffer())
    if (buffer.length > MAX_TEXT) throw new Error('The text file must not exceed 2 MiB.')
    if (buffer.includes(0)) throw new Error('This file is binary and cannot be read as code.')
    return { kind: 'file', commit_sha: commit.sha, path: result.path, sha: result.sha, html_url: result.html_url, content: buffer.toString('utf8') }
  }

  /** @returns the newest 30 releases of one repository, cached for a minute. */
  releases(repo, options = {}) {
    const key = 'releases:' + repo.owner + '/' + repo.repo
    if (!options.force) {
      const hit = this.cached(key)
      if (hit) return Promise.resolve(hit)
    }
    return this.request(repoPath(repo) + '/releases?per_page=30').then((rows) => this.remember(key, rows.map((r) => ({
      id: r.id, tag_name: r.tag_name, name: r.name, html_url: r.html_url, draft: r.draft, prerelease: r.prerelease, published_at: r.published_at,
      assets: r.assets.map((f) => ({ id: f.id, name: f.name, size: f.size, browser_download_url: f.browser_download_url })),
    })), REPO_TTL_MS))
  }

  /** Create a repository under the signed-in account. @returns `{ id, name, html_url, default_branch }`. */
  async createRepository(args) {
    const r = await this.request('/user/repos', { method: 'POST', body: {
      name: segment(args.name, 'repository name'), description: args.description || '', private: args.private === true, auto_init: true,
    } })
    this.cache.delete('repos:1')
    return { id: r.id, name: r.name, html_url: r.html_url, default_branch: r.default_branch }
  }

  /**
   * Commit text files onto an existing branch, refusing to overwrite a branch
   * that moved since the caller read it.
   * @param args - `{ owner, repo, branch, baseCommit, message, files: [{ path, content }] }`.
   * @returns `{ sha, html_url }`.
   */
  async commitFiles(args) {
    const base = repoPath(args)
    const ref = enc(text(args.branch, 'branch', 200))
    text(args.message, 'commit message', 500)
    if (typeof args.baseCommit !== 'string' || !/^[a-f0-9]{40}$/i.test(args.baseCommit)) throw new Error('Read the repository files first and pass the returned commit_sha as baseCommit.')
    if (!Array.isArray(args.files) || !args.files.length || args.files.length > 100) throw new Error('One commit carries 1 to 100 files.')
    const seen = new Set()
    let size = 0
    for (const f of args.files) {
      filePath(f.path)
      if (seen.has(f.path)) throw new Error('Duplicate file path: ' + f.path)
      seen.add(f.path)
      if (typeof f.content !== 'string') throw new Error('File content must be text.')
      size += Buffer.byteLength(f.content)
      if (/(?:gh[pousr]_[A-Za-z0-9]{20,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----)/.test(f.content)) throw new Error('A file looks like it contains a key. Remove it first.')
    }
    if (size > MAX_TEXT) throw new Error('One commit must not exceed 2 MiB of text.')
    const head = await this.request(base + '/git/ref/heads/' + ref)
    const parent = head.object.sha
    if (parent !== args.baseCommit) throw new Error('The branch moved after it was read. Read it again and prepare the commit anew.')
    const commit = await this.request(base + '/git/commits/' + enc(parent))
    const trees = new Map()
    const readTree = async (sha) => {
      if (!trees.has(sha)) trees.set(sha, (await this.request(base + '/git/trees/' + enc(sha))).tree)
      return trees.get(sha)
    }
    const entries = []
    for (const f of args.files) {
      const parts = f.path.split('/')
      let treeSha = commit.tree.sha
      let existing
      for (let i = 0; i < parts.length; i += 1) {
        const rows = await readTree(treeSha)
        existing = rows.find((row) => row.path === parts[i])
        if (i < parts.length - 1) {
          if (!existing) break
          if (existing.type !== 'tree') throw new Error('The parent of ' + f.path + ' is not a directory.')
          treeSha = existing.sha
        }
      }
      if (existing && existing.type !== 'blob') throw new Error('Cannot replace a directory or submodule with a file: ' + f.path)
      if (existing?.mode === '120000') throw new Error('Symlinks are not rewritten: ' + f.path)
      entries.push({ path: f.path, mode: existing?.mode === '100755' ? '100755' : '100644', type: 'blob', content: f.content })
    }
    const tree = await this.request(base + '/git/trees', { method: 'POST', body: { base_tree: commit.tree.sha, tree: entries } })
    const next = await this.request(base + '/git/commits', { method: 'POST', body: { message: args.message, tree: tree.sha, parents: [parent] } })
    await this.request(base + '/git/refs/heads/' + ref, { method: 'PATCH', body: { sha: next.sha, force: false } })
    return { sha: next.sha, html_url: 'https://github.com/' + args.owner + '/' + args.repo + '/commit/' + next.sha }
  }

  /**
   * Create one release.
   * @param args - `{ owner, repo, tag_name, name?, body?, target_commitish?, draft?, prerelease? }`.
   * @returns `{ id, name, html_url, tag_name, upload_url? }`.
   */
  async createRelease(args) {
    const base = repoPath(args)
    const target = args.target_commitish ?? (await this.request(base)).default_branch
    const r = await this.request(base + '/releases', { method: 'POST', body: {
      tag_name: text(args.tag_name, 'tag', 100), name: args.name === undefined || args.name === '' ? args.tag_name : text(args.name, 'title', 200),
      body: typeof args.body === 'string' ? args.body.slice(0, 50000) : '', target_commitish: text(target, 'target branch', 200),
      draft: args.draft === true, prerelease: args.prerelease === true,
    } })
    this.cache.delete('releases:' + args.owner + '/' + args.repo)
    return { id: r.id, name: r.name, html_url: r.html_url, tag_name: r.tag_name }
  }

  /**
   * Upload one local file as a release asset, streaming from disk.
   * @param repo - `{ owner, repo }`.
   * @param releaseId - the numeric release id.
   * @param file - `{ path, name, size }` as validated by `describeAsset`.
   * @returns `{ id, name, size, browser_download_url }`.
   */
  async uploadAsset(repo, releaseId, file) {
    const base = repoPath(repo)
    await this.request(base + '/releases/' + Number(releaseId))
    const token = await this.auth.token()
    let response
    try {
      response = await this.fetch(UPLOADS + base + '/releases/' + Number(releaseId) + '/assets?name=' + enc(file.name), {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'User-Agent': USER_AGENT,
          'Content-Type': 'application/octet-stream', 'Content-Length': String(file.size),
        },
        body: createReadStream(file.path),
        duplex: 'half',
        redirect: 'error',
        signal: AbortSignal.timeout(30 * 60 * 1000),
      })
    } catch (error) {
      throw Object.assign(new Error('The asset upload failed: ' + (error.message || 'network error')), { code: error.code || 'network' })
    }
    if (!response.ok) {
      let info = {}
      try { info = await response.json() } catch { /* no body */ }
      throw new Error('The asset upload failed (' + response.status + '): ' + (info.message || 'try again'))
    }
    const r = await response.json()
    this.cache.delete('releases:' + repo.owner + '/' + repo.repo)
    return { id: r.id, name: r.name, size: r.size, browser_download_url: r.browser_download_url }
  }
}

/**
 * Validate one local file as a release asset without reading it.
 * @param pathValue - an absolute path on this host.
 * @returns `{ path, name, size }`.
 */
export async function describeAsset(pathValue) {
  if (typeof pathValue !== 'string' || pathValue.trim() === '') throw new Error('Enter the path of the file to upload.')
  const path = pathValue.trim()
  const info = await stat(path).catch(() => null)
  if (!info || !info.isFile()) throw new Error('No file exists at that path.')
  if (info.size >= 2 * 1024 ** 3) throw new Error('An asset must be smaller than 2 GiB.')
  const name = path.split(/[\\/]/).pop().replace(/[\x00-\x1f]/g, '')
  if (!name || name.length > 200) throw new Error('The file name cannot be used as an asset name.')
  return { path, name, size: info.size }
}
