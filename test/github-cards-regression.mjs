/**
 * github-cards-regression: regression coverage for:
 *  1. Every shipped card (all 15) renders both content() and detail() without
 *     ReferenceError (e.g. `api is not defined` in github-repos.js) in both
 *     paused and unpaused states.
 *  2. GhAvatar in Current Account card removes the fallback GitHub icon once
 *     the avatar loads (zero overlap), and removes broken <img> on error.
 *  3. GitHub Release card declares the `repo` control, switches target repo
 *     cleanly, persists control state, and re-fetches releases for the new repo.
 *  4. GitHub Account OAuth setup uses a homepage URL placeholder rather than a
 *     hardcoded author repository URL.
 *  5. Storage `saveState` skips redundant writes when semantic state is unchanged.
 *
 * Run: node test/github-cards-regression.mjs
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createUiPrimitives } from './ui-primitives-stub.mjs'

let checks = 0
const ok = (v, m) => { checks += 1; assert.ok(v, m) }
const is = (a, b, m) => { checks += 1; assert.equal(a, b, m) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// React shim
const Fragment = Symbol('Fragment')
const instances = new Map()
let current = null
let queuedEffects = []
let rerenderRequested = false

function sameDeps(a, b) {
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) if (!Object.is(a[i], b[i])) return false
  return true
}
function flatten(items, out) {
  for (const item of items) {
    if (Array.isArray(item)) flatten(item, out)
    else if (item !== null && item !== undefined && item !== false && item !== true) out.push(item)
  }
  return out
}
function createElement(type, props, ...children) {
  const flat = flatten(children, [])
  const merged = Object.assign({}, props)
  if (flat.length === 1) merged.children = flat[0]
  else if (flat.length > 1) merged.children = flat
  if (type === Fragment) return flat
  if (typeof type === 'function') {
    const parent = current
    const idx = parent ? (parent.childSeq += 1) : 0
    const path = (parent ? parent.path : '') + '/' + (type.name || 'anon') + '#' + (merged.key !== undefined ? merged.key : idx)
    let inst = instances.get(path)
    if (!inst) { inst = { path, hooks: [], effects: [], cleanups: [] }; instances.set(path, inst) }
    inst.cursor = 0
    inst.childSeq = 0
    current = inst
    try { return type(merged) } finally { current = parent }
  }
  return { tag: String(type), props: merged, children: flat }
}
const React = {
  Fragment,
  createElement,
  useState(initial) {
    const inst = current
    const i = inst.cursor++
    if (!(i in inst.hooks)) inst.hooks[i] = typeof initial === 'function' ? initial() : initial
    const set = (next) => {
      const val = typeof next === 'function' ? next(inst.hooks[i]) : next
      if (!Object.is(val, inst.hooks[i])) { inst.hooks[i] = val; rerenderRequested = true }
    }
    return [inst.hooks[i], set]
  },
  useRef(initial) {
    const inst = current
    const i = inst.cursor++
    if (!(i in inst.hooks)) inst.hooks[i] = { current: initial }
    return inst.hooks[i]
  },
  useMemo(fn, deps) {
    const inst = current
    const i = inst.cursor++
    const prev = inst.hooks[i]
    if (!prev || !sameDeps(prev.deps, deps)) inst.hooks[i] = { value: fn(), deps }
    return inst.hooks[i].value
  },
  useCallback(fn, deps) { return React.useMemo(() => fn, deps) },
  useEffect(fn, deps) {
    const inst = current
    const i = inst.cursor++
    const prev = inst.hooks[i]
    if (!prev || !sameDeps(prev.deps, deps)) {
      inst.hooks[i] = { deps }
      queuedEffects.push({ inst, i, fn })
    }
  },
  useSyncExternalStore(sub, get) { return get() },
}

async function settle(renderFn) {
  let tree = null
  for (let pass = 0; pass < 10; pass += 1) {
    rerenderRequested = false
    queuedEffects = []
    current = { path: 'root', childSeq: 0 }
    tree = renderFn()
    current = null
    const fx = queuedEffects.slice()
    queuedEffects = []
    for (const item of fx) {
      if (typeof item.inst.cleanups[item.i] === 'function') item.inst.cleanups[item.i]()
      item.inst.cleanups[item.i] = item.fn()
    }
    await sleep(10)
    if (!rerenderRequested && queuedEffects.length === 0) break
  }
  return tree
}
function walk(node, out = []) {
  if (!node) return out
  if (Array.isArray(node)) { node.forEach((n) => walk(n, out)); return out }
  if (typeof node === 'object' && node.tag) {
    out.push(node)
    if (Array.isArray(node.children)) node.children.forEach((c) => walk(c, out))
  }
  return out
}
function textOf(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node === 'object' && Array.isArray(node.children)) return node.children.map(textOf).join('')
  return ''
}

const realSetInterval = globalThis.setInterval
globalThis.setInterval = () => 0
globalThis.window = globalThis.window || { addEventListener() {}, removeEventListener() {} }
globalThis.document = globalThis.document || { head: { appendChild() {} }, getElementById: () => null, createElement: () => ({}) }

let bundle = null
globalThis.window.__ModuleLoader__ = {
  load(entry) {
    if (entry.id !== 'dsh-omihompage') return
    bundle = entry.factory((id) => {
      if (id === 'react') return React
      if (id === '@deepseek-ai/dsh-client-ui-primitives') return createUiPrimitives(React)
      return {}
    })
  },
}
const source = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8')
new Function(source)()

const calls = []
let ghStateFixture = {
  user: { login: 'octo', name: 'Octo Cat', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4', html_url: 'https://github.com/octo', public_repos: 2, total_private_repos: 1 },
  hasCredential: true,
  clientId: 'Iv1.testclient123',
  login: { state: 'idle' },
  error: null,
}
const ghReposFixture = {
  page: 1,
  hasMore: false,
  repositories: [
    { full_name: 'octo/alpha', name: 'alpha', owner: 'octo', private: false, default_branch: 'main', stars: 5, canPush: true, pushed_at: '2026-12-01T00:00:00Z' },
    { full_name: 'org/beta', name: 'beta', owner: 'org', private: true, default_branch: 'develop', stars: 12, canPush: true, pushed_at: '2026-12-02T00:00:00Z' },
  ],
}
const releasesByRepo = {
  'octo/alpha': [{ id: 1, tag_name: 'v1.0.0', name: 'Alpha 1.0', draft: false, prerelease: false, published_at: '2026-12-01T00:00:00Z', assets: [] }],
  'org/beta': [{ id: 2, tag_name: 'v2.3.4', name: 'Beta 2.3.4', draft: false, prerelease: false, published_at: '2026-12-02T00:00:00Z', assets: [] }],
}

let activeLang = 'zh'
let dicts = { zh: {}, en: {} }
const mockCtx = {
  slots: {
    inject(name, cb) { cb(); return () => {} },
    register() { return () => {} },
  },
  locale: {
    register(namespace, incoming) {
      if (incoming && incoming.zh) Object.assign(dicts.zh, incoming.zh)
      if (incoming && incoming.en) Object.assign(dicts.en, incoming.en)
      return () => {}
    },
    bind() {
      return (key, params) => {
        let str = dicts[activeLang][key] !== undefined ? dicts[activeLang][key] : key
        if (params) for (const [k, v] of Object.entries(params)) str = str.replace(new RegExp('\\{' + k + '\\}', 'g'), String(v))
        return str
      }
    },
  },
  connection: {
    rpc: {
      async call(_path, endpoint, payload) {
        calls.push({ endpoint, payload })
        if (endpoint === 'homepage/githubState') return { ok: true, value: ghStateFixture }
        if (endpoint === 'homepage/githubRepos') return { ok: true, value: ghReposFixture }
        if (endpoint === 'homepage/githubReleases') {
          const opts = payload?.args?.options || {}
          return { ok: true, value: releasesByRepo[opts.owner + '/' + opts.repo] || [] }
        }
        if (endpoint === 'homepage/githubDraftLoad') return { ok: true, value: null }
        if (endpoint === 'homepage/diagnostics') return { ok: true, value: { projectionAvailable: true, range: '30', totalSessions: 0, validSessions: 0, totals: { errorSessions: 0, toolErrors: 0, retries: 0, findings: 0, modelFailures: 0 }, errorSessions: [], toolErrors: [], findings: [], failures: [] } }
        return { ok: true, value: {} }
      },
    },
  },
  get() { return undefined },
  effect(fn) { const cleanup = fn(); return typeof cleanup === 'function' ? cleanup : () => {} },
}
bundle.apply(mockCtx)

try {
  const surface = globalThis.__DSH_HOMEPAGE__
  const allCards = surface.list()
  is(allCards.length, 18, 'all 18 shipped cards are registered')

  // ----------------------------------------- 1. Every shipped card renders cleanly (no `api is not defined`)
  for (const card of allCards) {
    for (const paused of [false, true]) {
      const api = Object.assign({}, bundle.cardApi(card), { paused })
      instances.clear()
      const previewTree = await settle(() => card.content(api))
      ok(previewTree !== undefined, card.id + ' content(paused=' + paused + ') renders without throwing')
      if (typeof card.detail === 'function') {
        instances.clear()
        const detailTree = await settle(() => card.detail(api))
        ok(detailTree !== undefined, card.id + ' detail(paused=' + paused + ') renders without throwing')
      }
    }
  }

  // Explicitly verify github-repos renders repository names cleanly (the exact screenshot bug)
  {
    const reposCard = surface.get('github-repos')
    const api = bundle.cardApi(reposCard)
    instances.clear()
    const tree = await settle(() => reposCard.content(api))
    ok(textOf(tree).includes('org/beta'), 'github-repos preview renders latest repo without api ReferenceError')
    instances.clear()
    const detail = await settle(() => reposCard.detail(api))
    ok(textOf(detail).includes('alpha') && textOf(detail).includes('beta'), 'github-repos detail renders repos without api ReferenceError')
  }

  // ----------------------------------------- 2. GhAvatar: zero overlap after load, clean fallback on error
  {
    const accountCard = surface.get('github-account')
    const api = bundle.cardApi(accountCard)
    instances.clear()
    let tree = await settle(() => accountCard.content(api))
    let avatarWrap = walk(tree).find((n) => n.props && String(n.props.className || '').includes('ph-gh-avatar'))
    ok(avatarWrap, 'Current Account renders .ph-gh-avatar')
    let img = walk(avatarWrap).find((n) => n.tag === 'img')
    let svgs = walk(avatarWrap).filter((n) => n.tag === 'svg')
    ok(img, 'avatar renders <img> when avatar_url present')
    is(svgs.length, 1, 'fallback Octocat SVG renders while image is loading')
    is(img.props.style.opacity, 0, 'unloaded <img> stays transparent so it does not visually clash with fallback')

    // Trigger onLoad -> fallback SVG MUST unmount completely (zero overlap!)
    img.props.onLoad()
    tree = await settle(() => accountCard.content(api))
    avatarWrap = walk(tree).find((n) => n.props && String(n.props.className || '').includes('ph-gh-avatar'))
    img = walk(avatarWrap).find((n) => n.tag === 'img')
    svgs = walk(avatarWrap).filter((n) => n.tag === 'svg')
    ok(img && img.props.style.opacity === 1, 'loaded <img> is opaque')
    is(svgs.length, 0, 'fallback Octocat SVG is completely removed once avatar loads (zero overlap)')

    // Trigger onError -> broken <img> unmounts and fallback Octocat SVG appears cleanly
    img.props.onError()
    tree = await settle(() => accountCard.content(api))
    avatarWrap = walk(tree).find((n) => n.props && String(n.props.className || '').includes('ph-gh-avatar'))
    is(walk(avatarWrap).filter((n) => n.tag === 'img').length, 0, 'broken <img> is unmounted on error')
    is(walk(avatarWrap).filter((n) => n.tag === 'svg').length, 1, 'fallback Octocat SVG renders cleanly on image error')
  }

  // ----------------------------------------- 3. GitHub Release card switches repository & re-fetches
  {
    const releaseCard = surface.get('github-release')
    ok(
      Array.isArray(releaseCard.detailActions) && releaseCard.detailActions.some((a) => a.id === 'repo'),
      'github-release registers the repo control so api.control("repo") persists',
    )
    const api = bundle.cardApi(releaseCard)
    instances.clear()
    let detail = await settle(() => releaseCard.detail(api))
    const select = walk(detail).find((n) => n.tag === 'select')
    ok(select, 'ReleaseDetail renders repository <select>')
    const options = walk(select).filter((n) => n.tag === 'option').map((o) => o.props.value)
    ok(options.includes('octo/alpha') && options.includes('org/beta'), 'selector includes own and pushable repos')
    ok(textOf(detail).includes('v1.0.0'), 'initial release list shows octo/alpha release')

    // Switch repository to org/beta
    select.props.onChange({ target: { value: 'org/beta' } })
    is(api.control('repo'), 'org/beta', 'repo control persists the selected repository')
    detail = await settle(() => releaseCard.detail(api))
    ok(textOf(detail).includes('v2.3.4'), 'switching repository re-fetches and displays org/beta releases')
    ok(
      calls.some((c) => c.endpoint === 'homepage/githubReleases' && c.payload?.args?.options?.owner === 'org' && c.payload?.args?.options?.repo === 'beta'),
      'homepage/githubReleases was called for the newly selected repository',
    )

    // Preview card also reflects the switched repository!
    instances.clear()
    const preview = await settle(() => releaseCard.content(api))
    ok(textOf(preview).includes('v2.3.4') && textOf(preview).includes('Beta 2.3.4'), 'ReleaseCard preview tracks switched repository')
  }

  // ----------------------------------------- 4. GitHub OAuth setup uses homepage placeholder (no hardcoded author repo)
  {
    const accountSource = await readFile(new URL('../lib/cards/github-account.js', import.meta.url), 'utf8')
    ok(!accountSource.includes('Xingmakesense'), 'github-account.js contains no hardcoded author repository')

    const prevState = ghStateFixture
    ghStateFixture = { user: null, hasCredential: false, clientId: '', login: { state: 'idle' }, error: null }
    const accountCard = surface.get('github-account')
    const api = bundle.cardApi(accountCard)

    activeLang = 'zh'
    instances.clear()
    const zhDetail = await settle(() => accountCard.detail(api))
    ok(textOf(zhDetail).includes('你的主页地址'), 'zh OAuth setup shows homepage placeholder')
    ok(!textOf(zhDetail).includes('Xingmakesense'), 'zh OAuth setup never shows author repo')

    activeLang = 'en'
    instances.clear()
    const enDetail = await settle(() => accountCard.detail(api))
    ok(textOf(enDetail).includes('your-homepage'), 'en OAuth setup shows homepage placeholder')
    ghStateFixture = prevState
    activeLang = 'zh'
  }

  // ----------------------------------------- 5. Storage saveState skips unchanged disk writes
  {
    const home = await mkdtemp(join(tmpdir(), 'dsh-omihompage-storage-'))
    const prevHome = process.env.DSH_HOME
    process.env.DSH_HOME = home
    try {
      const storage = await import('../lib/host/storage.js')
      const first = await storage.saveState({ settings: { density: 'compact' } })
      const mtime1 = (await stat(storage.statePath())).mtimeMs
      await sleep(25)
      const second = await storage.saveState({ settings: { density: 'compact' } })
      const mtime2 = (await stat(storage.statePath())).mtimeMs
      is(second.updatedAt, first.updatedAt, 'saveState skips disk write when state is unchanged')
      is(mtime2, mtime1, 'state file mtime untouched on no-op save')
    } finally {
      if (prevHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = prevHome
      await rm(home, { recursive: true, force: true })
    }
  }
} finally {
  globalThis.setInterval = realSetInterval
}

console.log('github-cards-regression: ' + checks + ' checks passed')
