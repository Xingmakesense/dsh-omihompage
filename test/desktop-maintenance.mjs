/**
 * Tests for DSH Desktop profile maintenance & DSH-only window maximization:
 *   - cross-platform profile path resolution
 *   - config normalization & atomic persistence (desktop-maintenance.json)
 *   - crash-*.log pruning (keeps newest N, leaves non-crash logs untouched)
 *   - Cookies-*.db backup pruning (keeps newest N)
 *   - SQLite dsh-auth-* loopback cookie pruning via built-in node:sqlite
 *   - DSH-only window maximize command & output parsing
 *   - lifecycle dispose() respects exitCookieCleanup toggle
 *   - host endpoints desktopMaintenanceState / Save / Run
 */
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  createDesktopMaintenance,
  defaultDesktopProfileDir,
  DESKTOP_MAINTENANCE_DEFAULTS,
  maximizeDshWindow,
  normalizeDesktopMaintenanceConfig,
  parseMaximizeOutput,
  pruneAuthCookies,
  pruneCookieBackups,
  pruneCrashLogs,
} from '../lib/host/desktop-maintenance.js'

// 1. Cross-platform profile resolution & config normalization
assert.equal(
  defaultDesktopProfileDir({ platform: 'win32', env: { APPDATA: 'C:\\Users\\demo\\AppData\\Roaming' }, homedir: 'C:\\Users\\demo' }),
  path.join('C:\\Users\\demo\\AppData\\Roaming', '@deepseek-ai', 'dsh-desktop'),
)
assert.equal(
  defaultDesktopProfileDir({ platform: 'darwin', env: {}, homedir: '/Users/demo' }),
  path.join('/Users/demo', 'Library', 'Application Support', '@deepseek-ai', 'dsh-desktop'),
)
assert.equal(
  defaultDesktopProfileDir({ platform: 'linux', env: { XDG_CONFIG_HOME: '/home/demo/.cfg' }, homedir: '/home/demo' }),
  path.join('/home/demo/.cfg', '@deepseek-ai', 'dsh-desktop'),
)
assert.deepEqual(normalizeDesktopMaintenanceConfig({}), DESKTOP_MAINTENANCE_DEFAULTS)
assert.deepEqual(
  normalizeDesktopMaintenanceConfig({ exitCookieCleanup: false, autoMaximizeDsh: false, crashKeep: 99, backupKeep: 0 }),
  { exitCookieCleanup: false, startupCrashCleanup: true, autoMaximizeDsh: false, crashKeep: 20, backupKeep: 1 },
)

// 2. Maximize output parsing & Windows-only DSH target scoping
assert.deepEqual(parseMaximizeOutput('MAXIMIZED:4321\n'), { ok: true, status: 'maximized', pid: 4321 })
assert.deepEqual(parseMaximizeOutput('ALREADY:9876\n'), { ok: true, status: 'already', pid: 9876 })
assert.deepEqual(parseMaximizeOutput('NO_WINDOW\n'), { ok: false, status: 'no-window', pid: null })
assert.deepEqual(parseMaximizeOutput('UNCHANGED:111\n'), { ok: false, status: 'unchanged', pid: 111 })

const nonWinMax = await maximizeDshWindow({ platform: 'darwin' })
assert.equal(nonWinMax.supported, false)
assert.equal(nonWinMax.status, 'unsupported')

let seenPsCmd = ''
const winMax = await maximizeDshWindow({
  platform: 'win32',
  runCommand: async (_cmd, args) => {
    seenPsCmd = args.join(' ')
    return { stdout: 'MAXIMIZED:2468\r\n' }
  },
})
assert.equal(winMax.ok, true)
assert.equal(winMax.status, 'maximized')
assert.equal(winMax.pid, 2468)
assert.ok(seenPsCmd.includes('DeepSeek Harness'), 'maximize script must target DeepSeek Harness')
assert.ok(!seenPsCmd.includes('LM Studio') && !seenPsCmd.includes('GeoGebra'),
  'maximize script inside homepage plugin must NOT target external apps (LM Studio / GeoGebra)')

