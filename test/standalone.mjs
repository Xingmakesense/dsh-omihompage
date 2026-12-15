/**
 * standalone: the plugin must load with no installed dependency at all.
 *
 * The package declares no hard dependency: the configuration schema imports the
 * DSH peer defensively and falls back to a built-in shape, and `undici` is an
 * optional proxy accelerator. This test proves that by loading the host half from
 * a copy with `node_modules` moved out of the way, applying it to a mock context,
 * and checking that the service and the config both exist.
 *
 * Run: node test/standalone.mjs
 */
import assert from 'node:assert/strict'
import { cp, mkdtemp, rename, rm, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const hasModules = existsSync(join(root, 'node_modules'))
if (!hasModules) {
  console.log('standalone: skipped (no node_modules to hide; the tree is already bare)')
  process.exit(0)
}

const work = await mkdtemp(join(tmpdir(), 'dsh-omihompage-standalone-'))
let restored = false
const modules = join(root, 'node_modules')
const parked = join(root, 'node_modules.__parked__')
await cp(join(root, 'lib'), join(work, 'lib'), { recursive: true })
await cp(join(root, 'package.json'), join(work, 'package.json'))

try {
  await rename(modules, parked)
} catch (error) {
  await rm(work, { recursive: true, force: true })
  throw error
}
try {
  assert.equal(existsSync(modules), false, 'no dependency tree is visible while the test runs')
  const mod = await import(pathToFileURL(join(work, 'lib', 'index.js')).href)
  assert.equal(typeof mod.apply, 'function', 'the host half loads with no dependency at all')
  assert.equal(typeof mod.Config, 'function', 'a configuration schema is always present')
  assert.deepEqual(
    mod.Config({}),
    { exposeTool: false, toolLanguage: 'auto' },
    'the fallback schema applies the documented defaults',
  )

  const provided = {}
  mod.apply({
    get: () => undefined,
    provide: (key, value) => { provided[key] = value; return () => {} },
    inject: (_deps, callback) => { callback({ typert: { register: () => () => {} } }); return () => {} },
    effect: (fn) => { fn(); return () => {} },
    logger: { warn: () => {} },
  }, mod.Config({}))
  assert.equal(typeof provided.homepage?.overview, 'function', 'the service is mounted without any dependency')
  assert.equal(typeof provided.homepage?.githubState, 'function', 'the GitHub endpoints are mounted too')
  const listed = Object.keys(provided.homepage).filter((key) => typeof provided.homepage[key] === 'function')
  assert.ok(listed.length >= 46, 'every endpoint is present, got ' + listed.length)
  console.log('standalone: the plugin loads and mounts with no installed dependency (' + listed.length + ' endpoints)')
} finally {
  await rename(parked, modules).then(() => { restored = true }, () => {})
  await rm(work, { recursive: true, force: true })
  if (!restored) console.error('standalone: WARNING the dependency tree was not restored; check node_modules.__parked__')
}
