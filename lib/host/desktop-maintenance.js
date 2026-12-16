/**
 * DSH Desktop profile maintenance (merged from `dsh-cleanup-on-exit.ps1`).
 *
 * Why this exists:
 *   Every launch of DSH Desktop stores a `dsh-auth-<hash>` cookie on 127.0.0.1
 *   for 30 days. After ~70 launches the Cookie request header grows past the
 *   local host's 16 KiB limit (HTTP 431) and startup fails with
 *   "desktop welcome: Web authentication failed".
 *
 * What it replaces & how it saves resources:
 *   Instead of running a 24/7 resident PowerShell process (~40-80 MB RAM,
 *   1 Hz process-table polling, periodic heartbeat disk writes), this module:
 *     1. Runs a single deferred, non-blocking startup tidy for old `crash-*.log`
 *        files (keeps newest 3) and old cookie backups (keeps newest 5).
 *     2. On host exit/dispose, spawns a bounded detached one-shot Node.js
 *        worker (`cookie-prune-worker.mjs`) that waits for the parent process
 *        to exit, verifies the Chromium `Network/Cookies` SQLite DB is free,
 *        backs it up, prunes local `dsh-auth-*` rows, VACUUMs, and exits.
 *
 * Safety invariants (preserved verbatim from `dsh-cleanup-on-exit.ps1`):
 *   - NEVER touches cache directories, Preferences, Local State, Local Storage,
 *     Session Storage, Partitions, plugin data, or anything under `~/.dsh`.
 *   - NEVER writes to `Network/Cookies` while DSH is still running.
 *   - Only deletes `name LIKE 'dsh-auth-%'` rows whose `host_key` is loopback
 *     (`127.0.0.1`, `localhost`, `[::1]`).
 *
 * @module dsh-omihompage/host/desktop-maintenance
 */

import { spawn } from 'node:child_process'
import { copyFile, mkdir, readdir, stat, unlink } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const CRASH_KEEP_DEFAULT = 3
const BACKUP_KEEP_DEFAULT = 5
const STARTUP_DELAY_MS = 12_000
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])
const WORKER_PATH = fileURLToPath(new URL('./cookie-prune-worker.mjs', import.meta.url))

/**
 * Resolve the DSH Desktop Chromium profile directory for the current platform.
 * @param {{ platform?: string, env?: NodeJS.ProcessEnv, homedir?: string }} [options]
 * @returns {string}
 */
export function defaultDesktopProfileDir(options = {}) {
  const platform = options.platform || process.platform
  const env = options.env || process.env
  const home = options.homedir || os.homedir()
  if (platform === 'win32') {
    const appData = (env.APPDATA && env.APPDATA.trim()) || path.join(home, 'AppData', 'Roaming')
    return path.join(appData, '@deepseek-ai', 'dsh-desktop')
  }
  if (platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', '@deepseek-ai', 'dsh-desktop')
  }
  const xdg = (env.XDG_CONFIG_HOME && env.XDG_CONFIG_HOME.trim()) || path.join(home, '.config')
  return path.join(xdg, '@deepseek-ai', 'dsh-desktop')
}

function stampOf(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('')
}

/**
 * Delete matching files in `dir` beyond the newest `keep` by mtime descending.
 * Never recurses and never follows symlinks.
 */
async function pruneNewestFiles(dir, matchFn, keep) {
  const result = { removed: 0, bytes: 0 }
  if (!dir || keep < 0) return result
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return result
  }
  const candidates = []
  for (const entry of entries) {
    if (!entry.isFile() || entry.isSymbolicLink()) continue
    if (!matchFn(entry.name)) continue
    const fullPath = path.join(dir, entry.name)
    try {
      const info = await stat(fullPath)
      if (!info.isFile()) continue
      candidates.push({ fullPath, mtimeMs: info.mtimeMs, size: info.size })
    } catch {
      /* ignore vanishing file */
    }
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs)
  for (const file of candidates.slice(keep)) {
    try {
      await unlink(file.fullPath)
      result.removed += 1
      result.bytes += file.size
    } catch {
      /* best effort */
    }
  }
  return result
}

/**
 * Remove old `crash-*.log` reports under `<profileDir>/logs`, keeping the newest `keep`.
 */