const tmp = await mkdtemp(path.join(os.tmpdir(), 'dsh-desktop-maint-'))
try {
  // 3. Crash log pruning
  const profileDir = path.join(tmp, 'profile')
  const logsDir = path.join(profileDir, 'logs')
  await mkdir(logsDir, { recursive: true })
  const baseTime = 1_700_000_000
  for (let i = 1; i <= 6; i += 1) {
    const p = path.join(logsDir, `crash-00${i}.log`)
    await writeFile(p, `crash ${i}\n`)
    await utimes(p, baseTime + i * 10, baseTime + i * 10)
  }
  await writeFile(path.join(logsDir, 'main.log'), 'keep me\n')

  const crashRes = await pruneCrashLogs({ profileDir, keep: 3 })
  assert.equal(crashRes.removed, 3, 'should remove 3 oldest crash logs')
  const remainingLogs = (await readdir(logsDir)).sort()
  assert.deepEqual(remainingLogs, ['crash-004.log', 'crash-005.log', 'crash-006.log', 'main.log'])

  // 4. Cookie backup pruning
  const backupDir = path.join(tmp, 'cookie-backups')
  await mkdir(backupDir, { recursive: true })
  for (let i = 1; i <= 7; i += 1) {
    const p = path.join(backupDir, `Cookies-2026120${i}-000000.db`)
    await writeFile(p, 'db')
    await utimes(p, baseTime + i * 10, baseTime + i * 10)
  }
  const bakRes = await pruneCookieBackups({ backupDir, keep: 5 })
  assert.equal(bakRes.removed, 2, 'should keep newest 5 cookie backups')
  assert.equal((await readdir(backupDir)).length, 5)

  // 5. SQLite dsh-auth-* loopback cookie pruning
  const networkDir = path.join(profileDir, 'Network')
  await mkdir(networkDir, { recursive: true })
  const cookiesPath = path.join(networkDir, 'Cookies')
  const db = new DatabaseSync(cookiesPath)
  db.exec(`
    CREATE TABLE cookies (
      creation_utc INTEGER NOT NULL,
      host_key TEXT NOT NULL,
      name TEXT NOT NULL,
      value TEXT NOT NULL
    );
  `)
  const ins = db.prepare('INSERT INTO cookies (creation_utc, host_key, name, value) VALUES (?, ?, ?, ?)')
  ins.run(1, '127.0.0.1', 'dsh-auth-aaa', 't1')
  ins.run(2, 'localhost', 'dsh-auth-bbb', 't2')
  ins.run(3, '[::1]', 'dsh-auth-ccc', 't3')
  ins.run(4, 'example.com', 'dsh-auth-remote', 'keep-remote')
  ins.run(5, '127.0.0.1', 'other-cookie', 'keep-other')
  db.close()

  const dry = await pruneAuthCookies({ cookiesPath, backupDir, dryRun: true })
  assert.equal(dry.status, 'dry-run')
  assert.equal(dry.total, 5)
  assert.equal(dry.auth, 3)

  const pruned = await pruneAuthCookies({ cookiesPath, backupDir, backupKeep: 5, dryRun: false })
  assert.equal(pruned.status, 'pruned')
  assert.equal(pruned.deleted, 3)
  assert.equal(pruned.remaining, 0)
  assert.ok(pruned.backupPath, 'backup must be created before deletion')

  const verifyDb = new DatabaseSync(cookiesPath, { readOnly: true })
  const rows = verifyDb.prepare('SELECT host_key, name FROM cookies ORDER BY creation_utc').all()
  verifyDb.close()
  assert.deepEqual(
    rows.map((r) => `${r.host_key}:${r.name}`),
    ['example.com:dsh-auth-remote', '127.0.0.1:other-cookie'],
  )

  const second = await pruneAuthCookies({ cookiesPath, backupDir, dryRun: false })
  assert.equal(second.status, 'clean')
  assert.equal(second.deleted, 0)

  // 6. Lifecycle manager: state, save persistence, run clean & maximize, exit toggle
  const prevEnv = process.env.DSH_OMIHOMPAGE_NO_EXIT_PRUNE
  delete process.env.DSH_OMIHOMPAGE_NO_EXIT_PRUNE
  try {
    const spawns = []
    const mgr = createDesktopMaintenance({
      profileDir,
      storageRoot: () => tmp,
      platform: 'win32',
      startupDelayMs: -1,
      maximizeDelayMs: -1,
      spawnWorker: (execPath, args) => spawns.push({ execPath, args }),
      runMaximize: async () => ({ stdout: 'ALREADY:777\n' }),
    })

    const st1 = await mgr.state()
    assert.equal(st1.cookies.exists, true)
    assert.equal(st1.cookies.exitArmed, true)
    assert.equal(st1.maximizeSupported, true)
    assert.equal(st1.crashLogs.total, 3)

    const maxRes = await mgr.run({ action: 'maximize' })
    assert.equal(maxRes.result.status, 'already')
    assert.equal(maxRes.state.lastMaximize.status, 'already')

    const saved = await mgr.save({ crashKeep: 2, backupKeep: 4, autoMaximizeDsh: false })
    assert.equal(saved.config.crashKeep, 2)
    assert.equal(saved.config.backupKeep, 4)
    assert.equal(saved.config.autoMaximizeDsh, false)
    assert.equal(saved.crashLogs.reclaimable, 1)

    const cleanRes = await mgr.run({ action: 'clean' })
    assert.equal(cleanRes.result.crashRemoved, 1)
    assert.equal(cleanRes.state.crashLogs.total, 2)

    // Reload from disk in a fresh manager instance and verify persisted config
    const mgr2 = createDesktopMaintenance({
      profileDir,
      storageRoot: () => tmp,
      platform: 'win32',
      startupDelayMs: -1,
      maximizeDelayMs: -1,
      spawnWorker: (execPath, args) => spawns.push({ execPath, args }),
    })
    const st2 = await mgr2.state()
    assert.equal(st2.config.crashKeep, 2)
    assert.equal(st2.config.autoMaximizeDsh, false)

    // Disabling exitCookieCleanup prevents spawning exit worker on dispose()
    await mgr2.save({ exitCookieCleanup: false })
    mgr2.dispose()
    assert.equal(spawns.length, 0, 'disabled exitCookieCleanup must not spawn exit worker')

    // Re-enabling on mgr spawns exactly once on dispose()
    mgr.dispose()
    mgr.dispose()
    assert.equal(spawns.length, 1, 'enabled exitCookieCleanup must spawn exit worker once on dispose')
    assert.ok(spawns[0].args.includes('--cookies'))
    assert.ok(spawns[0].args.includes(cookiesPath))
  } finally {
    if (prevEnv !== undefined) process.env.DSH_OMIHOMPAGE_NO_EXIT_PRUNE = prevEnv
  }

  console.log('desktop-maintenance: all assertions passed')
} finally {
  await rm(tmp, { recursive: true, force: true })
}
