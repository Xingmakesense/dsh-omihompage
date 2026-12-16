/**
 * Archive integration, duplicate-cleanup removal, and DSH core card plugin
 * version checks for dsh-omihompage.
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { installArchiveHost } from '../lib/host/archive.js'
import { apply as applyHost } from '../lib/index.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

// 1. Vendored archive-manager files & license must be present
for (const rel of [
  'vendor/archive-manager/LICENSE',
  'vendor/archive-manager/MODIFICATIONS.md',
  'vendor/archive-manager/lib/host-install.js',
  'vendor/archive-manager/lib/client.js',
  'vendor/archive-manager/lib/workspace.js',
  'vendor/archive-manager/lib/projcache.js',
]) {
  assert.ok(existsSync(join(root, rel)), `missing vendored archive file: ${rel}`)
}
assert.ok(pkg.files.includes('vendor'), 'package.json files must publish vendor/')

// 2. Client bundle must register both @michengai/dsh-archive-manager and dsh-omihompage,
//    preserve Settings -> Archived Sessions entry, and omit duplicate cockpit cleanup UI.
const clientSource = readFileSync(join(root, 'lib/client.js'), 'utf8')
const registered = []
globalThis.window = {
  __ModuleLoader__: {
    load(spec) {
      registered.push(spec)
    },
  },
  addEventListener() {},
  removeEventListener() {},
}
new Function(clientSource)()

const ids = registered.map((s) => s.id)
assert.deepEqual(ids, ['@michengai/dsh-archive-manager', 'dsh-omihompage'],
  'client bundle must register archive-manager first, then dsh-omihompage')

// Archive page entry point must stay untouched on settings.section -> archived-sessions
assert.ok(clientSource.includes('settings.section') && clientSource.includes('archived-sessions'),
  'archived sessions page entry point in settings.section must remain intact')
// Duplicate empty-session cleanup UI from dsh-cockpit must be absent
assert.ok(!clientSource.includes('dsh-cockpit-cleanup'),
  'duplicate dsh-cockpit-cleanup block must not be registered')
assert.ok(!clientSource.includes('api/dsh-cockpit/empty-sessions'),
  'duplicate /api/dsh-cockpit/empty-sessions route must not exist in client')

// 3. dsh-omihompage client apply() mounts @michengai/dsh-archive-manager via ctx.plugin()
const homepageSpec = registered[1]
const fakeArchivePlugin = { name: 'archive-manager', apply() {} }
const loadedPlugins = []
const ReactStub = {
  createElement: () => null,
  Fragment: Symbol('Fragment'),
  useState: (v) => [typeof v === 'function' ? v() : v, () => {}],
  useRef: (v) => ({ current: v }),
  useEffect: () => {},
  useCallback: (fn) => fn,
  useMemo: (fn) => fn(),
  useSyncExternalStore: (_, get) => get(),
}
const homepageExports = homepageSpec.factory((id) => {
  if (id === 'react') return ReactStub
  if (id === '@michengai/dsh-archive-manager') return { startArchiveClient: () => fakeArchivePlugin }
  throw new Error('unexpected require: ' + id)
})

const registeredSlots = []
homepageExports.apply({
  slots: {
    inject(name, fn) { registeredSlots.push(name); return fn() },
    register() { return () => {} },
  },
  locale: {
    register: () => () => {},
    bind: () => (k) => k,
  },
  connection: { rpc: { call: async () => ({ ok: true, value: {} }) } },
  effect() {},
  plugin(p) { loadedPlugins.push(p) },
})

assert.ok(loadedPlugins.includes(fakeArchivePlugin),
  'homepage client apply() must mount the vendored archive-manager plugin via ctx.plugin()')
assert.ok(!registeredSlots.includes('archive-manager.cleanup'),
  'homepage client must NOT inject anything into archive-manager.cleanup slot')
assert.equal(globalThis.__DSH_HOMEPAGE__.pluginVersion, pkg.version,
  'build-time pluginVersion must match package.json version')

// 4. Host archive installer injects the expected services and registers no cockpit cleanup route
const injectedCalls = []
installArchiveHost({
  inject(deps, cb) {
    injectedCalls.push(deps)
    void cb
  },
})
assert.equal(injectedCalls.length, 1, 'installArchiveHost must call ctx.inject once')
assert.deepEqual(injectedCalls[0], ['workspaceRegistry', 'sessionProjectionCache', 'typert'])
const archiveHostSrc = readFileSync(join(root, 'lib/host/archive.js'), 'utf8')
assert.ok(!archiveHostSrc.includes('dsh-cockpit/empty-sessions'),
  'lib/host/archive.js must not mount the removed dsh-cockpit empty-sessions HTTP route')

// 5. Host dshLocal exposes pluginVersion matching package.json
let providedApi = null
const disposers = []
process.env.DSH_OMIHOMPAGE_NO_EXIT_PRUNE = '1'
applyHost({
  provide(ns, svc) { if (ns === 'homepage') providedApi = svc },
  inject() {},
  effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d) },
  on() { return () => {} },
  get() { return null },
  logger: { warn() {}, info() {} },
}, {})

assert.ok(providedApi, 'host apply must provide homepage service')
const localInfo = await providedApi.dshLocal({})
assert.equal(localInfo.pluginVersion, pkg.version,
  `dshLocal().pluginVersion must equal package.json version (${pkg.version})`)

for (const d of disposers) d()

console.log(`archive-integration: all assertions passed (pluginVersion=${pkg.version})`)
