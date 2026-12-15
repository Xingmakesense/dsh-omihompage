/**
 * Where the GitHub token lives on this machine.
 *
 * Windows: DPAPI (CurrentUser) over a file in the plugin's storage directory.
 * macOS: the login Keychain, one generic-password item per storage directory.
 * A host that exposes the Harness credential service (the Android engine)
 * uses that instead. Linux without that service has no supported store and
 * says so. Every store answers the same four methods: `exists`, `read`,
 * `write(plain, beforeCommit)`, `remove`.
 *
 * @module dsh-omihompage/host/github/credentials
 */
import { spawn, execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const KEYCHAIN_SERVICE = 'dsh-omihompage'
const HARNESS_KEY = 'dsh-omihompage/github-oauth'
const errSecItemNotFound = 44

/** Run one command with stdin, collecting stdout; `timeout` kills it. */
function command(executable, args, { input = '', timeout = 30000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    let stdout = ''
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL') }, timeout)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.on('error', (error) => { clearTimeout(timer); reject(error) })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (timedOut) reject(new Error('The credential operation timed out.'))
      else resolve({ code, stdout })
    })
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

/**
 * DPAPI-protect or -unprotect a UTF-8 string through PowerShell.
 * @param action - `'protect'` or `'unprotect'`.
 * @param value - the plain string, or the base64 blob to unprotect.
 * @returns the base64 blob, or the plain string.
 */
export async function windowsSeal(action, value) {
  if (process.platform !== 'win32') throw new Error('DPAPI is only available on Windows.')
  const operation = action === 'protect' ? 'Protect' : 'Unprotect'
  const script = '$ErrorActionPreference=\'Stop\'; Add-Type -AssemblyName System.Security; '
    + '$b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); '
    + '$r=[Security.Cryptography.ProtectedData]::' + operation + '($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); '
    + '[Console]::Write([Convert]::ToBase64String($r))'
  const result = await command('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    input: action === 'protect' ? Buffer.from(value, 'utf8').toString('base64') : value,
  })
  if (result.code !== 0) throw new Error('The Windows credential protection operation failed.')
  return action === 'protect' ? result.stdout.trim() : Buffer.from(result.stdout.trim(), 'base64').toString('utf8')
}

/** @returns a file store sealed with `seal` (DPAPI by default). */
export function fileCredentialStore(root, seal = windowsSeal) {
  const filename = path.join(root, 'credential.dpapi')
  return {
    async exists() {
      try { return (await stat(filename)).isFile() } catch (error) { if (error.code === 'ENOENT') return false; throw error }
    },
    async read() {
      let encrypted
      try { encrypted = await readFile(filename, 'utf8') } catch (error) { if (error.code === 'ENOENT') return null; throw error }
      try { return await seal('unprotect', encrypted) } catch {
        throw Object.assign(new Error('The local GitHub credential cannot be decrypted. Sign in again.'), { status: 401, reason: 'decrypt_failed' })
      }
    },
    async write(plain, beforeCommit = () => {}) {
      const encrypted = await seal('protect', plain)
      await mkdir(root, { recursive: true })
      const temp = path.join(root, 'credential-' + randomUUID() + '.tmp')
      try {
        await writeFile(temp, encrypted, { mode: 0o600, flag: 'wx' })
        beforeCommit()
        await rename(temp, filename)
      } finally { await unlink(temp).catch(() => {}) }
    },
    async remove() {
      try { await unlink(filename) } catch (error) { if (error.code !== 'ENOENT') throw error }
    },
  }
}

const keychainError = () => Object.assign(
  new Error('The macOS Keychain is unreachable. Unlock the login Keychain and allow access to dsh-omihompage.'),
  { status: 503, reason: 'keychain_unavailable' },
)

/** @returns a macOS Keychain store keyed by the storage directory. */
export function macCredentialStore(root) {
  const account = createHash('sha256').update(path.resolve(root)).digest('hex')
  const identity = ['-s', KEYCHAIN_SERVICE, '-a', account]
  async function security(args, options) {
    try { return await run('/usr/bin/security', args, options) } catch { throw keychainError() }
  }
  async function find(passwordOnly) {
    const result = await security(['find-generic-password', ...(passwordOnly ? ['-w'] : []), ...identity])
    if (result.code === errSecItemNotFound) return null
    if (result.code !== 0) throw keychainError()
    return result.stdout
  }
  return {
    async exists() { return (await find(false)) !== null },
    async read() {
      const result = await find(true)
      if (result === null) return null
      const encoded = result.trim()
      if (!/^v1\.[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
        throw Object.assign(new Error('The Keychain GitHub credential is malformed. Sign in again.'), { status: 401, reason: 'invalid_local' })
      }
      return Buffer.from(encoded.slice(3), 'base64').toString('utf8')
    },
    async write(plain, beforeCommit = () => {}) {
      // The secret travels through stdin, never through process arguments.
      const encoded = 'v1.' + Buffer.from(plain, 'utf8').toString('base64')
      const args = [...identity, '-U', '-w', encoded]
      if (args.some((arg) => /[\r\n\0]/.test(arg))) throw keychainError()
      const quoted = args.map((arg) => '"' + arg.replace(/["\\]/g, '\\$&') + '"')
      const input = 'add-generic-password ' + quoted.join(' ') + '\n'
      if (Buffer.byteLength(input) >= 4095) throw new Error('The GitHub credential is too long for the Keychain.')
      beforeCommit()
      const result = await security(['-q', '-i'], { input })
      if (result.code !== 0) throw keychainError()
    },
    async remove() {
      const result = await security(['delete-generic-password', ...identity])
      if (result.code !== 0 && result.code !== errSecItemNotFound) throw keychainError()
    },
  }
}

/** @returns a store over the Harness managed credential provider. */
export function harnessCredentialStore(getProvider) {
  function provider() {
    const service = getProvider()
    if (!service || ['describeRecord', 'readRecord', 'modifyRecord', 'deleteRecord'].some((m) => typeof service[m] !== 'function')) {
      throw Object.assign(new Error('The Harness credential service is unavailable.'), { status: 503 })
    }
    return service
  }
  return {
    async exists() { return (await provider().describeRecord(HARNESS_KEY)).configured === true },
    async read() {
      const record = await provider().readRecord(HARNESS_KEY)
      if (record === undefined) return null
      if (record.kind !== 'grant' || typeof record.payload?.access_token !== 'string') {
        throw Object.assign(new Error('The GitHub login record is invalid. Sign in again.'), { status: 401, reason: 'invalid_local' })
      }
      return JSON.stringify(record.payload)
    },
    async write(plain, beforeCommit = () => {}) {
      const payload = JSON.parse(plain)
      await provider().modifyRecord(HARNESS_KEY, async () => { beforeCommit(); return { kind: 'grant', payload } })
    },
    async remove() { await provider().deleteRecord(HARNESS_KEY) },
  }
}

/**
 * Pick the store this host supports.
 * @param root - the plugin storage directory.
 * @param options - `{ platform, harness }`; `harness` is a credential-provider getter.
 * @returns a store; an unsupported host answers a store that refuses writes.
 */
export function credentialStore(root, { platform = process.platform, harness = null } = {}) {
  if (platform === 'win32') return fileCredentialStore(root)
  if (platform === 'darwin') return macCredentialStore(root)
  if (typeof harness === 'function') return harnessCredentialStore(harness)
  const unsupported = () => { throw new Error('This host has no supported GitHub credential store.') }
  return { exists: async () => false, read: unsupported, write: unsupported, remove: unsupported }
}