export async function pruneCrashLogs({ profileDir = defaultDesktopProfileDir(), keep = CRASH_KEEP_DEFAULT } = {}) {
  const crashDir = path.join(profileDir, 'logs')
  return pruneNewestFiles(crashDir, (name) => name.startsWith('crash-') && name.endsWith('.log'), keep)
}

/**
 * Remove old `Cookies-*.db` backups under `backupDir`, keeping the newest `keep`.
 */
export async function pruneCookieBackups({ backupDir, keep = BACKUP_KEEP_DEFAULT } = {}) {
  return pruneNewestFiles(backupDir, (name) => name.startsWith('Cookies-') && name.endsWith('.db'), keep)
}

/**
 * Prune loopback `dsh-auth-*` rows from a Chromium Cookies SQLite database
 * using Node's built-in `node:sqlite` (`DatabaseSync`).
 *
 * Caller MUST ensure DSH Desktop is closed before calling with `dryRun: false`.
 */
export async function pruneAuthCookies({
  cookiesPath,
  backupDir = '',
  backupKeep = BACKUP_KEEP_DEFAULT,
  dryRun = false,
} = {}) {
  if (!cookiesPath) return { status: 'skip', reason: 'no_path', total: 0, auth: 0, deleted: 0, remaining: 0 }
  let info
  try {
    info = await stat(cookiesPath)
  } catch {
    return { status: 'skip', reason: 'not_found', total: 0, auth: 0, deleted: 0, remaining: 0 }
  }
  if (!info.isFile() || info.size < 1024) {
    return { status: 'skip', reason: 'empty', total: 0, auth: 0, deleted: 0, remaining: 0 }
  }

  let DatabaseSync
  try {
    const mod = await import('node:sqlite')
    DatabaseSync = mod.DatabaseSync
  } catch {
    return { status: 'skip', reason: 'sqlite_unavailable', total: 0, auth: 0, deleted: 0, remaining: 0 }
  }
  if (typeof DatabaseSync !== 'function') {
    return { status: 'skip', reason: 'sqlite_unavailable', total: 0, auth: 0, deleted: 0, remaining: 0 }
  }

  let db = null
  try {
    db = new DatabaseSync(cookiesPath, { readOnly: dryRun === true, timeout: 3000 })
    const totalRow = db.prepare('SELECT COUNT(*) AS cnt FROM cookies').get()
    const authRow = db.prepare(
      "SELECT COUNT(*) AS cnt FROM cookies WHERE name LIKE 'dsh-auth-%' AND host_key IN ('127.0.0.1','localhost','[::1]')",
    ).get()
    const total = Number(totalRow?.cnt || 0)
    const auth = Number(authRow?.cnt || 0)

    if (dryRun) {
      return { status: 'dry-run', total, auth, deleted: 0, remaining: auth }
    }
    if (auth === 0) {
      return { status: 'clean', total, auth: 0, deleted: 0, remaining: 0 }
    }

    let backupPath = ''
    if (backupDir) {
      await mkdir(backupDir, { recursive: true })
      backupPath = path.join(backupDir, `Cookies-${stampOf()}.db`)
      await copyFile(cookiesPath, backupPath)
    }

    const del = db.prepare(
      "DELETE FROM cookies WHERE name LIKE 'dsh-auth-%' AND host_key IN ('127.0.0.1','localhost','[::1]')",
    ).run()
    const deleted = Number(del?.changes || 0)
    db.exec('VACUUM')
    const remRow = db.prepare(
      "SELECT COUNT(*) AS cnt FROM cookies WHERE name LIKE 'dsh-auth-%' AND host_key IN ('127.0.0.1','localhost','[::1]')",
    ).get()
    const remaining = Number(remRow?.cnt || 0)

    db.close()
    db = null

    if (backupDir) {
      await pruneCookieBackups({ backupDir, keep: backupKeep })
    }
    return { status: 'pruned', total, auth, deleted, remaining, backupPath }
  } catch (error) {
    return {
      status: 'error',
      reason: error instanceof Error ? error.message : String(error),
      total: 0,
      auth: 0,
      deleted: 0,
      remaining: 0,
    }
  } finally {
    if (db !== null) {
      try { db.close() } catch { /* ignore */ }
    }
  }
}

