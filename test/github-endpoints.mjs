/**
 * github-endpoints: the GitHub endpoints as the Host exposes them — lazy
 * loading, the disconnected state, Client ID validation, drafts, and the
 * model-facing tool's GitHub section — on a mock context with a throwaway
 * DSH_HOME. No network: the only remote calls here are refused locally.
 *
 * Run: node test/github-endpoints.mjs
 */
import assert from 'node:assert/strict'
import { mkdtemp, stat, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const home = await mkdtemp(join(tmpdir(), 'dsh-omihompage-github-'))
process.env.DSH_HOME = home
delete process.env.DSH_GITHUB_CLIENT_ID
for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'DSH_GITHUB_PROXY']) delete process.env[key]

const mod = await import('../lib/index.js')
let failures = 0
const check = (condition, message) => { if (!condition) { failures += 1; console.error('FAIL ' + message) } }

const provided = {}
const effects = []
const ctx = {
  get(key) {
    if (key === 'tools') return { register: () => () => {}, guard: () => () => {} }
    return undefined
  },
  provide(key, value) { provided[key] = value; return () => {} },
  inject(deps, callback) { callback({ typert: { register: () => () => {} } }); return () => {} },
  effect(callback) { effects.push(callback()); return () => {} },
  logger: { warn() {}, info() {}, error() {} },
}
mod.apply(ctx, mod.Config({}))
const api = provided.homepage
check(api && typeof api.githubState === 'function', 'the GitHub endpoints are part of the homepage service')

// Nothing GitHub-related exists on disk before the first call.
let githubDir = join(home, 'storages', 'dsh-omihompage', 'github')
check(!(await stat(githubDir).catch(() => null)), 'the GitHub storage directory is created on first use only')
const state = await api.githubState({})
check(state.user === null && state.hasCredential === false && state.clientId === '' && state.login.state === 'idle', 'the disconnected state')
check(await stat(githubDir).then((s) => s.isDirectory(), () => false), 'the first call created the storage directory')

await assert.rejects(api.githubConfigure({ clientId: 'nope' }), /valid OAuth App Client ID/)
await api.githubConfigure({ clientId: 'Iv1.testclient123' })
check(JSON.parse(await readFile(join(githubDir, 'oauth.json'), 'utf8')).clientId === 'Iv1.testclient123', 'the Client ID is stored')
check((await api.githubState({})).clientId === 'Iv1.testclient123', 'the state reports the Client ID')

// A login without network fails fast with the device-flow message, not a crash.
await assert.rejects(api.githubLoginStart({}), /unavailable|unreachable|authorization service|could not be resolved|DNS|ECONN|fetch failed|network/i)
const after = await api.githubState({})
check(['error', 'idle'].includes(after.login.state), 'a failed start leaves a readable login state: ' + after.login.state)

// Reads that need a token refuse with the sign-in message.
await assert.rejects(api.githubRepos({ page: 1 }), /Sign in to GitHub first/)
await api.githubLogout({})

// Drafts round-trip through one file.
const saved = await api.githubDraftSave({ kind: 'release', owner: 'octo', repo: 'r', tag: 'v1', title: 't', body: 'b' })
check(typeof saved.savedAt === 'string', 'a draft save reports the time')
check((await api.githubDraftLoad({ kind: 'release', owner: 'octo', repo: 'r' })).body === 'b', 'the draft round-trips')
check(await api.githubDraftLoad({ kind: 'release', owner: 'x', repo: 'y' }) === null, 'an unknown draft is null')
await api.githubDraftSave({ kind: 'repository', description: 'desc' })
check((await api.githubDraftLoad({ kind: 'repository' })).description === 'desc', 'the repository draft round-trips')

// Validation that needs no network.
await assert.rejects(api.githubCreateRepository({ name: 'bad name!' }), /letters, digits/)
await assert.rejects(api.githubCommitLocal({ owner: 'a', repo: 'b', branch: 'main', baseCommit: 'c'.repeat(40), paths: [] }), /1 to 100 local files/)
await assert.rejects(api.githubAssetUpload({ owner: 'a', repo: 'b', releaseId: 1, path: join(home, 'missing.bin') }), /No file exists/)

// Disposal is registered once, on the first use.
check(effects.filter((effect) => typeof effect === 'function').length >= 1, 'a disposer for the workbench was registered')
const dispose = effects.find((effect) => typeof effect === 'function')
check(typeof dispose === 'function', 'the disposer is callable')

if (failures > 0) { console.error('github-endpoints: ' + failures + ' failure(s)'); process.exit(1) }
console.log('github-endpoints: all assertions passed')
