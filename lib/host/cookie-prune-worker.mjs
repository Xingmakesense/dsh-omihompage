#!/usr/bin/env node
/**
 * Bounded, detached one-shot worker spawned when DSH host exits.
 *
 * Waits for the parent DSH process to terminate (up to 25 s), settles briefly
 * so Chromium releases its lock on `Network/Cookies`, prunes loopback
 * `dsh-auth-*` cookies (preventing HTTP 431 startup auth failures), removes
 * excess crash logs and old cookie backups, and exits immediately.
 *
 * Never stays resident: if the parent process is still alive after the wait
 * window (e.g. during a hot plugin reload), it exits without touching anything.
 */

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { pruneAuthCookies, pruneCrashLogs } from './desktop-maintenance.js'

const execFileAsync = promisify(execFile)
const MAX_WAIT_MS = 25_000
const POLL_MS = 500
const SETTLE_MS = 1_500

async function isDshDesktopRunning() {
  if (process.platform !== 'win32') return false
  try {
    const { stdout } = await execFileAsync(
      'tasklist.exe',
      ['/FI', 'IMAGENAME eq DeepSeek Harness.exe', '/NH'],
      { windowsHide: true, timeout: 4000 },
    )
    return String(stdout || '').toLowerCase().includes('deepseek harness.exe')
  } catch {
    return false
  }
}

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i]
    if (!key.startsWith('--')) continue
    const val = argv[i + 1]
    if (val !== undefined && !val.startsWith('--')) {
      out[key.slice(2)] = val
      i += 1
    } else {
      out[key.slice(2)] = '1'
    }
  }
  return out
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM means the process still exists under another privilege context.
    return error && error.code === 'EPERM'
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const parentPid = Number(args['parent-pid'] || 0)
  const cookiesPath = String(args.cookies || '')
  const profileDir = String(args.profile || '')
  const backupDir = String(args['backup-dir'] || '')
  const crashKeep = Math.max(1, Number(args['crash-keep'] || 3) || 3)
  const backupKeep = Math.max(1, Number(args['backup-keep'] || 5) || 5)
  const maxWaitMs = Math.max(0, Number(args['max-wait-ms'] || MAX_WAIT_MS) || MAX_WAIT_MS)
  const settleMs = Math.max(0, Number(args['settle-ms'] || SETTLE_MS) || SETTLE_MS)

  if (!cookiesPath) return

  // Wait until parent host process exits; abort without touching the profile if
  // it stays alive (e.g. plugin reload while DSH Desktop remains open).
  if (parentPid > 0) {
    const deadline = Date.now() + maxWaitMs
    while (isPidAlive(parentPid)) {
      if (Date.now() >= deadline) return
      await sleep(POLL_MS)
    }
  }

  if (settleMs > 0) await sleep(settleMs)

  // Second safety net on Windows: never touch Network/Cookies while DSH Desktop
  // is still running (even if the plugin host restarted or a test exited).
  if (process.platform === 'win32') {
    const dshDeadline = Date.now() + 10_000
    while (await isDshDesktopRunning()) {
      if (Date.now() >= dshDeadline) return
      await sleep(1_000)
    }
  }

  // Retry a few times in case Chromium's network service takes an extra moment
  // to flush and close Network/Cookies after the host exits.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const res = await pruneAuthCookies({ cookiesPath, backupDir, backupKeep, dryRun: false })
    if (res.status !== 'error') break
    await sleep(1_500)
  }

  if (profileDir) {
    await pruneCrashLogs({ profileDir, keep: crashKeep })
  }
}

main().catch(() => {
  process.exitCode = 0
})