/**
 * Create the host-side DSH Desktop maintenance lifecycle manager.
 */
export function createDesktopMaintenance({
  ctx,
  storageRoot,
  profileDir,
  startupDelayMs = STARTUP_DELAY_MS,
  spawnWorker,
} = {}) {
  const explicitProfile = typeof profileDir === 'string' && profileDir.trim() !== ''
  const resolvedProfileDir = explicitProfile ? profileDir : defaultDesktopProfileDir()
  let disposed = false
  let exitScheduled = false
  let startupTimer = null

  // Only arm host-level automatic exit cleanup when running inside a real DSH
  // host (or when a test explicitly injects `profileDir` / `spawnWorker`).
  const hasRealHost = () => {
    if (explicitProfile || typeof spawnWorker === 'function') return true
    if (!ctx || typeof ctx !== 'object') return false
    const getSvc = (k) => {
      try { return typeof ctx.get === 'function' ? ctx.get(k) : ctx[k] } catch { return null }
    }
    return Boolean(getSvc('workspaceRegistry') || getSvc('sessionPersistence') || getSvc('sessions'))
  }

  const backupDirOf = () => {
    const root = typeof storageRoot === 'function' ? storageRoot() : (typeof storageRoot === 'string' ? storageRoot : '')
    return root ? path.join(root, 'cookie-backups') : ''
  }

  async function cleanDisposableFiles() {
    const crash = await pruneCrashLogs({ profileDir: resolvedProfileDir, keep: CRASH_KEEP_DEFAULT })
    const backupDir = backupDirOf()
    const backups = backupDir ? await pruneCookieBackups({ backupDir, keep: BACKUP_KEEP_DEFAULT }) : { removed: 0, bytes: 0 }
    return {
      crashRemoved: crash.removed,
      crashBytes: crash.bytes,
      backupsRemoved: backups.removed,
      backupsBytes: backups.bytes,
    }
  }

  function scheduleExitCleanup() {
    if (exitScheduled) return false
    if (process.env.DSH_OMIHOMPAGE_NO_EXIT_PRUNE === '1') return false
    if (!hasRealHost()) return false
    const cookiesPath = path.join(resolvedProfileDir, 'Network', 'Cookies')
    if (!existsSync(cookiesPath)) return false
    exitScheduled = true
    const backupDir = backupDirOf()
    const args = [
      '--no-warnings',
      WORKER_PATH,
      '--parent-pid', String(process.pid),
      '--cookies', cookiesPath,
      '--profile', resolvedProfileDir,
      '--backup-dir', backupDir,
      '--crash-keep', String(CRASH_KEEP_DEFAULT),
      '--backup-keep', String(BACKUP_KEEP_DEFAULT),
    ]
    try {
      if (typeof spawnWorker === 'function') {
        spawnWorker(process.execPath, args)
        return true
      }
      const child = spawn(process.execPath, args, {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      })
      child.unref()
      return true
    } catch (error) {
      try {
        ctx?.logger?.warn?.('dsh-omihompage: exit cookie pruner skipped: ' + (error?.message ?? String(error)))
      } catch { /* ignore */ }
      return false
    }
  }

  // Deferred single-shot crash-log & backup tidy off the startup critical path.
  if (startupDelayMs >= 0 && process.env.DSH_OMIHOMPAGE_NO_EXIT_PRUNE !== '1' && hasRealHost()) {
    startupTimer = setTimeout(() => {
      startupTimer = null
      if (!disposed) void cleanDisposableFiles().catch(() => {})
    }, startupDelayMs)
    startupTimer.unref?.()
  }

  const onSignal = () => { scheduleExitCleanup() }
  if (hasRealHost()) {
    process.once('SIGTERM', onSignal)
    process.once('SIGINT', onSignal)
  }

  function dispose() {
    if (disposed) return
    disposed = true
    if (startupTimer !== null) {
      clearTimeout(startupTimer)
      startupTimer = null
    }
    process.off('SIGTERM', onSignal)
    process.off('SIGINT', onSignal)
    scheduleExitCleanup()
  }

  return {
    profileDir: resolvedProfileDir,
    cleanDisposableFiles,
    scheduleExitCleanup,
    dispose,
  }
}

export { LOCAL_HOSTS }
