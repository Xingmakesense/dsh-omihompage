/**
 * Tests for DSH Desktop profile maintenance (merged from dsh-cleanup-on-exit.ps1):
 *   - cross-platform profile path resolution
 *   - crash-*.log pruning (keeps newest N, leaves non-crash logs untouched)
 *   - Cookies-*.db backup pruning (keeps newest N)
 *   - SQLite dsh-auth-* loopback cookie pruning via built-in node:sqlite
 *   - non-loopback and non-auth cookies strictly preserved
 *   - lifecycle dispose() schedules one-shot exit worker only when Cookies DB exists
 */
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  createDesktopMaintenance,
  defaultDesktopProfileDir,
  pruneAuthCookies,
  pruneCookieBackups,
  pruneCrashLogs,
} from '../lib/host/desktop-maintenance.js'

// 1. Cross-platform profile resolution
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

const tmp = await mkdtemp(path.join(os.tmpdir(), 'dsh-desktop-maint-'))
try {
  // 2. Crash log pruning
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

  // 3. Cookie backup pruning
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

  // 4. SQLite dsh-auth-* loopback cookie pruning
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

  // Dry run must leave DB untouched
  const dry = await pruneAuthCookies({ cookiesPath, backupDir, dryRun: true })
  assert.equal(dry.status, 'dry-run')
  assert.equal(dry.total, 5)
  assert.equal(dry.auth, 3)

  // Real prune deletes only loopback dsh-auth-* cookies and creates a backup
  const pruned = await pruneAuthCookies({ cookiesPath, backupDir, backupKeep: 5, dryRun: false })
  assert.equal(pruned.status, 'pruned')
  assert.equal(pruned.deleted, 3)
  assert.equal(pruned.remaining, 0)
  assert.ok(pruned.backupPath, 'backup must be created before deletion')

  // Verify non-loopback and non-auth rows survived
  const verifyDb = new DatabaseSync(cookiesPath, { readOnly: true })
  const rows = verifyDb.prepare('SELECT host_key, name FROM cookies ORDER BY creation_utc').all()
  verifyDb.close()
  assert.deepEqual(
    rows.map((r) => `${r.host_key}:${r.name}`),
    ['example.com:dsh-auth-remote', '127.0.0.1:other-cookie'],
  )

  // Second run sees 0 auth cookies and skips backup/write
  const second = await pruneAuthCookies({ cookiesPath, backupDir, dryRun: false })
  assert.equal(second.status, 'clean')
  assert.equal(second.deleted, 0)

  // 5. Lifecycle manager schedules one-shot worker once on dispose()
  const prevEnv = process.env.DSH_OMIHOMPAGE_NO_EXIT_PRUNE
  delete process.env.DSH_OMIHOMPAGE_NO_EXIT_PRUNE
  try {
    const spawns = []
    const mgr = createDesktopMaintenance({
      profileDir,
      storageRoot: () => tmp,
      startupDelayMs: -1,
      spawnWorker: (execPath, args) => spawns.push({ execPath, args }),
    })
    mgr.dispose()
    mgr.dispose() // idempotent
    assert.equal(spawns.length, 1, 'dispose must schedule exit worker exactly once')
    assert.ok(spawns[0].args.includes('--cookies'), 'worker args must pass --cookies')
    assert.ok(spawns[0].args.includes(cookiesPath), 'worker args must target profile Cookies DB')
  } finally {
    if (prevEnv !== undefined) process.env.DSH_OMIHOMPAGE_NO_EXIT_PRUNE = prevEnv
  }

  console.log('desktop-maintenance: all assertions passed')
} finally {
  await rm(tmp, { recursive: true, force: true })
}
