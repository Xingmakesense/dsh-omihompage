/**
 * DSH Desktop profile maintenance & DSH window maximization
 * (merged from `dsh-cleanup-on-exit.ps1` and the DSH half of `watch-and-maximize.ps1`).
 *
 * Why this exists:
 *   1. Every launch of DSH Desktop stores a `dsh-auth-<hash>` cookie on 127.0.0.1
 *      for 30 days. After ~70 launches the Cookie request header grows past the
 *      local host's 16 KiB limit (HTTP 431) and startup fails with
 *      "desktop welcome: Web authentication failed".
 *   2. Users want the DSH Desktop main window to open maximized once on launch,
 *      without fighting manual restore/minimize afterward and without keeping a
 *      resident background PowerShell loop alive just for DSH.
 *
 * Resource & safety invariants:
 *   - Zero resident polling processes: startup crash-log/backup tidy and
 *     one-shot DSH window maximization each run once on `.unref()` timers.
 *   - NEVER touches cache directories, Preferences, Local State, Local Storage,
 *     Session Storage, Partitions, plugin data, or anything under `~/.dsh`.
 *   - NEVER writes to `Network/Cookies` while DSH is still running.
 *   - Only deletes `name LIKE 'dsh-auth-%'` rows whose `host_key` is loopback
 *     (`127.0.0.1`, `localhost`, `[::1]`) after DSH has exited.
 *   - Window maximization targets ONLY `DeepSeek Harness` (never other apps).
 *
 * @module dsh-omihompage/host/desktop-maintenance
 */

import { execFile, spawn } from 'node:child_process'
import { copyFile, mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export const DESKTOP_MAINTENANCE_DEFAULTS = Object.freeze({
  exitCookieCleanup: true,
  startupCrashCleanup: true,
  autoMaximizeDsh: true,
  crashKeep: 3,
  backupKeep: 5,
})

const CRASH_KEEP_DEFAULT = DESKTOP_MAINTENANCE_DEFAULTS.crashKeep
const BACKUP_KEEP_DEFAULT = DESKTOP_MAINTENANCE_DEFAULTS.backupKeep
const STARTUP_DELAY_MS = 12_000
const MAXIMIZE_DELAY_MS = 1_200
const MAXIMIZE_TIMEOUT_MS = 5_000
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])
const WORKER_PATH = fileURLToPath(new URL('./cookie-prune-worker.mjs', import.meta.url))
let writeSeq = 0

function clampInt(value, min, max, fallback) {
  const num = Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.max(min, Math.min(max, Math.floor(num)))
}

/** Normalize persisted desktop-maintenance settings into bounded, safe fields. */
export function normalizeDesktopMaintenanceConfig(raw) {
  const src = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  return {
    exitCookieCleanup: src.exitCookieCleanup !== false,
    startupCrashCleanup: src.startupCrashCleanup !== false,
    autoMaximizeDsh: src.autoMaximizeDsh !== false,
    crashKeep: clampInt(src.crashKeep, 1, 20, CRASH_KEEP_DEFAULT),
    backupKeep: clampInt(src.backupKeep, 1, 20, BACKUP_KEEP_DEFAULT),
  }
}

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

