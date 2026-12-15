/**
 * github-client: the REST client's shared request behaviour and the calls the
 * cards make, against a scripted fake GitHub. No network.
 *
 * Run: node test/github-client.mjs
 */
import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GitHubClient, describeAsset, repoPath } from '../lib/host/github/client.js'
import { searchGitHub } from '../lib/host/github/search.js'

let failures = 0
async function check(name, fn) {
  try { await fn(); console.log('ok   ' + name) } catch (error) { failures += 1; console.error('FAIL ' + name + ': ' + error.message) }
}

const auth = { token: async () => 'tok', refreshAfter401: async () => null }
const refreshable = { token: async () => 'tok', refreshAfter401: async (rejected) => (rejected === 'tok' ? 'tok2' : null) }

function fake(script) {
  const calls = []
  const fetch = async (url, init = {}) => {
    const call = { url, method: init.method || 'GET', headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined }
    calls.push(call)
    const answer = script(call, calls.length)
    if (answer.raw) return { ok: true, status: 200, headers: { get: () => null }, json: async () => answer.json, arrayBuffer: async () => answer.bytes }
    return { ok: answer.ok !== false, status: answer.status || 200, headers: { get: (name) => (answer.headers || {})[name] ?? null }, json: async () => answer.json }
  }
  return { fetch, calls }
}

await check('every request carries the API headers and the bearer token', async () => {
  const gh = fake(() => ({ json: { id: 1, login: 'octo', avatar_url: 'a', html_url: 'h' } }))
  const client = new GitHubClient({ auth, fetch: gh.fetch })
  const user = await client.me()
  assert.equal(user.login, 'octo')
  assert.equal(gh.calls[0].url, 'https://api.github.com/user')
  assert.equal(gh.calls[0].headers.Authorization, 'Bearer tok')
  assert.equal(gh.calls[0].headers['X-GitHub-Api-Version'], '2022-11-28')
  assert.equal(gh.calls[0].headers['User-Agent'], 'dsh-omihompage')
})

await check('a cached read is served without a second request until the TTL passes', async () => {
  let now = 1000
  const gh = fake(() => ({ json: { id: 1, login: 'octo' } }))
  const client = new GitHubClient({ auth, fetch: gh.fetch, now: () => now })
  await client.me()
  await client.me()
  assert.equal(gh.calls.length, 1)
  now += 300001
  await client.me()
  assert.equal(gh.calls.length, 2)
})

await check('a 401 on a read is retried once with the renewed token', async () => {
  const gh = fake((call, n) => (n === 1 ? { ok: false, status: 401, json: { message: 'Bad credentials' } } : { json: { id: 1, login: 'octo' } }))
  const client = new GitHubClient({ auth: refreshable, fetch: gh.fetch })
  assert.equal((await client.me()).login, 'octo')
  assert.equal(gh.calls.length, 2)
  assert.equal(gh.calls[1].headers.Authorization, 'Bearer tok2')
})

await check('a rate limit carries the wait and a 401 without renewal is an auth error', async () => {
  const gh = fake((_call, n) => (n === 1
    ? { ok: false, status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 120) }, json: { message: 'API rate limit exceeded' } }
    : { ok: false, status: 401, json: {} }))
  const client = new GitHubClient({ auth, fetch: gh.fetch })
  await assert.rejects(client.me(), (error) => error.code === 'rate_limit' && /120 s/.test(error.message))
  await assert.rejects(client.me(), (error) => error.code === 'auth' && /401/.test(error.message))
})

await check('the repository page is normalized and cached per page', async () => {
  const rows = Array.from({ length: 30 }, (_, i) => ({ name: 'r' + i, owner: { login: 'octo' }, full_name: 'octo/r' + i, private: i % 2 === 0, default_branch: 'main', html_url: 'u', permissions: { push: true }, stargazers_count: i }))
  const gh = fake(() => ({ json: rows }))
  const client = new GitHubClient({ auth, fetch: gh.fetch })
  const page = await client.repos(1)
  assert.equal(page.hasMore, true)
  assert.equal(page.repositories.length, 30)
  assert.equal(page.repositories[0].private, true)
  assert.equal(page.repositories[0].stars, 0)
  await client.repos(1)
  assert.equal(gh.calls.length, 1)
  assert.equal(gh.calls[0].url, 'https://api.github.com/user/repos?per_page=30&page=1&sort=updated&affiliation=owner,collaborator,organization_member')
  await assert.rejects(client.repos(0), /page number/)
})

