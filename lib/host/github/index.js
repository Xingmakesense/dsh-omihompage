/**
 * The GitHub workbench behind the four GitHub cards: one lazily-created
 * object that owns the transport, the login, the client, the AI copy writer
 * and the drafts, and answers every `github*` endpoint.
 *
 * Nothing here exists until the first GitHub endpoint is called, so a profile
 * that keeps the GitHub cards hidden never loads `undici`, never touches the
 * network and keeps no credential file open.
 *
 * @module dsh-omihompage/host/github
 */
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { readFile, stat } from 'node:fs/promises'
import { createTransport } from './transport.js'
import { GitHubAuth } from './auth.js'
import { credentialStore } from './credentials.js'
import { GitHubClient, describeAsset } from './client.js'
import { searchGitHub, listThreads, readThread, listComments } from './search.js'
import { GitHubCopy } from './copy.js'
import { GitHubDrafts } from './drafts.js'

export function createGitHub(options = {}) {
  const root = options.root
  const platform = options.platform || process.platform
  const harness = options.harness || null
  let transport = null
  let auth = null
  let client = null
  let copy = null
  const drafts = new GitHubDrafts(root)

  function ensure() {
    if (client !== null) return client
    transport = createTransport({ platform })
    auth = new GitHubAuth(root, { fetch: transport.fetch, store: credentialStore(root, { platform, harness }) })
    client = new GitHubClient({ auth, fetch: transport.fetch })
    copy = new GitHubCopy({ client })
    return client
  }

  /** How long one identity answer is reused across cards. */
  const WHOAMI_TTL_MS = 5000
  /** The last answer and when it was taken; `null` before the first read. */
  let identity = null

  /**
   * The signed-in user, or null plus the failure that prevented it. Shared for a
   * few seconds: every GitHub card asks for the same answer, and only the first
   * one should pay for it.
   * @param force - bypass the shared answer.
   */
  async function whoami(force) {
    ensure()
    if (!force && identity !== null && Date.now() - identity.at < WHOAMI_TTL_MS) return identity.value
    const value = await (async () => {
      if (!(await auth.hasCredential())) return { user: null, error: null, code: null }
      try { return { user: await client.me({ force }), error: null, code: null } } catch (error) {
        return { user: null, error: error.message, code: error.code || (error.status === 401 ? 'auth' : error.status === 429 || error.status === 403 ? 'rate_limit' : 'other') }
      }
    })()
    identity = { value: value, at: Date.now() }
    return value
  }

  /** Forget the shared identity answer; called after every write that changes it. */
  function forgetIdentity() { identity = null }

  async function readText(pathValue, maxBytes) {
    const info = await stat(pathValue).catch(() => null)
    if (!info || !info.isFile()) throw new Error('No file exists at: ' + pathValue)
    if (info.size > maxBytes) throw new Error(pathValue + ' exceeds the text size limit.')
    const buffer = await readFile(pathValue)
    if (buffer.includes(0)) throw new Error(pathValue + ' is binary; only text files can be committed.')
    return buffer.toString('utf8')
  }

  const api = {
    /** Connection state: who is signed in, which Client ID is set, whether a login is running. */
    async state(input) {
      ensure()
      const force = Boolean(input && input.force)
      const { user, error, code } = await whoami(force)
      return { user, error, code, clientId: await auth.clientId(), hasCredential: await auth.hasCredential(), login: { ...auth.login }, at: Date.now() }
    },
    async loginStart() { ensure(); forgetIdentity(); return { ...(await auth.start()) } },
    loginCancel() { if (auth) auth.cancel(); return { ok: true } },
    async configure(input) {
      ensure()
      await auth.configure(String((input && input.clientId) ?? '').trim())
      forgetIdentity()
      return { ok: true }
    },
    async logout() {
      ensure()
      await auth.logout()
      client.invalidate()
      forgetIdentity()
      return { ok: true }
    },
    repos(input) {
      ensure()
      return client.repos(Number(input && input.page || 1), { force: Boolean(input && input.force) })
    },
    contents(input) {
      ensure()
      return client.contents({ owner: input.owner, repo: input.repo, path: input.path || '', ref: input.ref || 'HEAD' })
    },
    releases(input) {
      ensure()
      return client.releases({ owner: input.owner, repo: input.repo }, { force: Boolean(input && input.force) })
    },
    async createRepository(input) {
      ensure()
      const nameError = repositoryNameError(input && input.name)
      if (nameError) throw new Error(nameError)
      const result = await client.createRepository({ name: input.name, description: input.description, private: input.private === true })
      await drafts.clear({ kind: 'repository' })
      return result
    },
    /** Commit local text files into one directory of a branch. */
    async commitLocal(input) {
      ensure()
      const dir = typeof input.dir === 'string' && input.dir.trim() !== '' ? input.dir.trim().replace(/^\/+|\/+$/g, '') : ''
      const paths = Array.isArray(input.paths) ? input.paths : String(input.paths || '').split(/[\r\n]+/).map((p) => p.trim()).filter(Boolean)
      if (!paths.length || paths.length > 100) throw new Error('Pass 1 to 100 local files to commit.')
      const files = []
      let remaining = 2 * 1024 * 1024
      for (const given of paths) {
        const content = await readText(given, remaining)
        remaining -= Buffer.byteLength(content)
        files.push({ path: (dir ? dir + '/' : '') + path.basename(given), content })
      }
      return client.commitFiles({ owner: input.owner, repo: input.repo, branch: input.branch, baseCommit: input.baseCommit, message: input.message, files })
    },
    createRelease(input) {
      ensure()
      return client.createRelease(input).then(async (result) => {
        await drafts.clear({ kind: 'release', owner: input.owner, repo: input.repo })
        return result
      })
    },
    async assetUpload(input) {
      ensure()
      const file = await describeAsset(input && input.path)
      return client.uploadAsset({ owner: input.owner, repo: input.repo }, input.releaseId, file)
    },
    search(input) {
      ensure()
      return searchGitHub(client, input.kind, { query: input.query, page: input.page, perPage: input.perPage, sort: input.sort, order: input.order })
    },
    threads(input) { ensure(); return listThreads(client, input) },
    thread(input) { ensure(); return readThread(client, input) },
    comments(input) { ensure(); return listComments(client, input) },
    async copy(input) {
      ensure()
      if (input.kind === 'program') return copy.describeProgram(options.ctx(), { paths: input.paths, repoName: input.repoName, existingDescription: input.existingDescription })
      return copy.releaseCopy(options.ctx(), { kind: input.kind, owner: input.owner, repo: input.repo, tag: input.tag, branch: input.branch, title: input.title, body: input.body })
    },
    draftLoad(input) { return drafts.load(input) },
    draftSave(input) { return drafts.save(input) },
    /** A compact read for the model-facing tool. */
    async summary() {
      ensure()
      const { user, error } = await whoami(false)
      if (!user) return { connected: false, error }
      const repos = await client.repos(1).catch(() => ({ repositories: [] }))
      return { connected: true, login: user.login, name: user.name, publicRepos: repos.repositories.filter((r) => !r.private).length, privateRepos: repos.repositories.filter((r) => r.private).length, recent: repos.repositories.slice(0, 8).map((r) => r.full_name + (r.description ? ' — ' + r.description : '')) }
    },
    dispose() {
      if (auth) auth.dispose()
      if (transport) transport.close().catch(() => {})
    },
  }
  return api
}

/** @returns '' when the name is usable, else the reason. */
export function repositoryNameError(value) {
  if (typeof value !== 'string' || !value) return 'Enter a repository name.'
  if (value.length > 100) return 'The repository name must not exceed 100 characters.'
  if (!/^[A-Za-z0-9_.-]+$/.test(value)) return 'The repository name may only contain letters, digits, "-", "_" and ".".'
  if (value === '.' || value === '..') return 'The repository name cannot be only dots.'
  return ''
}

/** Make the GitHub storage directory on first use. */
export async function ensureGitHubRoot(root) { await mkdir(root, { recursive: true, mode: 0o700 }) }