async function writeAtomicJson(filePath, value) {
  await mkdir(path.dirname(filePath), { recursive: true })
  const text = JSON.stringify(value, null, 2)
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${++writeSeq}.tmp`
  try {
    await writeFile(tmp, text, 'utf8')
    try {
      await rename(tmp, filePath)
    } catch {
      await writeFile(filePath, text, 'utf8')
      await unlink(tmp).catch(() => {})
    }
  } catch (error) {
    await unlink(tmp).catch(() => {})
    throw error
  }
}

async function listMatchingFiles(dir, matchFn) {
  if (!dir) return []
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return []
  }
  const candidates = []
  for (const entry of entries) {
    if (!entry.isFile() || entry.isSymbolicLink()) continue
    if (!matchFn(entry.name)) continue
    const fullPath = path.join(dir, entry.name)
    try {
      const info = await stat(fullPath)
      if (!info.isFile()) continue
      candidates.push({ name: entry.name, fullPath, mtimeMs: info.mtimeMs, size: info.size })
    } catch {
      /* ignore vanishing file */
    }
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs)
  return candidates
}

async function inspectMatchingFiles(dir, matchFn, keep) {
  const files = await listMatchingFiles(dir, matchFn)
  let totalBytes = 0
  let reclaimableBytes = 0
  let reclaimable = 0
  for (let i = 0; i < files.length; i += 1) {
    totalBytes += files[i].size
    if (i >= keep) {
      reclaimable += 1
      reclaimableBytes += files[i].size
    }
  }
  return { total: files.length, reclaimable, totalBytes, reclaimableBytes, keep }
}

/**
 * Delete matching files in `dir` beyond the newest `keep` by mtime descending.
 * Never recurses and never follows symlinks.
 */
async function pruneNewestFiles(dir, matchFn, keep) {
  const result = { removed: 0, bytes: 0 }
  if (!dir || keep < 0) return result
  const candidates = await listMatchingFiles(dir, matchFn)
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

const isCrashLog = (name) => name.startsWith('crash-') && name.endsWith('.log')
const isCookieBackup = (name) => name.startsWith('Cookies-') && name.endsWith('.db')

/**
 * Remove old `crash-*.log` reports under `<profileDir>/logs`, keeping the newest `keep`.
 */
export async function pruneCrashLogs({ profileDir = defaultDesktopProfileDir(), keep = CRASH_KEEP_DEFAULT } = {}) {
  const crashDir = path.join(profileDir, 'logs')
  return pruneNewestFiles(crashDir, isCrashLog, keep)
}

/**
 * Remove old `Cookies-*.db` backups under `backupDir`, keeping the newest `keep`.
 */
export async function pruneCookieBackups({ backupDir, keep = BACKUP_KEEP_DEFAULT } = {}) {
  return pruneNewestFiles(backupDir, isCookieBackup, keep)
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
 * One-shot PowerShell snippet (ASCII-only, PS 5.1 & PS 7 safe) that maximizes
 * the `DeepSeek Harness` main window using `ShowWindow(SW_MAXIMIZE = 3)`.
 * Only targets `DeepSeek Harness` — never touches other applications.
 */
const MAXIMIZE_DSH_PS = [
  "$ErrorActionPreference='SilentlyContinue'",
  "Add-Type -Namespace DshMax -Name Win32 -MemberDefinition '[DllImport(\"user32.dll\")] public static extern bool ShowWindow(IntPtr h, int c); [DllImport(\"user32.dll\")] public static extern bool IsZoomed(IntPtr h);'",
  "$p = Get-Process -Name 'DeepSeek Harness' | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1",
  "if (-not $p) { Write-Output 'NO_WINDOW'; exit 0 }",
  "$h = $p.MainWindowHandle",
  "if ([DshMax.Win32]::IsZoomed($h)) { Write-Output ('ALREADY:' + $p.Id); exit 0 }",
  "[void][DshMax.Win32]::ShowWindow($h, 3)",
  "Start-Sleep -Milliseconds 300",
  "$ok = [DshMax.Win32]::IsZoomed($h)",
  "if (-not $ok) { [void][DshMax.Win32]::ShowWindow($h, 3); Start-Sleep -Milliseconds 250; $ok = [DshMax.Win32]::IsZoomed($h) }",
  "if ($ok) { Write-Output ('MAXIMIZED:' + $p.Id) } else { Write-Output ('UNCHANGED:' + $p.Id) }",
].join('; ')

/**
 * Parse the single-line marker emitted by `MAXIMIZE_DSH_PS`.
 * @param {string} stdout
 */
export function parseMaximizeOutput(stdout) {
  const line = String(stdout || '').trim().split(/\r?\n/).pop()?.trim() || ''
  if (line.startsWith('MAXIMIZED:')) {
    return { ok: true, status: 'maximized', pid: Number(line.slice(10)) || null }
  }
  if (line.startsWith('ALREADY:')) {
    return { ok: true, status: 'already', pid: Number(line.slice(8)) || null }
  }
  if (line.startsWith('UNCHANGED:')) {
    return { ok: false, status: 'unchanged', pid: Number(line.slice(10)) || null }
  }
  if (line === 'NO_WINDOW') {
    return { ok: false, status: 'no-window', pid: null }
  }
  return { ok: false, status: 'unknown', pid: null }
}

/**
 * Maximize the running `DeepSeek Harness` desktop window once (Windows only).
 * @param {{ platform?: string, runCommand?: (cmd: string, args: string[]) => Promise<{ stdout: string }> }} [options]
 */
export async function maximizeDshWindow(options = {}) {
  const platform = options.platform || process.platform
  if (platform !== 'win32') {
    return { ok: false, supported: false, status: 'unsupported', pid: null, at: Date.now() }
  }
  const psExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const args = ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-Command', MAXIMIZE_DSH_PS]
  try {
    const out = typeof options.runCommand === 'function'
      ? await options.runCommand(psExe, args)
      : await execFileAsync(psExe, args, { windowsHide: true, timeout: MAXIMIZE_TIMEOUT_MS })
    const parsed = parseMaximizeOutput(out?.stdout)
    return { ...parsed, supported: true, at: Date.now() }
  } catch (error) {
    return {
      ok: false,
      supported: true,
      status: 'error',
      pid: null,
      error: error instanceof Error ? error.message : String(error),
      at: Date.now(),
    }
  }
}

/**
 * Create the host-side DSH Desktop maintenance & window-maximization manager.
 */
export function createDesktopMaintenance({
  ctx,
  storageRoot,
  profileDir,
  platform = process.platform,
  startupDelayMs = STARTUP_DELAY_MS,
  maximizeDelayMs = MAXIMIZE_DELAY_MS,
  spawnWorker,
  runMaximize,
  initialConfig,
} = {}) {
  const explicitProfile = typeof profileDir === 'string' && profileDir.trim() !== ''
  const resolvedProfileDir = explicitProfile ? profileDir : defaultDesktopProfileDir({ platform })
  let config = normalizeDesktopMaintenanceConfig(initialConfig)
  let loaded = false
  let loadPromise = null
  let savedSignature = null
  let disposed = false
  let exitScheduled = false
  let startupTimer = null
  let maximizeTimer = null
  let lastMaximize = {
    status: platform === 'win32' ? 'idle' : 'unsupported',
    ok: false,
    supported: platform === 'win32',
    pid: null,
    at: 0,
  }
  let lastClean = null

  // Only arm automatic host-level side effects when running inside a real DSH
  // host (or when a test explicitly injects `profileDir` / `spawnWorker`).
  const hasRealHost = () => {
    if (explicitProfile || typeof spawnWorker === 'function') return true
    if (!ctx || typeof ctx !== 'object') return false
    const getSvc = (k) => {
      try { return typeof ctx.get === 'function' ? ctx.get(k) : ctx[k] } catch { return null }
    }
    return Boolean(getSvc('workspaceRegistry') || getSvc('sessionPersistence') || getSvc('sessions'))
  }

  const rootDirOf = () => (typeof storageRoot === 'function' ? storageRoot() : (typeof storageRoot === 'string' ? storageRoot : ''))
  const backupDirOf = () => {
    const root = rootDirOf()
    return root ? path.join(root, 'cookie-backups') : ''
  }
  const configPathOf = () => {
    const root = rootDirOf()
    return root ? path.join(root, 'desktop-maintenance.json') : ''
  }

  async function ensureLoaded() {
    if (loaded) return config
    if (loadPromise !== null) return loadPromise
    loadPromise = (async () => {
      const file = configPathOf()
      if (file) {
        try {
          const text = await readFile(file, 'utf8')
          const parsed = JSON.parse(text)
          config = normalizeDesktopMaintenanceConfig(parsed)
          savedSignature = JSON.stringify(config)
        } catch {
          /* missing or invalid: keep defaults without writing on startup */
        }
      }
      loaded = true
      return config
    })().finally(() => {
      loadPromise = null
    })
    return loadPromise
  }

  async function cleanDisposableFiles() {
    await ensureLoaded()
    const crash = await pruneCrashLogs({ profileDir: resolvedProfileDir, keep: config.crashKeep })
    const backupDir = backupDirOf()
    const backups = backupDir ? await pruneCookieBackups({ backupDir, keep: config.backupKeep }) : { removed: 0, bytes: 0 }
    const summary = {
      at: Date.now(),
      crashRemoved: crash.removed,
      crashBytes: crash.bytes,
      backupsRemoved: backups.removed,
      backupsBytes: backups.bytes,
    }
    lastClean = summary
    return summary
  }

  async function maximizeNow() {
    const res = await maximizeDshWindow({ platform, runCommand: runMaximize })
    lastMaximize = res
    return res
  }

  async function state() {
    await ensureLoaded()
    const cookiesPath = path.join(resolvedProfileDir, 'Network', 'Cookies')
    const crashDir = path.join(resolvedProfileDir, 'logs')
    const backupDir = backupDirOf()

    let profileExists = false
    try {
      const info = await stat(resolvedProfileDir)
      profileExists = info.isDirectory()
    } catch {
      profileExists = false
    }

    let cookieExists = false
    let cookieBytes = 0
    try {
      const info = await stat(cookiesPath)
      if (info.isFile()) {
        cookieExists = true
        cookieBytes = info.size
      }
    } catch {
      cookieExists = false
    }

    const [crashLogs, backups] = await Promise.all([
      inspectMatchingFiles(crashDir, isCrashLog, config.crashKeep),
      inspectMatchingFiles(backupDir, isCookieBackup, config.backupKeep),
    ])

    return {
      platform,
      maximizeSupported: platform === 'win32',
      config: { ...config },
      profileExists,
      cookies: {
        exists: cookieExists,
        bytes: cookieBytes,
        exitArmed: config.exitCookieCleanup === true && cookieExists,
      },
      crashLogs,
      backups,
      lastMaximize: { ...lastMaximize },
      lastClean: lastClean ? { ...lastClean } : null,
    }
  }

  async function save(patch) {
    await ensureLoaded()
    const input = patch !== null && typeof patch === 'object' && !Array.isArray(patch) ? patch : {}
    const merged = input.reset === true
      ? normalizeDesktopMaintenanceConfig(DESKTOP_MAINTENANCE_DEFAULTS)
      : normalizeDesktopMaintenanceConfig({ ...config, ...input })
    config = merged
    const sig = JSON.stringify(config)
    const file = configPathOf()
    if (file && sig !== savedSignature) {
      await writeAtomicJson(file, config)
      savedSignature = sig
    }
    return state()
  }

  async function run(options) {
    const input = options !== null && typeof options === 'object' ? options : {}
    const action = typeof input.action === 'string' ? input.action.trim() : ''
    if (action === 'clean') {
      const result = await cleanDisposableFiles()
      return { action: 'clean', result, state: await state() }
    }
    if (action === 'maximize') {
      const result = await maximizeNow()
      return { action: 'maximize', result, state: await state() }
    }
    throw new Error('unsupported desktop maintenance action: ' + (action || '(empty)'))
  }

  function scheduleExitCleanup() {
    if (exitScheduled) return false
    if (process.env.DSH_OMIHOMPAGE_NO_EXIT_PRUNE === '1') return false
    if (!config.exitCookieCleanup) return false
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
      '--crash-keep', String(config.crashKeep),
      '--backup-keep', String(config.backupKeep),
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

  // Kick off one non-blocking async config load + optional one-shot startup
  // actions (only when mounted on a real DSH host).
  if (process.env.DSH_OMIHOMPAGE_NO_EXIT_PRUNE !== '1' && hasRealHost()) {
    queueMicrotask(() => {
      if (!disposed) void ensureLoaded()
    })
    if (startupDelayMs >= 0) {
      startupTimer = setTimeout(() => {
        startupTimer = null
        if (disposed) return
        void ensureLoaded().then((cfg) => {
          if (!disposed && cfg.startupCrashCleanup) return cleanDisposableFiles()
          return null
        }).catch(() => {})
      }, startupDelayMs)
      startupTimer.unref?.()
    }
    if (platform === 'win32' && maximizeDelayMs >= 0 && (!explicitProfile || typeof runMaximize === 'function')) {
      maximizeTimer = setTimeout(() => {
        maximizeTimer = null
        if (disposed) return
        void ensureLoaded().then((cfg) => {
          if (!disposed && cfg.autoMaximizeDsh) return maximizeNow()
          return null
        }).catch(() => {})
      }, maximizeDelayMs)
      maximizeTimer.unref?.()
    }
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
    if (maximizeTimer !== null) {
      clearTimeout(maximizeTimer)
      maximizeTimer = null
    }
    process.off('SIGTERM', onSignal)
    process.off('SIGINT', onSignal)
    scheduleExitCleanup()
  }

  return {
    profileDir: resolvedProfileDir,
    state,
    save,
    run,
    cleanDisposableFiles,
    maximizeNow,
    scheduleExitCleanup,
    dispose,
  }
}

export { LOCAL_HOSTS }