await check('a directory is listed at the branch commit and a text file is decoded', async () => {
  const sha = 'a'.repeat(40)
  const gh = fake((call) => {
    if (call.url.includes('/commits/')) return { json: { sha } }
    if (call.url.includes('/contents/lib?')) return { json: [{ name: 'x.js', path: 'lib/x.js', type: 'file', size: 3 }] }
    return { json: { type: 'file', size: 3, path: 'README.md', sha: 'b', html_url: 'u', encoding: 'base64', content: Buffer.from('hi\n').toString('base64') } }
  })
  const client = new GitHubClient({ auth, fetch: gh.fetch })
  const dir = await client.contents({ owner: 'octo', repo: 'r', path: 'lib', ref: 'main' })
  assert.equal(dir.kind, 'directory')
  assert.equal(dir.commit_sha, sha)
  assert.equal(dir.entries[0].name, 'x.js')
  const file = await client.contents({ owner: 'octo', repo: 'r', path: 'README.md', ref: 'main' })
  assert.equal(file.content, 'hi\n')
  await assert.rejects(client.contents({ owner: 'octo', repo: 'r', path: '../etc' }), /file path/)
  await assert.rejects(client.contents({ owner: '..', repo: 'r' }), /valid GitHub name/)
  assert.throws(() => repoPath({ owner: 'a/b', repo: 'r' }), /valid GitHub name/)
})

await check('createRelease posts the normalized body and expires the release cache', async () => {
  const gh = fake((call) => {
    if (call.method === 'GET' && !call.url.includes('/releases')) return { json: { default_branch: 'develop' } }
    if (call.url.includes('/releases?')) return { json: [] }
    return { json: { id: 9, name: 'v1', html_url: 'u', tag_name: 'v1.0.0' } }
  })
  const client = new GitHubClient({ auth, fetch: gh.fetch })
  await client.releases({ owner: 'octo', repo: 'r' })
  const release = await client.createRelease({ owner: 'octo', repo: 'r', tag_name: 'v1.0.0', name: 'v1', body: 'notes' })
  assert.equal(release.id, 9)
  const post = gh.calls.find((call) => call.method === 'POST')
  assert.equal(post.body.target_commitish, 'develop')
  assert.equal(post.body.name, 'v1')
  await client.releases({ owner: 'octo', repo: 'r' })
  assert.equal(gh.calls.filter((call) => call.url.includes('/releases?')).length, 2)
})

await check('commitFiles walks the tree and refuses a branch that moved', async () => {
  const sha = (c) => c.repeat(40)
  const gh = fake((call) => {
    if (call.url.endsWith('/git/ref/heads/main')) return { json: { object: { sha: sha('a') } } }
    if (call.url.includes('/git/commits/')) return { json: { tree: { sha: sha('b') } } }
    if (call.url.includes('/git/trees') && call.method === 'GET') return { json: { tree: [{ path: 'lib', type: 'tree', sha: sha('c') }, { path: 'README.md', type: 'blob', mode: '100644' }] } }
    if (call.url.endsWith('/git/trees') && call.method === 'POST') return { json: { sha: sha('d') } }
    if (call.url.endsWith('/git/commits') && call.method === 'POST') return { json: { sha: sha('e') } }
    return { json: {} }
  })
  const client = new GitHubClient({ auth, fetch: gh.fetch })
  await assert.rejects(client.commitFiles({ owner: 'octo', repo: 'r', branch: 'main', baseCommit: sha('f'), message: 'm', files: [{ path: 'a', content: 'x' }] }), /moved/)
  const result = await client.commitFiles({ owner: 'octo', repo: 'r', branch: 'main', baseCommit: sha('a'), message: 'm', files: [{ path: 'README.md', content: 'x' }, { path: 'lib/new.js', content: 'y' }] })
  assert.equal(result.sha, sha('e'))
  const post = gh.calls.find((call) => call.url.endsWith('/git/trees') && call.method === 'POST')
  assert.deepEqual(post.body.tree.map((entry) => [entry.path, entry.mode]), [['README.md', '100644'], ['lib/new.js', '100644']])
  await assert.rejects(client.commitFiles({ owner: 'octo', repo: 'r', branch: 'main', baseCommit: sha('a'), message: 'm', files: [{ path: 'a', content: 'ghp_' + 'x'.repeat(30) }] }), /contains a key/)
})

await check('public search is forced to is:public and filters private matches out', async () => {
  const gh = fake(() => ({ json: { total_count: 2, items: [
    { owner: { login: 'a' }, name: 'p', full_name: 'a/p', private: false, html_url: 'u', stargazers_count: 1 },
    { owner: { login: 'b' }, name: 'q', full_name: 'b/q', private: true },
  ] } }))
  const client = new GitHubClient({ auth, fetch: gh.fetch })
  const result = await searchGitHub(client, 'repositories', { query: 'pdf language:Python' })
  assert.equal(gh.calls[0].url.includes('q=pdf+language%3APython+is%3Apublic'), true)
  assert.equal(result.results.length, 1)
  assert.equal(result.filteredNonPublic, 1)
  await assert.rejects(searchGitHub(client, 'repositories', { query: 'x is:private' }), /public projects only/)
})

await check('describeAsset validates a local file without reading it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-omihompage-asset-'))
  const file = join(dir, 'app-1.0.0.tgz')
  await writeFile(file, 'abc')
  const asset = await describeAsset(file)
  assert.equal(asset.name, 'app-1.0.0.tgz')
  assert.equal(asset.size, 3)
  await assert.rejects(describeAsset(join(dir, 'missing.bin')), /No file exists/)
  await assert.rejects(describeAsset(''), /Enter the path/)
})

if (failures > 0) { console.error('github-client: ' + failures + ' failure(s)'); process.exit(1) }
console.log('github-client: all assertions passed')
